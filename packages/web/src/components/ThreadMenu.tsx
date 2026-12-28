import { ChevronDown } from 'lucide-react'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Button } from '@/components/ui/button'
import { ThreadDot, ThreadLabel } from './ThreadLabel'
import { setThread } from '@/data/actions'
import { UNCAT } from '@/domain/queries'
import type { Task } from '@/domain/types'
import type { View } from '@/domain/view'
import { plainTitle } from '@/lib/inlineMd'

/**
 * 主题的选项列表：每个 active 主题 + 未分类，当前那项置灰并标「当前」。卡片上的换主题（ThreadMenu）和新建面板的主题选择器共用它。
 * current / onPick 的 key：主题 id，或 UNCAT（= 无分类）。
 */
export function ThreadMenuItems({ view, current, onPick }: { view: View; current: string; onPick: (key: string) => void }) {
  const active = view.threads.filter((t) => t.state === 'active')
  return (
    <>
      {active.map((t) => (
        <DropdownMenuItem key={t.id} disabled={t.id === current} onSelect={() => onPick(t.id)}>
          <ThreadDot thread={t} />
          <span className="flex-1 truncate">{t.title}</span>
          {t.id === current && <span className="text-xs text-faint">当前</span>}
        </DropdownMenuItem>
      ))}
      <DropdownMenuItem disabled={current === UNCAT} onSelect={() => onPick(UNCAT)}>
        <ThreadDot thread={null} />
        <span className="flex-1">未分类</span>
        {current === UNCAT && <span className="text-xs text-faint">当前</span>}
      </DropdownMenuItem>
    </>
  )
}

/** 换主题。菜单/定位/键盘导航/Esc 全是 Radix（shadcn dropdown-menu）的，这里只管内容。 */
export function ThreadMenu({ task, view, variant }: { task: Task; view: View; variant: 'tag' | 'button' }) {
  const cur = task.thread && view.threadById.has(task.thread) ? task.thread : UNCAT
  const th = view.threadById.get(task.thread ?? '')
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        {variant === 'tag' ? (
          <button type="button" title={`${th?.title ?? '未分类'} · 点击换主题`} className="focus-ring relative -mx-1.5 flex flex-none items-center rounded-md px-1.5 py-0 after:absolute after:inset-x-0 after:-inset-y-1 after:content-[''] hover:text-fg">
            <ThreadLabel thread={th} />
          </button>
        ) : (
          <Button variant="outline" size="xs" className="h-5 px-1.5 text-xs text-dim" title="换主题">
            主题 <ChevronDown />
          </Button>
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-52">
        <DropdownMenuLabel className="truncate">换主题 · {plainTitle(task.title)}</DropdownMenuLabel>
        <ThreadMenuItems view={view} current={cur} onPick={(key) => void setThread(task.id, key)} />
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
