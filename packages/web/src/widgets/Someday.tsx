/*
 * Someday（待定）：status == todo 且 do_on 为空（CONTEXT.md）。和收件箱同样是「do_on 为空」，靠 status 区分——
 * 收件箱 = 还没看过；待定 = 看过了、想做、但现在不排期。拖进来 = 清空 do_on（并把 inbox / doing 等写成 todo）。
 */
import { useId } from 'react'
import { filterLabelOf } from './filterLabel'
import { WidgetFrame } from './WidgetFrame'
import type { WidgetProps } from './types'
import { TaskZoneList } from '@/components/dnd/TaskZoneList'
import { useQueryCtx, useView } from '@/data/hooks'
import { ctxDims } from '@/domain/dims'
import { hiddenCount, somedayTasks } from '@/domain/queries'
import { thisWeek } from '@/lib/clock'

export function Someday({ cfg }: WidgetProps) {
  const scope = useId()
  const view = useView()
  const q = useQueryCtx(cfg)
  const list = somedayTasks(view, q)
  const hiddenN = hiddenCount(view, q, 'someday', thisWeek())
  const filterLabel = filterLabelOf(view, cfg)
  return (
    <WidgetFrame
      cfg={cfg}
      count={list.length}
      filterLabel={filterLabel}
      sub={`看过了 · 想做但不排期 · 拖进来 = 清空 do_on${hiddenN ? ` · ${hiddenN} 条在已隐藏主题里` : ''}`}
    >
      <div className="p-body">
        <TaskZoneList scope={scope} kind="someday" doOn={null} tasks={list} groupBy={cfg.groupBy} view={view} hide={ctxDims(cfg)} empty="待定是空的 · 卡片「改期 ▾ → later」或拖到这里" />
      </div>
    </WidgetFrame>
  )
}
