/*
 * Mock adapter = 一个内存里的「假服务端」+ 符合 Adapter 接口的外壳。
 * 它不是 Map 的简单包装：它实现了真服务端（packages/server/contract/README.md）的协议语义——
 * rev 乐观锁、stale 带当前内容、逐项结果、批量不是事务、整批预校验 400/404、create（exists）/ drop（移出可见集合 + 孤儿清理）、
 * normalized、SSE 带 mutationId、workspace 的 rev —— 这样 commit() 的对账逻辑能在没有后端时被真实地跑到。
 * 校验用的是同一份 @itinerary/schema（validatePatch / validateNewEntity），不是另写一份。
 *
 * 启用：`VITE_ADAPTER=mock pnpm dev`。单测里由 vite.config.ts 的 test.env 启用。
 * 故障注入走 mockControl（mock 模式的开发环境挂在 window.__mock 上，自测用）。
 */
import { TrashedSchema, validateNewEntity, validatePatch } from '@itinerary/schema/browser'
import { AdapterError, type Adapter, type SubscribeHandlers } from './adapter'
import { ERRORS, EVENTS, TASKS, THREADS, WORKSPACE } from './fixtures'
import type {
  Entity,
  EntityKind,
  MutateRequest,
  MutateResponse,
  MutateResult,
  Patch,
  PutWorkspaceRequest,
  PutWorkspaceResult,
  RenumberReport,
  ServerEvent,
  Snapshot,
  Task,
  Trashed,
  WorkspaceConfig,
} from '@/domain/types'

interface Rec {
  kind: EntityKind
  data: Entity
  rev: string
}

/** _trash/ 里的一份：status 已是 dropped，rev 就是 drop 返回的 newRev。服务端不记 trashed——撤销时客户端回传。 */
interface TrashRec {
  data: Task
  rev: string
  trashed: Trashed
}

/** 同组重编号（契约 §3.1）：与服务端同一个阈值和步长。 */
const RANK_STEP = 1024
const renumberGap = (rank: number) => Math.max(1, Math.abs(rank)) * 2 ** -32

const clone = <T>(o: T): T => JSON.parse(JSON.stringify(o))
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

export const mockControl = {
  /** 每个请求的模拟网络延迟 */
  latency: 150,
  /** 这些 id 的写入会返回 write_failed（模拟 Windows 文件被占用） */
  failIds: new Set<string>(),
  /** 这些 id 的写入成功时带 normalized:true（模拟「原文件不是规范格式，被整体整理了」） */
  normalizeIds: new Set<string>(),
  /** true：mutate 直接 reject（模拟断网/500） */
  failTransport: false,
  /** SSE 回显和 HTTP 响应谁先到——真实环境两种都可能，默认 before 是更难的那种 */
  eventOrder: 'before' as 'before' | 'after',
  /** 模拟「在 Obsidian 里改了一条」：改磁盘 → 换 rev → 推一个没有 mutationId 的事件 */
  externalEdit: (_id: string, _patch: Patch) => {},
  /** 模拟「外部删掉 / 改坏了一个文件」：从可见集合里消失 → 推 removed 事件 */
  externalRemove: (_id: string) => {},
  /** 模拟 SSE 断线后重连成功：对所有订阅者触发 onOpen（真 EventSource 重连后就是这样） */
  reconnect: () => {},
  /** 看服务端内存里某条的真实内容和 rev（自测用，验证「UI 显示的」和「服务端落盘的」一致） */
  peek: (_id: string): { rev: string; data: Entity } | undefined => undefined,
  reset: () => {},
}

