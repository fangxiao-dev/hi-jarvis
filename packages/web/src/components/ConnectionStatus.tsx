import { adapter } from '@/data'
import { useConn, DOWN_AFTER_MS, type ConnPhase } from '@/data/connStore'
import { POLL_MS } from '@/data/sync'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'

/*
 * 顶栏的连接状态。以前这里是写死的 adapter.kind（"live"），不是连接状态——服务停了页面照旧、全程没有任何提示。
 * 现在是一个小圆点 + 一个词，细节放 hover / 键盘聚焦的说明里：断线期间数据其实不会丢（重连会整体重拉快照），
 * 过度报警反而让人学会忽视它，所以不弹窗、不做大红框。
 */
const LOOK: Record<ConnPhase, { label: string; dot: string; text: string; pulse?: boolean }> = {
  connected: { label: '已连接', dot: 'bg-ok', text: 'text-faint' },
  connecting: { label: '连接中', dot: 'bg-faint', text: 'text-faint', pulse: true },
  reconnecting: { label: '重连中', dot: 'bg-warn', text: 'text-warn', pulse: true },
  down: { label: '已断开 · 轮询', dot: 'bg-danger', text: 'text-danger' },
}

const hhmm = (ms: number) => new Date(ms).toTimeString().slice(0, 5)

function explain(phase: ConnPhase, since: number | null, gaveUp: boolean): string {
  const sec = Math.round(POLL_MS / 1000)
  switch (phase) {
    case 'connected':
      return '实时通道已连接：文件在 Obsidian 里一保存，这里立刻更新。'
    case 'connecting':
      return '正在连接实时通道…'
    case 'reconnecting':
      return `和服务的连接断了${since ? `（${hhmm(since)} 起）` : ''}，正在自动重连。现在看到的是断线前的数据；恢复后会自动重新同步，断线期间磁盘上的改动不会丢。`
    case 'down':
      return `${gaveUp ? '多次重连失败，已停止自动重连（切回这个标签页或刷新页面会再试）。' : `实时通道已断开超过 ${Math.round(DOWN_AFTER_MS / 1000)} 秒，仍在自动重连。`}页面现在只每 ${sec} 秒轮询一次（后台标签页连轮询也暂停），看到的可能不是最新的；服务恢复后会自动重新同步，磁盘上的改动不会丢。这期间你在页面上做的改动可能写不进去。`
  }
}

export function ConnectionStatus() {
  const phase = useConn((s) => s.phase)
  const since = useConn((s) => s.troubleSince)
  const gaveUp = useConn((s) => s.sse === 'gaveUp')

  if (adapter.kind === 'mock') return <small className="ml-1.5 text-xs font-normal text-faint">mock 数据</small>

  const look = LOOK[phase]
  const text = explain(phase, since, gaveUp)
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span
          role="status"
          tabIndex={0}
          aria-label={`连接状态：${look.label}。${text}`}
          data-testid="conn-status"
          data-phase={phase}
          className={cn('ml-1.5 inline-flex cursor-default items-center gap-1 rounded-sm align-middle max-[480px]:-my-2 max-[480px]:py-2 text-xs font-normal outline-none focus-visible:ring-1 focus-visible:ring-ring', look.text)}
        >
          <span className={cn('size-1.5 rounded-full', look.dot, look.pulse && 'animate-pulse')} aria-hidden />
          {/* 手机宽度（<480）连接正常时只留圆点（文字在 aria-label / 悬停说明里）；一旦不正常，文字照常显示——断线必须看得见 */}
          <span className={phase === 'connected' ? 'max-[480px]:sr-only' : undefined}>{look.label}</span>
        </span>
      </TooltipTrigger>
      <TooltipContent side="bottom" align="start" className="max-w-72 text-xs leading-relaxed">
        {text}
      </TooltipContent>
    </Tooltip>
  )
}
