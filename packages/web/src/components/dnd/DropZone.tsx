/*
 * 一个「区」= 一个落点（droppable）+ 一组可排序的卡（SortableContext）。
 * 区本身不知道「放进来意味着什么」——那是 domain/dnd.ts 的事；它只登记自己是谁（ZoneSpec）、里面现在有哪些卡。
 */
import { useDraggable, useDroppable } from '@dnd-kit/core'
import { SortableContext, useSortable } from '@dnd-kit/sortable'
import { createContext, useContext, type ReactNode } from 'react'
import { useDndUi, type ItemData, type ZoneData } from './context'
import { TaskCard, type CardDnd } from '@/components/TaskCard'
import type { HideDims } from '@/domain/dims'
import { zoneId, type ZoneSpec } from '@/domain/dnd'
import type { Task } from '@/domain/types'
import type { View } from '@/domain/view'
import { cn } from '@/lib/utils'

const noReflow = () => null // 卡片不让位（见 DndLayer 的说明）：落点用插入线表示

const ZoneCtx = createContext<ZoneSpec | null>(null)

export const itemId = (zone: ZoneSpec, taskId: string) => `${zoneId(zone)}/${taskId}`

export function DropZone({
  zone,
  ids,
  wrapper,
  className,
  children,
  spring = true,
  ...rest
}: {
  zone: ZoneSpec
  ids: string[]
  /** 指针在区里某张卡上时，区只留一层很淡的底（落点由插入线表达）；挂历 / 全景的自绘卡不用，关掉 */
  spring?: boolean
  /** 外层容器：卡片在嵌套的分组区里（groupBy）。它只接住「落在组与组之间的缝里」的放手，自己不是空区。 */
  wrapper?: boolean
  className?: string
  children: ReactNode
} & Record<`data-${string}`, string | undefined>) {
  const id = zoneId(zone)
  const spec: ZoneSpec = { ...zone, ids } // 落点语义要看「屏幕上相邻的两张」，所以把当前显示的顺序带进去
  const data: ZoneData = { type: 'zone', zone: spec, empty: !wrapper && ids.length === 0 }
  const { setNodeRef } = useDroppable({ id, data })
  const ui = useDndUi()
  const hot = ui.target?.zoneId === id
  const rejected = hot ? ui.target?.rejected : null
  const t = ui.target
  const at = spring && hot && !rejected && t?.itemId ? ids.findIndex((x) => itemId(zone, x) === t.itemId) : -1
  const groupPlace = hot ? (ui.target?.groupPlace ?? null) : null
  const groupAxis = ui.target?.groupAxis ?? 'y' // 整组拖到这一组上（换分组次序）：插入线画在这一组的前 / 后，不画底色和虚线框
  const onItem = at >= 0 // 指针在区里某张卡上：落点由那条插入线表达，区只留一层很淡的底
  return (
    <SortableContext items={ids.map((t) => itemId(zone, t))} strategy={noReflow}>
      <div
        ref={setNodeRef}
        data-dropzone={zone.kind}
        data-hot={hot && !rejected ? '' : undefined}
        data-rejected={rejected ? '' : undefined}
        className={cn(
          'rounded-md outline-1 -outline-offset-1 outline-transparent transition-[background-color,outline-color]',
          // 指针在某张卡上（非空区）只留一层很淡的底，落点由插入线表达；空区没有卡，仍用虚线框
          hot && !rejected && !groupPlace && (onItem ? 'bg-brand/5' : 'bg-brand/8 outline-dashed outline-brand/60'),
          groupPlace && 'relative',
          rejected && 'relative bg-danger/10 outline-dashed outline-danger/70',
          className,
        )}
        {...rest}
      >
        <ZoneCtx.Provider value={spec}>
          {children}
        </ZoneCtx.Provider>
        {groupPlace && (
          <span
            aria-hidden
            data-slot="drop-indicator"
            data-group-indicator={groupPlace}
            data-axis={groupAxis}
            className={cn(
              'pointer-events-none absolute z-10 rounded-pill bg-brand',
              // 工作台的分组头换序：线贴着这一组的上 / 下沿。全景的主题区各是一块带边框的卡、中间隔着 12px 的缝：线画在缝的正中（左右并排 = 竖线，单列 = 横线）
              zone.kind === 'thread' ? (groupAxis === 'x' ? 'inset-y-1 w-0.5' : 'inset-x-1 h-0.5') : 'inset-x-1 h-0.5',
              zone.kind === 'thread' ? (groupAxis === 'x' ? (groupPlace === 'before' ? '-left-[7px]' : '-right-[7px]') : groupPlace === 'before' ? '-top-[8px]' : '-bottom-[8px]') : groupPlace === 'before' ? '-top-px' : '-bottom-px',
            )}
          />
        )}
        {rejected && (
          <span aria-hidden data-slot="reject-hint" className="pointer-events-none absolute inset-x-1 bottom-1 z-10 rounded-sm bg-danger px-1.5 py-0.5 text-center text-2xs font-medium text-primary-foreground">
            ⛔ {rejected}
          </span>
        )}
      </div>
    </SortableContext>
  )
}

