/**
 * The site's pages, built from the filesystem.
 *
 * A page is a small tree of headings, links and prose. `core` decides *what*
 * a page says — which sections exist, which project a row names, what a note
 * is called — and the browser decides how it looks. Nothing here touches the
 * DOM, so the same pages can be inspected from the CLI or asserted in a test.
 *
 * The table of contents lives in `/etc/sections`, not in this file. Adding a
 * column is adding one line and a directory; the generic index then lists it.
 */

import type { Runtime } from '../app/runtime'
import { strings, zhTerm, type Locale } from '../config/i18n'
import { publicHome } from '../config/site'
import { basename, dirname, resolve } from '../kernel/path'
import { stripAll } from '../kernel/text'
import type { VirtualFS } from '../kernel/vfs'
import { FsError } from '../kernel/vfs'
import type { User } from '../kernel/types'
import { quoteArg } from '../shell/commands/helpers'

/* ------------------------------------------------------------------ */
/* the model                                                           */
/* ------------------------------------------------------------------ */

export interface PageLink {
  title: string
  /** A command this page runs when the row is clicked. */
  command?: string
  /** An off-site address. A page never turns a path into one of these. */
  href?: string
  /** Small, grey, one line: a date, a language, a file type. */
  meta?: string
  /** A sentence of context, grey and clamped by the renderer. */
  note?: string
}

export interface PageGroup {
  label: string
  /** Grey note under the group label, usually a count or an excerpt. */
  note?: string
  links: PageLink[]
}

export interface PageSection {
  number: string
  id: string
  label: string
  note?: string
  command: string
}

export interface PageBlock {
  label?: string
  paragraphs: string[]
  items?: string[]
}

export interface PageModel {
  format: 'front' | 'index' | 'article'
  /** A class the stylesheet may key off; it changes the measure, not the words. */
  variation?: 'home' | 'work' | 'notes' | 'log' | 'about'
  kicker?: string
  title: string
  standfirst?: string[]
  meta?: string[]
  portrait?: { url: string; alt: string }
  /** The numbered menu on the front page. */
  sections?: PageSection[]
  /** The same menu in every page's top bar, so a reader can change columns. */
  nav: PageSection[]
  groups?: PageGroup[]
  blocks?: PageBlock[]
  footer?: PageLink[]
  /** An editorial mark: where the owner adds the next thing. Rendered grey. */
  placeholder?: string
}

interface SiteSection {
  id: string
  label: string
  note: string
  path: string
  number: string
}

interface ParsedRecord {
  title: string
  fields: { label: string; body: string }[]
}

/* ------------------------------------------------------------------ */
/* reading                                                             */
/* ------------------------------------------------------------------ */

const SECTIONS = '/etc/sections'
const LANDING = '/etc/landing'
const MOTD = '/etc/motd'

function text(fs: VirtualFS, user: User, path: string): string | null {
  try {
    const node = fs.read(user, path)
    return node.encoding === 'utf8' ? node.content.replace(/\r\n/g, '\n') : null
  } catch {
    return null
  }
}

/**
 * Read `<path>.zh` for a Chinese reader, and the English file when the
 * translation is absent. The fallback is the whole point: a page copied from
 * an old build still renders, and adding a translation never has to be all or
 * nothing.
 */
function localizedText(fs: VirtualFS, user: User, path: string, locale: Locale): string | null {
  if (locale !== 'en') {
    const translated = text(fs, user, `${path}.${locale}`)
    if (translated !== null) return translated
  }
  return text(fs, user, path)
}

/** A name from a file or directory, translated when the table knows the word. */
function labelFor(name: string, locale: Locale): string {
  if (locale === 'zh') {
    const translated = zhTerm(name)
    if (translated) return translated
  }
  return humanize(name)
}

function stat(fs: VirtualFS, user: User, path: string) {
  try {
    return fs.stat(user, path)
  } catch {
    return null
  }
}

function isDir(fs: VirtualFS, user: User, path: string): boolean {
  return stat(fs, user, path)?.type === 'dir'
}

function isFile(fs: VirtualFS, user: User, path: string): boolean {
  return stat(fs, user, path)?.type === 'file'
}

function names(fs: VirtualFS, user: User, path: string): string[] {
  try {
    return fs
      .readdir(user, path)
      .filter((name) => !name.startsWith('.'))
      .sort((a, b) => a.localeCompare(b))
  } catch {
    return []
  }
}

