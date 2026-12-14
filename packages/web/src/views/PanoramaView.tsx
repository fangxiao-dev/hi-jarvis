/*
 * 全景：第三个页面级视图，用来俯瞰和拆解，不用来执行（CONTEXT.md）。
 *   分区   每个主题一个区，固定末尾一个「未分类」区（thread == null；不是 Thread 实体）
 *   拖拽   把顶层项拖到别的主题区 = 改 thread，整条下游链一起走（threadMovePlan → 一次 commit()，≥3 条进批量抽屉）
 *   展开   一次点击多露出一层：只看直接子项，不画整棵树
 *   新建   区底部「+ 新建」= 该主题下的一条顶层项（do_on 空、不进今日）；项上「+ 子项」= 继承主题的子项。隐藏的主题区没有入口
 *   勾完成 父项还有未完成子项时先问「一起完成 / 只完成这条」（父项不自动完成，也不悄悄放过）
 * 没有的：改期、删除（回工作台）；也没有位置——排布由 domain/panoLayout.ts 算出来（可换算法），本组件只画它给的排布。
 */
import { ChevronDown, ChevronRight, GripVertical, Plus } from 'lucide-react'
import { createContext, useContext, useId, useMemo, useState, type KeyboardEvent } from 'react'
import { descendantsOf } from '@itinerary/schema/browser'
import { ThreadDot, ThreadLabel } from '@/components/ThreadLabel'
import { ShowHiddenToggle } from '@/components/ShowHiddenToggle'
import { DoneCheck } from '@/components/DoneCheck'
import { DndLayer } from '@/components/dnd/DndLayer'
import { DraggableTask, DropZone } from '@/components/dnd/DropZone'
import type { CardDnd } from '@/components/TaskCard'
import { ProgressChip } from '@/components/chips'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { createSubItem, createTopLevel } from '@/data/actions'
import { useQueryCtx, useView } from '@/data/hooks'
import { fmtDoOn } from '@/domain/doOn'
import { kidsOf, panoramaZones, type PanoZone } from '@/domain/panorama'
import { DEFAULT_PANO_LAYOUT } from '@/domain/panoLayout'
import { UNCAT } from '@/domain/queries'
import type { ZoneSpec } from '@/domain/dnd'
import type { Task } from '@/domain/types'
import type { View } from '@/domain/view'
import { cn } from '@/lib/utils'

interface Ctx {
  view: View
  scope: string
  /** 展开了的任务 id。只是视图状态，从不写到任务上 */
  open: ReadonlySet<string>
  toggle(id: string): void
  expand(id: string): void
}
const PanoCtx = createContext<Ctx | null>(null)
const usePano = () => {
  const c = useContext(PanoCtx)
  if (!c) throw new Error('必须在 PanoramaView 里')
  return c
}

/** 一行输入（新建顶层项 / 子项）：回车创建并留在输入框里（拆解通常连着加好几条），Esc 关。 */
function AddRow({ label, hint, onCreate, onClose }: { label: string; hint: string; onCreate(title: string): void; onClose(): void }) {
  const [v, setV] = useState('')
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
      e.preventDefault()
      const t = v.trim()
      if (!t) return
      onCreate(t)
      setV('')
    } else if (e.key === 'Escape') {
      e.stopPropagation()
      onClose()
    }
  }
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 px-1.5 py-1">
      <Input autoFocus value={v} onChange={(e) => setV(e.target.value)} onKeyDown={onKey} maxLength={200} aria-label={label} placeholder={`${label}，回车创建 · Esc 取消`} className="h-6 min-w-0 flex-[1_1_10em] px-2 text-sm" />
      <span className="min-w-0 text-2xs text-faint">{hint}</span>
    </div>
  )
}

