import { access } from 'node:fs/promises'
import { basename, join } from 'node:path'
import {
  MutateEnvelopeSchema,
  PutWorkspaceRequestSchema,
  isCanonical,
  mutateItemSchemaFor,
  parseEntityFile,
  planRenumber,
  legacyStatus,
  migrateWorkspace,
  rankGapTooSmall,
  revOfRaw,
  serializeEntity,
  todayString,
  validateNewEntity,
  validatePatch,
  wouldCycle,
  type AnyEntity,
  type EntityKind,
  type MutateResponse,
  type MutateResult,
  type PutWorkspaceResult,
  type RenumberReport,
  type Snapshot,
  type SnapshotError,
  type Trashed,
} from '@itinerary/schema'
import { EventBus } from './bus'
import type { IndexDb } from './db'
import { WriteError, errCode, errMsg } from './errors'
import { FileIO, type RenameFn } from './file-io'
import { KeyedQueue } from './queue'
import { readFailDetail, readTextRetrying } from './transient'
import { VaultIndex, emptyChange, mergeChange, type ChangeSet, type SyncMode } from './vault-index'
import { WORKSPACE_FILE, readWorkspace, serializeWorkspace } from './workspace'

export interface HttpResult {
  status: number
  body: unknown
}
interface Outcome {
  result: MutateResult
  cs: ChangeSet
  /** updateLocked 真的写了盘时：改之前的实体（drop 用它记住原 status）。 */
  before?: AnyEntity
}

const DEBOUNCE_MS = 120
const MAX_WAIT_MS = 1000
const TRANSIENT_RETRY_MS = 400
const TRANSIENT_RETRY_MAX = 5

const DIR_OF: Record<EntityKind, string> = { task: 'tasks', event: 'events', thread: 'threads' }
const writeFailed = (id: string, detail: string): MutateResult => ({ id, ok: false, reason: 'write_failed', detail })
const bad = (message: string, issues: string[]): HttpResult => ({ status: 400, body: { error: 'invalid_request', message, issues } })

/**
 * 标题会进文件名（tasks/<id>--<slug>.md）。标题支持行内 Markdown（**粗体** / `代码` / 反斜杠转义），所以先把标记剥掉再做 slug：
 * 星号在 Windows 文件名里非法，反引号合法但很难看。（后面 [^\p{L}\p{N}]+ → "-" 本来也会把它们换掉——这里显式剥掉，
 * 是为了让「文件名里不出现标记字符」是写明白的规则，而不是正则的副作用；也让 `\*` 这种转义不留下孤零零的 `-`。）
 */
export function stripInlineMarks(title: string): string {
  return title
    .replace(/\u200b/g, '')
    .replace(/\\([*`\\])/g, '$1')
    .replace(/[*`]/g, '')
}

export function slugify(title: string): string {
  return stripInlineMarks(title)
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/, '')
}

/**
 * 服务的全部业务逻辑（HTTP 层只做传输）。三条纪律：
 *   1. 同一个实体的写入进同一条队列（`id:<id>`）；队列里**重读磁盘**再比对 rev。
 *   2. 先更新索引（FileIO.commit 在索引锁内完成），再发事件。
 *   3. 批量不是事务：逐项执行，逐项返回。
 */
export class Service {
  readonly bus = new EventBus()
  readonly idx: VaultIndex
  private readonly io: FileIO
  private readonly queue = new KeyedQueue()
  private readonly inflight = new Set<Promise<unknown>>()
  private dirty = new Set<string>()
  private firstDirtyAt = 0
  private timer: ReturnType<typeof setTimeout> | undefined
  private readonly transientTries = new Map<string, number>()
  private closing: Promise<void> | undefined

  constructor(
    readonly root: string,
    db: IndexDb,
    rename?: RenameFn,
  ) {
    this.idx = new VaultIndex(root, db)
    this.io = new FileIO(root, this.idx, rename)
    this.idx.onTransient = (rel, e) => {
      const n = (this.transientTries.get(rel) ?? 0) + 1
      this.transientTries.set(rel, n)
      if (n > TRANSIENT_RETRY_MAX) return
      console.warn(`[index] 读取 ${rel} 失败（${errCode(e) ?? errMsg(e)}），${TRANSIENT_RETRY_MS * n}ms 后重试（第 ${n} 次）`)
      setTimeout(() => this.noteDirty(rel), TRANSIENT_RETRY_MS * n)
    }
  }

