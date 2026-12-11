# home

一个用终端读的个人主页。打开就是一个访客会话：先打印个人陈述、照片和三个可点的栏目，提示符在页面下方等待。`hello` 是一个真正可执行的脚本（`/usr/local/bin/hello`），运行它先回显 `Hello, World!`，再拉起这张首页。`help` 给短列表，`help all` 给完整指南。`ls`、`cat`、`grep`、`find` 打开文件，`wget` 下载，`vim` 编辑访客留言。构建产物是一个静态站，可以放在 GitHub Pages 上。

```bash
npm install
npm test        # 264 个用例
npm run dev     # http://localhost:5173
npm run cli -- ls /home/owner   # 同一套内核，在真终端里
```

登录界面不拦人：页面默认以 `guest` 自动进入，`guest` 的 home 只存在于这次标签页，刷新即忘。`/etc/issue` 与 `login:` 那道门还留在文件里，但不再打印；`su owner` 仍要密码，`root` 是唯一保留密码的账户，密码哈希在 `content/etc/shadow`。

---

## 站点结构

首页不是一张硬编码的 HTML，而是由三份数据拼出来：

```text
content/etc/sections        栏目表：id | label | note | path
content/etc/landing         首页：照片、名字、一句身份、个人陈述
content/usr/local/bin/hello 可执行脚本：回显 Hello World，再拉起首页
content/home/owner/works/index.txt  工作页的顺序：current / archive
content/home/owner/works/honors.txt 荣誉：标题 | 说明，一行一条
```

`packages/core/src/site/pages.ts` 只负责“读文件、拼出页面模型”，`packages/web/src/ui/pageview.ts` 只负责“把模型画成版面”。所以加一个栏目是数据改动：

1. 在 `content/etc/sections` 加一行，例如 `journal | Journal | notes from the week | /home/owner/journal`。
2. 建 `content/home/owner/journal/`，放 `.md` 或 `.txt`。
3. 刷新：`home` 页面和 `open journal` 都会出现它。没有专门渲染器的栏目会按目录自动列成一页。

`home` 的每个栏目是一行大号字；点一行进栏目，点一条进正文，从首页到任何一页不超过三次操作。`/etc/sections`、`/etc/landing` 和 `works/index.txt` 里的 `PLACEHOLDER` 注释标出了应该增删的位置；首页底部那行灰字是同一个提示在页面上的样子。

荣誉有两个来源：项目或论文 `about.log` 里的 `[Award]:` 会自动列进工作页的“荣誉”栏；背后没有项目的奖（奖学金、竞赛奖）写在 `works/honors.txt`，一行一条 `标题 | 说明`。中文版放一份 `honors.txt.zh` 即可。

---

## 设计思路

三句话：

**`content/` 是硬盘，`packages/core` 是内核，`packages/web` 是显示器。** 命令行不画像素，只返回一个结构体；终端不解析业务，只负责呈现。

**文件系统有三种路径。** `image` 是构建产物（只读、共享），`local` 是这台浏览器写的（可写、刷新后仍在），`/proc` 是读取时才生成的（不占一个字节）。删除用墓碑，`restore` 撤销墓碑——这就是 overlayfs。

**权限是 DAC，不是角色。** 每个文件有 owner / group / mode，父目录要 `x`，sticky 只限制删除，`setuid` 在 exec 时换 euid。root 不是特例：它是「持有全部 capability 的账户」，非 root 账户可以从 `/etc/caps` 拿到某一个。

由此带来的两条硬规则：

- `packages/core` 不 import `packages/web`，也不碰 `window` / `document` / `indexedDB`。平台能力全靠 `Runtime`、`Host`、`Store` 三个端口注入。
- 权限在终端里是真的，但**不是访问控制**：`/fs/etc/shadow` 是静态文件，`fetch` 直接取走。这是这个项目的诚实之处，也是彩蛋的入口。

---

## 使用方式

### 中英文

顶栏最右边的 `中文` / `EN` 一键切换语言，选择记在浏览器里；第一次打开时跟随浏览器语言。终端里也可以：

```sh
lang            # 在英文和中文之间切换
lang zh         # 只看中文
lang en         # 只看英文
```

