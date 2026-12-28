/*
 * 今日为空时的认领入口（空态不能是一个空框）。从逾期和收件箱各透出几条，每条一个「放今天」。
 * 只是 moveTask(id,'today')——和卡片上的快捷按钮同一条写入路径（commit，可撤销）。
 * 没有「全部放今天」：逾期必须逐条认领（ADR-0003，批量永久否决）。
 * 副标题那句短提示同时承担 ADR-0003 的说明：逾期不会自己顺延过来。
 */
import { EmptyDayArt } from '@/components/EmptyArt'
import { InlineTitle } from '@/components/InlineTitle'
import { Button } from '@/components/ui/button'
import { moveTask } from '@/data/actions'
import { useQueryCtx, useView } from '@/data/hooks'
import { overdueDays } from '@/domain/doOn'
import { inboxTasks, overdueTasks } from '@/domain/queries'
import type { Task, WidgetConfig } from '@/domain/types'
import { getToday } from '@/lib/clock'

const PICK = 2

export function TodayClaim({ cfg }: { cfg: WidgetConfig }) {
  const view = useView()
  const q = useQueryCtx(cfg)
  const today = getToday()
  const overdue = overdueTasks(view, q)
  const picks: { t: Task; src: 'od' | 'inbox' }[] = [
    ...overdue.slice(0, PICK).map((t) => ({ t, src: 'od' as const })),
    ...inboxTasks(view, q)
      .filter((t) => t.title.length < 40)
      .slice(0, PICK)
      .map((t) => ({ t, src: 'inbox' as const })),
  ]
  return (
    <div data-slot="today-claim" className="mt-2">
      <div className="flex min-w-0 flex-col items-center gap-1 px-head-x pt-1 pb-1 text-center">
        <EmptyDayArt />
        <p className="m-0 text-sm font-medium text-fg">今天还什么都没排</p>
        <p className="m-0 text-xs text-faint">{overdue.length ? '旧账不会自己过来，认领一条' : '去收件箱挑一条'}</p>
      </div>
      {picks.length > 0 && (
        <div className="mt-5">
          <h4 className="m-0 mb-2.5 text-xs font-semibold tracking-wider text-dim">从这里开始 · 各挑了几条</h4>
          <ul className="m-0 list-none p-0">
            {picks.map(({ t, src }) => (
              <li key={t.id} data-slot="claim-row" className="mb-2 flex items-center gap-3 rounded-xl border border-line bg-task py-3 pr-3.5 pl-4">
                <div className="min-w-0 flex-1">
                  <p className="m-0 text-base font-medium break-words"><InlineTitle text={t.title} /></p>
                  <p className="mt-0.5 mb-0 text-xs text-faint">{src === 'od' ? `逾期 ${overdueDays(t, today)} 天` : '收件箱'}</p>
                </div>
                <Button type="button" variant="ghost" size="xs" className="h-6 flex-none rounded-pill bg-brand-soft px-3 text-brand hover:bg-brand hover:text-primary-foreground" onClick={() => void moveTask(t.id, 'today')}>
                  放今天
                </Button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}
