/*
 * WeekList：本周待办（CONTEXT.md「视图」）。do_on 落在本周的任务——日期型按天分组，周型单独成「本周浮动」区。
 *
 *   - 每一天是一个落点（拖进来 = do_on 改成那天）；「本周浮动」也是（拖进来 = 降精度到周）。
 *   - 周五起「降精度」的目标是下周（weekDemoteTarget）：浮动区折叠成一行「下周浮动」，仍是落点，写的就是 ↓下周 按钮写的那个值。
 *   - 连续的空日折成一行；拖拽悬停会自动展开，点一下也行。
 *   - 今天的、和逾期的任务已经在今日待办里显示了：这里折成「N 项（已在上方）」一行，不重复占地方。完成的折成「已完成 N」。
 *   - 挂历（「打开挂历 ↗」）是下一刀，这里没有入口。
 */
import { ChevronDown, ChevronRight } from 'lucide-react'
import { useDroppable } from '@dnd-kit/core'
import { useId, useState, type ComponentProps, type ReactNode } from 'react'
import { filterLabelOf } from './filterLabel'
import { WidgetFrame } from './WidgetFrame'
import type { WidgetProps } from './types'
import { useDndUi } from '@/components/dnd/context'
import { DraggableTask, DropZone, SortableTask } from '@/components/dnd/DropZone'
import { HiddenHint } from '@/components/HiddenHint'
import { Button } from '@/components/ui/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { weekDemote } from '@/data/actions'
import { useQueryCtx, useView } from '@/data/hooks'
import { useUi } from '@/data/uiStore'
import { ctxDims } from '@/domain/dims'
import { md, weekEnd, weekStart, wdName } from '@/domain/dates'
import { isOverdue } from '@/domain/doOn'
import { hiddenCount, tasksInWeek, tasksOn, weekDates, type QueryCtx } from '@/domain/queries'
import type { Task } from '@/domain/types'
import type { View } from '@/domain/view'
import { getToday, nextWeek, thisWeek } from '@/lib/clock'
import { cn } from '@/lib/utils'

/** 折叠行：整行是一个按钮（窄屏可换行，不竖排、不溢出）。 */
function FoldButton({ open, children, className, ...rest }: { open?: boolean } & Omit<ComponentProps<typeof Button>, 'variant' | 'size'>) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="xs"
      aria-expanded={open}
      {...rest}
      className={cn('h-auto min-h-5 max-w-full justify-start gap-1 px-1.5 py-0.5 text-left text-xs font-normal whitespace-normal text-dim', className)}
    >
      {open === undefined ? null : open ? <ChevronDown className="size-3 shrink-0" /> : <ChevronRight className="size-3 shrink-0" />}
      <span className="min-w-0 break-words">{children}</span>
    </Button>
  )
}

const GroupLabel = ({ tag, children }: { tag: string; children?: ReactNode }) => (
  <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 px-row-x pt-1 text-xs text-dim">
    <b className="font-semibold text-fg">{tag}</b>
    {children && <span className="min-w-0 break-words">{children}</span>}
  </div>
)

interface Ctx {
  scope: string
  view: View
  q: QueryCtx
  hide: ReturnType<typeof ctxDims>
  today: string
}

/** 已经在别的 widget 里完整显示的（今日待办 / 它的逾期区）——这里不再展开重复一遍。 */
const shownAbove = (t: Task, today: string) => t.do_on === today || isOverdue(t, today)

