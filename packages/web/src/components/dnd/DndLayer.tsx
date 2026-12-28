/*
 * 整个工作台共用一个 DndContext（所以能跨 widget 拖：收件箱 → 今日、逾期 → 今日、今日 → 本周的某一天）。
 * 这里只做「指针 / 键盘 → 目标」的翻译；目标是什么意思（改哪些字段、rank 取多少）在 domain/dnd.ts 的 planDrop，
 * 写入走 commit()——和勾完成、改期是同一个入口，toast 和撤销免费继承（AGENTS.md 约定 2）。
 *
 * 传感器：
 *   CardMouseSensor / CardTouchSensor（sensors.ts）—— 整张卡长按起手；短按仍是点击（点勾选圈、按钮、单击标题都不会变成拖拽）。
 *   KeyboardSensor —— 卡片本身可聚焦：Space 拿起、方向键移动、Space 放下、Esc 取消（只在焦点就在卡片上时起手，标题里敲空格不会触发）。
 * 触屏：抓手 touch-action:none，其余地方照常滚动。所以拖拽只能从抓手起手（卡片其余部分不挂监听）。
 *
 * 跨周（挂历）：拖着任务悬停在「上一周 / 下一周」按钮上（NavDrop）NAV_FIRST_MS 后自动翻周，仍悬停则每 NAV_REPEAT_MS 再翻一周。
 * 翻周会让被拖的那张卡**卸载**（它的 id 带着原来那一格的日期），dnd-kit 此后给的 active.data 是空的——
 * 所以被拖的是谁在 onDragStart 记进 dragItem，之后一律经 itemOf() 取，不直接读 active.data.current。
 * 过去的格子仍只收已完成的：拖未完成项过去 → 格子变红 + 写明原因，放手时 toast（不是默默掉回去）。
 *
 * 落点只用一条**插入线**表达：拖动期间所有卡原地不动——不让位、不改高度、不裁切、不垫空白。
 * 落点由 ui.target 决定（可以在另一个 widget 里），所以跨区也成立；数据（recs）在落下之前不变。
 * **为什么不让位（试过三种，都坏）：**
 *   1. 让落点之后的卡往下挪出一个槽位 + 区尾垫一块随槽变高的空白 → 区随悬停进出变高 / 变矮，下面的落点行跟着跑，松手落到错的日子（会写错数据）。
 *   2. 不垫空白 → 让位的卡探进下一块、压住文字。
 *   3. 区下沿裁切 → 被推出去的卡整张消失，像数据没了。
 * 落点和指针因此永远一致：指针在哪条缝，线就在哪条缝。被抓起的那张卡本身（放大 / 倾斜 / 扩散阴影）才是手感的来源。
 */
import {
  closestCenter,
  DndContext,
  DragOverlay,
  KeyboardSensor,
  MeasuringStrategy,
  pointerWithin,
  useSensor,
  useSensors,
  type Active,
  type Announcements,
  type CollisionDetection,
  type DragEndEvent,
  type DragMoveEvent,
  type DragOverEvent,
  type DragStartEvent,
  type DroppableContainer,
  type Over,
} from '@dnd-kit/core'
import { sortableKeyboardCoordinates } from '@dnd-kit/sortable'
import { FAIL_TOAST_MS } from '@/lib/toastTiming'
import { isClickLike, LOST_DRAG_GRACE_MS, restoreClick } from './clickRestore'
import { CardMouseSensor, CardTouchSensor, MOUSE_DISTANCE, TOUCH_HOLD_MS, TOUCH_TOLERANCE } from './sensors'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { toast } from 'sonner'
import { DndUiContext, type DndData, type DndUi, type ItemData } from './context'
import { TaskCard } from '@/components/TaskCard'
import { ThreadDot } from '@/components/ThreadLabel'
import { commit } from '@/data/commit'
import { getDisplayedView } from '@/data/syncStore'
import { useUi } from '@/data/uiStore'
import { useView } from '@/data/hooks'
import { describeGroupMove, describeGroupReorder } from '@/domain/describe'
import { planThreadMove } from '@/domain/threadOrder'
import { acceptsGroup, acceptsTask, canReorderGroups, canReorderThreadZones, pastRejection, planDrop, planGroupDrop, zoneId, zoneLabel, type ZoneSpec } from '@/domain/dnd'
import type { Task } from '@/domain/types'
import type { View } from '@/domain/view'
import { getToday } from '@/lib/clock'
import { cn } from '@/lib/utils'
import { plainTitle } from '@/lib/inlineMd'

