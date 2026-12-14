/*
 * 本轮新增：撤销走 restore / discard，重编号对账，SSE 的「自己的 mutationId 不整个忽略」。
 * 跑在 mock 上；mock 实现了真服务端的这几个语义（restore / discard / trashed / renumbered）。
 */
import type { QueryClient } from '@tanstack/react-query'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { adapter } from './index'
import { commit, undoRecord } from './commit'
import { createTask, dropTask } from './actions'
import { useFeedback } from './feedbackStore'
import { mockControl } from './mockAdapter'
import { bindQueryClient, handleServerEvent } from './sync'
import { getDisplayedView, useSync } from './syncStore'
import type { Task } from '@/domain/types'

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const shownTask = (id: string) => getDisplayedView().taskById.get(id) as Task | undefined
const server = (id: string) => mockControl.peek(id)
const recordOf = (id: string) => useFeedback.getState().records.find((r) => r.id === id)!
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

/** 记录 adapter.mutate 实际发出去的请求 */
function spyMutate() {
  const calls: { items: Record<string, unknown>[] }[] = []
  const real = adapter.mutate.bind(adapter)
  const spy = vi.spyOn(adapter, 'mutate').mockImplementation((req) => {
    calls.push(req as never)
    return real(req)
  })
  return { calls, spy }
}

describe('撤销走 restore / discard', () => {
  it('drop 的 trashed 被存进记录；撤销发 {op:restore, rev: drop 的 newRev, trashed 原样}，不是 create', async () => {
    const rec = (await dropTask('t12'))!
    const it = recordOf(rec.id).items[0]
    expect(it.trashed).toMatchObject({ from: expect.stringContaining('tasks/t12'), trash: expect.stringContaining('_trash/t12') })
    expect(it.trashed!.status).toBe('todo')
    const { calls, spy } = spyMutate()
    await undoRecord(rec.id)
    spy.mockRestore()
    expect(calls).toHaveLength(1)
    expect(calls[0].items).toEqual([{ op: 'restore', id: 't12', rev: it.newRev, trashed: it.trashed }])
    expect(server('t12')).toBeDefined()
    expect(shownTask('t12')).toBeDefined()
    expect(useSync.getState().recs.get('t12')!.rev).toBe(server('t12')!.rev)
    expect(recordOf(rec.id).items[0].state).toBe('undone')
  })

  it('撤销 drop 之后能继续写（rev 对得上，不 stale）', async () => {
    const rec = (await dropTask('t12'))!
    await undoRecord(rec.id)
    const next = (await commit({ items: [{ id: 't12', patch: { status: 'done' } }] }))!
    expect(next.items[0].state).toBe('ok')
    expect(server('t12')!.data).toMatchObject({ status: 'done' })
  })

  it('撤销 create 发 {op:discard, rev: create 的 newRev}，不发 drop', async () => {
    const rec = (await createTask('临时'))!
    const id = rec.items[0].id
    const { calls, spy } = spyMutate()
    await undoRecord(rec.id)
    spy.mockRestore()
    expect(calls[0].items).toEqual([{ op: 'discard', id, rev: rec.items[0].newRev }])
    expect(server(id)).toBeUndefined()
    expect(shownTask(id)).toBeUndefined()
  })

  it('discard：create 之后被别人改过 → stale，不删，失败可见', async () => {
    const rec = (await createTask('临时2'))!
    const id = rec.items[0].id
    mockControl.externalEdit(id, { title: '外部改了' })
    await undoRecord(rec.id)
    expect(server(id)).toBeDefined()
    const item = recordOf(rec.id).items[0]
    expect(item.state).toBe('ok') // 没撤销成
    expect(item.undoError).toMatch(/别处被改过/)
  })

  it('没有存到 trashed：撤销 drop 明说做不到，不发请求', async () => {
    const rec = (await dropTask('t12'))!
    useFeedback.getState().patchItem(rec.id, 't12', (i) => ({ ...i, trashed: undefined }))
    const { calls, spy } = spyMutate()
    await undoRecord(rec.id)
    spy.mockRestore()
    expect(calls).toHaveLength(0)
    const item = recordOf(rec.id).items[0]
    expect(item.state).toBe('ok')
    expect(item.undoError).toMatch(/_trash/)
    expect(server('t12')).toBeUndefined()
  })

  it('restore：id 已被占用 → exists，不覆盖，失败可见', async () => {
    const rec = (await dropTask('t12'))!
    const t = { ...structuredClone(recordOf(rec.id).items[0].entity as Task), title: '占位' }
    await commit({ items: [{ op: 'create', kind: 'task', entity: t }] })
    await undoRecord(rec.id)
    expect(server('t12')!.data).toMatchObject({ title: '占位' })
    expect(recordOf(rec.id).items[0].undoError).toBeTruthy()
  })

  it('mock 的 restore 校验 trashed：路径不合格 → 400（和真服务端一致）', async () => {
    const rec = (await dropTask('t12'))!
    const it = recordOf(rec.id).items[0]
    await expect(
      adapter.mutate({ mutationId: 'x', items: [{ op: 'restore', id: 't12', rev: it.newRev!, trashed: { ...it.trashed!, from: '../evil.md' } }] }),
    ).rejects.toMatchObject({ status: 400 })
  })

  it('mock 的 restore：rev 不是 drop 的 newRev → stale；_trash 里没有 → write_failed', async () => {
    const rec = (await dropTask('t12'))!
    const it = recordOf(rec.id).items[0]
    const stale = await adapter.mutate({ mutationId: 'x', items: [{ op: 'restore', id: 't12', rev: 'nope', trashed: it.trashed! }] })
    expect(stale.results[0]).toMatchObject({ ok: false, reason: 'stale', currentRev: it.newRev })
    const gone = await adapter.mutate({ mutationId: 'y', items: [{ op: 'restore', id: 'never', rev: 'r', trashed: it.trashed! }] })
    expect(gone.results[0]).toMatchObject({ ok: false, reason: 'write_failed' })
  })

  it('mock 的 discard：不存在的 id → 404；task 的子项 parent 被置空', async () => {
    await expect(adapter.mutate({ mutationId: 'x', items: [{ op: 'discard', id: 'nope', rev: 'r1' }] })).rejects.toMatchObject({ status: 404 })
    const c03 = server('c03')!
    await adapter.mutate({ mutationId: 'z', items: [{ op: 'discard', id: 'c03', rev: c03.rev }] })
    expect(server('c03')).toBeUndefined()
    expect(server('c03a')!.data).toMatchObject({ parent: null })
  })
})

