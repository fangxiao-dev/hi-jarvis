/* 分组头：按维度渲染。新增可分组维度 = 这里登记一项，TodayList 不用动。 */
import type { ReactNode } from 'react'
import { CountPill } from './chips'
import { ThreadLabel } from './ThreadLabel'
import type { Group } from '@/domain/dims'
import type { GroupBy } from '@/domain/types'
import type { View } from '@/domain/view'

const HEAD: Record<GroupBy, (key: string | null, v: View) => ReactNode> = {
  thread: (key, v) => <ThreadLabel thread={key ? v.threadById.get(key) : null} />,
}

/** 组名的纯文字（toast / 拖动浮层 / 屏幕阅读器用）。和 HEAD 一样按维度登记。 */
const NAME: Record<GroupBy, (key: string | null, v: View) => string> = {
  thread: (key, v) => (key ? (v.threadById.get(key)?.title ?? key) : '未分类'),
}
export const groupName = (g: Group, v: View) => NAME[g.dim](g.key, v)

export function GroupHead({ group, view }: { group: Group; view: View }) {
  return (
    <div className="flex items-baseline gap-2 pt-1 text-xs text-dim">
      {HEAD[group.dim](group.key, view)}
      <CountPill n={group.list.length} />
    </div>
  )
}
