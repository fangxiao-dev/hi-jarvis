import { z } from 'zod'
import { EventSchema, TaskSchema, ThreadSchema, WorkspaceConfigSchema } from './entities'
import type { EntityKind } from './entity-file'

/**
 * 线上契约（HTTP / SSE）的 Zod 单一真相。说明与样例见 packages/server/contract/README.md。
 * 只含请求侧的**形状**校验；「id 存在吗 / rev 对吗 / 会不会成环」这类依赖状态的检查在服务端。
 */

export const EntityKindSchema = z.enum(['task', 'event', 'thread'])

/** 新建实体时 id 的允许字符（id 会进文件名，所以收紧：不含路径分隔符、点、空白）。 */
export const ENTITY_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/

// ───────────── POST /api/mutate 请求 ─────────────

const IdSchema = z.string().min(1)
const RevSchema = z.string().min(1)

/** 改字段（op 可省略）。patch 键必须是实体真实字段、不含 id；值过字段 schema，由 validatePatch 检查。 */
export const UpdateItemSchema = z.strictObject({
  op: z.literal('update').optional(),
  id: IdSchema,
  rev: RevSchema,
  patch: z.record(z.string(), z.unknown()),
  noRenumber: z.boolean().optional(),
})
/** 新建。id 由客户端给（乐观更新要用）；文件名由服务端决定。 */
export const CreateItemSchema = z.strictObject({
  op: z.literal('create'),
  kind: EntityKindSchema,
  entity: z.record(z.string(), z.unknown()),
})
/** 删除任务 = status:dropped + 文件移到 _trash/。只支持 task。 */
export const DropItemSchema = z.strictObject({ op: z.literal('drop'), id: IdSchema, rev: RevSchema })

/**
 * drop 成功后服务端交回的「从哪来、叫什么、原 status」。撤销 drop 时**原样回传**给 restore。
 * 路径一律 vault 相对、正斜杠。服务端对回传的值重新校验（from 只能是 tasks/ 下的 .md，trash 只能是 _trash/ 下一层的 .md）。
 */
const hasBadSeg = (segs: string[]) => segs.some((s) => s === '' || s.startsWith('.') || /[\\:\0]/.test(s))
const isTaskPath = (p: string) => {
  const segs = p.split('/')
  return segs.length >= 2 && segs[0] === 'tasks' && p.toLowerCase().endsWith('.md') && !hasBadSeg(segs)
}
const isTrashPath = (p: string) => {
  const segs = p.split('/')
  return segs.length === 2 && segs[0] === '_trash' && p.toLowerCase().endsWith('.md') && !hasBadSeg(segs)
}
export const TrashedSchema = z.strictObject({
  from: z.string().refine(isTaskPath, { message: '应为 tasks/ 下的 .md 相对路径' }),
  trash: z.string().refine(isTrashPath, { message: '应为 _trash/<文件名>.md' }),
  status: z.enum(['inbox', 'todo', 'doing', 'blocked', 'done']), // 除 dropped 以外的 TASK_STATUSES
})
export type Trashed = z.output<typeof TrashedSchema>

/** 撤销 drop：把 _trash/ 里那份挪回 trashed.from（原路径、原文件名），status 恢复成 trashed.status。rev = drop 结果的 newRev。 */
export const RestoreItemSchema = z.strictObject({ op: z.literal('restore'), id: IdSchema, rev: RevSchema, trashed: TrashedSchema })
/** 撤销 create：真删文件（先备份）。rev 必须是文件当前 rev（= create 的 newRev），被改过就 stale、不删。task / event / thread 都行。 */
export const DiscardItemSchema = z.strictObject({ op: z.literal('discard'), id: IdSchema, rev: RevSchema })

export const MutateItemSchema = z.union([CreateItemSchema, DropItemSchema, RestoreItemSchema, DiscardItemSchema, UpdateItemSchema])
export type MutateItem = z.output<typeof MutateItemSchema>

/** 信封：items 先当 unknown 收，服务端逐项按 op 选 schema，这样错误信息指得出是第几项哪里错。 */
export const MutateEnvelopeSchema = z.object({
  mutationId: z.string().min(1).max(200),
  items: z.array(z.unknown()).min(1).max(500),
})
export const MutateRequestSchema = z.strictObject({
  mutationId: z.string().min(1).max(200),
  items: z.array(MutateItemSchema).min(1).max(500),
})
export type MutateRequest = z.output<typeof MutateRequestSchema>

export function mutateItemSchemaFor(raw: unknown) {
  const op = (raw as { op?: unknown } | null)?.op
  return op === 'create' ? CreateItemSchema : op === 'drop' ? DropItemSchema : op === 'restore' ? RestoreItemSchema : op === 'discard' ? DiscardItemSchema : UpdateItemSchema
}

// ───────────── patch / create 的字段校验 ─────────────

const SHAPES = { task: TaskSchema.shape, event: EventSchema.shape, thread: ThreadSchema.shape } as const
const STRICT = {
  task: z.strictObject(TaskSchema.shape),
  event: z.strictObject(EventSchema.shape),
  thread: z.strictObject(ThreadSchema.shape),
} as const

