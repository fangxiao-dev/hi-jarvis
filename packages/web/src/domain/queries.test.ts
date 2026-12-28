/* 视图即查询：收件箱（安全网）/ 本周 / 逾期，以及维度去重。 */
import { TaskSchema, ThreadSchema } from '@itinerary/schema/browser'
import { describe, expect, it } from 'vitest'
import { ctxDims } from './dims'
import { hiddenCount, inboxTasks, overdueTasks, tasksInWeek, weekAheadTasks, weekDates, ctxFor } from './queries'
import type { Task, Thread } from './types'
import { buildView } from './view'

const TODAY = '2026-12-14'
const WEEK = '2026-W51'
const mk = (id: string, o: Partial<Task> = {}): Task => TaskSchema.parse({ id, title: id, status: 'todo', ...o })
const th = (id: string, state: 'active' | 'hidden' = 'active'): Thread => ThreadSchema.parse({ id, title: id, domain: 'work', color: '#2563eb', state })
const q = (o: Partial<ReturnType<typeof ctxFor>> = {}) => ({ ...ctxFor({ today: TODAY, showHidden: false, globalThread: null }), ...o })

describe('收件箱 = 安全网查询（ADR-0013：原来的待定；不再有 status:inbox）', () => {
  const v = buildView(
    [
      mk('i1', { rank: 2 }), // 先放着的任务：todo + 空 do_on
      mk('i0', { rank: 1 }),
      mk('s1', { rank: 5 }),
      mk('s2', { status: 'doing', rank: 6 }), // doing / blocked 没排期也进来——开了头 / 卡住的活更不该消失
      mk('s3', { status: 'blocked', rank: 7 }),
      mk('d1', { status: 'done' }),
      mk('x1', { status: 'dropped' }),
      mk('t1', { do_on: TODAY }),
    ],
    [],
    [],
  )
  it('收件箱 = 没完成、没删、do_on 空：todo / doing / blocked 都收，按 rank 排；已排期的、done / dropped 的都不是', () => {
    expect(inboxTasks(v, q()).map((t) => t.id)).toEqual(['i0', 'i1', 's1', 's2', 's3'])
  })
  it('旧文件里的 status: inbox 读成 todo，没排期就是收件箱里的一张普通卡', () => {
    const legacy = buildView([TaskSchema.parse({ id: 'old', title: 'old', status: 'inbox', rank: 1 }), mk('n', { rank: 2 })], [], [])
    expect(inboxTasks(legacy, q()).map((t) => [t.id, t.status])).toEqual([['old', 'todo'], ['n', 'todo']])
  })
  it('带「主题未隐藏」条件；打开「显示已隐藏」才回来；被藏起来的条数可数（隐藏不能无声）', () => {
    const v2 = buildView([mk('s1', { thread: 'h' }), mk('s2')], [], [th('h', 'hidden')])
    expect(inboxTasks(v2, q()).map((t) => t.id)).toEqual(['s2'])
    expect(inboxTasks(v2, q({ showHidden: true })).map((t) => t.id).sort()).toEqual(['s1', 's2'])
    expect(hiddenCount(v2, q(), 'inbox', WEEK)).toBe(1)
    expect(hiddenCount(v2, q({ showHidden: true }), 'inbox', WEEK)).toBe(0)
  })
})

