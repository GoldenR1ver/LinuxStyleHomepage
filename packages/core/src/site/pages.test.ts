import { describe, expect, it } from 'vitest'
import { boot, ownerUser } from '../testkit'
import { completeLine } from '../shell/complete'
import { frontPage, openSection, workPage } from './pages'

const files = {
  '/etc/landing':
    'none\nYujiang Adam Li\n\nrole: Computer science\n\nA final-year undergraduate at Nanjing University.\n\nI have always maintained a strong passion for the humanities.\n',
  '/etc/sections':
    'work | Work | projects | /home/owner/works\n' +
    'notes | Notes | reading | /home/owner/notes\n' +
    'log | Log | built | /home/owner\n' +
    'about | About | statement | /home/owner\n',
  '/etc/motd': 'A student.\n\nA second paragraph.\n\nType \'index\' for the map.\n',
  '/home/owner/works/index.txt': 'current | Alpha\narchive | Beta\n',
  '/home/owner/works/projects/Alpha/about.log':
    'Alpha\n\n[Link]:\nhttps://github.com/example/alpha\n\n[Application scenarios]:\nA first scenario.\n\n[Method]:\n- one\n- two\n',
  '/home/owner/works/projects/Beta/about.log':
    'Beta\n\n[Application scenarios]:\nA second scenario.\n\n[Java]:\nJava notes.\n',
  '/home/owner/works/projects/projects.log': 'I want to solve real problems through code.\n\nChange log.\n',
  '/home/owner/works/researches/Paper/about.log':
    'Paper\n\n[Award]:\nBest paper.\n\n[Area]:\nGraph work.\n',
  '/home/owner/notes/computer_science/computer_science.log': 'A shelf.\n',
  '/home/owner/notes/computer_science/deep-learning.pdf': 'pdf',
  '/home/owner/notes/humanities/humanities.log': 'Another shelf.\n',
  '/home/owner/notes/humanities/art/history-of-art.pdf': 'pdf',
  '/home/owner/me.pdf': 'pdf',
  '/home/owner/development-log.md': 'Development Log\n\nA record.\n',
  '/home/owner/development-log.en.md': 'Development Log\n\nA record in English.\n',
}

describe('the site pages', () => {
  it('reads the front page without losing its paragraphs', () => {
    const { rt } = boot({ user: ownerUser, files })
    const page = frontPage(rt, ownerUser)
    expect(page.title).toBe('Yujiang Adam Li')
    expect(page.meta).toEqual(['Computer science'])
    expect(page.standfirst).toHaveLength(2)
    expect(page.sections?.map((section) => section.id)).toEqual(['work', 'notes', 'log', 'about'])
  })

  it('honours the .index, so a current work is not filed as an archive', () => {
    const { rt } = boot({ user: ownerUser, files })
    const page = openSection(rt, ownerUser, 'work')
    expect(page.groups?.map((group) => group.label)).toEqual(['Honors', 'Current work', 'Archive', 'Research'])
    expect(page.groups?.[1]?.links.map((link) => link.title)).toEqual(['Alpha'])
    expect(page.groups?.[2]?.links.map((link) => link.title)).toEqual(['Beta'])
  })

  it('builds an article from the labelled blocks in about.log', () => {
    const { rt } = boot({ user: ownerUser, files })
    const page = workPage(rt, ownerUser, 'Alpha')
    expect(page.title).toBe('Alpha')
    expect(page.blocks?.map((block) => block.label)).toEqual(['Application scenarios', 'Method'])
    expect(page.blocks?.[1]?.items).toEqual(['one', 'two'])
    expect(page.meta).toContain('GitHub')
  })

  it('lists every note under its shelf, one click from the index', () => {
    const { rt } = boot({ user: ownerUser, files })
    const page = openSection(rt, ownerUser, 'notes')
    expect(page.groups?.map((group) => group.label)).toEqual(['Computer science', 'Humanities'])
    expect(page.groups?.[1]?.links.map((link) => link.title)).toEqual(['History of art'])
  })

  it('completes a section name after open', () => {
    const { ctx } = boot({ user: ownerUser, files })
    expect(completeLine('open w', ctx).line).toBe('open work ')
  })
})
