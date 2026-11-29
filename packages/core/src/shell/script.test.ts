import { describe, expect, it } from 'vitest'
import { authenticate } from '../kernel/accounts'
import { boot, guest } from '../testkit'
import { runLine } from './runner'
import type { ShellCtx } from './context'

/** Put a text file in the image, the way the build ships /usr/local/bin. */
function ship(path: string, text: string) {
  return { [path]: text }
}

/** A page that records the token tables it was asked to apply. */
function fakeStyle(ctx: ShellCtx, names = ['swiss', 'terminator']) {
  const applied: Record<string, string>[] = []
  let worn = 'swiss'
  ctx.host = {
    ...ctx.host,
    style: {
      list: () => names,
      current: () => worn,
      set(name: string) {
        if (!names.includes(name)) return false
        worn = name
        return true
      },
      auto: () => worn,
      tokens: () => ({ '--bg': '#ffffff', '--fg': '#000000', '--rule': '#d4d4d4' }),
      apply(tokens: Record<string, string>) {
        applied.push(tokens)
        return true
      },
      reset: () => true,
    },
  }
  return applied
}

describe('scripts', () => {
  it('runs a file of shell lines and binds $1, $# and $0', async () => {
    const { ctx } = boot({ files: ship('/home/ada/say.sh', 'echo "hi $1 of $#"\necho "$0"\n') })
    const result = await runLine('sh say.sh ada 2', ctx)
    expect(result.code).toBe(0)
    expect(result.stdout).toContain('hi ada of 2')
    expect(result.stdout).toContain('/home/ada/say.sh')
  })

  it('prints each line with -x and stops early with -e', async () => {
    const { ctx } = boot({ files: ship('/home/ada/two.sh', 'echo one\nfalse\necho three\n') })
    const traced = await runLine('sh -x two.sh', ctx)
    expect(traced.stdout).toContain('+ echo one')
    // Without -e the file runs to the end, the way a real shell does.
    expect(traced.stdout).toContain('three')

    const strict = await runLine('sh -e two.sh', ctx)
    expect(strict.code).toBe(1)
    expect(strict.stdout).not.toContain('three')
  })

  it('runs a script on PATH by its bare name, like a shebang', async () => {
    const { ctx } = boot({ files: ship('/usr/local/bin/hello', '#!/bin/sh\necho hello from path\n') })
    const result = await runLine('hello', ctx)
    expect(result.code).toBe(0)
    expect(result.stdout).toBe('hello from path\n')
  })

  it('keeps nothing a script defined, and everything source did', async () => {
    const body = 'greet() { echo "hi $1"; }\n'
    const { ctx } = boot({ files: ship('/home/ada/helpers.sh', body) })
    await runLine('sh helpers.sh', ctx)
    expect((await runLine('greet ada', ctx)).code).toBe(127)

    await runLine('source helpers.sh', ctx)
    expect((await runLine('greet ada', ctx)).stdout).toBe('hi ada\n')
  })

  it('refuses a script that starts too many scripts', async () => {
    // The file calls itself, so the depth guard is the only thing that stops it.
    const { ctx } = boot({ files: ship('/home/ada/loop.sh', 'sh loop.sh\n') })
    const result = await runLine('sh loop.sh', ctx)
    expect(result.code).toBe(1)
    expect(result.stderr).toContain('deep')
  })

  it('stops a file that is prose, not a script', async () => {
    // A page is a text file too, so running one is a mistake the shell reports.
    const { ctx } = boot({ files: ship('/home/ada/notes.txt', 'just some prose\n') })
    const result = await runLine('sh notes.txt', ctx)
    expect(result.code).not.toBe(0)
    expect(result.stderr).toContain('command not found')
  })
})

