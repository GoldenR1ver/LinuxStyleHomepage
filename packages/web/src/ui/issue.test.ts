import { describe, expect, it } from 'vitest'
import { boot, rootUser } from '@home/core/testkit'
import { readIssue } from './issue'

const when = new Date(2026, 10, 9, 14, 5, 6)

/**
 * The banner is a personal design; what matters is that it comes from the
 * filesystem and that a missing file does not leave the login screen blank.
 */
describe('issue', () => {
  it('reads /etc/issue and /etc/os-release before login', () => {
    const { rt } = boot({ user: rootUser })
    const root = rootUser
    rt.fs.begin()
    rt.fs.write(root, '/etc/issue', '\\S \\n \\l\n')
    rt.fs.write(root, '/etc/os-release', 'PRETTY_NAME="Home Linux"\n')
    rt.fs.finish()
    expect(readIssue(rt, 'home', when)).toBe('Home Linux home tty1\n')
  })

  it('uses the previous banner when /etc/issue is missing', () => {
    const { rt } = boot()
    expect(readIssue(rt, 'home', when)).toBe('home Linux tty1\n\n')
  })
})