describe('重编号对账（契约 §3.1）', () => {
  const rankOf = (id: string) => (server(id)!.data as Task).rank
  const ids = ['t01', 't02', 't03', 't04', 't05']

  /** 把 t03 的 rank 挪到紧贴 t02：间隔 1e-11，远小于阈值（≈4.7e-10）→ 该重编号 */
  const squeeze = () => commit({ items: [{ id: 't03', patch: { rank: rankOf('t02') + 1e-11 } }] })

  it('触发后：本地 recs 里每一项的 rev 和 rank 都与服务端一致（含被插入的 t03 自己）', async () => {
    const rec = (await squeeze())!
    expect(rec.items[0].state).toBe('ok')
    for (const id of ids) expect(rankOf(id) % 1024, id).toBe(0) // 确实触发了：整组被均匀编号成 1024 的倍数
    expect(rankOf('t03')).toBeGreaterThan(rankOf('t02')) // 相对顺序没变
    for (const id of ids) {
      const rc = useSync.getState().recs.get(id)!
      expect(rc.rev, id).toBe(server(id)!.rev)
      expect((rc.data as Task).rank, id).toBe(rankOf(id))
    }
    expect(rec.items[0].newRev).toBe(server('t03')!.rev) // 被插入项自己的 newRev 也换成最新的
  })

  it('触发之后紧接着的普通写入不是 stale（别的任务、被插入的那个，都一样）', async () => {
    await squeeze()
    const a = (await commit({ items: [{ id: 't01', patch: { status: 'done' } }] }))!
    const b = (await commit({ items: [{ id: 't03', patch: { status: 'doing' } }] }))!
    expect(a.items[0].state).toBe('ok')
    expect(b.items[0].state).toBe('ok')
    expect(server('t03')!.data).toMatchObject({ status: 'doing' })
  })

  it('对账还在途时发起的、不同 id 的写入，等对账完再取 rev（不会拿旧 rev 撞 stale）', async () => {
    mockControl.latency = 15
    const first = squeeze()
    await sleep(20) // first 的请求在途（响应约 15ms 后到，对账 getSnapshot 再 15ms）
    const second = commit({ items: [{ id: 't04', patch: { status: 'doing' } }] })
    const [, r2] = await Promise.all([first, second])
    expect(r2!.items[0].state).toBe('ok')
  })

  it('撤销一次被后来的重编号换过 rev 的写入：基于最新 rev，不报 stale', async () => {
    const r1 = (await commit({ items: [{ id: 't03', patch: { status: 'doing' } }] }))!
    await squeeze() // t03 的 rev 又被换了一次
    await undoRecord(r1.id)
    expect(server('t03')!.data).toMatchObject({ status: 'todo' })
  })

  it('撤销刚被重编号过的新建：discard 用的是最新 rev', async () => {
    const t = (await import('@itinerary/schema/browser')).TaskSchema.parse({ id: 'n-new', title: '新的', do_on: '2026-12-13', rank: rankOf('t02') + 1e-11, status: 'todo' })
    const rec = (await commit({ items: [{ op: 'create', kind: 'task', entity: t }] }))!
    expect(rec.items[0].state).toBe('ok')
    expect(rankOf('t01')).toBe(1024) // create 也触发了重编号（给了显式的、贴得很近的 rank）
    expect(rec.items[0].newRev).toBe(server('n-new')!.rev)
    await undoRecord(rec.id)
    expect(server('n-new')).toBeUndefined()
  })

  it('noRenumber：只有撤销带、且自成一批；撤销把 rank 原值写回、不再重编号', async () => {
    const sent: { mutationId: string; items: Record<string, unknown>[] }[] = []
    const orig = adapter.mutate.bind(adapter)
    const spy = vi.spyOn(adapter, 'mutate').mockImplementation((req) => {
      sent.push(req as never)
      return orig(req)
    })
    const before = rankOf('t03')
    const rec = (await squeeze())!
    expect(rankOf('t03') % 1024).toBe(0) // 触发了重编号
    await undoRecord(rec.id)
    spy.mockRestore()
    expect(sent).toHaveLength(2)
    expect(sent[0].items.every((i) => !('noRenumber' in i))).toBe(true) // 普通写入绝不带
    expect(sent[1].items.length).toBeGreaterThan(0)
    expect(sent[1].items.every((i) => i.noRenumber === true)).toBe(true) // 撤销整批带，没有混入普通项
    expect(rankOf('t03')).toBe(before) // 原值，没有被再次重编号
  })

  it('没有 renumbered 的普通写入：不重取快照', async () => {
    const spy = vi.spyOn(adapter, 'getSnapshot')
    await commit({ items: [{ id: 't01', patch: { status: 'done' } }] })
    expect(spy).not.toHaveBeenCalled()
    spy.mockRestore()
  })

  it('重取失败：至少换上响应里的新 rev，并交给 Query 重试', async () => {
    const spy = vi.spyOn(adapter, 'getSnapshot').mockRejectedValue(new Error('boom'))
    await squeeze()
    spy.mockRestore()
    expect(resync).toHaveBeenCalled()
    for (const id of ids) expect(useSync.getState().recs.get(id)!.rev, id).toBe(server(id)!.rev)
  })
})

