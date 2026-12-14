/* 视图即查询：收件箱 / 待定 / 本周 / 逾期，以及维度去重。 */
import { TaskSchema, ThreadSchema } from '@itinerary/schema/browser'
import { describe, expect, it } from 'vitest'
import { ctxDims } from './dims'
import { hiddenCount, inboxTasks, overdueTasks, somedayTasks, tasksInWeek, weekDates, ctxFor } from './queries'
import type { Task, Thread } from './types'
import { buildView } from './view'

const TODAY = '2026-12-14'
const WEEK = '2026-W51'
const mk = (id: string, o: Partial<Task> = {}): Task => TaskSchema.parse({ id, title: id, status: 'todo', ...o })
const th = (id: string, state: 'active' | 'hidden' = 'active'): Thread => ThreadSchema.parse({ id, title: id, domain: 'work', color: '#2563eb', state })
const q = (o: Partial<ReturnType<typeof ctxFor>> = {}) => ({ ...ctxFor({ today: TODAY, showHidden: false, globalThread: null }), ...o })

describe('收件箱 / 待定：同样是空 do_on，靠 status 区分', () => {
  const v = buildView(
    [
      mk('i1', { status: 'inbox', rank: 2 }),
      mk('i0', { status: 'inbox', rank: 1 }),
      mk('s1', { rank: 5 }), // todo + 空 do_on = 待定
      mk('s2', { status: 'doing' }), // doing 不是待定
      mk('d1', { status: 'done' }),
      mk('t1', { do_on: TODAY }),
    ],
    [],
    [],
  )
  it('收件箱 = status inbox，按 rank 排', () => {
    expect(inboxTasks(v, q()).map((t) => t.id)).toEqual(['i0', 'i1'])
  })
  it('待定 = status todo 且 do_on 空；收件箱的、已排期的、doing / done 的都不是', () => {
    expect(somedayTasks(v, q()).map((t) => t.id)).toEqual(['s1'])
  })
  it('待定带「主题未隐藏」条件；打开「显示已隐藏」才回来；被藏起来的条数可数（隐藏不能无声）', () => {
    const v2 = buildView([mk('s1', { thread: 'h' }), mk('s2')], [], [th('h', 'hidden')])
    expect(somedayTasks(v2, q()).map((t) => t.id)).toEqual(['s2'])
    expect(somedayTasks(v2, q({ showHidden: true })).map((t) => t.id).sort()).toEqual(['s1', 's2'])
    expect(hiddenCount(v2, q(), 'someday', WEEK)).toBe(1)
  })
})

describe('待定：排除「父项仍活着」的子项', () => {
  const ids = (tasks: Task[]) => somedayTasks(buildView(tasks, [], []), q()).map((t) => t.id)
  it('父项活着（todo / doing）的子项不显示——父项卡片已经能看到它', () => {
    expect(ids([mk('p'), mk('c', { parent: 'p' })])).toEqual(['p'])
    expect(ids([mk('p', { status: 'doing' }), mk('c', { parent: 'p' })])).toEqual([])
  })
  it('父项已完成的子项显示', () => {
    expect(ids([mk('p', { status: 'done' }), mk('c', { parent: 'p' })])).toEqual(['c'])
  })
  it('父项已删除（dropped，或已不在视图里）的子项显示', () => {
    expect(ids([mk('p', { status: 'dropped' }), mk('c', { parent: 'p' })])).toEqual(['c'])
    expect(ids([mk('c', { parent: 'gone' })])).toEqual(['c'])
  })
})

describe('逾期：只改视图不改数据（ADR-0003）', () => {
  it('过去的日期 + todo/doing = 逾期；周型在该周结束前不算；done / inbox 不算；do_on 原样', () => {
    const tasks = [
      mk('o1', { do_on: '2026-12-10' }),
      mk('o2', { do_on: '2026-12-13', status: 'doing' }),
      mk('w1', { do_on: WEEK }),
      mk('w0', { do_on: '2026-W50' }), // 上周的周型：已结束 → 逾期
      mk('x1', { do_on: '2026-12-10', status: 'done' }),
      mk('x2', { do_on: '2026-12-10', status: 'blocked' }),
      mk('n1', { do_on: TODAY }),
    ]
    const v = buildView(tasks, [], [])
    expect(overdueTasks(v, q()).map((t) => t.id)).toEqual(['o1', 'o2', 'w0']) // ORDER BY do_on, rank：字符串序，日期型 '2026-12-…' 在周型 '2026-W…' 前面
    expect(v.taskById.get('o1')!.do_on).toBe('2026-12-10')
  })
})

describe('本周待办：日期型 + 周型', () => {
  it('weekDates 是周一起的七天', () => {
    expect(weekDates(WEEK)).toEqual(['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18', '2026-12-19', '2026-12-20'])
  })
  it('tasksInWeek：本周七天里的日期型 + 本周周型；下周的、收件箱的、没排期的不在', () => {
    const v = buildView(
      [mk('a', { do_on: '2026-12-14' }), mk('b', { do_on: '2026-12-20' }), mk('c', { do_on: WEEK }), mk('d', { do_on: '2026-12-21' }), mk('e', { do_on: '2026-W52' }), mk('f', { status: 'inbox' }), mk('g')],
      [],
      [],
    )
    expect(tasksInWeek(v, q(), WEEK).map((t) => t.id).sort()).toEqual(['a', 'b', 'c'])
    expect(tasksInWeek(v, q(), '2026-W52').map((t) => t.id).sort()).toEqual(['d', 'e'])
  })
})

describe('维度去重：widget 已经说了的维度，卡片不重复', () => {
  it('groupBy 说了维度 → 藏；filter 限定了维度 → 也藏（不认识具体维度名）', () => {
    expect(ctxDims({ groupBy: 'thread' })).toEqual({ thread: true })
    expect(ctxDims({ filter: { thread: 'product' } })).toEqual({ thread: true })
    expect(ctxDims({ filter: { thread: '__none' } })).toEqual({ thread: true }) // 「未分类」也是一个取值
    expect(ctxDims({ filter: { thread: null } })).toEqual({})
    expect(ctxDims({ filter: {} })).toEqual({})
    expect(ctxDims({})).toEqual({})
  })
})
