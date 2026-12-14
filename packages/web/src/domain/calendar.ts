/*
 * 挂历（一周）的数据模型。视图即查询：这里没有任何新数据，只有对 View 的纯函数。
 *
 * 三种 do_on 精度在挂历里的位置（ADR-0001）：
 *   日期型 2026-12-16 → 那一天的格子
 *   周型   2026-W51   → 该周顶部的横带（band）。它不属于任何一天，塞进某一格是在撒谎
 *   空                → 不在挂历里（那是收件箱 / 待定的事）
 * 逾期（ADR-0003）：任务**留在它原来的 do_on 那一格 / 那一周的横带里**，只多一个 isOverdue 标记；挂历永远不写 do_on。
 * 看不见当前周以前的格子时，用 earlierOverdue 告诉你「更早还有 N 项」并给出最早的那一周，由用户自己跳过去。
 */
import { parseDoOn } from '@itinerary/schema/browser'
import { addDays, isoWeekOf, weekEnd, weekStart } from './dates'
import { isOverdue } from './doOn'
import { eventVisible, overdueTasks, tasksOn, weekDates, type QueryCtx } from './queries'
import type { CalEvent, Task } from './types'
import type { View } from './view'

export interface CalDay {
  date: string
  isToday: boolean
  isPast: boolean
  tasks: Task[]
  events: CalEvent[]
}
export interface WeekModel {
  week: string
  start: string
  end: string
  /** 周型 do_on == week 的任务 */
  band: Task[]
  days: CalDay[]
  /** 这一周之前、仍然逾期的任务数；firstWeek = 其中最早的那条所在的周（跳过去用） */
  earlierOverdue: { count: number; firstWeek: string | null }
}

/** 事件跨天（end_date）时，每一天的格子里都要有它。 */
function eventsCovering(v: View, q: QueryCtx, date: string): CalEvent[] {
  return v.events.filter((e) => e.date <= date && date <= (e.end_date ?? e.date) && eventVisible(v, q, e))
}

export function shiftWeek(w: string, n: number): string {
  return isoWeekOf(addDays(weekStart(w), 7 * n))
}

/** 一条任务 do_on 所在的那一周（日期型 → 它所在的周；周型 → 它自己）。 */
function weekOfDoOn(t: Task): string | null {
  const p = parseDoOn(t.do_on)
  return p.kind === 'day' ? isoWeekOf(p.date) : p.kind === 'week' ? p.week : null
}

export function weekModel(v: View, q: QueryCtx, week: string): WeekModel {
  const start = weekStart(week)
  const days = weekDates(week).map((date) => ({
    date,
    isToday: date === q.today,
    isPast: date < q.today,
    tasks: tasksOn(v, q, date),
    events: eventsCovering(v, q, date),
  }))
  const earlier = overdueTasks(v, q).filter((t) => {
    const w = weekOfDoOn(t)
    return w !== null && weekEnd(w) < start
  })
  const weeks = earlier.map((t) => weekOfDoOn(t)!).sort()
  return {
    week,
    start,
    end: weekEnd(week),
    band: tasksOn(v, q, week),
    days,
    earlierOverdue: { count: earlier.length, firstWeek: weeks[0] ?? null },
  }
}

/** 挂历里一张卡是不是逾期——和工作台是同一个定义（isOverdue），不在这里另写。 */
export const isOverdueOn = (t: Task, today: string) => isOverdue(t, today)
