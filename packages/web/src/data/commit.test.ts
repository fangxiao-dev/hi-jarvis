/*
 * commit() / 对账的行为测试。跑在 mock adapter 上——mock 实现了 2b/2c 的协议语义（rev、stale、逐项结果、SSE 带 mutationId）。
 * 这些测试固定的是「前端对账不变量」；换真 API 后应原样重跑一遍（mockControl 换成真的故障注入）。
 */
import type { QueryClient } from '@tanstack/react-query'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { adapter } from './index'
import { commit, undoRecord } from './commit'
import { setThread, toggleDone } from './actions'
import { useFeedback } from './feedbackStore'
import { mockControl } from './mockAdapter'
import { bindQueryClient, handleServerEvent } from './sync'
import { getDisplayedView, useSync } from './syncStore'
import { ctxDims } from '@/domain/dims'
import { parseDoOn, WorkspaceConfigSchema } from '@itinerary/schema/browser'
import { isOverdue } from '@/domain/doOn'
import type { Task } from '@/domain/types'

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const shown = (id: string) => getDisplayedView().taskById.get(id) as Task
const confirmed = (id: string) => useSync.getState().recs.get(id)!
const server = (id: string) => mockControl.peek(id)!.data as Task

let resync = vi.fn()

beforeEach(async () => {
  mockControl.latency = 0
  mockControl.eventOrder = 'before'
  mockControl.failTransport = false
  mockControl.reset()
  useSync.setState({ loaded: false, recs: new Map(), pending: [], workspace: null, errors: [], seq: 0, writeSeq: {} })
  useFeedback.setState({ records: [], drawerId: null })
  resync = vi.fn()
  bindQueryClient({ invalidateQueries: resync } as unknown as QueryClient)
  useSync.getState().mergeSnapshot(await adapter.getSnapshot(), 0)
})

describe('commit：乐观 + 确认', () => {
  it('发出去之前就已乐观显示；确认后 rev 更新、pending 清空', async () => {
    const p = toggleDone('t03')
    expect(shown('t03').status).toBe('done') // 乐观
    expect(confirmed('t03').data).toMatchObject({ status: 'todo' }) // 还没确认
    const rec = await p
    expect(rec?.items[0].state).toBe('ok')
    expect(confirmed('t03').data).toMatchObject({ status: 'done' })
    expect(confirmed('t03').rev).toBe(rec!.items[0].newRev)
    expect(useSync.getState().pending).toHaveLength(0)
    expect(server('t03').status).toBe('done')
  })

  it('没有变化 = 不是写入：不产生记录、不发请求', async () => {
    const spy = vi.spyOn(adapter, 'mutate')
    const r = await commit({ items: [{ id: 't03', patch: { status: 'todo' } }] })
    expect(r).toBeNull()
    expect(spy).not.toHaveBeenCalled()
    expect(useFeedback.getState().records).toHaveLength(0)
  })

  it('同一个 id 的连续写入串行发送，第二次不会和第一次 stale', async () => {
    mockControl.latency = 20
    const a = commit({ items: [{ id: 't03', patch: { status: 'doing' } }] })
    const b = commit({ items: [{ id: 't03', patch: { due: '2026-12-30' } }] })
    const [ra, rb] = await Promise.all([a, b])
    expect(ra?.items[0].state).toBe('ok')
    expect(rb?.items[0].state).toBe('ok')
    expect(server('t03')).toMatchObject({ status: 'doing', due: '2026-12-30' })
  })
})

