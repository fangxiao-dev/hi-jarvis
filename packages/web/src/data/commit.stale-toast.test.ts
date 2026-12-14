/*
 * stale toast：用磁盘上现在的标题（不是发请求时手里的旧标题）、同一条去重、文案说清两个按钮的后果。
 */
import type { QueryClient } from '@tanstack/react-query'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const toastMock = vi.hoisted(() => {
  const fn = Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn(), warning: vi.fn(), dismiss: vi.fn() })
  return fn
})
vi.mock('sonner', () => ({ toast: toastMock }))

import { adapter } from './index'
import { commit } from './commit'
import { useFeedback } from './feedbackStore'
import { mockControl } from './mockAdapter'
import { STALE_KEEP, STALE_OVERWRITE, staleToastCopy, staleToastId } from './staleCopy'
import { bindQueryClient } from './sync'
import { useSync } from './syncStore'

beforeEach(async () => {
  mockControl.latency = 20
  mockControl.reset()
  useSync.setState({ loaded: false, recs: new Map(), pending: [], workspace: null, errors: [], seq: 0, writeSeq: {} })
  useFeedback.setState({ records: [], drawerId: null })
  bindQueryClient({ invalidateQueries: vi.fn() } as unknown as QueryClient)
  useSync.getState().mergeSnapshot(await adapter.getSnapshot(), 0)
  toastMock.mockClear()
  toastMock.error.mockClear()
})

/** 在请求到达服务端之前，文件被外部改了（标题也改了）→ 这次写入必然 stale */
async function conflict(id: string, patch: Record<string, unknown>, external: Record<string, unknown>) {
  const p = commit({ items: [{ id, patch }] })
  mockControl.externalEdit(id, external)
  return p
}

describe('冲突 toast', () => {
  it('标题用磁盘上现在的，不是前端手里的旧标题', async () => {
    const oldTitle = (useSync.getState().recs.get('t02')!.data as { title: string }).title
    const rec = await conflict('t02', { do_on: '2026-12-14' }, { do_on: '2026-12-20', title: '在 Obsidian 里改过的新标题' })
    expect(rec!.items[0].state).toBe('stale')
    expect(toastMock.error).toHaveBeenCalledTimes(1)
    const [title, opts] = toastMock.error.mock.calls[0]
    expect(title).toContain('在 Obsidian 里改过的新标题')
    expect(title).not.toContain(oldTitle)
    expect(opts.description).not.toContain(oldTitle)
  })

  it('文案：点明「页面之外 / Obsidian」、说请再操作一次、两个按钮各自的后果；不再出现「对方」', async () => {
    await conflict('t02', { do_on: '2026-12-14' }, { do_on: '2026-12-20' })
    const [title, opts] = toastMock.error.mock.calls[0]
    const all = `${title}\n${opts.description}`
    expect(all).toMatch(/Obsidian/)
    expect(all).toMatch(/请再操作一次/)
    expect(all).toContain(`${STALE_KEEP}：`)
    expect(all).toContain(`${STALE_OVERWRITE}：`)
    expect(all).toMatch(/替换文件里/)
    expect(all).not.toMatch(/对方/)
    expect(opts.cancel.label).toBe(STALE_KEEP)
    expect(opts.action.label).toBe(STALE_OVERWRITE)
  })

  it('同一条连续冲突：用同一个 toast id（sonner 按 id 替换而不是叠一摞）', async () => {
    await conflict('t02', { do_on: '2026-12-14' }, { do_on: '2026-12-20' })
    await conflict('t02', { do_on: '2026-12-15' }, { do_on: '2026-12-21' })
    await conflict('t02', { do_on: '2026-12-16' }, { do_on: '2026-12-22' })
    expect(toastMock.error).toHaveBeenCalledTimes(3)
    const ids = toastMock.error.mock.calls.map((c) => c[1].id)
    expect(new Set(ids)).toEqual(new Set([staleToastId('t02')]))
  })

  it('不同条目的冲突 id 不同（各自保留）', async () => {
    await conflict('t02', { do_on: '2026-12-14' }, { do_on: '2026-12-20' })
    await conflict('t03', { do_on: '2026-12-14' }, { do_on: '2026-12-20' })
    const ids = toastMock.error.mock.calls.map((c) => c[1].id)
    expect(new Set(ids).size).toBe(2)
  })
})

describe('staleToastCopy', () => {
  it('把用户想做的改动写进「用我的覆盖」的说明里；diff 为空时有兜底', () => {
    expect(staleToastCopy('T', ['改期 → 12/18']).description).toContain('「改期 → 12/18」')
    expect(staleToastCopy('T', []).description).toContain('「你这次的改动」')
  })
})
