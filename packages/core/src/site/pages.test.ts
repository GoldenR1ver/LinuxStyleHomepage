import { describe, expect, it } from 'vitest'
import { boot, ownerUser } from '../testkit'
import { completeLine } from '../shell/complete'
import { runLine } from '../shell/runner'
import { frontPage, openSection, workPage } from './pages'

const files = {
  '/etc/landing':
    'none\nYujiang Adam Li\n\nrole: Computer science\n\nA final-year undergraduate at Nanjing University.\n\nI have always maintained a strong passion for the humanities.\n',
  '/etc/sections':
    'work | Work | projects | /home/owner/works\n' +
    'notes | Notes | reading | /home/owner/notes\n' +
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
    expect(page.sections?.map((section) => section.id)).toEqual(['work', 'notes', 'about'])
  })

  it('lists the awards in honors.txt beside the ones found in about.log', () => {
    const { rt } = boot({
      user: ownerUser,
      files: {
        ...files,
        '/home/owner/works/honors.txt':
          '# awards with no project behind them\n' +
          "Nanjing University People's Scholarship, Third Class\n" +
          "Nanjing University People's Scholarship for Research and Competition | 2024\n",
        '/home/owner/works/honors.txt.zh':
          '南京大学人民奖学金三等奖\n南京大学人民奖学金科研竞赛奖 | 2024\n',
      },
    })
    const page = openSection(rt, ownerUser, 'work')
    const honors = page.groups?.find((group) => group.label === 'Honors')
    expect(honors?.links.map((link) => link.title)).toEqual([
      'Best paper.',
      "Nanjing University People's Scholarship, Third Class",
      "Nanjing University People's Scholarship for Research and Competition",
    ])
    expect(honors?.links[1]?.note).toBeUndefined()
    expect(honors?.links[2]?.note).toBe('2024')

    rt.locale = 'zh'
    const zh = openSection(rt, ownerUser, 'work')
    const zhHonors = zh.groups?.find((group) => group.label === '荣誉')
    expect(zhHonors?.links.map((link) => link.title)).toContain('南京大学人民奖学金三等奖')
    expect(zhHonors?.links.map((link) => link.title)).toContain('南京大学人民奖学金科研竞赛奖')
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

  it('reads the .zh neighbours when the reader switches to Chinese', async () => {
    const { rt, ctx } = boot({
      user: ownerUser,
      files: {
        ...files,
        '/etc/landing.zh':
          'none\n李宇江\n\nrole: 计算机科学 · 南京大学\n\n南京大学的一名本科生。\n',
        '/etc/sections.zh':
          'work | 工作 | 项目 | /home/owner/works\n' +
          'notes | 笔记 | 阅读 | /home/owner/notes\n' +
          'log | 记录 | 建造 | /home/owner\n' +
          'about | 关于 | 陈述 | /home/owner\n',
        '/etc/motd.zh': '一名学生。\n',
      },
    })
    rt.locale = 'zh'
    const page = frontPage(rt, ownerUser)
    expect(page.kicker).toBe('首页')
    expect(page.title).toBe('李宇江')
    expect(page.meta).toEqual(['计算机科学 · 南京大学'])
    expect(page.sections?.map((section) => section.label)).toEqual(['工作', '笔记', '记录', '关于'])
    expect(page.footer?.map((link) => link.title)).toContain('简历')

    // A known shelf name is translated; an unknown one still reads as a title.
    const notes = openSection(rt, ownerUser, 'notes')
    expect(notes.groups?.map((group) => group.label)).toEqual(['计算机科学', '人文'])

    // The command flips the runtime and the next page reads English again.
    const result = await runLine('lang en', ctx)
    expect(result.code).toBe(0)
    expect(rt.locale).toBe('en')
    expect(frontPage(rt, ownerUser).title).toBe('Yujiang Adam Li')
  })

  it('falls back to the English file when a translation is missing', () => {
    const { rt } = boot({ user: ownerUser, files })
    rt.locale = 'zh'
    // No /etc/landing.zh in this fixture: the English landing still renders.
    const page = frontPage(rt, ownerUser)
    expect(page.title).toBe('Yujiang Adam Li')
    expect(page.kicker).toBe('首页')
  })

  it('completes a section name after open', () => {
    const { ctx } = boot({ user: ownerUser, files })
    expect(completeLine('open w', ctx).line).toBe('open work ')
  })

  it('reaches the map as a terminal table', async () => {
    const { ctx } = boot({ user: ownerUser, files })
    const text = await runLine('index', ctx)
    expect(text.stage).toBeUndefined()
    expect(text.stdout).toContain('Work')
    expect(text.stdout).toContain('/home/owner/works')
  })

  it('keeps the short help short, and puts the rest behind help all', async () => {
    const { ctx } = boot({ user: ownerUser, files })
    const short = await runLine('help', ctx)
    expect(short.pager).toBeUndefined()
    expect(short.stdout).toContain('hello')
    expect(short.stdout).not.toContain('mount')
    expect((await runLine('help all', ctx)).pager).toContain('Commands')
  })
})
