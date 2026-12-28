/*
 * commit() —— 全应用唯一的写入口（AGENTS.md 约定 2）。
 *
 *   乐观显示 → adapter（mutate / putWorkspace）→ 【按逐项结果】对账 → 反馈（toast / 批量抽屉）→ 撤销
 *
 * 任何新交互只要调 commit()，就自动拥有：乐观更新、失败回滚、「N 成功 M 失败」的诚实展示、撤销。
 * 绕过它 = 这条写入没有撤销。不要在组件里直接调 adapter.mutate / putWorkspace。
 *
 * 五种 item（与 POST /api/mutate 的五种 + workspace 对应）：
 *   update    {id, patch}                改字段。撤销 = 把旧值写回去
 *   create    {op:'create', kind, entity} 新建。撤销 = discard（服务端真删文件，先备份；task / event / thread 都行）
 *   drop      {op:'drop', id}            删除任务（status:dropped + 移入 _trash/，不物理删）。撤销 = restore
 *   restore   {op:'restore', ...}        撤销 drop 专用：把 _trash/ 里那份原路挪回，status 恢复。凭据是 drop 响应里的 `trashed`
 *                                        ——**服务端只给这一次**，所以 send() 把它存进 ItemRecord.trashed
 *   discard   {op:'discard', id}         撤销 create 专用
 *   workspace {op:'workspace', config}   整份布局（PUT /api/workspace）。撤销 = 把旧布局 PUT 回去
 *
 * ── 重编号对账（契约 §3.1）──
 *  响应里有 `renumbered` = 同组一批任务的 rev 和 rank 都变了（含被插入的那一项自己：它的 results[i].newRev 已过期）。
 *  send() 在 settle 之前整体重取快照（响应里只有新 rev，没有新 rank，所以只能重取），期间新的写入排在它后面（gate），
 *  不会拿旧 rev 去撞 stale。ItemRecord.newRev 也换成最新的，撤销栈里不留过期 rev。
 *
 * ── 已实现的对账规则 ──
 *  1. 乐观态是 syncStore.pending 叠加层，不是对 recs 的覆盖。回滚 = 删 pending，不会碰到随后进来的外部编辑。
 *  2. 确认（ok）：写入 recs + 删 pending 是同一次 set()，不闪回。
 *  3. stale：不重试、不覆盖。recs 采纳服务端给的当前内容（默认就是「保留文件里的」），用户可以点「用我的覆盖」基于 currentRev 重发。
 *     文案见 staleCopy.ts：toast 用磁盘上现在的标题，同一条用固定 id 去重。
 *  4. write_failed / exists：回滚这一项，其余项照常确认。批量不是事务，所以「部分成功」是一等结果。
 *  5. 传输失败：整批回滚，并重取快照（我们不知道服务端到底写没写）。drop 的 write_failed 也重取：
 *     它可能是「status 已改成 dropped、文件没挪走」的半成功，必须按快照对账。
 *  6. 同一个 id 的多次写入串行发送，后一次的 rev 取前一次确认后的值（不然自己和自己 stale）。
 *  7. 撤销也是一次 commit（逐项、带乐观锁）：撤销只会撤自己写出去的那一版，之后别人又改过的那条会报 stale，而不是被静默抹掉。
 *  8. normalized:true（原文件不是规范格式，被整体整理了）记在 ItemRecord 上，并在 toast / 抽屉里显示。
 *
 * ── 尚未做 ──
 *  - stale 的合并策略只有「保留文件里的 / 用我的覆盖」两个，没有字段级三方合并。
 *  （已做）撤销 drop 会把被服务端置空 parent 的子项挂回去：drop 时在 ItemRecord.orphans 里记下它们，撤销时跟在 restore 后面发 parent patch。
 */
