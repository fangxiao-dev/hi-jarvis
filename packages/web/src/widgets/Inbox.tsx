/*
 * Inbox（收件箱）：status == inbox（CONTEXT.md）。没有 Inbox 实体，这就是一条查询。
 * 只收 status:inbox 的任务——分诊过的东西不会被拖回来（acceptsTask）。区内可拖动排序（rank）。
 */
import { useId } from 'react'
import { filterLabelOf } from './filterLabel'
import { WidgetFrame } from './WidgetFrame'
import type { WidgetProps } from './types'
import { TaskZoneList } from '@/components/dnd/TaskZoneList'
import { weekDemote } from '@/data/actions'
import { useQueryCtx, useView } from '@/data/hooks'
import { ctxDims } from '@/domain/dims'
import { inboxTasks } from '@/domain/queries'

export function Inbox({ cfg }: WidgetProps) {
  const scope = useId()
  const view = useView()
  const q = useQueryCtx(cfg)
  const list = inboxTasks(view, q)
  const filterLabel = filterLabelOf(view, cfg)
  return (
    <WidgetFrame cfg={cfg} count={list.length} filterLabel={filterLabel} sub={`只有标题 · 拖到今天/${weekDemote().label} = 分诊`}>
      <div className="p-body">
        <TaskZoneList scope={scope} kind="inbox" doOn={null} tasks={list} groupBy={cfg.groupBy} view={view} hide={ctxDims(cfg)} empty="收件箱是空的 · Ctrl K 输入标题即可捕获" />
      </div>
    </WidgetFrame>
  )
}
