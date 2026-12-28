/*
 * Overdue：逾期（CONTEXT.md「逾期」）。do_on 是过去的日期、且 status 仍是 todo / doing 的任务。
 * 视图 = 查询：数据全部来自 overdueTasks，没有任何「逾期」实体；逾期不改数据，只改它出现在哪（ADR-0003）。
 *
 * 它既是一个独立 widget（workspace 里放在 sticky 的右侧栏），也是 TodayList 在老配置下内联渲染的那一块（OverduePanel，
 * 见 TodayList：老 workspace.json 里没有 Overdue widget 时逾期仍然画在今日待办上方，不会因为拆出来就整块消失）。
 *
 * 钉死的几条：
 *   - 标题行永远说「逾期 N · 最早卡了 M 天」，折叠也在——那份压迫感是故意的，不能因为折叠就一起藏掉。
 *   - 没有「全部放今天」/「全部降精度」：必须逐条认领（ADR-0003）。逾期区只能拖出去，不是落点，区内顺序是 do_on 不是 rank。
 *   - 空了就放一张固定的鼓励图（占位 SVG，不依赖外部素材），不是空白。
 */
import { ChevronDown, ChevronRight } from 'lucide-react'
import { useId } from 'react'
import type { WidgetProps } from './types'
import { DraggableTask } from '@/components/dnd/DropZone'
import { CountPill } from '@/components/chips'
import { GroupHead } from '@/components/GroupHead'
import { useQueryCtx, useView } from '@/data/hooks'
import { useUi } from '@/data/uiStore'
import { ctxDims, groupTasks } from '@/domain/dims'
import { overdueSummary } from '@/domain/doOn'
import { overdueTasks } from '@/domain/queries'
import type { WidgetConfig } from '@/domain/types'
import { getToday } from '@/lib/clock'
import { cn } from '@/lib/utils'
import { WIDGET_HEAD_CLASS, WIDGET_HEAD_PROPS } from './WidgetFrame'

/** 占位的鼓励图搬到 components/EmptyArt.tsx 了（和今日空态那张共用一套画法）。这里留出口，别处的 import 不用改。 */
export { EncouragementArt } from '@/components/EmptyArt'
import { EncouragementArt } from '@/components/EmptyArt'

/**
 * 逾期区本体。cfg 管分组 / 筛选（和别的 widget 一样）；showEmpty = 没有逾期时也占位并显示鼓励图（独立 widget 用；内联时空了就不画）。
 */
export function OverduePanel({ cfg, showEmpty }: { cfg: WidgetConfig; showEmpty?: boolean }) {
  const scope = useId()
  const view = useView()
  const q = useQueryCtx(cfg)
  const hide = ctxDims(cfg)
  const today = getToday()
  const open = useUi((s) => s.overdueOpen)
  const setOpen = useUi((s) => s.setOverdueOpen)

  const overdue = overdueTasks(view, q)
  if (!overdue.length && !showEmpty) return null
  const { count, oldestDays } = overdueSummary(overdue, today)
  const empty = count === 0
  const expanded = empty || open

  const cards = (tasks: typeof overdue) =>
    tasks.map((t) => <DraggableTask key={t.id} task={t} view={view} hide={hide} zone={{ kind: 'overdue', doOn: null, scope }} />)
  const groups = groupTasks(overdue, view, cfg.groupBy)
  const Chevron = expanded ? ChevronDown : ChevronRight

  return (
    <section
      data-widget="Overdue"
      data-section="overdue"
      data-empty={empty ? '' : undefined}
      className={cn(
        'mb-widget min-w-0 rounded-card bg-panel p-card shadow-card',
      )}
    >
      {/* 标题行可长按拖动（和别的卡一样）；内联在今日里时（!showEmpty）它不是一张独立的卡，不挂 */}
      <div {...(showEmpty ? WIDGET_HEAD_PROPS : null)} className={cn('flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5 pb-0.5 text-sm text-warn', showEmpty && WIDGET_HEAD_CLASS)}>
        {empty ? (
          <b className="text-title font-semibold text-fg">逾期</b>
        ) : (
          <button
            type="button"
            aria-expanded={expanded}
            aria-label={expanded ? '折叠逾期' : '展开逾期'}
            title={expanded ? '折叠逾期（标题行的数字不会消失）' : '展开逾期'}
            onClick={() => setOpen(!open)}
            className="-ml-1 inline-flex items-center gap-0.5 rounded-md px-1 text-warn hover:text-fg focus-ring"
          >
            <Chevron className="size-3.5" aria-hidden />
            <b className="text-title font-semibold text-fg">逾期</b>
          </button>
        )}
        <CountPill n={count} tone={empty ? 'default' : 'warn'} />
        {!empty && (
          <b data-slot="overdue-oldest" className="font-semibold">
            · 最早卡了 {oldestDays} 天
          </b>
        )}
        {/* ADR-0003 / 0011 的立场文案：必须一直在。只降音量——弱灰小字、独占一行、没有底色，不和任务抢视觉权重 */}
        {!empty && <p data-slot="overdue-stance" className="m-0 mt-0.5 w-full text-xs font-normal text-stance">不会自动顺延 · 点「放今天」认领</p>}
      </div>

      {empty ? (
        <div data-slot="overdue-empty" className="flex min-w-0 flex-col items-center gap-1 px-head-x pt-2 pb-4 text-center">
          <EncouragementArt />
          <p className="m-0 text-sm font-medium text-fg">没有逾期</p>
        </div>
      ) : (
        expanded && (
          <div className="p-body">
            {groups
              ? groups.map((g) => (
                  <div key={`${g.dim}:${g.key}`}>
                    <GroupHead group={g} view={view} />
                    {cards(g.list)}
                  </div>
                ))
              : cards(overdue)}
          </div>
        )
      )}
    </section>
  )
}

export function Overdue({ cfg }: WidgetProps) {
  return <OverduePanel cfg={cfg} showEmpty />
}