import { validateNewEntity } from '@itinerary/schema/browser'
import { toast } from 'sonner'
import { FAIL_TOAST_MS, TOAST_MS } from '@/lib/toastTiming'
import { adapter } from './index'
import { AdapterError } from './adapter'
import { counts, useFeedback, type CommitRecord, type ItemRecord, type RecordKind } from './feedbackStore'
import { getDisplayedView, getDisplayedWorkspace, useSync, WORKSPACE_ID, type PendingItem, type SettleOutcome } from './syncStore'
import { fetchSnapshot, markMutationSettled, rememberMutation, requestResync } from './sync'
import { STALE_KEEP, STALE_OVERWRITE, failToastId, staleToastCopy, staleToastId } from './staleCopy'
import { describePatch, describeWorkspace, normalizedShort, NORMALIZED_DETAIL } from '@/domain/describe'
import type { Entity, EntityKind, MutateItem, MutateResult, Patch, RenumberReport, Task, Trashed, WorkspaceConfig } from '@/domain/types'
import { plainTitle } from '@/lib/inlineMd'

export type CommitItemInput =
  | { op?: 'update'; id: string; patch: Patch; /** 显式指定乐观锁的 rev（撤销/覆盖用）。默认取 recs 里当前持有的那版。 */ baseRev?: string; /** 仅撤销用：把旧 rank / do_on 原值写回，服务端不做并列检测、不重编号（契约 §3.1 撤销例外）。普通写入绝不能带。 */ noRenumber?: boolean }
  | { op: 'create'; kind: EntityKind; entity: Entity }
  | { op: 'drop'; id: string; baseRev?: string }
  /** 撤销 drop。baseRev = drop 结果的 newRev（recs 里已没有这条，必须显式给）；trashed 原样来自 drop 的响应；entity 只用于乐观显示。 */
  | { op: 'restore'; id: string; entity: Task; trashed: Trashed; baseRev: string }
  /** 撤销 create。baseRev = 文件当前的 rev。 */
  | { op: 'discard'; id: string; baseRev?: string }
  | { op: 'workspace'; config: WorkspaceConfig; baseRev?: string }

export interface CommitInput {
  label?: string
  items: CommitItemInput[]
  /** 默认 true（但含 event / thread 新建的批次不可撤销）。撤销本身不可撤销（没有 redo）。 */
  undoable?: boolean
  /** 成功时不弹 toast（拖栏宽这类连续的界面偏好，每次松手弹一条是噪音）。失败 / stale 照常报，一条都不吞。 */
  silent?: boolean
  /** 一次动作动了很多条（整组拖动）：成功时只弹一条 toast（label + 撤销），不开批量抽屉。失败照常开抽屉、逐项列出。 */
  compact?: boolean
  /** 强制用抽屉展示（例如「连带子项一起完成」哪怕只有 2 条也想列出来） */
  forceDrawer?: boolean
  kind?: RecordKind
  /** kind=undo 时：被撤销的记录 id（决定要不要再发 toast——它的抽屉开着就不重复了） */
  undoOf?: string
}

const DRAWER_THRESHOLD = 3
const KIND_LABEL = { task: '任务', event: '事件', thread: '主题' } as const

let idSeq = 0
const newMutationId = () => `m-${Date.now().toString(36)}-${(++idSeq).toString(36)}`

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

/** 每个 id 上「最后一次在途写入」。同一 id 的写入必须串行，否则第二次的 rev 一定是过期的。 */
const tails = new Map<string, Promise<void>>()
/** 由我们自己的写入产出的 rev。撤销时据此判断「当前这一版是不是我写的」。 */
const ownRevs = new Set<string>()

type Item = ItemRecord & { baseRev?: string; noRenumber?: boolean }

const pendingOf = (it: ItemRecord): PendingItem =>
  it.op === 'workspace'
    ? { op: 'workspace', config: it.patch.config as WorkspaceConfig }
    : it.op === 'create'
      ? { op: 'create', id: it.id, kind: it.entityKind!, entity: it.entity! }
      : it.op === 'drop'
        ? { op: 'drop', id: it.id }
        : it.op === 'restore'
          ? { op: 'restore', id: it.id, entity: it.entity! }
          : it.op === 'discard'
            ? { op: 'discard', id: it.id }
            : { op: 'update', id: it.id, patch: it.patch }