export function createMockAdapter(): Adapter {
  let store = new Map<string, Rec>()
  const trash = new Map<string, TrashRec>()
  let workspace = { config: clone(WORKSPACE) as WorkspaceConfig, rev: 'w1' }
  let revSeq = 0
  const subs = new Set<SubscribeHandlers>()
  const nextRev = () => 'r' + (++revSeq).toString(36)

  function seed() {
    store = new Map()
    trash.clear()
    revSeq = 0
    for (const t of TASKS) store.set(t.id, { kind: 'task', data: clone(t), rev: nextRev() })
    for (const e of EVENTS) store.set(e.id, { kind: 'event', data: clone(e), rev: nextRev() })
    for (const t of THREADS) store.set(t.id, { kind: 'thread', data: clone(t), rev: nextRev() })
    workspace = { config: clone(WORKSPACE), rev: 'w1' }
  }
  seed()

  function emit(ev: ServerEvent, delay = 0) {
    setTimeout(() => subs.forEach((s) => s.onEvent(clone(ev))), delay)
  }

  mockControl.externalEdit = (id, patch) => {
    const rec = store.get(id)
    if (!rec) throw new Error('no such id ' + id)
    Object.assign(rec.data, patch)
    rec.rev = nextRev()
    emit({ changed: [{ id, rev: rec.rev }], removed: [] }, 30)
  }
  mockControl.externalRemove = (id) => {
    if (!store.delete(id)) throw new Error('no such id ' + id)
    emit({ changed: [], removed: [id] }, 30)
  }
  mockControl.reconnect = () => subs.forEach((s) => s.onOpen?.())
  mockControl.peek = (id) => {
    const r = store.get(id)
    return r ? { rev: r.rev, data: clone(r.data) } : undefined
  }
  mockControl.reset = () => {
    seed()
    mockControl.failIds.clear()
    mockControl.normalizeIds.clear()
    mockControl.failTransport = false
    // 让已连接的客户端整体重取，等价于服务端重启后重连
    mockControl.reconnect()
  }

  /** 重编号：同一个 do_on 组里与相邻项的间隔 < max(1,|rank|)×2⁻³² → 整组重新编号成 1024, 2048, …，只改 rank。mock 里不会中途失败。 */
  function renumberGroups(touched: { id: string; tie: boolean }[], changed: { id: string; rev: string }[]): RenumberReport[] {
    const reports: RenumberReport[] = []
    const done = new Set<string | null>()
    for (const { id, tie } of touched) {
      const me = store.get(id)
      if (!me || me.kind !== 'task') continue
      const doOn = (me.data as Task).do_on
      if (done.has(doOn)) continue
      const group = [...store.values()].filter((r) => r.kind === 'task' && (r.data as Task).do_on === doOn).sort((a, b) => (a.data as Task).rank - (b.data as Task).rank)
      const i = group.findIndex((r) => r.data.id === id)
      const rank = (me.data as Task).rank
      const gaps = [group[i - 1], group[i + 1]].filter(Boolean).map((n) => Math.abs((n!.data as Task).rank - rank))
      if (!gaps.some((g) => g < renumberGap(rank) && (g > 0 || tie))) continue
      done.add(doOn)
      const results: MutateResult[] = []
      group.forEach((r, k) => {
        const next = RANK_STEP * (k + 1)
        if ((r.data as Task).rank === next) return
        ;(r.data as Task).rank = next
        r.rev = nextRev()
        changed.push({ id: r.data.id, rev: r.rev })
        results.push({ id: r.data.id, ok: true, newRev: r.rev })
      })
      reports.push({ doOn, complete: true, results, notAttempted: [] })
    }
    return reports
  }
  /** 同一个 id 只留最后一个 rev（事件里一个 id 一条） */
  const dedupeChanged = (changed: { id: string; rev: string }[]) => [...new Map(changed.map((c) => [c.id, c])).values()]

  /** 整批预校验（真服务端：400 在 404 之前；此时一个都不写）。 */
  function prevalidate(req: MutateRequest) {
    const issues: string[] = []
    const missing: string[] = []
    const seen = new Set<string>()
    req.items.forEach((item, i) => {
      const id = item.op === 'create' ? String(item.entity.id ?? '') : item.id
      if (seen.has(id)) issues.push(`items[${i}]: 同一批里 id ${id} 出现了不止一次`)
      seen.add(id)
      if (item.op === 'create') {
        const v = validateNewEntity(item.kind, item.entity)
        if (!v.ok) issues.push(...v.issues.map((m) => `items[${i}].entity.${m}`))
        return
      }
      if (item.op === 'restore') {
        // 真服务端：trashed 回传值要重新校验，不合格 → 整批 400。文件在不在 _trash 是逐项结果（write_failed），不是 404。
        const r = TrashedSchema.safeParse(item.trashed)
        if (!r.success) issues.push(...r.error.issues.map((m) => `items[${i}].trashed.${m.path.join('.')}: ${m.message}`))
        return
      }
      const rec = store.get(item.id)
      if (!rec) return void missing.push(item.id)
      if (item.op === 'discard') return // task / event / thread 都行
      if (item.op === 'drop') {
        if (rec.kind !== 'task') issues.push(`items[${i}]: 只能删除 task`)
        return
      }
      issues.push(...validatePatch(rec.kind, item.patch).map((m) => `items[${i}].patch.${m}`))
    })
    if (issues.length) throw new AdapterError('400 invalid_request：请求体不合法', 400, { error: 'invalid_request', message: '请求体不合法', issues })
    if (missing.length) throw new AdapterError('404 not_found：找不到这些 id', 404, { error: 'not_found', message: '找不到这些 id', ids: missing })
  }

  return {
    kind: 'mock',

    async getSnapshot(): Promise<Snapshot> {
      await sleep(mockControl.latency)
      const of = <T,>(kind: EntityKind) =>
        [...store.values()].filter((r) => r.kind === kind).map((r) => ({ ...clone(r.data), rev: r.rev }) as T)
      return {
        tasks: of('task'),
        events: of('event'),
        threads: of('thread'),
        workspace: clone(workspace),
        errors: clone(ERRORS),
      } as Snapshot
    },

    async mutate(req: MutateRequest): Promise<MutateResponse> {
      await sleep(mockControl.latency)
      if (mockControl.failTransport) throw new AdapterError('mock: 网络错误', 503)
      prevalidate(req)

      const results: MutateResult[] = []
      const changed: { id: string; rev: string }[] = []
      const removed: string[] = []
      /** 这次成功写了 rank / do_on 的 task（重编号的触发源）。tie：这次显式写了 rank → 并列（gap 0）也算触发 */
      const touched: { id: string; tie: boolean }[] = []
      for (const item of req.items) {
        if (item.op === 'create') {
          const id = String(item.entity.id)
          if (store.has(id)) {
            results.push({ id, ok: false, reason: 'exists' })
            continue
          }
          if (mockControl.failIds.has(id)) {
            results.push({ id, ok: false, reason: 'write_failed', detail: 'EBUSY：临时文件写入失败' })
            continue
          }
          const v = validateNewEntity(item.kind, item.entity)
          if (!v.ok) continue // prevalidate 已拦住
          const rec: Rec = { kind: item.kind, data: clone(v.entity) as unknown as Entity, rev: nextRev() }
          store.set(id, rec)
          changed.push({ id, rev: rec.rev })
          if (item.kind === 'task') touched.push({ id, tie: false }) // 新建不给 rank（默认 0）不该因为并列的 0 触发整组改写
          results.push({ id, ok: true, newRev: rec.rev })
          continue
        }

        if (item.op === 'restore') {
          const id = item.id
          const t = trash.get(id)
          if (store.has(id)) {
            results.push({ id, ok: false, reason: 'exists' }) // 此刻已有可见任务：不制造重复 id，文件仍在 _trash
            continue
          }
          if (!t) {
            results.push({ id, ok: false, reason: 'write_failed', detail: '_trash/ 里已找不到这份文件' })
            continue
          }
          if (t.rev !== item.rev) {
            results.push({ id, ok: false, reason: 'stale', currentRev: t.rev, current: clone(t.data) as unknown as Record<string, unknown> })
            continue
          }
          if (mockControl.failIds.has(id)) {
            results.push({ id, ok: false, reason: 'write_failed', detail: 'EBUSY：文件被占用（rename 失败，文件仍在 _trash/）' })
            continue
          }
          trash.delete(id)
          const data = { ...clone(t.data), status: item.trashed.status } as Task
          const rec: Rec = { kind: 'task', data, rev: nextRev() }
          store.set(id, rec)
          changed.push({ id, rev: rec.rev })
          // 和真服务端一致：drop 时被置空 parent 的子项不会被挂回去；restore 不写 rank，不触发重编号
          results.push({ id, ok: true, newRev: rec.rev })
          continue
        }

        const rec = store.get(item.id)!
        // 规则：先比 rev，不一致立刻 stale 并附当前内容，绝不重试覆盖
        if (rec.rev !== item.rev) {
          results.push({ id: item.id, ok: false, reason: 'stale', currentRev: rec.rev, current: clone(rec.data) as unknown as Record<string, unknown> })
          continue
        }
        if (mockControl.failIds.has(item.id)) {
          results.push({ id: item.id, ok: false, reason: 'write_failed', detail: 'EBUSY：文件被占用（rename 失败，原文已保留）' })
          continue
        }
        const normalized = mockControl.normalizeIds.has(item.id) ? ({ normalized: true } as const) : {}

        if (item.op === 'drop' || item.op === 'discard') {
          // drop：status:dropped + 移入 _trash，之后它不在可见集合里。discard：真删（不进 _trash）。
          // 子项的 parent 由服务端置空，且不出现在 results 里。
          store.delete(item.id)
          removed.push(item.id)
          for (const k of store.values()) {
            if (k.kind === 'task' && (k.data as { parent: string | null }).parent === item.id) {
              ;(k.data as { parent: string | null }).parent = null
              k.rev = nextRev()
              changed.push({ id: k.data.id, rev: k.rev })
            }
          }
          if (item.op === 'discard') {
            results.push({ id: item.id, ok: true, newRev: rec.rev, ...normalized }) // newRev = 被删那份内容的 rev
            continue
          }
          const trashRev = nextRev()
          const status = (rec.data as Task).status
          const trashed: Trashed = {
            from: `tasks/${item.id}--mock.md`,
            trash: `_trash/${item.id}--mock.md`,
            status: status === 'dropped' ? 'inbox' : status,
          }
          trash.set(item.id, { data: { ...clone(rec.data as Task), status: 'dropped' }, rev: trashRev, trashed })
          results.push({ id: item.id, ok: true, newRev: trashRev, trashed, ...normalized })
          continue
        }

        Object.assign(rec.data, clone(item.patch))
        rec.rev = nextRev()
        changed.push({ id: item.id, rev: rec.rev })
        if (!item.noRenumber && ('rank' in item.patch || 'do_on' in item.patch)) touched.push({ id: item.id, tie: 'rank' in item.patch })
        results.push({ id: item.id, ok: true, newRev: rec.rev, ...normalized })
      }

      // 同组自动重编号（契约 §3.1）：只在「这次成功写了 rank / do_on 的 task」附近的间隔过小时触发
      const renumbered = renumberGroups(touched, changed)

      if (changed.length || removed.length) {
        const ev: ServerEvent = { changed: dedupeChanged(changed), removed, mutationId: req.mutationId }
        if (mockControl.eventOrder === 'before') emit(ev, 0)
        else emit(ev, 60)
      }
      return renumbered.length ? { mutationId: req.mutationId, results, renumbered } : { mutationId: req.mutationId, results }
    },

    subscribe(h) {
      subs.add(h)
      setTimeout(() => h.onOpen?.(), 0)
      return () => {
        subs.delete(h)
      }
    },

    async putWorkspace(req: PutWorkspaceRequest): Promise<PutWorkspaceResult> {
      await sleep(mockControl.latency)
      if (req.rev !== workspace.rev) return { ok: false, reason: 'stale', currentRev: workspace.rev, current: clone(workspace.config) }
      workspace = { config: clone(req.config), rev: 'w' + (++revSeq).toString(36) }
      return { ok: true, newRev: workspace.rev }
    },
  }
}
