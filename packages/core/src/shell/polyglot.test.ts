import { describe, expect, it } from 'vitest'
import { imageBody, polyglotScript } from '../kernel/polyglot'
import { boot } from '../testkit'
import { runLine } from './runner'
import type { ShellCtx } from './context'

/** A tiny valid JPEG: SOI, one byte of body, EOI. Enough to be recognised. */
function jpeg(trailer = '') {
  const head = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0xff, 0xd9])
  return Buffer.concat([head, Buffer.from(trailer, 'utf8')])
}

function png(trailer = '') {
  const head = new Uint8Array([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    // IEND chunk: length 0, type IEND, CRC
    0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
  ])
  return Buffer.concat([head, Buffer.from(trailer, 'utf8')])
}

describe('the polyglot', () => {
  it('finds the end of a JPEG at its last end-of-image marker', () => {
    const bytes = jpeg('anything after')
    const body = imageBody(bytes)
    expect(body.kind).toBe('jpeg')
    // SOI (2) + one segment (8) + EOI (2) = 12 bytes of picture.
    expect(body.end).toBe(12)
  })

  it('reads the script after an image and ignores plain bytes', () => {
    expect(polyglotScript(jpeg('#!/bin/sh\necho hi\n'))).toBe('#!/bin/sh\necho hi\n')
    // Bytes that are not a shebang are not a script.
    expect(polyglotScript(jpeg('just some trailing bytes\n'))).toBeNull()
    // No trailer at all.
    expect(polyglotScript(jpeg())).toBeNull()
  })

  it('works for PNG, whose end is the IEND chunk', () => {
    const bytes = png('#!/bin/sh\necho png\n')
    expect(imageBody(bytes).kind).toBe('png')
    expect(polyglotScript(bytes)).toContain('echo png')
  })

  it('does not treat a plain text file as a picture', () => {
    expect(imageBody(Buffer.from('#!/bin/sh\necho hi\n')).kind).toBe('none')
    expect(polyglotScript(Buffer.from('hello'))).toBeNull()
  })
})

describe('running a picture', () => {
  /**
   * A picture whose bytes carry a trailer, uploaded the way `scp` uploads one.
   * That is the only path where the shell sees a runtime binary's bytes, so it
   * is also the only honest way to test the trailer at run time.
   */
  function machine(script: string) {
    const { ctx, fs } = boot()
    const bytes = jpeg(script)
    fs.begin()
    fs.writeBinary(ctx.user, '/home/ada/photo.jpg', `data:image/jpeg;base64,${bytes.toString('base64')}`, bytes.length)
    fs.finish()
    return { ctx, fs }
  }

  it('finds the trailer in an uploaded picture', () => {
    const { fs, ctx } = machine('#!/bin/sh\necho hi\n')
    expect(fs.read(ctx.user, '/home/ada/photo.jpg').script).toBe('#!/bin/sh\necho hi\n')
  })

  it('runs the trailer when the file is named, not the picture', async () => {
    const { ctx } = machine('#!/bin/sh\necho from the trailer\n')
    const out = await runLine('sh /home/ada/photo.jpg', ctx)
    expect(out.code).toBe(0)
    expect(out.stdout).toBe('from the trailer\n')
  })

  it('runs it by path, so a picture need not be on PATH', async () => {
    const { ctx } = machine('#!/bin/sh\necho by path\n')
    const out = await runLine('/home/ada/photo.jpg', ctx)
    expect(out.code).toBe(0)
    expect(out.stdout).toBe('by path\n')
  })

  it('refuses a picture with no trailer, and says why', async () => {
    const { ctx, fs } = boot()
    fs.begin()
    fs.writeBinary(ctx.user, '/home/ada/plain.jpg', 'data:image/jpeg;base64,/9j/', 4)
    fs.finish()
    const out = await runLine('sh /home/ada/plain.jpg', ctx)
    expect(out.code).toBe(1)
    expect(out.stderr).toContain('not a script')
  })
})

describe('tiv', () => {
  /** A page that draws nothing but records the size it was asked for. */
  function withImage(ctx: ShellCtx) {
    const asked: [number, number][] = []
    ctx.host = {
      ...ctx.host,
      image: async (_src, cols, rows) => {
        asked.push([cols, rows])
        return '▀▀'
      },
    }
    const { fs } = boot()
    void fs
    return asked
  }

  function picture(script?: string) {
    const machine = boot()
    const bytes = jpeg(script ?? '')
    machine.fs.begin()
    machine.fs.writeBinary(
      machine.ctx.user,
      '/home/ada/p.jpg',
      `data:image/jpeg;base64,${bytes.toString('base64')}`,
      bytes.length,
    )
    machine.fs.finish()
    return machine
  }

  it('draws the picture through the page', async () => {
    const { ctx } = picture()
    const asked = withImage(ctx)
    const out = await runLine('tiv /home/ada/p.jpg', ctx)
    expect(out.code).toBe(0)
    expect(out.stdout).toContain('▀▀')
    expect(asked).toHaveLength(1)
  })

  it('says when this terminal cannot draw, instead of printing codes', async () => {
    const { ctx } = picture()
    const out = await runLine('tiv /home/ada/p.jpg', ctx)
    expect(out.code).toBe(1)
    expect(out.stderr).toContain('cannot draw images')
  })

  it('refuses a file that is not an image', async () => {
    const { ctx } = picture()
    withImage(ctx)
    const out = await runLine('tiv /home/ada/hello.log', ctx)
    expect(out.code).toBe(1)
    expect(out.stderr).toContain('not an image')
  })

  it('warns that the picture carries a script, without running it', async () => {
    const { ctx } = picture('#!/bin/sh\necho nope\n')
    withImage(ctx)
    const out = await runLine('tiv /home/ada/p.jpg', ctx)
    expect(out.code).toBe(0)
    expect(out.stdout).toContain('carries a script')
    // Drawing it must not execute anything.
    expect(out.stdout).not.toContain('nope')
  })

  it('takes the size it is given', async () => {
    const { ctx } = picture()
    const asked = withImage(ctx)
    await runLine('tiv -w 40 -h 12 /home/ada/p.jpg', ctx)
    expect(asked[0]).toEqual([40, 12])
  })
})
