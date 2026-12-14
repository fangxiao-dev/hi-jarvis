/**
 * do_on 三种承诺精度的唯一解析入口（ADR-0001）。任何地方不许自己 parse。
 * 日期 YYYY-MM-DD / 周 YYYY-Www（ISO 8601，按年份校验周数）/ 空。
 */
export type DoOn = { kind: 'none' } | { kind: 'day'; date: string } | { kind: 'week'; week: string }

const DAY_RE = /^(\d{4})-(\d{2})-(\d{2})$/
const WEEK_RE = /^(\d{4})-W(\d{2})$/

/** 严格校验 YYYY-MM-DD（拒绝 2026-02-30、带时刻、非补零）。 */
export function isValidDay(s: string): boolean {
  const m = DAY_RE.exec(s)
  if (!m) return false
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])]
  const dt = new Date(0)
  dt.setUTCFullYear(y, mo - 1, d) // 不用 Date.UTC：它把 0–99 年映射到 1900+
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d
}

/** ISO 8601 一年有几周（52 或 53）。2026 是 53，2025 是 52。 */
export function isoWeeksInYear(year: number): number {
  const p = (y: number) => (y + Math.floor(y / 4) - Math.floor(y / 100) + Math.floor(y / 400)) % 7
  return p(year) === 4 || p(year - 1) === 3 ? 53 : 52
}

export function parseDoOn(v: unknown): DoOn {
  if (v === null || v === undefined || v === '') return { kind: 'none' }
  if (typeof v === 'string') {
    if (isValidDay(v)) return { kind: 'day', date: v }
    const w = WEEK_RE.exec(v)
    if (w) {
      const week = Number(w[2])
      if (week >= 1 && week <= isoWeeksInYear(Number(w[1]))) return { kind: 'week', week: v }
    }
  }
  throw new Error(`非法 do_on：${String(v)}（应为 YYYY-MM-DD、有效的 YYYY-Www，或留空）`)
}

export function isValidDoOn(v: unknown): boolean {
  try {
    parseDoOn(v)
    return true
  } catch {
    return false
  }
}
