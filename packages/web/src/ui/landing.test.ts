import { describe, expect, it } from 'vitest'
import { boot, rootUser } from '@home/core/testkit'
import { readLanding } from './landing'

const root = rootUser

function write(rt: ReturnType<typeof boot>['rt'], path: string, text: string) {
  rt.fs.begin()
  rt.fs.write(root, path, text)
  rt.fs.finish()
}

/**
 * `landing` is a personal design: the file may carry a portrait, comments and
 * a hero line. The contract is that a file becomes a landing, and that a
 * missing file still leaves a usable one.
 */
describe('landing', () => {
  it('reads a landing out of /etc/landing', () => {
    const { rt } = boot({ user: root })
    write(rt, '/etc/landing', '/home/owner/notes/me.jpg\nWelcome\n\nHello there.\n')
    const landing = readLanding(rt)
    expect(landing.hero).toBe('Welcome')
    expect(landing.body).toBe('Hello there.')
    expect(landing.portrait?.path).toBe('/home/owner/notes/me.jpg')
  })

  it('keeps a landing when /etc/landing is missing', () => {
    const { rt } = boot()
    const landing = readLanding(rt)
    expect(landing.hero.length).toBeGreaterThan(0)
    expect(landing.body.length).toBeGreaterThan(0)
  })
})
