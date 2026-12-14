/*
 * 「一个区里的任务列表」：今日 / 收件箱 / 待定三个 widget 共用。分组（groupBy）、空态、拖拽区都在这一处，widget 里不再各写一遍。
 * 分组时每组一个区（组与组之间不能互拖，见 acceptsTask）；外面再包一层接住组缝里的放手。
 */
import { DropZone, SortableTask } from './DropZone'
import { GroupHead } from '@/components/GroupHead'
import type { HideDims } from '@/domain/dims'
import { groupTasks } from '@/domain/dims'
import type { ZoneKind } from '@/domain/dnd'
import type { GroupBy, Task } from '@/domain/types'
import type { View } from '@/domain/view'

export function TaskZoneList({
  scope,
  kind,
  doOn,
  tasks,
  groupBy,
  view,
  hide,
  hero,
  empty,
}: {
  scope: string
  kind: ZoneKind
  doOn: string | null
  tasks: Task[]
  groupBy: GroupBy | undefined
  view: View
  hide: HideDims
  hero?: boolean
  empty: string
}) {
  const groups = tasks.length ? groupTasks(tasks, view, groupBy) : null
  if (!groups) {
    const zone = { kind, doOn, scope }
    return (
      <DropZone zone={zone} ids={tasks.map((t) => t.id)} className="min-h-8">
        {tasks.length ? (
          tasks.map((t) => <SortableTask key={t.id} task={t} view={view} hide={hide} hero={hero} />)
        ) : (
          <div className="px-row-x py-2 text-xs text-faint">{empty}</div>
        )}
      </DropZone>
    )
  }
  return (
    <DropZone wrapper zone={{ kind, doOn, scope }} ids={[]}>
      {groups.map((g) => {
        const zone = { kind, doOn, scope, group: g.key }
        return (
          <DropZone key={`${g.dim}:${g.key}`} zone={zone} ids={g.list.map((t) => t.id)} className="border-line not-first:border-t">
            <GroupHead group={g} view={view} />
            {g.list.map((t) => (
              <SortableTask key={t.id} task={t} view={view} hide={hide} hero={hero} />
            ))}
          </DropZone>
        )
      })}
    </DropZone>
  )
}
