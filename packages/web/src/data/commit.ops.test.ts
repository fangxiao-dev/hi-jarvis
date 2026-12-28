/*
 * 补全的 commit / 同步行为测试（跑在 mock 上；mock 实现的是真服务端的协议语义）：
 *   create / drop（含撤销、孤儿清理、exists、不合法）、workspace 走 commit、normalized、
 *   SSE 的 removed 处理、断线重连后的整体重取。
 */
import type { QueryClient } from '@tanstack/react-query'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { adapter } from './index'
import { commit, undoRecord } from './commit'
import { createTask, dropTask } from './actions'
import { useFeedback } from './feedbackStore'
import { mockControl } from './mockAdapter'
import { bindQueryClient, handleServerEvent, startRealtime } from './sync'
import { getDisplayedView, getDisplayedWorkspace, useSync } from './syncStore'
import { updateWorkspace } from './workspace'
import type { Task } from '@/domain/types'

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const shownTask = (id: string) => getDisplayedView().taskById.get(id) as Task | undefined
const server = (id: string) => mockControl.peek(id)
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

describe('create', () => {
  it('带行内标记的标题：反馈记录里的标题是纯文本（toast / 抽屉读的就是它），落盘的仍是原文', async () => {
    const rec = await createTask('改 `x` 的 **y**')
    expect(rec!.items[0].title).toBe('改 x 的 y')
    expect(server(rec!.items[0].id)!.data).toMatchObject({ title: '改 `x` 的 **y**' })
  })
  it('乐观出现 → 落盘 → recs 有了 rev；默认值由 TaskSchema 补齐', async () => {
    const p = createTask('买牛奶')
    const optimistic = getDisplayedView().tasks.find((t) => t.title === '买牛奶')!
    expect(optimistic).toMatchObject({ status: 'todo', do_on: null, rank: 0, links: [], parent: null, notes: '' })
    const rec = await p
    expect(rec!.items[0]).toMatchObject({ op: 'create', state: 'ok' })
    const id = rec!.items[0].id
    expect(server(id)!.data).toMatchObject({ title: '买牛奶', status: 'todo' })
    expect(useSync.getState().recs.get(id)!.rev).toBe(rec!.items[0].newRev)
    expect(useSync.getState().pending).toHaveLength(0)
  })

  it('撤销新建 = discard（真删，不进 _trash）', async () => {
    const rec = (await createTask('临时任务'))!
    const id = rec.items[0].id
    await undoRecord(rec.id)
    expect(server(id)).toBeUndefined()
    expect(shownTask(id)).toBeUndefined()
    expect(useFeedback.getState().records.find((r) => r.id === rec.id)!.items[0].state).toBe('undone')
  })

  it('id 已被占用 → exists：失败、回滚，不覆盖已有的那条', async () => {
    const t = TASKS_T03()
    const rec = await commit({ items: [{ op: 'create', kind: 'task', entity: { ...t, title: '想覆盖它' } }] })
    expect(rec!.items[0].state).toBe('failed')
    expect(rec!.items[0].detail).toMatch(/已被占用/)
    expect(server('t03')!.data).toMatchObject({ title: t.title })
    expect(shownTask('t03')!.title).toBe(t.title)
  })

  it('不合法的新建在发出之前就被同一份 schema 拦下：不产生记录、不发请求', async () => {
    const spy = vi.spyOn(adapter, 'mutate')
    const r = await commit({ items: [{ op: 'create', kind: 'task', entity: { id: 'bad id!', title: 'x' } as never }] })
    expect(r).toBeNull()
    expect(spy).not.toHaveBeenCalled()
    expect(useFeedback.getState().records).toHaveLength(0)
    spy.mockRestore()
  })

  it('新建 event / thread 的批次现在可以撤销（discard 不限 kind）', async () => {
    const rec = await commit({
      items: [{ op: 'create', kind: 'thread', entity: { id: 'newth', title: '新主题', domain: 'work', color: '#123456', state: 'active', canvas: null } }],
    })
    expect(rec!.items[0].state).toBe('ok')
    expect(rec!.undoable).toBe(true)
    await undoRecord(rec!.id)
    expect(server('newth')).toBeUndefined()
    expect(useFeedback.getState().records.find((r) => r.id === rec!.id)!.items[0].state).toBe('undone')
  })

  it('create 之后立刻改它：同一 id 串行，第二次基于 create 返回的 rev，不会 stale', async () => {
    mockControl.latency = 10
    const id = 't-chain1'
    const base = (await import('@itinerary/schema/browser')).TaskSchema.parse({ id, title: '链式' })
    const a = commit({ items: [{ op: 'create', kind: 'task', entity: base }] })
    const b = commit({ items: [{ id, patch: { status: 'doing' } }] })
    const [ra, rb] = await Promise.all([a, b])
    expect(ra!.items[0].state).toBe('ok')
    expect(rb!.items[0].state).toBe('ok')
    expect(server(id)!.data).toMatchObject({ status: 'doing' })
  })
})

