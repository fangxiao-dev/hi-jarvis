/* 日期工具。全部按 UTC 算，避免时区/夏令时把「某一天」算偏。字符串日期 'YYYY-MM-DD' 可直接字典序比较。 */

const WD = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']

const pad = (n: number) => (n < 10 ? '0' + n : '' + n)

export function dparse(s: string): Date {
  const [y, m, d] = s.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d))
}
export function dfmt(d: Date): string {
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`
}
export function addDays(s: string, n: number): string {
  const d = dparse(s)
  d.setUTCDate(d.getUTCDate() + n)
  return dfmt(d)
}
/** 周一 = 0 … 周日 = 6 */
export function dowMon0(s: string): number {
  return (dparse(s).getUTCDay() + 6) % 7
}
export function wdName(s: string): string {
  return WD[dparse(s).getUTCDay()]
}
/** '2026-12-13' → '12/13' */
export function md(s: string): string {
  return s.slice(5).replace('-', '/')
}
export function daysBetween(a: string, b: string): number {
  return Math.round((dparse(b).getTime() - dparse(a).getTime()) / 864e5)
}
function week1Monday(y: number): string {
  const jan4 = dfmt(new Date(Date.UTC(y, 0, 4)))
  return addDays(jan4, -dowMon0(jan4))
}
/** ISO 周：'2026-12-13' → '2026-W50' */
export function isoWeekOf(s: string): string {
  const thu = addDays(s, -dowMon0(s) + 3)
  const y = +thu.slice(0, 4)
  const n = Math.round(daysBetween(week1Monday(y), thu) / 7) + 1
  return `${y}-W${pad(n)}`
}
export function weekStart(w: string): string {
  return addDays(week1Monday(+w.slice(0, 4)), (+w.slice(6) - 1) * 7)
}
export function weekEnd(w: string): string {
  return addDays(weekStart(w), 6)
}
/**
 * 周型 do_on 的**人话**：'2026-W51' → '12/14–12/20'（周一到周日，ISO 周）。
 * 界面上不出现 W 编号——没人关心这是第几周，关心的是哪几天（docs/ux-backlog.md「ISO 周记法」）。
 * 只改显示：do_on 里存的仍然是 '2026-W51'（ADR-0001）。
 * 跨年不带年份：'2026-W53' → '12/28–01/03'（月份回绕本身就说明了跨年）。认不得的输入原样返回，不抛错。
 */
export function fmtWeekRange(w: string): string {
  if (!/^\d{4}-W\d{2}$/.test(w)) return w
  const start = weekStart(w)
  const end = addDays(start, 6)
  return `${md(start)}–${md(end)}`
}
/** 同上，但把「本周 / 下周」说出来：本周 → '本周 12/14–12/20'，下周 → '下周 12/21–12/27'，其余只有范围。 */
export function fmtWeekRangeRel(w: string, thisWk: string): string {
  const r = fmtWeekRange(w)
  if (w === thisWk) return `本周 ${r}`
  if (w === isoWeekOf(addDays(weekStart(thisWk), 7))) return `下周 ${r}`
  return r
}
/** 下周一（严格晚于 s 的第一个周一；今天就是周一 → 7 天后）。 */
export function nextMonday(s: string): string {
  return addDays(s, 7 - dowMon0(s))
}
/** s 所在那周的周五（可能已经过去）。 */
export function fridayOfWeek(s: string): string {
  return addDays(s, 4 - dowMon0(s))
}
export { todayString } from '@itinerary/schema/browser'
