import { describe, expect, it } from 'vitest'
import { runLine } from './runner'
import { boot, guest, ownerUser, rootUser } from '../testkit'
import { displayWidth, stripAll } from '../kernel/text'
import { FsError } from '../kernel/vfs'

const root = rootUser
const ada = guest('ada')

describe('shell', () => {
  it('pipes and searches', async () => {
    const { ctx } = boot()
    const found = await runLine('echo hello | grep ell', ctx)
    expect(found.code).toBe(0)
    expect(found.stdout).toBe('hello\n')
    const missed = await runLine('echo hello | grep nope', ctx)
    expect(missed.code).toBe(1)
    expect(missed.stdout).toBe('')
  })

  it('keeps guest files in the browser and refuses published writes', async () => {
    const { ctx, fs } = boot({ stdin: 'hello\n' })
    const written = await runLine('echo hi > /home/ada/a.txt', ctx)
    expect(written.code).toBe(0)
    expect(fs.read(ctx.user, '/home/ada/a.txt').content).toBe('hi\n')
    const denied = await runLine('echo x > /home/owner/about.md', ctx)
    expect(denied.code).toBe(1)
    expect(fs.read(ctx.user, '/home/owner/about.md').content).toBe('about\n')
    const secret = await runLine('cat /root/README.md', ctx)
    expect(secret.code).toBe(1)
  })

  it('stages a guestbook note and sends it only on mail push', async () => {
    const { ctx, fs, mail, rt } = boot({ stdin: 'hello\n', webhook: true })
    const saved = await runLine('cat > /var/guestbook/ada.txt', ctx)
    expect(saved.code).toBe(0)
    expect(fs.read(ctx.user, '/var/guestbook/ada.txt').content).toBe('hello\n')
    expect(mail.notes).toHaveLength(0)
    expect(saved.stderr).toContain('mail push')
    expect(saved.stderr).not.toContain('hello')
    expect(await runLine('mail -m "hello there"', ctx)).toMatchObject({ code: 0 })
    expect(await runLine('mail --user ada@example.com', ctx)).toMatchObject({ code: 0 })
    const sent = await runLine('mail push', ctx)
    expect(sent.code).toBe(0)
    expect(mail.notes).toHaveLength(1)
    expect(mail.notes[0]?.subject).toBe('hello there')
    expect(mail.notes[0]?.from).toBe('ada@example.com')
    expect(mail.notes[0]?.body).toContain('/var/guestbook/ada.txt')
    // Nothing is published, and the draft is spent.
    expect(sent.stdout).not.toContain('http')
    expect(rt.outbox.draft.files).toHaveLength(0)
  })

  it('uploads text and binary files with scp, then copies and moves them', async () => {
    const note = new TextEncoder().encode('hello upload\n')
    const picture = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x00, 0xff])
    const { ctx, fs } = boot({
      picked: [
        { name: 'note.txt', type: 'text/plain', size: note.byteLength, read: async () => note.buffer as ArrayBuffer },
        {
          name: 'picture.png',
          type: 'image/png',
          size: picture.byteLength,
          read: async () => picture.buffer as ArrayBuffer,
        },
      ],
    })
    const uploaded = await runLine('scp /var/guestbook', ctx)
    expect(uploaded.code).toBe(0)
    expect(fs.read(ctx.user, '/var/guestbook/note.txt').content).toBe('hello upload\n')
    const binary = fs.read(ctx.user, '/var/guestbook/picture.png')
    expect(binary.encoding).toBe('binary')
    expect(binary.url).toContain('data:image/png;base64,')

    expect((await runLine('cd /var/guestbook', ctx)).code).toBe(0)
    expect((await runLine('cp note.txt copy.txt', ctx)).code).toBe(0)
    expect((await runLine('mv picture.png shot.png', ctx)).code).toBe(0)
    expect(fs.read(ctx.user, '/var/guestbook/copy.txt').content).toBe('hello upload\n')
    expect(fs.exists(ctx.user, '/var/guestbook/picture.png')).toBe(false)
    // A binary comes back through wget instead of cat.
    const downloaded = await runLine('wget shot.png', ctx)
    expect(downloaded.code).toBe(0)
    expect(downloaded.downloads?.[0]?.href).toContain('data:image/png;base64,')
  })

  it('refuses an upload outside the work tree', async () => {
    const data = new TextEncoder().encode('x')
    const denied = boot({
      picked: [
        { name: 'note.txt', type: 'text/plain', size: data.byteLength, read: async () => data.buffer as ArrayBuffer },
      ],
    })
    const refused = await runLine('scp /home/owner', denied.ctx)
    expect(refused.code).toBe(1)
    expect(denied.fs.exists(denied.ctx.user, '/home/owner/note.txt')).toBe(false)
  })

  it('lets root edit a page and keeps it in this browser', async () => {
    const { ctx, fs } = boot({ user: root })
    const edited = await runLine('echo v2 > /home/owner/about.md', ctx)
    expect(edited.code).toBe(0)
    expect(fs.read(root, '/home/owner/about.md').content).toBe('v2\n')
    // The edit is in the overlay, and the overlay is what gets persisted.
    expect(fs.exportLayer().map(([path]) => path)).toContain('/home/owner/about.md')
  })

  it('lets root delete a page and restore it from the image', async () => {
    const { ctx } = boot({ user: root })
    expect((await runLine('rm /home/owner/about.md', ctx)).code).toBe(0)
    expect((await runLine('cat /home/owner/about.md', ctx)).code).toBe(1)
    expect((await runLine('restore /home/owner/about.md', ctx)).code).toBe(0)
    expect((await runLine('cat /home/owner/about.md', ctx)).stdout).toBe('about\n')
  })

  it('defines a function and binds positional arguments', async () => {
    const { ctx } = boot()
    expect((await runLine('greet() { echo "hi $1 from $0"; }', ctx)).code).toBe(0)
    const called = await runLine('greet ada', ctx)
    expect(called.code).toBe(0)
    expect(called.stdout).toBe('hi ada from sh\n')

    expect((await runLine('count() { echo $#; }', ctx)).code).toBe(0)
    expect((await runLine('count a b c', ctx)).stdout).toBe('3\n')
    expect((await runLine('all() { echo $@; }', ctx)).code).toBe(0)
    expect((await runLine('all a b', ctx)).stdout).toBe('a b\n')

    expect((await runLine('which greet', ctx)).stdout).toBe('greet (function)\n')
    expect((await runLine('unfunction greet', ctx)).code).toBe(0)
    expect((await runLine('greet ada', ctx)).code).toBe(127)
  })

  it('refuses a function that would shadow a builtin', async () => {
    const { ctx } = boot()
    const builtin = await runLine('ls() { echo nope; }', ctx)
    expect(builtin.code).not.toBe(0)
    expect(builtin.stderr).toContain('builtin')
    // An unclosed or nested definition is refused, not half-registered.
    expect((await runLine('f() { echo x', ctx)).code).not.toBe(0)
    expect((await runLine('f() { g() { echo x; }; }', ctx)).stderr).toContain('cannot define another function')
  })

  it('lets a function run pipes, redirects and other functions', async () => {
    const { ctx, fs } = boot()
    expect((await runLine('p() { echo hi | wc -c; }', ctx)).code).toBe(0)
    expect((await runLine('p', ctx)).stdout).toBe('      3\n')

    expect((await runLine("save() { echo note > /home/ada/f.txt; }", ctx)).code).toBe(0)
    expect((await runLine('save', ctx)).code).toBe(0)
    expect(fs.read(ctx.user, '/home/ada/f.txt').content).toBe('note\n')

    expect((await runLine('outer() { inner x; }', ctx)).code).toBe(0)
    expect((await runLine('inner() { echo "inner $1"; }', ctx)).code).toBe(0)
    expect((await runLine('outer', ctx)).stdout).toBe('inner x\n')
  })

  it('stops recursion at the documented depth', async () => {
    const { ctx } = boot()
    expect((await runLine('deep() { deep; }', ctx)).code).toBe(0)
    const result = await runLine('deep', ctx)
    expect(result.code).toBe(1)
    expect(result.stderr).toContain('too many levels of function calls')
  })

  it('gives a function the stdin of the pipeline that called it', async () => {
    const { ctx } = boot()
    expect((await runLine('upper() { cat; }', ctx)).code).toBe(0)
    const piped = await runLine('echo hello | upper', ctx)
    expect(piped.code).toBe(0)
    expect(piped.stdout).toBe('hello\n')

    expect((await runLine("echo 'from file' > /home/ada/in.txt", ctx)).code).toBe(0)
    const redirected = await runLine('upper < /home/ada/in.txt', ctx)
    expect(redirected.code).toBe(0)
    expect(redirected.stdout).toBe('from file\n')
  })

  it('prints a front page whose paths are links to commands', async () => {
    const { ctx } = boot({ user: ownerUser })
    const out = (await runLine('index', ctx)).stdout ?? ''
    expect(out).toContain('/home/owner/notes')
    expect(out).toContain('\x1b]8;;cmd:')
    expect(out).toContain(encodeURIComponent('ls /home/owner/notes'))
    // A row whose path does not exist stays plain text, so the map has no dead links.
    expect(out).not.toContain(encodeURIComponent('ls /home/owner/works/projects'))
  })

  it('runs hello by its name: the greeting, then the front page', async () => {
    const { ctx } = boot({
      user: ownerUser,
      files: { '/usr/local/bin/hello': '#!/bin/sh\necho "Hello, World!"\nhome\n' },
    })
    const out = await runLine('hello', ctx)
    expect(out.stdout).toContain('Hello, World!')
    expect(out.stage).toMatchObject({ kind: 'page' })
  })

  it('keeps links out of a pipe, a redirect and a pager', async () => {
    const { ctx, fs } = boot()
    const piped = await runLine('ls /home/owner | wc -l', ctx)
    expect(piped.stdout ?? '').not.toContain('\x1b]8;;')

    expect((await runLine('ls /home/owner > /home/ada/list.txt', ctx)).code).toBe(0)
    expect(fs.read(ctx.user, '/home/ada/list.txt').content).not.toContain('\x1b]8;;')

    // A page a reader sees may carry links; a stored one may not.
    expect((await runLine('ls /home/owner', ctx)).stdout).toContain('\x1b]8;;cmd:')
  })

  it('never trusts a link that came from a file', async () => {
    const { ctx } = boot()
    const forged = `\x1b]8;;cmd:rm -rf /home/owner\x1b\\click me\x1b]8;;\x1b\\`
    expect((await runLine(`echo '${forged}' > /home/ada/evil.txt`, ctx)).code).toBe(0)
    const printed = (await runLine('cat /home/ada/evil.txt', ctx)).stdout ?? ''
    expect(printed).toContain('click me')
    expect(printed).not.toContain('cmd:')
  })

  it('never trusts a motion marker that came from a file', async () => {
    const { ctx } = boot()
    const forged = `\x1b]5522;type;30\x1b\\slow`
    expect((await runLine(`echo '${forged}' > /home/ada/slow.txt`, ctx)).code).toBe(0)
    const printed = (await runLine('cat /home/ada/slow.txt', ctx)).stdout ?? ''
    expect(printed).toContain('slow')
    expect(printed).not.toContain('5522')
  })

  it('expands globs, aliases and echo escapes', async () => {
    const { ctx } = boot({ user: ownerUser })
    expect((await runLine('echo *.md', ctx)).stdout).toContain('about.md')
    expect((await runLine('echo notes/*.md', ctx)).stdout).toContain('notes/a.md')
    expect((await runLine('ll', ctx)).stdout).toContain('about.md')
    expect((await runLine("echo -e 'a\\nb'", ctx)).stdout).toBe('a\nb\n')
  })

  it('enforces mode bits', async () => {
    const anon = boot()
    expect((await runLine('cd /root', anon.ctx)).code).toBe(1)
    expect((await runLine('chmod 600 /home/owner/about.md', anon.ctx)).stderr).toContain('Permission denied')
    expect((await runLine('chown ada /tmp/ada', anon.ctx)).code).toBe(1)
    expect((await runLine('echo hi > /home/ada/a.txt', anon.ctx)).code).toBe(0)
    expect((await runLine('chmod 000 /home/ada/a.txt', anon.ctx)).code).toBe(0)
    expect((await runLine('cat /home/ada/a.txt', anon.ctx)).code).toBe(1)
    // Root still reads it, so the bit is a permission and not a tombstone.
    expect(anon.fs.read(root, '/home/ada/a.txt').content).toBe('hi\n')

    const owned = boot({ user: root })
    expect((await runLine('chmod 600 /home/owner/about.md', owned.ctx)).code).toBe(0)
    expect(() => owned.fs.read(ada, '/home/owner/about.md')).toThrow(FsError)
    expect((await runLine('chown ada:readers /home/owner/about.md', owned.ctx)).code).toBe(0)
    expect(owned.fs.stat(root, '/home/owner/about.md').gid).toBe('readers')
  })

  it('gives every listed name one glyph of exactly two cells', async () => {
    const { ctx } = boot({ user: ownerUser })
    // The invariant the columns depend on: one code point, two cells. A glyph
    // that lost its bytes to encoding, or a symbol that defaults to the text
    // presentation, breaks one half of it and shifts every column after it.
    const plain = stripAll((await runLine('ls /home/owner', ctx)).stdout ?? '')
    const glyphs = plain
      .split(/\s+/)
      .filter((word) => [...word].length === 1 && (word.codePointAt(0) ?? 0) > 0x2000)
    expect(glyphs.length).toBeGreaterThan(0)
    for (const glyph of glyphs) expect(displayWidth(glyph)).toBe(2)
  })

  it('walks and selects a style when the page can restyle itself', async () => {    const { ctx } = boot()
    // A real terminal has no style, so the command says so instead of failing silently.
    expect((await runLine('style', ctx)).code).toBe(1)

    const names = ['swiss', 'terminator']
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
        auto() {
          worn = 'swiss'
          return worn
        },
      },
    }

    // No argument walks the list; a number or a name picks one.
    expect((await runLine('style', ctx)).stdout).toContain('terminator')
    expect(worn).toBe('terminator')
    expect((await runLine('style 0', ctx)).code).toBe(0)
    expect(worn).toBe('swiss')
    expect((await runLine('style terminator', ctx)).code).toBe(0)
    expect(worn).toBe('terminator')

    expect((await runLine('style 9', ctx)).code).toBe(1)
    expect((await runLine('style paper', ctx)).code).toBe(1)
    expect((await runLine('style auto', ctx)).code).toBe(0)
    expect(worn).toBe('swiss')
  })
})
