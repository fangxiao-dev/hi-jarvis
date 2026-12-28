/* 顶栏的主题切换。两个图标都渲染，哪个可见由 CSS（dark: 变体 = [data-theme=dark]）决定——组件不知道当前主题。 */
import { Moon, Sun } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { toggleTheme } from '@/lib/theme'

export function ThemeToggle() {
  return (
    <Button variant="ghost" size="icon-xs" className="text-dim max-[900px]:size-8" aria-label="切换浅色 / 深色" title="切换浅色 / 深色" onClick={toggleTheme}>
      <Moon className="dark:hidden" />
      <Sun className="hidden dark:block" />
    </Button>
  )
}
