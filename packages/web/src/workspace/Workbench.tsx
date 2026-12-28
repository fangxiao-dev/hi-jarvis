/*
 * workspace 配置渲染器。整个布局就是 config 这个纯数据：
 *   视口 ≥ effectiveBreakpoint（栏数 × 340px + 缝 + 页边距，上限 config.breakpoint）→ 每个 column 一条 grid 轨道，宽度 = spans[column.span]（fr 权重）
 *                       column.sticky = 常驻栏：钉在视口里，内容比视口高时自己滚（逾期栏就是这么放的）
 *   更窄            → 所有 column 拉直成一列（按 column.stackOrder，缺省按 column 顺序；再按 widget 顺序）；sticky 不生效
 * 没有任何 widget 的位置写在 CSS 里；grid-template-columns 是从配置算出来的内联样式。
 *
 * 专注态（ADR-0011）也是这一层的事，不是 widget 的事：根上的 data-focus 一开，
 *   · 宽屏 grid 换成 focusGridTemplate（收起的列轨道缩到 0，两个模板同构所以会过渡），中间列收窄居中到 680px；
 *   · 声明了 focus 的 widget（本周）所在的 Fold 用 grid-template-rows 0fr 平滑收起；
 *   · 顶部露出 FocusPills。
 * 全部是 CSS（group-data-[focus]/wb），widget 里没有任何 if (focus)。
 */
import { useEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode, type RefObject } from 'react'
import { DndLayer } from '@/components/dnd/DndLayer'
import { WIDGETS } from '@/widgets/registry'
import { useWidgetDrag } from './useWidgetDrag'
import { columnFolds, dragBoundary, focusGridTemplate, focusPills, gridTemplate, pxToWeights, effectiveBreakpoint, keyedWidgets, stackedWidgets, withColumnWidths } from './layout'
import { useFocusHotkey } from './useFocusHotkey'
import { FocusPills } from '@/components/FocusPills'
import type { WidgetConfig, WorkspaceConfig } from '@/domain/types'
import { useUi } from '@/data/uiStore'
import { resetColumnWidthsInWorkspace, setColumnWidths } from '@/data/workspace'
import { cn } from '@/lib/utils'

function useMinWidth(px: number): boolean {
  const query = `(min-width: ${px}px)`
  return useSyncExternalStore(
    (cb) => {
      const m = window.matchMedia(query)
      m.addEventListener('change', cb)
      return () => m.removeEventListener('change', cb)
    },
    () => window.matchMedia(query).matches,
  )
}

function Widget({ cfg }: { cfg: WidgetConfig }) {
  const def = WIDGETS[cfg.widget]
  if (!def) {
    return (
      <div className="mb-widget rounded-lg border border-danger/40 bg-panel px-head-x py-head-y text-sm text-danger">
        未知 widget：{cfg.widget}（没有在 widgets/registry.ts 登记）
      </div>
    )
  }
  const C = def.component
  return <C cfg={cfg} />
}

/**
 * 给每个 widget 套一层「可收起」的壳：专注态下声明了 focus 的 widget 高度走 0fr 动画、淡出、不可聚焦（visibility 延迟到动画末尾）。
 * 没声明 focus 的（今日）这层什么都不做。
 */
function Fold({ cfg, wkey, children }: { cfg: WidgetConfig; wkey?: string; children: ReactNode }) {
  return (
    <div
      data-fold={cfg.focus}
      data-wkey={wkey}
      className="grid grid-cols-[minmax(0,1fr)] grid-rows-[1fr] transition-[grid-template-rows,opacity,margin,visibility] duration-500 ease-out motion-reduce:transition-none group-data-[focus]/wb:data-[fold]:invisible group-data-[focus]/wb:data-[fold]:-mt-5 group-data-[focus]/wb:data-[fold]:grid-rows-[0fr] group-data-[focus]/wb:data-[fold]:opacity-0"
    >
      {/* min-w-0 + 上面的 minmax(0,1fr)：栏窄了，里面的 widget 就跟着窄，不许被卡片的最小内容宽撑出栏外（第十三轮：280px 的逾期栏曾被撑到 445px，栏里出横向滚动） */}
      <div className="min-h-0 min-w-0 group-data-[focus]/wb:in-data-[fold]:overflow-hidden">{children}</div>
    </div>
  )
}