describe('SSE：自己的 mutationId 不整个忽略', () => {
  it('普通写入的回显（全是我发的 id）不触发重取', async () => {
    const off = adapter.subscribe({ onEvent: handleServerEvent })
    resync.mockClear()
    await commit({ items: [{ id: 't01', patch: { status: 'done' } }] })
    await sleep(30)
    expect(resync).not.toHaveBeenCalled()
    off()
  })

  it('事件带我的 mutationId、但里面有我没发过的 id → 重取', async () => {
    const rec = (await commit({ items: [{ id: 't02', patch: { status: 'done' } }] }))!
    resync.mockClear()
    handleServerEvent({ changed: [{ id: 't02', rev: useSync.getState().recs.get('t02')!.rev }, { id: 't05', rev: 'zzz' }], removed: [], mutationId: rec.id })
    expect(resync).toHaveBeenCalledTimes(1)
  })

  it('我的 id、响应已对账完、rev 却和我持有的不同 → 重取；响应还在途 → 不重取', async () => {
    mockControl.latency = 30
    const p = commit({ items: [{ id: 't02', patch: { status: 'done' } }] })
    const mid = recordIdOf(p)
    resync.mockClear()
    handleServerEvent({ changed: [{ id: 't02', rev: 'early' }], removed: [], mutationId: await mid })
    expect(resync).not.toHaveBeenCalled() // 在途：响应会确认它
    const rec = (await p)!
    handleServerEvent({ changed: [{ id: 't02', rev: 'another' }], removed: [], mutationId: rec.id })
    expect(resync).toHaveBeenCalledTimes(1)
  })

  it('撤销 create（discard）的回显：removed 里是我发的 id → 不重取', async () => {
    const off = adapter.subscribe({ onEvent: handleServerEvent })
    const rec = (await createTask('临时3'))!
    await sleep(20)
    resync.mockClear()
    await undoRecord(rec.id)
    await sleep(30)
    expect(resync).not.toHaveBeenCalled()
    off()
  })
})