英文仍是 `content/` 里的原文件，中文是它的 `.zh` 邻居：`/etc/landing.zh`、`/etc/sections.zh`、`/etc/motd.zh`。删掉某个 `.zh` 文件，那一页就回退到英文；新增翻译不需要改代码。页面自身的按钮、栏目标签和计数在 `packages/core/src/config/i18n.ts`。

### 浏览

```sh
hello                 # 回显 Hello, World!，再拉起首页
home                  # 首页：陈述 + 照片 + 栏目索引
index                 # 栏目与目录的地图；标签点开栏目，路径列出目录
help                  # 短列表
help all              # 完整指南（分页器）
work                  # 荣誉、当前项目、归档、研究
notes                 # 笔记索引：每个架子一栏，点一条直达
about                 # 长一点的陈述、CV、联系方式
open <id>             # 按 /etc/sections 里的 id 打开任意栏目
ls -l /home/owner     # -n 关掉图标，-a 显示隐藏文件
tree -p -L 2          # -p 显示权限位
cat about.txt         # .md/.txt 会按页面排版
md about.md           # 在浏览器里渲染 Markdown
pdf me.pdf            # 在浏览器里打开 PDF
```

页面里的 `q` 或 `Esc` 关闭，`1`–`3` 直接换栏目，`open <id>` 在任何页面都能换栏目。

### 账户与权限

```sh
id                    # uid、gid、所有组
capsh                 # 当前持有哪些 capability
sudo -u root id       # wheel 成员可用，要求本人密码
passwd                # 改自己的密码（/bin/passwd 是 4755）
su owner              # 切到另一个账户
```

### 系统

```sh
mount                 # 读 /proc/mounts
df -h                 # 按挂载点统计
free                  # 读 /proc/meminfo
cat /proc/self/status # 这个 pane 的 uid、组、主机名
uname -a
```

### 设备

```sh
ls /dev                    # style、speaker、null
cat /dev/style             # 每台设备都有一页说明书
mount -l                   # 这个会话挂上了什么
mount style 1              # 换主题，挂载表同时多一行 devstyle
umount style               # 交还浏览器偏好，那一行消失
mount speaker              # 播放 site.bgm，默认 ~/music/long-long-day.mp3，初始音量 10
mount speaker ~/music/x.mp3  # 播放文件系统里的另一个音频
mount speaker off          # 暂停；再挂一次从原处继续
mount speaker volume 40    # 只改这次会话的音量，刷新回到 10
style get                  # 页面现在用的每一个值
style set --bg=#fafafa     # 只改一个元素，本会话有效
style dump > mine.theme    # 把眼前的样子存成主题文件
mount style mine.theme     # 穿上刚才那份文件
echo gone > /dev/null      # 只吞不存
```

音量与曲目都在 `packages/core/src/config/site.ts`：`bgm` 是默认曲目（设为 `''` 就没有音乐），`speakerVolume` 是初始音量（0–100）。`cat /dev/speaker` 会把这两个值打印出来。**打开页面不会出声**，只有你敲了 `mount speaker` 才有声音；`<audio>` 也是那一刻才创建，之前一个字节都不下载。

音乐是**文件**，不是代码里的常量：字节在 `content/home/owner/music/`，所以 `ls`、`stat`、`wget` 和扬声器看到的是同一个东西。浏览器端只有一个 `<audio>`（`packages/web/src/ui/audio.ts`），循环播放，`preload='none'`，挂载前不下载。

设备是会话级的：两个标签页各挂各的，刷新即忘；`style` 的选择仍记在浏览器里，音量不记（刷新后回到 `speakerVolume`）。真终端没有 `style` 和 `speaker`，`mount -l` 会直接说明原因。

### 留言板

留言板就是访客的 home。新账号建号时会从 `/etc/skel` 铺一份指南进去
（`about.txt`），里面有完整流程；`/home/ada` 是 0755，可以直接进去看她留下的线索。

```sh
cat about.txt         # 指南：这是你的工作目录
vim your-name.txt     # 写一条
scp                   # 从本机上传文件
mail --user you@example.com
mail -m "subject"
mail add .
mail push             # 只 POST 到 site.webhookUrl
cd ../owner           # 我的目录
cd ../ada             # 一个朋友的目录，也能读
```

