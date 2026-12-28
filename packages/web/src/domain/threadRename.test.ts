/* 全景改主题名：只改 title、上限 10 个字符（码点）、空名 / 没变不写；改完所有地方显示的名字一起变。 */
import { TaskSchema, ThreadSchema } from '@itinerary/schema/browser'
import { describe, expect, it } from 'vitest'
import { groupTasks } from './dims'
import { planThreadRename } from './threadRename'
import { panoramaZones } from './panorama'
import { ctxFor } from './queries'
import { fmtField } from './describe'
import type { Task, Thread } from './types'
import { buildView } from './view'

const mk = (id: string, o: Partial<Task> = {}): Task => TaskSchema.parse({ id, title: id, status: 'todo', ...o })
const th = (id: string, title: string, o = {}): Thread => ThreadSchema.parse({ id, title, domain: 'work', color: '#2563eb', state: 'active', ...o })
const v = buildView([mk('a', { thread: 'ai', do_on: '2026-12-16' }), mk('b', { thread: 'ai' })], [], [th('ai', '个人 AI 工作流'), th('kaispan', 'KaiSpan')])

describe('planThreadRename', () => {
  it('只写 title 一个字段；id 不在 patch 里、不是新 id（文件名 = id，不会跟着变）', () => {
    const p = planThreadRename(v, 'kaispan', '开跨')!
    expect(p.items).toEqual([{ id: 'kaispan', patch: { title: '开跨' } }])
    expect(Object.keys(p.items[0].patch)).toEqual(['title'])
  })
  it('前后空白去掉、中间的空白（含换行）压成一个空格', () => {
    expect(planThreadRename(v, 'kaispan', '  新\n 名字  ')!.items[0].patch).toEqual({ title: '新 名字' })
  })
  it('空名字 / 只有空白 = null（不写，调用方回退原值）', () => {
    expect(planThreadRename(v, 'kaispan', '')).toBeNull()
    expect(planThreadRename(v, 'kaispan', '   \n ')).toBeNull()
  })
  it('没变 = null（不写、没有 toast）；不存在的主题 = null', () => {
    expect(planThreadRename(v, 'kaispan', 'KaiSpan')).toBeNull()
    expect(planThreadRename(v, 'kaispan', ' KaiSpan ')).toBeNull()
    expect(planThreadRename(v, 'ghost', '随便')).toBeNull()
  })
  it('上限 10 个字符按码点：10 个汉字放得下，第 11 个被截掉；emoji 算 1 个', () => {
    expect(planThreadRename(v, 'kaispan', '一二三四五六七八九十')!.items[0].patch.title).toBe('一二三四五六七八九十')
    expect(planThreadRename(v, 'kaispan', '一二三四五六七八九十十一')!.items[0].patch.title).toBe('一二三四五六七八九十')
    expect(planThreadRename(v, 'kaispan', '😀'.repeat(10))!.items[0].patch.title).toBe('😀'.repeat(10))
    expect(planThreadRename(v, 'kaispan', '😀'.repeat(11))!.items[0].patch.title).toBe('😀'.repeat(10))
  })
  it('toast 文案说清楚是改名、从什么到什么', () => {
    expect(planThreadRename(v, 'kaispan', '开跨')!.label).toBe('主题改名 · KaiSpan → 开跨（所有区里显示的名字一起变）')
  })
})

describe('改完之后：显示主题名的每个地方读的是同一个 title（一处改、处处变）', () => {
  const renamed = buildView(v.tasks, [], v.threads.map((t) => (t.id === 'ai' ? { ...t, ...planThreadRename(v, 'ai', '工作流')!.items[0].patch } : t)))
  it('全景分区 / 分组头（工作台、收件箱、待定、逾期都走 groupTasks→threadById）/ toast 里的「主题 A → B」/ 改主题菜单', () => {
    expect(panoramaZones(renamed, ctxFor({ today: '2026-12-16', showHidden: false, globalThread: null })).find((z) => z.key === 'ai')!.thread!.title).toBe('工作流')
    const g = groupTasks(renamed.tasks, renamed, 'thread')!.find((x) => x.key === 'ai')!
    expect(renamed.threadById.get(g.key!)!.title).toBe('工作流')
    expect(fmtField(renamed, 'thread', 'ai')).toBe('工作流')
    expect(renamed.threads.filter((t) => t.state === 'active').map((t) => t.title)).toContain('工作流') // ThreadMenuItems 画的就是这个列表
  })
  it('任务一个字段都没碰：thread 仍然是 id（改名不会让任务丢主题）', () => {
    expect(renamed.taskById.get('a')!.thread).toBe('ai')
    expect(renamed.tasks).toEqual(v.tasks)
  })
})
