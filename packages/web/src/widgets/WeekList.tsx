/*
 * WeekList：本周（CONTEXT.md「视图」）。do_on 落在本周的任务，分两层：
 *
 *   上层 = 本周浮动池（do_on == 本周，「认了这周，没定哪天」）：就是一个任务列表区，也是落点（拖进来 = 放入本周）。空的时候折叠成 0 高度、没有任何文字；
 *          拖动一开始就平滑撑开成一个带虚线框和「放入本周」字样的落点区，放手后收起（见下面 pool 的注释）。
 *   下层 = 未来几天（**明天 → 周日**）：今天和已过去的日子不在这里——
 *          今天的就在正上方的「今日」里（同一条不该在屏幕上出现两次），过去的未完成项在「逾期」里。
 *          有安排的日子单独一行；连续的空日折成一行「周三–周日 · 暂无安排」，悬停 / 点一下展开成一天一行（每行 40px 的落点，拖上去整行亮起虚线框）。
 *   最底部 = 「下周」一个极弱的折叠入口（不属于本周，只是顺手放在这儿）。
 *
 * 拖拽时（任何任务被拖起来）连续的空日自动全部展开：每一天都是一个现成的落点，不用先悬停等它展开、放手后再拖一次。
 *   落点只有用户自己选的那一天——不替用户猜（折叠行本身仍然是「展开并取消」，来不及展开就放手不会写任何东西）。
 * 逾期 → 本周浮动池 / 某一天 / 下周：这三个落点永远都注册（以前「下周」那一行只在周五起才是落点，周一到周四拖上去什么都不会发生）。
 * 右上角计数只数「浮动池 + 明天到周日」（queries.weekAheadTasks）——不含今天、不含已过去的日子。这是视图层的过滤，数据一个字节都没动。
 * 任务卡都是同一个 TaskCard（components/TaskCard），这里不画任何自己的卡。挂历（「打开挂历 ↗」）是下一刀，这里没有入口。
 */
import { ChevronDown, ChevronRight } from 'lucide-react'
import { useDndContext, useDroppable } from '@dnd-kit/core'
import { useEffect, useId, useState, type ComponentProps, type ReactNode } from 'react'
import { filterLabelOf } from './filterLabel'
import { WidgetFrame } from './WidgetFrame'
import type { WidgetProps } from './types'
import { useDndUi } from '@/components/dnd/context'
import { DraggableTask, DropZone, SortableTask } from '@/components/dnd/DropZone'
import { HiddenHint } from '@/components/HiddenHint'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { useQueryCtx, useView } from '@/data/hooks'
import { useUi } from '@/data/uiStore'
import { ctxDims } from '@/domain/dims'
import { md, wdName } from '@/domain/dates'
import { hiddenCount, tasksInWeek, tasksOn, weekAheadTasks, weekDates, type QueryCtx } from '@/domain/queries'
import type { View } from '@/domain/view'
import { getToday, nextWeek, thisWeek } from '@/lib/clock'
import { cn } from '@/lib/utils'

/**
 * 折叠行：整行是一个按钮（窄屏可换行，不竖排、不溢出）。结构性的标题，比空态那种辅助提示（text-xs text-faint）大一档、深一档。
 * 它不是一个「有底色的按钮」：hover / 键盘聚焦只改文字颜色（聚焦再加一道下划线，免得只靠颜色看不出来），**没有背景块、没有描边**。
 */
function FoldButton({ open, children, className, ...rest }: { open?: boolean } & Omit<ComponentProps<'button'>, 'type'>) {
  return (
    <button
      type="button"
      aria-expanded={open}
      {...rest}
      className={cn('inline-flex max-w-full cursor-pointer items-center justify-start gap-1 rounded-xs px-1.5 py-1 text-left text-sm font-medium text-dim outline-none hover:text-fg focus-visible:text-fg focus-visible:underline focus-visible:underline-offset-4', className)}
    >
      {open === undefined ? null : open ? <ChevronDown className="size-3.5 shrink-0" /> : <ChevronRight className="size-3.5 shrink-0" />}
      <span className="min-w-0 break-words">{children}</span>
    </button>
  )
}

