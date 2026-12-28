/*
 * 完成圆圈——工作台的 TaskCard 和全景的行**共用这一个**（CONTEXT.md「父项不自动完成」：勾完成时若还有未完成的直接子项，先问，不悄悄放过）。
 *   没有未完成子项 → 不弹窗，直接完成（toggleDone）
 *   有            → 弹「一起完成 / 只完成这条」：一起完成 = batchComplete → 一次 commit()，一次撤销全部回滚；只完成这条 = 子项一个字节都不动
 *   已完成        → 点它是重开，不拦
 * 别在别处再写一份这个判断。
 */
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Popover, PopoverAnchor, PopoverContent } from '@/components/ui/popover'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { batchComplete, toggleDone } from '@/data/actions'
import { openKidsOf } from '@/domain/panorama'
import type { Task } from '@/domain/types'
import type { View } from '@/domain/view'
import { cn } from '@/lib/utils'
import { plainTitle } from '@/lib/inlineMd'

export function DoneCheck({ task, view, tip, className }: { task: Task; view: View; /** 悬停提示（工作台有，全景没有） */ tip?: boolean; className?: string }) {
  const [asking, setAsking] = useState(false)
  const done = task.status === 'done'
  const openKids = openKidsOf(view, task.id)
  const box = (
    <Checkbox
      checked={done}
      onCheckedChange={() => (!done && openKids.length ? setAsking(true) : void toggleDone(task.id))}
      aria-label={done ? '重开' : '完成'}
      className={cn('rounded-pill border-2 border-line-2 data-[state=checked]:border-ok data-[state=checked]:bg-ok hover:border-ok', className)}
    />
  )
  return (
    <Popover open={asking} onOpenChange={setAsking}>
      {tip ? (
        <Tooltip>
          <TooltipTrigger asChild>
            <PopoverAnchor asChild>{box}</PopoverAnchor>
          </TooltipTrigger>
          <TooltipContent>{done ? '已完成 · 点击重开' : '点击完成'}</TooltipContent>
        </Tooltip>
      ) : (
        <PopoverAnchor asChild>{box}</PopoverAnchor>
      )}
      <PopoverContent align="start" className="w-60 gap-2 p-2">
        <div className="text-xs text-warn">还有 {openKids.length} 条子项未完成</div>
        <Button
          size="xs"
          variant="outline"
          className="justify-start"
          onClick={() => {
            setAsking(false)
            void batchComplete([task.id, ...openKids.map((k) => k.id)], `一起完成「${plainTitle(task.title)}」+ ${openKids.length} 条直接子项 → done`)
          }}
        >
          一起完成 <span className="ml-auto text-faint">共 {openKids.length + 1} 条</span>
        </Button>
        <Button
          size="xs"
          variant="outline"
          className="justify-start"
          onClick={() => {
            setAsking(false)
            void toggleDone(task.id)
          }}
        >
          只完成这条 <span className="ml-auto text-faint">子项不动</span>
        </Button>
      </PopoverContent>
    </Popover>
  )
}
