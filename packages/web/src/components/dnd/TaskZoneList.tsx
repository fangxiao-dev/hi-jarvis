/*
 * 「一个区里的任务列表」：今日 / 收件箱两个 widget 共用。分组（groupBy）、空态、拖拽区都在这一处，widget 里不再各写一遍。
 * 分组时每组一个区（组与组之间不能互拖，见 acceptsTask）；外面再包一层接住组缝里的放手。
 */
import type { ReactNode } from 'react'
import { DropZone, SortableTask } from './DropZone'
import { DraggableGroupHead } from './DraggableGroupHead'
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
  /** 空区里显示什么：一句话（小灰字），或者一整块自己的空态（今日的认领入口） */
  empty: ReactNode
}) {
  const groups = tasks.length ? groupTasks(tasks, view, groupBy) : null
  if (!groups) {
    const zone = { kind, doOn, scope }
    return (
      <DropZone zone={zone} ids={tasks.map((t) => t.id)} className="min-h-8">
        {tasks.length ? (
          tasks.map((t) => <SortableTask key={t.id} task={t} view={view} hide={hide} hero={hero} />)
        ) : (
          typeof empty === 'string' ? (
            // 空态文案按「 · 」拆成一行一小句：窄栏里从句与句之间换行，不会把一个词（「拖进来」）从中间劈开、也不会剩一个孤字
            <div className="py-2 text-xs text-faint">
              {empty.split(' · ').map((clause) => (
                <span key={clause} className="block">
                  {clause}
                </span>
              ))}
            </div>
          ) : (
            empty
          )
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
            <DraggableGroupHead group={g} view={view} zone={zone} />
            {g.list.map((t) => (
              <SortableTask key={t.id} task={t} view={view} hide={hide} hero={hero} />
            ))}
          </DropZone>
        )
      })}
    </DropZone>
  )
}
