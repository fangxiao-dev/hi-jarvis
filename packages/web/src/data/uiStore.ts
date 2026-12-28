/* 纯 UI 状态（展开、筛选、开关）。数据真相不在这里。 */
import { create } from 'zustand'

interface UiState {
  showHidden: boolean
  globalThread: string | null
  newTaskOpen: boolean
  /** 本周待办里被折叠成一行的「连续空日」：键 = 该段第一天。拖拽悬停 / 点击展开，落下后重新折叠（原型行为）。 */
  openRuns: Record<string, true>
  /** 逾期栏是否展开。折叠只收起卡片，标题行（逾期 N · 最早卡了 M 天）一直在（ADR-0003）。刷新后恢复展开——不让「折起来」变成永久的视而不见。 */
  overdueOpen: boolean
  /**
   * 专注态（ADR-0011）：只显示今日。**故意不持久化**——不写 localStorage、不写 vault，刷新 / 重开 / 隔天一律回到排期态。
   * 没有这条，专注态就成了把逾期永久藏起来的开关（ADR-0011 的核心闸）。不要给它加 persist 中间件。
   */
  focus: boolean
  setFocus(v: boolean): void
  setShowHidden(v: boolean): void
  setGlobalThread(k: string | null): void
  setNewTaskOpen(v: boolean): void
  setOverdueOpen(v: boolean): void
  openRun(key: string): void
  toggleRun(key: string): void
  clearRuns(): void
}
export const useUi = create<UiState>((set) => ({
  showHidden: false,
  globalThread: null,
  newTaskOpen: false,
  openRuns: {},
  overdueOpen: true,
  focus: false,
  setFocus: (focus) => set({ focus }),
  setShowHidden: (showHidden) => set({ showHidden }),
  setGlobalThread: (globalThread) => set({ globalThread }),
  setNewTaskOpen: (newTaskOpen) => set({ newTaskOpen }),
  setOverdueOpen: (overdueOpen) => set({ overdueOpen }),
  openRun: (key) => set((s) => (s.openRuns[key] ? s : { openRuns: { ...s.openRuns, [key]: true } })),
  toggleRun: (key) =>
    set((s) => {
      const { [key]: was, ...rest } = s.openRuns
      return { openRuns: was ? rest : { ...rest, [key]: true } }
    }),
  clearRuns: () => set((s) => (Object.keys(s.openRuns).length ? { openRuns: {} } : s)),
}))