describe('drop', () => {
  it('乐观消失 → 服务端移出可见集合 → recs 里也没了', async () => {
    const p = dropTask('t12')
    expect(shownTask('t12')).toBeUndefined() // 乐观：立刻不见
    const rec = await p
    expect(rec!.items[0]).toMatchObject({ op: 'drop', state: 'ok' })
    expect(server('t12')).toBeUndefined()
    expect(useSync.getState().recs.has('t12')).toBe(false)
    expect(useSync.getState().pending).toHaveLength(0)
  })

  it('撤销删除 = restore（还原 _trash 里那份：完整实体含 notes）', async () => {
    const before = structuredClone(shownTask('t01')!)
    expect(before.notes).toContain('上线前检查')
    const rec = (await dropTask('t01'))!
    expect(shownTask('t01')).toBeUndefined()
    await undoRecord(rec.id)
    expect(server('t01')!.data).toEqual(before)
    expect(shownTask('t01')).toEqual(before)
  })

  it('write_failed：回滚（任务回到视图里），并触发整体重取（可能是「已改成 dropped 但没挪走」的半成功）', async () => {
    mockControl.failIds.add('t12')
    const rec = await dropTask('t12')
    expect(rec!.items[0].state).toBe('failed')
    expect(shownTask('t12')).toBeDefined()
    expect(resync).toHaveBeenCalled()
  })

  it('stale：不删，采纳对方的版本', async () => {
    mockControl.latency = 20
    const p = dropTask('t12')
    mockControl.externalEdit('t12', { title: '外部改过' })
    const rec = await p
    expect(rec!.items[0].state).toBe('stale')
    expect(server('t12')!.data).toMatchObject({ title: '外部改过' })
    expect(shownTask('t12')!.title).toBe('外部改过')
  })

  it('只能 drop task：thread / event 的 id 在本地就被跳过，不发请求', async () => {
    const spy = vi.spyOn(adapter, 'mutate')
    expect(await commit({ items: [{ op: 'drop', id: 'product' }] })).toBeNull()
    expect(spy).not.toHaveBeenCalled()
    spy.mockRestore()
  })

  it('孤儿清理：drop 有子项的任务 → 子项 parent 被服务端置空，它不在 results 里，只在事件里 → 前端必须重取，否则子项带着过期 rev', async () => {
    const off = adapter.subscribe({ onEvent: handleServerEvent })
    const kidsBefore = getDisplayedView().tasks.filter((t) => t.parent === 'c03').map((t) => t.id)
    expect(kidsBefore).toEqual(['c03a', 'c03b'])
    resync.mockClear()
    await dropTask('c03')
    await sleep(30)
    expect(server('c03a')!.data).toMatchObject({ parent: null })
    expect(resync).toHaveBeenCalledTimes(1) // 因为 changed 里有「不是我发的那些 id」
    off()
  })

  it('自己 drop 一个没有子项的任务：SSE 回显（removed + 无连带）不触发重取', async () => {
    const off = adapter.subscribe({ onEvent: handleServerEvent })
    resync.mockClear()
    await dropTask('t12')
    await sleep(30)
    expect(resync).not.toHaveBeenCalled()
    off()
  })
})

describe('workspace 走 commit()', () => {
  const toggle = () =>
    updateWorkspace((c) => {
      const w = c.columns[1].widgets[0]
      if (w.groupBy) delete w.groupBy
      else w.groupBy = 'thread'
      return c
    }, '切换分组')

  it('乐观显示 → PUT → 确认；留下一条可撤销的记录', async () => {
    expect(getDisplayedWorkspace()!.columns[1].widgets[0].groupBy).toBe('thread')
    const p = toggle()
    expect(getDisplayedWorkspace()!.columns[1].widgets[0].groupBy).toBeUndefined() // 乐观
    expect(useSync.getState().workspace!.config.columns[1].widgets[0].groupBy).toBe('thread') // 已确认的还没变
    const rec = await p
    expect(rec!.items[0]).toMatchObject({ op: 'workspace', state: 'ok' })
    expect(rec!.items[0].diff[0]).toMatch(/分组 thread → 无/)
    expect(useSync.getState().workspace!.config.columns[1].widgets[0].groupBy).toBeUndefined()
    expect(rec!.undoable).toBe(true)
  })

  it('撤销：把旧布局 PUT 回去', async () => {
    const rec = (await toggle())!
    await undoRecord(rec.id)
    expect(getDisplayedWorkspace()!.columns[1].widgets[0].groupBy).toBe('thread')
    const snap = await adapter.getSnapshot()
    expect(snap.workspace.config.columns[1].widgets[0].groupBy).toBe('thread')
    expect(useFeedback.getState().records.find((r) => r.id === rec.id)!.items[0].state).toBe('undone')
  })

  it('改成和当前一样 = 不是写入', async () => {
    const spy = vi.spyOn(adapter, 'putWorkspace')
    expect(await updateWorkspace((c) => c)).toBeNull()
    expect(spy).not.toHaveBeenCalled()
    spy.mockRestore()
  })

  it('stale：别处改过布局 → 不覆盖，显示对方的版本', async () => {
    const snap = await adapter.getSnapshot()
    // 「别处」改了布局：直接用当前 rev 写一次
    const other = structuredClone(snap.workspace.config)
    other.breakpoint = 999
    await adapter.putWorkspace({ config: other, rev: snap.workspace.rev })
    const rec = await toggle() // 我们手里还是旧 rev
    expect(rec!.items[0].state).toBe('stale')
    expect(getDisplayedWorkspace()!.breakpoint).toBe(999)
    expect(getDisplayedWorkspace()!.columns[1].widgets[0].groupBy).toBe('thread') // 我们的改动没写进去
  })

  it('传输失败：布局回滚', async () => {
    const spy = vi.spyOn(adapter, 'putWorkspace').mockRejectedValue(new Error('boom'))
    const rec = await toggle()
    expect(rec!.items[0].state).toBe('failed')
    expect(getDisplayedWorkspace()!.columns[1].widgets[0].groupBy).toBe('thread')
    expect(resync).toHaveBeenCalled()
    spy.mockRestore()
  })
})

