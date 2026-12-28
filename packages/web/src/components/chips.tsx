import type { ReactNode } from 'react'
import { Badge } from '@/components/ui/badge'
import { daysBetween, md } from '@/domain/dates'
import { getToday } from '@/lib/clock'
import { cn } from '@/lib/utils'
import type { Task } from '@/domain/types'
import type { View } from '@/domain/view'

export function DueChip({ task }: { task: Task }) {
  if (!task.due || task.status === 'done') return null
  const d = daysBetween(getToday(), task.due)
  return <Badge variant={d <= 0 ? 'now' : d <= 3 ? 'soon' : 'muted'}>{d === 0 ? 'due 今天' : `due ${md(task.due)}`}</Badge>
}

/** 父项进度 2/5：只数直接子项，不跨层汇总（链，不是树）。 */
export function ProgressChip({ task, view }: { task: Task; view: View }) {
  const kids = view.childrenOf.get(task.id)
  if (!kids?.length) return null
  const done = kids.filter((k) => k.status === 'done').length
  return <Badge variant={done === kids.length ? 'ok' : 'muted'}>{`${done}/${kids.length}`}</Badge>
}

/**
 * 「N 项」的唯一写法：只有数字的胶囊。全站同级模块（今日待办 / 本周待办 / 收件箱 / 逾期 / 分组头）共用这一个，
 * 不再有 `逾期 7 项`（纯文字）、`0 项待办`（带字胶囊）、`0`（纯数字胶囊）三种并存。
 * 为什么是纯数字：标题已经说了在数什么（「收件箱」「逾期」），「项 / 待办」是复读，且窄屏上更省地方。
 * 读屏时补一个看不见的「项」，所以信息没少。tone=warn 给逾期（和它的橙色标题同色，压迫感是故意的，ADR-0003）。
 */
export function CountPill({ n, tone = 'default', className }: { n: ReactNode; tone?: 'default' | 'warn'; className?: string }) {
  return (
    <span
      data-slot="count-pill"
      className={cn('inline-flex flex-none items-center rounded-pill px-1.5 text-xs tabular-nums', tone === 'warn' ? 'bg-warn/15 font-semibold text-warn' : 'bg-panel-2 text-dim', className)}
    >
      {n}
      <span className="sr-only"> 项</span>
    </span>
  )
}
