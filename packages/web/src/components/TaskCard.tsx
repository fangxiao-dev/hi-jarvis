import { GripVertical } from 'lucide-react'
import type { HTMLAttributes, Ref } from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { CARD_DIMS } from './cardDims'
import { DoneCheck } from './DoneCheck'
import { ProgressChip } from './chips'
import { RescheduleMenu } from './RescheduleMenu'
import { moveTask } from '@/data/actions'
import type { HideDims } from '@/domain/dims'
import { fmtDoOn, isOverdue, overdueDays } from '@/domain/doOn'
import type { DimKey, Task } from '@/domain/types'
import type { View } from '@/domain/view'
import { getToday } from '@/lib/clock'
import { cn } from '@/lib/utils'

/** 拖拽接线（来自 dnd-kit 的 useSortable / useDraggable）。TaskCard 自己不依赖 dnd-kit，没有它就只是一张静态卡。 */
export interface CardDnd {
  setNodeRef: Ref<HTMLDivElement>
  /** 抓手按钮的 ref + 属性 + 监听（键盘 / 指针都从这里起手；touch-action:none 也只在抓手上） */
  handle: HTMLAttributes<HTMLButtonElement> & { ref: Ref<HTMLButtonElement> }
  isDragging: boolean
  /** 拖动经过这张卡时的插入线：放在它之前 / 之后 */
  indicator: 'before' | 'after' | null
}

interface Props {
  task: Task
  view: View
  /** 来自 ctxDims(cfg)：分组头已经表达了的维度，卡片不再重复 */
  hide?: HideDims
  hero?: boolean
  /** 显示 do_on（下周那一节里各卡不在同一天，要标出来） */
  when?: boolean
  dnd?: CardDnd
}

/** 唯一的上下文快捷按钮：逾期 → 放今天；今天 → 明天；其他 → 今天 */
function quickInfo(t: Task) {
  const today = getToday()
  if (isOverdue(t, today)) return { label: '放今天', kind: 'today' as const }
  if (t.do_on === today) return { label: '明天', kind: 'tomorrow' as const }
  return { label: '今天', kind: 'today' as const }
}

const dimEntries = Object.entries(CARD_DIMS) as [DimKey, NonNullable<(typeof CARD_DIMS)[DimKey]>][]

export function TaskCard({ task, view, hide = {}, hero, when, dnd }: Props) {
  const done = task.status === 'done'
  const parent = task.parent ? view.taskById.get(task.parent) : undefined
  const overdue = isOverdue(task, getToday())
  const q = quickInfo(task)

  return (
    <div
      ref={dnd?.setNodeRef}
      data-slot="task-card"
      data-id={task.id}
      className={cn(
        'group/card relative my-stack flex min-w-0 flex-wrap items-center gap-cluster rounded-sm border border-transparent px-row-x py-row-y hover:border-line hover:bg-hover focus-within:bg-hover',
        done && 'opacity-75',
        hero && 'text-lg',
        dnd?.isDragging && 'opacity-35',
      )}
    >
      {dnd?.indicator && (
        <span
          aria-hidden
          data-slot="drop-indicator"
          className={cn('pointer-events-none absolute inset-x-1 z-10 h-0.5 rounded-pill bg-brand', dnd.indicator === 'before' ? '-top-px' : '-bottom-px')}
        />
      )}
      {dnd && (
        <button
          type="button"
          {...dnd.handle}
          data-slot="drag-handle"
          aria-label={`拖动「${task.title}」`}
          title="拖动：到别的区改期 / 分诊，在区内排序。键盘：空格拿起，方向键移动，空格放下"
          className={cn(
            '-ml-1 flex-none cursor-grab touch-none self-start rounded-xs p-0.5 text-faint hover:text-fg focus-visible:text-fg active:cursor-grabbing',
            hero && 'mt-0.5',
            // 与右侧操作区同一规则：桌面 hover / 键盘聚焦时显示；触屏和窄屏常显
            'opacity-0 group-focus-within/card:opacity-100 group-hover/card:opacity-100 pointer-coarse:opacity-100 max-sm:opacity-100',
          )}
        >
          <GripVertical className="size-3.5" />
        </button>
      )}
      <DoneCheck task={task} view={view} tip className={hero ? 'size-check-hero' : undefined} />

      <span className="min-w-0 flex-[1_1_9em] leading-snug break-words">
        <span className={cn(done && 'text-faint line-through')}>{task.title}</span>
        {parent && <span className="mt-px block truncate text-xs text-faint">↳ {parent.title}</span>}
      </span>

      <ProgressChip task={task} view={view} />
      {dimEntries.filter(([k, d]) => d.slot === 'lead' && !hide[k]).map(([k, d]) => <span key={k}>{d.chip(task, view)}</span>)}
      {when && task.do_on && <Badge variant="when">{fmtDoOn(task.do_on)}</Badge>}
      {overdue && <Badge variant="over">逾期 {overdueDays(task, getToday())} 天</Badge>}
      {task.status === 'doing' && <Badge variant="doing">进行中</Badge>}
      {task.status === 'blocked' && <Badge variant="blocked">阻塞</Badge>}
      {dimEntries.filter(([k, d]) => d.slot === 'trail' && !hide[k]).map(([k, d]) => <span key={k}>{d.chip(task, view)}</span>)}

      {(!done || dimEntries.some(([k, d]) => hide[k] && d.action)) && (
        <div
          className={cn(
            'ml-auto flex flex-none items-center gap-0.5',
            // 非 hover 设备和窄屏常显；桌面 hover / 键盘聚焦时显示——键盘用户 Tab 进来也看得见
            'opacity-0 group-focus-within/card:opacity-100 group-hover/card:opacity-100 pointer-coarse:opacity-100 max-sm:opacity-100',
            'has-[[data-state=open]]:opacity-100',
          )}
        >
          {!done && (
            <>
              <Button variant="outline" size="xs" className="h-5 px-1.5 text-xs text-dim" onClick={() => void moveTask(task.id, q.kind)}>
                {q.label}
              </Button>
              <RescheduleMenu task={task} />
            </>
          )}
          {dimEntries.filter(([k, d]) => hide[k] && d.action).map(([k, d]) => <span key={k}>{d.action!(task, view)}</span>)}
        </div>
      )}
    </div>
  )
}
