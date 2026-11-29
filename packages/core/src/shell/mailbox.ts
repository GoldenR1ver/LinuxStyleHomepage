import { isInside, normalize, resolve } from '../kernel/path'
import type { User } from '../kernel/types'
import type { VirtualFS } from '../kernel/vfs'
import { clipText, MAIL_BODY_MAX, MAIL_ITEM_MAX, MAIL_LETTER_MAX, type MailDraft } from '../remote/outbox'
import type { ShellCtx } from './context'

/**
 * The work tree is this user's home, this browser's older guestbook files, and
 * the user's scratch. Published pages can be mentioned. Their bytes are not
 * attached.
 */
/** Every root a letter may read from: this home, the old guestbook, and scratch. */
function worktreeRoots(user: User): string[] {
  return [user.home, '/var/guestbook', `/tmp/${user.name}`].filter(Boolean)
}

export function isWorktreePath(user: User, path: string): boolean {
  let p: string
  try {
    p = normalize(path)
  } catch {
    return false
  }
  return worktreeRoots(user).some((root) => p !== root && isInside(root, p))
}

export function stageSavedGuestbook(ctx: ShellCtx, path: string): string {
  let normal: string
  try {
    normal = normalize(path)
  } catch {
    return ''
  }
  if (!isWorktreePath(ctx.user, normal)) return ''
  const text = localTexts(ctx.rt.fs).get(normal)
  if (text === undefined) return ''
  if (!text.trim()) return 'note saved in this browser.\n'
  if (addFile(ctx.rt.outbox.draft, normal) === 'full') return 'note saved in this browser. The mail draft is full.\n'
  return `staged ${normal}. ${nextStep(ctx)}\n`
}

/** The shortest path from this draft to a delivered letter. */
function nextStep(ctx: ShellCtx): string {
  const draft = ctx.rt.outbox.draft
  const steps: string[] = []
  if (!draft.from) steps.push('mail --user you@example.com')
  if (!draft.subject) steps.push('mail -m "subject"')
  if (!steps.length) return 'mail push notifies the owner.'
  return `${steps.join(', then ')}, then mail push, notifies the owner.`
}

/** A rename or delete can leave a staged work-tree path behind. Drop it before the next send. */
export function pruneMissingDraft(ctx: ShellCtx): string {
  const draft = ctx.rt.outbox.draft
  const kept: string[] = []
  const dropped: string[] = []
  for (const file of draft.files) {
    let path: string
    try {
      path = normalize(file)
    } catch {
      kept.push(file)
      continue
    }
    if (!isWorktreePath(ctx.user, path) || readable(ctx, path)) kept.push(file)
    else dropped.push(path)
  }
  if (!dropped.length) return ''
  draft.files = kept
  return `dropped ${dropped.join(', ')} from the draft (missing).\n`
}

/** Every text file the guest can stage, sorted. */
export function worktreeFiles(ctx: ShellCtx): string[] {
  return [...localTexts(ctx.rt.fs).entries()]
    .filter(([path, text]) => isWorktreePath(ctx.user, path) && text.trim() && readable(ctx, path))
    .map(([path]) => path)
    .sort(byPath)
}

export function stageWorktree(ctx: ShellCtx, stdin: string): { lines: string; error: string } {
  const paths = worktreeFiles(ctx)
  const lines: string[] = []
  if (!paths.length && !stdin.trim()) {
    return {
      lines: '',
      error: `mail: work tree is empty. Write a note in ${ctx.user.home} or /tmp/${ctx.user.name}.\n`,
    }
  }
  for (const path of paths) {
    const placed = addFile(ctx.rt.outbox.draft, path)
    if (placed === 'full') return { lines: lines.join(''), error: 'mail: the draft is full\n' }
    if (placed === 'added') lines.push(`staged ${path}\n`)
  }
  if (stdin.trim()) {
    const placed = addNote(ctx.rt.outbox.draft, '', clipText(stdin.trim(), MAIL_BODY_MAX))
    if (placed === 'full') return { lines: lines.join(''), error: 'mail: the draft is full\n' }
    lines.push('staged a note\n')
  }
  if (!lines.length) return { lines: 'staged paths were already in the draft.\n', error: '' }
  return { lines: lines.join(''), error: '' }
}