function urlOf(fs: VirtualFS, user: User, path: string): string | null {
  try {
    const node = fs.read(user, path)
    return node.encoding === 'binary' ? (node.url ?? null) : null
  } catch {
    return null
  }
}

/** Plain text: SGR colour and OSC links are presentation, not content. */
function plain(value: string): string {
  return stripAll(value).replace(/\r\n/g, '\n')
}

/** Split on blank lines and let a wrapped source line flow as one sentence. */
export function paragraphs(value: string): string[] {
  return plain(value)
    .split(/\n\s*\n/)
    .map((part) => part.replace(/\s*\n\s*/g, ' ').replace(/[ \t]+/g, ' ').trim())
    .filter(Boolean)
}

function excerpt(value: string, max = 180): string {
  const flat = plain(value).replace(/\s+/g, ' ').trim()
  if (flat.length <= max) return flat
  const head = flat.slice(0, max)
  const stop = Math.max(head.lastIndexOf('. '), head.lastIndexOf('; '), head.lastIndexOf(', '))
  const body = stop > max * 0.5 ? head.slice(0, stop) : head
  return `${body.trim()}…`
}

/** A file name as a title: underscores go, hyphens stay only inside a proper name. */
export function humanize(name: string): string {
  const dot = name.lastIndexOf('.')
  let base = dot > 0 ? name.slice(0, dot) : name
  const proper = /[A-Z]/.test(base)
  base = base.replace(/_/g, ' ')
  if (!proper) base = base.replace(/-/g, ' ')
  base = base.replace(/\s+/g, ' ').trim()
  if (/^[a-z]/.test(base)) base = base[0]?.toUpperCase() + base.slice(1)
  return base || name
}

