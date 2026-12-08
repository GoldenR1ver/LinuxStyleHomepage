/**
 * The two languages this page speaks: English and 中文.
 *
 * The choice belongs to the reader, so it lives in `Runtime.locale`, not in a
 * module global: two panes see one language, and a command can change it. The
 * English files stay where they are; a Chinese reader gets the `<path>.zh`
 * neighbour when one exists (`/etc/landing.zh`, `/etc/sections.zh`, ...) and
 * falls back to the English file when it does not.
 *
 * This file holds the words the *code* prints. The words the *owner* wrote are
 * files, not strings, and are translated by adding a `.zh` neighbour.
 */

export type Locale = 'en' | 'zh'

export const DEFAULT_LOCALE: Locale = 'en'

const LOCALES: readonly Locale[] = ['en', 'zh']

export function isLocale(value: unknown): value is Locale {
  return typeof value === 'string' && (LOCALES as readonly string[]).includes(value)
}

export function otherLocale(locale: Locale): Locale {
  return locale === 'zh' ? 'en' : 'zh'
}

/** The language's own name, for a button or a confirmation line. */
export function localeName(locale: Locale): string {
  return locale === 'zh' ? '中文' : 'English'
}

/** The BCP 47 tag the document should carry, so a screen reader agrees. */
export function localeTag(locale: Locale): string {
  return locale === 'zh' ? 'zh-CN' : 'en'
}

/**
 * Change the language once, for every pane. The page supplies `saveLocale`
 * (localStorage); a real terminal can leave it out and the choice lasts for the
 * session, which is the most a terminal can remember.
 */
export function setLocale(
  target: {
    locale: Locale
    saveLocale?: (locale: Locale) => void
    onLocaleChange?: (locale: Locale) => void
  },
  locale: Locale,
): Locale {
  target.locale = locale
  try {
    target.saveLocale?.(locale)
  } catch {
    /* private mode may refuse storage; the session still switches */
  }
  try {
    target.onLocaleChange?.(locale)
  } catch {
    /* a page that cannot redraw still reads the new language next command */
  }
  return locale
}

/** The title a page carries in its tab. The Chinese title is data, not a constant. */
export function pageTitle(
  locale: Locale,
  config: { title: string; titleZh?: string },
): string {
  return locale === 'zh' ? config.titleZh || config.title : config.title
}

/* ------------------------------------------------------------------ */
/* the words the code prints                                           */
/* ------------------------------------------------------------------ */

export interface Strings {
  home: string
  homeKicker: string
  workKicker: string
  notesKicker: string
  logKicker: string
  aboutKicker: string
  sectionKicker: string
  honors: string
  currentWork: string
  archive: string
  research: string
  files: string
  entries: string
  documents: string
  returnFront: string
  returnWork: string
  curriculumVitae: string
  cvEnglish: string
  guestbook: string
  help: string
  developmentLog: string
  developmentLogEnglish: string
  english: string
  chinese: string
  aboutMachine: string
  workInOwnWords: string
  portrait: string
  indexThisDir: string
  indexOwner: string
  indexOwnerNote: string
  indexPublished: string
  indexHomeNote: string
  indexHint: string
  projects: (count: number) => string
  papers: (count: number) => string
  awards: (count: number) => string
  notes: (count: number) => string
  shelves: (count: number) => string
  entryCount: (count: number) => string
  updated: (month: string) => string
  newSection: (number: string) => string
  addNote: string
  writeLog: string
  addPage: (path: string) => string
  languageSet: (name: string) => string
}

const en: Strings = {
  home: 'Home',
  homeKicker: 'HOME',
  workKicker: 'WORK',
  notesKicker: 'READING NOTES',
  logKicker: 'LOG',
  aboutKicker: 'ABOUT',
  sectionKicker: 'SECTION',
  honors: 'Honors',
  currentWork: 'Current work',
  archive: 'Archive',
  research: 'Research',
  files: 'Files',
  entries: 'Entries',
  documents: 'Documents',
  returnFront: 'Return to the front page',
  returnWork: 'Return to work',
  curriculumVitae: 'Curriculum vitae',
  cvEnglish: 'CV (English)',
  guestbook: 'Guestbook',
  help: 'help',
  developmentLog: 'Development log',
  developmentLogEnglish: 'Development log',
  english: 'ENGLISH',
  chinese: '中文',
  aboutMachine: 'About this machine',
  workInOwnWords: "Work, in the owner's words",
  portrait: 'Portrait',
  indexThisDir: '🏠 this directory',
  indexOwner: '👤 owner',
  indexOwnerNote: 'the homepage',
  indexPublished: 'the published home',
  indexHomeNote: 'your home; write here',
  indexHint: 'Type home for the front page; click a label above to open it.',
  projects: (count) => `${count} project${count === 1 ? '' : 's'}`,
  papers: (count) => `${count} paper${count === 1 ? '' : 's'}`,
  awards: (count) => `${count} award${count === 1 ? '' : 's'}`,
  notes: (count) => `${count} notes`,
  shelves: (count) => `${count} shelves`,
  entryCount: (count) => `${count} ${count === 1 ? 'entry' : 'entries'}`,
  updated: (month) => `updated ${month}`,
  newSection: (number) => `${number}  a new section — add one line in /etc/sections`,
  addNote: 'Add a note to any shelf in /home/owner/notes — the index reads the directory.',
  writeLog:
    'Write the next entry in /home/owner/development-log.md — this page lists both languages.',
  addPage: (path) => `Add a page to ${path} — this section reads the directory.`,
  languageSet: (name) => `language: ${name}`,
}

