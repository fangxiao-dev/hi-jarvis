import { describe, expect, it } from 'vitest'
import { formatRoute, parseRoute } from './route'

describe('视图路由（刷新不丢、可直达）', () => {
  it('往返：每个视图 format → parse 得到同一个路由', () => {
    for (const r of [
      { view: 'work', week: null },
      { view: 'cal', week: null },
      { view: 'cal', week: '2026-W51' },
      { view: 'pano', week: null },
    ] as const) expect(parseRoute(formatRoute(r))).toEqual(r)
  })
  it('空 hash / 认不得的 hash → 工作台，不抛错', () => {
    for (const h of ['', '#', '#/', '#/nope', '#/cal/garbage/extra']) expect(parseRoute(h).view).toBe(h.startsWith('#/cal') ? 'cal' : 'work')
  })
  it('非法周（2026-W54、2026-12-16、乱写）一律当「当前周」，不会渲染出一个不存在的周', () => {
    for (const w of ['2026-W54', '2026-12-16', 'W51', 'x']) expect(parseRoute(`#/cal/${w}`)).toEqual({ view: 'cal', week: null })
  })
  it('周只在挂历里有意义', () => {
    expect(parseRoute('#/pano/2026-W51')).toEqual({ view: 'pano', week: null })
  })
})
