/*
 * 同步状态：「服务端确认过的世界」(recs / workspace) + 「还没确认的乐观写」(pending)。
 *
 * 为什么不把 recs 放进 TanStack Query 的缓存：
 *   对账的核心要求是「失败回滚不得覆盖随后收到的外部编辑」「确认乐观写时不得闪回」。
 *   这要求「写入 recs」和「移除对应 pending」是同一次原子更新。Query 缓存和 zustand 是两个订阅源，
 *   中间会渲染出一帧不一致的画面。所以：Query 只负责取数（loading/error/重取/去重），
 *   取回的快照经 mergeSnapshot() 并入这里；显示 = recs 叠加 pending，永远是派生值。
 *
 *   回滚 = 把 pending 里那条删掉。因为 pending 是叠加层而不是覆盖 recs，回滚天然不会碰到别人写进 recs 的东西。
 *
 * pending 里有四种乐观写：update（字段补丁）/ create（新实体）/ drop（从视图里消失）/ workspace（整份布局）。
 */
import { create } from 'zustand'
import type { CalEvent, Entity, EntityKind, MutateResult, Patch, Snapshot, SnapshotError, Task, Thread, WorkspaceConfig } from '@/domain/types'
import { buildView, type View } from '@/domain/view'

export type Kind = EntityKind
export interface Rec {
  kind: Kind
  rev: string
  data: Entity
}
export interface WorkspaceState {
  config: WorkspaceConfig
  rev: string
}

/** workspace 在 commit / 反馈记录里用的 id（它不是实体，没有真 id；这个键不会和实体 id 撞：实体 id 必须字母数字开头）。 */
export const WORKSPACE_ID = '__workspace'

export type PendingItem =
  | { op: 'update'; id: string; patch: Patch }
  | { op: 'create'; id: string; kind: Kind; entity: Entity }
  | { op: 'drop'; id: string }
  | { op: 'restore'; id: string; entity: Entity }
  | { op: 'discard'; id: string }
  | { op: 'workspace'; config: WorkspaceConfig }

export interface PendingMutation {
  mutationId: string
  items: PendingItem[]
}
export interface SettleOutcome {
  item: PendingItem
  /** 发出去时带的 rev（用于判断「这期间有没有更新的东西已经落进 recs」）。create 没有。 */
  sentRev: string | null
  /** undefined = 没发出去 / 传输失败 / 服务端漏了这一项。workspace 的结果被转成同样的形状（stale.current = 配置）。 */
  result?: MutateResult
}

interface SyncState {
  loaded: boolean
  recs: Map<string, Rec>
  pending: PendingMutation[]
  workspace: WorkspaceState | null
  errors: SnapshotError[]
  /** 单调递增的本地写序号；writeSeq[id] = 最近一次本地确认写入该 id 的序号。用来丢弃「发起得比本地写早」的过期快照条目。 */
  seq: number
  writeSeq: Record<string, number>

  mergeSnapshot(snap: Snapshot, startSeq: number): void
  addPending(m: PendingMutation): void
  /** 一次原子更新：把确认的结果并入 recs / workspace，同时移除这条 pending。 */
  settle(mutationId: string, outcomes: SettleOutcome[]): void
  removeIds(ids: string[]): void
  /** 重编号对账的兜底：重取快照失败时，至少把响应里的新 rev 换上（rank 要等下一次成功的重取）。 */
  applyRevs(revs: Map<string, string>): void
}

