import { describe, expect, it } from 'vitest'
import { boot, rootUser } from '../testkit'
import { runLine } from '../shell/runner'
import type { ShellCtx } from '../shell/context'

function writableStyle(ctx: ShellCtx) {
  let worn = 'swiss'
  ctx.host = {
    ...ctx.host,
    style: {
      list: () => ['swiss', 'terminator'],
      current: () => worn,
      set(name: string) {
        worn = name
        return true
      },
      auto() {
        worn = 'swiss'
        return worn
      },
    },
  }
  return () => worn
}

/** A page that records what the shell asked it to play. */
function fakeAudio(ctx: ShellCtx, options?: { refuse?: boolean; level?: number }) {
  const calls: string[] = []
  let level = options?.level ?? 40
  ctx.host = {
    ...ctx.host,
    audio: {
      async play(src: string) {
        calls.push(src)
        return !options?.refuse
      },
      stop() {
        calls.push('stop')
      },
      volume: () => level,
      setVolume(next: number) {
        level = next
        return true
      },
    },
  }
  return { calls, level: () => level }
}

/** Put a real binary node in the overlay, the way the build image would. */
function addTrack(ctx: ShellCtx, fs: ReturnType<typeof boot>['fs'], path: string) {
  const dir = path.slice(0, path.lastIndexOf('/'))
  fs.begin()
  if (dir) fs.mkdir(ctx.user, dir, { parents: true })
  fs.writeBinary(ctx.user, path, 'data:audio/mpeg;base64,SUQz', 8)
  fs.finish()
}

/**
 * `/dev` is the session-device layer: a node names a page capability, and the
 * mount table is derived from what is attached. The exact option string is a
 * formatting choice; the derivation and the refusal are the contract.
 */
describe('/dev', () => {
  it('names the session devices and prints their manual', async () => {
    const { ctx } = boot()
    const names = (await runLine('ls /dev', ctx)).stdout ?? ''
    expect(names).toContain('style')
    expect(names).toContain('speaker')
    expect((await runLine('cat /dev/style', ctx)).stdout).toContain('mount style')
  })

  it('refuses writes to a device node and discards them in /dev/null', async () => {
    const root = boot({ user: rootUser })
    const write = await runLine('echo x > /dev/style', root.ctx)
    expect(write.code).toBe(1)
    expect(write.stderr).toContain('Read-only file system')
    expect(root.fs.exportLayer().map(([path]) => path)).not.toContain('/dev/style')

    // /dev/null is the one node that accepts a write and stores nothing.
    expect((await runLine('echo gone > /dev/null', root.ctx)).code).toBe(0)
    expect((await runLine('cat /dev/null', root.ctx)).stdout).toBe('')
    expect(root.fs.exportLayer().map(([path]) => path)).not.toContain('/dev/null')
  })

  it('turns an attached device into a row mount, df and /proc/mounts share', async () => {
    const { ctx } = boot()
    const worn = writableStyle(ctx)

    expect((await runLine('mount style 1', ctx)).code).toBe(0)
    expect(worn()).toBe('terminator')

    const rows = (await runLine('mount', ctx)).stdout ?? ''
    expect(rows).toContain('devstyle on /dev/style type devfs')
    expect((await runLine('cat /proc/mounts', ctx)).stdout).toContain('devstyle /dev/style devfs')
    expect((await runLine('df', ctx)).stdout).toContain('/dev/style')

    expect((await runLine('umount style', ctx)).code).toBe(0)
    expect(worn()).toBe('swiss')
    expect((await runLine('mount', ctx)).stdout).not.toContain('devstyle')
  })

  it('stays silent until the speaker is mounted, and starts at the page level', async () => {
    const { ctx, fs } = boot({ bgm: '/home/ada/music/track.mp3' })
    addTrack(ctx, fs, '/home/ada/music/track.mp3')
    // The page states its starting level; the shell must not invent one.
    const audio = fakeAudio(ctx, { level: 10 })

    // Arriving, logging in and reading the page never makes a sound.
    for (const line of ['ls /dev', 'cat /dev/speaker', 'mount -l', 'mount', 'index', 'ls ~']) {
      await runLine(line, ctx)
    }
    expect(audio.calls).toEqual([])
    expect((await runLine('mount -l', ctx)).stdout).toContain('not attached')

    // Only the mount plays, and it adopts the level the page reports.
    expect((await runLine('mount speaker', ctx)).stdout).toContain('volume=10')
    expect(audio.calls).toHaveLength(1)
    expect(audio.level()).toBe(10)
  })

  it('plays the configured track through the host', async () => {
    const { ctx, fs } = boot({ bgm: '/home/ada/music/track.mp3' })
    addTrack(ctx, fs, '/home/ada/music/track.mp3')
    const audio = fakeAudio(ctx)

    expect((await runLine('mount speaker', ctx)).code).toBe(0)
    // The shell hands over the URL it read from the filesystem.
    expect(audio.calls).toEqual(['data:audio/mpeg;base64,SUQz'])

    expect((await runLine('mount', ctx)).stdout).toContain('devspeaker on /dev/speaker type devfs')

    expect((await runLine('mount speaker off', ctx)).code).toBe(0)
    expect(audio.calls.at(-1)).toBe('stop')

    expect((await runLine('umount speaker', ctx)).code).toBe(0)
    expect((await runLine('mount', ctx)).stdout).not.toContain('devspeaker')
  })

  it('says so when the page cannot honour the device', async () => {
    const { ctx, fs } = boot({ bgm: '/home/ada/music/track.mp3' })
    addTrack(ctx, fs, '/home/ada/music/track.mp3')

    // A real terminal has no audio at all.
    const noAudio = await runLine('mount speaker', ctx)
    expect(noAudio.code).toBe(1)
    expect(noAudio.stderr).toContain('no audio')

    // A page that refuses to start says so, instead of pretending it played.
    fakeAudio(ctx, { refuse: true })
    expect((await runLine('mount speaker', ctx)).code).toBe(1)

    // A path that is not audio never reaches the host.
    const text = await runLine('mount speaker about.md', ctx)
    expect(text.code).toBe(1)
    expect(text.stderr).toContain('not an audio file')
  })
})