/** 悬停在翻周按钮上多久翻第一周 / 之后每隔多久再翻一周（见 onDragMove 里的说明） */
export const DROPPABLE_REMEASURE_MS = 100
export const NAV_FIRST_MS = 500
export const NAV_REPEAT_MS = 800

/**
 * 整组拖动时跟着指针的那一摞：一条组名 + 条数的头，下面是组里第一张卡（原宽、和单条拖动同一个 TaskCard），
 * 卡后面再叠两层纸边（组里多于 1 条 / 2 条时），让人一眼看出拖的是「一摞」而不是一张。纯 token 配色，不按主题分支。
 */
function GroupPile({ view, ids, label }: { view: View; ids: string[]; label: string }) {
  const first = view.taskById.get(ids[0])
  if (!first) return null
  const layers = Math.min(ids.length, 3) - 1
  return (
    <div data-slot="group-pile" className="rounded-task shadow-lift">
      <div className="flex items-baseline gap-2 rounded-t-task border border-b-0 border-task-line bg-task px-row-x pt-1.5 pb-1 text-xs text-dim">
        <span className="min-w-0 truncate font-medium text-fg">{label}</span>
        <span className="flex-none rounded-pill bg-brand-soft px-1.5 text-2xs font-medium text-brand">共 {ids.length} 条</span>
      </div>
      <div className="relative">
        {layers >= 2 && <span aria-hidden className="absolute inset-x-4 -bottom-3 h-4 rounded-b-task border border-task-line bg-task opacity-70" />}
        {layers >= 1 && <span aria-hidden className="absolute inset-x-2 -bottom-1.5 h-4 rounded-b-task border border-task-line bg-task opacity-90" />}
        <div className="relative [&>[data-slot=task-card]]:my-0 [&>[data-slot=task-card]]:rounded-t-none [&>[data-slot=task-card]]:shadow-none">
          <TaskCard task={first} view={view} overlay />
        </div>
      </div>
    </div>
  )
}

const dataOf = (c: { data: { current?: unknown } }) => c.data.current as DndData | undefined

/** 正在被拖的那一项。翻周会卸载源卡，之后 dnd-kit 的 active.data 变空，所以起手时记下来。 */
let dragItem: ItemData | null = null
const itemOf = (active: Active): ItemData | undefined => {
  const d = active.data.current as ItemData | undefined
  return d?.type === 'item' ? d : (dragItem ?? undefined)
}

/** 正在拖的任务（整组拖动 = 组里每一条；单条 = 它自己）。 */
const dragTasks = (a: ItemData): Task[] => {
  const v = getDisplayedView()
  return (a.groupIds ?? [a.taskId]).map((id) => v.taskById.get(id)).filter((t): t is Task => !!t)
}
/** 悬停在拖动的这一项自己（整组拖动时是组里任何一条）上：不动 */
const isSelf = (a: ItemData, taskId: string) => (a.groupIds ? a.groupIds.includes(taskId) : a.taskId === taskId)

/** 这个落点收不收当前拖的任务（整组拖动：要每一条都收，不发明「收一半」的语义）。collision 和键盘都先过这一关：不收的区既不高亮也不会成为 over。 */
function accepted(active: Active, c: DroppableContainer): boolean {
  const a = itemOf(active)
  const d = dataOf(c)
  if (!a || !d) return false
  // 全景里抓主题区头：只有「另一个主题区」是落点（不是它里面的条目、不是翻周按钮、也不是未分类 / 隐藏的主题）
  if (a.threadHead) return d.type === 'zone' && threadZoneTarget(a, d.zone)
  if (d.type === 'run' || d.type === 'nav') return true
  // 整组拖到「同区里的另一组」= 换分组次序：只有那一组的区本身是落点（不是它里面的卡——卡仍然不收，单条不能跨组）
  if (a.groupIds && d.type === 'zone' && canReorderGroups(a.zone, d.zone)) return true
  return acceptsGroup(dragTasks(a), d.zone, a.zone, getToday())
}

