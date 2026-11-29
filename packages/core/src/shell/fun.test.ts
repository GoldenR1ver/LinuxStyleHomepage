import { describe, expect, it } from 'vitest'
import { displayWidth } from '../kernel/text'
import { boot } from '../testkit'
import { runLine } from './runner'

/** The material the real image ships, so the tests read the same files. */
const ships = {
  '/usr/share/fortune/chicken-soup.fortune': '# 鸡汤\n人生就像一杯茶。\n%\n慢慢来，比较快。\n',
  '/usr/share/fortune/tao.fortune': '# 道\n上善若水。\n%\n千里之行，始于足下。\n',
  '/usr/share/cowsay/default.cow':
    '        $thoughts   ^__^\n         $thoughts  ($eyes)\\_______\n            (__)\\       )\\/\\\n             $tongue ||----w |\n                ||     ||\n',
  '/usr/share/cowsay/tux.cow': '        $thoughts   .--.\n         $thoughts |$eyes|\n',
}

function machine() {
  return boot({ files: ships })
}

/** Every line of a bubble, trimmed, so the art below it is easy to find. */
function bubbleLines(stdout: string): string[] {
  const lines = stdout.split('\n')
  const first = lines.findIndex((line) => /^\s*_+/.test(line))
  const last = lines.findIndex((line, index) => index > first && /^\s*-+/.test(line))
  return first >= 0 && last > first ? lines.slice(first, last + 1) : []
}

describe('fortune', () => {
  it('lists the files with their entry counts', async () => {
    const { ctx } = machine()
    const out = (await runLine('fortune -l', ctx)).stdout ?? ''
    expect(out).toContain('chicken-soup')
    expect(out).toContain('2 entries')
    expect(out).toContain('/usr/share/fortune/tao.fortune')
  })

  it('picks one entry by index, so a reader can cite it', async () => {
    const { ctx } = machine()
    expect((await runLine('fortune 0', ctx)).stdout).toBe('人生就像一杯茶。\n')
    // The order is the files' order: chicken-soup first, then tao.
    expect((await runLine('fortune 3', ctx)).stdout).toBe('千里之行，始于足下。\n')
  })

  it('reads one file, and reports an index past the end', async () => {
    const { ctx } = machine()
    expect((await runLine('fortune -f tao 0', ctx)).stdout).toBe('上善若水。\n')
    const over = await runLine('fortune 99', ctx)
    expect(over.code).toBe(1)
    expect(over.stderr).toContain('out of range')
  })

  it('says so when there is no fortune directory', async () => {
    const { ctx } = boot()
    const out = await runLine('fortune', ctx)
    expect(out.code).toBe(1)
    expect(out.stderr).toContain('/usr/share/fortune')
  })
})

