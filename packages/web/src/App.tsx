import { useQuery } from '@tanstack/react-query'
import { useEffect } from 'react'
import { CommitDrawer } from '@/components/CommitDrawer'
import { ConnectionStatus } from '@/components/ConnectionStatus'
import { DensityToggle } from '@/components/DensityToggle'
import { QuickPanel } from '@/components/QuickPanel'
import { UndoButton } from '@/components/UndoButton'
import { ErrorsBadge } from '@/components/ErrorsBadge'
import { ThemeToggle } from '@/components/ThemeToggle'
import { Button } from '@/components/ui/button'
import { fetchSnapshot, SNAPSHOT_KEY, startRealtime } from '@/data/sync'
import { useWorkspaceConfig } from '@/data/hooks'
import { useSync } from '@/data/syncStore'
import { useUi } from '@/data/uiStore'
import { md, wdName } from '@/domain/dates'
import { getToday } from '@/lib/clock'
import { newTaskShortcut } from '@/lib/platform'
import { ViewTabs } from '@/components/ViewTabs'
import { useRoute } from '@/lib/route'
import { CalendarView } from '@/views/CalendarView'
import { PanoramaView } from '@/views/PanoramaView'
import { useUndoHotkey } from '@/workspace/useUndoHotkey'
import { Workbench } from '@/workspace/Workbench'

export default function App() {
  const q = useQuery({ queryKey: SNAPSHOT_KEY, queryFn: fetchSnapshot, staleTime: Infinity, refetchOnWindowFocus: false })
  const workspace = useWorkspaceConfig()
  const loaded = useSync((s) => s.loaded)
  const setNewTask = useUi((s) => s.setNewTaskOpen)
  const route = useRoute()

  useEffect(() => startRealtime(), [])
  useUndoHotkey()

  const today = getToday()
  return (
    <div className="min-h-screen min-w-0">
      {/*
        顶栏分行（断点 900px：一行放下需要约 760–830px，留余量）：
          ≥900：一行，原样（桌面）。
          <900：两行，用 order + 一个整行宽的断行占位把「最常点的」单独放第二行——
            第一行：标题+连接状态 · [今天日期] · 错误徽标 · 撤销 · 深色 · 快捷操作（右对齐）
            第二行：视图标签（占满剩余宽度、触控高度） · 密度三档（右）
          不靠 flex-wrap 自己碰运气：谁在哪一行是写死的，窄到放不下时才会再折，但不会截断、不会互压。
      */}
      <header className="sticky top-0 z-30 flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-0 border-b border-line bg-bg/80 px-page-x py-1.5 backdrop-blur max-[900px]:gap-x-1.5 max-sm:px-2" data-slot="topbar">
        <div className="font-semibold whitespace-nowrap">
          日程工作台
          <ConnectionStatus />
        </div>
        <ViewTabs />
        <div className="min-w-0 flex-1" />
        <span className="text-xs whitespace-nowrap text-dim max-sm:hidden">
          今天 {md(today)} {wdName(today)}
        </span>
        <ErrorsBadge />
        <UndoButton />
        <DensityToggle />
        <ThemeToggle />
        <Button variant="outline" size="xs" className="h-6 gap-1 text-dim max-[900px]:h-8" onClick={() => setNewTask(true)}>
          快捷操作 <kbd className="font-sans text-2xs text-faint max-sm:hidden">{newTaskShortcut()}</kbd>
        </Button>
        {/* 仅 <900：整行宽的零高占位（order 9），夹在第一行（order 0）和第二行（视图标签 order 10、密度 order 11）之间。桌面 JSX 顺序即显示顺序，不变 */}
        <div aria-hidden className="hidden h-0 basis-full max-[900px]:order-9 max-[900px]:block" />
      </header>

      <main className="mx-auto max-w-[1560px] min-w-0 px-page-x pt-page-y pb-24 max-sm:px-2">
        {q.isError && !loaded && <div className="rounded-lg border border-danger/40 p-3 text-sm text-danger">加载失败：{String(q.error)}</div>}
        {!loaded && !q.isError && <div className="p-3 text-sm text-faint">加载中…</div>}
        {loaded && route.view === 'work' && workspace && <Workbench config={workspace} />}
        {loaded && route.view === 'cal' && <CalendarView week={route.week} />}
        {loaded && route.view === 'pano' && <PanoramaView />}
      </main>

      <CommitDrawer />
      <QuickPanel />
    </div>
  )
}