function arg(value: string): string {
  return quoteArg(value) ?? `'${value.replace(/'/g, `'\\''`)}'`
}

/* ------------------------------------------------------------------ */
/* the table of contents                                               */
/* ------------------------------------------------------------------ */

/**
 * `/etc/sections`, one section per line:
 *
 *     id | label | note | path
 *
 * `id` is what `open` takes, `path` is a directory or a single file. A missing
 * file falls back to the four sections the owner's home already contains, so a
 * build without the table still has a front page.
 */
export function readSections(rt: Runtime, user: User): SiteSection[] {
  const owner = publicHome(rt.site)
  const fallback: { id: string; label: string; note: string; path: string }[] =
    rt.locale === 'zh'
      ? [
          { id: 'work', label: '工作', note: '项目、研究与荣誉', path: `${owner}/works` },
          { id: 'notes', label: '笔记', note: '阅读笔记', path: `${owner}/notes` },
          { id: 'log', label: '记录', note: '这台机器是如何搭起来的', path: owner },
          { id: 'about', label: '关于', note: '个人陈述、简历与联系方式', path: owner },
        ]
      : [
          { id: 'work', label: 'Work', note: 'projects, research and honors', path: `${owner}/works` },
          { id: 'notes', label: 'Notes', note: 'reading notes', path: `${owner}/notes` },
          { id: 'log', label: 'Log', note: 'how this machine was built', path: owner },
          { id: 'about', label: 'About', note: 'statement, CV and contact', path: owner },
        ]

  const rows: { id: string; label: string; note: string; path: string }[] = []
  const source = localizedText(rt.fs, user, SECTIONS, rt.locale)
  if (source) {
    for (const raw of source.split('\n')) {
      const line = raw.trim()
      if (!line || line.startsWith('#')) continue
      const parts = line.split('|').map((part) => part.trim())
      if (parts.length < 3) continue
      const id = parts[0] ?? ''
      const label = parts[1] ?? ''
      const path = parts[parts.length - 1] ?? ''
      const note = parts.slice(2, -1).join(' · ')
      if (!/^[a-z][a-z0-9-]*$/.test(id) || !label || !path) continue
      if (!stat(rt.fs, user, path)) continue
      rows.push({ id, label, note, path })
    }
  }

  const chosen = rows.length ? rows : fallback.filter((row) => stat(rt.fs, user, row.path))
  return chosen.map((row, index) => ({
    ...row,
    number: String(index + 1).padStart(2, '0'),
  }))
}

function navOf(sections: SiteSection[]): PageSection[] {
  return sections.map((section) => ({
    number: section.number,
    id: section.id,
    label: section.label,
    note: section.note,
    command: `open ${section.id}`,
  }))
}

/* ------------------------------------------------------------------ */
/* records in the files                                                */
/* ------------------------------------------------------------------ */

/**
 * A project note is a title followed by `[Label]:` blocks. The format is the
 * one the owner already writes, so this reads it instead of asking for a new
 * one: the title is line one, every `[...]` opens a block, everything after it
 * belongs to that block until the next label.
 */
export function parseRecord(value: string): ParsedRecord {
  const lines = plain(value).split('\n')
  let title = ''
  const fields: { label: string; lines: string[] }[] = []
  let open: { label: string; lines: string[] } | null = null
  for (const line of lines) {
    const match = /^\s*\[([^\]]+)\]\s*:?\s*(.*)$/.exec(line)
    if (match) {
      open = { label: (match[1] ?? '').trim(), lines: [] }
      fields.push(open)
      if ((match[2] ?? '').trim()) open.lines.push((match[2] ?? '').trim())
      continue
    }
    if (!title && line.trim()) {
      title = line.trim()
      continue
    }
    if (open) open.lines.push(line)
  }
  return {
    title,
    fields: fields.map((field) => ({ label: field.label, body: field.lines.join('\n').trim() })),
  }
}

function field(record: ParsedRecord, ...names: string[]): string {
  const wanted = names.map((name) => name.toLowerCase())
  const found = record.fields.find((item) => wanted.includes(item.label.toLowerCase()))
  return found?.body ?? ''
}

function hostOf(url: string): string {
  const match = /^[a-z]+:\/\/([^/\s]+)/i.exec(url.trim())
  if (!match) return ''
  const host = (match[1] ?? '').toLowerCase().replace(/^www\./, '')
  if (host === 'github.com') return 'GitHub'
  return host
}

function languageTags(record: ParsedRecord): string[] {
  const known = ['java', 'c++', 'python', 'typescript', 'javascript']
  return record.fields
    .map((item) => item.label.toLowerCase())
    .filter((label) => known.includes(label))
    .map((label) => (label === 'c++' ? 'C++' : (label[0]?.toUpperCase() ?? '') + label.slice(1)))
}

/* ------------------------------------------------------------------ */
/* front page                                                          */
/* ------------------------------------------------------------------ */

interface Landing {
  title: string
  role: string
  body: string
  portrait: string | null
}

function readLanding(rt: Runtime, user: User): Landing {
  const source = localizedText(rt.fs, user, LANDING, rt.locale) ?? ''
  const raw = source
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => !line.startsWith('#'))
  while (raw.length && !raw[0]) raw.shift()
  while (raw.length && !raw[raw.length - 1]) raw.pop()
  let portrait: string | null = null
  const first = raw[0]
  if (first && /\.(?:jpe?g|png|gif|webp)$/i.test(first)) portrait = raw.shift() ?? null
  else if (first && /^(?:none|off|-)$/i.test(first)) raw.shift()
  while (raw.length && !raw[0]) raw.shift()
  const title = raw.shift() ?? 'Home'
  let role = ''
  const body: string[] = []
  for (const line of raw) {
    const match = /^role:\s*(.*)$/i.exec(line)
    if (match) {
      role = (match[1] ?? '').trim()
      continue
    }
    body.push(line)
  }
  while (body.length && !body[0]) body.shift()
  while (body.length && !body[body.length - 1]) body.pop()
  return { title, role, body: body.join('\n'), portrait }
}

export function frontPage(rt: Runtime, user: User): PageModel {
  const t = strings(rt.locale)
  const sections = readSections(rt, user)
  const nav = navOf(sections)
  const landing = readLanding(rt, user)
  const body = paragraphs(landing.body)
  const email =
    body.join(' ').match(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i)?.[0] ?? rt.site.email.trim()
  const owner = publicHome(rt.site)

  const footer: PageLink[] = []
  if (isFile(rt.fs, user, `${owner}/me.pdf`)) {
    footer.push({ title: t.curriculumVitae, meta: 'PDF', command: `pdf ${arg(`${owner}/me.pdf`)}` })
  }
  if (isFile(rt.fs, user, `${owner}/me_EN.pdf`)) {
    footer.push({ title: t.cvEnglish, meta: 'PDF', command: `pdf ${arg(`${owner}/me_EN.pdf`)}` })
  }
  if (email) footer.push({ title: email, href: `mailto:${email}` })
  if (user.name !== rt.site.owner && isFile(rt.fs, user, `${user.home}/about.txt`)) {
    footer.push({ title: t.guestbook, command: `cat ${arg(`${user.home}/about.txt`)}` })
  }
  footer.push({ title: t.help, command: 'help' })

  return {
    format: 'front',
    variation: 'home',
    kicker: t.homeKicker,
    title: landing.title,
    standfirst: body,
    meta: landing.role ? [landing.role] : [],
    sections: nav,
    nav,
    portrait: landing.portrait ? portraitOf(rt, user, landing.portrait) : undefined,
    footer,
    placeholder: t.newSection(String(sections.length + 1).padStart(2, '0')),
  }
}

function portraitOf(rt: Runtime, user: User, path: string): { url: string; alt: string } | undefined {
  const full = path.startsWith('/') ? path : resolve('/', path)
  const url = urlOf(rt.fs, user, full)
  return url ? { url, alt: strings(rt.locale).portrait } : undefined
}

/* ------------------------------------------------------------------ */
/* work                                                                */
/* ------------------------------------------------------------------ */

function projectLink(rt: Runtime, user: User, dir: string): PageLink | null {
  const body = text(rt.fs, user, `${dir}/about.log`)
  if (!body) return null
  const record = parseRecord(body)
  const summary = field(record, 'application scenarios', 'area')
  const link = field(record, 'link')
  const meta = [hostOf(link), ...languageTags(record)].filter(Boolean).slice(0, 3).join(' · ')
  return {
    title: record.title || labelFor(basename(dir), rt.locale),
    meta: meta || undefined,
    note: summary ? excerpt(summary, 150) : undefined,
    command: `work ${arg(dir)}`,
  }
}

function parseWorkIndex(value: string): { group: string; name: string }[] {
  const rows: { group: string; name: string }[] = []
  for (const raw of value.split('\n')) {
    const line = raw.trim()
    if (!line || line.startsWith('#')) continue
    const parts = line.includes('|')
      ? line.split('|').map((part) => part.trim()).filter(Boolean)
      : line.split(/\s+/)
    if (parts.length < 2) continue
    rows.push({ group: (parts[0] ?? '').toLowerCase(), name: parts.slice(1).join(' ') })
  }
  return rows
}

function buildWork(rt: Runtime, user: User, section: SiteSection): PageModel {
  const t = strings(rt.locale)
  const root = section.path
  const projectsDir = `${root}/projects`
  const researchDir = `${root}/researches`
  const projectDirs = names(rt.fs, user, projectsDir)
    .map((name) => `${projectsDir}/${name}`)
    .filter((dir) => isDir(rt.fs, user, dir))
  const researchDirs = names(rt.fs, user, researchDir)
    .map((name) => `${researchDir}/${name}`)
    .filter((dir) => isDir(rt.fs, user, dir))

  const index = parseWorkIndex(text(rt.fs, user, `${root}/index.txt`) ?? '')
  const groups = new Map<string, string[]>()
  for (const row of index) {
    const path = projectDirs.find((dir) => basename(dir) === row.name)
    if (!path) continue
    const list = groups.get(row.group) ?? []
    if (!list.includes(path)) list.push(path)
    groups.set(row.group, list)
  }
  const seen = new Set([...groups.values()].flat())
  const archive = groups.get('archive') ?? []
  for (const dir of projectDirs) if (!seen.has(dir)) archive.push(dir)
  groups.set('archive', archive)

  const honours: PageLink[] = []
  const research: PageLink[] = []
  // An award may be on a paper or on a project; the page does not care which.
  for (const dir of [...projectDirs, ...researchDirs]) {
    const body = text(rt.fs, user, `${dir}/about.log`)
    if (!body) continue
    const record = parseRecord(body)
    const award = field(record, 'award')
    if (!award) continue
    // The award line is the title; the paper it was given for is the grey note
    // beneath it. Two long strings side by side never fit in a column.
    honours.push({
      title: excerpt(award, 160),
      note: record.title || labelFor(basename(dir), rt.locale),
      command: `work ${arg(dir)}`,
    })
  }
  for (const dir of researchDirs) {
    const body = text(rt.fs, user, `${dir}/about.log`)
    if (!body) continue
    const record = parseRecord(body)
    const summary = field(record, 'area')
    research.push({
      title: record.title || labelFor(basename(dir), rt.locale),
      meta: [hostOf(field(record, 'link')), field(record, 'published')].filter(Boolean).join(' · ') || undefined,
      note: summary ? excerpt(summary, 150) : undefined,
      command: `work ${arg(dir)}`,
    })
  }

  const pageGroups: PageGroup[] = []
  if (honours.length) pageGroups.push({ label: t.honors, links: honours })
  for (const key of ['current', 'archive']) {
    const dirs = groups.get(key) ?? []
    if (!dirs.length) continue
    const links = dirs.map((dir) => projectLink(rt, user, dir)).filter((link): link is PageLink => Boolean(link))
    if (!links.length) continue
    pageGroups.push({
      label: key === 'current' ? t.currentWork : t.archive,
      links,
    })
  }
  if (research.length) pageGroups.push({ label: t.research, links: research })

  const overview = text(rt.fs, user, `${root}/projects/projects.log`)
  const standfirst = overview ? paragraphs(overview).slice(0, 1) : []
  const meta = [t.projects(projectDirs.length), t.papers(researchDirs.length)]
  if (honours.length) meta.push(t.awards(honours.length))

  return {
    format: 'index',
    variation: 'work',
    kicker: t.workKicker,
    title: section.label,
    standfirst,
    meta,
    groups: pageGroups,
    nav: navOf(readSections(rt, user)),
    footer: [{ title: t.returnFront, command: 'home' }],
  }
}

function resolveWorkDir(rt: Runtime, user: User, raw: string): string {
  const root = `${publicHome(rt.site)}/works`
  const candidates = raw.startsWith('/')
    ? [raw]
    : [`${root}/projects/${raw}`, `${root}/researches/${raw}`, `${root}/${raw}`, raw]
  for (const candidate of candidates) {
    if (isDir(rt.fs, user, candidate) && isFile(rt.fs, user, `${candidate}/about.log`)) return candidate
  }
  throw new FsError('ENOENT', `not a work: ${raw}`)
}

/** Files a reader can open from a project page: the note, the paper, the pictures. */
function projectFiles(rt: Runtime, user: User, dir: string): PageLink[] {
  const out: PageLink[] = []
  for (const name of names(rt.fs, user, dir)) {
    const path = `${dir}/${name}`
    if (isDir(rt.fs, user, path)) continue
    if (name.toLowerCase() === 'about.log') continue
    let command: string | null = null
    if (/\.md$/i.test(name)) command = `md ${arg(path)}`
    else if (/\.pdf$/i.test(name)) command = `pdf ${arg(path)}`
    else if (/\.(?:txt|log|json)$/i.test(name)) command = `cat ${arg(path)}`
    else if (/\.(?:pptx|png|jpe?g|gif|webp|zip)$/i.test(name)) command = `wget ${arg(path)}`
    if (!command) continue
    // Only the kind, not the whole path: the file name is already the title.
    out.push({ title: humanize(name), meta: name.split('.').pop()?.toUpperCase(), command })
  }
  const rank = (link: PageLink) => (/readme/i.test(link.title) ? 0 : (link.meta ?? '') === 'PDF' ? 1 : 2)
  return out.sort((a, b) => rank(a) - rank(b) || a.title.localeCompare(b.title)).slice(0, 16)
}

export function workPage(rt: Runtime, user: User, raw: string): PageModel {
  const t = strings(rt.locale)
  const dir = resolveWorkDir(rt, user, raw)
  const body = text(rt.fs, user, `${dir}/about.log`)
  if (!body) throw new FsError('ENOENT', `no about.log in ${dir}`)
  const record = parseRecord(body)
  const link = field(record, 'link')
  const doi = field(record, 'doi')
  const published = field(record, 'published')
  const award = field(record, 'award')
  const nav = navOf(readSections(rt, user))

  const meta: string[] = []
  if (published) meta.push(published)
  if (hostOf(link)) meta.push(hostOf(link))
  meta.push(...languageTags(record))
  if (doi) meta.push('DOI')
  if (award) meta.push(excerpt(award, 160))

  const skip = new Set(['link', 'doi', 'published', 'award'])
  const blocks: PageBlock[] = []
  for (const item of record.fields) {
    if (skip.has(item.label.toLowerCase())) continue
    if (!item.body.trim()) continue
    const lines = plain(item.body).split('\n')
    const items: string[] = []
    const prose: string[] = []
    let buffer: string[] = []
    const flush = () => {
      if (!buffer.length) return
      prose.push(buffer.join(' ').replace(/\s+/g, ' ').trim())
      buffer = []
    }
    for (const line of lines) {
      const bullet = /^\s*[-*]\s+(.*)$/.exec(line)
      if (bullet) {
        flush()
        items.push((bullet[1] ?? '').trim())
        continue
      }
      if (!line.trim()) {
        flush()
        continue
      }
      buffer.push(line.trim())
    }
    flush()
    blocks.push({ label: labelFor(item.label, rt.locale), paragraphs: prose.filter(Boolean), items })
  }

  const files = projectFiles(rt, user, dir)
  const footer: PageLink[] = [{ title: t.returnWork, command: 'open work' }]
  if (link) footer.push({ title: hostOf(link) || 'Repository', href: link.trim() })

  return {
    format: 'article',
    variation: 'work',
    kicker: t.workKicker,
    title: record.title || labelFor(basename(dir), rt.locale),
    meta,
    blocks,
    groups: files.length ? [{ label: t.files, links: files }] : undefined,
    nav,
    footer,
  }
}

/* ------------------------------------------------------------------ */
/* notes                                                               */
/* ------------------------------------------------------------------ */

const NOTE_EXT = /\.(?:pdf|md|markdown|txt|log|pptx)$/i

function noteCommand(path: string): string | null {
  if (/\.pdf$/i.test(path)) return `pdf ${arg(path)}`
  if (/\.md$/i.test(path) || /\.markdown$/i.test(path)) return `md ${arg(path)}`
  if (/\.(?:txt|log)$/i.test(path)) return `cat ${arg(path)}`
  if (/\.pptx$/i.test(path)) return `wget ${arg(path)}`
  return null
}

function walkNotes(rt: Runtime, user: User, base: string, top: string): string[] {
  const out: string[] = []
  const walk = (dir: string, depth: number) => {
    for (const name of names(rt.fs, user, dir)) {
      const path = `${dir}/${name}`
      if (isDir(rt.fs, user, path)) {
        if (depth > 0) walk(path, depth - 1)
        continue
      }
      if (!NOTE_EXT.test(name)) continue
      // The shelf's own log is the group's introduction, not a second entry.
      if (dir === top && name.toLowerCase() === `${basename(top).toLowerCase()}.log`) continue
      out.push(path)
    }
  }
  walk(base, 4)
  return out
}

function noteLink(path: string, shelf: string, locale: Locale): PageLink | null {
  const command = noteCommand(path)
  if (!command) return null
  const folder = dirname(path)
  const relative = folder === shelf ? '' : folder.slice(shelf.length + 1)
  const parts = relative.split('/').filter(Boolean)
  // A folder named after its only document is a container, not a category:
  // `anthropology/the-flow-of-gifts/the-flow-of-gifts.pdf` reads as Anthropology.
  const stem = basename(path).replace(/\.[^.]+$/, '').toLowerCase()
  if (parts.length && (parts[parts.length - 1] ?? '').toLowerCase() === stem) parts.pop()
  const kind = path.split('.').pop()?.toUpperCase() ?? ''
  const meta = [...parts.map((part) => labelFor(part, locale)), kind].filter(Boolean).join(' · ')
  return { title: humanize(basename(path)), meta, command }
}

function latestMonth(rt: Runtime, user: User, paths: string[]): string {
  let latest = 0
  for (const path of paths) {
    const info = stat(rt.fs, user, path)
    if (info && info.mtime > latest) latest = info.mtime
  }
  if (!latest) return ''
  const date = new Date(latest)
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`
}

