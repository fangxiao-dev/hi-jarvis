import type { CSSProperties, HTMLAttributes, ReactNode, Ref } from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { CARD_DIMS } from './cardDims'
import { DoneCheck } from './DoneCheck'
import { EditableTitle } from './EditableTitle'
import { InlineTitle } from './InlineTitle'
import { ProgressChip } from './chips'
import { RescheduleMenu } from './RescheduleMenu'
import { moveTask } from '@/data/actions'
import type { HideDims } from '@/domain/dims'
import { fmtDoOn, isOverdue, overdueDays } from '@/domain/doOn'
import type { DimKey, Task } from '@/domain/types'
import type { View } from '@/domain/view'
import { getToday } from '@/lib/clock'
import { plainTitle } from '@/lib/inlineMd'
import { cn } from '@/lib/utils'

/** 拖拽接线（来自 dnd-kit 的 useSortable / useDraggable）。TaskCard 自己不依赖 dnd-kit，没有它就只是一张静态卡。 */
export interface CardDnd {
  setNodeRef: Ref<HTMLDivElement>
  /** 抓手按钮的 ref + 属性 + 监听（键盘 / 指针都从这里起手；touch-action:none 也只在抓手上） */
  /** 整张卡的拖动接线（dnd-kit 的 attributes + listeners + activator ref）：展开在卡片根元素上——整张卡就是抓手 */
  handle: HTMLAttributes<HTMLElement> & { ref: Ref<HTMLElement> }
  isDragging: boolean
  /** 拖动经过这张卡时的插入线：放在它之前 / 之后（挂历 / 全景的自绘卡和 TaskCard 都用它画线） */
  indicator: 'before' | 'after' | null
}

interface Props {
  task: Task
  view: View
  /** 来自 ctxDims(cfg)：分组头已经表达了的维度，卡片不再重复 */
  hide?: HideDims
  /** （第十二轮起不再放大卡片：信息密度优先，今日卡和别的卡同一个尺寸。保留这个入参只是不想改一串调用点。） */
  hero?: boolean
  /** 显示 do_on（下周那一节里各卡不在同一天，要标出来） */
  when?: boolean
  dnd?: CardDnd
  /**
   * —— 以下是「同一张卡的不同场合」，不是另一套卡。挂历 / 全景用这些开关复用同一个组件（同一套圆角、同一个纵向结构），
   *    而不是各自画一张：第一行 = 抓手 + 勾选 + 标题（独占整行）；第二行 = 元数据，左缘和标题文字对齐；操作区是浮层，不占行。——
   */
  /** 小号（挂历格子里、全景的树里）：更小的字和内边距 */
  compact?: boolean
  /** 有没有勾选圆圈。挂历里只拖不勾（执行动作留在工作台） */
  check?: boolean
  /** 抓手和勾选圈之间的东西（全景：展开子项的按钮） */
  lead?: ReactNode
  /** 换掉默认的元数据行内容（挂历：色点 + 状态；全景：不在本区的主题 + 排期）。不传 = 默认（进度、主题、排期、逾期、状态、due） */
  meta?: ReactNode
  /** 换掉默认的操作区（快捷按钮 + 改期）。传 null = 没有操作区 */
  actions?: ReactNode | null
  /** 左缘色条（挂历：主题色） */
  accent?: string
  /** 警示底（挂历里的逾期卡） */
  warn?: boolean
  /** data-slot 的值，默认 task-card */
  slotName?: string
  /** 拖拽浮层里的那一份：没有操作区、没有交互，只是一张完整的卡 */
  overlay?: boolean
}

/**
 * 唯一的上下文快捷按钮：逾期 → 放今天（ADR-0003：认领必须是一次手动、看得见的动作）；其他不在今天的 → 今天。
 * 今天的卡**没有**快捷按钮：「明天」和改期菜单里的「明天」重复，已删（改期菜单是改期的唯一入口）。
 */
function quickInfo(t: Task) {
  const today = getToday()
  if (isOverdue(t, today)) return { label: '放今天', kind: 'today' as const }
  if (t.do_on === today) return null
  return { label: '今天', kind: 'today' as const }
}

