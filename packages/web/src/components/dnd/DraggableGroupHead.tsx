/*
 * 可抓的分组头：抓住它长按 = 把整组任务一起拖走（落点规则和单条一样，见 domain/dnd.ts 的 planGroupDrop）。
 *
 * 把手只有分组头这一行：组里的卡片仍是各自的把手，单条长按拖动照常。起手判定走和卡片同一个 mayStartDrag（sensors.ts）：
 * 头上的按钮 / 链接等不起手，短按（< 200ms）只是一次点击，什么都不发生。
 * 只挂鼠标 / 触屏监听，不挂键盘（KeyboardSensor 的整组行走没做——键盘用户逐条挪）。
 *
 * 不给把手的情况：空组（没有任务可拖）、逾期区（根本不用这个组件：逾期必须逐条认领，见 ADR-0003 / ADR-0011 的「不提供批量」）。
 */
import { useDraggable } from '@dnd-kit/core'
import type { ItemData } from './context'
import { GroupHead, groupName } from '@/components/GroupHead'
import type { Group } from '@/domain/dims'
import { zoneId, type ZoneSpec } from '@/domain/dnd'
import type { View } from '@/domain/view'
import { cn } from '@/lib/utils'

export function DraggableGroupHead({ group, view, zone }: { group: Group; view: View; zone: ZoneSpec }) {
  const ids = group.list.map((t) => t.id)
  const label = groupName(group, view)
  const data: ItemData = { type: 'item', taskId: ids[0] ?? '', zone, groupIds: ids, groupLabel: label }
  const { setNodeRef, listeners, isDragging } = useDraggable({ id: `group:${zoneId(zone)}`, data, disabled: ids.length === 0 })
  if (ids.length === 0) return <GroupHead group={group} view={view} />
  const { onKeyDown: _keyboard, ...pointer } = listeners ?? {}
  void _keyboard
  return (
    <div
      ref={setNodeRef}
      data-group-head=""
      data-dragging={isDragging ? '' : undefined}
      title={`按住拖动整组（${ids.length} 条）`}
      className={cn('cursor-grab rounded-sm', isDragging && 'opacity-60')}
      {...pointer}
    >
      <GroupHead group={group} view={view} />
    </div>
  )
}
