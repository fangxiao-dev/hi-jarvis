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
    .filter((t) => t.do_on === doOn && t.status !== 'dropped' && t.status !== 'inbox' && passes(v, q, t))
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
    if (t.status === 'dropped' || t.status === 'inbox') continue
    if (!hiddenHide(v, q, t) || !matchFilter(v, q, t)) continue
    if (t.do_on === q.today || isOverdue(t, q.today)) n++
  }
  return n
}

/** 收件箱 = status == inbox（CONTEXT.md）。没有 Inbox 实体，这就是一条查询。 */
export function inboxTasks(v: View, q: QueryCtx): Task[] {
  return v.tasks.filter((t) => t.status === 'inbox' && passes(v, q, t)).sort(byRank)
}

/**
 * 待定 = status == todo 且 do_on 为空（且主题未隐藏——passes 已含），**再排除「父项仍活着」的子项**。
 * 父项活着时，子项通过父项卡片（子项进度 0/2）就看得到，再进待定是重复；
 * 父项已完成（done）或已删除（dropped / 已不在视图里）后，没排期的子项再没别处可见——必须出现在待定，否则就是丢活。
 */
export function somedayTasks(v: View, q: QueryCtx): Task[] {
  const parentAlive = (t: Task) => {
    if (!t.parent) return false
    const p = v.taskById.get(t.parent)
    return !!p && p.status !== 'done' && p.status !== 'dropped'
  }
  return v.tasks.filter((t) => t.status === 'todo' && !t.do_on && !parentAlive(t) && passes(v, q, t)).sort(byRank)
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
      if (t.status === 'dropped' || t.status === 'inbox' || !passes(v, q, t)) return false
      if (!t.do_on) return false
      const p = parseDoOn(t.do_on)
      return p.kind === 'week' ? p.week === w : p.kind === 'day' ? p.date >= s && p.date <= e : false
    })
    .sort(byDoOnRank)
}

export type HiddenKind = 'today' | 'week' | 'someday'
/** 该 widget 本该显示、却因为主题被隐藏而没显示的条数——隐藏不能是无声的。收件箱没有这个提示（原型如此）。 */
export function hiddenCount(v: View, q: QueryCtx, kind: HiddenKind, week: string): number {
  let n = 0
  for (const t of v.tasks) {
    if (t.status === 'dropped' || t.status === 'inbox') continue
    if (!hiddenHide(v, q, t) || !matchFilter(v, q, t)) continue
    if (kind === 'someday') {
      if (t.status === 'todo' && !t.do_on) n++
    } else if (kind === 'today') {
      if (t.do_on === q.today || isOverdue(t, q.today)) n++
    } else if (t.do_on) {
      const p = parseDoOn(t.do_on)
      if (p.kind === 'week' ? p.week === week : p.kind === 'day' && p.date >= weekStart(week) && p.date <= weekEnd(week)) n++
    }
  }
  return n
}
