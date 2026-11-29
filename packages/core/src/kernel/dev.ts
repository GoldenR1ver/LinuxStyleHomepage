import type { Synthetic } from './proc'
import type { User } from './types'

/**
 * `/dev`: the nodes that name a session device.
 *
 * A mountable node owns no bytes. Reading it prints the manual for the device;
 * the directory only says which devices this build knows how to attach. That
 * keeps `mount`, `umount` and `cat /dev/style` talking about the same list.
 *
 * `/dev/null` sits beside them as the one node with real device behaviour: it
 * reads empty and discards writes, and nothing is ever stored.
 */
export interface DeviceDoc {
  name: string
  summary: string
  usage: string
}

export const DEVICE_DOCS: DeviceDoc[] = [
  {
    name: 'style',
    summary: "the page's own stylesheet",
    usage: 'mount style [0|1|name|auto]',
  },
  {
    name: 'speaker',
    summary: "the page's sound, playing a file from this filesystem",
    usage: 'mount speaker [file|on|off|volume 0-100]',
  },
]

/** Mountable device names, in the order `mount -l` prints them. */
export const DEVICE_NAMES = DEVICE_DOCS.map((doc) => doc.name)

/** Nodes that exist in /dev without being mountable. */
const NODE_NAMES = [...DEVICE_NAMES, 'null']

export class DevFS implements Synthetic {
  readonly root = '/dev'

  /**
   * `attached` is the device table; `extra` lets the caller add a line per
   * device, such as the default track, without the kernel knowing about audio.
   */
  constructor(
    private readonly attached: () => { name: string; value: string }[],
    private readonly extra: (name: string) => string[] = () => [],
  ) {}

  list(path: string, _user: User): string[] | null {
    if (path === '/dev') return [...NODE_NAMES]
    return null
  }

  file(path: string, _user: User): string | null {
    if (path === '/dev/null') return ''
    const name = path.startsWith('/dev/') ? path.slice(5) : ''
    const doc = DEVICE_DOCS.find((item) => item.name === name)
    if (!doc) return null
    const row = this.attached().find((item) => item.name === name)
    return [
      `${doc.name} - ${doc.summary}`,
      '',
      `usage: ${doc.usage}`,
      row ? `status: attached (${row.value})` : 'status: not attached',
      ...this.extra(doc.name),
      '',
      `mount ${doc.name} attaches it; umount ${doc.name} detaches it.`,
      '',
    ].join('\n')
  }

  /** `/dev/null` swallows every write, the way the real node does. */
  sink(path: string): boolean {
    return path === '/dev/null'
  }
}