export const useSync = create<SyncState>((set) => ({
  loaded: false,
  recs: new Map(),
  pending: [],
  workspace: null,
  errors: [],
  seq: 0,
  writeSeq: {},

  mergeSnapshot(snap, startSeq) {
    set((s) => {
      const recs = new Map(s.recs)
      const fresh = new Set<string>()
      const put = (kind: Kind, e: Entity & { rev: string }) => {
        const { rev, ...data } = e
        fresh.add(e.id)
        if ((s.writeSeq[e.id] ?? 0) > startSeq) return // 发起快照之后本地又确认写过这条：快照里的是旧的
        const cur = recs.get(e.id)
        if (cur && cur.rev === rev) return // rev 相同 = 内容相同，保留对象引用（避免无谓重渲染）
        recs.set(e.id, { kind, rev, data: data as Entity })
      }
      snap.tasks.forEach((t) => put('task', t))
      snap.events.forEach((e) => put('event', e))
      snap.threads.forEach((t) => put('thread', t))
      for (const id of [...recs.keys()]) {
        if (!fresh.has(id) && (s.writeSeq[id] ?? 0) <= startSeq) recs.delete(id)
      }
      const ws =
        (s.writeSeq[WORKSPACE_ID] ?? 0) > startSeq || s.workspace?.rev === snap.workspace.rev ? s.workspace : snap.workspace
      return { loaded: true, recs, workspace: ws, errors: snap.errors }
    })
  },

  addPending(m) {
    set((s) => ({ pending: [...s.pending, m] }))
  },

  settle(mutationId, outcomes) {
    set((s) => {
      const recs = new Map(s.recs)
      const writeSeq = { ...s.writeSeq }
      let workspace = s.workspace
      let seq = s.seq
      for (const o of outcomes) {
        const r = o.result
        const it = o.item
        if (!r) continue

        if (it.op === 'workspace') {
          if (r.ok) {
            // 只有「发出去之后 workspace 没被更新的东西取代」才并入；否则保持（已有更新的快照落进来了）
            if (workspace && workspace.rev === o.sentRev) workspace = { config: it.config, rev: r.newRev }
            writeSeq[WORKSPACE_ID] = ++seq
          } else if (r.reason === 'stale') {
            workspace = { config: r.current as unknown as WorkspaceConfig, rev: r.currentRev }
            writeSeq[WORKSPACE_ID] = ++seq
          }
          continue
        }

        const cur = recs.get(it.id)
        if (it.op === 'create') {
          if (r.ok) {
            if (!cur) recs.set(it.id, { kind: it.kind, rev: r.newRev, data: it.entity })
            writeSeq[it.id] = ++seq
          }
          continue // exists / write_failed：没有落盘，pending 一撤，乐观出现的那条就消失
        }

        if (it.op === 'drop' && r.ok) {
          recs.delete(it.id) // 文件已进 _trash，服务端索引里没有了
          writeSeq[it.id] = ++seq
          continue
        }

        if (it.op === 'discard' && r.ok) {
          recs.delete(it.id) // 文件已被真删
          writeSeq[it.id] = ++seq
          continue
        }

        if (it.op === 'restore') {
          // 文件已从 _trash 挪回原位。stale 时 current 是 _trash 里那份（status:dropped），不是可见实体——不能并入。
          if (r.ok) {
            if (!cur) recs.set(it.id, { kind: 'task', rev: r.newRev, data: it.entity })
            writeSeq[it.id] = ++seq
          }
          continue
        }

        if (!cur) continue
        if (r.ok) {
          // 只有「发出去之后 recs 里这条没变过」才基于它合成。变过 = 已有更新的快照/事件落进来了（它必然已含我们的写），不能把 rev 往回写。
          if (cur.rev === o.sentRev && it.op === 'update') {
            recs.set(it.id, { ...cur, rev: r.newRev, data: { ...cur.data, ...it.patch } as Entity })
          }
          writeSeq[it.id] = ++seq
        } else if (r.reason === 'stale') {
          // 服务端给了当前内容：采纳它（= 默认「用对方的」）。我们的乐观写随 pending 一起消失。
          if (cur.rev !== r.currentRev) recs.set(it.id, { ...cur, rev: r.currentRev, data: r.current as unknown as Entity })
          writeSeq[it.id] = ++seq
        }
        // write_failed：磁盘没变，recs 不动，只回滚 pending
      }
      return { recs, workspace, writeSeq, seq, pending: s.pending.filter((p) => p.mutationId !== mutationId) }
    })
  },

  removeIds(ids) {
    set((s) => {
      const recs = new Map(s.recs)
      const writeSeq = { ...s.writeSeq }
      let seq = s.seq
      for (const id of ids) {
        if (recs.delete(id)) writeSeq[id] = ++seq
      }
      return { recs, writeSeq, seq }
    })
  },

  applyRevs(revs) {
    set((s) => {
      const recs = new Map(s.recs)
      for (const [id, rev] of revs) {
        const cur = recs.get(id)
        if (cur && cur.rev !== rev) recs.set(id, { ...cur, rev })
      }
      return { recs }
    })
  },
}))

// ───────────── 派生：显示态 = recs ⊕ pending ─────────────

interface Shown {
  kind: Kind
  data: Entity
}

function overlay(recs: Map<string, Rec>, pending: PendingMutation[]): Map<string, Shown> {
  const out = new Map<string, Shown>()
  for (const [id, rec] of recs) out.set(id, { kind: rec.kind, data: rec.data })
  // 按提交顺序依次叠加：同一个 id 上 create → update → drop 的先后关系保持
  for (const m of pending) {
    for (const it of m.items) {
      if (it.op === 'update') {
        const cur = out.get(it.id)
        if (cur) out.set(it.id, { kind: cur.kind, data: Object.assign({}, cur.data, it.patch) as Entity })
      } else if (it.op === 'create' || it.op === 'restore') {
        if (!out.has(it.id)) out.set(it.id, { kind: it.op === 'create' ? it.kind : 'task', data: it.entity })
      } else if (it.op === 'drop' || it.op === 'discard') {
        out.delete(it.id)
      }
    }
  }
  return out
}

export function selectView(recs: Map<string, Rec>, pending: PendingMutation[]): View {
  const tasks: Task[] = []
  const events: CalEvent[] = []
  const threads: Thread[] = []
  for (const { kind, data } of overlay(recs, pending).values()) {
    if (kind === 'task') tasks.push(data as Task)
    else if (kind === 'event') events.push(data as CalEvent)
    else threads.push(data as Thread)
  }
  return buildView(tasks, events, threads)
}

/** 布局的显示态：最后一个未确认的 workspace 乐观写盖在已确认的布局上。 */
export function selectWorkspace(ws: WorkspaceState | null, pending: PendingMutation[]): WorkspaceConfig | null {
  let config = ws?.config ?? null
  if (!ws) return null
  for (const m of pending) for (const it of m.items) if (it.op === 'workspace') config = it.config
  return config
}

/** 非 hook 版本：commit() 在事件处理里用 */
export function getDisplayedView(): View {
  const s = useSync.getState()
  return selectView(s.recs, s.pending)
}
export function getDisplayedWorkspace(): WorkspaceConfig | null {
  const s = useSync.getState()
  return selectWorkspace(s.workspace, s.pending)
}