/** Stage one file, a directory (recursively), or a comment about a page. */
export function stageAddedPath(ctx: ShellCtx, input: string, stdin: string): { lines: string[]; error: string } {
  let path: string
  try {
    path = normalize(resolve(ctx.cwd, input))
  } catch {
    return { lines: [], error: 'mail: invalid path\n' }
  }
  let stat
  try {
    stat = ctx.rt.fs.stat(ctx.user, path)
  } catch (err) {
    return { lines: [], error: `mail: ${path}: ${errorText(err)}\n` }
  }
  if (stat.type === 'dir') return stageDirectory(ctx, path)
  if (stat.encoding === 'binary') return { lines: [], error: `mail: ${path}: binary file\n` }
  if (isWorktreePath(ctx.user, path)) {
    const text = localTexts(ctx.rt.fs).get(path)
    if (text === undefined) return { lines: [], error: `mail: ${path}: not in the work tree\n` }
    if (!text.trim()) return { lines: [], error: `mail: ${path}: empty\n` }
    if (addFile(ctx.rt.outbox.draft, path) === 'full') return { lines: [], error: 'mail: the draft is full\n' }
    return { lines: [`staged ${path}\n`], error: '' }
  }
  const body = stdin.trim()
  if (!body) {
    return {
      lines: [],
      error: `mail: ${path}: not in the work tree. Pipe a note to mention it. The file is not attached.\n`,
    }
  }
  if (addNote(ctx.rt.outbox.draft, path, clipText(body, MAIL_BODY_MAX)) === 'full') {
    return { lines: [], error: 'mail: the draft is full\n' }
  }
  const truncated = [...body].length > MAIL_BODY_MAX ? ' (truncated)' : ''
  return { lines: [`staged a comment about ${path}${truncated}\n`], error: '' }
}

/** Stage every text file under a directory, like `git add <dir>`. */
function stageDirectory(ctx: ShellCtx, dir: string): { lines: string[]; error: string } {
  if (!touchesWorktree(ctx.user, dir)) {
    return { lines: [], error: `mail: ${dir}: not in the work tree\n` }
  }
  const paths = [...localTexts(ctx.rt.fs).entries()]
    .filter(
      ([path, text]) =>
        path !== dir && isInside(dir, path) && isWorktreePath(ctx.user, path) && text.trim() && readable(ctx, path),
    )
    .map(([path]) => path)
    .sort(byPath)
  if (!paths.length) return { lines: [], error: `mail: ${dir}: no text files to stage\n` }
  const lines: string[] = []
  for (const path of paths) {
    const placed = addFile(ctx.rt.outbox.draft, path)
    if (placed === 'full') return { lines, error: 'mail: the draft is full\n' }
    if (placed === 'added') lines.push(`staged ${path}\n`)
  }
  if (!lines.length) lines.push(`nothing to add under ${dir}; every text file is already staged.\n`)
  return { lines, error: '' }
}

/** Remove one file, a directory, or every matching entry from the staging area. */
export function unstagePath(ctx: ShellCtx, input: string): { lines: string[]; error: string } {
  let path: string
  try {
    path = normalize(resolve(ctx.cwd, input))
  } catch {
    return { lines: [], error: 'mail: invalid path\n' }
  }
  let isDir = false
  try {
    isDir = ctx.rt.fs.stat(ctx.user, path).type === 'dir'
  } catch {
    isDir = false
  }
  const matches = (value: string): boolean => {
    const target = safeNormalize(value)
    return target === path || (isDir && target !== path && isInside(path, target))
  }
  const draft = ctx.rt.outbox.draft
  const lines: string[] = []
  const files = draft.files.filter(matches)
  if (files.length) {
    draft.files = draft.files.filter((file) => !matches(file))
    for (const file of files) lines.push(`unstaged ${file}\n`)
  }
  const notes = draft.notes.filter((note) => note.about && matches(note.about))
  if (notes.length) {
    draft.notes = draft.notes.filter((note) => !note.about || !matches(note.about))
    for (const note of notes) lines.push(`unstaged comment about ${note.about}\n`)
  }
  if (!lines.length) lines.push(`nothing staged at ${path}.\n`)
  return { lines, error: '' }
}