const zh: Strings = {
  home: '首页',
  homeKicker: '首页',
  workKicker: '工作',
  notesKicker: '阅读笔记',
  logKicker: '记录',
  aboutKicker: '关于',
  sectionKicker: '栏目',
  honors: '荣誉',
  currentWork: '当前项目',
  archive: '归档',
  research: '研究',
  files: '文件',
  entries: '条目',
  documents: '文档',
  returnFront: '返回首页',
  returnWork: '返回工作',
  curriculumVitae: '简历',
  cvEnglish: '英文简历',
  guestbook: '留言板',
  help: '帮助',
  developmentLog: '开发记录',
  developmentLogEnglish: '开发记录（英文）',
  english: '英文',
  chinese: '中文',
  aboutMachine: '关于这台机器',
  workInOwnWords: '工作，用我自己的话',
  portrait: '头像',
  indexThisDir: '🏠 当前目录',
  indexOwner: '👤 主页主人',
  indexOwnerNote: '个人主页',
  indexPublished: '发布出来的 home',
  indexHomeNote: '你的 home；可写',
  indexHint: '输入 home 回到首页；点击上面的标签可以打开栏目。',
  projects: (count) => `${count} 个项目`,
  papers: (count) => `${count} 篇论文`,
  awards: (count) => `${count} 项荣誉`,
  notes: (count) => `${count} 篇笔记`,
  shelves: (count) => `${count} 个书架`,
  entryCount: (count) => `${count} 条记录`,
  updated: (month) => `更新于 ${month}`,
  newSection: (number) => `${number}  新栏目 —— 在 /etc/sections 里加一行`,
  addNote: '在 /home/owner/notes 的任意书架里放一篇笔记 —— 索引会读取这个目录。',
  writeLog:
    '在 /home/owner/development-log.md 写下一条记录 —— 这一页会列出中英文两个版本。',
  addPage: (path) => `往 ${path} 放一个页面 —— 这个栏目会读取目录。`,
  languageSet: (name) => `语言：${name}`,
}

export function strings(locale: Locale): Strings {
  return locale === 'zh' ? zh : en
}

/* ------------------------------------------------------------------ */
/* terms that come from file and directory names                       */
/* ------------------------------------------------------------------ */

/**
 * Known names, normalized to lowercase words. The fallback is `humanize`, so a
 * folder the table has never heard of still reads as a title instead of a slug.
 */
const ZH_TERMS: Record<string, string> = {
  'computer science': '计算机科学',
  mathematics: '数学',
  humanities: '人文',
  skills: '技能',
  art: '艺术',
  calligraphy: '书法',
  'critical theory': '批判理论',
  history: '历史',
  literature: '文学',
  philosophy: '哲学',
  religion: '宗教',
  sociology: '社会学',
  anthropology: '人类学',
  'history of art': '艺术史',
  'the story of art': '艺术的故事',
  'the flow of gifts': '礼物的流动',
  'application scenarios': '应用场景',
  area: '研究方向',
  method: '方法',
  introduction: '简介',
  overview: '概述',
  award: '获奖',
  published: '发表',
  link: '链接',
  note: '备注',
  summary: '摘要',
  keywords: '关键词',
  paper: '论文',
  project: '项目',
  type: '类型',
  'tech stack': '技术栈',
  stack: '技术栈',
  features: '功能',
  results: '结果',
  background: '背景',
  motivation: '动机',
  status: '状态',
  description: '描述',
  date: '日期',
  authors: '作者',
  venue: '会议 / 期刊',
}

/** A Chinese word for a known name, or null so the caller can humanize it. */
export function zhTerm(name: string): string | null {
  const key = name
    .toLowerCase()
    .trim()
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
  return ZH_TERMS[key] ?? null
}
