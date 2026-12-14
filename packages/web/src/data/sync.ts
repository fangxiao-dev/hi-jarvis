/*
 * 把「取数」和「实时」接到 syncStore：
 *   - 快照：TanStack Query 拉，结果经 mergeSnapshot 并入（带 startSeq 防过期覆盖）
 *   - SSE：按 rev 去重；自己的 mutationId 也**不整个忽略**——事件里有自己没发过的 id（重编号 / 孤儿清理）、
 *     或自己的 id 在响应对账后 rev 仍不同 → 重取；removed 同理
 *   - 重连：onOpen 每次都整体重取（断线期间的事件不补发；首次连接也要——快照请求和 SSE 订阅之间有一个空窗）
 *   - 兜底轮询：服务端有两类变化**不会**推事件，只能靠重取：workspace.json 的外部修改、
 *     以及「新放进来一个本来就非法的文件」（可见集合没变，只有 errors[] 变）。
 */
import type { QueryClient } from '@tanstack/react-query'
import { adapter } from './index'
import { useSync } from './syncStore'
import type { ServerEvent } from '@/domain/types'

export const SNAPSHOT_KEY = ['snapshot'] as const
export const POLL_MS = 15_000

let qc: QueryClient | null = null
export function bindQueryClient(c: QueryClient) {
  qc = c
}

/** Query 的 queryFn。startSeq 必须在发请求之前取——之后发生的本地写要能让这份快照里对应条目作废。 */
export async function fetchSnapshot() {
  const startSeq = useSync.getState().seq
  const snap = await adapter.getSnapshot()
  useSync.getState().mergeSnapshot(snap, startSeq)
  return { fetchedAt: Date.now(), errors: snap.errors }
}

/** 整体重取（外部编辑、重连、stale 之后收敛用）。Query 会合并并发请求。 */
export function requestResync() {
  void qc?.invalidateQueries({ queryKey: SNAPSHOT_KEY })
}

// 自己发出去的 mutationId → 这次请求里带了哪些 id、HTTP 响应回来没有。事件回来时据此判断「这个 id 的变化是不是我自己的回显」。
const mine = new Map<string, { ids: Set<string>; settled: boolean }>()
export function rememberMutation(mutationId: string, ids: Iterable<string>) {
  mine.set(mutationId, { ids: new Set(ids), settled: false })
  if (mine.size > 200) mine.delete(mine.keys().next().value!)
}
/** HTTP 响应已经对账完（含重编号的重取）。此后事件里「自己的 id 却带着不同的 rev」就不是回显，而是又变过了。 */
export function markMutationSettled(mutationId: string) {
  const m = mine.get(mutationId)
  if (m) m.settled = true
}

/**
 * 事件的处理规则（契约 §3.1 / §4）：**不能因为 mutationId 是自己的就整个忽略**。
 *   - 事件里有「自己没发过的 id」→ 重取。重编号会把整组别的任务带进同一个事件；drop 的孤儿清理同理。
 *   - 自己发过的 id：已持有该 rev → 忽略；HTTP 响应还没回来 → 忽略（响应会确认；若发生了重编号，响应里有 renumbered）；
 *     响应已对账完、rev 却不同 → 之后又变过（重编号 / 外部），重取。
 */
export function handleServerEvent(ev: ServerEvent) {
  const s = useSync.getState()
  if (ev.removed.length) s.removeIds(ev.removed)

  const m = ev.mutationId ? mine.get(ev.mutationId) : undefined
  let needFetch = false
  for (const c of ev.changed) {
    if (s.recs.get(c.id)?.rev === c.rev) continue // 已持有该 rev：忽略（包括 HTTP 响应先到的情况）
    if (m?.ids.has(c.id) && !m.settled) continue // 自己的写、响应还在路上：响应里的 newRev 会确认它
    needFetch = true // 外部编辑 / 服务端连带改动（孤儿清理、重编号）/ 自己的 id 但 rev 与对账结果不同
  }
  // removed：外部删除 / 文件被改坏（后者同时进 errors[]，只有快照里才有）。自己 drop / discard 的 id 不用重取。
  for (const id of ev.removed) if (!m?.ids.has(id)) needFetch = true
  if (needFetch) requestResync()
}

export function startRealtime(): () => void {
  const off = adapter.subscribe({
    onEvent: handleServerEvent,
    onOpen: () => requestResync(),
  })

  const visible = () => typeof document === 'undefined' || document.visibilityState === 'visible'
  const poll = setInterval(() => visible() && requestResync(), POLL_MS)
  const onVisible = () => visible() && requestResync()
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisible)

  return () => {
    off()
    clearInterval(poll)
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisible)
  }
}