function DayGroup({ d, slim, c, foldOpen, doneOpen, toggleFold, toggleDone }: { d: string; slim?: boolean; c: Ctx; foldOpen: Record<string, boolean>; doneOpen: Record<string, boolean>; toggleFold: (d: string) => void; toggleDone: (d: string) => void }) {
  const { view, q, hide, today, scope } = c
  const list = tasksOn(view, q, d)
  const above = list.filter((t) => shownAbove(t, today))
  const done = list.filter((t) => !shownAbove(t, today) && t.status === 'done')
  const title = d === today ? `今天 ${md(d)} ${wdName(d)}` : `${wdName(d)} ${md(d)}`
  const aOpen = !!foldOpen[d]
  const dOpen = !!doneOpen[d]
  const shown = list.filter((t) => (shownAbove(t, today) ? aOpen : t.status === 'done' ? dOpen : true))
  const zone = { kind: 'day' as const, doOn: d, scope }
  const refLabel = `${above.length} 项（已在上方）`
  return (
    <DropZone zone={zone} ids={shown.map((t) => t.id)} data-date={d} className={cn('py-0.5', slim && 'opacity-80', d === today && 'bg-brand/5')}>
      {!list.length ? (
        <GroupLabel tag={title}>{slim || d === today ? '无安排' : null}</GroupLabel>
      ) : above.length === list.length ? (
        <FoldButton open={aOpen} onClick={() => toggleFold(d)}>
          {title} · {refLabel}
        </FoldButton>
      ) : (
        <>
          <div className="flex min-w-0 flex-wrap items-center gap-x-1 px-row-x pt-1 text-xs text-dim">
            <b className="font-semibold text-fg">{title}</b>
            {done.length > 0 && (
              <FoldButton open={dOpen} onClick={() => toggleDone(d)} className="h-4 min-h-4 px-1">
                已完成 {done.length}
              </FoldButton>
            )}
          </div>
          {above.length > 0 && (
            <FoldButton open={aOpen} onClick={() => toggleFold(d)}>
              {refLabel}
            </FoldButton>
          )}
        </>
      )}
      {shown.map((t) => (
        <SortableTask key={t.id} task={t} view={view} hide={hide} />
      ))}
    </DropZone>
  )
}

/** 一段折成一行的连续空日。它也是落点，但**不替用户猜是哪天**：悬停会展开，来不及展开就放手 = 展开并取消。 */
function EmptyRun({ run, c }: { run: string[]; c: Ctx }) {
  const key = run[0]
  const { setNodeRef } = useDroppable({ id: `${c.scope}|run|${key}`, data: { type: 'run', key } })
  const ui = useDndUi()
  const label = run.length === 1 ? wdName(run[0]) : `${wdName(run[0])}–${wdName(run[run.length - 1])}`
  return (
    <div ref={setNodeRef} data-run={key} className={cn('rounded-md', ui.target?.runKey === key && 'bg-brand/8 outline-1 -outline-offset-1 outline-dashed outline-brand/60')}>
      <FoldButton open={false} onClick={() => useUi.getState().toggleRun(key)}>
        {label} · 无安排 <small className="text-faint">{md(run[0])}–{md(run[run.length - 1])} · 点开或拖到这里展开</small>
      </FoldButton>
    </div>
  )
}

