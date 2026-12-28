/*
 * 视图 = 查询（AGENTS.md 约定 4）。这里没有任何「今日聚焦」实体，只有 View 上的纯函数。
 * 排序规则全局统一 ORDER BY do_on, rank（ADR-0004）。
 *
 * 原型里用模块级可变量 curFilter 传筛选条件，这里改成显式的 QueryCtx 参数——纯函数，可测，不会串 widget。
 */
import { parseDoOn } from '@itinerary/schema/browser'
import { addDays, weekEnd, weekStart } from './dates'
import { isOverdue } from './doOn'
import type { CalEvent, Task, WidgetConfig } from './types'
import type { View } from './view'

/** 「未分类」不是 Thread 实体，是查询 thread == null 的过滤键（CONTEXT.md）。 */
export const UNCAT = '__none'

export interface QueryCtx {
  today: string
  /** 面板开关：把已隐藏主题的东西带回所有视图 */
  showHidden: boolean
  /** 全局主题筛选（chip 条）。chip 条本轮没做，字段和语义留着。 */
  globalThread: string | null
  /** 本 widget 的 filter.thread */
  widgetThread: string | null
}

export function ctxFor(base: Pick<QueryCtx, 'today' | 'showHidden' | 'globalThread'>, cfg?: Pick<WidgetConfig, 'filter'>): QueryCtx {
  return { ...base, widgetThread: cfg?.filter?.thread ?? null }
}

const byRank = (a: Task, b: Task) => a.rank - b.rank
const byDoOnRank = (a: Task, b: Task) => (a.do_on! < b.do_on! ? -1 : a.do_on! > b.do_on! ? 1 : a.rank - b.rank)

export function matchThread(v: View, t: { thread: string | null }, key: string): boolean {
  return key === UNCAT ? !(t.thread && v.threadById.has(t.thread)) : t.thread === key
}
function matchFilter(v: View, q: QueryCtx, t: Task): boolean {
  return (!q.globalThread || matchThread(v, t, q.globalThread)) && (!q.widgetThread || matchThread(v, t, q.widgetThread))
}

/**
 * 「已隐藏主题」的任务退出所有默认视图——因为所有查询都过 passes()。数据一个字没改。
 * 筛选到那条线、或打开「显示已隐藏」就回来。
 */
function hiddenHide(v: View, q: QueryCtx, t: Task): boolean {
  const th = t.thread ? v.threadById.get(t.thread) : undefined
  if (!th || th.state !== 'hidden' || q.showHidden) return false
  if (q.globalThread === t.thread || q.widgetThread === t.thread) return false
  return true
}
export function passes(v: View, q: QueryCtx, t: Task): boolean {
  return !hiddenHide(v, q, t) && matchFilter(v, q, t)
}
/** Event 不能 later，只能随主题一起隐藏 */
export function eventVisible(v: View, q: QueryCtx, e: CalEvent): boolean {
  const th = e.thread ? v.threadById.get(e.thread) : undefined
  return !th || th.state !== 'hidden' || q.showHidden || q.globalThread === e.thread || q.widgetThread === e.thread
}

export function tasksOn(v: View, q: QueryCtx, doOn: string): Task[] {
  return v.tasks
    .filter((t) => t.do_on === doOn && t.status !== 'dropped' && passes(v, q, t))
    .sort(byRank)
}
export function overdueTasks(v: View, q: QueryCtx): Task[] {
  return v.tasks.filter((t) => isOverdue(t, q.today) && passes(v, q, t)).sort(byDoOnRank)
}
export function eventsOn(v: View, q: QueryCtx, date: string): CalEvent[] {
  return v.events.filter((e) => e.date === date && eventVisible(v, q, e))
}
/** 「今日」本该显示、但因为主题被隐藏而没显示的条数——隐藏不能是无声的。 */
export function hiddenTodayCount(v: View, q: QueryCtx): number {
  let n = 0
  for (const t of v.tasks) {
    if (t.status === 'dropped') continue
    if (!hiddenHide(v, q, t) || !matchFilter(v, q, t)) continue
    if (t.do_on === q.today || isOverdue(t, q.today)) n++
  }
  return n
}

/** 没完成、没删——收件箱「收」的状态范围（todo / doing / blocked）。 */
const isOpenTask = (t: Task) => t.status !== 'done' && t.status !== 'dropped'

/** t 的祖项链会绕回 t 自己（成环）。schema 不允许，但脏数据不能让收件箱把环里的任务全吞掉。 */
function inCycle(v: View, t: Task): boolean {
  const seen = new Set<string>([t.id])
  for (let p = t.parent ? v.taskById.get(t.parent) : undefined; p; p = p.parent ? v.taskById.get(p.parent) : undefined) {
    if (p.id === t.id) return true
    if (seen.has(p.id)) return false // 环在更上面，t 只是挂在环下面
    seen.add(p.id)
  }
  return false
}

