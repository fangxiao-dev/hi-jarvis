/*
 * do_on 的**展示/视图侧**辅助（逾期、降精度目标、人话格式化）。
 * 解析本身（YYYY-MM-DD / YYYY-Www 的校验）只有一份：@itinerary/schema 的 parseDoOn（ADR-0001）。
 * 这里不许再写 parseDoOn，也不许自己写正则拆 do_on。
 */
import { parseDoOn, type DoOn } from '@itinerary/schema/browser'
import { addDays, daysBetween, dowMon0, md, weekEnd } from './dates'
import type { Task } from './types'

/**
 * 展示用：非法值当作「没认」。schema 的 parseDoOn 对非法输入会抛；服务端已保证快照里的 do_on 合法，
 * 所以这里只可能遇到我们自己乐观写入的值——它们在发出前已被 schema 校验过，抛错路径是纵深防御，不是常态。
 */
function doOnOrNone(v: unknown): DoOn {
  try {
    return parseDoOn(v)
  } catch {
    return { kind: 'none' }
  }
}

export function fmtDoOn(v: string | null): string {
  const p = doOnOrNone(v)
  if (p.kind === 'day') return md(p.date)
  if (p.kind === 'week') return p.week.slice(5)
  return '—'
}

/** do_on 的「精度」，给 describe 用（周型展示完整的 2026-W51，不截断）。 */
export function fmtDoOnFull(v: string | null): string {
  const p = doOnOrNone(v)
  return p.kind === 'week' ? p.week : fmtDoOn(v)
}

/** 逾期是视图属性，永远不写回数据（ADR-0003）。周型在该周结束前不算逾期。 */
export function isOverdue(t: Pick<Task, 'status' | 'do_on'>, today: string): boolean {
  if (t.status !== 'todo' && t.status !== 'doing') return false
  const p = doOnOrNone(t.do_on)
  if (p.kind === 'day') return p.date < today
  if (p.kind === 'week') return weekEnd(p.week) < today
  return false
}

export function overdueDays(t: Pick<Task, 'do_on'>, today: string): number {
  const p = doOnOrNone(t.do_on)
  const end = p.kind === 'day' ? p.date : p.kind === 'week' ? weekEnd(p.week) : today
  return daysBetween(end, today)
}

/** 「降精度」目标：周五及以后（本周只剩不到 3 天）降到下周。 */
export function weekDemoteTarget(today: string, thisWeek: string, nextWeek: string): string {
  return dowMon0(today) >= 4 ? nextWeek : thisWeek
}
export function tomorrow(today: string): string {
  return addDays(today, 1)
}