  get closed(): boolean {
    return this.closing !== undefined
  }

  /** 启动：整库对账 + 清理过期备份。 */
  async start(): Promise<void> {
    await this.idx.sync({ scan: 'all' })
    await this.io.purgeBackups()
  }

  async close(): Promise<void> {
    this.closing ??= (async () => {
      clearTimeout(this.timer)
      this.dirty.clear()
      this.bus.closeAll()
      await Promise.allSettled([...this.inflight])
      await this.idx.exclusive(async () => {}) // 等正在跑的同步收尾
      this.idx.db.close()
    })()
    return this.closing
  }

  private track<T>(p: Promise<T>): Promise<T> {
    this.inflight.add(p)
    const done = () => void this.inflight.delete(p)
    p.then(done, done)
    return p
  }

  // ───────────── watcher / 外部变更 ─────────────

  /** watcher 和 stale 检测共用：攒一小会儿再整体对账一次。 */
  noteDirty(rel: string): void {
    if (this.closed) return
    this.dirty.add(rel)
    this.firstDirtyAt ||= Date.now()
    clearTimeout(this.timer)
    const wait = Math.max(0, Math.min(DEBOUNCE_MS, this.firstDirtyAt + MAX_WAIT_MS - Date.now()))
    this.timer = setTimeout(() => void this.flushDirty(), wait)
  }

  private async flushDirty(): Promise<void> {
    const dirty = this.dirty
    this.dirty = new Set()
    this.firstDirtyAt = 0
    if (this.closed) return
    try {
      await this.track(this.externalSync({ scan: dirty }))
    } catch (e) {
      if (!this.closed) console.error(`[watcher] 对账失败：${errMsg(e)}`)
    }
  }

  private async externalSync(mode: SyncMode): Promise<void> {
    await this.finish(await this.idx.sync(mode))
  }

  /** 索引已经更新完 → 清孤儿 → 发事件。 */
  private async finish(cs: ChangeSet, mutationId?: string): Promise<void> {
    const total = mergeChange(emptyChange(), cs)
    if (cs.goneTasks.length && !this.closed) {
      try {
        mergeChange(total, await this.sweepOrphans(cs.goneTasks))
      } catch (e) {
        console.error(`[orphans] 清理 parent 引用失败：${errMsg(e)}`)
      }
    }
    this.bus.emit({ changed: total.changed, removed: total.removed, ...(mutationId ? { mutationId } : {}) })
  }

  /**
   * task 文件被真正删除（或被 drop）后，引用它的子项 parent 置空——走和别的写入完全一样的路径（有备份、有事件）。
   * guard：子项此刻磁盘上的 parent 仍是这个 id 才动，别把用户刚改的覆盖掉。
   */
  private async sweepOrphans(goneIds: string[]): Promise<ChangeSet> {
    const total = emptyChange()
    for (const gone of goneIds) {
      if (this.idx.db.rowsById(gone).length) continue // 又回来了（比如被改名后恢复）
      for (const childId of this.idx.db.childrenOf(gone)) {
        const out = await this.queue.run(`id:${childId}`, () =>
          this.updateLocked(childId, null, { parent: null }, (e) => (e as { parent?: string | null }).parent === gone),
        )
        if (!out.result.ok) console.warn(`[orphans] 子项 ${childId} 的 parent 未能置空：${JSON.stringify(out.result)}`)
        mergeChange(total, out.cs)
      }
    }
    return total
  }

  // ───────────── 读 ─────────────

  async snapshot(): Promise<Snapshot> {
    const rows = this.idx.db.allRows()
    const okCount = new Map<string, number>()
    for (const r of rows) if (r.status === 'ok' && r.id) okCount.set(r.id, (okCount.get(r.id) ?? 0) + 1)

    const out = { tasks: [], events: [], threads: [] } as unknown as Record<'tasks' | 'events' | 'threads', unknown[]>
    const errors: SnapshotError[] = []
    for (const r of rows) {
      if (r.status !== 'ok') {
        errors.push({ path: r.path, ...(r.id ? { id: r.id } : {}), kind: r.status, message: r.message ?? '' })
      } else if ((okCount.get(r.id as string) ?? 0) > 1) {
        errors.push({
          path: r.path,
          id: r.id as string,
          kind: 'duplicate_id',
          message: `id「${r.id}」被 ${okCount.get(r.id as string)} 个文件同时使用；不知道哪个对，都不显示。请改掉其中的 id。`,
        })
      } else {
        out[`${r.kind}s` as 'tasks' | 'events' | 'threads'].push({ ...JSON.parse(r.data as string), rev: r.rev })
      }
    }
    const ws = await readWorkspace(this.root)
    if (ws.error) errors.push(ws.error)
    errors.sort((a, b) => a.path.localeCompare(b.path))
    return { ...out, workspace: { config: ws.config, rev: ws.rev }, errors } as unknown as Snapshot
  }

