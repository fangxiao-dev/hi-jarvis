import type { ReactNode } from 'react'
import { CountPill } from '@/components/chips'
import { Badge } from '@/components/ui/badge'
import type { WidgetConfig } from '@/domain/types'
import { cn } from '@/lib/utils'

/**
 * 「标题可以长按拖动」的标记，所有 widget 的标题行共用（useWidgetDrag 靠 data-widget-head 认标题）。
 * 自己画外框、不走 WidgetFrame 的 widget（逾期）把这两个展开到自己的标题行上，别另写一份。
 */
export const WIDGET_HEAD_PROPS = {
  'data-widget-head': '',
  tabIndex: 0,
  title: '长按标题拖动，调整这张卡的位置（键盘：Shift+Alt+方向键）',
} as const
export const WIDGET_HEAD_CLASS =
  'rounded-xs outline-none select-none focus-visible:ring-1 focus-visible:ring-brand/50 group-has-[[data-layout=grid]]/wb:cursor-grab group-has-[[data-layout=grid]]/wb:touch-none'

/** 所有 widget 共用的外框：标题、计数、「按主题分组」/「主题：xxx」徽标、右侧操作槽。 */
export function WidgetFrame({
  cfg,
  hero,
  sub,
  count,
  actions,
  filterLabel,
  children,
}: {
  cfg: WidgetConfig
  hero?: boolean
  sub?: ReactNode
  count?: ReactNode
  actions?: ReactNode
  filterLabel?: string | null
  children: ReactNode
}) {
  return (
    <section
      data-widget={cfg.widget}
      className={cn(
        'mb-widget min-w-0 scroll-mt-20 rounded-card bg-panel p-card shadow-card',
        hero && 'p-card-hero',
      )}
    >
      {/* 标题行：左 = 名称 + 紧贴的浅灰计数（所有栏同一种写法，基线对齐）；右 = 徽标 / 提示 / 操作，整体垂直居中 */}
      <header {...WIDGET_HEAD_PROPS} className={cn('flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1', WIDGET_HEAD_CLASS)}>
        <div className="flex min-w-0 items-baseline gap-2.5">
          <h2 className={cn('m-0 whitespace-nowrap text-title font-semibold tracking-tight', hero && 'text-display font-bold tracking-[-0.035em]')}>{cfg.title}</h2>
          {count != null && <CountPill n={count} className={cn('bg-transparent px-0 text-[length:var(--text-title)] leading-none font-light text-faint', hero && 'text-[length:var(--text-display)] font-extralight')} />}
        </div>
        <div className="ml-auto flex min-w-0 items-center gap-1.5">
          {filterLabel && <Badge variant="when">主题：{filterLabel}</Badge>}
          {sub && <span className="min-w-0 text-xs text-faint">{sub}</span>}
          {actions}
        </div>
      </header>
      {children}
    </section>
  )
}
