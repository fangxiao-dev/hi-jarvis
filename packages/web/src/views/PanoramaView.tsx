/*
 * 全景：第三个页面级视图，用来俯瞰和拆解，不用来执行（CONTEXT.md）。
 *   分区   每个主题一个区，固定末尾一个「未分类」区（thread == null；不是 Thread 实体）
 *   拖拽   把顶层项拖到别的主题区 = 改 thread，整条下游链一起走（threadMovePlan → 一次 commit()，≥3 条进批量抽屉）
 *   展开   一次点击多露出一层：只看直接子项，不画整棵树
 *   新建   区底部「+ 新建」= 该主题下的一条顶层项（do_on 空、不进今日）；项上「+ 子项」= 继承主题的子项。隐藏的主题区没有入口
 *   勾完成 父项还有未完成子项时先问「一起完成 / 只完成这条」（父项不自动完成，也不悄悄放过）
 *   改期 / 删除  每行一个「改期」菜单（和工作台是同一个 RescheduleMenu，删除在菜单底部、可撤销）——任何消费端都不该拥有别人没有的能力（ADR-0009）。
 *               只补这两样，不把工作台整套操作组（放今天 / 主题 / 批量）搬过来：全景要的是呼吸感。
 * 没有位置——排布由 domain/panoLayout.ts 算出来（可换算法），本组件只画它给的排布。
 */
import { ChevronDown, ChevronRight, Plus } from 'lucide-react'
import { createContext, useContext, useId, useMemo, useState } from 'react'
import { descendantsOf } from '@itinerary/schema/browser'
import { AddRow } from '@/components/AddRow'
import { RescheduleMenu } from '@/components/RescheduleMenu'
import { ThreadDot, ThreadLabel } from '@/components/ThreadLabel'
import { ShowHiddenToggle } from '@/components/ShowHiddenToggle'
import { DndLayer } from '@/components/dnd/DndLayer'
import { DraggableTask, DropZone } from '@/components/dnd/DropZone'
import { TaskCard, type CardDnd } from '@/components/TaskCard'
import { ProgressChip } from '@/components/chips'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { EditableText } from '@/components/EditableTitle'
import { DraggableThreadHead } from '@/components/dnd/DraggableThreadHead'
import { useDndUi } from '@/components/dnd/context'
import { createSubItem, createTopLevel, renameThread } from '@/data/actions'
import { useQueryCtx, useView } from '@/data/hooks'
import { doOnHint, fmtDoOn } from '@/domain/doOn'
import { kidsOf, panoramaZones, type PanoZone } from '@/domain/panorama'
import { DEFAULT_PANO_LAYOUT } from '@/domain/panoLayout'
import { UNCAT } from '@/domain/queries'
import type { ZoneSpec } from '@/domain/dnd'
import type { Task } from '@/domain/types'
import type { View } from '@/domain/view'
import { plainTitle } from '@/lib/inlineMd'
import { THREAD_NAME_MAX } from '@/lib/nameLimit'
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
      <TaskCard
        task={task}
        view={view}
        dnd={dnd}
        compact
        slotName="pano-row"
        // 展开钮跟着进度走（▸ 0/2）：没有子项的行左边不留空位，标题紧挨着勾选圈，各行自然对齐
        lead={
          kids.length > 0 ? (
            <button
              type="button"
              aria-expanded={isOpen}
              aria-label={isOpen ? '收起子项' : `展开 ${kids.length} 条直接子项`}
              title={isOpen ? '收起（连同下面展开的层）' : `展开直接子项（${kids.length} 条）`}
              onClick={() => toggle(task.id)}
              className="flex flex-none items-center gap-0.5 rounded-md px-0.5 text-dim hover:text-fg focus-ring"
            >
              {isOpen ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
              <ProgressChip task={task} view={view} />
            </button>
          ) : null
        }
        meta={
          <>
            {!inZone && <ThreadLabel thread={th} />}
            {task.status === 'doing' && <Badge variant="doing">进行中</Badge>}
            {task.status === 'blocked' && <Badge variant="blocked">阻塞</Badge>}
            {task.do_on && !done && <Badge variant="when" title={doOnHint(task.do_on)}>{fmtDoOn(task.do_on)}</Badge>}
          </>
        }
        actions={
          <>
            {!done && <RescheduleMenu task={task} ghost />}
            <Button
              variant="ghost"
              size="xs"
              className="h-5 px-1.5 text-xs font-normal text-dim"
              title={`给「${plainTitle(task.title)}」新建一条子项`}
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
          </>
        }
      />
      {(isOpen || adding) && (
        <div className="ml-3.5 min-w-0 border-l border-line-2 pl-1.5">
          {isOpen && kids.map((k) => <Node key={k.id} task={k} zoneKey={zoneKey} />)}
          {adding && <AddRow label="新建子项" hint="没排期 · 继承主题 · 不进今日" onCreate={(t) => void createSubItem(task.id, t)} onClose={() => setAdding(false)} />}
        </div>
      )}
    </div>
  )
}