  async getWorkspace(): Promise<{ config: unknown; rev: string }> {
    const ws = await readWorkspace(this.root)
    return { config: ws.config, rev: ws.rev }
  }

  // ───────────── workspace 写 ─────────────

  putWorkspace(raw: unknown): Promise<HttpResult> {
    const parsed = PutWorkspaceRequestSchema.safeParse(raw)
    if (!parsed.success) return Promise.resolve(bad('workspace 请求不合法', parsed.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`)))
    const { config, rev } = parsed.data
    return this.track(
      this.queue.run(WORKSPACE_FILE, async (): Promise<HttpResult> => {
        const cur = await readWorkspace(this.root)
        if (cur.rev !== rev) {
          const body: PutWorkspaceResult = { ok: false, reason: 'stale', currentRev: cur.rev, current: cur.config }
          return { status: 200, body }
        }
        const content = serializeWorkspace(migrateWorkspace(config)) // 旧形状的配置被 PUT 进来也迁成当前形状再落盘（ADR-0013）
        try {
          await this.io.commit(WORKSPACE_FILE, cur.raw, content)
        } catch (e) {
          return { status: 500, body: { error: 'write_failed', message: errMsg(e) } }
        }
        const body: PutWorkspaceResult = { ok: true, newRev: revOfRaw(content) }
        return { status: 200, body }
      }),
    )
  }

  // ───────────── mutate ─────────────

  mutate(raw: unknown): Promise<HttpResult> {
    return this.track(this.mutateInner(raw))
  }

  private async mutateInner(raw: unknown): Promise<HttpResult> {
    const env = MutateEnvelopeSchema.safeParse(raw)
    if (!env.success) return bad('请求体不合法', env.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`))
    const { mutationId } = env.data

    // ── 预校验整批：任何一项不过，整批一个文件都不写 ──
    type Item =
      | { op: 'update'; id: string; rev: string; patch: Record<string, unknown>; noRenumber?: boolean }
      | { op: 'drop'; id: string; rev: string }
      | { op: 'restore'; id: string; rev: string; trashed: Trashed }
      | { op: 'discard'; id: string; rev: string }
      | { op: 'create'; kind: EntityKind; entity: Record<string, unknown> }
    const items: Item[] = []
    const issues: string[] = []
    env.data.items.forEach((rawItem, i) => {
      const r = mutateItemSchemaFor(rawItem).safeParse(rawItem)
      if (!r.success) {
        for (const iss of r.error.issues) issues.push(`items[${i}].${iss.path.join('.') || '(item)'}: ${iss.message}`)
        return
      }
      const data = r.data as Record<string, unknown>
      items.push((['create', 'drop', 'restore', 'discard'].includes(data.op as string) ? data : { ...data, op: 'update' }) as Item)
    })
    if (issues.length) return bad('请求体不合法', issues)

    const seen = new Set<string>()
    const idOf = (it: Item) => (it.op === 'create' ? (typeof it.entity.id === 'string' ? it.entity.id : undefined) : it.id)
    for (const [i, it] of items.entries()) {
      const id = idOf(it)
      if (id === undefined) continue
      if (seen.has(id)) issues.push(`items[${i}]: 同一批次里 id「${id}」出现了不止一次`)
      seen.add(id)
    }

    const parents = new Map<string, string | null>()
    for (const r of this.idx.db.allRows()) if (r.kind === 'task' && r.status === 'ok' && r.id && this.idx.db.visibleRow(r.id)) parents.set(r.id, (JSON.parse(r.data as string) as { parent: string | null }).parent)
    const nodes = () => [...parents].map(([id, parent]) => ({ id, parent }))

    const missing: string[] = []
    items.forEach((it, i) => {
      if (it.op === 'create') {
        const v = validateNewEntity(it.kind, it.entity)
        if (!v.ok) issues.push(...v.issues.map((m) => `items[${i}].entity.${m}`))
        else if (it.kind === 'task') parents.set(v.entity.id as string, v.entity.parent as string | null)
        return
      }
      if (it.op === 'restore') return // 文件在 _trash/（不在索引里）：存在性、rev、原位置占用都在执行时检查
      const row = this.idx.db.visibleRow(it.id)
      if (!row) {
        missing.push(it.id)
        return
      }
      if (it.op === 'discard') return
      if (it.op === 'drop') {
        if (row.kind !== 'task') issues.push(`items[${i}]: 只能删除 task，「${it.id}」是 ${row.kind}`)
        return
      }
      const pi = validatePatch(row.kind, it.patch)
      issues.push(...pi.map((m) => `items[${i}].patch.${m}`))
      if (!pi.length && row.kind === 'task' && 'parent' in it.patch) {
        const np = it.patch.parent as string | null
        if (wouldCycle(nodes(), it.id, np)) issues.push(`items[${i}].patch.parent: 把「${it.id}」挂到「${np}」下会成环`)
        else parents.set(it.id, np)
      }
    })
    if (issues.length) return bad('请求体不合法', issues)
    if (missing.length) return { status: 404, body: { error: 'not_found', message: `这些 id 不存在（或 id 重复）：${missing.join(', ')}`, ids: missing } }

    // ── 逐项执行（按请求顺序）。意外异常也只影响那一项。 ──
    // 碰了 rank / do_on 的批次进同一条「排序队列」：同一时刻只有一个批次在改顺序，重编号才能确信自己看到的组是完整的。
    const orderItem = (it: Item) => (it.op === 'create' ? it.kind === 'task' : it.op === 'update' && ('rank' in it.patch || 'do_on' in it.patch))
    const touchesOrder = items.some(orderItem)
    const total = emptyChange()
    const results: MutateResult[] = []
    let renumbered: RenumberReport[] = []
    const execute = async (): Promise<void> => {
      for (const it of items) {
        let out: Outcome
        try {
          out =
            it.op === 'create'
              ? await this.createEntity(it.kind, validateNewEntity(it.kind, it.entity) as { ok: true; entity: Record<string, unknown> })
              : it.op === 'drop'
                ? await this.dropTask(it.id, it.rev)
                : it.op === 'restore'
                  ? await this.restoreTask(it.id, it.rev, it.trashed)
                  : it.op === 'discard'
                    ? await this.discardEntity(it.id, it.rev)
                    : await this.queue.run(`id:${it.id}`, () => this.updateLocked(it.id, it.rev, it.patch))
        } catch (e) {
          out = { result: writeFailed(idOf(it) ?? '?', errMsg(e)), cs: emptyChange() }
        }
        results.push(out.result)
        mergeChange(total, out.cs)
      }
      if (!touchesOrder) return
      const touched = items.flatMap((it, i) =>
        orderItem(it) && !(it.op === 'update' && it.noRenumber) && results[i]?.ok === true
          ? [{ id: idOf(it) as string, explicitRank: it.op === 'create' ? 'rank' in it.entity : it.op === 'update' && 'rank' in it.patch }]
          : [],
      )
      try {
        renumbered = await this.renumberIfNeeded(touched, total)
      } catch (e) {
        console.error(`[renumber] 重编号意外失败：${errMsg(e)}`)
      }
    }
    await (touchesOrder ? this.queue.run('order', execute) : execute())
    await this.finish(total, mutationId)
    const body: MutateResponse = { mutationId, results, ...(renumbered.length ? { renumbered } : {}) }
    return { status: 200, body }
  }