function buildNotes(rt: Runtime, user: User, section: SiteSection): PageModel {
  const t = strings(rt.locale)
  const root = section.path
  const preferred = ['computer_science', 'mathematics', 'humanities', 'skills']
  const shelves = names(rt.fs, user, root)
    .filter((name) => isDir(rt.fs, user, `${root}/${name}`))
    .sort((a, b) => {
      const ia = preferred.indexOf(a)
      const ib = preferred.indexOf(b)
      if (ia >= 0 || ib >= 0) return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib)
      return a.localeCompare(b)
    })

  const groups: PageGroup[] = []
  const all: string[] = []
  for (const shelf of shelves) {
    const dir = `${root}/${shelf}`
    const docs = walkNotes(rt, user, dir, dir)
    all.push(...docs)
    const introText = text(rt.fs, user, `${dir}/${shelf}.log`)
    const intro = introText ? paragraphs(introText)[0] : ''
    const links = docs
      .map((path) => noteLink(path, dir, rt.locale))
      .filter((link): link is PageLink => Boolean(link))
    if (!links.length) {
      // A shelf with only its note (skills) still deserves a row.
      const log = text(rt.fs, user, `${dir}/${shelf}.log`)
      if (log) {
        const note = paragraphs(log)[0] ?? ''
        links.push({
          title: labelFor(shelf, rt.locale),
          meta: 'LOG',
          note: note ? excerpt(note, 150) : undefined,
          command: `cat ${arg(`${dir}/${shelf}.log`)}`,
        })
      }
    }
    if (!links.length) continue
    groups.push({
      label: labelFor(shelf, rt.locale),
      note: intro ? excerpt(intro, 150) : undefined,
      links,
    })
  }

  const updated = latestMonth(rt, user, all)
  const total = groups.reduce((sum, group) => sum + group.links.length, 0)
  const meta = [t.notes(total), t.shelves(groups.length)]
  if (updated) meta.push(t.updated(updated))

  return {
    format: 'index',
    variation: 'notes',
    kicker: t.notesKicker,
    title: section.label,
    standfirst: section.note ? [section.note] : undefined,
    meta,
    groups,
    nav: navOf(readSections(rt, user)),
    footer: [{ title: t.returnFront, command: 'home' }],
    placeholder: t.addNote,
  }
}

