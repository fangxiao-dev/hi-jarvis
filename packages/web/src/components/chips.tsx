import { Badge } from '@/components/ui/badge'
import { daysBetween, md } from '@/domain/dates'
import { getToday } from '@/lib/clock'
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