function Node({ task, zoneKey, dnd }: { task: Task; zoneKey: string; dnd?: CardDnd }) {
  const { view, open, toggle, expand } = usePano()
  const [adding, setAdding] = useState(false)
  const kids = kidsOf(view, task.id)
  const isOpen = open.has(task.id)
  const done = task.status === 'done'
  const th = task.thread ? view.threadById.get(task.thread) : undefined
  const inZone = (th ? th.id : UNCAT) === zoneKey
  return (
    <div data-slot="pano-node" data-id={task.id} className="min-w-0">
      <div
        ref={dnd?.setNodeRef}
        className={cn('my-px flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5 rounded-sm border border-transparent px-1 py-row-y hover:border-line hover:bg-hover', done && 'opacity-75', dnd?.isDragging && 'opacity-35')}
      >
        {dnd ? (
          <button
            type="button"
            {...dnd.handle}
            data-slot="drag-handle"
            aria-label={`拖动「${task.title}」到别的主题`}
            title="拖到别的主题区 = 改主题（整条下游链一起走）。键盘：空格拿起，方向键移动，空格放下"
            className="-ml-0.5 flex-none cursor-grab touch-none rounded-xs p-0.5 text-faint hover:text-fg focus-visible:text-fg active:cursor-grabbing"
          >
            <GripVertical className="size-3.5" />
          </button>
        ) : (
          <span className="w-[18px] flex-none" aria-hidden />
        )}
        <DoneCheck task={task} view={view} className="flex-none" />
        {kids.length ? (
          <button
            type="button"
            aria-expanded={isOpen}
            aria-label={isOpen ? '收起子项' : `展开 ${kids.length} 条直接子项`}
            title={isOpen ? '收起（连同下面展开的层）' : `展开直接子项（${kids.length} 条）`}
            onClick={() => toggle(task.id)}
            className="flex-none rounded-xs p-0.5 text-dim hover:bg-panel-2 hover:text-fg"
          >
            {isOpen ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
          </button>
        ) : (
          <span className="w-[18px] flex-none text-center text-line-2" aria-hidden>
            ·
          </span>
        )}
        <span className={cn('min-w-0 flex-[1_1_8em] leading-snug break-words', done && 'text-faint line-through')}>{task.title}</span>
        {!inZone && <ThreadLabel thread={th} />}
        {task.status === 'doing' && <Badge variant="doing">进行中</Badge>}
        {task.status === 'blocked' && <Badge variant="blocked">阻塞</Badge>}
        {task.do_on && !done && <Badge variant="when" title={`已认领 do_on ${task.do_on}`}>{fmtDoOn(task.do_on)}</Badge>}
        <ProgressChip task={task} view={view} />
        <Button
          variant="ghost"
          size="xs"
          className="ml-auto h-5 px-1.5 text-xs font-normal text-dim"
          title={`给「${task.title}」新建一条子项`}
          onClick={() => {
            if (adding) setAdding(false)
            else {
              expand(task.id)
              setAdding(true)
            }
          }}
        >
          + 子项
        </Button>
      </div>
      {(isOpen || adding) && (
        <div className="ml-3.5 min-w-0 border-l border-line-2 pl-1.5">
          {isOpen && kids.map((k) => <Node key={k.id} task={k} zoneKey={zoneKey} />)}
          {adding && <AddRow label="新建子项" hint="do_on 空 · 继承主题 · 不进今日" onCreate={(t) => void createSubItem(task.id, t)} onClose={() => setAdding(false)} />}
        </div>
      )}
    </div>
  )
}

function Zone({ zone }: { zone: PanoZone }) {
  const { view, scope } = usePano()
  const [adding, setAdding] = useState(false)
  const title = zone.thread ? zone.thread.title : '未分类'
  const spec: ZoneSpec = { kind: 'thread', doOn: null, scope, group: zone.thread ? zone.thread.id : null, label: `${title}${zone.thread ? '主题' : '区'}` }
  return (
    <section data-slot="pano-zone" data-thread={zone.key} data-hidden={zone.hidden ? '' : undefined} className={cn('min-w-0 rounded-lg border border-line border-t-2 bg-panel', zone.hidden && 'opacity-65')} style={{ borderTopColor: zone.thread ? zone.thread.color : 'var(--color-faint)' }}>
      <DropZone zone={spec} ids={[]} className="rounded-lg pb-1">
        <header className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 px-2.5 pt-2 pb-1">
          <ThreadDot thread={zone.thread} />
          <b className="min-w-0 text-sm font-semibold break-words" title={zone.thread ? zone.thread.title : '未分类 · 没有主题（不是一个 Thread）'}>
            {title}
          </b>
          <small className="text-xs text-faint">
            未完成 {zone.openCount}
            {zone.subCount ? ` · 子项 ${zone.subCount}` : ''}
          </small>
          {zone.inboxCount > 0 && <small className="text-xs text-faint">· 收件箱 {zone.inboxCount} 条还没分拣，不在全景里</small>}
          {zone.hidden && <Badge variant="muted">已隐藏</Badge>}
        </header>
        <div className="px-1.5 pb-1">
          {zone.top.map((t) => (
            <DraggableTask key={t.id} task={t} view={view} zone={spec} render={(dnd) => <Node task={t} zoneKey={zone.key} dnd={dnd} />} />
          ))}
          {!zone.top.length && <div className="px-1.5 py-2 text-xs text-faint">空 · 把别处的条目拖到这里 = 改成这个主题</div>}
          {zone.canCreate &&
            (adding ? (
              <AddRow label="新建顶层项" hint="do_on 空 · 进待定 · 不进今日" onCreate={(t) => void createTopLevel(t, zone.key)} onClose={() => setAdding(false)} />
            ) : (
              <div className="px-1 py-0.5">
                <Button variant="ghost" size="xs" className="h-5 gap-1 px-1.5 text-xs font-normal text-dim" title={`在「${title}」下新建一条顶层项（不排期，进待定）`} onClick={() => setAdding(true)}>
                  <Plus className="size-3" /> 新建
                </Button>
              </div>
            ))}
        </div>
      </DropZone>
    </section>
  )
}

export function PanoramaView() {
  const scope = useId()
  const view = useView()
  const q = useQueryCtx()
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set())
  const ctx = useMemo<Ctx>(
    () => ({
      view,
      scope,
      open,
      expand: (id) => setOpen((s) => (s.has(id) ? s : new Set(s).add(id))),
      // 收起一项，也忘掉它下面展开过的层：再展开又只多一层
      toggle: (id) =>
        setOpen((s) => {
          const n = new Set(s)
          if (n.has(id)) {
            n.delete(id)
            for (const d of descendantsOf(view.tasks, id)) n.delete(d.id)
          } else n.add(id)
          return n
        }),
    }),
    [view, scope, open],
  )
  const zones = panoramaZones(view, q)
  const arr = DEFAULT_PANO_LAYOUT.arrange(zones)

  return (
    <DndLayer>
      <PanoCtx.Provider value={ctx}>
        <div data-view="panorama" className="min-w-0">
          <div className="mb-2.5 flex min-w-0 flex-wrap items-baseline gap-x-2.5 gap-y-1">
            <h1 className="m-0 text-hero font-semibold whitespace-nowrap">全景</h1>
            <span className="min-w-0 text-xs text-faint">俯瞰和拆解 · 可以：勾完成 · 拖条目到别的主题区（改主题）· 展开看直接子项 · + 子项。改期、删除请回工作台。</span>
            <span className="ml-auto">
              <ShowHiddenToggle />
            </span>
          </div>
          <div data-slot="pano-layout" data-layout={DEFAULT_PANO_LAYOUT.id} style={arr.containerStyle} className={cn('min-w-0', arr.containerClassName)}>
            {arr.cells.map((c) => (
              <div key={c.zone.key} style={c.style} className={cn('min-w-0', c.className)}>
                <Zone zone={c.zone} />
              </div>
            ))}
          </div>
        </div>
      </PanoCtx.Provider>
    </DndLayer>
  )
}