/** 全景里换主题次序的落点：另一个真主题区，且不是被隐藏的（隐藏的主题在全景里永远排在后面，放在它们前后看不出效果）。 */
function threadZoneTarget(a: ItemData, zone: ZoneSpec): boolean {
  if (!canReorderThreadZones(a.zone, zone)) return false
  return getDisplayedView().threadById.get(zone.group as string)?.state !== 'hidden'
}

/** 全景网格是并排几列：多列时主题区按「左 / 右」排先后（竖线），单列（窄屏）按「上 / 下」（横线）。 */
function panoAxis(): 'x' | 'y' {
  const el = document.querySelector('[data-slot="pano-layout"]')
  const cols = el ? getComputedStyle(el).gridTemplateColumns.split(' ').filter(Boolean).length : 1
  return cols > 1 ? 'x' : 'y'
}

const sameBase = (a: ZoneSpec, b: ZoneSpec) => a.scope === b.scope && a.kind === b.kind && a.doOn === b.doOn

/** 指针下面那个因「过去的格子只收已完成」而不收当前任务的格子（只管这一种拒绝：别的拒绝不需要解释）。 */
function rejectedHit(args: Parameters<CollisionDetection>[0]) {
  const a = itemOf(args.active)
  const tasks = a ? dragTasks(a) : []
  if (!tasks.length) return null
  const zones = args.droppableContainers.filter((c) => {
    const d = dataOf(c)
    return d?.type === 'zone' && tasks.some((t) => !!pastRejection(t, d.zone, getToday()))
  })
  const hit = pointerWithin({ ...args, droppableContainers: zones })[0]
  return hit ?? null
}

/**
 * 翻周按钮钉在页头下面（sticky，窄屏）。dnd-kit 缓存的落点矩形会按页面滚动量平移，而 sticky 元素不随页面滚动——
 * 滚过之后缓存矩形就错位了，悬停在按钮上也命中不了。所以翻周按钮的矩形每次碰撞检测时现量（和指针同为视口坐标）。
 */
function withLiveNavRects(args: Parameters<CollisionDetection>[0]): Parameters<CollisionDetection>[0] {
  let rects: typeof args.droppableRects | null = null
  for (const c of args.droppableContainers) {
    if (dataOf(c)?.type !== 'nav') continue
    const r = c.node.current?.getBoundingClientRect()
    if (!r) continue
    rects ??= new Map(args.droppableRects)
    rects.set(c.id, { top: r.top, left: r.left, right: r.right, bottom: r.bottom, width: r.width, height: r.height })
  }
  return rects ? { ...args, droppableRects: rects } : args
}

const collisionDetection: CollisionDetection = (rawArgs) => {
  const args = withLiveNavRects(rawArgs)
  const ok = args.droppableContainers.filter((c) => accepted(args.active, c))
  if (itemOf(args.active)?.threadHead) {
    // 抓主题区头：指针在哪个主题区里，落点就是哪个区（区不嵌套；没有指针 = 键盘，这个手势不支持键盘）
    if (!args.pointerCoordinates) return []
    return pointerWithin({ ...args, droppableContainers: ok }).slice(0, 1)
  }
  const items = ok.filter((c) => dataOf(c)?.type === 'item')
  if (args.pointerCoordinates) {
    const hit = pointerWithin({ ...args, droppableContainers: items })
    if (hit.length) return hit
    // 没落在任何一张卡上（卡片之间的缝、组头、区的底部空白）：落在哪个区里？取最里面（面积最小）的那个
    const zones = ok.filter((c) => dataOf(c)?.type !== 'item')
    const zh = pointerWithin({ ...args, droppableContainers: zones })
    zh.sort((p, q) => {
      const ra = args.droppableRects.get(p.id)
      const rb = args.droppableRects.get(q.id)
      return (ra ? ra.width * ra.height : 0) - (rb ? rb.width * rb.height : 0)
    })
    const z = zh[0]
    if (!z) {
      // 指针在一个「过去的格子」里（不收未完成项）：仍要让它成为 over，才有地方显示「为什么不收」
      const rej = rejectedHit(args)
      return rej ? [rej] : []
    }
    const zd = dataOf(z.data!.droppableContainer)
    if (zd?.type !== 'zone') return [z] // 空日折叠条 / 翻周按钮
    const src = itemOf(args.active)
    if (src?.groupIds && canReorderGroups(src.zone, zd.zone)) return [z] // 换分组次序：落点就是那一组的区，不吸附到它里面的卡
    // 非空的区：吸附到离指针最近的那张卡（缝里放手不该变成「放到最后」）。空区：区本身。
    const y = args.pointerCoordinates.y
    let best: DroppableContainer | null = null
    let bestD = Infinity
    for (const c of items) {
      const d = dataOf(c)
      if (d?.type !== 'item' || !sameBase(d.zone, zd.zone)) continue
      const r = args.droppableRects.get(c.id)
      if (!r) continue
      const dist = Math.abs(y - (r.top + r.height / 2))
      if (dist < bestD) {
        bestD = dist
        best = c
      }
    }
    return best ? [{ id: best.id, data: { droppableContainer: best, value: bestD } }] : [z]
  }
  // 键盘没有指针：只在「卡 / 空区 / 折叠的空日」之间走（非空的区由它的卡代表，否则大矩形会抢走最近角）
  const kb = ok.filter((c) => {
    const d = dataOf(c)
    return d?.type === 'item' || d?.type === 'run' || (d?.type === 'zone' && d.empty)
  })
  return closestCenter({ ...args, droppableContainers: kb })
}