  private taskRows(): { id: string; path: string; rev: string; rank: number; doOn: string | null }[] {
    const rows = this.idx.db.allRows().filter((r) => r.kind === 'task' && r.status === 'ok' && r.id)
    const n = new Map<string, number>()
    for (const r of rows) n.set(r.id as string, (n.get(r.id as string) ?? 0) + 1)
    return rows
      .filter((r) => n.get(r.id as string) === 1)
      .map((r) => {
        const d = JSON.parse(r.data as string) as { rank: number; do_on: string | null }
        return { id: r.id as string, path: r.path, rev: r.rev, rank: d.rank, doOn: d.do_on }
      }) // allRows 按 path 升序：并列 rank 的相对顺序 = 快照里的顺序
  }

  /**
   * 刚写过 rank / do_on 的任务，若与同组（同 do_on）相邻项的间隔快耗尽 → 该组整体重新均匀编号，**只改 rank**。
   * 写入顺序见 planRenumber：任何前缀都保序，所以遇到第一个失败（stale / write_failed）就**停**——已写的保留、没写的不动，
   * 全组顺序始终与重编号前一致，不需要也不做回滚。下一次往该组写 rank 时会再次检测并从剩下的继续。
   *
   * 并列（间隔恰好为 0）只在「这个任务这次**显式写了 rank**」时才算耗尽：新建时不给 rank（默认 0，do_on 为空的一堆 0 很正常）、
   * 或只改 do_on，都不该引发整组改写。间隔 > 0 但小于阈值则一律触发。
   */
  private async renumberIfNeeded(touched: { id: string; explicitRank: boolean }[], total: ChangeSet): Promise<RenumberReport[]> {
    const reports: RenumberReport[] = []
    const byGroup = new Map<string | null, { id: string; explicitRank: boolean }[]>()
    const now = this.taskRows()
    for (const t of touched) {
      const me = now.find((r) => r.id === t.id)
      if (me) byGroup.set(me.doOn, [...(byGroup.get(me.doOn) ?? []), t])
    }
    for (const [doOn, ids] of byGroup) {
      const group = this.taskRows().filter((t) => t.doOn === doOn)
      const sorted = [...group].sort((a, b) => a.rank - b.rank) // 稳定：并列时保持 path 升序
      const close = (a: number, b: number, explicit: boolean) => (a === b ? explicit : rankGapTooSmall(a, b))
      const tooClose = ids.some(({ id, explicitRank }) => {
        const k = sorted.findIndex((t) => t.id === id)
        return k >= 0 && ((k > 0 && close(sorted[k - 1].rank, sorted[k].rank, explicitRank)) || (k < sorted.length - 1 && close(sorted[k].rank, sorted[k + 1].rank, explicitRank)))
      })
      if (!tooClose) continue
      const plan = planRenumber(sorted.map((t) => ({ id: t.id, rank: t.rank })))
      if (!plan.length) continue
      const revs = new Map(group.map((t) => [t.id, t.rev]))
      const done: MutateResult[] = []
      for (const step of plan) {
        let out: Outcome
        try {
          out = await this.queue.run(`id:${step.id}`, () => this.updateLocked(step.id, revs.get(step.id) as string, { rank: step.rank }))
        } catch (e) {
          out = { result: writeFailed(step.id, errMsg(e)), cs: emptyChange() }
        }
        done.push(out.result)
        mergeChange(total, out.cs)
        if (!out.result.ok) break // 第一个失败就停：不回滚、不跳过继续写（跳过会让后面的步骤失去保序保证）
      }
      const complete = done.length === plan.length && done.every((r) => r.ok)
      if (!complete) console.warn(`[renumber] do_on=${doOn ?? '(空)'} 重编号中止于第 ${done.length}/${plan.length} 步：${JSON.stringify(done[done.length - 1])}`)
      reports.push({ doOn, complete, results: done, notAttempted: plan.slice(done.length).map((p) => p.id) })
    }
    return reports
  }

