/*
 * 整个工作台共用一个 DndContext（所以能跨 widget 拖：收件箱 → 今日、逾期 → 今日、今日 → 本周的某一天）。
 * 这里只做「指针 / 键盘 → 目标」的翻译；目标是什么意思（改哪些字段、rank 取多少）在 domain/dnd.ts 的 planDrop，
 * 写入走 commit()——和勾完成、改期是同一个入口，toast 和撤销免费继承（AGENTS.md 约定 2）。
 *
 * 传感器：
 *   PointerSensor + distance 6px —— 不到 6px 的移动仍是点击（点复选框、按钮不会变成拖拽）。
 *   KeyboardSensor —— 抓手是个可聚焦的按钮：Space 拿起、方向键移动、Space 放下、Esc 取消。
 * 触屏：抓手 touch-action:none，其余地方照常滚动。所以拖拽只能从抓手起手（卡片其余部分不挂监听）。
 *
 * 跨周（挂历）：拖着任务悬停在「上一周 / 下一周」按钮上（NavDrop）NAV_FIRST_MS 后自动翻周，仍悬停则每 NAV_REPEAT_MS 再翻一周。
 * 翻周会让被拖的那张卡**卸载**（它的 id 带着原来那一格的日期），dnd-kit 此后给的 active.data 是空的——
 * 所以被拖的是谁在 onDragStart 记进 dragItem，之后一律经 itemOf() 取，不直接读 active.data.current。
 * 过去的格子仍只收已完成的：拖未完成项过去 → 格子变红 + 写明原因，放手时 toast（不是默默掉回去）。
 *
 * 不做「拖的时候别的卡让位」：卡片不动，用一条插入线 + 区高亮表示落点。因为落点可能在另一个 widget 里，
 * 而数据（recs）在落下之前不变——让位动画要么只对同区有效，要么要在拖动中改数据，两者都不值得。
 */