### 脚本与批处理

一个脚本就是一份文本，每一行走的都是同一个解释器，所以脚本和你手敲没有两种行为：

```sh
tour                  # 这台机器自带的导览（/usr/local/bin/tour）
garden                # 长一棵树，一行一行显现
rain                  # 一屏落字
skin                  # 用命令行改页面配色
sh script.sh a b      # 跑一个文件，$1=a、$2=b
sh -x script.sh       # 每行先打印再执行
sh -e script.sh       # 第一行失败就停
source helpers.sh     # 读进当前 pane，函数会留下
cat /usr/local/bin/tour   # 脚本是文本，可以读、可以改
```

PATH 上以 `#!` 开头的文件可以按名字直接跑。`sh` 像子 shell 一样不留下定义，
`source` 会留下。位置参数、`$0` 都有。

动画不是「循环 + sleep」：这个 shell 一条命令跑完才打印，所以计时只能由渲染层
负责。`anim type` / `anim fade` 输出 OSC 5522 标记，页面按它逐字或逐行显现；
管道和重定向看到的仍是纯文本。`banner` 把一句话排成五行方块字，`frame` 画个框。

### 窗格

`Ctrl-b` 之后：`%` 左右分屏，`"` 上下分屏，方向键或 `hjkl` 移动，`x` 关闭，`c` 新窗口，`n`/`p` 切换。

### 彩蛋

#### 一、一个可以被查证的谜题

`cd ../ada` 之后有 `hello.log` 和 `message.json`：她说自己为了远程维护开了个网络服务，
也说自己弄丢了 `id_rsa`；另一个人的留言说那把钥匙「在线上」。这两句话都可以验证：

```sh
ip                        # 有 LAN 地址，但服务只绑在环回上
ss                        # 127.0.0.1:8080 httpd，以 root 身份跑
curl http://127.0.0.1:8080/root/backup/   # 列出一个 0700 的目录
curl -O http://127.0.0.1:8080/root/backup/id_rsa
chmod 600 id_rsa          # 下载落在 umask 上，ssh 会拒绝太开放的私钥
ssh -i id_rsa root@127.0.0.1
```

权限是真的：你的 shell 读不了 `/root/backup/id_rsa`，但那个 httpd 是 root，
所以它读得出来。剩下的路自己走。`/var/log/auth.log` 和 `/root/server.log`
里有这台机器的日志，包括那次没有成功的扫描。

#### 二、一小箱终端老玩具

```sh
fortune | cowsay          # 一句鸡汤，由一头牛说出来
fortune | cowthink        # 想一想，气泡是圆的
fortune | cowsay | lolcat # 再涂成彩虹
```

`fortune` 从 `/usr/share/fortune/*.fortune` 里挑一句（`%` 分隔条目），
`cowsay` 把话包进气泡再画一头牛，`lolcat` 给每个字符上色。三者都是普通命令，
所以管道、重定向、`md` 全都照旧。

| 命令 | 做什么 |
| --- | --- |
| `fortune [-L] [-f 文件] [-s] [序号]` | 鸡汤、禅、程序格言；给序号就固定输出，便于引用 |
| `cowsay` / `cowthink` | `-l` 列出牛，`-f` 选牛，`-e` 眼睛，`-T` 舌头，`-W` 气泡宽度 |
| `figlet [-L] [-f 字体] [-w 宽] [-c\|-l\|-r] [-k]` | 真正的 FIGlet 字体；`-L` 列出字体，`-k` 关掉字距压缩 |
| `lolcat [-f N] [-S N] [-p] [-i] [文件]` | 彩虹；`-f` 换色速度，`-S` 每行错开，`-p` 只用亮色 |
| `aafire [-f 帧] [-r 行] [-c 列] [-s 种子]` | aalib 的火：一叠帧，逐行显现 |
| `nc -l 7777` / `nc 7777 文本` | 两个 pane 之间的一条连接；监听时 `ss` 能看到 |
| `sh -i >& /dev/tcp/127.0.0.1/7777 0>&1` | 把 shell 交给连接的另一端 |
| `tiv photo.jpg` | 用字符把图片画在终端里，两行像素一个字符 |
| `sh photo.jpg` | 图片尾巴上若有 `#!` 脚本，执行它 |
| `sl` | 你把 `ls` 敲反了，火车就来了 |
| `yes \| head -n 3` | 二十个 y，拦住之后剩三个 |
| `rev` / `cal 11 2026` / `matrix` | 反转、月历、一屏落字 |
| `apt-get moo` | Have you mooed today? |
| `make me a sandwich` | What? Make it yourself. |
| `sudo make me a sandwich` | Okay. |
| `hollywood` | 看起来很忙，正好 24 行 |
| `campfire` | 火 + 大字 + 一头牛，一条脚本把三者串起来 |