/** sortableKeyboardCoordinates 会在「所有 droppable」里找下一个；先替它筛掉不收的、和非空的区。 */
const coordinateGetter: typeof sortableKeyboardCoordinates = (event, args) => {
  const all = args.context.droppableContainers
  const keep = all.getEnabled().filter((c) => {
    const d = dataOf(c)
    if (!args.context.active || !accepted(args.context.active, c)) return false
    return d?.type === 'item' || d?.type === 'run' || (d?.type === 'zone' && d.empty)
  })
  // sortableKeyboardCoordinates 要在「所有 droppable」里按 id 找到被拖的那一个，找不到就整个不动。
  // 只能拖出、不能放进来的卡（全景的条目、挂历的周横带、逾期区）用的是 useDraggable，不在 droppable 里——给它补一个占位，键盘才走得动。
  const placeholder = (id: string | number) => ({ id, key: id, disabled: false, data: { current: {} }, node: { current: null } })
  const fake = {
    getEnabled: () => keep,
    get: (id: string | number) => all.get(id) ?? (args.context.active && id === args.context.active.id ? placeholder(id) : undefined),
  } as unknown as typeof all
  return sortableKeyboardCoordinates(event, { ...args, context: { ...args.context, droppableContainers: fake } })
}

/** 落在卡的上半还是下半。指针：看「指针相对被拖卡片的位置」搬到现在的位置（不受抓手在卡片哪个点影响，也不怕页面在拖动中滚动）；键盘：看被拖卡片的中心。 */
function placeOf(active: Active, activatorEvent: Event | null, over: Over, axis: 'x' | 'y' = 'y'): 'before' | 'after' {
  const r = active.rect.current
  const t = r.translated
  const ini = r.initial
  if (!t || !ini) return 'after'
  if (axis === 'x') {
    // 全景网格里左右并排的主题区：指针在目标区的左半 = 放它前面，右半 = 后面（读序是先左后右、再下一行）
    const ax = activatorEvent as { clientX?: number } | null
    if (!ax || typeof ax.clientX !== 'number') return 'after'
    return t.left + (ax.clientX - ini.left) < over.rect.left + over.rect.width / 2 ? 'before' : 'after'
  }
  const ae = activatorEvent as { clientY?: number } | null
  const overMid = over.rect.top + over.rect.height / 2
  // 键盘：没有指针。目标卡在被拖卡片出发位置的上方 = 往上走 = 放在它之前；下方 = 放在它之后（和 arrayMove 的语义一致）
  if (!ae || typeof ae.clientY !== 'number') return overMid < ini.top + ini.height / 2 ? 'before' : 'after'
  return t.top + (ae.clientY - ini.top) < overMid ? 'before' : 'after'
}

