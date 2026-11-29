/**
 * Session devices: the things a pane may attach with `mount`.
 *
 * This is deliberately not a filesystem. A device is a promise the page can
 * keep (a stylesheet, a speaker); the store only remembers which ones are
 * attached and what they were last told, so `mount`, `df` and `/proc/mounts`
 * can be derived from one place. Nothing here crosses a refresh: two tabs are
 * two machines, and this is the session they belong to.
 */
export interface AttachedDevice {
  /** The node name: `style`, `speaker`, … */
  name: string
  /** The primary state, such as a theme name or `on`. */
  value: string
  /** Extra fields that ride in the mount options, such as speaker volume. */
  options: Record<string, string>
}

export interface DeviceStore {
  list(): AttachedDevice[]
  get(name: string): AttachedDevice | undefined
  set(name: string, value: string, options?: Record<string, string>): void
  remove(name: string): boolean
}

export function createDevices(): DeviceStore {
  const rows = new Map<string, AttachedDevice>()
  return {
    list: () => [...rows.values()],
    get: (name) => rows.get(name),
    set: (name, value, options = {}) => {
      // Merge, so `mount speaker off` keeps the volume chosen earlier.
      const prior = rows.get(name)
      rows.set(name, { name, value, options: { ...prior?.options, ...options } })
    },
    remove: (name) => rows.delete(name),
  }
}