const errText = (e: unknown) => {
  if (e instanceof AdapterError && e.body?.issues?.length) return `${e.message}（${e.body.issues.join('；')}）`
  return e instanceof Error ? e.message : String(e)
}

/** 撤销「这个字段原来根本没有」（主题第一次被排序时的 rank）：JSON 会丢掉 undefined，空 patch 会被服务端拒；null = 删掉这个字段（只有 thread.rank 接受）。 */
const absentToNull = (before: Patch): Patch => Object.fromEntries(Object.entries(before).map(([k, v]) => [k, v === undefined ? null : v])) as Patch

export function commit(input: CommitInput): Promise<CommitRecord | null> {
  const view = getDisplayedView()
  const ws = getDisplayedWorkspace()
  const byId = new Map<string, Entity>()
  for (const e of [...view.tasks, ...view.events, ...view.threads]) byId.set(e.id, e)

  const items: Item[] = []
  for (const it of input.items) {
    const op = it.op ?? 'update'

    if (op === 'workspace') {
      const w = it as Extract<CommitItemInput, { op: 'workspace' }>
      if (!ws || same(ws, w.config)) continue
      items.push({
        id: WORKSPACE_ID,
        op: 'workspace',
        title: '布局',
        patch: { config: w.config },
        before: { config: ws },
        diff: describeWorkspace(ws, w.config),
        state: 'pending',
        baseRev: w.baseRev,
      })
      continue
    }

    if (op === 'create') {
      const c = it as Extract<CommitItemInput, { op: 'create' }>
      // 发出去之前先过同一份 schema：不合法的东西不该先在 UI 上出现一下再回滚
      const v = validateNewEntity(c.kind, c.entity as unknown as Record<string, unknown>)
      if (!v.ok) {
        toast.error(`新建${KIND_LABEL[c.kind]}失败：数据不合法`, { description: v.issues.join('\n'), duration: FAIL_TOAST_MS, classNames: { description: 'whitespace-pre-line' } })
        return Promise.resolve(null)
      }
      const entity = v.entity as unknown as Entity
      items.push({
        id: entity.id,
        op: 'create',
        title: plainTitle(entity.title),
        patch: {},
        before: {},
        entity,
        entityKind: c.kind,
        diff: [`新建${KIND_LABEL[c.kind]}`],
        state: 'pending',
      })
      continue
    }

    if (op === 'restore') {
      const r = it as Extract<CommitItemInput, { op: 'restore' }>
      items.push({
        id: r.id,
        op: 'restore',
        title: plainTitle(r.entity.title),
        patch: {},
        before: {},
        entity: { ...structuredClone(r.entity), status: r.trashed.status },
        entityKind: 'task',
        trashed: r.trashed,
        diff: ['恢复到原位'],
        state: 'pending',
        baseRev: r.baseRev,
      })
      continue
    }

    const d = it as Extract<CommitItemInput, { id: string }>
    const ent = byId.get(d.id) as (Entity & Record<string, unknown>) | undefined
    if (!ent) continue

    if (op === 'discard') {
      items.push({
        id: d.id,
        op: 'discard',
        title: plainTitle(ent.title),
        patch: {},
        before: {},
        diff: ['撤销新建（文件删除，原文先备份）'],
        state: 'pending',
        baseRev: (d as { baseRev?: string }).baseRev,
      })
      continue
    }
    if (op === 'drop') {
      if (!('status' in ent)) continue // 只有 task 能 drop
      items.push({
        id: d.id,
        op: 'drop',
        title: plainTitle(ent.title),
        patch: {},
        before: {},
        entity: structuredClone(ent as Task),
        entityKind: 'task',
        // 服务端会把子项的 parent 置空（那不出现在 results 里，restore 也不挂回去）——现在记下来，撤销时补发 patch
        orphans: view.tasks.filter((x) => x.parent === d.id).map((x) => ({ id: x.id, parent: d.id })),
        diff: ['删除（可撤销）'],
        state: 'pending',
        baseRev: (d as { baseRev?: string }).baseRev,
      })
      continue
    }

    const u = d as Extract<CommitItemInput, { patch: Patch }>
    const patch: Patch = {}
    const before: Patch = {}
    for (const k of Object.keys(u.patch)) {
      if (!same(ent[k], u.patch[k])) {
        patch[k] = u.patch[k]
        before[k] = ent[k]
      }
    }
    if (!Object.keys(patch).length) continue // 已经是这个状态：不是写入，不产生记录
    items.push({
      id: u.id,
      op: 'update',
      title: plainTitle(ent.title),
      patch,
      before,
      diff: describePatch(view, ent, patch),
      state: 'pending',
      baseRev: u.baseRev,
      // 只有撤销路径会带；普通写入即使传了也忽略（带了会积累并列 rank）
      noRenumber: input.kind === 'undo' && u.noRenumber ? true : undefined,
    })
  }
  if (!items.length) {
    toast('没有改动 · 已经是这个状态')
    return Promise.resolve(null)
  }

  const kind = input.kind ?? 'user'
  const record: CommitRecord = {
    id: newMutationId(),
    label: input.label,
    kind,
    at: Date.now(),
    undoOf: input.undoOf,
    // 撤销 create 走 discard（task / event / thread 都行），所以新建 event / thread 的批次现在也可以撤销
    undoable: input.undoable ?? kind !== 'undo',
    status: 'pending',
    items,
  }
  rememberMutation(record.id, items.filter((i) => i.op !== 'workspace').map((i) => i.id))
  useFeedback.getState().addRecord(record)
  // 乐观：UI 立刻按新值显示
  useSync.getState().addPending({ mutationId: record.id, items: items.map(pendingOf) })
  if (kind !== 'undo' && !input.compact && (items.length >= DRAWER_THRESHOLD || input.forceDrawer)) useFeedback.getState().openDrawer(record.id)

  // 同步登记在途序列（必须在第一个 await 之前）
  const ids = [...new Set(items.map((i) => i.id))]
  const prev = ids.map((id) => tails.get(id)).filter((p): p is Promise<void> => !!p)
  const run = (async () => {
    if (prev.length) await Promise.all(prev)
    return send(record, items, input)
  })()
  const tail = run.then(
    () => {},
    () => {},
  )
  ids.forEach((id) => tails.set(id, tail))
  void tail.then(() => ids.forEach((id) => tails.get(id) === tail && tails.delete(id)))
  return run
}