`figlet` 用的是**真正的 `.flf`**，figlet 从 1991 年用到现在的那套格式，所以你本机 `/usr/share/figlet` 里的字体可以直接拷进来：

```sh
figlet -L                              # 这台机器带的字体
figlet -f /home/ada/mine.flf hello      # 按路径也行
cat /usr/share/figlet/standard.flf      # 字体是一份文本，能读、能改、能 cp
fortune | figlet                        # 一句鸡汤，排成大字
fortune | figlet | lolcat               # 再涂一遍
```

`aafire` 是 aalib 那把火：底行永远是热的，每往上一格就随机减热，边缘会横向漂一格，所以火苗会晃。它没有循环，也没有定时器——一条命令的输出是一个字符串，所以它给出的是一叠帧，每帧逐行显现，按键可以跳过。`-s` 固定随机数，同一种子画出同一堆火。

牛、鸡汤、字体都是文件：

```sh
cat /usr/share/cowsay/tux.cow        # 一头企鹅的 ASCII
cat /usr/share/fortune/tao.fortune   # 道德经，% 分隔
cat /usr/share/figlet/standard.flf   # 六个字母高的一副字体
cowsay -f tux 你好                    # 换一头牛，不用改代码
```

往 `/usr/share/cowsay/` 放一份 `my.cow`，`cowsay -l` 立刻能看到；往 `/usr/share/figlet/` 放一份 `mine.flf`，`figlet -L` 也一样。中文是两格，气泡按显示宽度排，所以中文的牛说话时气泡仍然是矩形。

#### 三、两个窗格之间的一条连接

`/dev/tcp/HOST/PORT` 在这里是一个**真能连上的东西**：`Ctrl-b %` 分屏之后，一栏 `nc -l 7777`
听着，另一栏把 shell 交给它。

```sh
# 右栏
nc -l 7777

# 左栏（Ctrl-b 之后方向键切过去）
sh -i >& /dev/tcp/127.0.0.1/7777 0>&1
```

右栏会收到 `Connection from 127.0.0.1:7777.` 和对方的提示符，之后你打的每一行都在左栏执行，
结果通过连接回到右栏。这是反弹 shell 的形状，而它诚实的部分是**它不是什么**：

| 它有 | 它没有 |
| --- | --- |
| 两个 pane 之间真实的双向字节流 | 任何 socket 系统调用：两端都是同一个页面里的函数 |
| `ss` 能看到 `nc` 占的端口 | 跨标签页、跨机器的路由（主机名被忽略） |
| 一个真的会跑命令的 shell | 新进程：`ps` 里没有第二个 shell，因为它就是同一个 pane |

`sh -i` 之所以能成立，是因为两件的组合：`>&` 把 stdout 和 stderr 都交给连接，
`0>&1` 把 stdin 也接到同一个连接上。`0>&1` 在没有 socket 时会被明确拒绝——一个靠字符串
传 I/O 的 shell 没有文件描述符可以复制，含糊地接受它才是撒谎。

#### 四、一张会执行的图片

`content/home/ada/Otis Steel Company.jpg` 是一张真的 JPEG，**尾巴上多了一段脚本**。

```sh
tiv '../ada/Otis Steel Company.jpg'      # 画出照片，一个字都不执行
sh  '../ada/Otis Steel Company.jpg'      # 不画，只跑尾巴里的脚本
```

原理是解码器与 shell 读的是两个不同的截止位置：JPEG 在 `FF D9`（EOI）结束，
解码器到那里就停；后面的字节对它是垃圾，对 shell 是文本。于是同一个文件有两个读者，
互不干扰。这就是 polyglot——真实的技巧，不是比喻。

