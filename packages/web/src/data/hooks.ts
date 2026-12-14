import { useMemo } from 'react'
import { useSync, selectView, selectWorkspace } from './syncStore'
import { useUi } from './uiStore'
import { ctxFor, type QueryCtx } from '@/domain/queries'
import type { WidgetConfig, WorkspaceConfig } from '@/domain/types'
import type { View } from '@/domain/view'
import { getToday } from '@/lib/clock'

/** UI 看到的世界：recs ⊕ pending。 */
export function useView(): View {
  const recs = useSync((s) => s.recs)
  const pending = useSync((s) => s.pending)
  return useMemo(() => selectView(recs, pending), [recs, pending])
}

/** 布局的显示态：已确认的 workspace ⊕ 在途的布局编辑（所以改布局是乐观的，失败会回滚）。 */
export function useWorkspaceConfig(): WorkspaceConfig | null {
  const ws = useSync((s) => s.workspace)
  const pending = useSync((s) => s.pending)
  return useMemo(() => selectWorkspace(ws, pending), [ws, pending])
}

export function useQueryCtx(cfg?: WidgetConfig): QueryCtx {
  const showHidden = useUi((s) => s.showHidden)
  const globalThread = useUi((s) => s.globalThread)
  const filterThread = cfg?.filter?.thread
  return useMemo(
    () => ctxFor({ today: getToday(), showHidden, globalThread }, filterThread ? { filter: { thread: filterThread } } : undefined),
    [showHidden, globalThread, filterThread],
  )
}