/**
 * 重编号对账的在途重取。重编号让整组任务的 rev 都变了（rank 也变，但响应里没有新 rank），
 * 在重取落地之前任何新写入都会拿着旧 rev 撞 stale——所以 send() 开头要等它。
 */
let reconciling: Promise<void> | null = null

/** 把 renumbered 里每个 ok 的 {id,newRev} 收起来；并整体重取快照（rev 和 rank 一起更新）。 */
async function reconcileRenumber(reports: RenumberReport[]): Promise<Map<string, string>> {
  const revs = new Map<string, string>()
  for (const rep of reports) {
    for (const r of rep.results) {
      if (r.ok) {
        revs.set(r.id, r.newRev)
        ownRevs.add(r.newRev) // 这是我们这次写入引出来的改动：之后撤销该项时以它为锁，不算「别人改过」
      }
    }
    if (!rep.complete) {
      console.warn('[commit] 服务端重编号只完成了一部分，按快照为准', rep.doOn, rep.notAttempted)
      toast.warning('同一天的任务重新编号只完成了一部分', { description: '已写入的保留，顺序没有乱；已重新同步。', duration: FAIL_TOAST_MS })
    }
  }
  const p: Promise<void> = fetchSnapshot().then(
    () => {},
    () => {
      // 取不到快照：至少换上新 rev（rank 要等下一次成功的重取），并让 Query 去重试
      useSync.getState().applyRevs(revs)
      requestResync()
    },
  )
  reconciling = p
  void p.then(() => {
    if (reconciling === p) reconciling = null
  })
  await p
  return revs
}