interface Resolved {
  zone?: ZoneSpec
  overId: string | null
  place: 'before' | 'after'
  runKey?: string
  navDir?: -1 | 1
  itemId?: string
  /** 这个格子不收当前任务：原因 */
  rejected?: string
  /** 整组拖到同区的另一组上：换分组次序（zone 是那一组的区，place 是在它前面还是后面） */
  reorder?: boolean
  /** 换次序的插入线方向（全景网格里并排的主题区是 'x'） */
  axis?: 'x' | 'y'
}
function resolve(active: Active, activatorEvent: Event | null, over: Over | null): Resolved | null {
  const a = itemOf(active)
  const d = over ? dataOf(over) : undefined
  if (!a || !over || !d) return null
  if (a.threadHead) {
    // 全景抓主题区头：只认「另一个主题区」，别的地方放手 = 什么都不发生
    if (d.type !== 'zone' || !threadZoneTarget(a, d.zone)) return null
    const axis = panoAxis()
    return { zone: d.zone, overId: null, place: placeOf(active, activatorEvent, over, axis), reorder: true, axis }
  }
  if (d.type === 'run') return { runKey: d.key, overId: null, place: 'after' }
  if (d.type === 'nav') return { navDir: d.dir, overId: null, place: 'after' }
  if (d.type === 'item') {
    if (isSelf(a, d.taskId)) return null // 悬停在自己（或同一任务在别处的另一份；整组拖动时是这一组里的任何一条）上：不动
    return { zone: d.zone, overId: d.taskId, place: placeOf(active, activatorEvent, over), itemId: String(over.id) }
  }
  if (a.groupIds && canReorderGroups(a.zone, d.zone)) return { zone: d.zone, overId: null, place: placeOf(active, activatorEvent, over), reorder: true }
  const rejected = dragTasks(a).map((t) => pastRejection(t, d.zone, getToday())).find(Boolean) ?? null
  return { zone: d.zone, overId: null, place: 'after', rejected: rejected ?? undefined }
}

const announcements: Announcements = {
  onDragStart: ({ active }) => `拿起了「${titleOf(active)}」`,
  onDragOver: ({ active, over }) => {
    const d = over ? dataOf(over) : undefined
    return d && (d.type === 'zone' || d.type === 'item') ? `「${titleOf(active)}」在${zoneLabel(d.zone)}里` : d?.type === 'nav' ? `悬停在${d.dir < 0 ? '上一周' : '下一周'}按钮上，停留片刻会翻周` : undefined
  },
  onDragEnd: ({ active, over }) => {
    const d = over ? dataOf(over) : undefined
    return d && (d.type === 'zone' || d.type === 'item') ? `「${titleOf(active)}」已放到${zoneLabel(d.zone)}` : `「${titleOf(active)}」已放回原处`
  },
  onDragCancel: ({ active }) => `已取消，「${titleOf(active)}」回到原处`,
}
const titleOf = (a: Active) => {
  const it = itemOf(a)
  if (it?.threadHead) return `${it.threadHead.label} 这个主题`
  return it?.groupLabel ? `${it.groupLabel} 这一组 ${it.groupIds?.length ?? 0} 条` : plainTitle(getDisplayedView().taskById.get(it?.taskId ?? '')?.title ?? '')
}

