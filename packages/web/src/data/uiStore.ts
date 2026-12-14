/* 纯 UI 状态（展开、筛选、开关）。数据真相不在这里。 */
import { create } from 'zustand'

interface UiState {
  showHidden: boolean
  globalThread: string | null
  paletteOpen: boolean
  /** 本周待办里被折叠成一行的「连续空日」：键 = 该段第一天。拖拽悬停 / 点击展开，落下后重新折叠（原型行为）。 */
  openRuns: Record<string, true>
  setShowHidden(v: boolean): void
  setGlobalThread(k: string | null): void
  setPaletteOpen(v: boolean): void
  openRun(key: string): void
  toggleRun(key: string): void
  clearRuns(): void
}
export const useUi = create<UiState>((set) => ({
  showHidden: false,
  globalThread: null,
  paletteOpen: false,
  openRuns: {},
  setShowHidden: (showHidden) => set({ showHidden }),
  setGlobalThread: (globalThread) => set({ globalThread }),
  setPaletteOpen: (paletteOpen) => set({ paletteOpen }),
  openRun: (key) => set((s) => (s.openRuns[key] ? s : { openRuns: { ...s.openRuns, [key]: true } })),
  toggleRun: (key) =>
    set((s) => {
      const { [key]: was, ...rest } = s.openRuns
      return { openRuns: was ? rest : { ...rest, [key]: true } }
    }),
  clearRuns: () => set((s) => (Object.keys(s.openRuns).length ? { openRuns: {} } : s)),
}))
