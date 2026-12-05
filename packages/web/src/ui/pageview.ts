/**
 * The page renderer: one structured page in, one DOM tree out.
 *
 * Every string here is written with `textContent`, so a page built from a file
 * cannot become markup. A link carries either a command (run by the shell when
 * it is clicked) or an off-site address; it never turns a path into an ad hoc
 * URL, which is the same rule the Markdown reader follows.
 */
import type { PageLink, PageModel, PageSection } from '@home/core/site/pages'

export function renderPage(page: PageModel): HTMLElement {
  const root = document.createElement('div')
  root.className = `page page-${page.format}${page.variation ? ` page-${page.variation}` : ''}`

  const head = document.createElement('header')
  head.className = 'page-head'
  if (page.kicker) head.append(el('div', 'page-kicker', page.kicker))
  head.append(el('h1', 'page-title', page.title))
  if (page.meta?.length) head.append(metaLine(page.meta))
  if (page.format !== 'front' && page.standfirst?.length) {
    head.append(standfirst(page.standfirst, 'page-standfirst'))
  }
  root.append(head)

  if (page.format === 'front') {
    const lead = document.createElement('div')
    lead.className = 'page-lead'
    const statement = document.createElement('div')
    statement.className = 'page-statement'
    if (page.standfirst?.length) statement.append(standfirst(page.standfirst, 'page-standfirst'))
    lead.append(statement)
    if (page.portrait) {
      const figure = document.createElement('figure')
      figure.className = 'page-portrait'
      const image = document.createElement('img')
      image.src = page.portrait.url
      image.alt = page.portrait.alt
      image.decoding = 'async'
      figure.append(image)
      lead.append(figure)
    } else {
      lead.classList.add('no-portrait')
    }
    root.append(lead)
  }

  if (page.sections?.length) {
    const index = document.createElement('nav')
    index.className = 'front-index'
    index.setAttribute('aria-label', 'Sections')
    for (const section of page.sections) {
      index.append(sectionRow(section))
    }
    root.append(index)
  }

  if (page.blocks?.length) root.append(blockList(page))

  if (page.groups?.length) {
    const groups = document.createElement('div')
    groups.className = 'page-groups'
    let number = 0
    for (const group of page.groups) {
      const section = document.createElement('section')
      section.className = 'page-group'
      const label = document.createElement('h2')
      label.className = 'group-label'
      label.append(el('span', 'group-word', group.label))
      section.append(label)
      if (group.note) section.append(el('p', 'group-note', group.note))
      const list = document.createElement('ol')
      list.className = 'link-list'
      for (const link of group.links) {
        number += 1
        const item = document.createElement('li')
        item.append(el('span', 'link-no', String(number).padStart(2, '0')))
        item.append(linkNode(link))
        list.append(item)
      }
      section.append(list)
      groups.append(section)
    }
    root.append(groups)
  }

  if (page.placeholder) {
    const mark = document.createElement('p')
    mark.className = 'page-placeholder'
    mark.textContent = page.placeholder
    root.append(mark)
  }

  if (page.footer?.length) {
    const footer = document.createElement('footer')
    footer.className = 'page-footer'
    const list = document.createElement('nav')
    list.className = 'foot-links'
    for (const link of page.footer) list.append(linkNode(link))
    footer.append(list)
    root.append(footer)
  }

  return root
}

function el(tag: string, className: string, value: string): HTMLElement {
  const node = document.createElement(tag)
  node.className = className
  node.textContent = value
  return node
}

function standfirst(paragraphs: string[], className: string): HTMLElement {
  const body = document.createElement('div')
  body.className = className
  for (const paragraph of paragraphs) body.append(el('p', 'standfirst-line', paragraph))
  return body
}

function metaLine(values: string[]): HTMLElement {
  const line = document.createElement('ul')
  line.className = 'page-meta'
  for (const value of values) line.append(el('li', 'meta-item', value))
  return line
}

function sectionRow(section: PageSection): HTMLElement {
  const row = document.createElement('a')
  row.className = 'index-row'
  row.dataset.cmd = section.command
  row.tabIndex = 0
  row.setAttribute('role', 'link')
  row.addEventListener('keydown', activate)
  row.append(el('span', 'index-no', section.number))
  row.append(el('span', 'index-label', section.label))
  const note = el('span', 'index-note', section.note ?? '')
  row.append(note)
  row.append(el('span', 'index-arrow', '→'))
  return row
}

/** A command link has no href, so Enter and Space have to be wired by hand. */
function activate(event: Event): void {
  if (!(event instanceof KeyboardEvent)) return
  if (event.key !== 'Enter' && event.key !== ' ') return
  if (!(event.currentTarget instanceof HTMLElement)) return
  event.preventDefault()
  event.stopPropagation()
  event.currentTarget.click()
}

function linkNode(link: PageLink): HTMLElement {
  const node = document.createElement(link.command || link.href ? 'a' : 'span')
  node.className = 'page-link'
  if (link.command) {
    node.dataset.cmd = link.command
    node.tabIndex = 0
    node.setAttribute('role', 'link')
    node.addEventListener('keydown', activate)
  }
  if (link.href) {
    node.setAttribute('href', link.href)
    if (/^https?:/i.test(link.href)) {
      node.setAttribute('target', '_blank')
      node.setAttribute('rel', 'noopener')
    }
  }
  node.append(el('span', 'link-title', link.title))
  if (link.meta) node.append(el('span', 'link-meta', link.meta))
  if (link.note) node.append(el('span', 'link-note', link.note))
  return node
}

function blockList(page: PageModel): HTMLElement {
  const wrap = document.createElement('div')
  wrap.className = 'page-blocks'
  for (const block of page.blocks ?? []) {
    const row = document.createElement('section')
    row.className = 'block'
    if (block.label) {
      const label = el('h2', 'block-label', block.label)
      row.append(label)
    }
    const body = document.createElement('div')
    body.className = 'block-body'
    for (const paragraph of block.paragraphs) body.append(el('p', 'block-line', paragraph))
    if (block.items?.length) {
      const list = document.createElement('ul')
      list.className = 'block-items'
      for (const item of block.items) list.append(el('li', 'block-item', item))
      body.append(list)
    }
    row.append(body)
    wrap.append(row)
  }
  return wrap
}
