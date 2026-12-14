import { describe, expect, it } from 'vitest'
import { parseDoOn } from '../src/index'

describe('parseDoOn：do_on 三种精度唯一入口（ADR-0001）', () => {
  it('日期型', () => {
    expect(parseDoOn('2026-12-16')).toEqual({ kind: 'day', date: '2026-12-16' })
  })

  it('周型', () => {
    expect(parseDoOn('2026-W51')).toEqual({ kind: 'week', week: '2026-W51' })
    expect(parseDoOn('2026-W01')).toEqual({ kind: 'week', week: '2026-W01' })
  })

  it('空 = 还没认', () => {
    for (const v of [null, undefined, '']) expect(parseDoOn(v)).toEqual({ kind: 'none' })
  })

  it('ISO 周数按年份校验：2026 有 53 周，2025 只有 52 周', () => {
    expect(parseDoOn('2026-W53').kind).toBe('week')
    expect(() => parseDoOn('2025-W53')).toThrow(/2025-W53/)
  })

  it.each(['2026-W60', '2026-W54', '2026-W00', '2026-12-32', '2026-02-30', '2026-13-01', '2026-2-3', '2026W51', 'tomorrow', 5])(
    '非法值 %s 被拒绝，错误里带原值',
    (bad) => {
      expect(() => parseDoOn(bad)).toThrow(new RegExp(String(bad).replace(/[-\\^$*+?.()|[\]{}]/g, '\\$&')))
    },
  )
})