  /**
   * 改字段。必须在 `id:<id>` 队列里调用。rev=null 是服务端自己的写（孤儿清理），跳过 rev 比对。
   * 比对的是**磁盘此刻**的 hash，不是索引里的：客户端过期和外部刚改过都落在这里。
   */
  private async updateLocked(id: string, rev: string | null, patch: Record<string, unknown>, guard?: (e: AnyEntity) => boolean, preserveDoneOn = false): Promise<Outcome> {
    const fail = (detail: string): Outcome => ({ result: writeFailed(id, detail), cs: emptyChange() })
    const row = this.idx.db.visibleRow(id)
    if (!row) return fail('实体已不存在，或 id 现在有重复')
    let raw: string
    try {
      raw = await readTextRetrying(join(this.root, row.path), row.path)
    } catch (e) {
      this.noteDirty(row.path) // 索引里的路径可能已经过期（被移动 / 删除）：让对账尽快追上
      return fail(readFailDetail(row.path, e))
    }
    const diskRev = revOfRaw(raw)
    let cur: AnyEntity
    try {
      cur = parseEntityFile(row.kind, raw).entity
    } catch (e) {
      return fail(`磁盘上的 ${row.path} 当前无法解析：${errMsg(e)}`)
    }
    if (rev !== null && diskRev !== rev) {
      this.noteDirty(row.path) // 索引大概率也落后了
      return { result: { id, ok: false, reason: 'stale', currentRev: diskRev, current: cur as unknown as Record<string, unknown> }, cs: emptyChange() }
    }
    if (guard && !guard(cur)) return { result: { id, ok: true, newRev: diskRev }, cs: emptyChange() }

    let out: string
    try {
      const next = { ...cur, ...patch } as Record<string, unknown>
      // done_on 是完成动作的事实，不接受普通 patch 悄悄改写它。
      if (row.kind === 'task') {
        const doneOn = (cur as { done_on?: string }).done_on
        if (doneOn === undefined) delete next.done_on
        else next.done_on = doneOn
      }
      if (row.kind === 'task' && !preserveDoneOn && patch.status !== undefined) {
        const previous = (cur as { status: string }).status
        const nextStatus = legacyStatus(patch.status) // 旧写入方的 'inbox' 落盘是 todo，done_on 的转移也要按 todo 算
        if (previous !== 'done' && nextStatus === 'done') next.done_on = todayString()
        else if (previous === 'done' && ['todo', 'doing', 'blocked'].includes(String(nextStatus))) delete next.done_on
      }
      out = serializeEntity(row.kind, next, raw)
    } catch (e) {
      return fail(`改动无法落盘：${errMsg(e)}`)
    }
    if (out === raw) return { result: { id, ok: true, newRev: diskRev }, cs: emptyChange() } // 空操作：不写、不备份、不发事件
    const normalized = !isCanonical(raw)
    try {
      const cs = await this.io.commit(row.path, raw, out)
      return { result: { id, ok: true, newRev: revOfRaw(out), ...(normalized ? { normalized: true as const } : {}) }, cs, before: cur }
    } catch (e) {
      return fail(errMsg(e))
    }
  }

