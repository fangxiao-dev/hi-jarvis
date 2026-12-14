import { Button } from '@/components/ui/button'
import { useView } from '@/data/hooks'
import { useUi } from '@/data/uiStore'

/**
 * 工作台 widget 标题行里的「N 条在已隐藏主题里」——**可点**：点了 = 打开「显示已隐藏」（和挂历 / 全景里的那个开关是同一个全局状态）。
 * 打开之后条数会归零、提示会消失，所以开着的时候换成「收起」，否则在工作台里点开了就关不掉。
 * 为什么不在工作台再放一个开关：工作台是执行区，标题行已经挤；提示本来就出现在「有东西被藏了」的地方，点它是最短路径。
 */
export function HiddenHint({ count }: { count: number }) {
  const on = useUi((s) => s.showHidden)
  const set = useUi((s) => s.setShowHidden)
  const view = useView()
  if (on) {
    if (!view.threads.some((t) => t.state === 'hidden')) return null
    return (
      <>
        {' · '}
        <Button type="button" variant="link" size="xs" className="h-auto min-w-0 px-0 text-xs whitespace-normal" onClick={() => set(false)} data-testid="hidden-hint">
          已显示隐藏主题 · 点此收起
        </Button>
      </>
    )
  }
  if (!count) return null
  return (
    <>
      {' · '}
      <Button type="button" variant="link" size="xs" className="h-auto min-w-0 px-0 text-xs whitespace-normal" onClick={() => set(true)} data-testid="hidden-hint">
        {count} 条在已隐藏主题里 · 点此显示
      </Button>
    </>
  )
}
