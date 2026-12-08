import { createShell } from '@home/core/app/session'
import { localeTag, otherLocale, pageTitle, setLocale, strings } from '@home/core/config/i18n'
import type { Runtime } from '@home/core/app/runtime'
import { authenticate, homeDir, ROOT, seedHome } from '@home/core/kernel/accounts'
import type { User } from '@home/core/kernel/types'
import { Mux, type Layout, type Pane } from '@home/core/mux/mux'
import { frontPage, type PageModel } from '@home/core/site/pages'
import { shellLoop } from './loop'
import { TermView } from './term'

const PREFIX_HELP = `tmux keys
  %            split left/right
  "            split up/down
  arrows/hjkl  move
  Alt+arrows   resize
  x            close pane
  c            new window
  &            close window
  n / p        next / previous window
  0-9          select window

From the shell: tmux list-windows | list-panes | rename-window name
`
/** A path in content/ is read by root, the same identity the build uses. */
const ROOT_USER: User = ROOT

export function startApp(rt: Runtime, warning = '') {
  const root = document.querySelector('#app')
  if (!(root instanceof HTMLElement)) throw new Error('missing #app')
  root.className = 'screen'
  const layout = document.createElement('div')
  layout.className = 'layout'
  const masthead = document.createElement('header')
  masthead.className = 'masthead'
  masthead.hidden = true
  masthead.setAttribute('aria-label', 'Site')
  const status = document.createElement('footer')
  status.className = 'status'
  const statusLeft = document.createElement('div')
  statusLeft.className = 'status-left'
  const statusRight = document.createElement('div')
  statusRight.className = 'status-right'
  const splitH = touchButton('side', () => current?.split('h'))
  const splitV = touchButton('stack', () => current?.split('v'))
  const clock = document.createElement('span')
  clock.className = 'clock'
  statusRight.append(splitH, splitV, clock)
  status.append(statusLeft, statusRight)
  root.append(masthead, layout, status)

  const views = new Map<string, TermView>()
  let current: Mux | null = null
  let front: TermView | null = null
  /** The account whose front page supplies the masthead; null before login. */
  let sessionUser: User | null = null
  let epoch = 0
  let prefix = false
  let focusTimer = 0
  const visits: string[] = []

  rt.procs = () => current?.processes() ?? []
  // `lang` changes the runtime from inside the shell; the chrome follows here,
  // without a reload. The printed scrollback keeps the words it was written in.
  rt.onLocaleChange = () => {
    document.documentElement.lang = localeTag(rt.locale)
    document.title = pageTitle(rt.locale, rt.site)
    if (sessionUser) renderMasthead(frontPage(rt, sessionUser))
  }
  window.addEventListener('keydown', onKey, true)
  window.addEventListener('focus', restoreFocus)
  window.setInterval(() => renderStatus(), 30_000)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      void flushVisits()
      return
    }
    restoreFocus()
  })

  void startSession()

  async function startSession() {
    const mine = epoch
    status.hidden = true
    // A homepage should open, not ask a question. The visitor becomes `guest`
    // in this browser only; `su owner` is still there for the owner, and the
    // guestbook still writes into a real home directory.
    const user = enterGuest(rt)
    if (mine !== epoch) return
    sessionUser = user
    const hostname = readHostname(rt)
    ensureHome(rt, user)
    const cwd = rt.fs.exists(user, homeDir(user)) ? homeDir(user) : '/'
    const ctx = createShell(rt, user, cwd)
    ctx.env.HOSTNAME = hostname
    const mux = new Mux((from) => {
      if (!from) return ctx
      return {
        user: from.user,
        realUser: from.realUser,
        cwd: from.cwd,
        env: { ...from.env },
        aliases: { ...from.aliases },
        functions: { ...from.functions },
        args: [],
        history: [],
        rt,
        host: from.host,
        columns: from.columns,
        closing: false,
        line: '',
      }
    })
    current = mux
    rt.mux = mux
    mux.onPane = (pane) => startPane(mux, pane)
    mux.onLayout = () => renderLayout()
    mux.onStatus = () => {
      markActive()
      focusActive()
      renderStatus()
    }
    const page = frontPage(rt, user)
    renderMasthead(page)
    const pane = mux.start('main', ctx)
    // The front page is printed on arrival: this is the site, and the prompt
    // waits below it.
    startPane(mux, pane, page, warning)
    status.hidden = false
    document.title = pageTitle(rt.locale, rt.site)
    renderLayout()
  }

  function startPane(mux: Mux, pane: Pane, introPage?: PageModel, introText = '') {
    const mine = epoch
    const view = new TermView()
    views.set(pane.id, view)
    pane.cancel = () => {
      views.delete(pane.id)
      view.cancel()
    }
    view.onActivate = () => {
      if (current !== mux) return
      mux.focus(pane.id)
      markActive()
      focusActive()
    }
    void shellLoop(view, pane.ctx, {
      intro: introText || undefined,
      introPage,
      onPrompt: () => renderStatus(),
      onCommand: (line, code) => noteVisit(pane.ctx.user.name, pane.ctx.user.uid, line, code),
    }).then((reason) => {
      if (mine !== epoch || current !== mux) return
      if (reason === 'closed') return
      if (reason === 'logout' || mux.paneCount() <= 1) {
        endSession()
        return
      }
      if (reason === 'exit') mux.killPane(pane.id)
    })
  }

  function endSession() {
    epoch += 1
    prefix = false
    const mux = current
    current = null
    rt.mux = null
    if (mux) for (const pane of mux.collect()) pane.cancel()
    views.clear()
    // The old view is gone from the DOM, so nothing should point at it: a
    // window-focus event would otherwise try to focus a detached node.
    front = null
    layout.replaceChildren()
    document.title = pageTitle(rt.locale, rt.site)
    void startSession()
  }

  /**
   * The one persistent piece of furniture: who this page belongs to, and the
   * columns, always one click away. The buttons run the same `open` command a
   * typist would, in whichever pane is active; a stage or pager is closed first
   * by `TermView.queue`, so a click never gets lost behind a document.
   */
  function renderMasthead(page: PageModel) {
    const t = strings(rt.locale)
    masthead.replaceChildren()
    const brand = document.createElement('button')
    brand.type = 'button'
    brand.className = 'mast-brand'
    brand.textContent = page.title
    brand.addEventListener('click', () => runActive('home'))
    masthead.append(brand)
    const nav = document.createElement('nav')
    nav.className = 'mast-nav'
    for (const section of page.nav) {
      const button = document.createElement('button')
      button.type = 'button'
      button.className = 'mast-item'
      button.append(spanOf('mast-no', section.number), spanOf('mast-word', section.label))
      button.addEventListener('click', () => runActive(section.command))
      nav.append(button)
    }
    const help = document.createElement('button')
    help.type = 'button'
    help.className = 'mast-help'
    help.textContent = t.help
    help.addEventListener('click', () => runActive('help'))
    nav.append(help)
    // The one control that is not part of the owner's data: the language.
    // It reads as the language it will switch *to*.
    const language = document.createElement('button')
    language.type = 'button'
    language.className = 'mast-help mast-lang'
    language.textContent = rt.locale === 'zh' ? 'EN' : '中文'
    language.title = rt.locale === 'zh' ? 'Switch to English' : '切换到中文'
    language.setAttribute('aria-label', language.title)
    language.addEventListener('click', toggleLocale)
    // Outside the scrolling nav: the switch is always one click away, even when
    // the columns overflow on a narrow screen.
    masthead.append(nav, language)
    masthead.hidden = false
  }

  function runActive(line: string) {
    const view = activeView()
    if (view) view.queue(line)
    else front?.queue(line)
  }

  /**
   * One click: remember the choice, then rebuild the session so the front page,
   * the masthead and every page label print in the new language. The visitor is
   * a guest whose home is this tab, so a fresh session loses nothing on disk.
   */
  function toggleLocale() {
    // The port redraws the chrome; rebuilding the session then reprints the
    // front page and every nav label in the chosen language.
    setLocale(rt, otherLocale(rt.locale))
    endSession()
  }

  function enterGuest(rt: Runtime): User {
    // An unknown name creates a session account; `guest` is used only in this
    // browser and its home is marked ephemeral, so a refresh forgets it.
    const login = authenticate(rt.fs, 'guest', '')
    if (!login) throw new Error('cannot start a guest session')
    void rt.persist().catch(() => {
      /* a private-mode browser simply forgets the guest next time */
    })
    return login.user
  }

  function renderLayout() {
    const mux = current
    if (!mux) return
    const session = mux.attachedSession()
    const win = session.windows[session.active]
    layout.replaceChildren(win ? renderNode(win.layout) : document.createElement('div'))
    markActive()
    focusActive()
    renderStatus()
  }

  function renderNode(node: Layout): HTMLElement {
    if (node.t === 'pane') {
      const wrap = document.createElement('div')
      wrap.className = 'split-child'
      const view = views.get(node.id)
      if (view) wrap.append(view.el)
      return wrap
    }
    const el = document.createElement('div')
    el.className = `split ${node.t === 'row' ? 'across' : 'stack'}`
    el.append(renderNode(node.a), renderNode(node.b))
    // The ratio is the first child's share, expressed as flex-grow so the panes
    // keep sharing whatever space the window has.
    const first = el.firstElementChild
    const second = el.lastElementChild
    if (first instanceof HTMLElement && second instanceof HTMLElement) {
      first.style.flexGrow = String(node.ratio)
      second.style.flexGrow = String(1 - node.ratio)
      // A basis of zero makes flex-grow alone decide the split.
      first.style.flexBasis = '0'
      second.style.flexBasis = '0'
    }
    return el
  }

  function markActive() {
    const id = current ? safeActiveId(current) : ''
    for (const [paneId, view] of views) view.setActive(paneId === id)
  }

  function focusActive() {
    const id = current ? safeActiveId(current) : ''
    const view = views.get(id)
    if (view) front = view
    view?.focus()
  }

  function restoreFocus() {
    window.clearTimeout(focusTimer)
    focusTimer = window.setTimeout(() => {
      if (selectionInScroll()) return
      front?.focus()
    }, 0)
  }

  function renderStatus() {
    statusLeft.replaceChildren()
    const mux = current
    if (!mux) {
      clock.textContent = ''
      return
    }
    const session = mux.attachedSession()
    const name = document.createElement('span')
    name.className = 'session'
    name.textContent = session.name
    statusLeft.append(name)
    session.windows.forEach((win, index) => {
      const button = document.createElement('button')
      button.type = 'button'
      button.className = index === session.active ? 'win on' : 'win'
      button.textContent = `${index}:${win.name}${index === session.active ? '*' : ''}`
      button.addEventListener('click', () => mux.selectWindow(index))
      statusLeft.append(button)
    })
    if (prefix) {
      clock.textContent = 'prefix'
      return
    }
    const pane = mux.activePane()
    const now = new Date()
    const p = (value: number) => String(value).padStart(2, '0')
    clock.textContent = `${pane.ctx.user.name}  ${pane.ctx.cwd}  ${p(now.getHours())}:${p(now.getMinutes())}`
  }

  function onKey(event: KeyboardEvent) {
    if (event.ctrlKey && event.key.toLowerCase() === 'b') {
      event.preventDefault()
      event.stopPropagation()
      prefix = true
      renderStatus()
      return
    }
    if (!prefix) return
    event.preventDefault()
    event.stopPropagation()
    prefix = false
    const mux = current
    if (!mux || event.isComposing) {
      renderStatus()
      return
    }
    const key = event.key
    const resizeBy = event.altKey
    if (key === '%' && !resizeBy) mux.split('h')
    else if (key === '"' && !resizeBy) mux.split('v')
    else if (key === 'ArrowLeft' || key === 'h') {
      if (resizeBy) mux.resizePane('L')
      else mux.selectPane('L')
    } else if (key === 'ArrowRight' || key === 'l') {
      if (resizeBy) mux.resizePane('R')
      else mux.selectPane('R')
    } else if (key === 'ArrowUp' || key === 'k') {
      if (resizeBy) mux.resizePane('U')
      else mux.selectPane('U')
    } else if (key === 'ArrowDown' || key === 'j') {
      if (resizeBy) mux.resizePane('D')
      else mux.selectPane('D')
    } else if (key === 'x') {
      if (!mux.killPane()) activeView()?.print('cannot close the last pane. use exit.\n', 'dim')
    } else if (key === 'c') mux.newWindow()
    else if (key === '&') {
      if (!mux.killWindow()) activeView()?.print('cannot close the last window\n', 'dim')
    } else if (key === ',') {
      activeView()?.print('type: tmux rename-window name\n', 'dim')
    } else if (key === 'n') mux.nextWindow(1)
    else if (key === 'p') mux.nextWindow(-1)
    else if (key === 'd') activeView()?.print('already attached. there is only one client.\n', 'dim')
    else if (key === '?') activeView()?.print(PREFIX_HELP, 'dim')
    else if (/^[0-9]$/.test(key)) mux.selectWindow(Number(key))
    renderStatus()
  }

  function activeView(): TermView | undefined {
    const mux = current
    if (!mux) return undefined
    return views.get(safeActiveId(mux))
  }

  function noteVisit(user: string, uid: number, line: string, code: number) {
    if (!rt.site.reportVisits || uid === 0 || !rt.mail.configured) return
    visits.push(`${new Date().toISOString()} ${user} ${code} ${line}`)
    if (visits.length >= 20) void flushVisits()
  }

  async function flushVisits() {
    if (!visits.length) return
    const body = visits.splice(0, visits.length).join('\n')
    try {
      await rt.mail.send({ kind: 'visit', user: 'guest', body })
    } catch {
      /* a failed visit report must not break the shell */
    }
  }
}