  private createEntity(kind: EntityKind, v: { ok: true; entity: Record<string, unknown> }): Promise<Outcome> {
    const entity = v.entity
    const id = entity.id as string
    return this.queue.run(`id:${id}`, async (): Promise<Outcome> => {
      if (this.idx.db.rowsById(id).some((r) => r.status === 'ok')) return { result: { id, ok: false, reason: 'exists' }, cs: emptyChange() }
      try {
        const content = serializeEntity(kind, entity, null)
        const base = `${id}--${slugify(String(entity.title)) || kind}`
        let rel = ''
        for (let n = 1; n < 1000; n++) {
          rel = `${DIR_OF[kind]}/${base}${n > 1 ? `-${n}` : ''}.md`
          if (!(await exists(join(this.root, rel)))) break
        }
        const cs = await this.io.commit(rel, null, content)
        return { result: { id, ok: true, newRev: revOfRaw(content) }, cs }
      } catch (e) {
        return { result: writeFailed(id, errMsg(e)), cs: emptyChange() }
      }
    })
  }

  /**
   * 删除任务 = status:dropped（走完整的 update 流程）+ 文件移进 _trash/。不物理删除。
   * 成功时把「从哪来、在 _trash 里叫什么、原 status」放进结果的 `trashed`，撤销（restore）要用。
   */
  private dropTask(id: string, rev: string): Promise<Outcome> {
    return this.queue.run(`id:${id}`, async (): Promise<Outcome> => {
      const first = await this.updateLocked(id, rev, { status: 'dropped' }, undefined, true)
      if (!first.result.ok) return first
      const row = this.idx.db.visibleRow(id)
      if (!row) return first // 第一步之后文件又被外部拿走了：已经不在 tasks/ 里，目的达到
      try {
        const to = await this.trashPath(row.path)
        const cs = await this.io.move(row.path, to)
        const prev = (first.before as { status?: string } | undefined)?.status
        const trashed = prev && prev !== 'dropped' ? ({ from: row.path, trash: to, status: prev } as Trashed) : undefined
        return { result: { ...first.result, ...(trashed ? { trashed } : {}) } as MutateResult, cs: mergeChange(first.cs, cs) }
      } catch (e) {
        // status 已落盘但没挪走：如实说，别报成功。文件还在 tasks/ 里、status=dropped，快照里看得到。
        return { result: writeFailed(id, `status 已改为 dropped，但移入 _trash 失败，文件仍在 ${row.path}：${errMsg(e)}`), cs: first.cs }
      }
    })
  }

