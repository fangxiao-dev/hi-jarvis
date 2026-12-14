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
      mk('s2', { status: 'doing', rank: 6 }), // doing / blocked 没排期也是待定——开了头 / 卡住的活更不该消失
      mk('s3', { status: 'blocked', rank: 7 }),
      mk('d1', { status: 'done' }),
      mk('x1', { status: 'dropped' }),
      mk('t1', { do_on: TODAY }),
    ],
    [],
    [],
  )
  it('收件箱 = status inbox，按 rank 排', () => {
    expect(inboxTasks(v, q()).map((t) => t.id)).toEqual(['i0', 'i1'])
  })
  it('待定 = 没完成、没删、do_on 空、不在收件箱：todo / doing / blocked 都收；收件箱的、已排期的、done / dropped 的都不是', () => {
    expect(somedayTasks(v, q()).map((t) => t.id)).toEqual(['s1', 's2', 's3'])
  })
  it('待定带「主题未隐藏」条件；打开「显示已隐藏」才回来；被藏起来的条数可数（隐藏不能无声）', () => {
    const v2 = buildView([mk('s1', { thread: 'h' }), mk('s2')], [], [th('h', 'hidden')])
    expect(somedayTasks(v2, q()).map((t) => t.id)).toEqual(['s2'])
    expect(somedayTasks(v2, q({ showHidden: true })).map((t) => t.id).sort()).toEqual(['s1', 's2'])
    expect(hiddenCount(v2, q(), 'someday', WEEK)).toBe(1)
  })
})

describe('待定是安全网：只排除「父项此刻真的可见」的子项（宁可重复显示，不可丢）', () => {
  const ids = (tasks: Task[], threads: Thread[] = [], o: Partial<ReturnType<typeof ctxFor>> = {}) => somedayTasks(buildView(tasks, [], threads), q(o)).map((t) => t.id)

  // ── 反向用例：规则不能被整个删掉 ──
  it('父项真的可见（todo / doing / blocked，没排期）的子项不进待定——父项卡片已经能看到它，再进是重复', () => {
    expect(ids([mk('p'), mk('c', { parent: 'p' })])).toEqual(['p'])
    expect(ids([mk('p', { status: 'doing' }), mk('c', { parent: 'p' })])).toEqual(['p'])
    expect(ids([mk('p', { status: 'blocked' }), mk('c', { parent: 'p' })])).toEqual(['p'])
  })
  it('父项排了期（在日程 / 挂历里可见）、主题也没隐藏 → 子项不进待定', () => {
    expect(ids([mk('p', { do_on: TODAY }), mk('c', { parent: 'p' })])).toEqual([])
    expect(ids([mk('p', { do_on: WEEK, thread: 'a' }), mk('c', { parent: 'p', thread: 'b' })], [th('a'), th('b')])).toEqual([])
  })
  it('父项和子项在不同的（都没隐藏的）主题 / 无主题，父项照样可见 → 子项不进待定', () => {
    expect(ids([mk('p', { thread: 'a' }), mk('c', { parent: 'p' })], [th('a')])).toEqual(['p'])
  })

  // ── 第 1 类：父项在隐藏主题里，子项在别处、没排期 ──
  it('第 1 类：父项在已隐藏主题 → 父项没显示 → 子项（别的主题 / 无主题）必须进待定', () => {
    const threads = [th('h', 'hidden'), th('b')]
    expect(ids([mk('p', { thread: 'h' }), mk('c', { parent: 'p', thread: 'b' })], threads)).toEqual(['c'])
    expect(ids([mk('p', { thread: 'h' }), mk('c', { parent: 'p' })], threads)).toEqual(['c'])
  })
  it('第 1 类：打开「显示已隐藏」→ 父项现身 → 子项又被它盖住（不重复）；而且这个子项不算「藏起来的」条数', () => {
    const v = buildView([mk('p', { thread: 'h' }), mk('c', { parent: 'p' })], [], [th('h', 'hidden')])
    expect(somedayTasks(v, q({ showHidden: true })).map((t) => t.id)).toEqual(['p'])
    expect(hiddenCount(v, q(), 'someday', WEEK)).toBe(1) // 只有 p 在藏；c 已经看得见
  })
  it('第 1 类：全局 / widget 主题筛选把父项挡在范围外，父项同样「不可见」→ 子项进待定', () => {
    const tasks = [mk('p', { thread: 'a' }), mk('c', { parent: 'p', thread: 'b' })]
    expect(ids(tasks, [th('a'), th('b')], { widgetThread: 'b' })).toEqual(['c'])
    expect(ids(tasks, [th('a'), th('b')], { globalThread: 'b' })).toEqual(['c'])
  })

  // ── 第 2 类：父项在收件箱 ──
  it('第 2 类：父项在收件箱（全景不收、待定不收）→ 子项必须进待定', () => {
    expect(ids([mk('p', { status: 'inbox' }), mk('c', { parent: 'p' })])).toEqual(['c'])
  })

  // ── 第 3 类：blocked / doing 没排期 ──
  it('第 3 类：blocked / doing 且没排期的任务进待定（之前只有全景「未分类」里有）', () => {
    expect(ids([mk('b', { status: 'blocked' }), mk('d', { status: 'doing' })])).toEqual(['b', 'd'])
    expect(ids([mk('b', { status: 'blocked', do_on: TODAY })])).toEqual([]) // 排了期的不是待定
  })

  // ── 原有：done / 删除 / 悬空 ──
  it('父项已完成的子项显示', () => {
    expect(ids([mk('p', { status: 'done' }), mk('c', { parent: 'p' })])).toEqual(['c'])
  })
  it('父项已删除（dropped，或 parent 悬空：已不在视图里）的子项显示', () => {
    expect(ids([mk('p', { status: 'dropped' }), mk('c', { parent: 'p' })])).toEqual(['c'])
    expect(ids([mk('c', { parent: 'gone' })])).toEqual(['c'])
  })

  // ── 第 4 类（自己找的）：祖项链中间断了 / 环 / 悬空主题 ──
  it('第 4 类：多层链 A → B → C 都没排期：B 被 A 盖住不在待定，所以 C 的父项 B 其实没显示 → C 必须进待定', () => {
    expect(ids([mk('A'), mk('B', { parent: 'A' }), mk('C', { parent: 'B' })])).toEqual(['A', 'C'])
  })
  it('第 4 类：链上 B 已排期（在日程里可见）→ C 被 B 盖住；B 已完成 → C 进待定', () => {
    expect(ids([mk('A'), mk('B', { parent: 'A', do_on: TODAY }), mk('C', { parent: 'B' })])).toEqual(['A'])
    expect(ids([mk('A'), mk('B', { parent: 'A', status: 'done' }), mk('C', { parent: 'B' })])).toEqual(['A', 'C'])
  })
  it('第 4 类：数据里有环（schema 不允许，但脏数据不能让环里的任务全消失）→ 环里的都进待定，不死循环', () => {
    expect(ids([mk('m', { parent: 'n' }), mk('n', { parent: 'm' })]).sort()).toEqual(['m', 'n'])
    expect(ids([mk('s', { parent: 's' })])).toEqual(['s'])
  })
  it('第 4 类：任务的 thread 指向不存在的主题（主题被删）→ 当作无主题，不被当成「隐藏」，照样进待定', () => {
    expect(ids([mk('g', { thread: 'deleted' }), mk('k', { thread: 'deleted', parent: 'g' })])).toEqual(['g'])
    expect(ids([mk('p', { thread: 'deleted', status: 'inbox' }), mk('k', { parent: 'p' })])).toEqual(['k'])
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
