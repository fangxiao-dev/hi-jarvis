/*
 * workspace 配置渲染器。整个布局就是 config 这个纯数据：
 *   视口 ≥ breakpoint → 每个 column 一条 grid 轨道，宽度 = spans[column.span]（fr 权重）
 *   更窄            → 所有 column 拉直成一列（先 column 顺序，再 widget 顺序）
 * 没有任何 widget 的位置写在 CSS 里；grid-template-columns 是从配置算出来的内联样式。
 */
import { useSyncExternalStore } from 'react'
import { DndLayer } from '@/components/dnd/DndLayer'
import { WIDGETS } from '@/widgets/registry'
import type { WidgetConfig, WorkspaceConfig } from '@/domain/types'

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

export function Workbench({ config }: { config: WorkspaceConfig }) {
  const wide = useMinWidth(config.breakpoint)

  if (!wide) {
    return (
      <DndLayer>
        <div data-layout="stack" className="min-w-0">
          {config.columns.flatMap((col, ci) => col.widgets.map((w, wi) => <Widget key={`${ci}-${wi}-${w.widget}`} cfg={w} />))}
        </div>
      </DndLayer>
    )
  }
  return (
    <DndLayer>
    <div
      data-layout="grid"
      className="grid min-w-0 items-start gap-x-4"
      style={{ gridTemplateColumns: config.columns.map((c) => `minmax(0, ${config.spans[c.span] ?? 1}fr)`).join(' ') }}
    >
      {config.columns.map((col, ci) => (
        <div key={ci} data-col={col.span} className="min-w-0">
          {col.widgets.map((w, wi) => (
            <Widget key={`${wi}-${w.widget}`} cfg={w} />
          ))}
        </div>
      ))}
    </div>
    </DndLayer>
  )
}
