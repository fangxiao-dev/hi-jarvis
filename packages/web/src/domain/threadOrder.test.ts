/* 主题（分组）次序：orderThreads 的排序规则、planThreadMove 要写哪些 rank。纯函数。 */
import { describe, expect, it } from 'vitest'
import { orderThreads, planThreadMove } from './threadOrder'

type T = { id: string; rank?: number | null }
const t = (id: string, rank?: number | null): T => ({ id, ...(rank === undefined ? {} : { rank }) })
const ids = (l: T[]) => l.map((x) => x.id)
/** 把计划应用回去，看最终次序 */
const apply = (l: T[], w: { id: string; rank: number }[] | null) => orderThreads(l.map((x) => ({ ...x, ...(w?.find((y) => y.id === x.id) ? { rank: w.find((y) => y.id === x.id)!.rank } : {}) })))

describe('orderThreads', () => {
  it('旧 vault（一个 rank 都没有）：保持传入顺序（文件名字母序），一个都不动', () => {
    expect(ids(orderThreads([t('chores'), t('kaispan'), t('life')]))).toEqual(['chores', 'kaispan', 'life'])
  })
  it('有 rank 的在前、按 rank 升序；没有的在后、保持传入顺序', () => {
    expect(ids(orderThreads([t('a'), t('b', 2048), t('c'), t('d', 1024)]))).toEqual(['d', 'b', 'a', 'c'])
  })
  it('rank 为 null（撤销留下的）当作没有；并列 rank 保持传入顺序（稳定）', () => {
    expect(ids(orderThreads([t('a', null), t('b', 5), t('c', 5)]))).toEqual(['b', 'c', 'a'])
  })
  it('不改入参数组', () => {
    const l = [t('a'), t('b', 1)]
    orderThreads(l)
    expect(ids(l)).toEqual(['a', 'b'])
  })
})

describe('planThreadMove：全都没 rank（现状）', () => {
  const L = [t('chores'), t('kaispan'), t('life'), t('product')]
  it('kaispan 挪到 chores 前面：只有 kaispan 领一个 rank，别的主题文件一个字节不动', () => {
    const w = planThreadMove(L, 'kaispan', 'chores', 'before')
    expect(w).toEqual([{ id: 'kaispan', rank: 1024 }])
    expect(ids(apply(L, w))).toEqual(['kaispan', 'chores', 'life', 'product'])
  })
  it('life 挪到 chores 前面（跨过 kaispan）：只写 life', () => {
    const w = planThreadMove(L, 'life', 'chores', 'before')
    expect(w?.map((x) => x.id)).toEqual(['life'])
    expect(ids(apply(L, w))).toEqual(['life', 'chores', 'kaispan', 'product'])
  })
  it('chores 挪到 life 后面：chores、kaispan、life 都得领 rank（没 rank 的永远排在有 rank 的后面），product 不写', () => {
    const w = planThreadMove(L, 'chores', 'life', 'after')!
    expect(w.map((x) => x.id).sort()).toEqual(['chores', 'kaispan', 'life'])
    expect(ids(apply(L, w))).toEqual(['kaispan', 'life', 'chores', 'product'])
  })
  it('挪到原来的位置 / 原地 / 挪到自己 = 不写（null）', () => {
    expect(planThreadMove(L, 'kaispan', 'chores', 'after')).toBeNull()
    expect(planThreadMove(L, 'kaispan', 'life', 'before')).toBeNull()
    expect(planThreadMove(L, 'kaispan', 'kaispan', 'before')).toBeNull()
    expect(planThreadMove(L, 'nope', 'chores', 'before')).toBeNull()
  })
})

describe('planThreadMove：已经有 rank', () => {
  const L = orderThreads([t('a', 1024), t('b', 2048), t('c', 3072), t('d')])
  it('挪到两个有 rank 的之间：取中点，只写被挪的那一个（和任务同一个 rankBetween）', () => {
    const w = planThreadMove(L, 'c', 'b', 'before')
    expect(w).toEqual([{ id: 'c', rank: 1536 }])
    expect(ids(apply(L, w))).toEqual(['a', 'c', 'b', 'd'])
  })
  it('挪到最前 / 挪到最后一个有 rank 的后面', () => {
    expect(planThreadMove(L, 'c', 'a', 'before')).toEqual([{ id: 'c', rank: 0 }])
    expect(planThreadMove(L, 'a', 'c', 'after')).toEqual([{ id: 'a', rank: 4096 }])
  })
  it('挪到没 rank 的前面（d 之前）= 挪到有 rank 那一段的最后', () => {
    const w = planThreadMove(L, 'a', 'd', 'before')
    expect(ids(apply(L, w))).toEqual(['b', 'c', 'a', 'd'])
    expect(w).toEqual([{ id: 'a', rank: 4096 }])
  })
  it('中点放不下（间隔耗尽）：整段按 1024 重新均匀编号，次序不变', () => {
    const tight = orderThreads([t('a', 1), t('b', 1 + Number.EPSILON * 2), t('c', 9)])
    const w = planThreadMove(tight, 'c', 'b', 'before')!
    expect(ids(apply(tight, w))).toEqual(['a', 'c', 'b'])
    expect(new Set(w.map((x) => x.rank)).size).toBe(w.length)
  })
  it('任何计划之后，再按 orderThreads 排，次序恰好是预期的（穷举 4 个主题所有 (被挪, 目标, 前/后)）', () => {
    for (const start of [[t('a'), t('b'), t('c'), t('d')], [t('a', 1), t('b'), t('c'), t('d')], [t('a', 5), t('b', 9), t('c'), t('d')]]) {
      const L0 = orderThreads(start)
      for (const m of L0) for (const g of L0) for (const p of ['before', 'after'] as const) {
        if (m.id === g.id) continue
        const rest = L0.filter((x) => x.id !== m.id)
        const at = rest.findIndex((x) => x.id === g.id) + (p === 'after' ? 1 : 0)
        const expected = [...rest.slice(0, at), m, ...rest.slice(at)]
        const w = planThreadMove(L0, m.id, g.id, p)
        expect(ids(apply(L0, w)), `${m.id} ${p} ${g.id}`).toEqual(ids(expected))
      }
    }
  })
})