const dimEntries = Object.entries(CARD_DIMS) as [DimKey, NonNullable<(typeof CARD_DIMS)[DimKey]>][]

export function TaskCard({ task, view, hide = {}, when, dnd, compact, check = true, lead, meta, actions, accent, warn, slotName = 'task-card', overlay }: Props) {
  const done = task.status === 'done'
  const parent = task.parent ? view.taskById.get(task.parent) : undefined
  const overdue = isOverdue(task, getToday())
  const q = quickInfo(task)
  const defaultActions = (!done || dimEntries.some(([k, d]) => hide[k] && d.action)) && (
    <>
      {!done && (
        <>
          {q && (
            <Button variant="outline" size="xs" className="h-5 px-1.5 text-xs text-dim" onClick={() => void moveTask(task.id, q.kind)}>
              {q.label}
            </Button>
          )}
          <RescheduleMenu task={task} />
        </>
      )}
      {dimEntries.filter(([k, d]) => hide[k] && d.action).map(([k, d]) => <span key={k}>{d.action!(task, view)}</span>)}
    </>
  )
  const acts = overlay ? null : actions === undefined ? defaultActions : actions
  const hasLead = check || !!lead
  // 元数据放哪：工作台的卡（默认）放主行右侧的固定列；小号卡（挂历 / 全景，格子窄、标题要整行）仍放标题下面那一行
  const metaRight = !compact
  const tagsNode = meta ?? (
    <>
      <ProgressChip task={task} view={view} />
      {dimEntries.filter(([k, d]) => d.slot === 'lead' && !hide[k]).map(([k, d]) => <span key={k} className="empty:hidden">{d.chip(task, view)}</span>)}
      {when && task.do_on && <Badge variant="when">{fmtDoOn(task.do_on)}</Badge>}
      {overdue && <Badge variant="over">逾期 {overdueDays(task, getToday())} 天</Badge>}
      {task.status === 'doing' && <Badge variant="doing">进行中</Badge>}
      {task.status === 'blocked' && <Badge variant="blocked">阻塞</Badge>}
      {dimEntries.filter(([k, d]) => d.slot === 'trail' && !hide[k]).map(([k, d]) => <span key={k} className="empty:hidden">{d.chip(task, view)}</span>)}
    </>
  )
  const draggable = !!dnd && !overlay
  const { ref: handleRef, ...handleProps } = dnd?.handle ?? ({} as Partial<CardDnd['handle']>)
  const setRefs = (n: HTMLDivElement | null) => {
    for (const r of [dnd?.setNodeRef, handleRef] as (Ref<HTMLElement> | undefined)[]) {
      if (typeof r === 'function') r(n)
      else if (r) (r as { current: HTMLElement | null }).current = n
    }
  }

  return (
    <div
      ref={setRefs}
      data-card=""
      data-slot={slotName}
      data-id={task.id}
      data-overdue={warn ? '' : undefined}
      data-dragging={dnd?.isDragging ? '' : undefined}
      // 整张卡是抓手（长按起手，见 dnd/sensors.ts）。dnd-kit 给的 attributes 让卡片可聚焦（键盘 Space 拿起）；role 改成 group，免得「按钮里套按钮」
      {...(draggable ? (handleProps as HTMLAttributes<HTMLDivElement>) : null)}
      {...(draggable ? { role: 'group', 'aria-label': `任务：${plainTitle(task.title)}` } : null)}
      className={cn(
        // 微卡片：独立的一张（极浅边框 + 微弱投影），hover 浮起（阴影加深 + 上移 1px）。阴影 / 边框的色值全在 token 里，两套主题各一组。
        // 密度（第十二轮）：内边距 8px 12px（token row-y / row-x），标题 14px / 行高 1.4（token text-row）→ 单行卡 = 2 + 16 + 19.6 = 37.6px。
        // 主行 = flex：[勾选] [标题（flex-1 min-w-0，长了折行）] [标签列（flex-none，不折行）]。标签列和勾选圈一样锁在第一行（都是 1lh 高、居中），多行标题时不会漂到卡片中部。
        // 抓手不在文档流里（绝对定位，hover 才浮现），所以左边没有死留白。没有勾选圈的卡（挂历）只有标题。
        'group/card relative my-stack min-w-0 rounded-task border border-task-line bg-task px-row-x py-(--card-py) leading-[1.4] shadow-task ease-spring [--card-py:var(--spacing-row-y)] [--card-reserve:21px] has-[[data-slot=editable-title]:focus]:border-brand/40',
        !compact && 'text-row',
        !overlay && 'hover:-translate-y-px hover:shadow-task-hover focus-within:shadow-task-hover',
        // 整张卡可拖：指针是 grab，拖动中是 grabbing（body 上也设了，指针离开卡片也一样）；卡内文字不可选（长按不会选中一个词），正在编辑的标题除外
        draggable && 'cursor-grab select-none active:cursor-grabbing focus-ring',
        compact && 'px-1.5 text-xs [--card-py:0.25rem] [--card-reserve:17px]',
        accent && 'border-l-[3px]',
        warn && 'border-warn/50 bg-warn/5',
        done && 'opacity-75',
        // 被抓起的那张留在原位的「影子」：画成虚线占位框，里面的东西（含 hover 操作区）一律不可见——不是半透明的整张卡
        dnd?.isDragging && 'border-dashed border-brand/40 bg-brand-soft shadow-none [&>*:not([data-slot=drop-indicator])]:invisible',
        'transition-[translate,box-shadow,border-color,opacity] duration-200',
      )}
      style={
        {
          ...(accent ? { borderLeftColor: accent } : null),
        } as CSSProperties
      }
    >
      {/* 落点插入线：所有卡原地不动（不让位、不改高、不裁切），只在指针所在的那条缝隙里画一条线——线和指针位置严格对应 */}
      {dnd?.indicator && (
        <span
          aria-hidden
          data-slot="drop-indicator"
          className={cn(
            'pointer-events-none absolute inset-x-1 z-10 h-0.5 rounded-pill bg-brand',
            dnd.indicator === 'before' ? 'top-[calc(var(--spacing-stack)/-2-1px)]' : 'bottom-[calc(var(--spacing-stack)/-2-1px)]',
          )}
        />
      )}

      <div data-slot="card-main" className={cn('flex min-w-0 items-start gap-x-lead', metaRight && 'flex-wrap gap-y-0.5')}>
        {/* 左：（展开钮）+ 勾选圈，装在一个和标题第一行等高（1lh）的盒子里居中 */}
        {hasLead && (
          <div className="flex h-[1lh] flex-none items-center gap-cluster">
            {lead}
            {check && <DoneCheck task={task} view={view} tip className="translate-y-(--check-nudge)" />}
          </div>
        )}

        {/* 中：标题（min-w-0 + flex-1：长标题在这里折行，绝不把右边的标签列挤出去）。小号卡的元数据行也在这一列里（标题下面） */}
        <div className={cn('min-w-0', metaRight ? 'min-w-[7em] flex-[1_1_0]' : 'flex-1')}>
          <div className="flex min-w-0 items-start gap-2">
            <span data-slot="card-title" className="min-w-0 flex-1 break-words">
              <EditableTitle id={task.id} title={task.title} className={cn(done && 'text-faint line-through')} />
              {parent && <span className="mt-px block truncate text-2xs text-faint">↳ <InlineTitle text={parent.title} /></span>}
            </span>
            <span aria-hidden className="hidden flex-none text-xs text-faint group-has-[[data-slot=editable-title]:focus]/card:block">↵ 保存 · Esc 取消</span>
          </div>
          {!metaRight && (
            <div data-slot="card-meta" className={cn('mt-1 hidden min-w-0 flex-wrap items-center gap-x-cluster gap-y-0.5 has-[>:not(:empty)]:flex', acts && 'pointer-fine:sm:min-h-5')}>
              {tagsNode}
            </div>
          )}
        </div>

        {/* 右：标签列（分类 / 逾期 / 进度 / due…）。flex-none + nowrap：在主行右端、不被标题挤走；高度 ≥ 1 个行盒、居中 → 锚在标题第一行（和勾选圈同一条视觉线）。空的时候整列不存在（不占间距）。
            窄栏降级（第十三轮）：主行是 flex-wrap，标题 flex-[1_1_0] + min-w-[7em]（basis 0：标题再长也不会把标签挤到下一行；只有「标题连 7em ≈ 98px 都分不到」才换行）。
            换行后标签列独占标题下面一行、仍靠右（ml-auto），多枚标签在这一行里自己再折。依据：280px 的最窄栏里卡片只有 232px，标题 + 两三枚标签并排会把标题挤成 28px 宽、21 行。 */}
        {metaRight && (
          <div data-slot="card-tags" className="ml-auto hidden max-w-full min-h-[1lh] flex-none flex-wrap items-center justify-end gap-x-1.5 gap-y-0.5 whitespace-nowrap has-[>:not(:empty)]:flex">
            {tagsNode}
          </div>
        )}
      </div>

      {/* 操作栏那一行：**平时高度为 0**，hover / 键盘聚焦 / 菜单开着时用 grid-template-rows 0fr→1fr 平滑撑开（缓动 --ease-soft、时长 --duration-reveal = 200ms，取值依据见 tokens.css），
          下面的卡片 / 区块随之柔性让位。展开后这一行**只放操作栏**（标签在主行右侧，不在这里）。高度 --card-reserve = 21px：操作栏 20px 在「这一行 + 下内边距」里上下居中，
          标题最后一行与操作栏顶部的间隙 ≈ 4.5px。小号卡：元数据行在标题下面时（有元数据）操作栏坐在那一行里，这一行就不需要。
          拖动中只有被拖的那张保持展开、别的卡 hover 不再变高（落点矩形在拖动开始时量一次，中途不许变）。 */}
      {acts && (
        <div
          aria-hidden
          data-slot="card-reserve"
          className={cn(
            'hidden grid-rows-[0fr] transition-[grid-template-rows] duration-(--duration-reveal) ease-soft motion-reduce:transition-none pointer-fine:sm:grid card-live:grid-rows-[1fr] card-held:grid-rows-[1fr]',
            !metaRight && 'group-has-[[data-slot=card-meta]>:not(:empty)]/card:hidden',
          )}
        >
          <div className="min-h-0 overflow-hidden">
            <div className="h-(--card-reserve)" />
          </div>
        </div>
      )}

      {acts && (
        <div
          data-slot="card-actions"
          className={cn(
            // 有鼠标的桌面：操作区悬浮在卡片**底部一行**的右侧，不占文档流——所有卡片一个规则，任何标题长度下都盖不住标题（也盖不住右上的标签：标签在主行，操作栏在下面那一行）。
            'flex items-center gap-0.5 pointer-fine:sm:absolute pointer-fine:sm:right-(--spacing-row-x) pointer-fine:sm:h-5',
            metaRight
              ? 'pointer-fine:sm:bottom-[calc((var(--card-reserve)+var(--card-py)-1.25rem)/2)]'
              : 'pointer-fine:sm:right-2 pointer-fine:sm:bottom-(--card-py) pointer-fine:sm:group-not-has-[[data-slot=card-meta]>:not(:empty)]/card:bottom-[calc(var(--card-py)-6px)]',
            // 触屏和窄屏没有 hover：操作区在卡片底部一行常显
            'mt-1 justify-end pointer-fine:sm:mt-0',
            // 桌面 hover / 键盘聚焦 / 菜单开着时淡入（等行撑开大半再出，免得和标题最后一行叠在一起）；平时不接指针，免得隐形的按钮截走点击
            'pointer-events-none opacity-0 transition-opacity duration-(--duration-reveal-fade) ease-out motion-reduce:transition-none card-live:pointer-events-auto card-live:opacity-100 card-live:delay-(--delay-reveal-fade) card-held:opacity-100',
            'pointer-coarse:pointer-events-auto pointer-coarse:opacity-100 max-sm:pointer-events-auto max-sm:opacity-100',
            'group-has-[[data-slot=editable-title]:focus]/card:hidden',
          )}
        >
          {acts}
        </div>
      )}
    </div>
  )
}
