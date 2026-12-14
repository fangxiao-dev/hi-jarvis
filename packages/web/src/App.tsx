import { useQuery } from '@tanstack/react-query'
import { Command as CommandIcon } from 'lucide-react'
import { useEffect } from 'react'
import { CommandPalette } from '@/components/CommandPalette'
import { CommitDrawer } from '@/components/CommitDrawer'
import { ErrorsBadge } from '@/components/ErrorsBadge'
import { Button } from '@/components/ui/button'
import { adapter } from '@/data'
import { fetchSnapshot, SNAPSHOT_KEY, startRealtime } from '@/data/sync'
import { useWorkspaceConfig } from '@/data/hooks'
import { useSync } from '@/data/syncStore'
import { useUi } from '@/data/uiStore'
import { md, wdName } from '@/domain/dates'
import { getToday } from '@/lib/clock'
import { ViewTabs } from '@/components/ViewTabs'
import { useRoute } from '@/lib/route'
import { CalendarView } from '@/views/CalendarView'
import { PanoramaView } from '@/views/PanoramaView'
import { Workbench } from '@/workspace/Workbench'

export default function App() {
  const q = useQuery({ queryKey: SNAPSHOT_KEY, queryFn: fetchSnapshot, staleTime: Infinity, refetchOnWindowFocus: false })
  const workspace = useWorkspaceConfig()
  const loaded = useSync((s) => s.loaded)
  const setPalette = useUi((s) => s.setPaletteOpen)
  const route = useRoute()

  useEffect(() => startRealtime(), [])

  const today = getToday()
  return (
    <div className="min-h-screen min-w-0">
      <header className="sticky top-0 z-30 flex min-w-0 flex-wrap items-center gap-2.5 border-b border-line bg-panel/95 px-page-x py-1.5 backdrop-blur max-sm:gap-1.5 max-sm:px-2">
        <div className="font-semibold whitespace-nowrap">
          日程工作台
          <small className="ml-1.5 text-xs font-normal text-faint">{adapter.kind === 'mock' ? 'mock 数据' : 'live'}</small>
        </div>
        <ViewTabs />
        <div className="min-w-0 flex-1" />
        <span className="text-xs whitespace-nowrap text-dim max-sm:hidden">
          今天 {md(today)} {wdName(today)}
        </span>
        <ErrorsBadge />
        <Button variant="outline" size="xs" className="h-6 gap-1 text-dim" onClick={() => setPalette(true)}>
          <CommandIcon /> 指令 <kbd className="font-sans text-2xs text-faint">Ctrl K</kbd>
        </Button>
      </header>

      <main className="mx-auto max-w-[1560px] min-w-0 px-page-x pt-page-y pb-24 max-sm:px-2">
        {q.isError && !loaded && <div className="rounded-lg border border-danger/40 p-3 text-sm text-danger">加载失败：{String(q.error)}</div>}
        {!loaded && !q.isError && <div className="p-3 text-sm text-faint">加载中…</div>}
        {loaded && route.view === 'work' && workspace && <Workbench config={workspace} />}
        {loaded && route.view === 'cal' && <CalendarView week={route.week} />}
        {loaded && route.view === 'pano' && <PanoramaView />}
      </main>

      <CommitDrawer />
      <CommandPalette />
    </div>
  )
}
