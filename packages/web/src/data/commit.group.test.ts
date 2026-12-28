/*
 * 整组拖动是一次原子操作：一个 mutationId、一次 adapter.mutate、一条 toast、一次撤销全部回来（不是 N 次、也不是撤销只回一条）。
 * 跑在 mock adapter 上（和 commit.undo.test.ts 同一套）。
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
import { describeGroupMove } from '@/domain/describe'
import { planGroupDrop } from '@/domain/dnd'
import type { Task } from '@/domain/types'
import { setToday } from '@/lib/clock'

const GROUP = ['i01', 'i02', 'i03', 'i04'] // fixtures：收件箱里 4 条未分类
const server = (id: string) => mockControl.peek(id)!.data as Task

beforeEach(async () => {
  setToday('2026-12-14')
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

async function dropGroup() {
  const v = getDisplayedView()
  const plan = planGroupDrop(v, GROUP, { zone: { kind: 'day', doOn: '2026-12-17', scope: 'w', ids: [] }, overId: null, place: 'after' })!
  expect(plan).not.toBeNull()
  return (await commit({ items: plan.items, label: describeGroupMove(v, '未分类', GROUP, plan.items), compact: true }))!
}

describe('整组拖动 = 一次 commit', () => {
  it('4 条只发一次请求（一个 mutationId），记录里 4 项同属这一条记录', async () => {
    const real = adapter.mutate.bind(adapter)
    const calls: { mutationId: string; items: unknown[] }[] = []
    const spy = vi.spyOn(adapter, 'mutate').mockImplementation((req) => {
      calls.push(req as never)
      return real(req)
    })
    const rec = await dropGroup()
    spy.mockRestore()
    expect(calls).toHaveLength(1)
    expect(calls[0].items).toHaveLength(4)
    expect(calls[0].mutationId).toBe(rec.id)
    expect(useFeedback.getState().records).toHaveLength(1)
    expect(useFeedback.getState().records[0].items.map((i) => i.id).sort()).toEqual(GROUP)
    for (const id of GROUP) expect(server(id)).toMatchObject({ do_on: '2026-12-17', status: 'todo' })
  })

  it('只弹一条 toast（label + 撤销），4 条也不开批量抽屉（compact）', async () => {
    const rec = await dropGroup()
    expect(toastMock).toHaveBeenCalledTimes(1)
    const [title, opts] = toastMock.mock.calls[0] as [string, { description?: string; action?: { label: string } }]
    expect(title).toMatch(/^未分类 4 条 · 排期 .+ → 12\/17$/)
    expect(opts.description).toBeUndefined() // 不逐条列出
    expect(opts.action?.label).toBe('撤销')
    expect(useFeedback.getState().drawerId).toBeNull()
    expect(rec.items).toHaveLength(4)
  })

  it('点一次撤销：4 条全部回到原值（do_on 回 null、status 仍是 todo），一次请求，不是 4 次', async () => {
    const rec = await dropGroup()
    const real = adapter.mutate.bind(adapter)
    const calls: { items: unknown[] }[] = []
    const spy = vi.spyOn(adapter, 'mutate').mockImplementation((req) => {
      calls.push(req as never)
      return real(req)
    })
    await undoRecord(rec.id)
    spy.mockRestore()
    expect(calls).toHaveLength(1)
    expect(calls[0].items).toHaveLength(4)
    for (const id of GROUP) expect(server(id)).toMatchObject({ do_on: null, status: 'todo' })
    expect(useFeedback.getState().records.find((r) => r.id === rec.id)!.items.map((i) => i.state)).toEqual(['undone', 'undone', 'undone', 'undone'])
  })

  it('不开 compact 时 4 条会开抽屉——compact 是整组拖动专用的开关，普通批量写入的行为没变', async () => {
    const v = getDisplayedView()
    const plan = planGroupDrop(v, GROUP, { zone: { kind: 'day', doOn: '2026-12-17', scope: 'w', ids: [] }, overId: null, place: 'after' })!
    const rec = (await commit({ items: plan.items }))!
    expect(useFeedback.getState().drawerId).toBe(rec.id)
  })

  it('有一条写失败：不装成功——开抽屉逐项列出（compact 只管成功时的静音）', async () => {
    mockControl.failIds.add('i03')
    const rec = await dropGroup()
    expect(rec.items.map((i) => i.state)).toContain('failed')
    expect(useFeedback.getState().drawerId).toBe(rec.id)
  })
})