  /**
   * 撤销 drop：_trash/<trash> 原路挪回 <from>（原文件名），再把 status 改回原值。
   * 先挪后改：挪成功之后任何失败都只会留下「文件在原位、status 仍是 dropped」（快照看得见），不会丢、不会留孤儿。
   */
  private restoreTask(id: string, rev: string, t: Trashed): Promise<Outcome> {
    return this.queue.run(`id:${id}`, async (): Promise<Outcome> => {
      const fail = (detail: string): Outcome => ({ result: writeFailed(id, detail), cs: emptyChange() })
      if (this.idx.db.rowsById(id).some((r) => r.status === 'ok')) return { result: { id, ok: false, reason: 'exists' }, cs: emptyChange() }
      let raw: string
      try {
        raw = await readTextRetrying(join(this.root, t.trash), t.trash)
      } catch (e) {
        return fail(readFailDetail(t.trash, e, '回收站文件'))
      }
      let cur: AnyEntity
      try {
        cur = parseEntityFile('task', raw).entity
      } catch (e) {
        return fail(`${t.trash} 当前无法解析：${errMsg(e)}`)
      }
      if (cur.id !== id) return fail(`${t.trash} 里是 id「${cur.id}」，不是「${id}」`)
      const diskRev = revOfRaw(raw)
      if (diskRev !== rev) return { result: { id, ok: false, reason: 'stale', currentRev: diskRev, current: cur as unknown as Record<string, unknown> }, cs: emptyChange() }
      if (await exists(join(this.root, t.from))) return fail(`原位置 ${t.from} 已被别的文件占用；文件仍在 ${t.trash}，没有动`)
      let cs: ChangeSet
      try {
        cs = await this.io.move(t.trash, t.from)
      } catch (e) {
        return fail(`移回 ${t.from} 失败，文件仍在 ${t.trash}：${errMsg(e)}`)
      }
      const second = await this.updateLocked(id, diskRev, { status: t.status }, undefined, true)
      mergeChange(cs, second.cs)
      if (!second.result.ok) return { result: writeFailed(id, `文件已移回 ${t.from}，但 status 没能改回 ${t.status}（仍是 dropped）：${JSON.stringify(second.result)}`), cs }
      return { result: second.result, cs }
    })
  }

  /** 撤销 create：先备份再真删（rev 必须还是 create 时的——被改过就 stale，不删）。 */
  private discardEntity(id: string, rev: string): Promise<Outcome> {
    return this.queue.run(`id:${id}`, async (): Promise<Outcome> => {
      const fail = (detail: string): Outcome => ({ result: writeFailed(id, detail), cs: emptyChange() })
      const row = this.idx.db.visibleRow(id)
      if (!row) return fail('实体已不存在，或 id 现在有重复')
      let raw: string
      try {
        raw = await readTextRetrying(join(this.root, row.path), row.path)
      } catch (e) {
        this.noteDirty(row.path)
        return fail(readFailDetail(row.path, e))
      }
      const diskRev = revOfRaw(raw)
      if (diskRev !== rev) {
        this.noteDirty(row.path)
        let current: Record<string, unknown> = {}
        try {
          current = parseEntityFile(row.kind, raw).entity as unknown as Record<string, unknown>
        } catch {
          /* 解析不了就给空对象：stale 本身已经说明问题 */
        }
        return { result: { id, ok: false, reason: 'stale', currentRev: diskRev, current }, cs: emptyChange() }
      }
      try {
        const cs = await this.io.remove(row.path, raw)
        return { result: { id, ok: true, newRev: diskRev }, cs }
      } catch (e) {
        return fail(errMsg(e))
      }
    })
  }

  private async trashPath(fromRel: string): Promise<string> {
    const name = basename(fromRel)
    const stem = name.replace(/\.md$/i, '')
    const stamp = new Date().toISOString().replace(/\D/g, '').slice(0, 14)
    for (let n = 0; n < 1000; n++) {
      const rel = `_trash/${n === 0 ? name : `${stem}.${stamp}${n > 1 ? `-${n}` : ''}.md`}`
      if (!(await exists(join(this.root, rel)))) return rel
    }
    throw new WriteError('_trash 里重名文件太多')
  }
}

async function exists(abs: string): Promise<boolean> {
  try {
    await access(abs)
    return true
  } catch {
    return false
  }
}