describe('收件箱是安全网：只排除「父项此刻真的可见」的子项（宁可重复显示，不可丢）', () => {
  const ids = (tasks: Task[], threads: Thread[] = [], o: Partial<ReturnType<typeof ctxFor>> = {}) => inboxTasks(buildView(tasks, [], threads), q(o)).map((t) => t.id)

  // ── 反向用例：规则不能被整个删掉 ──
  it('父项真的可见（todo / doing / blocked，没排期）的子项不进收件箱——父项卡片已经能看到它，再进是重复', () => {
    expect(ids([mk('p'), mk('c', { parent: 'p' })])).toEqual(['p'])
    expect(ids([mk('p', { status: 'doing' }), mk('c', { parent: 'p' })])).toEqual(['p'])
    expect(ids([mk('p', { status: 'blocked' }), mk('c', { parent: 'p' })])).toEqual(['p'])
  })
  it('父项排了期（在日程 / 挂历里可见）、主题也没隐藏 → 子项不进收件箱', () => {
    expect(ids([mk('p', { do_on: TODAY }), mk('c', { parent: 'p' })])).toEqual([])
    expect(ids([mk('p', { do_on: WEEK, thread: 'a' }), mk('c', { parent: 'p', thread: 'b' })], [th('a'), th('b')])).toEqual([])
  })
  it('父项和子项在不同的（都没隐藏的）主题 / 无主题，父项照样可见 → 子项不进收件箱', () => {
    expect(ids([mk('p', { thread: 'a' }), mk('c', { parent: 'p' })], [th('a')])).toEqual(['p'])
  })

  // ── 第 1 类：父项在隐藏主题里，子项在别处、没排期 ──
  it('第 1 类：父项在已隐藏主题 → 父项没显示 → 子项（别的主题 / 无主题）必须进收件箱', () => {
    const threads = [th('h', 'hidden'), th('b')]
    expect(ids([mk('p', { thread: 'h' }), mk('c', { parent: 'p', thread: 'b' })], threads)).toEqual(['c'])
    expect(ids([mk('p', { thread: 'h' }), mk('c', { parent: 'p' })], threads)).toEqual(['c'])
  })
  it('第 1 类：打开「显示已隐藏」→ 父项现身 → 子项又被它盖住（不重复）；而且这个子项不算「藏起来的」条数', () => {
    const v = buildView([mk('p', { thread: 'h' }), mk('c', { parent: 'p' })], [], [th('h', 'hidden')])
    expect(inboxTasks(v, q({ showHidden: true })).map((t) => t.id)).toEqual(['p'])
    expect(hiddenCount(v, q(), 'inbox', WEEK)).toBe(1) // 只有 p 在藏；c 已经看得见
  })
  it('第 1 类：全局 / widget 主题筛选把父项挡在范围外，父项同样「不可见」→ 子项进收件箱', () => {
    const tasks = [mk('p', { thread: 'a' }), mk('c', { parent: 'p', thread: 'b' })]
    expect(ids(tasks, [th('a'), th('b')], { widgetThread: 'b' })).toEqual(['c'])
    expect(ids(tasks, [th('a'), th('b')], { globalThread: 'b' })).toEqual(['c'])
  })

  // ── 第 2 类（已不存在）：父项在 status:inbox 的收件箱里 ──
  it('第 2 类不再有：旧收件箱并进了同一张卡，父项（旧 status:inbox 读成 todo）就在收件箱里、是一张可见的卡 → 子项被它盖住，不重复', () => {
    expect(ids([TaskSchema.parse({ id: 'p', title: 'p', status: 'inbox' }), mk('c', { parent: 'p' })])).toEqual(['p'])
  })

  // ── 第 3 类：blocked / doing 没排期 ──
  it('第 3 类：blocked / doing 且没排期的任务进收件箱（之前只有全景「未分类」里有）', () => {
    expect(ids([mk('b', { status: 'blocked' }), mk('d', { status: 'doing' })])).toEqual(['b', 'd'])
    expect(ids([mk('b', { status: 'blocked', do_on: TODAY })])).toEqual([]) // 排了期的不是收件箱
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
  it('第 4 类：多层链 A → B → C 都没排期：B 被 A 盖住不在收件箱，所以 C 的父项 B 其实没显示 → C 必须进收件箱', () => {
    expect(ids([mk('A'), mk('B', { parent: 'A' }), mk('C', { parent: 'B' })])).toEqual(['A', 'C'])
  })
  it('第 4 类：链上 B 已排期（在日程里可见）→ C 被 B 盖住；B 已完成 → C 进收件箱', () => {
    expect(ids([mk('A'), mk('B', { parent: 'A', do_on: TODAY }), mk('C', { parent: 'B' })])).toEqual(['A'])
    expect(ids([mk('A'), mk('B', { parent: 'A', status: 'done' }), mk('C', { parent: 'B' })])).toEqual(['A', 'C'])
  })
  it('第 4 类：数据里有环（schema 不允许，但脏数据不能让环里的任务全消失）→ 环里的都进收件箱，不死循环', () => {
    expect(ids([mk('m', { parent: 'n' }), mk('n', { parent: 'm' })]).sort()).toEqual(['m', 'n'])
    expect(ids([mk('s', { parent: 's' })])).toEqual(['s'])
  })
  it('第 4 类：任务的 thread 指向不存在的主题（主题被删）→ 当作无主题，不被当成「隐藏」，照样进收件箱', () => {
    expect(ids([mk('g', { thread: 'deleted' }), mk('k', { thread: 'deleted', parent: 'g' })])).toEqual(['g'])
    expect(ids([mk('p', { thread: 'deleted' }), mk('k', { parent: 'p' })])).toEqual(['p'])
  })
})

describe('逾期：只改视图不改数据（ADR-0003）', () => {
  it('过去的日期 + todo/doing = 逾期；周型在该周结束前不算；done 不算；do_on 原样', () => {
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
  it('tasksInWeek：本周七天里的日期型 + 本周周型；下周的、没排期的不在', () => {
    const v = buildView(
      [mk('a', { do_on: '2026-12-14' }), mk('b', { do_on: '2026-12-20' }), mk('c', { do_on: WEEK }), mk('d', { do_on: '2026-12-21' }), mk('e', { do_on: '2026-W52' }), mk('g')],
      [],
      [],
    )
    expect(tasksInWeek(v, q(), WEEK).map((t) => t.id).sort()).toEqual(['a', 'b', 'c'])
    expect(tasksInWeek(v, q(), '2026-W52').map((t) => t.id).sort()).toEqual(['d', 'e'])
  })
})

describe('本周卡片的口径：weekAheadTasks（浮动池 + 明天到周日；不含今天、不含已过去的日子）', () => {
  // TODAY = 周一 12/14。为了能测「已过去的日子」，下面用周三 12/16 当今天
  const v = buildView(
    [
      mk('mon', { do_on: '2026-12-14' }), // 已过去（周一）
      mk('tue', { do_on: '2026-12-15' }), // 已过去（周二）
      mk('wed', { do_on: '2026-12-16' }), // 今天
      mk('thu', { do_on: '2026-12-17' }), // 明天
      mk('sun', { do_on: '2026-12-20' }), // 周日
      mk('float', { do_on: WEEK }), // 本周浮动
      mk('next', { do_on: '2026-12-21' }), // 下周一
      mk('nextfloat', { do_on: '2026-W52' }),
      mk('unscheduled'), // 没排期：不在任何周里
    ],
    [],
    [],
  )
  const ahead = (today: string) => weekAheadTasks(v, q({ today }), WEEK, today).map((t) => t.id).sort()
  it('周三是今天：只有 明天（周四）、周日、浮动池；今天、周一周二、下周、收件箱都不在', () => {
    expect(ahead('2026-12-16')).toEqual(['float', 'sun', 'thu'])
  })
  it('周一是今天：周二到周日都算，今天（周一）不算', () => {
    expect(ahead('2026-12-14')).toEqual(['float', 'sun', 'thu', 'tue', 'wed'])
  })
  it('周日是今天：只剩浮动池——周日当天的在「今日」里，不重复数', () => {
    expect(ahead('2026-12-20')).toEqual(['float'])
  })
  it('是视图层过滤：同一条任务在 tasksInWeek / 今日口径里照常存在，数据没动', () => {
    expect(tasksInWeek(v, q({ today: '2026-12-16' }), WEEK).map((t) => t.id)).toContain('wed')
    expect(v.taskById.get('wed')!.do_on).toBe('2026-12-16')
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