/** 一天的名字：浅灰、常规字重——比任务本身轻，这样一整排空日不会比任务更抢眼。 */
/** 空池撑开的过渡时长，要和下面 className 里的 duration-(--duration-reveal)（tokens.css 的 200ms）一致 */
const POOL_REVEAL_MS = 200

const DayName = ({ d }: { d: string }) => (
  <span className="text-sm font-normal text-faint">
    {wdName(d)} <span className="tabular-nums">{md(d)}</span>
  </span>
)

interface Ctx {
  scope: string
  view: View
  q: QueryCtx
  hide: ReturnType<typeof ctxDims>
}

/** 未来的一天。有任务：名字 + 任务卡（完成的折成「已完成 N」）。没任务：一行 40px 高的落点，拖上去整行亮起虚线框（DropZone 的空区高亮）。 */
function DayGroup({ d, c, doneOpen, toggleDone }: { d: string; c: Ctx; doneOpen: Record<string, boolean>; toggleDone: (d: string) => void }) {
  const { view, q, hide, scope } = c
  const list = tasksOn(view, q, d)
  const done = list.filter((t) => t.status === 'done')
  const dOpen = !!doneOpen[d]
  const shown = list.filter((t) => (t.status === 'done' ? dOpen : true))
  const zone = { kind: 'day' as const, doOn: d, scope }
  return (
    <DropZone zone={zone} ids={shown.map((t) => t.id)} data-date={d} className={cn('relative before:pointer-events-none before:absolute before:inset-x-0 before:top-0 before:h-px before:bg-line first:before:hidden', list.length ? 'py-2' : 'flex min-h-10 items-center px-row-x')}>
      {list.length > 0 && (
        <div className="flex min-w-0 items-center gap-x-2 px-row-x pb-1">
          <DayName d={d} />
          {done.length > 0 && (
            <FoldButton open={dOpen} onClick={() => toggleDone(d)} className="py-0 text-xs font-normal">
              已完成 {done.length}
            </FoldButton>
          )}
        </div>
      )}
      {!list.length && <DayName d={d} />}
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
    <div ref={setNodeRef} data-run={key} className={cn('flex min-h-10 items-center rounded-md relative before:pointer-events-none before:absolute before:inset-x-0 before:top-0 before:h-px before:bg-line first:before:hidden', ui.target?.runKey === key && 'bg-brand/8 outline-1 -outline-offset-1 outline-dashed outline-brand/60')}>
      <FoldButton open={false} onClick={() => useUi.getState().toggleRun(key)} title="点开，看每一天">
        {label} · 暂无安排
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
  const dragging = useDndUi().activeTaskId !== null
  const [doneOpen, setDoneOpen] = useState<Record<string, boolean>>({})
  const [nextOpen, setNextOpen] = useState(false)
  const c: Ctx = { scope, view, q, hide }
  const toggleDone = (d: string) => setDoneOpen((s) => ({ ...s, [d]: !s[d] }))

  const thisFloat = tasksOn(view, q, tw)
  const nextWk = tasksInWeek(view, q, nw)
  const count = weekAheadTasks(view, q, tw, today).length
  const hiddenN = hiddenCount(view, q, 'week', tw)
  const ahead = weekDates(tw).filter((d) => d > today)

  // 上层：浮动池
  const floatZone = { kind: 'float' as const, doOn: tw, scope }
  // 空池：平时高度 0（以前白吃一行半）。**拖动一开始**（任何任务被拿起的那一刻，不是悬停时）就平滑撑开成一个 36px 的落点区（虚线框 +「放入本周」）；
  // 放手 / 取消后收起。布局变化只发生在拖动的最开头（200ms 过渡），之后整个拖动过程中不再变。
  // 下面的行被推下去之后落点矩形要跟着更新——DndLayer 的 DndContext 用 MeasuringStrategy.Always（拖动中持续重量），所以不需要手动重量：
  // 第十三轮做过对照实验（去掉手动重量再拖到周四 / 周五 / 周六行），三次都落在指针所在的那一行，没有错行。节点本身（= droppable）折叠时高度 0，所以不会有一个看不见的矩形盖在下面的行上。
  const poolEmpty = thisFloat.length === 0
  // 撑开的 200ms 过渡一结束就让 dnd-kit 重量一遍落点：DndLayer 的周期性重量（frequency）只在指针移动时重新排期，
  // 「按住不动等池子撑开」这种情况要有一个确定的重量时点（下面的行被推下去了，旧矩形就是错的）。
  const { droppableContainers, measureDroppableContainers } = useDndContext()
  useEffect(() => {
    if (!dragging || !poolEmpty) return
    const t = setTimeout(() => measureDroppableContainers(droppableContainers.toArray().map((c) => c.id)), POOL_REVEAL_MS + 60)
    return () => clearTimeout(t)
  }, [dragging, poolEmpty, droppableContainers, measureDroppableContainers])
  const pool = poolEmpty ? (
    <DropZone
      zone={floatZone}
      ids={[]}
      data-pool="empty"
      className={cn(
        'flex items-center justify-center overflow-hidden text-xs text-faint outline-dashed outline-line-2 transition-[height,opacity] duration-(--duration-reveal) ease-soft motion-reduce:transition-none data-[hot]:bg-brand/8 data-[hot]:text-brand data-[hot]:outline-brand/60',
        dragging ? 'h-9 opacity-100' : 'h-0 opacity-0',
      )}
    >
      放入本周
    </DropZone>
  ) : (
    <DropZone zone={floatZone} ids={thisFloat.map((t) => t.id)}>
      {thisFloat.map((t) => <SortableTask key={t.id} task={t} view={view} hide={hide} />)}
    </DropZone>
  )

  // 下层：明天 → 周日。有安排的单独一行；连续的空日折成一行
  const rows: ReactNode[] = []
  for (let i = 0; i < ahead.length; ) {
    const d = ahead[i]
    if (tasksOn(view, q, d).length) {
      rows.push(<DayGroup key={d} d={d} c={c} doneOpen={doneOpen} toggleDone={toggleDone} />)
      i++
      continue
    }
    const run = [d]
    let j = i + 1
    while (j < ahead.length && !tasksOn(view, q, ahead[j]).length) run.push(ahead[j++])
    i = j
    if (run.length === 1) rows.push(<DayGroup key={d} d={d} c={c} doneOpen={doneOpen} toggleDone={toggleDone} />)
    else if (openRuns[run[0]] || dragging) {
      rows.push(
        <div key={`run-${run[0]}`} className="relative before:pointer-events-none before:absolute before:inset-x-0 before:top-0 before:h-px before:bg-line first:before:hidden">
          <FoldButton open onClick={() => useUi.getState().toggleRun(run[0])}>
            收起 · {wdName(run[0])}–{wdName(run[run.length - 1])}
          </FoldButton>
          {run.map((x) => (
            <DayGroup key={x} d={x} c={c} doneOpen={doneOpen} toggleDone={toggleDone} />
          ))}
        </div>,
      )
    } else rows.push(<EmptyRun key={`run-${run[0]}`} run={run} c={c} />)
  }

  const sz = { kind: 'static' as const, doOn: null, scope }
  const nextZone = { kind: 'float' as const, doOn: nw, scope }
  const nextTrigger = (
    <CollapsibleTrigger asChild>
      <FoldButton open={nextOpen}>
        下周 · {nextWk.length ? `${nextWk.length} 项` : '暂无安排'}
        {dragging && <span className="font-normal text-faint"> · 拖到这里，放入下周</span>}
      </FoldButton>
    </CollapsibleTrigger>
  )

  return (
    <WidgetFrame cfg={cfg} count={count} filterLabel={filterLabelOf(view, cfg)} sub={hiddenN > 0 ? <HiddenHint count={hiddenN} /> : undefined}>
      <div className="p-body">
        {pool}
        {rows.length > 0 && <div className={cn(!poolEmpty && 'mt-2')}>{rows}</div>}
        <Collapsible open={nextOpen} onOpenChange={setNextOpen} className="mt-2 border-t border-line pt-1.5">
          <DropZone zone={nextZone} ids={[]}>
            {nextTrigger}
          </DropZone>
          <CollapsibleContent>
            {nextWk.length ? nextWk.map((t) => <DraggableTask key={t.id} task={t} view={view} zone={sz} hide={hide} when />) : <div className="px-row-x py-1 text-xs text-faint">下周还没排任何事</div>}
          </CollapsibleContent>
        </Collapsible>
      </div>
    </WidgetFrame>
  )
}
