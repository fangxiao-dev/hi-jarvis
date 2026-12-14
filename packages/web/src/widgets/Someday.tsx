/*
 * Someday（待定）= 安全网（CONTEXT.md）：没完成（todo / doing / blocked）、没排期（do_on 为空）、而且当前范围内没有别处能看见的任务。
 * 和收件箱同样是「do_on 为空」，靠 status 区分——收件箱 = 还没看过；待定 = 看过了、没排期。
 * 拖进来 = 清空 do_on（并把 inbox / 从日程退回的 doing 等写成 todo；已在待定里的 blocked / doing 只是换顺序，status 不动）。
 */
import { useId } from 'react'
import { filterLabelOf } from './filterLabel'
import { WidgetFrame } from './WidgetFrame'
import type { WidgetProps } from './types'
import { TaskZoneList } from '@/components/dnd/TaskZoneList'
import { HiddenHint } from '@/components/HiddenHint'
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
      sub={
        <>
          没排期的都在这 · 拖进来 = 清空 do_on
          <HiddenHint count={hiddenN} />
        </>
      }
    >
      <div className="p-body">
        <TaskZoneList scope={scope} kind="someday" doOn={null} tasks={list} groupBy={cfg.groupBy} view={view} hide={ctxDims(cfg)} empty="待定是空的 · 卡片「改期 ▾ → later」或拖到这里" />
      </div>
    </WidgetFrame>
  )
}
