import { ChevronDown } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { dropTask, moveTask, weekDemote } from '@/data/actions'
import { addDays, md, wdName } from '@/domain/dates'
import { getToday } from '@/lib/clock'
import type { Task } from '@/domain/types'

/**
 * 改期。每一项都只是 moveTask → commit，没有自己的撤销/提示逻辑。
 * 本轮没有「指定日期」：需要日期选择器（shadcn calendar），留到阶段 4。
 */
export function RescheduleMenu({ task }: { task: Task }) {
  const tm = addDays(getToday(), 1)
  const wk = weekDemote()
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="xs" className="h-5 px-1.5 text-xs text-dim" title="改期：明天 / 降到本周 / later">
          改期 <ChevronDown />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        <DropdownMenuLabel className="truncate">改期 · {task.title}</DropdownMenuLabel>
        <DropdownMenuItem disabled={task.do_on === tm} onSelect={() => void moveTask(task.id, 'tomorrow')}>
          <span className="flex-1">明天</span>
          <span className="text-xs text-faint">
            {md(tm)} {wdName(tm)}
          </span>
        </DropdownMenuItem>
        <DropdownMenuItem disabled={task.do_on === wk.to} onSelect={() => void moveTask(task.id, 'week')}>
          <span className="flex-1">{wk.label}</span>
          <span className="text-xs text-faint">降精度 → {wk.to.slice(5)}</span>
        </DropdownMenuItem>
        <DropdownMenuItem disabled={!task.do_on && task.status === 'todo'} onSelect={() => void moveTask(task.id, 'later')}>
          <span className="flex-1">later</span>
          <span className="text-xs text-faint">清空 do_on · 进「待定」</span>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem variant="destructive" onSelect={() => void dropTask(task.id)}>
          <span className="flex-1">删除</span>
          <span className="text-xs text-faint">移入 _trash · 可撤销</span>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