describe('cowsay', () => {
  it('draws a bubble that is a rectangle in cells, CJK included', async () => {
    const { ctx } = machine()
    const out = (await runLine('cowsay 你好世界', ctx)).stdout ?? ''
    const rows = bubbleLines(out)
    expect(rows.length).toBe(3)
    // The border, the padded line, the border: all the same width in cells.
    const widths = rows.map((row) => displayWidth(row))
    expect(new Set(widths).size).toBe(1)
    expect(out).toContain('你好世界')
  })

  it('says what comes through the pipe', async () => {
    const { ctx } = machine()
    const out = (await runLine('fortune 0 | cowsay', ctx)).stdout ?? ''
    expect(out).toContain('人生就像一杯茶。')
    // The cow is under the bubble, and the default cow is the one drawn.
    expect(out.indexOf('^__^')).toBeGreaterThan(out.indexOf('人生就像一杯茶。'))
  })

  it('wraps long text and closes the bubble with corners', async () => {
    const { ctx } = machine()
    const out = (await runLine('cowsay -W 12 one two three four five six', ctx)).stdout ?? ''
    const rows = bubbleLines(out)
    expect(rows.length).toBeGreaterThan(3)
    expect(rows[1]?.startsWith('/')).toBe(true)
    expect(rows[rows.length - 2]?.startsWith('\\')).toBe(true)
    for (const row of rows) expect(displayWidth(row)).toBe(displayWidth(rows[0] ?? ''))
  })

  it('picks a cow by name, and lists what is installed', async () => {
    const { ctx } = machine()
    const listed = (await runLine('cowsay -l', ctx)).stdout ?? ''
    expect(listed).toContain('default')
    expect(listed).toContain('tux')

    const out = (await runLine('cowsay -f tux hi', ctx)).stdout ?? ''
    expect(out).toContain('.--.')
  })

  it('refuses a cow that is not a file, and names the ones that are', async () => {
    const { ctx } = machine()
    const out = await runLine('cowsay -f dragon hi', ctx)
    expect(out.code).toBe(1)
    expect(out.stderr).toContain('no such cow')
    expect(out.stderr).toContain('default')
  })

  it('refuses to speak when it was given nothing', async () => {
    const { ctx } = machine()
    const out = await runLine('cowsay', ctx)
    expect(out.code).toBe(1)
    expect(out.stderr).toContain('nothing to say')
  })

  it('thinks with parens and small circles instead of a tail', async () => {
    const { ctx } = machine()
    const out = (await runLine('cowthink hi', ctx)).stdout ?? ''
    const rows = bubbleLines(out)
    expect(rows[1]?.trimStart().startsWith('( hi )')).toBe(true)
    // The tail is made of o, so no backslash ties the bubble to the head.
    expect(out).toContain('o   ^__^')
  })
})

describe('lolcat', () => {
  it('colours every character and changes no text', async () => {
    const { ctx } = machine()
    const out = (await runLine('echo rainbow | lolcat', ctx)).stdout ?? ''
    expect(out).toContain('\x1b[')
    expect(out.replace(/\x1b\[[0-9;]*m/g, '')).toBe('rainbow\n')
  })

  it('paints a cow, art and all', async () => {
    const { ctx } = machine()
    const out = (await runLine('fortune 0 | cowsay | lolcat', ctx)).stdout ?? ''
    const plain = out.replace(/\x1b\[[0-9;]*m/g, '')
    expect(plain).toContain('人生就像一杯茶。')
    expect(plain).toContain('^__^')
  })
})

describe('the rest of the toy box', () => {
  it('stops yes at twenty lines but still works in a pipe', async () => {
    const { ctx } = machine()
    const out = (await runLine('yes ok', ctx)).stdout ?? ''
    expect(out.split('\n').filter((line) => line === 'ok')).toHaveLength(20)
    expect(out).toContain('no signals')

    const piped = (await runLine('yes ok | head -n 3', ctx)).stdout ?? ''
    expect(piped).toBe('ok\nok\nok\n')
  })

  it('reverses a line by character, not by byte', async () => {
    const { ctx } = machine()
    expect((await runLine('echo 中文 ab | rev', ctx)).stdout).toBe('ba 文中\n')
  })

  it('prints a calendar with a cell between the days', async () => {
    const { ctx } = machine()
    const out = (await runLine('cal 11 2026', ctx)).stdout ?? ''
    expect(out).toContain('November 2026')
    expect(out).toContain('Mo Tu We Th Fr Sa Su')
    // The 9th and the 10th keep their gap, which is the bug this checks.
    expect(out).toContain(' 9 10 11')
  })

  it('answers the two commands every Debian user knows', async () => {
    const { ctx } = machine()
    expect((await runLine('apt-get moo', ctx)).stdout).toContain('Have you mooed today?')
    expect((await runLine('apt-get install vim', ctx)).stderr).toContain('E: Invalid operation install')

    const plain = await runLine('make me a sandwich', ctx)
    expect(plain.stderr).toContain('What? Make it yourself.')
    expect((await runLine('sudo make me a sandwich', ctx)).stdout).toBe('Okay.\n')
    expect((await runLine('make', ctx)).stderr).toContain('No rule to make target')
  })

  it('gives sl a locomotive and a caption', async () => {
    const { ctx } = machine()
    const out = (await runLine('sl', ctx)).stdout ?? ''
    expect(out).toContain('locomotive')
    expect(out.split('\n').length).toBeGreaterThan(8)
  })
})