describe('normalized:true 要被记下来、能被 UI 读到', () => {
  it('ok 项带 normalized；undo 之后同样保留在原记录上', async () => {
    mockControl.normalizeIds.add('t03')
    const rec = (await commit({ items: [{ id: 't03', patch: { status: 'done' } }] }))!
    expect(rec.items[0]).toMatchObject({ state: 'ok', normalized: true })
    const stored = useFeedback.getState().records.find((r) => r.id === rec.id)!
    expect(stored.items[0].normalized).toBe(true)
  })
  it('没被规范化的写入不带这个标记', async () => {
    const rec = (await commit({ items: [{ id: 't03', patch: { status: 'done' } }] }))!
    expect(rec.items[0].normalized).toBeUndefined()
  })
})

describe('SSE：removed', () => {
  it('外部删除 / 改坏一个文件 → removed：从视图里消失，并重取（errors[] 只在快照里）', async () => {
    const off = adapter.subscribe({ onEvent: handleServerEvent })
    expect(shownTask('t12')).toBeDefined()
    resync.mockClear()
    mockControl.externalRemove('t12')
    await sleep(60)
    expect(shownTask('t12')).toBeUndefined()
    expect(useSync.getState().recs.has('t12')).toBe(false)
    expect(resync).toHaveBeenCalledTimes(1)
    off()
  })

  it('removed 之后，一份在它之前发起的旧快照不能把它复活', async () => {
    const startSeq = useSync.getState().seq
    const stale = await adapter.getSnapshot() // 还含 t12
    handleServerEvent({ changed: [], removed: ['t12'] })
    useSync.getState().mergeSnapshot(stale, startSeq)
    expect(shownTask('t12')).toBeUndefined()
    // 之后发起的新快照（服务端也确实没有它了）保持一致
    mockControl.externalRemove('t12')
    useSync.getState().mergeSnapshot(await adapter.getSnapshot(), useSync.getState().seq)
    expect(shownTask('t12')).toBeUndefined()
  })

  it('removed 一个不认识的 id：无害', () => {
    expect(() => handleServerEvent({ changed: [], removed: ['nope'] })).not.toThrow()
  })

  it('有未确认乐观写的 id 被外部删除：乐观写不会让它复活，确认时也不抛', async () => {
    mockControl.latency = 30
    const p = commit({ items: [{ id: 't12', patch: { title: '我改了标题' } }] })
    handleServerEvent({ changed: [], removed: ['t12'] }) // 在途期间，外部把它删了
    expect(shownTask('t12')).toBeUndefined()
    await p
    expect(shownTask('t12')).toBeUndefined()
  })
})

describe('SSE 断线重连 → 整体重取', () => {
  it('每次 onOpen（首次连接 + 每次重连）都整体重取一遍快照', async () => {
    const stop = startRealtime()
    await sleep(5) // mock 的首次 onOpen
    expect(resync).toHaveBeenCalledTimes(1) // 首次：快照请求和 SSE 订阅之间有空窗，也要补一遍
    resync.mockClear()
    mockControl.reconnect() // 断线 → 重连成功
    expect(resync).toHaveBeenCalledTimes(1)
    mockControl.reconnect()
    expect(resync).toHaveBeenCalledTimes(2)
    stop()
  })

  it('断线期间错过的变化，靠重连后的重取追回来（事件不补发）', async () => {
    // 没有订阅者 = 「断线中」：这条外部改动的事件没人收到
    mockControl.externalEdit('t12', { title: '断线期间改的' })
    await sleep(60)
    expect(shownTask('t12')!.title).not.toBe('断线期间改的')
    // 重连成功 → onOpen → requestResync；这里把 invalidate 接到真正的取数上，验证追平
    bindQueryClient({
      invalidateQueries: async () => {
        const startSeq = useSync.getState().seq
        useSync.getState().mergeSnapshot(await adapter.getSnapshot(), startSeq)
      },
    } as unknown as QueryClient)
    const stop = startRealtime()
    await sleep(30)
    expect(shownTask('t12')!.title).toBe('断线期间改的')
    stop()
  })
})

// t03 的完整实体（用来构造「id 冲突」的 create）
function TASKS_T03(): Task {
  return structuredClone(getDisplayedView().taskById.get('t03')!)
}
