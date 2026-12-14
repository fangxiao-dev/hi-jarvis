import { describe, expect, it } from 'vitest'
import { RANK_STEP, insertRank, planRenumber, rankBetween, rankGapTooSmall } from '../src/index'

describe('rankBetween', () => {
  it('取中点；端点缺省时在外侧', () => {
    expect(rankBetween(1, 3)).toBe(2)
    expect(rankBetween(null, 10)).toBeLessThan(10)
    expect(rankBetween(10, null)).toBeGreaterThan(10)
    expect(Number.isFinite(rankBetween(null, null))).toBe(true)
  })

  it('精度耗尽（中点等于端点）返回 null，由调用方触发重编号', () => {
    // 1 与 1+EPSILON 是相邻的两个 double，中间没有可表示的值
    expect(rankBetween(1, 1 + Number.EPSILON)).toBeNull()
  })
})

describe('insertRank：完整流程（精度将尽时同组重新均匀编号）', () => {
  type Item = { id: string; rank: number }
  const start: Item[] = [
    { id: 'first', rank: 1024 },
    { id: 'last', rank: 2048 },
  ]

  it('在同一位置连插 100 次，顺序不丢', () => {
    let items = start
    let renumbered = 0
    for (let n = 0; n < 100; n++) {
      const r = insertRank(items, 1, `n${n}`)
      if (r.renumbered) renumbered++
      items = r.items
    }
    // 每次都插在 first 之后，所以后插的在前：first, n99, n98, ..., n0, last
    const expected = ['first', ...Array.from({ length: 100 }, (_, k) => `n${99 - k}`), 'last']
    expect(items.map((i) => i.id)).toEqual(expected)
    const ranks = items.map((i) => i.rank)
    expect(ranks.every((x, k) => k === 0 || x > ranks[k - 1])).toBe(true) // 严格递增
    expect(renumbered).toBeGreaterThan(0) // 100 次必然撞过一次精度上限
  })

  it('不需要重编号时只给新项分配 rank，其他项不动', () => {
    const r = insertRank(start, 1, 'mid')
    expect(r.renumbered).toBe(false)
    expect(r.items.map((i) => i.id)).toEqual(['first', 'mid', 'last'])
    expect(r.items[0]).toEqual(start[0])
    expect(r.items[2]).toEqual(start[1])
  })

  it('头尾插入', () => {
    expect(insertRank(start, 0, 'h').items.map((i) => i.id)).toEqual(['h', 'first', 'last'])
    expect(insertRank(start, 2, 't').items.map((i) => i.id)).toEqual(['first', 'last', 't'])
    expect(insertRank([], 0, 'only').items).toHaveLength(1)
  })
})

describe('rankGapTooSmall / planRenumber', () => {
  it('阈值：正常间隔不触发；折半 ~32 次后触发；并列 / 乱序也算', () => {
    expect(rankGapTooSmall(1024, 2048)).toBe(false)
    expect(rankGapTooSmall(1024, 1024 + 1024 * 2 ** -31)).toBe(false)
    expect(rankGapTooSmall(1024, 1024 + 2 ** -23)).toBe(true) // 阈值是 1024 * 2^-32 = 2^-22，比它小
    expect(rankGapTooSmall(5, 5)).toBe(true)
    expect(rankGapTooSmall(6, 5)).toBe(true)
    expect(rankGapTooSmall(1, Number.NaN)).toBe(true)
  })

  /** 模拟用户看到的顺序（rank 升序，并列保持传入顺序）：计划的每个前缀执行完，顺序都必须和重编号前一致。 */
  function checkPlan(items: { id: string; rank: number }[]) {
    const expectOrder = items.map((it, i) => ({ ...it, i })).sort((a, b) => a.rank - b.rank || a.i - b.i).map((x) => x.id)
    const plan = planRenumber(items)
    const cur = new Map(items.map((it, i) => [it.id, { rank: it.rank, i }]))
    const view = () => [...cur].sort(([, a], [, b]) => a.rank - b.rank || a.i - b.i).map(([id]) => id)
    const nonDecreasing = () => {
      const rs = expectOrder.map((id) => cur.get(id)!.rank)
      return rs.every((x, k) => k === 0 || x >= rs[k - 1])
    }
    for (const step of plan) {
      cur.get(step.id)!.rank = step.rank
      expect(view()).toEqual(expectOrder) // 任意前缀都不乱序
      expect(nonDecreasing()).toBe(true)
    }
    // 走完：均匀编号；没有重复写
    expect(expectOrder.map((id) => cur.get(id)!.rank)).toEqual(expectOrder.map((_, k) => (k + 1) * RANK_STEP))
    expect(new Set(plan.map((p) => p.id)).size).toBe(plan.length)
    return plan
  }

  it('随机输入（含并列、全上移、全下移、混合）：任意前缀都不乱序', () => {
    let seed = 12345
    const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32
    for (let round = 0; round < 400; round++) {
      const n = 1 + Math.floor(rnd() * 30)
      const base = [0.5, 1, 1000, 1024, 5e6, 1e-7][round % 6]
      const items = Array.from({ length: n }, (_, k) => ({
        id: `x${k}`,
        rank: rnd() < 0.15 ? 0 : base + (rnd() < 0.3 ? Math.floor(rnd() * 3) : rnd() * 3000 * (round % 3)),
      }))
      checkPlan(items)
    }
  })

  it('已经均匀的组 → 空计划；只有部分项变了 → 只写变了的', () => {
    expect(planRenumber([{ id: 'a', rank: 1024 }, { id: 'b', rank: 2048 }])).toEqual([])
    expect(planRenumber([{ id: 'a', rank: 1024 }, { id: 'b', rank: 1024.0000001 }, { id: 'c', rank: 3072 }])).toEqual([{ id: 'b', rank: 2048 }])
  })

  it('全部上移 / 全部下移时的写入顺序（上移从右往左，下移从左往右）', () => {
    expect(checkPlan([{ id: 'a', rank: 1 }, { id: 'b', rank: 2 }, { id: 'c', rank: 3 }]).map((p) => p.id)).toEqual(['c', 'b', 'a'])
    expect(checkPlan([{ id: 'a', rank: 9000 }, { id: 'b', rank: 9001 }, { id: 'c', rank: 9002 }]).map((p) => p.id)).toEqual(['a', 'b', 'c'])
  })
})
