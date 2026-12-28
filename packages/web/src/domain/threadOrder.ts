/*
 * 主题（分组）的先后次序——数据在主题自己的 `rank` 上（第十五轮，ADR-0004 的同一套浮点 rank，不另起 groupRank / order）。
 *
 * 规则（orderThreads）：有 rank 的在前、按 rank 升序；没有 rank 的在后、保持传入顺序（服务端 / 快照给的是文件名字母序）。
 * 并列 rank 也保持传入顺序（稳定）。未分类（thread = null）不是主题实体，永远在最后，不在这里。
 * 旧 vault 一个主题都没有 rank → 次序和以前完全一样（文件名字母序）。
 */
import { rankBetween, RANK_STEP } from '@itinerary/schema/browser'
import type { Thread } from './types'

type Ranked = Pick<Thread, 'id'> & { rank?: number | null }
const hasRank = (t: Ranked): t is Ranked & { rank: number } => typeof t.rank === 'number'

export function orderThreads<T extends Ranked>(threads: readonly T[]): T[] {
  const ranked = threads.filter((t): t is T & { rank: number } => hasRank(t)).sort((a, b) => a.rank - b.rank) // Array.prototype.sort 稳定
  return [...ranked, ...threads.filter((t) => !hasRank(t))]
}

export interface ThreadRankWrite {
  id: string
  rank: number
}

/**
 * 把主题 movedId 挪到 targetId 的前 / 后，算出要写的 rank。返回 null = 挪完顺序没变（不写）。
 * `ordered` 必须是 orderThreads 之后的全局次序（含当前不显示的主题——次序是主题自己的属性，不是某个 widget 的）。
 *
 * 要写哪些：没 rank 的主题永远排在有 rank 的后面，所以「挪过去的位置」之前出现的没 rank 的主题也得先领一个 rank，
 * 才能保证它们仍然排在被挪的那个前面。从尾巴往前数，连续的「没 rank 且不是被挪的」那一段（它们本来就按字母序排在最后）不用写。
 * 其余只写必要的：已有 rank 且仍严格递增的保持不动；被挪的和前面需要领 rank 的用 rankBetween 在两个邻居之间取值（和任务同一个函数）；
 * 放不下（间隔耗尽 / 并列）就把这一段整体按 RANK_STEP 重新均匀编号（顺序不变）。
 */
export function planThreadMove(ordered: readonly Ranked[], movedId: string, targetId: string, place: 'before' | 'after'): ThreadRankWrite[] | null {
  if (movedId === targetId) return null
  const moved = ordered.find((t) => t.id === movedId)
  const rest = ordered.filter((t) => t.id !== movedId)
  const ti = rest.findIndex((t) => t.id === targetId)
  if (!moved || ti < 0) return null
  const next = [...rest.slice(0, ti + (place === 'after' ? 1 : 0)), moved, ...rest.slice(ti + (place === 'after' ? 1 : 0))]
  if (next.every((t, i) => t.id === ordered[i].id)) return null

  // 尾巴：连续的「没 rank、不是被挪的」——它们仍按字母序排在最后，不用动
  let k = next.length
  while (k > 0 && !hasRank(next[k - 1]) && next[k - 1].id !== movedId) k--
  const prefix = next.slice(0, k)
  const need = (t: Ranked) => t.id === movedId || !hasRank(t)

  const out = new Map<string, number>()
  let i = 0
  let ok = true
  let prev: number | null = null
  while (i < prefix.length && ok) {
    const t = prefix[i]
    if (!need(t)) {
      if (prev !== null && (t as { rank: number }).rank <= prev) ok = false // 已有的 rank 并列 / 乱序：放不下，整段重编号
      prev = (t as { rank: number }).rank
      i++
      continue
    }
    // 一段连续要领 rank 的：夹在 prev 和下一个「已有 rank」的之间，逐个取中点
    let j = i
    while (j < prefix.length && need(prefix[j])) j++
    const upper = j < prefix.length ? (prefix[j] as { rank: number }).rank : null
    for (let n = i; n < j; n++) {
      const v = rankBetween(prev, upper)
      if (v === null) {
        ok = false
        break
      }
      out.set(prefix[n].id, v)
      prev = v
    }
    i = j
  }
  if (!ok) {
    out.clear()
    prefix.forEach((t, n) => out.set(t.id, (n + 1) * RANK_STEP))
  }
  const writes = [...out].map(([id, rank]) => ({ id, rank })).filter((w) => ordered.find((t) => t.id === w.id)?.rank !== w.rank)
  return writes.length ? writes : null
}
