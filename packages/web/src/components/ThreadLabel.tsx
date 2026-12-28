import { cn } from '@/lib/utils'
import type { Thread } from '@/domain/types'

/** 主题色点。颜色来自 Thread.color（数据里显式指定的色值），不是 domain 推出来的。 */
export function ThreadDot({ thread, className }: { thread: Thread | null | undefined; className?: string }) {
  return (
    <span
      aria-hidden
      className={cn('inline-block size-1.5 shrink-0 rounded-pill', !thread && 'border border-faint bg-transparent', className)}
      style={thread ? { background: thread.color } : undefined}
    />
  )
}

/** 色点 + 名称。thread 为空 = 「未分类」（不是 Thread 实体，是查询 thread == null）。 */
export function ThreadLabel({ thread, className }: { thread: Thread | null | undefined; className?: string }) {
  return (
    <span
      className={cn('inline-flex max-w-[11em] min-w-0 items-center gap-1 text-2xs', thread ? 'text-dim' : 'text-faint', className)}
      title={thread ? thread.title : '未分类 · 没有主题'}
    >
      <ThreadDot thread={thread} />
      <span className="min-w-0 truncate">{thread ? thread.title : '未分类'}</span>
    </span>
  )
}
