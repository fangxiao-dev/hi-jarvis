/*
 * TodayList：今日待办。视图 = 查询：全部数据来自 tasksOn / eventsOn。
 * 逾期区已经是独立的 Overdue widget（右侧常驻栏）；只有 workspace 里没放 Overdue 时（老配置），这里才内联画一份。
 * 分组由 cfg.groupBy 决定，卡片上的维度去重由 ctxDims(cfg) 决定（groupBy 和 filter 都算）——这里没有任何 thread 硬编码。
 */
import { MoreHorizontal } from 'lucide-react'
import { Fragment, useId } from 'react'
import { filterLabelOf } from './filterLabel'
import { OverduePanel } from './Overdue'
import { WidgetFrame } from './WidgetFrame'
import type { WidgetProps } from './types'
import { TaskZoneList } from '@/components/dnd/TaskZoneList'
import { FocusToggle } from '@/components/FocusToggle'
import { HiddenHint } from '@/components/HiddenHint'
import { TodayClaim } from '@/components/TodayClaim'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { batchComplete } from '@/data/actions'
import { useQueryCtx, useView, useWorkspaceConfig } from '@/data/hooks'
import { toggleThreadGrouping } from '@/data/workspace'
import { ctxDims } from '@/domain/dims'
import { eventsOn, hiddenTodayCount, tasksOn } from '@/domain/queries'
import { getToday } from '@/lib/clock'
import { hasWidget } from '@/workspace/layout'

const KIND_LABEL = { deadline: '截止', appointment: '预约', milestone: '里程碑', anniversary: '纪念日' } as const

export function TodayList({ cfg }: WidgetProps) {
  const scope = useId()
  const view = useView()
  const q = useQueryCtx(cfg)
  const hide = ctxDims(cfg)
  const today = getToday()

  const list = tasksOn(view, q, today)
  const open = list.filter((t) => t.status !== 'done')
  const events = eventsOn(view, q, today)
  const hiddenN = hiddenTodayCount(view, q)
  const filterLabel = filterLabelOf(view, cfg)

  const inlineOverdue = !hasWidget(useWorkspaceConfig(), 'Overdue')

  return (
    <Fragment>
      {/* 老配置（workspace 里没有 Overdue widget）：逾期仍画在今日待办上方，不因为拆出 widget 而整块消失。新配置里它是右侧常驻栏。 */}
      {inlineOverdue && <OverduePanel cfg={cfg} />}

      <WidgetFrame
        cfg={cfg}
        hero
        count={open.length}
        // 日期不在这里重复：顶栏右上角已经有「今天 12/15 周二」
        sub={hiddenN > 0 ? <HiddenHint count={hiddenN} /> : undefined}
        filterLabel={filterLabel}
        actions={
          <>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon-xs" aria-label="更多操作" title="更多操作">
                <MoreHorizontal />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-56">
              {/* 分组只有开 / 关两态（groupBy 要么是 'thread' 要么没有），所以是一个勾选项，不配在标题栏占一个常驻标签 */}
              <DropdownMenuCheckboxItem checked={!!cfg.groupBy} onCheckedChange={() => void toggleThreadGrouping()}>
                按主题分组 <span className="ml-auto pl-3 text-xs text-faint">今日和逾期</span>
              </DropdownMenuCheckboxItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                disabled={!open.length}
                onSelect={() => void batchComplete(open.map((t) => t.id), `今日待办全部完成（${open.length} 项）`)}
              >
                全部完成 <span className="ml-auto text-xs text-faint">{open.length}</span>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <FocusToggle />
          </>
        }
      >
        {events.map((e) => (
          <div key={e.id} className="flex min-w-0 items-center gap-1.5 border-b border-line px-3 py-1 text-xs text-dim">
            <Badge variant="when">{KIND_LABEL[e.kind]}</Badge>
            <b className="min-w-0 font-medium break-words text-fg">{e.title}</b>
          </div>
        ))}
        <div className="p-body">
          {/* 空态只说一次：整块认领入口就是空区的内容（拖到它上面 = 认领；有数据时标题栏只留名称 + 计数） */}
          <TaskZoneList scope={scope} kind="today" doOn={today} tasks={list} groupBy={cfg.groupBy} view={view} hide={hide} hero empty={<TodayClaim cfg={cfg} />} />
        </div>
      </WidgetFrame>
    </Fragment>
  )
}