async function send(record: CommitRecord, items: Item[], input: CommitInput): Promise<CommitRecord> {
  const fb = useFeedback.getState()
  // 前面有重编号的对账在途：等它落地，否则下面读到的 rev 就是过期的
  while (reconciling) await reconciling
  // 此刻才取 rev：前一次写入确认后，recs 里已是新 rev
  const sync = useSync.getState()

  const req: MutateItem[] = []
  const sentRev = new Map<string, string>()
  const early = new Map<string, MutateResult>()
  let wsItem: Item | undefined
  for (const it of items) {
    if (it.op === 'create') {
      req.push({ op: 'create', kind: it.entityKind!, entity: it.entity as unknown as Record<string, unknown> })
      continue
    }
    const rev = it.baseRev ?? (it.op === 'workspace' ? sync.workspace?.rev : sync.recs.get(it.id)?.rev)
    if (!rev) {
      early.set(it.id, { id: it.id, ok: false, reason: 'write_failed', detail: '本地已找不到这条（可能刚被删除）' })
      continue
    }
    sentRev.set(it.id, rev)
    if (it.op === 'workspace') wsItem = it
    else if (it.op === 'drop') req.push({ op: 'drop', id: it.id, rev })
    else if (it.op === 'restore') req.push({ op: 'restore', id: it.id, rev, trashed: it.trashed! })
    else if (it.op === 'discard') req.push({ op: 'discard', id: it.id, rev })
    else req.push({ id: it.id, rev, patch: it.patch, ...(it.noRenumber ? { noRenumber: true } : {}) })
  }

  const results: MutateResult[] = []
  let renumbered: RenumberReport[] | undefined
  let transportError: string | null = null
  let wsTransportError: string | null = null
  await Promise.all([
    req.length
      ? adapter.mutate({ mutationId: record.id, items: req }).then(
          (res) => {
            results.push(...res.results)
            renumbered = res.renumbered
          },
          (e) => void (transportError = errText(e)),
        )
      : undefined,
    wsItem
      ? adapter.putWorkspace({ config: wsItem.patch.config as WorkspaceConfig, rev: sentRev.get(WORKSPACE_ID)! }).then(
          (r) =>
            void results.push(
              r.ok
                ? { id: WORKSPACE_ID, ok: true, newRev: r.newRev }
                : { id: WORKSPACE_ID, ok: false, reason: 'stale', currentRev: r.currentRev, current: r.current as unknown as Record<string, unknown> },
            ),
          (e) => void (wsTransportError = errText(e)),
        )
      : undefined,
  ])
  const byId = new Map<string, MutateResult>([...early, ...results.map((r) => [r.id, r] as const)])

  // 重编号：被插入那一项自己的 newRev 也已过期，整组的 rev / rank 都变了 → 先对账（重取快照）再 settle
  const rn = renumbered as RenumberReport[] | undefined
  const renumRevs = rn?.length ? await reconcileRenumber(rn) : new Map<string, string>()

  // 逐项结果 → 逐项状态。服务端漏掉的项按失败算：宁可多报，不假装成功。
  const outcomes: SettleOutcome[] = []
  const finalItems: ItemRecord[] = items.map((it) => {
    const r = byId.get(it.id)
    outcomes.push({ item: pendingOf(it), sentRev: sentRev.get(it.id) ?? null, result: r })
    const { baseRev: _unused, noRenumber: _nr, ...base } = it
    void _unused
    void _nr
    if (r?.ok) {
      ownRevs.add(r.newRev)
      // drop 的 trashed 只给这一次：存进记录，撤销（restore）全靠它
      return { ...base, state: 'ok', newRev: renumRevs.get(it.id) ?? r.newRev, normalized: r.normalized, trashed: r.trashed ?? base.trashed }
    }
    if (r && !r.ok && r.reason === 'stale') return { ...base, state: 'stale', currentRev: r.currentRev }
    if (r && !r.ok && r.reason === 'exists') return { ...base, state: 'failed', detail: `这个 id（${it.id}）已被占用，没有覆盖` }
    if (r && !r.ok) return { ...base, state: 'failed', detail: r.detail }
    const te = it.op === 'workspace' ? wsTransportError : transportError
    return { ...base, state: 'failed', detail: te ? `请求失败：${te}` : '服务端没有返回这一项的结果' }
  })

  // 原子：确认的并入 recs + 移除 pending（回滚 = 不并入）
  useSync.getState().settle(record.id, outcomes)
  markMutationSettled(record.id) // 此后事件里「自己的 id 带着不同的 rev」不再算回显
  const settled: CommitRecord = { ...record, status: 'settled', items: finalItems }
  fb.patchRecord(record.id, () => settled)

  const dropFailed = finalItems.some((i) => i.op === 'drop' && i.state === 'failed')
  if (transportError || wsTransportError || dropFailed || finalItems.some((i) => i.state === 'stale')) requestResync()
  announce(settled, input)
  return settled
}