/** 此刻 grid 各轨道的实际像素宽（取浏览器解析后的 grid-template-columns，比量列元素准：常驻栏有负外边距）。 */
const trackPx = (grid: HTMLElement | null): number[] => (grid ? getComputedStyle(grid).gridTemplateColumns.split(' ').map(parseFloat).filter((x) => Number.isFinite(x)) : [])

const KEY_STEP_PX = 16

/**
 * 两栏之间的分隔条（只在宽屏、非专注态存在）。它坐在 16px 的缝里，平时不可见，hover / 聚焦 / 拖动时显出一条细线。
 *   · 拖动：指针捕获 + 实时把两栏此消彼长（dragBoundary：总宽恒定、各栏不低于 COL_MIN_PX），松手才写 workspace.json（一次）。
 *   · 双击：恢复默认比例。键盘：Tab 聚焦后 ← → 每次 16px（Shift 64px）。拖动中按 Esc = 取消、回到拖动前的宽度。
 */
function ColumnResizer({ index, gridRef, onLive }: { index: number; gridRef: RefObject<HTMLDivElement | null>; onLive: (w: number[] | null) => void }) {
  const drag = useRef<{ x0: number; px: number[]; weights: number[] | null } | null>(null)
  const [active, setActive] = useState(false)

  // Esc 取消拖动：监听挂在 window 上（鼠标按下不会给分隔条键盘焦点，keydown 到不了它自己）
  const onEsc = useRef((e: globalThis.KeyboardEvent) => {
    if (e.key === 'Escape') cancelRef.current()
  })
  const cancelRef = useRef(() => {})
  const finish = () => {
    drag.current = null
    setActive(false)
    document.body.style.cursor = ''
    document.body.style.userSelect = ''
    window.removeEventListener('keydown', onEsc.current)
  }
  useEffect(() => () => finish(), [])

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return
    e.preventDefault() // 不让浏览器起文字选择；也因此不会给分隔条焦点（鼠标用户不该看到键盘焦点环）
    e.currentTarget.setPointerCapture(e.pointerId)
    window.addEventListener('keydown', onEsc.current)
    drag.current = { x0: e.clientX, px: trackPx(gridRef.current), weights: null }
    setActive(true)
    document.body.style.cursor = 'col-resize'
    document.body.style.userSelect = 'none'
  }
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current
    if (!d || d.px.length < 2) return
    d.weights = pxToWeights(dragBoundary(d.px, index, e.clientX - d.x0))
    onLive(d.weights)
  }
  const onPointerUp = () => {
    const w = drag.current?.weights
    finish()
    if (w) void setColumnWidths(w) // 乐观显示同步生效（同一次渲染里 live 清掉、配置已是新宽度），不会闪回
    onLive(null)
  }
  const cancel = () => {
    if (!drag.current) return
    finish()
    onLive(null)
  }
  cancelRef.current = cancel
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
    e.preventDefault()
    const px = trackPx(gridRef.current)
    if (px.length < 2) return
    void setColumnWidths(pxToWeights(dragBoundary(px, index, (e.key === 'ArrowLeft' ? -1 : 1) * (e.shiftKey ? 4 : 1) * KEY_STEP_PX)))
  }

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={index === 0 ? '调整栏宽：左栏与中栏之间' : '调整栏宽：中栏与右栏之间'}
      tabIndex={0}
      data-slot="col-resizer"
      data-active={active ? '' : undefined}
      title="拖动调整栏宽 · 双击恢复默认"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={cancel}
      onLostPointerCapture={cancel}
      onKeyDown={onKeyDown}
      onDoubleClick={() => void resetColumnWidthsInWorkspace()}
      // 16px = 两栏之间的缝，刚好盖住它、不吃任何一栏的内容；touch-none：触屏上不抢滚动（窄屏本来就没有它）
      className="group/rz pointer-events-auto relative z-10 -mr-4 w-4 cursor-col-resize touch-none justify-self-end outline-none"
    >
      <span
        aria-hidden
        className="absolute inset-y-1 left-1/2 w-px -translate-x-1/2 bg-line-2 opacity-0 transition-opacity duration-150 group-hover/rz:opacity-100 group-focus-visible/rz:bg-brand group-focus-visible/rz:opacity-100 group-data-[active]/rz:bg-brand/70 group-data-[active]/rz:opacity-100"
      />
    </div>
  )
}