interface TaskProps {
  task: Task
  view: View
  zone: ZoneSpec
  hide?: HideDims
  hero?: boolean
  when?: boolean
  /** 不用默认的 TaskCard，换成自己的卡（挂历的紧凑卡、全景的行）。拖拽接线（排序 / 抓手 / 插入线）照样由这里给。 */
  render?: (dnd: CardDnd) => ReactNode
}

/** 区里的卡：可拖出、也可作为落点（放在它的前 / 后）。属于哪个区由外面的 DropZone 给。 */
export function SortableTask({ task, view, hide, hero, when, render }: Omit<TaskProps, 'zone'>) {
  const zone = useContext(ZoneCtx)
  if (!zone) throw new Error('SortableTask 必须放在 DropZone 里')
  return <SortableTaskInner task={task} view={view} zone={zone} hide={hide} hero={hero} when={when} render={render} />
}

function SortableTaskInner({ task, view, zone, hide, hero, when, render }: TaskProps) {
  const id = itemId(zone, task.id)
  const data: ItemData = { type: 'item', taskId: task.id, zone }
  const { setNodeRef, setActivatorNodeRef, attributes, listeners, isDragging } = useSortable({
    id,
    data,
    attributes: { roleDescription: '可拖动的任务' },
  })
  const ui = useDndUi()
  const place = ui.target?.itemId === id ? ui.target.place : null
  const dnd: CardDnd = {
    setNodeRef,
    handle: { ref: setActivatorNodeRef, ...attributes, ...listeners },
    isDragging: isDragging || !!ui.groupIds?.includes(task.id), // 整组被拿起时，组里每一张都画成「被拿走」
    indicator: place,
  }
  if (render) return <>{render(dnd)}</>
  return <TaskCard task={task} view={view} hide={hide} hero={hero} when={when} dnd={dnd} />
}

/** 只能拖出、不能放进来的卡（逾期区、本周待办里的「下周」）。 */
export function DraggableTask({ task, view, zone, hide, hero, when, render }: TaskProps) {
  const id = itemId(zone, task.id)
  const data: ItemData = { type: 'item', taskId: task.id, zone }
  const { setNodeRef, setActivatorNodeRef, attributes, listeners, isDragging } = useDraggable({
    id,
    data,
    attributes: { roleDescription: '可拖动的任务' },
  })
  const dnd: CardDnd = { setNodeRef, handle: { ref: setActivatorNodeRef, ...attributes, ...listeners }, isDragging, indicator: null }
  if (render) return <>{render(dnd)}</>
  return <TaskCard task={task} view={view} hide={hide} hero={hero} when={when} dnd={dnd} />
}
