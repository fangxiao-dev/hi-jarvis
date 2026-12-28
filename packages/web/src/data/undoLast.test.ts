/* 全局撤销（Ctrl+Z / 顶栏「撤销」）背后的逻辑：最近一条可撤的记录；连按一步步退；撤销记录本身不算；没有时不接管。跑在 mock adapter 上。 */
import type { QueryClient } from '@tanstack/react-query'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const toastMock = vi.hoisted(() => Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn(), warning: vi.fn(), dismiss: vi.fn() }))
vi.mock('sonner', () => ({ toast: toastMock }))

import { adapter } from './index'
import { commit } from './commit'
import { useFeedback } from './feedbackStore'
import { mockControl } from './mockAdapter'
import { bindQueryClient } from './sync'
import { useSync } from './syncStore'
import { lastUndoable, undoLast } from './undoLast'
import type { Task } from '@/domain/types'

const server = (id: string) => mockControl.peek(id)!.data as Task
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

beforeEach(async () => {
  mockControl.latency = 0
  mockControl.reset()
  useSync.setState({ loaded: false, recs: new Map(), pending: [], workspace: null, errors: [], seq: 0, writeSeq: {} })
  useFeedback.setState({ records: [], drawerId: null })
  bindQueryClient({ invalidateQueries: vi.fn() } as unknown as QueryClient)
  useSync.getState().mergeSnapshot(await adapter.getSnapshot(), 0)
  toastMock.mockClear()
})

describe('undoLast', () => {
  it('没做过任何改动：没有可撤的记录；undoLast 返回 false 并说一句，不写任何东西', () => {
    expect(lastUndoable(useFeedback.getState().records)).toBeUndefined()
    expect(undoLast()).toBe(false)
    expect(toastMock).toHaveBeenCalledWith('没有可撤销的改动')
  })

  it('做了一次改动：undoLast 把它撤回去；撤销产生的记录本身不是「可撤销的」，所以不会来回撤', async () => {
    const before = server('t01').title
    await commit({ items: [{ id: 't01', patch: { title: '改了' } }] })
    expect(server('t01').title).toBe('改了')
    expect(lastUndoable(useFeedback.getState().records)).toBeDefined()
    expect(undoLast()).toBe(true)
    await sleep(20)
    expect(server('t01').title).toBe(before)
    expect(lastUndoable(useFeedback.getState().records)).toBeUndefined() // 撤销记录 undoable=false、被撤的记录已全是 undone
    expect(undoLast()).toBe(false)
  })

  it('连按 = 一步步往回退：两次改动，先撤后一次，再撤前一次', async () => {
    const t1 = server('t01').title
    await commit({ items: [{ id: 't01', patch: { title: 'A' } }] })
    await commit({ items: [{ id: 't01', patch: { title: 'B' } }] })
    undoLast()
    await sleep(20)
    expect(server('t01').title).toBe('A')
    undoLast()
    await sleep(20)
    expect(server('t01').title).toBe(t1)
  })

  it('一次动作动了很多条（整组拖动 / 批量）也是一次撤销', async () => {
    const orig = ['t01', 't02', 't03'].map((id) => server(id).do_on)
    await commit({ items: ['t01', 't02', 't03'].map((id) => ({ id, patch: { do_on: '2026-12-30' } })), compact: true })
    undoLast()
    await sleep(30)
    expect(['t01', 't02', 't03'].map((id) => server(id).do_on)).toEqual(orig)
  })
})