describe('commit：批量部分失败（不许假装整批成功）', () => {
  it('7 成功 1 失败：失败项回滚，成功项落盘，记录里数得出来', async () => {
    mockControl.failIds.add('c03a')
    const rec = await setThread('t01', 'hiring')
    const states = rec!.items.map((i) => i.state)
    expect(states.filter((s) => s === 'ok')).toHaveLength(7)
    expect(states.filter((s) => s === 'failed')).toHaveLength(1)
    expect(rec!.items.find((i) => i.id === 'c03a')?.detail).toMatch(/EBUSY/)
    expect(shown('c03a').thread).toBe('product') // 回滚
    expect(shown('c03b').thread).toBe('hiring') // 成功的保留
    expect(server('c03a').thread).toBe('product')
    expect(server('c03b').thread).toBe('hiring')
    expect(useSync.getState().pending).toHaveLength(0)
    expect(useFeedback.getState().drawerId).toBe(rec!.id) // 抽屉自动打开
  })

  it('撤销只撤成功的那 7 条', async () => {
    mockControl.failIds.add('c03a')
    const rec = await setThread('t01', 'hiring')
    await undoRecord(rec!.id)
    const after = useFeedback.getState().records.find((r) => r.id === rec!.id)!
    expect(after.items.filter((i) => i.state === 'undone')).toHaveLength(7)
    expect(after.items.filter((i) => i.state === 'failed')).toHaveLength(1)
    for (const id of ['t01', 'c01', 'c02', 'c03', 'c03b', 'c04', 'c05']) expect(server(id).thread).toBe('product')
  })

  it('传输失败：整批回滚 + 触发整体重取（不知道服务端写没写）', async () => {
    mockControl.failTransport = true
    const rec = await setThread('t01', 'hiring')
    expect(rec!.items.every((i) => i.state === 'failed')).toBe(true)
    expect(shown('t01').thread).toBe('product')
    expect(useSync.getState().pending).toHaveLength(0)
    expect(resync).toHaveBeenCalled()
  })
})

describe('commit：stale 绝不静默覆盖', () => {
  it('客户端那一版过期 → stale、服务端保持对方的版本、前端采纳对方的版本', async () => {
    mockControl.latency = 20
    const p = commit({ items: [{ id: 't02', patch: { do_on: '2026-12-14' } }] })
    mockControl.externalEdit('t02', { do_on: '2026-12-20', title: '外部改过' }) // 在请求到达服务端之前
    const rec = await p
    expect(rec!.items[0].state).toBe('stale')
    expect(server('t02')).toMatchObject({ do_on: '2026-12-20', title: '外部改过' }) // 没被覆盖
    expect(shown('t02')).toMatchObject({ do_on: '2026-12-20', title: '外部改过' }) // 前端显示对方的
    expect(useSync.getState().pending).toHaveLength(0)
  })

  it('撤销之前别人改过这条 → 撤销报 stale，不会抹掉别人的改动', async () => {
    const rec = await toggleDone('t03')
    mockControl.externalEdit('t03', { title: '外部改标题' }) // 外部在我们写入之后又改了
    await sleep(10)
    await undoRecord(rec!.id)
    const after = useFeedback.getState().records.find((r) => r.id === rec!.id)!
    expect(after.items[0].state).toBe('ok') // 没撤销成功
    expect(after.items[0].undoError).toBeTruthy()
    expect(server('t03')).toMatchObject({ status: 'done', title: '外部改标题' })
  })
})