function Zone({ zone }: { zone: PanoZone }) {
  const { view, scope } = usePano()
  const [adding, setAdding] = useState(false)
  const title = zone.thread ? zone.thread.title : '未分类'
  const lifted = useDndUi().threadHead?.id === zone.key // 这个主题区正被整个拎起来换位置
  const spec: ZoneSpec = { kind: 'thread', doOn: null, scope, group: zone.thread ? zone.thread.id : null, label: `${title}${zone.thread ? '主题' : '区'}` }
  return (
    <section data-slot="pano-zone" data-thread={zone.key} data-hidden={zone.hidden ? '' : undefined} data-lifted={lifted ? '' : undefined} className={cn('min-w-0 rounded-lg border border-line border-t-2 bg-panel transition-opacity', zone.hidden && 'opacity-65', lifted && 'opacity-40')} style={{ borderTopColor: zone.thread ? zone.thread.color : 'var(--color-faint)' }}>
      <DropZone zone={spec} ids={[]} className="rounded-lg pb-1">
        {/* 主题区的头：名字单击就地改名（EditableText，和卡片标题同一套交互，纯文字、≤ 10 个字符）；整个头长按 = 拖动换主题次序。
            未分类不是主题实体（没有文件可改、没有 rank 可写）：名字是死的、头也不给把手，永远排最后。被隐藏的主题可以改名，但不给拖动把手。 */}
        {(() => {
          const head = (
            <>
              <ThreadDot thread={zone.thread} />
              <b className="min-w-0 text-sm font-semibold break-words" title={zone.thread ? undefined : '未分类 · 没有主题（不是一个主题分组）'}>
                {zone.thread ? (
                  <EditableText
                    value={zone.thread.title}
                    label="主题名"
                    inline={false}
                    maxChars={THREAD_NAME_MAX}
                    hint={`点一下改名（最多 ${THREAD_NAME_MAX} 个字）· 按住拖动换主题顺序`}
                    onSave={(next) => void renameThread(zone.thread!.id, next)}
                    className="-mx-1 rounded-sm px-1 hover:bg-muted focus:bg-muted"
                  />
                ) : (
                  title
                )}
              </b>
              <small className="text-xs text-faint">
                未完成 {zone.openCount}
                {zone.subCount ? ` · 子项 ${zone.subCount}` : ''}
              </small>
              {zone.hidden && <Badge variant="muted">已隐藏</Badge>}
            </>
          )
          const cls = 'flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 px-2.5 pt-2 pb-1'
          return zone.thread && !zone.hidden ? (
            <DraggableThreadHead thread={zone.thread} zone={spec} className={cls}>
              {head}
            </DraggableThreadHead>
          ) : (
            <header className={cls}>{head}</header>
          )
        })()}
        <div className="px-1.5 pb-1">
          {zone.top.map((t) => (
            <DraggableTask key={t.id} task={t} view={view} zone={spec} render={(dnd) => <Node task={t} zoneKey={zone.key} dnd={dnd} />} />
          ))}
          {!zone.top.length && <div className="px-1.5 py-2 text-xs text-faint">
              <span className="block">还没有条目</span>
              <span className="block">把别处的拖到这里，就改成这个主题</span>
            </div>}
          {zone.canCreate &&
            (adding ? (
              <AddRow label="新建顶层项" hint="没排期 · 进收件箱 · 不进今日" onCreate={(t) => void createTopLevel(t, zone.key)} onClose={() => setAdding(false)} />
            ) : (
              <div className="px-1 py-0.5">
                <Button variant="ghost" size="xs" className="h-5 gap-1 px-1.5 text-xs font-normal text-dim" title={`在「${title}」下新建一条顶层项（不排期，进收件箱）`} onClick={() => setAdding(true)}>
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
            <span className="min-w-0 text-xs text-faint">俯瞰和拆解 · 可以：勾完成 · 拖条目到别的主题区（改主题）· 点主题名改名 · 按住主题头拖到别的主题前后（换顺序）· 展开看直接子项 · + 子项 · 改期 / 删除。</span>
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
