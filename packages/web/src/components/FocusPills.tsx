/*
 * 专注态顶部的两枚极弱化胶囊：只有「名字 + 数字」（逾期 7 / 收件箱 6）。
 * ADR-0011：**不给天数**——「最早卡了 N 天」只出现在排期态的逾期标题行。点胶囊 = 回排期态。
 * 胶囊是哪些 widget、数字怎么算，来自配置（widget.focus === 'pill'）和 registry 的 count——这里没有写死逾期 / 收件箱。
 */
import { useQueryCtx, useView } from '@/data/hooks'
import { useUi } from '@/data/uiStore'
import type { WidgetConfig } from '@/domain/types'
import { WIDGETS } from '@/widgets/registry'

function Pill({ cfg }: { cfg: WidgetConfig }) {
  const view = useView()
  const q = useQueryCtx(cfg)
  const n = WIDGETS[cfg.widget]?.count?.(view, q)
  return (
    <button
      type="button"
      data-slot="focus-pill"
      data-widget-pill={cfg.widget}
      title="回到排期态 (F)"
      onClick={() => useUi.getState().setFocus(false)}
      className="rounded-pill bg-hover px-3 py-0.5 text-xs whitespace-nowrap text-dim tabular-nums transition-colors hover:text-fg focus-ring"
    >
      {cfg.title}
      {n != null && ` ${n}`}
    </button>
  )
}

export function FocusPills({ widgets }: { widgets: WidgetConfig[] }) {
  if (!widgets.length) return null
  return (
    <div
      data-slot="focus-pills"
      className="invisible grid grid-rows-[0fr] opacity-0 transition-[grid-template-rows,opacity,margin,visibility] duration-500 ease-out motion-reduce:transition-none group-data-[focus]/wb:visible group-data-[focus]/wb:mb-4 group-data-[focus]/wb:grid-rows-[1fr] group-data-[focus]/wb:opacity-100"
    >
      <div className="flex min-h-0 justify-center gap-2 overflow-hidden">
        {widgets.map((w, i) => (
          <Pill key={`${i}-${w.widget}`} cfg={w} />
        ))}
      </div>
    </div>
  )
}