// ───────────────────────── 反馈：toast / 抽屉 ─────────────────────────

function announce(r: CommitRecord, input: CommitInput) {
  const fb = useFeedback.getState()
  const { ok, bad, total } = counts(r)
  const normalized = r.items.filter((i) => i.state === 'ok' && i.normalized).map((i) => normalizedShort(i.title))

  if (r.kind === 'undo') {
    // 撤销的失败显示在「被撤销的那条记录」的抽屉里（见 undoRecord）；那个抽屉正开着就别再叠一条 toast
    if (r.undoOf && fb.drawerId === r.undoOf) return
    const normalizedDesc = normalized.length ? normalized.join('\n') + '\n' + NORMALIZED_DETAIL : undefined
    const opts = { description: normalizedDesc, classNames: { description: 'whitespace-pre-line' } }
    if (bad === 0) toast.success(`已撤销 ${ok} 条${r.label ? ' · ' + r.label : ''}`, { ...opts, duration: TOAST_MS })
    else toast.warning(`撤销：${ok} 成功 · ${bad} 失败（在别处被改过或写入失败）`, { ...opts, duration: FAIL_TOAST_MS })
    return
  }

  if (bad === 0) {
    if (input.silent) return
    if (!input.compact && (total >= DRAWER_THRESHOLD || input.forceDrawer)) return // 抽屉已开，里面有「全部撤销」和逐项的规范化提示
    const lines = (r.label ? [r.label] : []).concat(input.compact ? [] : r.items.map((i) => `${i.title} · ${i.diff.join(' · ')}`))
    if (normalized.length) lines.push(...normalized.map((n) => `⚠ ${n}`), NORMALIZED_DETAIL)
    toast(lines[0], {
      description: lines.slice(1).join('\n') || undefined,
      duration: TOAST_MS,
      classNames: { description: 'whitespace-pre-line' },
      action: r.undoable ? { label: '撤销', onClick: () => void undoRecord(r.id) } : undefined,
    })
    return
  }

  // 有失败。批量：抽屉里逐项列出 + 一条明确写出「N 成功 M 失败」的 toast。绝不只报喜。
  if (total > 1) {
    // 抽屉本身就是反馈（顶部写着「N 成功 · M 失败」，逐项列出原因），不再叠 toast——toast 会盖住抽屉的按钮。
    fb.openDrawer(r.id)
    return
  }
  const it = r.items[0]
  if (it.state === 'stale') {
    // 标题要取**磁盘上现在的**（settle 已把服务端给的当前内容并入 recs），不是发请求时手里的旧标题——
    // 否则 toast 写旧名字、列表已经是新名字，对不上。
    const now = (useSync.getState().recs.get(it.id)?.data as { title?: string } | undefined)?.title ?? it.title
    const copy = staleToastCopy(plainTitle(now), it.diff)
    toast.error(copy.title, {
      id: staleToastId(it.id), // 同一条连续冲突：替换而不是叠一摞
      description: copy.description,
      duration: 15000,
      // 文字多：按钮换到下一行，别把文字挤成窄条。sonner 自己的样式不在 @layer 里，会压过普通 utility，所以 min-w 要加 !
      classNames: { description: 'whitespace-pre-line', toast: 'flex-wrap', content: 'min-w-[15rem]!' },
      cancel: { label: STALE_KEEP, onClick: () => resolveStale(r.id, it.id, 'theirs') },
      action: { label: STALE_OVERWRITE, onClick: () => void overwriteStale(r.id, it.id) },
    })
  } else {
    toast.error('写入失败，已回滚', { id: failToastId(it.id), description: `「${it.title}」：${it.detail ?? '未知错误'}`, duration: 10000 })
  }
}

