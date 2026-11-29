import { DevFS } from '../kernel/dev'
import { ProcFS, type MountRow } from '../kernel/proc'
import type { Runtime } from './runtime'

/**
 * Attach the synthetic filesystems and declare the mount table.
 *
 * The three kinds of path are three mounts, and saying so out loud is what makes
 * `mount`, `df` and `/proc/mounts` agree with the implementation:
 *
 *   /      overlay  lowerdir = the build image, upperdir = this browser
 *   /proc  proc     generated on read, no bytes anywhere
 *   /tmp   tmpfs    session only, which is exactly what an ephemeral path is
 *
 * `/dev` is a fourth, smaller tree: it names the session devices `mount` can
 * attach. It also generates its content on read, and it shares the same table.
 */
export function installProc(rt: Runtime) {
  rt.fs.setSynthetic(
    new ProcFS({
      hostname: rt.site.hostname,
      release: '6.1-home',
      machine: 'x86_64',
      boot: Date.now(),
      procs: () => rt.procs(),
      mounts: () => mountTable(rt),
    }),
  )
  rt.fs.addSynthetic(
    new DevFS(
      () => rt.devices.list(),
      // The speaker names the file it plays by default and the level it starts
      // at, so `cat /dev/speaker` says both without the kernel knowing what
      // audio is.
      (name) =>
        name === 'speaker'
          ? [rt.site.bgm ? `default: ${rt.site.bgm}` : 'default: no track', `volume: ${rt.site.speakerVolume}`]
          : [],
    ),
  )
  // A tmpfs holds nothing across a reboot, and neither does this.
  rt.fs.markEphemeral('/tmp')
}

export function mountTable(rt: Runtime): MountRow[] {
  const rows: MountRow[] = [
    { device: 'content', dir: '/', type: 'overlay', options: 'rw,lowerdir=/image,upperdir=local' },
    { device: 'proc', dir: '/proc', type: 'proc', options: 'ro,nosuid,nodev,noexec' },
    { device: 'tmpfs', dir: '/tmp', type: 'tmpfs', options: 'rw,nosuid,nodev,size=64m' },
  ]
  for (const device of rt.devices.list()) {
    const options = [
      `${device.name}=${device.value}`,
      ...Object.entries(device.options).map(([key, value]) => `${key}=${value}`),
    ]
    rows.push({
      device: `dev${device.name}`,
      dir: `/dev/${device.name}`,
      type: 'devfs',
      options: `rw,${options.join(',')}`,
    })
  }
  return rows
}
