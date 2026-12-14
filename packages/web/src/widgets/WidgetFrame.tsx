import type { ReactNode } from 'react'
import { Badge } from '@/components/ui/badge'
import type { WidgetConfig } from '@/domain/types'
import { cn } from '@/lib/utils'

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
        'mb-widget min-w-0 rounded-lg border border-line bg-panel',
        hero && 'border-brand/30 shadow-[inset_3px_0_0_var(--color-brand)]',
      )}
    >
      <header className="flex min-w-0 flex-wrap items-center gap-2 border-b border-line px-head-x py-head-y">
        <h2 className={cn('m-0 whitespace-nowrap text-sm font-semibold', hero && 'text-hero tracking-[0.2px]')}>{cfg.title}</h2>
        {count != null && <span className="rounded-pill bg-panel-2 px-1.5 text-xs text-dim">{count}</span>}
        {cfg.groupBy && <Badge variant="when">按{cfg.groupBy === 'thread' ? '主题' : cfg.groupBy}分组</Badge>}
        {filterLabel && <Badge variant="when">主题：{filterLabel}</Badge>}
        {sub && <span className="min-w-0 text-xs text-faint">{sub}</span>}
        {actions && <div className="ml-auto flex items-center gap-1.5">{actions}</div>}
      </header>
      {children}
    </section>
  )
}
