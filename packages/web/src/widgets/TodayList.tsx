/*
 * TodayList：今日待办（含逾期区）。视图 = 查询：全部数据来自 tasksOn / overdueTasks / eventsOn。
 * 分组由 cfg.groupBy 决定，卡片上的维度去重由 ctxDims(cfg) 决定（groupBy 和 filter 都算）——这里没有任何 thread 硬编码。
 */
import { MoreHorizontal } from 'lucide-react'
import { Fragment, useId } from 'react'
import { filterLabelOf } from './filterLabel'
import { WidgetFrame } from './WidgetFrame'
import type { WidgetProps } from './types'
import { DraggableTask } from '@/components/dnd/DropZone'
import { TaskZoneList } from '@/components/dnd/TaskZoneList'
import { GroupHead } from '@/components/GroupHead'
import { HiddenHint } from '@/components/HiddenHint'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { batchComplete, batchMove, weekDemote } from '@/data/actions'
import { useQueryCtx, useView } from '@/data/hooks'
import { ctxDims, groupTasks } from '@/domain/dims'
import { md, wdName } from '@/domain/dates'
import { eventsOn, hiddenTodayCount, overdueTasks, tasksOn } from '@/domain/queries'
import { getToday } from '@/lib/clock'

const KIND_LABEL = { deadline: '截止', appointment: '预约', milestone: '里程碑', anniversary: '纪念日' } as const

export function TodayList({ cfg }: WidgetProps) {
  const scope = useId()
  const view = useView()
  const q = useQueryCtx(cfg)
  const hide = ctxDims(cfg)
  const today = getToday()

  const list = tasksOn(view, q, today)
  const overdue = overdueTasks(view, q)
  const open = list.filter((t) => t.status !== 'done')
  const events = eventsOn(view, q, today)
  const hiddenN = hiddenTodayCount(view, q)
  const filterLabel = filterLabelOf(view, cfg)

  // 逾期区：只能拖出去（拖到今天 = 认领，拖到本周的某天 / 浮动 = 重新安排），不是落点——它按 do_on 排，区内顺序不是 rank
  const overdueCards = (tasks: typeof overdue) =>
    tasks.map((t) => <DraggableTask key={t.id} task={t} view={view} hide={hide} zone={{ kind: 'overdue', doOn: null, scope }} />)
  const overdueGroups = groupTasks(overdue, view, cfg.groupBy)

  return (
    <Fragment>
      {overdue.length > 0 && (
        <section data-section="overdue" className="mb-widget min-w-0 rounded-lg border border-warn/30 border-l-[3px] border-l-warn bg-panel">
          <div className="flex min-w-0 flex-wrap items-center gap-x-1.5 px-head-x pt-1.5 pb-0.5 text-xs text-warn">
            <b className="font-semibold">逾期 {overdue.length} 项</b>
            <span className="min-w-0 text-faint">不会自动顺延 · 点「放今天」认领</span>
          </div>
          <div className="p-body">
            {overdueGroups
              ? overdueGroups.map((g) => (
                  <div key={`${g.dim}:${g.key}`}>
                    <GroupHead group={g} view={view} />
                    {overdueCards(g.list)}
                  </div>
                ))
              : overdueCards(overdue)}
          </div>
        </section>
      )}

      <WidgetFrame
        cfg={cfg}
        hero
        count={`${open.length} 项待办`}
        sub={
          <>
            {md(today)} {wdName(today)}
            <HiddenHint count={hiddenN} />
          </>
        }
        filterLabel={filterLabel}
        actions={
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon-xs" aria-label="批量操作" title="批量操作">
                <MoreHorizontal />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-56">
              <DropdownMenuItem
                disabled={!open.length}
                onSelect={() => void batchComplete(open.map((t) => t.id), `今日待办全部完成（${open.length} 项）`)}
              >
                全部完成 <span className="ml-auto text-xs text-faint">{open.length}</span>
              </DropdownMenuItem>
              <DropdownMenuItem
                disabled={!open.length}
                onSelect={() => void batchMove(open.map((t) => t.id), 'tomorrow', `今日未完成的 ${open.length} 项推到明天`)}
              >
                未完成的推到明天 <span className="ml-auto text-xs text-faint">{open.length}</span>
              </DropdownMenuItem>
              <DropdownMenuItem
                disabled={!open.length}
                onSelect={() => void batchMove(open.map((t) => t.id), 'week', `今日未完成的 ${open.length} 项降到${weekDemote().label}`)}
              >
                未完成的降到{weekDemote().label} <span className="ml-auto text-xs text-faint">{open.length}</span>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        }
      >
        {events.map((e) => (
          <div key={e.id} className="flex min-w-0 items-center gap-1.5 border-b border-line px-3 py-1 text-xs text-dim">
            <Badge variant="when">{KIND_LABEL[e.kind]}</Badge>
            <b className="min-w-0 font-medium break-words text-fg">{e.title}</b>
          </div>
        ))}
        <div className="p-body">
          <TaskZoneList scope={scope} kind="today" doOn={today} tasks={list} groupBy={cfg.groupBy} view={view} hide={hide} hero empty="今天还没认领任何事 · 拖到这里 = 认领" />
        </div>
      </WidgetFrame>
    </Fragment>
  )
}