describe('art', () => {
  it('sets a word in block letters', async () => {
    const { ctx } = boot()
    const out = (await runLine('banner HOME', ctx)).stdout ?? ''
    const rows = out.trimEnd().split('\n')
    expect(rows).toHaveLength(5)
    expect(rows[0]).toContain('#')
  })

  it('marks text as a reveal, and a pipe sees only the text', async () => {
    const { ctx } = boot()
    const printed = (await runLine(`anim type "loading"`, ctx)).stdout ?? ''
    expect(printed).toContain('\x1b]5522;type;')
    expect(printed).toContain('loading')

    const piped = (await runLine(`anim type "loading" | wc -c`, ctx)).stdout ?? ''
    expect(piped).not.toContain('5522')
    expect(piped.trim()).toBe(`${'loading'.length + 1}`)
  })

  it('draws a box at the display width of the text', async () => {
    const { ctx } = boot()
    const out = (await runLine('frame "你好"', ctx)).stdout ?? ''
    const [top, mid] = out.split('\n')
    // Two wide characters are four cells, so the rule is four cells wide.
    expect(top).toBe('╔══════╗')
    expect(mid).toContain('你好')
  })
})

describe('a guest arrives', () => {
  it('starts with the guide in their own home', async () => {
    const { ctx, rt, fs } = boot({
      files: ship('/etc/skel/about.txt', 'Your directory\n\nmail --user you@example.com\ncd ../owner\n'),
    })
    const login = authenticate(fs, 'newcomer', 'secret')
    expect(login).not.toBeNull()
    const user = login?.user
    if (!user) return

    expect(fs.exists(user, `${user.home}/about.txt`)).toBe(true)
    const guide = fs.read(user, `${user.home}/about.txt`).content
    expect(guide).toContain('mail --user')
    expect(guide).toContain('../owner')

    // The guide is the guest's own file, so they may edit or delete it.
    const guestCtx: ShellCtx = { ...ctx, user, realUser: user, cwd: user.home, env: { ...ctx.env } }
    expect((await runLine('echo hi > note.txt', guestCtx)).code).toBe(0)
    expect(rt.fs.exists(user, `${user.home}/note.txt`)).toBe(true)
  })

  it('sees their home first, and the owner one level up', async () => {
    const { ctx } = boot({ user: guest('visitor', 1002, ['visitor']) })
    const out = (await runLine('index', ctx)).stdout ?? ''
    expect(out).toContain('/home/visitor')
    expect(out).toContain('/home/owner')
    // A directory that does not exist for this account gets no row.
    expect(out).not.toContain('/home/visitor/works/projects')
  })
})

describe('style tokens', () => {
  it('applies a validated pair and refuses a typo', async () => {
    const { ctx } = boot()
    const applied = fakeStyle(ctx)

    expect((await runLine('style set --bg=#fafafa', ctx)).code).toBe(0)
    expect(applied).toEqual([{ '--bg': '#fafafa' }])

    const bad = await runLine('style set --bgcolour=#000', ctx)
    expect(bad.code).toBe(1)
    expect(bad.stderr).toContain('not a token')

    const offKind = await runLine('style set --bg 12px', ctx)
    expect(offKind.code).toBe(1)
    expect(offKind.stderr).toContain('not a color')
  })

  it('refuses a value that could reach the network', async () => {
    const { ctx } = boot()
    fakeStyle(ctx)
    const out = await runLine('style set --bg url(https://evil.test/x)', ctx)
    expect(out.code).toBe(1)
    expect(out.stderr).toContain('may not contain')
  })

  it('mounts a whole theme file from the filesystem', async () => {
    const { ctx } = boot({
      files: ship('/home/ada/mine.theme', 'scheme: dark\n--bg: #202020\n--fg: #eeeeee\n'),
    })
    const applied = fakeStyle(ctx)
    const result = await runLine('mount style /home/ada/mine.theme', ctx)
    expect(result.code).toBe(0)
    expect(result.stdout).toContain('mine.theme')
    expect(result.stdout).toContain('devstyle on /dev/style')
    expect(applied).toEqual([{ '--bg': '#202020', '--fg': '#eeeeee' }])
  })

  it('reports the line of a bad theme file', async () => {
    const { ctx } = boot({ files: ship('/home/ada/bad.theme', '--bg: #202020\ntheme please\n') })
    fakeStyle(ctx)
    const result = await runLine('mount style bad.theme', ctx)
    expect(result.code).toBe(1)
    expect(result.stderr).toContain('bad.theme:2')
  })
})
