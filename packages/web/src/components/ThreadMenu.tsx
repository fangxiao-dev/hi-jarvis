import { ChevronDown } from 'lucide-react'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Button } from '@/components/ui/button'
import { ThreadDot, ThreadLabel } from './ThreadLabel'
import { setThread } from '@/data/actions'
import { UNCAT } from '@/domain/queries'
import type { Task } from '@/domain/types'
import type { View } from '@/domain/view'

/** 换主题。菜单/定位/键盘导航/Esc 全是 Radix（shadcn dropdown-menu）的，这里只管内容。 */
export function ThreadMenu({ task, view, variant }: { task: Task; view: View; variant: 'tag' | 'button' }) {
  const cur = task.thread && view.threadById.has(task.thread) ? task.thread : UNCAT
  const th = view.threadById.get(task.thread ?? '')
  const active = view.threads.filter((t) => t.state === 'active')
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        {variant === 'tag' ? (
          <button type="button" title={`${th?.title ?? '未分类'} · 点击换主题`} className="-mx-1 flex-none rounded-xs border border-transparent px-1 hover:border-brand hover:text-fg">
            <ThreadLabel thread={th} />
          </button>
        ) : (
          <Button variant="outline" size="xs" className="h-5 px-1.5 text-xs text-dim" title="换主题">
            主题 <ChevronDown />
          </Button>
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-52">
        <DropdownMenuLabel className="truncate">换主题 · {task.title}</DropdownMenuLabel>
        {active.map((t) => (
          <DropdownMenuItem key={t.id} disabled={t.id === cur} onSelect={() => void setThread(task.id, t.id)}>
            <ThreadDot thread={t} />
            <span className="flex-1 truncate">{t.title}</span>
            {t.id === cur && <span className="text-xs text-faint">当前</span>}
          </DropdownMenuItem>
        ))}
        <DropdownMenuItem disabled={cur === UNCAT} onSelect={() => void setThread(task.id, UNCAT)}>
          <ThreadDot thread={null} />
          <span className="flex-1">未分类</span>
          {cur === UNCAT && <span className="text-xs text-faint">当前</span>}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
