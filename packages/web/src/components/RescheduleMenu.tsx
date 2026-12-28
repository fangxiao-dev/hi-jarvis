import { ChevronDown } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { DropdownMenuItem, DropdownMenuSeparator } from '@/components/ui/dropdown-menu'
import { ScheduleMenu } from '@/components/ScheduleMenu'
import { dropTask, moveTask, moveTaskToDate } from '@/data/actions'
import { plainTitle } from '@/lib/inlineMd'
import type { Task } from '@/domain/types'

/**
 * 改期。选项、文案、日历、键盘行为都是共用的 ScheduleMenu（新建面板的日期选择器也是它）；这里只管「卡片上的」那部分：
 * 触发按钮、每一项落成 moveTask / moveTaskToDate → commit（没有自己的撤销/提示逻辑），以及后面追加的「以后再说」「删除」。
 * 「删除」留在这里（已裁定，见 docs/ux-backlog.md）。
 */
export function RescheduleMenu({ task, ghost }: { task: Task; /** 全景里用：去掉边框，和「+ 子项」同一档轻量 */ ghost?: boolean }) {
  return (
    <ScheduleMenu
      doOn={task.do_on}
      onDay={(date) => void moveTaskToDate(task.id, date)}
      onWeek={(kind) => void moveTask(task.id, kind)}
      calendarLabel={`把「${plainTitle(task.title)}」改到哪一天`}
      trigger={
        <Button variant={ghost ? 'ghost' : 'outline'} size="xs" className={ghost ? 'h-5 px-1.5 text-xs font-normal text-dim' : 'h-5 px-1.5 text-xs text-dim'} title="改期：明天 / 选日期 / 放入本周 / 下周 / 以后再说">
          改期 <ChevronDown />
        </Button>
      }
    >
      <DropdownMenuItem disabled={!task.do_on && task.status === 'todo'} onSelect={() => void moveTask(task.id, 'later')}>
        <span className="flex-1">以后再说</span>
        <span className="text-xs text-faint">不排日期 · 进「收件箱」</span>
      </DropdownMenuItem>
      <DropdownMenuSeparator />
      <DropdownMenuItem variant="destructive" onSelect={() => void dropTask(task.id)}>
        <span className="flex-1">删除</span>
        <span className="text-xs text-faint">可撤销</span>
      </DropdownMenuItem>
    </ScheduleMenu>
  )
}
