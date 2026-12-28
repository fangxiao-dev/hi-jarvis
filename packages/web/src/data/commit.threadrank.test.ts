/*
 * 整组换分组次序 = 写主题的 rank：一次 commit（一个 mutationId、一次 mutate、一条 toast）、一次撤销全回来；任务一个字不动；
 * 撤销「第一次排序」（rank 原来根本没有）要发 {rank: null}，不是空 patch。跑在 mock adapter 上。
 */
import type { QueryClient } from '@tanstack/react-query'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const toastMock = vi.hoisted(() => Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn(), warning: vi.fn(), dismiss: vi.fn() }))
vi.mock('sonner', () => ({ toast: toastMock }))

import { adapter } from './index'
import { commit, undoRecord } from './commit'
import { useFeedback } from './feedbackStore'
import { mockControl } from './mockAdapter'
import { bindQueryClient } from './sync'
import { getDisplayedView, useSync } from './syncStore'
import { describeGroupReorder } from '@/domain/describe'
import { groupTasks } from '@/domain/dims'
import { planThreadMove } from '@/domain/threadOrder'
import type { Task, Thread } from '@/domain/types'

const server = (id: string) => mockControl.peek(id)!.data as Thread
const taskSnapshot = () => JSON.stringify(['t01', 't02', 't03', 't04', 't05', 't06', 't07', 't08', 't09', 't10', 't11', 't12', 't13', 'i01', 's01'].map((id) => mockControl.peek(id)!.data))
const order = () => getDisplayedView().threads.map((t) => t.id)

beforeEach(async () => {
  mockControl.latency = 0
  mockControl.eventOrder = 'before'
  mockControl.failTransport = false
  mockControl.failIds.clear()
  mockControl.reset()
  useSync.setState({ loaded: false, recs: new Map(), pending: [], workspace: null, errors: [], seq: 0, writeSeq: {} })
  useFeedback.setState({ records: [], drawerId: null })
  bindQueryClient({ invalidateQueries: vi.fn() } as unknown as QueryClient)
  useSync.getState().mergeSnapshot(await adapter.getSnapshot(), 0)
  toastMock.mockClear()
})

async function move(moved: string, target: string, place: 'before' | 'after') {
  const v = getDisplayedView()
  const writes = planThreadMove(v.threads, moved, target, place)!
  expect(writes).not.toBeNull()
  return (await commit({ items: writes.map((w) => ({ id: w.id, patch: { rank: w.rank } })), label: describeGroupReorder(v, moved, target, place), compact: true }))!
}

describe('主题次序 = 数据：换序写主题 rank', () => {
  it('fixtures 里主题都没 rank：次序 = 声明顺序；换序后 groupTasks 的分组先后跟着变', async () => {
    const before = order()
    expect(before.slice(0, 2)).toEqual(['product', 'hiring'])
    await move('hiring', 'product', 'before')
    expect(order().slice(0, 2)).toEqual(['hiring', 'product'])
    const v = getDisplayedView()
    const tasks = v.tasks.filter((t) => ['product', 'hiring'].includes(t.thread ?? ''))
    const keys = groupTasks(tasks as Task[], v, 'thread')!.map((g) => g.key)
    expect(keys.indexOf('hiring')).toBeLessThan(keys.indexOf('product'))
  })

  it('一次 mutate、一个 mutationId、一条 toast（label）、不开抽屉；任务数据一个字不动', async () => {
    const before = taskSnapshot()
    const real = adapter.mutate.bind(adapter)
    const calls: { mutationId: string; items: { id: string; patch: unknown }[] }[] = []
    const spy = vi.spyOn(adapter, 'mutate').mockImplementation((req) => (calls.push(req as never), real(req)))
    const rec = await move('study', 'product', 'before')
    spy.mockRestore()
    expect(calls).toHaveLength(1)
    expect(calls[0].mutationId).toBe(rec.id)
    expect(calls[0].items.every((i) => Object.keys(i.patch as object).join() === 'rank')).toBe(true) // 只有 rank，没有 do_on
    expect(toastMock).toHaveBeenCalledTimes(1)
    expect((toastMock.mock.calls[0] as [string])[0]).toBe('分组顺序 · 学习 移到 产品 前面（所有区里的分组一起变）')
    expect(useFeedback.getState().drawerId).toBeNull()
    expect(taskSnapshot()).toBe(before)
  })

  it('点一次撤销：所有主题回到原样——第一次排序时原来没有的 rank 被删掉（发 null），不是留着 0 或 undefined', async () => {
    const orderBefore = order()
    const rawBefore = Object.fromEntries(getDisplayedView().threads.map((t) => [t.id, JSON.stringify(server(t.id))]))
    const rec = await move('study', 'product', 'before')
    expect(order()).not.toEqual(orderBefore)
    const real = adapter.mutate.bind(adapter)
    const calls: { items: { patch: Record<string, unknown> }[] }[] = []
    const spy = vi.spyOn(adapter, 'mutate').mockImplementation((req) => (calls.push(req as never), real(req)))
    await undoRecord(rec.id)
    spy.mockRestore()
    expect(calls).toHaveLength(1)
    for (const it of calls[0].items) expect(it.patch).toEqual({ rank: null })
    expect(order()).toEqual(orderBefore)
    for (const t of getDisplayedView().threads) expect(server(t.id).rank ?? null, t.id).toBeNull()
    void rawBefore
  })

  it('再换一次：已经有 rank 的主题再挪，撤销回到上一个数字（不是 null）', async () => {
    await move('study', 'product', 'before')
    const r1 = server('study').rank
    expect(typeof r1).toBe('number')
    const rec = await move('hiring', 'study', 'before')
    await undoRecord(rec.id)
    expect(server('study').rank).toBe(r1)
    expect(order()[0]).toBe('study')
  })
})
