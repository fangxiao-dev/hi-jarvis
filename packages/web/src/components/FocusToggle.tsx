/*
 * 专注模式开关（ADR-0011）：放在「今日」卡片右上角。图标的切换走 CSS（工作台根上的 data-focus），按钮只负责「翻转」。
 * 专注态是纯 UI 状态（data/uiStore 的 focus），不持久化。快捷键 F 在 workspace/Workbench 里挂。
 */
import { Maximize2, Minimize2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useUi } from '@/data/uiStore'

export function FocusToggle() {
  const focus = useUi((s) => s.focus)
  const setFocus = useUi((s) => s.setFocus)
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button variant="ghost" size="icon-xs" className="text-faint hover:text-fg" aria-label="专注模式 (F)" aria-pressed={focus} onClick={() => setFocus(!focus)}>
          <Maximize2 className="group-data-[focus]/wb:hidden" />
          <Minimize2 className="hidden group-data-[focus]/wb:block" />
        </Button>
      </TooltipTrigger>
      <TooltipContent>专注模式 (F)</TooltipContent>
    </Tooltip>
  )
}