// ───────────────────────── stale 的两个出口 ─────────────────────────

export function resolveStale(recordId: string, itemId: string, how: 'theirs' | 'overwritten') {
  useFeedback.getState().patchItem(recordId, itemId, (i) => ({ ...i, resolved: how }))
}

/** 「覆盖」：基于服务端告诉我们的 currentRev 重发同一个操作。这是一次新的、可撤销的写入。 */
export async function overwriteStale(recordId: string, itemId: string) {
  const rec = useFeedback.getState().records.find((r) => r.id === recordId)
  const item = rec?.items.find((i) => i.id === itemId)
  if (!rec || !item || item.state !== 'stale' || !item.currentRev) return
  if (item.op === 'restore' || item.op === 'discard') return // 撤销用的 op：stale 说明文件被改过，不提供「覆盖」（会删掉/挪走别人改过的东西）
  const input: CommitItemInput =
    item.op === 'drop'
      ? { op: 'drop', id: item.id, baseRev: item.currentRev }
      : item.op === 'workspace'
        ? { op: 'workspace', config: item.patch.config as WorkspaceConfig, baseRev: item.currentRev }
        : { id: item.id, patch: item.patch, baseRev: item.currentRev }
  const res = await commit({ label: `覆盖：${item.title}`, kind: 'overwrite', items: [input] })
  const ok = res?.items[0]?.state === 'ok'
  if (ok || res === null) resolveStale(recordId, itemId, 'overwritten') // null = 对方版本恰好已经是这个值
}

// ───────────────────────── 撤销（也是一次 commit） ─────────────────────────

