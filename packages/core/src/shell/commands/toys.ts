import { motion, padEndDisplay } from '../../kernel/text'
import { FsError } from '../../kernel/vfs'
import type { CommandSpec } from './types'

/**
 * The other half of the toy box: the commands you run because someone told you
 * to, or because you typed `ls` too fast.
 *
 * None of them pretends to be a program. There is no process here, no timer and
 * no signal, so a "live" animation is impossible by construction; `sl` is a
 * filmstrip and `matrix` is one frame, and both say so in their manual. That is
 * more honest than a fake `sleep`.
 */

const TRAIN = [
  '      ====        ________                ___________ ',
  '  _D _|  |_______/        \\__I_I_____===__|_________| ',
  '   |(_)---  |   H\\________/ |   |        =|___ ___|   ',
  '   /     |  |   H  |  |     |   |         ||_| |_||   ',
  '  |      |  |   H  |__--------------------| [___] |   ',
  '  | ________|___H__/__|_____/[][]~\\_______|       |   ',
  '  |/ |   |-----------I_____I [][] []  D   |=======|__ ',
  '__/ =| o |=-~~\\  /~~\\  /~~\\  /~~\\ ____Y___________|__ ',
  ' |/-=|___|=    ||    ||    ||    |_____/~\\___/        ',
  '  \\_/      \\O=====O=====O=====O_/      \\_/            ',
]

