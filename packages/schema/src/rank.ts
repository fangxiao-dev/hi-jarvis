/** 浮点 rank（ADR-0004）。中点法约 50 次后精度耗尽，耗尽时由 insertRank 同组重新均匀编号。 */
export const RANK_STEP = 1024

/**
 * 取 a、b 之间的值；a/b 缺省表示在外侧。
 * 返回 null = 放不下：结果必须**严格**落在 (a, b) 内——相邻 double、中点舍入回端点、
 * a >= b（顺序已乱/重复 rank）、溢出为 Infinity，全部归为 null，由调用方重编号。
 */
export function rankBetween(a: number | null, b: number | null): number | null {
  if (a === null && b === null) return RANK_STEP
  const r = a === null ? b! - RANK_STEP : b === null ? a + RANK_STEP : a + (b - a) / 2
  const ok = Number.isFinite(r) && (a === null || r > a) && (b === null || r < b)
  return ok ? r : null
}

type Ranked = { id: string; rank: number }

export type InsertRankResult<T extends Ranked> = {
  /** 新顺序（新项在 index 位置）。 */
  items: (T | Ranked)[]
  renumbered: boolean
  /** 需要落盘的 {id, rank}：新项，以及重编号时 rank 变了的其余项。重编号是批量写入，走 commit。 */
  changed: Ranked[]
}

/**
 * 在同组有序列表的 index 位置插入新项 id。
 * 放不下就把整组（含新项）按 RANK_STEP 重新均匀编号；顺序始终不变。
 */
export function insertRank<T extends Ranked>(items: readonly T[], index: number, id: string): InsertRankResult<T> {
  if (!Number.isInteger(index) || index < 0 || index > items.length) throw new RangeError(`insertRank：index ${index} 超出 0..${items.length}`)
  const rank = rankBetween(items[index - 1]?.rank ?? null, items[index]?.rank ?? null)
  if (rank !== null) {
    const next: (T | Ranked)[] = [...items]
    next.splice(index, 0, { id, rank })
    return { items: next, renumbered: false, changed: [{ id, rank }] }
  }
  const order: (T | Ranked)[] = [...items]
  order.splice(index, 0, { id, rank: 0 })
  const renumbered = order.map((it, k) => ({ ...it, rank: (k + 1) * RANK_STEP }))
  const changed = renumbered
    .filter((it, k) => it.id === id || it.rank !== (order[k] as Ranked).rank)
    .map((it) => ({ id: it.id, rank: it.rank }))
  return { items: renumbered, renumbered: true, changed }
}

/**
 * 「快耗尽」阈值：相邻两个 rank 的间隔小于 `max(1, |a|) * 2^-32` 就该重编号。
 * double 有 52 位尾数，所以此刻距离真正放不下（rankBetween → null）还剩约 20 次折半——
 * 提前一截触发，是为了让客户端自己算中点时永远不会撞到 null。
 * 间隔为 0 或负（并列 / 乱序）也算「耗尽」。
 */
export const RANK_MIN_GAP_REL = 2 ** -32
export function rankGapTooSmall(a: number, b: number): boolean {
  return !(b - a >= Math.max(1, Math.abs(a)) * RANK_MIN_GAP_REL)
}

/**
 * 同组重新均匀编号的**写入计划**：返回要改的 {id, rank}，**数组顺序就是必须遵守的写入顺序**。
 *
 * 为什么顺序重要：批量写不是事务，任何一步都可能失败。这个顺序保证——**执行到任意前缀就停，磁盘上全组的相对顺序
 * 与重编号前完全相同**（只是新旧 rank 混着，仍然严格递增）。所以失败时只需「停」，不需要回滚。
 *   - 目标 t_k = (k+1)*RANK_STEP，旧值 r_k，两者都严格递增。
 *   - 上移项（t>r）：只有当它的右邻当前值仍 ≤ 它的目标时才会卡住（右邻是还没动的上移项）→ 从右往左做；
 *   - 下移项（t<r）对称 → 从左往右做。每一轮至少完成一项，所以必然终止。
 * items 必须按「用户看到的顺序」给：按 rank 升序，rank 并列时保持传入顺序（服务端按 path 升序传，和快照一致）。
 */
export function planRenumber(items: readonly Ranked[]): Ranked[] {
  const order = items.map((it, i) => ({ ...it, i })).sort((x, y) => x.rank - y.rank || x.i - y.i)
  const n = order.length
  const cur = order.map((o) => o.rank)
  const target = order.map((_, k) => (k + 1) * RANK_STEP)
  const done = order.map((_, k) => cur[k] === target[k])
  const plan: Ranked[] = []
  const move = (k: number) => {
    cur[k] = target[k]
    done[k] = true
    plan.push({ id: order[k].id, rank: target[k] })
  }
  const fits = (k: number) => (k === 0 || cur[k - 1] < target[k]) && (k === n - 1 || target[k] < cur[k + 1])
  let left = done.filter((d) => !d).length
  while (left > 0) {
    const before = left
    for (let k = n - 1; k >= 0; k--) if (!done[k] && target[k] > cur[k] && fits(k)) (move(k), left--)
    for (let k = 0; k < n; k++) if (!done[k] && target[k] < cur[k] && fits(k)) (move(k), left--)
    if (left === before) throw new Error('planRenumber：没有可安全执行的下一步（不应发生）')
  }
  return plan
}
