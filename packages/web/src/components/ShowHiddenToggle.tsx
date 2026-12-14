import { Switch } from '@/components/ui/switch'
import { useUi } from '@/data/uiStore'

/** 「显示已隐藏」（CONTEXT.md「搁置」一节）：把隐藏主题的任务 / 事件带回所有视图。纯 UI 状态，不写任何数据。 */
export function ShowHiddenToggle() {
  const on = useUi((s) => s.showHidden)
  const set = useUi((s) => s.setShowHidden)
  return (
    <label className="flex cursor-pointer items-center gap-1.5 text-xs whitespace-nowrap text-dim">
      <Switch size="sm" checked={on} onCheckedChange={set} aria-label="显示已隐藏的主题" />
      显示已隐藏
    </label>
  )
}