export const toyCommands: CommandSpec[] = [
  {
    name: 'sl',
    group: 'text',
    summary: 'a locomotive, because you typed ls',
    usage: 'sl [-a]',
    manual: [
      'The train. `sl` is what you get when `ls` comes out in the wrong order.',
      'Here it is a filmstrip rather than a moving picture: this shell prints a command\'s whole output at once and has no clock to animate against, so the train arrives as three frames with the smoke drifting across them.',
      '-a adds the smoke.',
    ].join('\n'),
    run(_ctx, args) {
      for (const arg of args) {
        if (arg !== '-a' && arg !== '-al' && arg !== '-la') throw new FsError('EINVAL', `sl: invalid option -- ${arg}`)
      }
      const rows: string[] = []
      if (args.length) {
        rows.push(motion('fade', 40, '                    (  )   (   )  )'))
        rows.push(motion('fade', 50, '                     ) (   )  (  ('))
        rows.push(motion('fade', 60, '                     ( )  (    ) )'))
      }
      // Three frames, each a little flatter, so the train reads as arriving.
      TRAIN.forEach((line, index) => rows.push(motion('fade', 30 + index * 8, line)))
      rows.push('')
      rows.push(motion('type', 60, '  the locomotive has arrived, and your `ls` is still wrong.'))
      rows.push('')
      return { code: 0, stdout: `${rows.join('\n')}\n` }
    },
  },
  {
    name: 'yes',
    group: 'text',
    summary: 'print a line over and over',
    usage: 'yes [text...]',
    manual: [
      'Print its argument, or y, again and again — for twenty lines. A real yes never stops, and neither does a real one here: what stops it is the twenty-line cap, because this shell has no signals and a command that never returned would freeze the pane with no way out.',
      '  yes | head -n 3          works: head takes three and the pipe ends',
    ].join('\n'),
    run(_ctx, args) {
      const line = args.length ? args.join(' ') : 'y'
      const rows = Array.from({ length: 20 }, () => line)
      return {
        code: 0,
        stdout: `${rows.join('\n')}\n(yes stopped after 20 lines; there are no signals here, so nothing could interrupt it.)\n`,
      }
    },
  },
  {
    name: 'rev',
    group: 'text',
    summary: 'reverse each line',
    usage: 'rev [file...]',
    manual: 'Print each line backwards, character by character. A wide character is one unit, so 中文 stays 文 中 rather than splitting a code point in half.',
    readsStdin: (args) => args.length === 0,
    run(ctx, args, stdin) {
      const text = args.length
        ? args
            .map((arg) => {
              const node = ctx.rt.fs.read(ctx.user, arg)
              if (node.encoding !== 'utf8') throw new FsError('EINVAL', `${arg}: binary file`)
              return node.content
            })
            .join('')
        : stdin
      const rows = text.split(/\r?\n/).map((line) => [...line].reverse().join(''))
      return { code: 0, stdout: `${rows.join('\n').replace(/\n+$/, '')}\n` }
    },
  },
  {
    name: 'cal',
    group: 'text',
    summary: 'print a calendar',
    usage: 'cal [month] [year]',
    manual: 'Print one month, or the whole year. Without arguments, the month this page is running in. Monday is the first column, the way cal -m does it here.',
    run(_ctx, args) {
      if (args.length > 2) throw new FsError('EINVAL', 'too many arguments')
      const now = new Date()
      const year = args[1] ? Number(args[1]) : now.getFullYear()
      const month = args[0] ? Number(args[0]) : now.getMonth() + 1
      if (!Number.isInteger(year) || year < 1 || year > 9999) throw new FsError('EINVAL', `${args[1]}: not a year`)
      if (args[0] && (!Number.isInteger(month) || month < 1 || month > 12)) {
        throw new FsError('EINVAL', `${args[0]}: not a month`)
      }
      return { code: 0, stdout: `${monthCalendar(year, month)}\n` }
    },
  },
  {
    name: 'matrix',
    group: 'text',
    summary: 'one frame of falling glyphs',
    usage: 'matrix [rows]',
    manual: [
      'Print a screen of falling characters. One frame, not an animation: the reveal is a fade, so the lines arrive one after another and read as rain.',
      'The glyphs come from a fixed set, drawn from the columns available, so a narrow pane gets a narrow frame instead of a wrapped mess.',
      'rows defaults to 18, and is capped at 40.',
    ].join('\n'),
    run(ctx, args) {
      const asked = args[0] ? Number(args[0]) : 18
      if (!Number.isInteger(asked) || asked < 1) throw new FsError('EINVAL', `${args[0]}: not a row count`)
      const rows = Math.min(40, asked)
      const width = Math.max(20, Math.min(ctx.columns ? ctx.columns - 2 : 76, 76))
      const glyphs = '01ｱｲｳｴｵｶｷｸｹｺｻｼｽｾｿﾀﾁﾂﾃﾄﾅﾆﾇﾈﾉﾊﾋﾌﾍﾎﾏﾐﾑﾒﾓﾔﾕﾖﾗﾘﾙﾚﾛﾜﾝ'
      const lines: string[] = []
      for (let row = 0; row < rows; row++) {
        let line = ''
        for (let col = 0; col < width; col += 1) {
          // A sparse grid with a bright head, so the frame reads as rain.
          const seed = (row * 37 + col * 17) % 11
          if (seed < 5) line += ' '
          else line += glyphs[(row * 7 + col * 3) % glyphs.length] ?? '0'
        }
        lines.push(motion('fade', 30 + row * 6, line))
      }
      return { code: 0, stdout: `\n${lines.join('\n')}\n\n` }
    },
  },
  {
    name: 'hollywood',
    group: 'text',
    summary: 'look busy',
    usage: 'hollywood',
    manual: 'A wall of plausible security noise, which is the whole joke: nothing on this page is running, and none of these lines are real. It prints once and stops, because there is nothing behind it to keep printing.',
    run(_ctx) {
      const noise = [
        'session opened for user root by (uid=0)',
        'sshd[2011]: Failed password for invalid user admin from 10.0.0.7',
        'kernel: [  412.881] IN=eth0 OUT= MAC=02:42:ac:11:00:02 SRC=10.0.0.7',
        'nmap: Starting Nmap 7.94 ( https://nmap.org )',
        'tcpdump: listening on eth0, link-type EN10MB',
        'snort[884]: [1:2001219:20] ET SCAN Potential SSH Scan',
        'sudo: pam_unix(sudo:auth): authentication failure; logname= uid=0',
        'cron[1201]: (root) CMD (/usr/local/bin/backup --quiet)',
        'systemd[1]: Started Daily apt download activities.',
        'audit[992]: type=USER_AUTH msg=audit(1700000000.412:88): pid=992',
        'sshd[2041]: Accepted publickey for ada from 127.0.0.1 port 41566',
        'kernel: [  418.002] device eth0 entered promiscuous mode',
      ]
      const lines: string[] = []
      for (let i = 0; i < 24; i++) {
        const fresh = noise[i % noise.length] ?? ''
        const stamp = `[${String(4 + Math.floor(i / 3)).padStart(3, ' ')}.${String((i * 137) % 1000).padStart(3, '0')}]`
        const column = String((i * 7) % 60).padStart(3, ' ')
        lines.push(`${stamp} ${padEndDisplay(column, 3)} \x1b[32m${fresh}\x1b[0m`)
      }
      return { code: 0, stdout: `${lines.join('\n')}\n\n(Hollywood: 24 lines, all invented. Nothing here is running.)\n` }
    },
  },
  {
    name: 'apt-get',
    group: 'text',
    summary: 'the one apt-get command that always works',
    usage: 'apt-get moo',
    manual: [
      'There is no package manager here — the disk is a build, and nothing installs. But every Debian user knows the one command that is not about packages:',
      '',
      '  apt-get moo        Have you mooed today? /',
      '',
      'Any other operation answers with the error apt-get would give, which is the second half of the joke.',
    ].join('\n'),
    run(_ctx, args) {
      const operation = args[0] ?? ''
      if (operation === 'moo') {
        return {
          code: 0,
          stdout: [
            '                 (__) ',
            '                 (oo) ',
            '           /------\\/ ',
            '          / |    ||  ',
            '         *  /\\---/\\  ',
            '            ~~   ~~  ',
            '..."Have you mooed today?"...',
            '',
          ].join('\n'),
        }
      }
      if (!operation) return { code: 1, stderr: 'apt-get: no operation given; try apt-get moo\n' }
      return { code: 100, stderr: `E: Invalid operation ${operation}\n` }
    },
  },
  {
    name: 'make',
    group: 'text',
    summary: 'build a target, or refuse politely',
    usage: 'make [target...]',
    manual: [
      'There is no Makefile on this machine, so `make` answers with the error every programmer has seen:',
      '',
      '  make: *** No rule to make target \'...\'.  Stop.',
      '',
      'With one exception, which is the oldest joke in the shell:',
      '',
      '  make me a sandwich       What? Make it yourself.',
      '  sudo make me a sandwich  Okay.',
    ].join('\n'),
    run(_ctx, args) {
      const target = args.join(' ')
      if (/^me a sandwich$/i.test(target.trim())) return { code: 1, stderr: 'What? Make it yourself.\n' }
      return { code: 2, stderr: `make: *** No rule to make target '${target || 'all'}'.  Stop.\n` }
    },
  },
]

/** One month, Monday first, ISO column widths. */
function monthCalendar(year: number, month: number): string {
  const names = [
    'January',
    'February',
    'March',
    'April',
    'May',
    'June',
    'July',
    'August',
    'September',
    'October',
    'November',
    'December',
  ]
  const title = `${names[month - 1] ?? ''} ${year}`
  const first = new Date(Date.UTC(year, month - 1, 1))
  // getUTCDay: 0 is Sunday. The grid starts on Monday, so Sunday becomes 6.
  const offset = (first.getUTCDay() + 6) % 7
  const days = new Date(Date.UTC(year, month, 0)).getUTCDate()

  const rows: string[] = [title, 'Mo Tu We Th Fr Sa Su']
  let line = '   '.repeat(offset)
  for (let day = 1; day <= days; day++) {
    // Three cells per day: two for the number, one for the gap. Without the gap
    // the 9th and the 10th run together as " 910".
    line += `${String(day).padStart(2, ' ')} `
    if ((offset + day) % 7 === 0) {
      rows.push(line.trimEnd())
      line = ''
    }
  }
  if (line.trim()) rows.push(line.trimEnd())
  return rows.join('\n')
}