export function Workbench({ config }: { config: WorkspaceConfig }) {
  const wide = useMinWidth(effectiveBreakpoint(config))
  const focus = useUi((s) => s.focus)
  const gridRef = useRef<HTMLDivElement>(null)
  // 拖动中的栏宽（权重）。只活在拖动期间；松手后 commit 的乐观值接手
  const [live, setLive] = useState<number[] | null>(null)
  const shown = live ? withColumnWidths(config, live) : config
  const keyed = keyedWidgets(config)
  useFocusHotkey()
  const widgetDrag = useWidgetDrag(wide && !focus, gridRef)

  return (
    <DndLayer>
      <div data-focus={focus ? '' : undefined} data-resizing={live ? '' : undefined} className="group/wb min-w-0">
        <FocusPills widgets={focusPills(config)} />
        {wide ? (
          // relative：分隔条的覆盖层铺在整个 grid 上。--cols 定义在这一层，grid 和覆盖层共用同一份模板 → 缝的位置天然对齐
          <div className="relative min-w-0" style={{ '--cols': gridTemplate(shown), '--cols-focus': focusGridTemplate(shown) } as CSSProperties}>
            <div
              ref={gridRef}
              data-layout="grid"
              onPointerDown={widgetDrag.onPointerDown}
              onKeyDown={widgetDrag.onKeyDown}
              className="grid min-w-0 [grid-template-columns:var(--cols)] items-start gap-x-4 transition-[grid-template-columns,column-gap] duration-500 ease-out group-data-[focus]/wb:[grid-template-columns:var(--cols-focus)] group-data-[focus]/wb:gap-x-0 group-data-[resizing]/wb:transition-none motion-reduce:transition-none"
            >
              {config.columns.map((col, ci) => (
                <div
                  key={ci}
                  data-col={col.span}
                  data-col-i={ci}
                  data-sticky={col.sticky ? '' : undefined}
                  data-fold={columnFolds(col) ? '' : undefined}
                  className={cn(
                    'w-full max-w-full min-w-0 justify-self-center transition-[max-width,opacity,visibility] duration-500 ease-out motion-reduce:transition-none',
                    // 专注态：留下的那一列收窄到 680px 居中；整列收起的列淡出（visibility 延迟到动画末尾 → 不可聚焦、不可点）
                    'group-data-[focus]/wb:data-[fold]:invisible group-data-[focus]/wb:data-[fold]:overflow-hidden group-data-[focus]/wb:data-[fold]:opacity-0 group-data-[focus]/wb:not-data-[fold]:max-w-[680px]',
                    // 常驻栏：自己滚、不跟页面走。top / 高度来自 token（--spacing-rail-top = 顶栏高度 + 页面上边距）；
                    // 左右各留 1 的内边距、再用负外边距抵掉，是为了让卡片的焦点环 / 拖拽高亮不被 overflow 裁掉。
                    col.sticky && 'sticky top-[var(--spacing-rail-top)] -mx-1 max-h-[calc(100dvh-var(--spacing-rail-top)-var(--spacing-page-y))] overflow-y-auto px-1 [scrollbar-width:thin]',
                  )}
                >
                  {keyed[ci].map(({ w, key }) => (
                    <Fold key={key} wkey={key} cfg={w}>
                      <Widget cfg={w} />
                    </Fold>
                  ))}
                </div>
              ))}
            </div>
            {/* 分隔条覆盖层：和 grid 同一份模板、同一个缝宽；自己不接指针（pointer-events-none），只有分隔条接。专注态收起时整层不存在 */}
            <div
              data-slot="col-resizers"
              className="pointer-events-none absolute inset-0 grid [grid-template-columns:var(--cols)] gap-x-4 transition-[grid-template-columns] duration-500 ease-out group-data-[focus]/wb:hidden group-data-[resizing]/wb:transition-none motion-reduce:transition-none"
            >
              {config.columns.slice(0, -1).map((_, i) => (
                <ColumnResizer key={i} index={i} gridRef={gridRef} onLive={setLive} />
              ))}
            </div>
          </div>
        ) : (
          <div data-layout="stack" className="min-w-0">
            {stackedWidgets(config).map((w, i) => (
              <Fold key={`${i}-${w.widget}`} cfg={w}>
                <Widget cfg={w} />
              </Fold>
            ))}
          </div>
        )}
      </div>
    </DndLayer>
  )
}