export function DndLayer({ children, onNavigate }: { children: ReactNode; /** 拖着任务悬停在翻周按钮上时调用（挂历传；其它视图没有翻周按钮） */ onNavigate?: (dir: -1 | 1) => void }) {
  const view = useView()
  const sensors = useSensors(
    // 整张卡是抓手（见 sensors.ts）。鼠标和触屏分开配：鼠标只有位移阈值（零等待）；触屏要靠 touch 事件的延迟 + tolerance，才不跟页面滚动打架
    useSensor(CardMouseSensor, { activationConstraint: { distance: MOUSE_DISTANCE } }),
    useSensor(CardTouchSensor, { activationConstraint: { delay: TOUCH_HOLD_MS, tolerance: TOUCH_TOLERANCE } }),
    useSensor(KeyboardSensor, { coordinateGetter }),
  )
  const [ui, setUi] = useState<DndUi>({ activeTaskId: null, target: null })
  const runTimer = useRef<{ key: string; t: ReturnType<typeof setTimeout> } | null>(null)
  /** 这次拖动指针离按下点最远走了多少 px：从没出过容差圈 = 其实是一次「按住不动再松手」的点击（clickRestore.ts） */
  const maxMove = useRef(0)
  /** 当前这次拖动是被鼠标 / 触屏起的（键盘拖动没有「松手」）；记着起手那一刻的目标，丢了 onDragEnd 时要往它上面补点击 */
  const live = useRef<{ target: EventTarget | null; pointer: boolean; activator: Event } | null>(null)
  const navRef = useRef(onNavigate)
  navRef.current = onNavigate // 定时器触发时要拿**最新一次渲染**的翻周函数（翻完一周后 week 已经变了）

  const stopRunTimer = () => {
    if (runTimer.current) clearTimeout(runTimer.current.t)
    runTimer.current = null
  }
  const reset = () => {
    document.body.style.cursor = ''
    delete document.body.dataset.dnd
    dragItem = null
    live.current = null
    stopRunTimer()
    setUi({ activeTaskId: null, target: null })
  }

  const onDragStart = (e: DragStartEvent) => {
    maxMove.current = 0
    live.current = { target: e.activatorEvent.target, pointer: !(e.activatorEvent instanceof KeyboardEvent), activator: e.activatorEvent }
    // 起手的那一刻可能正按在标题上（长按标题也能拖）：标题此时已经拿到焦点 / 选区——放掉，免得拖着一个正在编辑的标题
    ;(document.activeElement as HTMLElement | null)?.blur?.()
    window.getSelection()?.removeAllRanges()
    document.body.style.cursor = 'grabbing'
    document.body.dataset.dnd = ''
    dragItem = e.active.data.current as ItemData
    // 被拖那张卡的原始尺寸（占位槽多高、浮层多宽）：从按下抓手的那一下的事件量它所在的那张卡。
    // 不用 active.rect.current.initial——onDragStart 这一刻 dnd-kit 还没量好，是空的
    const el = (e.activatorEvent.target as Element | null)?.closest('[data-id],[data-group-head],[data-thread-head]')
    const box = el?.getBoundingClientRect() ?? e.active.rect.current.initial
    setUi({ activeTaskId: dragItem.taskId, groupIds: dragItem.groupIds, groupLabel: dragItem.groupLabel, threadHead: dragItem.threadHead, target: null, slotHeight: box?.height, slotWidth: box?.width })
  }

  // onDragMove 里的 over 有一拍延迟（键盘只动一下就停了，没有下一次 move 来补）：over 变化的 onDragOver 也要刷新落点
  const onDragMove = (e: DragMoveEvent | DragOverEvent) => {
    maxMove.current = Math.max(maxMove.current, Math.hypot(e.delta.x, e.delta.y))
    const r = resolve(e.active, e.activatorEvent, e.over)
    const next: DndUi['target'] = r
      ? { zoneId: r.zone ? zoneId(r.zone) : null, itemId: r.itemId ?? null, place: r.itemId ? r.place : null, runKey: r.runKey ?? null, navDir: r.navDir ?? null, rejected: r.rejected ?? null, groupPlace: r.reorder ? r.place : null, groupAxis: r.reorder ? (r.axis ?? 'y') : null }
      : null
    setUi((cur) => {
      const a = cur.target
      const same = a === next || (a && next && a.zoneId === next.zoneId && a.itemId === next.itemId && a.place === next.place && a.runKey === next.runKey && a.navDir === next.navDir && a.rejected === next.rejected && a.groupPlace === next.groupPlace && a.groupAxis === next.groupAxis)
      return same ? cur : { ...cur, target: next }
    })
    // 悬停在折叠的空日上 280ms → 原地展开，用户才能选具体哪天
    // 悬停在翻周按钮上 NAV_FIRST_MS → 翻一周；还悬停着就每 NAV_REPEAT_MS 再翻一周（连着翻几周）。
    // 比空日展开（280ms）长：路过按钮不该翻周，翻周是比展开一个折叠条更重的动作（整屏内容换掉）。
    const key = r?.runKey ?? (r?.navDir ? `nav${r.navDir}` : undefined)
    if (!key) stopRunTimer()
    else if (runTimer.current?.key !== key) {
      stopRunTimer()
      if (r?.runKey) {
        const rk = r.runKey
        runTimer.current = { key, t: setTimeout(() => useUi.getState().openRun(rk), 280) }
      } else if (r?.navDir) {
        const dir = r.navDir
        const arm = (ms: number) => {
          runTimer.current = {
            key,
            t: setTimeout(() => {
              navRef.current?.(dir)
              arm(NAV_REPEAT_MS)
            }, ms),
          }
        }
        arm(NAV_FIRST_MS)
      }
    }
  }

  const onDragEnd = (e: DragEndEvent) => {
    // 按住不动再松手 = 点击：不走任何落点逻辑（不写、不弹「没有改动」），把点击还给原来按下的元素
    if (isClickLike(Math.max(maxMove.current, Math.hypot(e.delta.x, e.delta.y)), e.activatorEvent)) {
      reset()
      useUi.getState().clearRuns()
      restoreClick(e.activatorEvent.target)
      return
    }
    const a = itemOf(e.active)
    const r = resolve(e.active, e.activatorEvent, e.over)
    reset()
    if (!a) return
    if (!r) {
      useUi.getState().clearRuns()
      return
    }
    if (r.rejected) {
      // 不收：什么都不写，但要明说（不是默默掉回去）。格子在拖动时已经变红写了原因，这里是放手后留下的那一句
      const title = a.groupLabel ? `${a.groupLabel} 这一组` : `「${plainTitle(getDisplayedView().taskById.get(a.taskId)?.title ?? '')}」`
      toast.error('没有改动 · 放不进去', { description: `${title}还没完成。${r.rejected}`, duration: FAIL_TOAST_MS })
      useUi.getState().clearRuns()
      return
    }
    if (r.navDir) {
      toast('没有改动 · 放在了翻周按钮上', { description: '停留片刻会翻周；翻到想去的那一周后，放进具体哪天。' })
      useUi.getState().clearRuns()
      return
    }
    if (r.runKey) {
      // 没来得及展开就放手：不替用户猜是哪天。展开 + 取消。
      useUi.getState().openRun(r.runKey)
      toast('已展开空日 · 没有改动', { description: '请再拖一次到具体哪天。' })
      return
    }
    if ((a.groupIds || a.threadHead) && r.zone && r.reorder) {
      // 整组换分组次序（工作台抓分组头 / 全景抓主题区头，**同一个分支、同一个 planThreadMove**）：
      // 写的是**主题自己的 rank**（一次 commit：一个 mutationId、一条 toast、一次撤销），不动任何任务
      const v = getDisplayedView()
      const from = a.threadHead?.id ?? a.zone.group
      const to = r.zone.group
      if (typeof from === 'string' && typeof to === 'string') {
        const writes = planThreadMove(v.threads, from, to, r.place)
        if (writes) void commit({ items: writes.map((w) => ({ id: w.id, patch: { rank: w.rank } })), label: describeGroupReorder(v, from, to, r.place), compact: true })
        else toast('没有改动 · 顺序没变')
      }
      useUi.getState().clearRuns()
      return
    }
    if (a.groupIds && r.zone) {
      // 整组：一次 commit（一个 mutationId、一条 toast、一次撤销）。compact = 不开批量抽屉，成功只说一句话
      const v = getDisplayedView()
      const zone = r.zone
      if (acceptsGroup(dragTasks(a), zone, a.zone, getToday())) {
        const plan = planGroupDrop(v, a.groupIds, { zone, overId: r.overId, place: r.place })
        if (plan) void commit({ items: plan.items, label: describeGroupMove(v, a.groupLabel ?? '', a.groupIds, plan.items), compact: true })
        else toast('没有改动 · 已经在这里')
      }
      useUi.getState().clearRuns()
      return
    }
    const task = getDisplayedView().taskById.get(a.taskId)
    if (r.zone && task && acceptsTask(task, r.zone, a.zone, getToday())) {
      const plan = planDrop(getDisplayedView(), a.taskId, { zone: r.zone, overId: r.overId, place: r.place })
      if (plan) void commit({ items: plan.items, label: plan.label })
      else if (r.zone.kind === 'thread') toast('没有改动 · 已经在这个主题') // 全景：落回原区。不替用户把散落在别处的子项再拉回来
    }
    useUi.getState().clearRuns() // 落下之后重新折叠空日（落到的那天已经不空了）
  }

  // 丢了 onDragEnd 的拖动（起拖和松手几乎同时时 dnd-kit 的竞态，见 clickRestore.ts 的 LOST_DRAG_GRACE_MS）：松手后宽限期一过状态还在 = 丢了，当场收尾，并按点击还原
  const finishLostRef = useRef<() => void>(() => {})
  finishLostRef.current = () => {
    const l = live.current
    if (!l) return
    const click = isClickLike(maxMove.current, l.activator)
    reset()
    useUi.getState().clearRuns()
    if (click) restoreClick(l.target)
  }
  useEffect(() => {
    const onUp = () => {
      const l = live.current
      if (!l?.pointer) return
      setTimeout(() => {
        if (live.current === l) finishLostRef.current() // onDragEnd / onDragCancel 会清掉 live；还在 = 没来
      }, LOST_DRAG_GRACE_MS)
    }
    window.addEventListener('pointerup', onUp, true)
    window.addEventListener('pointercancel', onUp, true)
    return () => {
      window.removeEventListener('pointerup', onUp, true)
      window.removeEventListener('pointercancel', onUp, true)
    }
  }, [])

  const activeTask = ui.activeTaskId ? view.taskById.get(ui.activeTaskId) : undefined

  return (
    <DndUiContext.Provider value={ui}>
      <DndContext
        sensors={sensors}
        collisionDetection={collisionDetection}
        // frequency：拖动中每 100ms 重量一遍所有落点矩形。只写 strategy: Always 不够——dnd-kit 的 Always 只是「拖动前后都允许量」，
        // 真正的周期性重量要 frequency 给个数字（默认 'optimized' = 只在拖动开始时量一次）。拖动期间布局会变：空本周池撑开 36px、
        // 被拖那张卡的 hover 行收起 21px——不重量，落点矩形就停在旧位置，靠近行边界放手会落到隔壁行（第十四轮实测，最多偏 ~57px）。
        measuring={{ droppable: { strategy: MeasuringStrategy.Always, frequency: DROPPABLE_REMEASURE_MS } }}
        accessibility={{
          announcements,
          screenReaderInstructions: { draggable: '按空格键拿起任务，用方向键移动到目标位置，再按空格键放下；Esc 取消。' },
        }}
        onDragStart={onDragStart}
        onDragMove={onDragMove}
        onDragOver={onDragMove}
        onDragEnd={onDragEnd}
        onDragCancel={() => {
          reset()
          useUi.getState().clearRuns()
        }}
      >
        {children}
        {/* 浮层就是那张卡本身（同一个 TaskCard：原宽、完整的两行结构、同样的圆角），再加抬起的姿态：放大 + 倾斜 + 扩散阴影（见 tokens 的 lift-in / shadow-lift）。
            overlay：没有操作区、不可交互；被拒绝的落点把边框换成危险色。 */}
        <DragOverlay dropAnimation={null} style={{ width: 'auto', height: 'auto' }}>
          {ui.threadHead ? (
            <div
              data-slot="drag-overlay"
              data-thread-head=""
              style={{ width: Math.min(ui.slotWidth ?? 320, 320) }} // 一条主题头不需要整区那么宽：窄屏单列时整区宽的浮层会探出屏幕右边
              className="pointer-events-none flex max-w-[92vw] animate-lift-in cursor-grabbing items-center gap-2 rounded-task border border-task-line bg-task px-row-x py-2 text-sm font-semibold shadow-lift"
            >
              <ThreadDot thread={view.threadById.get(ui.threadHead.id)} />
              <span className="min-w-0 truncate">{ui.threadHead.label}</span>
              <span className="ml-auto flex-none text-xs font-normal text-dim">拖到另一个主题的前 / 后</span>
            </div>
          ) : ui.groupIds && activeTask ? (
            <div
              data-slot="drag-overlay"
              data-group=""
              style={{ width: ui.slotWidth }}
              className={cn('pointer-events-none relative max-w-[92vw] animate-lift-in cursor-grabbing pb-3.5', ui.target?.rejected && '[&_[data-slot=group-pile]]:ring-2 [&_[data-slot=group-pile]]:ring-danger')}
            >
              <GroupPile view={view} ids={ui.groupIds} label={ui.groupLabel ?? ''} />
            </div>
          ) : (
            activeTask && (
            <div
              data-slot="drag-overlay"
              style={{ width: ui.slotWidth }}
              className={cn('pointer-events-none max-w-[92vw] animate-lift-in cursor-grabbing rounded-task shadow-lift [&>[data-slot=task-card]]:my-0 [&>[data-slot=task-card]]:shadow-none', ui.target?.rejected && 'ring-2 ring-danger')}
            >
              <TaskCard task={activeTask} view={view} overlay />
            </div>
            )
          )}
        </DragOverlay>
      </DndContext>
    </DndUiContext.Provider>
  )
}