import {
  closestCenter,
  DndContext,
  DragOverlay,
  KeyboardSensor,
  MeasuringStrategy,
  PointerSensor,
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
import { useRef, useState, type ReactNode } from 'react'
import { toast } from 'sonner'
import { DndUiContext, type DndData, type DndUi, type ItemData } from './context'
import { ThreadDot } from '@/components/ThreadLabel'
import { commit } from '@/data/commit'
import { getDisplayedView } from '@/data/syncStore'
import { useUi } from '@/data/uiStore'
import { useView } from '@/data/hooks'
import { acceptsTask, pastRejection, planDrop, zoneId, zoneLabel, type ZoneSpec } from '@/domain/dnd'
import { getToday } from '@/lib/clock'
import { cn } from '@/lib/utils'

/** 悬停在翻周按钮上多久翻第一周 / 之后每隔多久再翻一周（见 onDragMove 里的说明） */
export const NAV_FIRST_MS = 500
export const NAV_REPEAT_MS = 800

const dataOf = (c: { data: { current?: unknown } }) => c.data.current as DndData | undefined

/** 正在被拖的那一项。翻周会卸载源卡，之后 dnd-kit 的 active.data 变空，所以起手时记下来。 */
let dragItem: ItemData | null = null
const itemOf = (active: Active): ItemData | undefined => {
  const d = active.data.current as ItemData | undefined
  return d?.type === 'item' ? d : (dragItem ?? undefined)
}

/** 这个落点收不收当前拖的任务。collision 和键盘都先过这一关：不收的区既不高亮也不会成为 over。 */
function accepted(active: Active, c: DroppableContainer): boolean {
  const a = itemOf(active)
  const d = dataOf(c)
  if (!a || !d) return false
  if (d.type === 'run' || d.type === 'nav') return true
  const task = getDisplayedView().taskById.get(a.taskId)
  return !!task && acceptsTask(task, d.zone, a.zone, getToday())
}

const sameBase = (a: ZoneSpec, b: ZoneSpec) => a.scope === b.scope && a.kind === b.kind && a.doOn === b.doOn

/** 指针下面那个因「过去的格子只收已完成」而不收当前任务的格子（只管这一种拒绝：别的拒绝不需要解释）。 */
function rejectedHit(args: Parameters<CollisionDetection>[0]) {
  const a = itemOf(args.active)
  const task = a && getDisplayedView().taskById.get(a.taskId)
  if (!task) return null
  const zones = args.droppableContainers.filter((c) => {
    const d = dataOf(c)
    return d?.type === 'zone' && !!pastRejection(task, d.zone, getToday())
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
function placeOf(active: Active, activatorEvent: Event | null, over: Over): 'before' | 'after' {
  const r = active.rect.current
  const t = r.translated
  const ini = r.initial
  if (!t || !ini) return 'after'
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
}
function resolve(active: Active, activatorEvent: Event | null, over: Over | null): Resolved | null {
  const a = itemOf(active)
  const d = over ? dataOf(over) : undefined
  if (!a || !over || !d) return null
  if (d.type === 'run') return { runKey: d.key, overId: null, place: 'after' }
  if (d.type === 'nav') return { navDir: d.dir, overId: null, place: 'after' }
  if (d.type === 'item') {
    if (d.taskId === a.taskId) return null // 悬停在自己（或同一任务在别处的另一份）上：不动
    return { zone: d.zone, overId: d.taskId, place: placeOf(active, activatorEvent, over), itemId: String(over.id) }
  }
  const task = getDisplayedView().taskById.get(a.taskId)
  const rejected = task ? pastRejection(task, d.zone, getToday()) : null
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
const titleOf = (a: Active) => getDisplayedView().taskById.get(itemOf(a)?.taskId ?? '')?.title ?? ''

export function DndLayer({ children, onNavigate }: { children: ReactNode; /** 拖着任务悬停在翻周按钮上时调用（挂历传；其它视图没有翻周按钮） */ onNavigate?: (dir: -1 | 1) => void }) {
  const view = useView()
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter }),
  )
  const [ui, setUi] = useState<DndUi>({ activeTaskId: null, target: null })
  const runTimer = useRef<{ key: string; t: ReturnType<typeof setTimeout> } | null>(null)
  const navRef = useRef(onNavigate)
  navRef.current = onNavigate // 定时器触发时要拿**最新一次渲染**的翻周函数（翻完一周后 week 已经变了）

  const stopRunTimer = () => {
    if (runTimer.current) clearTimeout(runTimer.current.t)
    runTimer.current = null
  }
  const reset = () => {
    dragItem = null
    stopRunTimer()
    setUi({ activeTaskId: null, target: null })
  }

  const onDragStart = (e: DragStartEvent) => {
    dragItem = e.active.data.current as ItemData
    setUi({ activeTaskId: dragItem.taskId, target: null })
  }

  // onDragMove 里的 over 有一拍延迟（键盘只动一下就停了，没有下一次 move 来补）：over 变化的 onDragOver 也要刷新落点
  const onDragMove = (e: DragMoveEvent | DragOverEvent) => {
    const r = resolve(e.active, e.activatorEvent, e.over)
    const next: DndUi['target'] = r
      ? { zoneId: r.zone ? zoneId(r.zone) : null, itemId: r.itemId ?? null, place: r.itemId ? r.place : null, runKey: r.runKey ?? null, navDir: r.navDir ?? null, rejected: r.rejected ?? null }
      : null
    setUi((cur) => {
      const a = cur.target
      const same = a === next || (a && next && a.zoneId === next.zoneId && a.itemId === next.itemId && a.place === next.place && a.runKey === next.runKey && a.navDir === next.navDir && a.rejected === next.rejected)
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
      const title = getDisplayedView().taskById.get(a.taskId)?.title
      toast.error('没有改动 · 放不进去', { description: `「${title ?? ''}」还没完成。${r.rejected}` })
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
    const task = getDisplayedView().taskById.get(a.taskId)
    if (r.zone && task && acceptsTask(task, r.zone, a.zone, getToday())) {
      const plan = planDrop(getDisplayedView(), a.taskId, { zone: r.zone, overId: r.overId, place: r.place })
      if (plan) void commit({ items: plan.items, label: plan.label })
      else if (r.zone.kind === 'thread') toast('没有改动 · 已经在这个主题') // 全景：落回原区。不替用户把散落在别处的子项再拉回来
    }
    useUi.getState().clearRuns() // 落下之后重新折叠空日（落到的那天已经不空了）
  }

  const activeTask = ui.activeTaskId ? view.taskById.get(ui.activeTaskId) : undefined
  const activeThread = activeTask?.thread ? view.threadById.get(activeTask.thread) : undefined

  return (
    <DndUiContext.Provider value={ui}>
      <DndContext
        sensors={sensors}
        collisionDetection={collisionDetection}
        measuring={{ droppable: { strategy: MeasuringStrategy.Always } }}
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
        {/* 预览是一个紧凑的标题条，不是整张卡的复制：源卡可能有 700px 宽，拖到窄的侧栏上会盖住一大片 */}
        <DragOverlay dropAnimation={null} style={{ width: 'auto', height: 'auto' }}>
          {activeTask && (
            <div className={cn('flex w-max max-w-[min(24rem,90vw)] min-w-0 items-center gap-cluster rounded-md border bg-panel-2 px-row-x py-row-y text-base shadow-lg shadow-black/50', ui.target?.rejected ? 'border-danger' : 'border-brand/60')}>
              <ThreadDot thread={activeThread} />
              <span className="min-w-0 truncate">{activeTask.title}</span>
            </div>
          )}
        </DragOverlay>
      </DndContext>
    </DndUiContext.Provider>
  )
}