/**
 * 这一项此刻有没有「作为一张卡片」真的摆在用户面前（在当前 q 的范围内）：
 * 没完成 / 没删、没被隐藏主题或筛选挡掉，并且——排了期就一定在日程 / 挂历里；
 * 没排期的话，只有它自己没被它的（可见的）父项盖住、能进收件箱时才算。
 */
function cardShown(v: View, q: QueryCtx, t: Task): boolean {
  return isOpenTask(t) && passes(v, q, t) && (!!t.do_on || !coveredByParent(v, q, t))
}

/** t 的父项此刻真的显示着——父项卡片上的子项进度（0/2）就是 t 的落脚处，t 不必再进收件箱。 */
function coveredByParent(v: View, q: QueryCtx, t: Task): boolean {
  const p = t.parent ? v.taskById.get(t.parent) : undefined
  return !!p && !inCycle(v, t) && cardShown(v, q, p)
}

/**
 * 收件箱 = **安全网**（CONTEXT.md「收件箱是安全网」，ADR-0013；原来叫「待定」，和 status:inbox 的旧收件箱合并后沿用这条查询）：
 * 接住所有「没完成、没排期、在当前范围内没有别处能看见」的任务。
 * 收 status ∈ {todo, doing, blocked} 且 do_on 为空，且 passes（主题没被隐藏 / 筛选）。
 *
 * 排除规则（唯一的一条）：父项**此刻真的可见**的子项不收——父项卡片上有子项进度，再进收件箱是重复。
 * 「可见」≠「活着」：父项在已隐藏主题 / 被筛选挡掉 / 已完成 / 已删 / 不存在 / 自己也被它的父项盖住（链中间断）时，
 * 子项必须进收件箱。原则：**宁可重复显示，不可丢**——两处都能看到只是小毛病，一处都看不到就是丢活。
 */
export function inboxTasks(v: View, q: QueryCtx): Task[] {
  return v.tasks.filter((t) => isOpenTask(t) && !t.do_on && passes(v, q, t) && !coveredByParent(v, q, t)).sort(byRank)
}

/** 周 w 的七天（周一起）。 */
export function weekDates(w: string): string[] {
  const s = weekStart(w)
  return Array.from({ length: 7 }, (_, i) => addDays(s, i))
}

/** 落在周 w 里的（周型 == w，或日期型在 w 的七天内）。ORDER BY do_on, rank。 */
export function tasksInWeek(v: View, q: QueryCtx, w: string): Task[] {
  const s = weekStart(w)
  const e = weekEnd(w)
  return v.tasks
    .filter((t) => {
      if (t.status === 'dropped' || !passes(v, q, t)) return false
      if (!t.do_on) return false
      const p = parseDoOn(t.do_on)
      return p.kind === 'week' ? p.week === w : p.kind === 'day' ? p.date >= s && p.date <= e : false
    })
    .sort(byDoOnRank)
}

/**
 * 「本周」卡片自己管的那部分：本周浮动（周型 == w）+ 严格晚于今天的日子（明天 → 周日）。
 * **不含今天**（它们在「今日」里，同一条不在屏幕上出现两次）、**不含已过去的日子**（未完成的在逾期里，完成的不需要再看）。
 * 卡片右上角的计数就是它的长度。这是视图层的过滤——do_on 一个字节都没动，同一条任务在「今日」里照常算。
 */
export function weekAheadTasks(v: View, q: QueryCtx, w: string, today: string): Task[] {
  return tasksInWeek(v, q, w).filter((t) => {
    const p = parseDoOn(t.do_on!)
    return p.kind === 'week' || (p.kind === 'day' && p.date > today)
  })
}

export type HiddenKind = 'today' | 'week' | 'inbox'
/** 该 widget 本该显示、却因为主题被隐藏而没显示的条数——隐藏不能是无声的。 */
export function hiddenCount(v: View, q: QueryCtx, kind: HiddenKind, week: string): number {
  if (kind === 'inbox') {
    // 「打开显示已隐藏之后，收件箱会多出几条」。直接拿收件箱自己的查询做差，不另写一份口径（两份口径迟早漂移）。
    // 多出来的 = 只因为自己的主题被隐藏而不显示的任务；隐藏父项的子项不算（它已经在默认收件箱里了，第 1 类）。
    // 反过来，打开后有的子项会被刚现身的父项盖住而「少掉」——所以是差集，不是两边条数相减。
    if (q.showHidden) return 0
    const shown = new Set(inboxTasks(v, q).map((t) => t.id))
    return inboxTasks(v, { ...q, showHidden: true }).filter((t) => !shown.has(t.id)).length
  }
  let n = 0
  for (const t of v.tasks) {
    if (t.status === 'dropped') continue
    if (!hiddenHide(v, q, t) || !matchFilter(v, q, t)) continue
    if (kind === 'today') {
      if (t.do_on === q.today || isOverdue(t, q.today)) n++
    } else if (t.do_on) {
      const p = parseDoOn(t.do_on)
      if (p.kind === 'week' ? p.week === week : p.kind === 'day' && p.date >= weekStart(week) && p.date <= weekEnd(week)) n++
    }
  }
  return n
}