export function WeekList({ cfg }: WidgetProps) {
  const scope = useId()
  const view = useView()
  const q = useQueryCtx(cfg)
  const hide = ctxDims(cfg)
  const today = getToday()
  const tw = thisWeek()
  const nw = nextWeek()
  const openRuns = useUi((s) => s.openRuns)
  const [foldOpen, setFoldOpen] = useState<Record<string, boolean>>({})
  const [doneOpen, setDoneOpen] = useState<Record<string, boolean>>({})
  const [nextOpen, setNextOpen] = useState(false)
  const c: Ctx = { scope, view, q, hide, today }
  const flip = (set: typeof setFoldOpen) => (d: string) => set((s) => ({ ...s, [d]: !s[d] }))
  const day = (d: string, slim?: boolean) => (
    <DayGroup key={d} d={d} slim={slim} c={c} foldOpen={foldOpen} doneOpen={doneOpen} toggleFold={flip(setFoldOpen)} toggleDone={flip(setDoneOpen)} />
  )

  // 「降精度」的目标：周一到周四是本周，周五起是下周（与卡片上「改期 → 降到…」同一个 weekDemote）
  const ft = weekDemote().to
  const floatHere = ft === tw
  const thisFloat = tasksOn(view, q, tw)
  const nextWk = tasksInWeek(view, q, nw)
  const dates = weekDates(tw)
  const count = tasksInWeek(view, q, tw).length + (nextOpen ? nextWk.length : 0)
  const hiddenN = hiddenCount(view, q, 'week', tw)

  const body: ReactNode[] = []
  if (floatHere) {
    const zone = { kind: 'float' as const, doOn: tw, scope }
    body.push(
      <DropZone key="float" zone={zone} ids={thisFloat.map((t) => t.id)} className="py-0.5">
        <GroupLabel tag="本周浮动">{tw} · 认了这周，没定哪天</GroupLabel>
        {thisFloat.length ? thisFloat.map((t) => <SortableTask key={t.id} task={t} view={view} hide={hide} />) : <div className="px-row-x py-1 text-xs text-faint">空 · 拖到这里 = 降精度到 {tw}</div>}
      </DropZone>,
    )
  } else {
    const zone = { kind: 'float' as const, doOn: nw, scope }
    const nwFloat = tasksOn(view, q, nw).length
    body.push(
      <DropZone key="float" zone={zone} ids={[]} className="py-0.5">
        <FoldButton open={nextOpen} onClick={() => setNextOpen((o) => !o)}>
          下周浮动 · {nw} · 拖到这里 = 降精度到 {nw}
          {nwFloat ? ` · 已有 ${nwFloat} 项（见下方「下周」）` : ''}
        </FoldButton>
      </DropZone>,
    )
    if (thisFloat.length) {
      const lz = { kind: 'static' as const, doOn: tw, scope }
      body.push(
        <div key="float-left" className="py-0.5">
          <GroupLabel tag="本周浮动">{tw} · 认了这周，没定哪天</GroupLabel>
          {thisFloat.map((t) => (
            <DraggableTask key={t.id} task={t} view={view} zone={lz} hide={hide} />
          ))}
        </div>,
      )
    }
  }

  for (let i = 0; i < dates.length; ) {
    const d = dates[i]
    if (d === today || tasksOn(view, q, d).length) {
      body.push(day(d))
      i++
      continue
    }
    const run = [d]
    let j = i + 1
    while (j < dates.length && dates[j] !== today && !tasksOn(view, q, dates[j]).length) run.push(dates[j++])
    i = j
    if (run.length === 1) body.push(day(run[0], true))
    else if (openRuns[run[0]]) {
      body.push(
        <div key={`run-${run[0]}`} className="rounded-md border-l-2 border-line-2 pl-1">
          <FoldButton open onClick={() => useUi.getState().toggleRun(run[0])}>
            收起空日 · {wdName(run[0])}–{wdName(run[run.length - 1])}
          </FoldButton>
          {run.map((x) => day(x))}
        </div>,
      )
    } else body.push(<EmptyRun key={`run-${run[0]}`} run={run} c={c} />)
  }

  const sz = { kind: 'static' as const, doOn: null, scope }
  return (
    <WidgetFrame
      cfg={cfg}
      count={count}
      filterLabel={filterLabelOf(view, cfg)}
      sub={
        <>
          {tw} · {md(weekStart(tw))}–{md(weekEnd(tw))}
          <HiddenHint count={hiddenN} />
        </>
      }
    >
      <div className="p-body">
        {body}
        <Collapsible open={nextOpen} onOpenChange={setNextOpen} className="mt-1 border-t border-dashed border-line pt-1">
          <CollapsibleTrigger asChild>
            <FoldButton open={nextOpen}>
              下周 {nw} · 已排 {nextWk.length} 项
            </FoldButton>
          </CollapsibleTrigger>
          <CollapsibleContent>
            {nextWk.length ? (
              nextWk.map((t) => <DraggableTask key={t.id} task={t} view={view} zone={sz} hide={hide} when />)
            ) : (
              <div className="px-row-x py-1 text-xs text-faint">下周还没排任何事</div>
            )}
          </CollapsibleContent>
        </Collapsible>
      </div>
    </WidgetFrame>
  )
}