/** `pam_mkhomedir`: an account with no home gets one, owned by itself, holding the skeleton. */
function ensureHome(rt: Runtime, user: User) {
  if (user.uid === 0) return
  const home = homeDir(user)
  try {
    if (rt.fs.exists(user, home)) {
      // A home that shipped without the skeleton still deserves the guide, so a
      // visitor who logs in as an existing guest is not left with an empty pane.
      seedHome(rt.fs, user)
      return
    }
  } catch {
    return
  }
  rt.fs.begin()
  try {
    rt.fs.mkdir(user, home, { parents: true })
    rt.fs.finish()
  } catch {
    if (rt.fs.inTx()) rt.fs.abort()
    return
  }
  seedHome(rt.fs, user)
}

function readHostname(rt: Runtime): string {
  try {
    const file = rt.fs.read(ROOT_USER, '/etc/hostname')
    if (file.encoding === 'utf8' && file.content.trim()) return file.content.trim()
  } catch {
    /* fall back to the configured name */
  }
  return rt.site.hostname
}

function spanOf(className: string, value: string): HTMLSpanElement {
  const node = document.createElement('span')
  node.className = className
  node.textContent = value
  return node
}

function selectionInScroll(): boolean {
  const sel = window.getSelection()
  if (!sel || sel.isCollapsed || !sel.anchorNode) return false
  const el = sel.anchorNode instanceof Element ? sel.anchorNode : sel.anchorNode.parentElement
  return Boolean(el?.closest('.scroll'))
}

function safeActiveId(mux: Mux): string {
  try {
    return mux.activePane().id
  } catch {
    return ''
  }
}

function touchButton(label: string, onClick: () => void): HTMLButtonElement {
  const button = document.createElement('button')
  button.type = 'button'
  button.className = 'touch'
  button.textContent = label
  button.addEventListener('click', onClick)
  return button
}
