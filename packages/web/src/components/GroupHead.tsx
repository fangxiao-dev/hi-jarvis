/* 分组头：按维度渲染。新增可分组维度 = 这里登记一项，TodayList 不用动。 */
import type { ReactNode } from 'react'
import { ThreadLabel } from './ThreadLabel'
import type { Group } from '@/domain/dims'
import type { GroupBy } from '@/domain/types'
import type { View } from '@/domain/view'

const HEAD: Record<GroupBy, (key: string | null, v: View) => ReactNode> = {
  thread: (key, v) => <ThreadLabel thread={key ? v.threadById.get(key) : null} />,
}

export function GroupHead({ group, view }: { group: Group; view: View }) {
  return (
    <div className="flex items-baseline gap-2 px-row-x pt-1 text-xs text-dim">
      {HEAD[group.dim](group.key, view)}
      <span>{group.list.length} 项</span>
    </div>
  )
}