/** 返回问题列表，空 = 合法。注意不能用 .partial()：Zod 4 会把 default 填进缺省键，等于悄悄覆盖。 */
export function validatePatch(kind: EntityKind, patch: Record<string, unknown>): string[] {
  const shape = SHAPES[kind] as unknown as Record<string, z.ZodType>
  const keys = Object.keys(patch)
  const issues: string[] = keys.length === 0 ? ['patch 不能为空'] : []
  for (const k of keys) {
    if (k === 'id') issues.push('id 不可修改')
    else if (!Object.hasOwn(shape, k)) issues.push(`未知字段 ${k}`)
    else {
      const r = shape[k].safeParse(patch[k])
      if (!r.success) issues.push(`${k}: ${r.error.issues.map((i) => i.message).join('；')}`)
    }
  }
  return issues
}

/** 新建实体：严格（不许未知键），补默认值。 */
export function validateNewEntity(
  kind: EntityKind,
  entity: Record<string, unknown>,
): { ok: true; entity: Record<string, unknown> } | { ok: false; issues: string[] } {
  const r = STRICT[kind].safeParse(entity)
  const issues = r.success ? [] : r.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`)
  if (typeof entity.id === 'string' && !ENTITY_ID_RE.test(entity.id)) issues.push('id: 只允许字母数字、_、-，且以字母数字开头，最长 64 位')
  if (!r.success || issues.length) return { ok: false, issues }
  return { ok: true, entity: r.data as Record<string, unknown> }
}

// ───────────── 响应 ─────────────

const EntityRecord = z.record(z.string(), z.unknown())

export const MutateResultSchema = z.union([
  /** `trashed` 只在 drop 成功时出现：撤销时原样塞进 restore。discard 成功时 newRev = 被删那份内容的 rev。 */
  z.strictObject({ id: IdSchema, ok: z.literal(true), newRev: RevSchema, normalized: z.literal(true).optional(), trashed: TrashedSchema.optional() }),
  z.strictObject({ id: IdSchema, ok: z.literal(false), reason: z.literal('stale'), currentRev: RevSchema, current: EntityRecord }),
  z.strictObject({ id: IdSchema, ok: z.literal(false), reason: z.literal('write_failed'), detail: z.string().min(1) }),
  /** create：id 已被占用（不覆盖）。 */
  z.strictObject({ id: IdSchema, ok: z.literal(false), reason: z.literal('exists') }),
])
export type MutateResult = z.output<typeof MutateResultSchema>

/**
 * 这次请求顺带触发的「同组重新均匀编号」（只改 rank）。出现 = 该组里一批任务的 rev 已经变了，
 * **客户端必须按这里（或 SSE 的 changed）对账所有 id，不能只更新被拖动的那一个。**
 * results 是逐项结果（与 mutate 的 results 同形）；complete=false 时 notAttempted 是没来得及写的 id（见契约 §3.1）。
 */
export const RenumberReportSchema = z.strictObject({
  doOn: z.string().nullable(),
  complete: z.boolean(),
  results: z.array(MutateResultSchema),
  notAttempted: z.array(IdSchema),
})
export type RenumberReport = z.output<typeof RenumberReportSchema>

export const MutateResponseSchema = z.strictObject({
  mutationId: z.string(),
  results: z.array(MutateResultSchema),
  renumbered: z.array(RenumberReportSchema).optional(),
})
export type MutateResponse = z.output<typeof MutateResponseSchema>

export const ServerEventSchema = z.strictObject({
  changed: z.array(z.strictObject({ id: IdSchema, rev: RevSchema })),
  removed: z.array(IdSchema),
  mutationId: z.string().optional(),
})
export type ServerEvent = z.output<typeof ServerEventSchema>

export const SNAPSHOT_ERROR_KINDS = ['invalid', 'duplicate_id', 'parse_error'] as const
export const SnapshotErrorSchema = z.strictObject({
  path: z.string().min(1),
  id: z.string().optional(),
  kind: z.enum(SNAPSHOT_ERROR_KINDS),
  message: z.string(),
})
export type SnapshotError = z.output<typeof SnapshotErrorSchema>

const WithRev = { rev: RevSchema }
export const WorkspaceStateSchema = z.strictObject({ config: WorkspaceConfigSchema, rev: RevSchema })
export const SnapshotSchema = z.strictObject({
  tasks: z.array(z.strictObject({ ...TaskSchema.shape, ...WithRev })),
  events: z.array(z.strictObject({ ...EventSchema.shape, ...WithRev })),
  threads: z.array(z.strictObject({ ...ThreadSchema.shape, ...WithRev })),
  workspace: WorkspaceStateSchema,
  errors: z.array(SnapshotErrorSchema),
})
export type Snapshot = z.output<typeof SnapshotSchema>

export const PutWorkspaceRequestSchema = z.strictObject({ config: WorkspaceConfigSchema, rev: RevSchema })
export const PutWorkspaceResultSchema = z.union([
  z.strictObject({ ok: z.literal(true), newRev: RevSchema }),
  z.strictObject({ ok: z.literal(false), reason: z.literal('stale'), currentRev: RevSchema, current: WorkspaceConfigSchema }),
])
export type PutWorkspaceResult = z.output<typeof PutWorkspaceResultSchema>
export type PutWorkspaceRequest = z.output<typeof PutWorkspaceRequestSchema>

/** 400 / 404 / 413 / 415 等传输层、校验层错误的统一 body。 */
export const ApiErrorSchema = z.object({
  error: z.string(),
  message: z.string(),
  issues: z.array(z.string()).optional(),
  ids: z.array(z.string()).optional(),
})
export type ApiError = z.output<typeof ApiErrorSchema>
