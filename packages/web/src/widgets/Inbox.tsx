/*
 * Inbox（收件箱）= 安全网（CONTEXT.md「收件箱是安全网」，ADR-0013）：没完成（todo / doing / blocked）、没排期（do_on 为空）、
 * 而且当前范围内没有别处能看见的任务。任务进来时必须带着一个决定——要么排了期，要么明确「先放着」（do_on 空）；这张卡接住后者。
 * 拖进来 = 清空 do_on（从日程退回的 doing 等写成 todo；已在这里的 blocked / doing 只是换顺序，status 不动）。区内可拖动排序（rank）。
 */
import { useId } from 'react'
import { filterLabelOf } from './filterLabel'
import { WidgetFrame } from './WidgetFrame'
import type { WidgetProps } from './types'
import { TaskZoneList } from '@/components/dnd/TaskZoneList'
import { HiddenHint } from '@/components/HiddenHint'
import { useQueryCtx, useView } from '@/data/hooks'
import { ctxDims } from '@/domain/dims'
import { hiddenCount, inboxTasks } from '@/domain/queries'
import { thisWeek } from '@/lib/clock'

export function Inbox({ cfg }: WidgetProps) {
  const scope = useId()
  const view = useView()
  const q = useQueryCtx(cfg)
  const list = inboxTasks(view, q)
  const hiddenN = hiddenCount(view, q, 'inbox', thisWeek())
  const filterLabel = filterLabelOf(view, cfg)
  return (
    <WidgetFrame
      cfg={cfg}
      count={list.length}
      filterLabel={filterLabel}
      sub={hiddenN > 0 ? <HiddenHint count={hiddenN} /> : undefined}
    >
      <div className="p-body">
        <TaskZoneList scope={scope} kind="inbox" doOn={null} tasks={list} groupBy={cfg.groupBy} view={view} hide={ctxDims(cfg)} empty="收件箱是空的 · 按 Ctrl K 随手记一条" />
      </div>
    </WidgetFrame>
  )
}
