/*
 * do_on 的**展示/视图侧**辅助（逾期、降精度目标、人话格式化）。
 * 解析本身（YYYY-MM-DD / YYYY-Www 的校验）只有一份：@itinerary/schema 的 parseDoOn（ADR-0001）。
 * 这里不许再写 parseDoOn，也不许自己写正则拆 do_on。
 */
import { parseDoOn, type DoOn } from '@itinerary/schema/browser'
import { addDays, daysBetween, fmtWeekRange, isoWeekOf, md, weekEnd } from './dates'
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
  if (p.kind === 'week') return fmtWeekRange(p.week)
  return '—'
}

/**
 * 给 toast / 批量抽屉用的 do_on 描述。周型也是日期范围（不出 W 编号），但加「周」字以区别于单日：
 * 2026-12-16 → '12/16'；2026-W51 → '12/14–12/20 这周'（给了 today 时：本周 / 下周 / 其它周 → 这周 / 下周 / 整周）；空 → '—'。
 */
export function fmtDoOnFull(v: string | null, today?: string): string {
  const p = doOnOrNone(v)
  if (p.kind !== 'week') return fmtDoOn(v)
  // 给了「今天」就按它说清楚是哪一周：改期菜单的「下周」写完，toast 不能说「12/21–12/27 这周」。不给 = 原来的写法
  const tag = !today ? '这周' : p.week === isoWeekOf(today) ? '这周' : p.week === isoWeekOf(addDays(today, 7)) ? '下周' : '整周'
  return `${fmtWeekRange(p.week)} ${tag}`
}

/** 卡片 / 全景上「已认领」徽标的悬浮说明。保留「认了这周，没定哪天」这句心智模型教学。 */
export function doOnHint(v: string | null): string {
  const p = doOnOrNone(v)
  if (p.kind === 'week') return `认了这周（${fmtWeekRange(p.week)}），没定哪天`
  if (p.kind === 'day') return `认了 ${md(p.date)} 这天`
  return '没排期'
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

/** 逾期栏标题行要一直说的两个数：多少条、最早的卡了多少天（ADR-0003：那份压迫感是故意的，折叠也不能藏）。 */
export function overdueSummary(tasks: Pick<Task, 'do_on'>[], today: string): { count: number; oldestDays: number } {
  return { count: tasks.length, oldestDays: tasks.reduce((m, t) => Math.max(m, overdueDays(t, today)), 0) }
}

export function tomorrow(today: string): string {
  return addDays(today, 1)
}