export async function undoRecord(recordId: string) {
  const fb = useFeedback.getState()
  const rec = fb.records.find((r) => r.id === recordId)
  if (!rec) return
  const targets = rec.items.filter((i) => i.state === 'ok')
  if (!targets.length) return

  // drop 带着子项：服务端已把它们的 parent 置空，但我们本地的 recs 可能还没追上（事件触发的重取是异步的）。
  // 撤销前先对一次账，否则要么看不出该挂回哪些、要么拿着过期 rev 撞 stale。
  if (targets.some((t) => t.op === 'drop' && t.orphans?.length)) await fetchSnapshot().catch(() => undefined)

  const { recs, workspace } = useSync.getState()
  /** 当前这一版是我们自己写的 → 基于它撤（不会误伤别人）；否则基于我们写出的那版 rev，让服务端判 stale */
  const lockRev = (i: ItemRecord) => {
    const cur = i.op === 'workspace' ? workspace?.rev : recs.get(i.id)?.rev
    return cur && ownRevs.has(cur) ? cur : i.newRev
  }
  // drop 的撤销全靠 drop 响应里的 trashed（服务端只给一次）。没存到 = 撤不了，明说，别发一个注定 400 的请求。
  const noTrashed = new Map<string, string>()
  const sendable: ItemRecord[] = []
  for (const t of targets) {
    if (t.op === 'drop' && (!t.trashed || !t.newRev || !t.entity)) {
      noTrashed.set(t.id, '没有拿到服务端交回的回收凭据（只给一次），无法自动撤销——请去 vault 的 _trash/ 里手动找回')
    } else sendable.push(t)
  }

  // 子项挂回：只挂回「现在 parent 是空」的（= 服务端在 drop 时置空的）。已经被用户改挂到别处的不碰；
  // parent 仍是被删任务的（服务端没清）不用动。子项 patch 跟在父项 restore 后面，一批发出，一个 toast / 一次「全部撤销」。
  const view = getDisplayedView()
  const reparent = new Map<string, { id: string; parent: string; owner: string }>()
  for (const t of sendable) {
    if (t.op !== 'drop') continue
    for (const o of t.orphans ?? []) {
      const kid = view.taskById.get(o.id)
      if (kid && kid.parent === null) reparent.set(o.id, { ...o, owner: t.id })
    }
  }
  const label = (rec.label ?? targets[0].title) + (reparent.size ? ` · ${reparent.size} 条子项挂回` : '')

  const res = sendable.length
    ? await commit({
        label,
        kind: 'undo',
        undoOf: recordId,
        undoable: false,
        items: sendable.flatMap((i): CommitItemInput[] => {
          switch (i.op) {
            case 'create':
              return [{ op: 'discard', id: i.id, baseRev: lockRev(i) }]
            case 'drop':
              // rev = drop 的 newRev（_trash 里那份的 rev）；recs 里已经没有这条，所以必须显式给
              return [
                { op: 'restore', id: i.id, entity: i.entity as Task, trashed: i.trashed!, baseRev: i.newRev! },
                ...[...reparent.values()].filter((o) => o.owner === i.id).map((o): CommitItemInput => ({ id: o.id, patch: { parent: o.parent } })),
              ]
            case 'workspace':
              return [{ op: 'workspace', config: i.before.config as WorkspaceConfig, baseRev: lockRev(i) }]
            default:
              // 写回 rank / do_on 的撤销项带 noRenumber：原值逐字写回，不触发重编号
              return [{ id: i.id, patch: absentToNull(i.before), baseRev: lockRev(i), ...('rank' in i.before || 'do_on' in i.before ? { noRenumber: true } : {}) }]
          }
        }),
      })
    : null

  const undoneIds = new Set<string>()
  const failed = new Map<string, string>(noTrashed)
  /** 父项撤销成功了，但有子项没挂回去 */
  const partial = new Map<string, string>()
  for (const t of sendable) {
    const u = res?.items.find((x) => x.id === t.id)
    if (!u) undoneIds.add(t.id) // commit 判定为无变化：已经是撤销后的值
    else if (u.state === 'ok') undoneIds.add(t.id)
    else failed.set(t.id, u.state === 'stale' ? '这条在别处被改过，没有撤销' : (u.detail ?? '写入失败'))
  }
  for (const o of reparent.values()) {
    const u = res?.items.find((x) => x.id === o.id)
    if (u && u.state !== 'ok') {
      const why = u.state === 'stale' ? '在别处被改过' : (u.detail ?? '写入失败')
      partial.set(o.owner, [partial.get(o.owner), `子项「${u.title}」没能挂回原父项（${why}）`].filter(Boolean).join('；'))
    }
  }
  for (const t of targets) {
    fb.patchItem(recordId, t.id, (i) =>
      undoneIds.has(i.id) ? { ...i, state: 'undone', undoError: partial.get(i.id) } : { ...i, undoError: failed.get(i.id) },
    )
  }
  if (failed.size || partial.size) fb.openDrawer(recordId) // 撤销失败必须看得见
}