/** commit 同步登记记录：取最后一条 pending 记录的 id（mutationId） */
async function recordIdOf(_p: Promise<unknown>) {
  const rs = useFeedback.getState().records
  return rs[rs.length - 1].id
}

describe('撤销 drop：被服务端置空 parent 的子项挂回去（契约 §103：restore 不负责）', () => {
  const parentOf = (id: string) => (server(id)!.data as Task).parent

  it('drop 带两个子项的父项 → 撤销：restore 之后跟两条 parent patch，两个子项的 parent 都回来了', async () => {
    expect(parentOf('c03a')).toBe('c03')
    expect(parentOf('c03b')).toBe('c03')
    const rec = (await dropTask('c03'))!
    expect(recordOf(rec.id).items[0].orphans).toEqual([
      { id: 'c03a', parent: 'c03' },
      { id: 'c03b', parent: 'c03' },
    ])
    expect(parentOf('c03a')).toBeNull() // 服务端置空了
    expect(parentOf('c03b')).toBeNull()

    const { calls, spy } = spyMutate()
    await undoRecord(rec.id)
    spy.mockRestore()

    expect(calls).toHaveLength(1) // 一批发完：一个 toast / 一次「全部撤销」
    expect(calls[0].items.map((i) => i.op ?? 'update')).toEqual(['restore', 'update', 'update'])
    expect(calls[0].items.slice(1)).toMatchObject([{ id: 'c03a', patch: { parent: 'c03' } }, { id: 'c03b', patch: { parent: 'c03' } }])
    expect(server('c03')).toBeDefined()
    expect(parentOf('c03a')).toBe('c03')
    expect(parentOf('c03b')).toBe('c03')
    expect(shownTask('c03a')!.parent).toBe('c03')
    expect(recordOf(rec.id).items[0].state).toBe('undone')
    expect(recordOf(rec.id).items[0].undoError).toBeUndefined()
  })

  it('子项在 drop 之后被用户改挂到别的父项：撤销不碰它（只挂回「现在 parent 是空」的）', async () => {
    const rec = (await dropTask('c03'))!
    await adapter.mutate({
      mutationId: 'x',
      items: [{ id: 'c03a', rev: server('c03a')!.rev, patch: { parent: 't01' } }],
    }) // 外部把它挂到 t01 下
    const { calls, spy } = spyMutate()
    await undoRecord(rec.id)
    spy.mockRestore()
    expect(calls[0].items.map((i) => i.id)).toEqual(['c03', 'c03b'])
    expect(parentOf('c03a')).toBe('t01')
    expect(parentOf('c03b')).toBe('c03')
  })

  it('本地 recs 还没追上服务端的孤儿清理（事件的重取还在路上）：撤销前先对账，不会漏挂、也不会 stale', async () => {
    const rec = (await dropTask('c03'))!
    // 本地对子项的认识还停在 drop 之前（parent=c03、旧 rev）
    const stale = useSync.getState().recs.get('c03a')!
    expect((stale.data as Task).parent).toBe('c03')
    await undoRecord(rec.id)
    expect(parentOf('c03a')).toBe('c03')
    expect(recordOf(rec.id).items[0].state).toBe('undone')
  })

  it('没有子项的任务：撤销仍是单独一条 restore（不多发任何东西）', async () => {
    const rec = (await dropTask('t12'))!
    expect(recordOf(rec.id).items[0].orphans).toEqual([])
    const { calls, spy } = spyMutate()
    await undoRecord(rec.id)
    spy.mockRestore()
    expect(calls[0].items.map((i) => i.op)).toEqual(['restore'])
  })
})