describe('对账：乐观态 vs 外部事件', () => {
  it('回滚不会覆盖随后到达的外部编辑', async () => {
    mockControl.failIds.add('t05')
    const ext = await adapter.getSnapshot() // 先备好一份「外部改过 t05」的快照
    const t05 = ext.tasks.find((t) => t.id === 't05')!
    mockControl.latency = 20
    const p = commit({ items: [{ id: 't05', patch: { do_on: '2026-12-25' } }] })
    // 在途期间，外部编辑经快照合并进来（rev 变了）
    useSync
      .getState()
      .mergeSnapshot({ ...ext, tasks: ext.tasks.map((t) => (t.id === 't05' ? { ...t05, rev: 'rX', title: '外部改过' } : t)) }, useSync.getState().seq)
    expect(shown('t05')).toMatchObject({ do_on: '2026-12-25', title: '外部改过' }) // 乐观态叠在外部版本之上，没有闪回
    await p // write_failed → 回滚
    expect(shown('t05')).toMatchObject({ do_on: '2026-12-13', title: '外部改过' }) // 回滚了我们的，保留了外部的
  })

  it('晚到的旧快照不能把已确认的本地写回退', async () => {
    const startSeq = useSync.getState().seq
    const stale = await adapter.getSnapshot() // 这份快照是在本地写之前发起的
    const rec = await toggleDone('t03')
    useSync.getState().mergeSnapshot(stale, startSeq)
    expect(confirmed('t03').rev).toBe(rec!.items[0].newRev)
    expect(shown('t03').status).toBe('done')
  })

  it('确认时 recs 里这条已被更新的版本取代 → 不把 rev 往回写', () => {
    const st = useSync.getState()
    const cur = confirmed('t03')
    st.settle('m-x', [
      { item: { op: 'update', id: 't03', patch: { status: 'done' } }, sentRev: 'rOLD', result: { id: 't03', ok: true, newRev: 'rMID' } },
    ])
    expect(confirmed('t03').rev).toBe(cur.rev) // sentRev 对不上 = 有更新的东西先落进来了，保持不动
    expect(confirmed('t03').data).toBe(cur.data)
  })

  it('自己的 SSE 回显（无论先于还是后于 HTTP 响应）不触发重取；外部编辑才触发', async () => {
    const off = adapter.subscribe({ onEvent: handleServerEvent })
    for (const order of ['before', 'after'] as const) {
      mockControl.eventOrder = order
      resync.mockClear()
      await toggleDone('t04')
      await sleep(120)
      expect(resync).not.toHaveBeenCalled()
    }
    mockControl.externalEdit('t12', { title: '外部' })
    await sleep(80)
    expect(resync).toHaveBeenCalledTimes(1)
    off()
  })

  it('已持有该 rev 的事件被忽略', () => {
    handleServerEvent({ changed: [{ id: 't03', rev: confirmed('t03').rev }], removed: [] })
    expect(resync).not.toHaveBeenCalled()
  })
})

describe('维度去重 / do_on 解析', () => {
  it('ctxDims 只认 groupBy 写了什么，不认识具体维度名', () => {
    expect(ctxDims({ groupBy: 'thread' })).toEqual({ thread: true })
    expect(ctxDims({})).toEqual({})
    expect(ctxDims(undefined)).toEqual({})
  })
  it('groupBy 只能是服务端认的值：schema 拒绝 due（否则整份 workspace.json 会回落默认）', () => {
    expect(WorkspaceConfigSchema.safeParse({ breakpoint: 1, spans: {}, columns: [{ span: 'a', widgets: [{ widget: 'X', title: 't', groupBy: 'thread' }] }] }).success).toBe(true)
    expect(WorkspaceConfigSchema.safeParse({ breakpoint: 1, spans: {}, columns: [{ span: 'a', widgets: [{ widget: 'X', title: 't', groupBy: 'due' }] }] }).success).toBe(false)
  })
  it('parseDoOn 是 schema 的那一份：三种精度；非法值抛错；周型在周末前不算逾期', () => {
    expect(() => parseDoOn('2026-W54')).toThrow()
    expect(() => parseDoOn('2026-02-30')).toThrow()
    expect(parseDoOn('2026-12-16')).toEqual({ kind: 'day', date: '2026-12-16' })
    expect(parseDoOn('2026-W51')).toEqual({ kind: 'week', week: '2026-W51' })
    expect(parseDoOn(null)).toEqual({ kind: 'none' })
    expect(isOverdue({ status: 'todo', do_on: '2026-W50' }, '2026-12-13')).toBe(false) // W50 = 12/07–12/13
    expect(isOverdue({ status: 'todo', do_on: '2026-W50' }, '2026-12-14')).toBe(true)
    expect(isOverdue({ status: 'done', do_on: '2026-12-01' }, '2026-12-13')).toBe(false)
  })
})