`tiv` 用 `▀`（UPPER HALF BLOCK）把两行像素塞进一个字符格：前景色画上半格，背景色
画下半格。尺寸按短边缩放，所以竖直的照片保持竖直。解码由页面完成（`Host.image` 端口），
shell 只负责排版和打印——真终端没有这个端口，就会诚实地说画不了。

执行它的时候：`figlet` 报幕 → 打印说明 → `sh -i >& /dev/tcp/127.0.0.1/7777 0>&1`。
没人监听就 `Connection refused`，有人在另一个 pane 里 `nc -l 7777` 就会拿到一个真 shell。

这是一个**关于「看见」的练习**：一个文件可以被展示、也可以被执行，而两者的差别不在文件里
——在读它的人以为自己看的是什么。`tiv` 会顺带提醒一句「这张图带着脚本」。

---

## 目录

```text
content/             访客能 cat 的页面，也是唯一发布的目录
  etc/sections       栏目表：home 与 open 读这一份
  etc/landing        首页的照片、名字、role 与陈述
  etc/               账户、权限例外、登录脚本
  etc/skel/          新账号建号时铺进 home 的指南
  home/owner/        陈述、CV、笔记、作品、开发记录
  home/owner/works/index.txt  工作页的 current / archive 顺序
  home/              每个账户的 home（含 music/ 里的默认曲目）
  home/ada/          一位朋友的家：hello.log 与 message.json 是谜题的入口
  home/ada/Otis Steel Company.jpg   一张照片，尾巴里有一个脚本
  root/backup/       0600 的私钥；shell 读不到，那个 httpd 读得到
  usr/local/bin/     随机器发布的脚本：hello、tour、garden、rain、skin、campfire
  usr/share/cowsay/  牛：ASCII 画，一份 .cow 一头
  usr/share/fortune/ 鸡汤、禅、程序格言，% 分隔条目
  usr/share/figlet/  字体：真正的 .flf，六行一副
  var/log/           这台机器自己的日志
packages/core/       内核、shell、账户、/proc：不含 DOM
  site/pages.ts      从文件拼出首页、栏目页、作品页的模型
packages/web/        浏览器终端、主题、IndexedDB
  ui/pageview.ts     页面模型 → 版面；页面不接触业务
packages/cli/        同一套 core，跑在真终端
vite/content.ts      content/ → manifest（含 mode/uid/gid）
vite/themes.ts       .theme → CSS，构建期编译
docs/design.md       设计报告：三个系统与渲染分离
```

加一个命令：在 `packages/core/src/shell/commands/` 里追加一项，`help`、`man`、Tab 补全都会自动读到它。

加一个栏目（例如 `journal`）：在 `content/etc/sections` 加一行 `journal | Journal | ... | /home/owner/journal`，再建那个目录并放页面。`home` 页面和 `open journal` 都会自动出现；没有专门渲染器时，栏目页会递归列出目录里的文档。要自定义版面，在 `packages/core/src/site/pages.ts` 的 `openSection` 里加一个 renderer，`pageview.ts` 不用动。

加一个脚本：在 `content/usr/local/bin/` 放一份以 `#!` 开头的文本，它就能按文件名运行；`chmod` 不需要，注释里也不需要写语言。想让新访客默认拿到什么，就放进 `content/etc/skel/`。

加一个主题：在 `packages/web/src/ui/themes/` 写一份 `<name>.theme`，把名字加进 `names.ts`。主题只提供 `app.css` 读的那些值（`--bg`、`--ink-red`、`--rule-w`…），不写选择器；想加彩带或织纹这类规则，再配一份同名 `.css`。词表之外的 token、类型不对的值、`url()` 或 `;`，构建期就会报错并指出行号。

---

### 限制

没有进程和信号，所以 `Ctrl-C` 打断不了正在 `await` 的调用；没有后台任务与命令替换；没有符号链接、`tar`、`awk`。两个标签页是两台独立的机器，共享一份「最后写入者获胜」的快照。

`/dev/tcp` 也一样：它是**同一页面里两个 pane 之间**的连接，不是网络。主机名被忽略，也没有路由到另一台机器——一个连不出去的终端，说自己是终端才诚实。