/* ------------------------------------------------------------------ */
/* log and about                                                       */
/* ------------------------------------------------------------------ */

function buildLog(rt: Runtime, user: User, section: SiteSection): PageModel {
  const t = strings(rt.locale)
  const owner = publicHome(rt.site)
  const dir = isDir(rt.fs, user, `${section.path}/log`) ? `${section.path}/log` : section.path
  const found = names(rt.fs, user, dir).filter((name) => /^development-log.*\.md$/i.test(name))
  const links: PageLink[] = []
  for (const name of found) {
    const path = `${dir}/${name}`
    const body = text(rt.fs, user, path) ?? ''
    const prose = paragraphs(body)
    // The first paragraph is the title and its rule; the introduction is the
    // paragraph below it.
    const first = prose[1] ?? prose[0] ?? ''
    links.push({
      title: /\.en\.md$/i.test(name) ? t.developmentLogEnglish : t.developmentLog,
      meta: /\.en\.md$/i.test(name) ? t.english : t.chinese,
      note: first ? excerpt(first, 170) : undefined,
      command: `md ${arg(path)}`,
    })
  }
  if (!links.length && isFile(rt.fs, user, `${owner}/README.md`)) {
    links.push({ title: 'README', meta: 'MD', command: `md ${arg(`${owner}/README.md`)}` })
  }
  return {
    format: 'index',
    variation: 'log',
    kicker: t.logKicker,
    title: section.label,
    standfirst: section.note ? [section.note] : undefined,
    meta: [t.entryCount(links.length)],
    groups: links.length ? [{ label: t.entries, links }] : [],
    nav: navOf(readSections(rt, user)),
    footer: [{ title: t.returnFront, command: 'home' }],
    placeholder: t.writeLog,
  }
}

