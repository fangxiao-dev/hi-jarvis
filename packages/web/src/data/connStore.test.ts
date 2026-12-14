/*
 * 连接状态 + 它和 sync.ts 的接线。fake timers；adapter 是 mock（vite.config 的 test.env），subscribe 用 spy 换成可控的。
 */
import type { QueryClient } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DOWN_AFTER_MS, useConn } from './connStore'
import { adapter } from './index'
import { bindQueryClient, fetchSnapshot, startRealtime } from './sync'
import { mockControl } from './mockAdapter'
import type { SubscribeHandlers } from './adapter'

beforeEach(() => {
  mockControl.latency = 0 // mock 的延迟是 setTimeout；fake timers 下会卡住
  vi.useFakeTimers()
  useConn.getState().reset()
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('connStore：phase', () => {
  it('初始 connecting；open → connected', () => {
    expect(useConn.getState().phase).toBe('connecting')
    useConn.getState().setSse('open')
    expect(useConn.getState().phase).toBe('connected')
  })

  it('出错 → reconnecting（不吓人）；超过 DOWN_AFTER_MS 仍没好 → down；好了立刻 connected 并清掉 troubleSince', () => {
    const c = useConn.getState()
    c.setSse('open')
    c.setSse('error')
    expect(useConn.getState().phase).toBe('reconnecting')
    vi.advanceTimersByTime(DOWN_AFTER_MS - 1)
    expect(useConn.getState().phase).toBe('reconnecting')
    vi.advanceTimersByTime(1)
    expect(useConn.getState().phase).toBe('down')
    c.setSse('error') // 重连一次又失败：别回退成 reconnecting，也不重新计时
    expect(useConn.getState().phase).toBe('down')
    c.setSse('open')
    expect(useConn.getState().phase).toBe('connected')
    expect(useConn.getState().troubleSince).toBeNull()
  })

  it('短暂的错误（几秒内恢复）不会走到 down，也不会遗留定时器', () => {
    const c = useConn.getState()
    c.setSse('open')
    c.setSse('error')
    vi.advanceTimersByTime(3000)
    c.setSse('open')
    vi.advanceTimersByTime(60_000)
    expect(useConn.getState().phase).toBe('connected')
  })

  it('放弃重连（gaveUp）→ 立刻 down', () => {
    useConn.getState().setSse('open')
    useConn.getState().setSse('gaveUp')
    expect(useConn.getState().phase).toBe('down')
  })

  it('取数失败也算：SSE 看起来开着（readyState 1，代理留着死连接）但快照拿不到 → 不能显示已连接', () => {
    const c = useConn.getState()
    c.setSse('open')
    c.setFetchOk(false)
    expect(useConn.getState().phase).toBe('reconnecting')
    vi.advanceTimersByTime(DOWN_AFTER_MS)
    expect(useConn.getState().phase).toBe('down')
    c.setFetchOk(true)
    expect(useConn.getState().phase).toBe('connected')
  })
})

describe('sync.ts 接线', () => {
  const capture = () => {
    const subs: SubscribeHandlers[] = []
    const off = vi.fn()
    vi.spyOn(adapter, 'subscribe').mockImplementation((h) => {
      subs.push(h)
      return off
    })
    return { subs, off }
  }

  it('startRealtime 把 onOpen / onError / onGiveUp 都传给了 subscribe（之前 onError 根本没传）', () => {
    const { subs } = capture()
    const resync = vi.fn()
    bindQueryClient({ invalidateQueries: resync } as unknown as QueryClient)
    const stop = startRealtime()
    const h = subs[0]
    expect(h.onError).toBeTypeOf('function')
    expect(h.onGiveUp).toBeTypeOf('function')
    h.onOpen!()
    expect(useConn.getState().phase).toBe('connected')
    expect(resync).toHaveBeenCalledTimes(1) // onOpen → 整体重取
    h.onError!()
    expect(useConn.getState().phase).toBe('reconnecting')
    h.onGiveUp!()
    expect(useConn.getState().phase).toBe('down')
    stop()
  })

  it('取数从失败里恢复 → 重新订阅一条新的 SSE（旧的可能是代理留下的死连接）；一直成功则不重订', async () => {
    const { subs, off } = capture()
    bindQueryClient({ invalidateQueries: vi.fn() } as unknown as QueryClient)
    const stop = startRealtime()
    subs[0].onOpen!()
    vi.useRealTimers() // mock 的 getSnapshot 靠 setTimeout 睡眠：先用真定时器取一份，再切回 fake
    const ok = await adapter.getSnapshot()
    vi.useFakeTimers()
    const get = vi.spyOn(adapter, 'getSnapshot')

    get.mockResolvedValueOnce(ok)
    await fetchSnapshot()
    expect(subs).toHaveLength(1) // 一直成功：不动

    get.mockRejectedValueOnce(new Error('502 Bad Gateway'))
    await expect(fetchSnapshot()).rejects.toThrow('502')
    expect(useConn.getState().fetchOk).toBe(false)
    expect(useConn.getState().phase).toBe('reconnecting') // SSE 仍 open，但状态不再说谎
    expect(subs).toHaveLength(1)

    get.mockResolvedValueOnce(ok)
    await fetchSnapshot()
    expect(useConn.getState().fetchOk).toBe(true)
    expect(subs).toHaveLength(2) // 重订了
    expect(off).toHaveBeenCalledTimes(1) // 旧的被关掉
    stop()
  })

  it('stop：取消订阅并把状态复位', () => {
    const { subs, off } = capture()
    bindQueryClient({ invalidateQueries: vi.fn() } as unknown as QueryClient)
    const stop = startRealtime()
    subs[0].onOpen!()
    stop()
    expect(off).toHaveBeenCalledTimes(1)
    expect(useConn.getState().phase).toBe('connecting')
  })
})
