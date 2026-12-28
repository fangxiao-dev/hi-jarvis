/*
 * workspace 配置的写入。布局和任务一样走 commit()（AGENTS.md 约定 2）：乐观显示、失败回滚、stale 不覆盖、可撤销。
 * 它走的是 PUT /api/workspace（不是 mutate），但那是 commit() 内部的事，调用方不用管。
 * 注意：workspace 没有 SSE 事件；外部改 workspace.json 要靠周期性重取快照才能看到（见 sync.ts）。
 */
import { commit } from './commit'
import { getDisplayedWorkspace } from './syncStore'
import type { WorkspaceConfig } from '@/domain/types'
import { hasCustomWidths, resetColumnWidths, withColumnWidths } from '@/workspace/layout'

/** 今日待办和逾期现在是不是按主题分组（只有「开 / 关」两态：groupBy 要么是 'thread'，要么没有）。 */
export const isThreadGrouped = (c: WorkspaceConfig | null | undefined): boolean => !!c?.columns.flatMap((col) => col.widgets).find((w) => w.widget === 'TodayList')?.groupBy

/**
 * 切换「今日待办 + 逾期」的按主题分组。逾期原来就是今日待办的一块、跟着它一起分组；现在拆成独立的 Overdue widget，开关要同时管两个，
 * 否则只改了一半。入口：今日卡片 ⋯ 菜单里的勾选项。
 */
export function toggleThreadGrouping() {
  return updateWorkspace((c) => {
    const on = !isThreadGrouped(c)
    for (const col of c.columns)
      for (const w of col.widgets)
        if (w.widget === 'TodayList' || w.widget === 'Overdue') {
          if (on) w.groupBy = 'thread'
          else delete w.groupBy
        }
    return c
  }, '切换今日待办和逾期的分组')
}

export function updateWorkspace(mutate: (c: WorkspaceConfig) => WorkspaceConfig, label?: string, opts?: { silent?: boolean }) {
  const cur = getDisplayedWorkspace()
  if (!cur) return Promise.resolve(null)
  return commit({ label, items: [{ op: 'workspace', config: mutate(structuredClone(cur)) }], ...(opts?.silent ? { silent: true, undoable: false } : null) })
}

/**
 * 把三栏宽度写进 workspace.json（拖分隔条松手 / 键盘调宽）。和别的布局写入一样走 commit()（乐观、失败回滚、stale 不覆盖）；
 * 但不弹 toast、不进撤销栈——它是界面偏好，不是一次「改动」。
 */
export function setColumnWidths(weights: readonly number[]) {
  const cur = getDisplayedWorkspace()
  // 数值没变 = 不是写入。commit 对「没有改动」会弹一条 toast，所以这里先拦
  if (!cur || JSON.stringify(withColumnWidths(cur, weights)) === JSON.stringify(cur)) return Promise.resolve(null)
  return updateWorkspace((c) => withColumnWidths(c, weights), '调整栏宽', { silent: true })
}

/** 双击分隔条：恢复默认比例（删掉所有 width → 回到 spans = 28 / 44 / 28）。本来就是默认就什么都不写（不然会弹「没有改动」）。 */
export function resetColumnWidthsInWorkspace() {
  if (!hasCustomWidths(getDisplayedWorkspace())) return Promise.resolve(null)
  return updateWorkspace(resetColumnWidths, '恢复栏宽', { silent: true })
}