function buildAbout(rt: Runtime, user: User, section: SiteSection): PageModel {
  const t = strings(rt.locale)
  const owner = publicHome(rt.site)
  const body = localizedText(rt.fs, user, MOTD, rt.locale) ?? ''
  const prose = paragraphs(body)
    .filter((line) => !/^Type\s+'/.test(line) && !/^I have independently completed/.test(line))
    .map((line, index) =>
      index === 0
        ? line.replace(/^Welcome to visit[^.]*\.\s*/i, '').replace(/^欢迎访问[^。]*。\s*/, '')
        : line,
    )
    .filter(Boolean)
  const email =
    prose.join(' ').match(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i)?.[0] ?? rt.site.email.trim()

  const links: PageLink[] = []
  if (isFile(rt.fs, user, `${owner}/me.pdf`)) {
    links.push({ title: t.curriculumVitae, meta: 'PDF', command: `pdf ${arg(`${owner}/me.pdf`)}` })
  }
  if (isFile(rt.fs, user, `${owner}/me_EN.pdf`)) {
    links.push({ title: t.cvEnglish, meta: 'PDF', command: `pdf ${arg(`${owner}/me_EN.pdf`)}` })
  }
  if (isFile(rt.fs, user, `${owner}/about.txt`)) {
    links.push({ title: t.aboutMachine, meta: 'TXT', command: `cat ${arg(`${owner}/about.txt`)}` })
  }
  if (isFile(rt.fs, user, `${owner}/works/projects/projects.log`)) {
    links.push({
      title: t.workInOwnWords,
      meta: 'LOG',
      command: `cat ${arg(`${owner}/works/projects/projects.log`)}`,
    })
  }

  return {
    format: 'article',
    variation: 'about',
    kicker: t.aboutKicker,
    title: section.label,
    standfirst: prose,
    meta: email ? [email] : [],
    groups: links.length ? [{ label: t.documents, links }] : undefined,
    nav: navOf(readSections(rt, user)),
    footer: [
      ...(email ? [{ title: email, href: `mailto:${email}` }] : []),
      { title: t.returnFront, command: 'home' },
    ],
  }
}

/* ------------------------------------------------------------------ */
/* a section with no dedicated renderer                                */
/* ------------------------------------------------------------------ */

function buildGeneric(rt: Runtime, user: User, section: SiteSection): PageModel {
  const t = strings(rt.locale)
  const links: PageLink[] = []
  if (isFile(rt.fs, user, section.path)) {
    const command = noteCommand(section.path) ?? `cat ${arg(section.path)}`
    links.push({
      title: labelFor(basename(section.path), rt.locale),
      command,
      meta: section.path.split('.').pop()?.toUpperCase(),
    })
  } else {
    const walk = (dir: string, depth: number) => {
      for (const name of names(rt.fs, user, dir)) {
        const path = `${dir}/${name}`
        if (isDir(rt.fs, user, path)) {
          if (depth > 0) walk(path, depth - 1)
          continue
        }
        const command = noteCommand(path)
        if (!command) continue
        const folder = dirname(path)
          .slice(section.path.length + 1)
          .split('/')
          .filter(Boolean)
          .map((part) => labelFor(part, rt.locale))
          .join(' · ')
        const kind = path.split('.').pop()?.toUpperCase() ?? ''
        links.push({
          title: labelFor(name, rt.locale),
          meta: [folder, kind].filter(Boolean).join(' · '),
          command,
        })
      }
    }
    walk(section.path, 2)
  }
  return {
    format: 'index',
    kicker: t.sectionKicker,
    title: section.label,
    standfirst: section.note ? [section.note] : undefined,
    groups: links.length ? [{ label: section.label, links }] : [],
    nav: navOf(readSections(rt, user)),
    footer: [{ title: t.returnFront, command: 'home' }],
    placeholder: links.length ? undefined : t.addPage(section.path),
  }
}

/** A page as plain text: the CLI has no DOM, and a test should be able to read it. */
export function pageText(page: PageModel): string {
  const out: string[] = []
  if (page.kicker) out.push(page.kicker)
  out.push(page.title)
  if (page.meta?.length) out.push(page.meta.join('  ·  '))
  if (page.standfirst?.length) {
    out.push('')
    out.push(...page.standfirst)
  }
  if (page.sections?.length) {
    out.push('')
    const width = Math.max(0, ...page.sections.map((section) => section.label.length))
    for (const section of page.sections) {
      const note = section.note ? `  ${section.note}` : ''
      out.push(`${section.number}  ${section.label.padEnd(width)}${note}  (${section.command})`)
    }
  }
  for (const group of page.groups ?? []) {
    out.push('', `${group.label.toUpperCase()}${group.note ? `  ${group.note}` : ''}`)
    for (const link of group.links) {
      const meta = link.meta ? `  [${link.meta}]` : ''
      out.push(`  ${link.title}${meta}`)
      if (link.note) out.push(`    ${link.note}`)
      if (link.command) out.push(`    (${link.command})`)
      if (link.href) out.push(`    <${link.href}>`)
    }
  }
  for (const block of page.blocks ?? []) {
    out.push('', (block.label ?? '').toUpperCase())
    for (const paragraph of block.paragraphs) out.push(`  ${paragraph}`)
    for (const item of block.items ?? []) out.push(`  - ${item}`)
  }
  if (page.placeholder) out.push('', page.placeholder)
  if (page.footer?.length) {
    out.push('')
    out.push(
      page.footer
        .map((link) => {
          const meta = link.meta ? ` [${link.meta}]` : ''
          if (link.command) return `${link.title}${meta} (${link.command})`
          if (link.href) return `${link.title}${meta} <${link.href}>`
          return `${link.title}${meta}`
        })
        .join('   '),
    )
  }
  return `${out.join('\n')}\n`
}

export function openSection(rt: Runtime, user: User, id: string): PageModel {
  const sections = readSections(rt, user)
  const section = sections.find((item) => item.id === id)
  if (!section) {
    throw new FsError('ENOENT', `no section: ${id}; try ${sections.map((item) => item.id).join(', ')}`)
  }
  if (section.id === 'work') return buildWork(rt, user, section)
  if (section.id === 'notes') return buildNotes(rt, user, section)
  if (section.id === 'log') return buildLog(rt, user, section)
  if (section.id === 'about') return buildAbout(rt, user, section)
  return buildGeneric(rt, user, section)
}
