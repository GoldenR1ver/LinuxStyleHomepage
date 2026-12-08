import type { ShellCtx } from '../context'
import type { CommandResult } from '../context'

export type CommandGroup = 'file' | 'text' | 'system' | 'site'

/**
 * How much of the command table a visitor sees.
 *
 * `core` is the first minute: the short `help`, and Tab completion.
 * `more` is real and useful, but not on the first screen.
 * `hidden` stays out of the short help and out of completion; `man` and
 * `lookup` still reach it, so a command can be discovered without being
 * advertised.
 */
export type CommandTier = 'core' | 'more' | 'hidden'

export interface CommandSpec {
  name: string
  group: CommandGroup
  summary: string
  usage: string
  manual: string
  tier?: CommandTier
  readsStdin?: (args: string[]) => boolean
  run: (ctx: ShellCtx, args: string[], stdin: string) => CommandResult | Promise<CommandResult>
}
