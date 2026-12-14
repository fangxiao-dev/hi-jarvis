/*
 * workspace 配置的写入。布局和任务一样走 commit()（AGENTS.md 约定 2）：乐观显示、失败回滚、stale 不覆盖、可撤销。
 * 它走的是 PUT /api/workspace（不是 mutate），但那是 commit() 内部的事，调用方不用管。
 * 注意：workspace 没有 SSE 事件；外部改 workspace.json 要靠周期性重取快照才能看到（见 sync.ts）。
 */
import { commit } from './commit'
import { getDisplayedWorkspace } from './syncStore'
import type { WorkspaceConfig } from '@/domain/types'

export function updateWorkspace(mutate: (c: WorkspaceConfig) => WorkspaceConfig, label?: string) {
  const cur = getDisplayedWorkspace()
  if (!cur) return Promise.resolve(null)
  return commit({ label, items: [{ op: 'workspace', config: mutate(structuredClone(cur)) }] })
}
