import { describe, expect, it } from 'vitest'
import { descendantsOf, wouldCycle } from '../src/index'

// a ← b ← c ，a ← d ，e 独立
const tasks = [
  { id: 'a', parent: null },
  { id: 'b', parent: 'a' },
  { id: 'c', parent: 'b' },
  { id: 'd', parent: 'a' },
  { id: 'e', parent: null },
]

describe('descendantsOf（深度不限，只存 parent）', () => {
  it('返回所有后代，不含自己', () => {
    expect(descendantsOf(tasks, 'a').map((t) => t.id).sort()).toEqual(['b', 'c', 'd'])
    expect(descendantsOf(tasks, 'b').map((t) => t.id)).toEqual(['c'])
  })
  it('叶子和独立项为空', () => {
    expect(descendantsOf(tasks, 'c')).toEqual([])
    expect(descendantsOf(tasks, 'e')).toEqual([])
  })
  it('数据里已有环也不死循环', () => {
    const cyc = [{ id: 'x', parent: 'y' }, { id: 'y', parent: 'x' }]
    expect(descendantsOf(cyc, 'x').map((t) => t.id)).toEqual(['y'])
  })
})

describe('wouldCycle', () => {
  it('挂到自己 / 自己的后代下 = 成环', () => {
    expect(wouldCycle(tasks, 'a', 'a')).toBe(true)
    expect(wouldCycle(tasks, 'a', 'b')).toBe(true)
    expect(wouldCycle(tasks, 'a', 'c')).toBe(true)
  })
  it('合法的挪动不算成环（含清空 parent）', () => {
    expect(wouldCycle(tasks, 'c', 'a')).toBe(false)
    expect(wouldCycle(tasks, 'b', 'e')).toBe(false)
    expect(wouldCycle(tasks, 'a', null)).toBe(false)
  })
})