/** A directory is in the work tree when it contains, or sits inside, a work-tree root. */
function touchesWorktree(user: User, dir: string): boolean {
  return worktreeRoots(user).some((root) => isInside(root, dir) || isInside(dir, root))
}

function safeNormalize(value: string): string {
  try {
    return normalize(value)
  } catch {
    return value
  }
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

function byPath(a: string, b: string): number {
  return a.localeCompare(b, 'zh-CN')
}

export function composeLetter(ctx: ShellCtx): { body: string; path: string } | { error: string } {
  const draft = ctx.rt.outbox.draft
  if (!draft.files.length && !draft.notes.length) return { error: 'mail: nothing staged. Use mail add . or mail add <path>.\n' }
  const local = localTexts(ctx.rt.fs)
  const parts = [`from: ${senderName(ctx.user.name)}`, `reply-to: ${draft.from}`]
  let first = ''
  for (const file of draft.files) {
    let path: string
    try {
      path = normalize(file)
    } catch {
      return { error: 'mail: invalid path. The letter was not sent.\n' }
    }
    if (!isWorktreePath(ctx.user, path)) {
      return { error: `mail: ${path}: not in the work tree. The letter was not sent.\n` }
    }
    if (!readable(ctx, path)) {
      return { error: `mail: ${path}: Permission denied. The letter was not sent.\n` }
    }
    const text = local.get(path)
    if (text === undefined) return { error: `mail: ${path}: missing. The letter was not sent.\n` }
    if (!first) first = path
    parts.push('', `--- ${path}`, clipText(text, MAIL_BODY_MAX))
  }
  for (const note of draft.notes) {
    const about = note.about ? oneLine(note.about, 200) : '(message)'
    if (!first) first = about
    parts.push('', `--- ${about}`, clipText(note.body, MAIL_BODY_MAX))
  }
  let body = parts.join('\n')
  if (!body.trim()) return { error: 'mail: nothing to send.\n' }
  if ([...body].length > MAIL_LETTER_MAX) body = `${clipText(body, MAIL_LETTER_MAX)}\n(truncated)`
  if (!body.endsWith('\n')) body += '\n'
  return { body, path: first }
}

function addFile(draft: MailDraft, path: string): 'added' | 'have' | 'full' {
  if (draft.files.includes(path)) return 'have'
  if (draft.files.length + draft.notes.length >= MAIL_ITEM_MAX) return 'full'
  draft.files.push(path)
  return 'added'
}

function addNote(draft: MailDraft, about: string, body: string): 'added' | 'full' {
  const found = draft.notes.find((note) => note.about === about)
  if (found) {
    found.body = body
    return 'added'
  }
  if (draft.files.length + draft.notes.length >= MAIL_ITEM_MAX) return 'full'
  draft.notes.push({ about, body })
  return 'added'
}

function localTexts(fs: VirtualFS): Map<string, string> {
  const map = new Map<string, string>()
  for (const [path, entry] of fs.exportLayer()) {
    if (entry.type === 'file' && entry.encoding === 'utf8') map.set(path, entry.content)
  }
  return map
}

function readable(ctx: ShellCtx, path: string): boolean {
  try {
    return ctx.rt.fs.read(ctx.user, path).encoding === 'utf8'
  } catch {
    return false
  }
}

function senderName(name: string): string {
  return name.replace(/[^A-Za-z0-9._-]/g, '').slice(0, 32) || 'guest'
}

function oneLine(value: string, max: number): string {
  return clipText(value.replace(/[\r\n\0]/g, ' ').replace(/\s+/g, ' ').trim(), max)
}
