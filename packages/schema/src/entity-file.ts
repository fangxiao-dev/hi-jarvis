import { createHash } from 'node:crypto'
import { Document, type YAMLMap, isScalar } from 'yaml'
import type { ZodError } from 'zod'
import { EventSchema, TaskSchema, ThreadSchema, type Event, type Task, type Thread } from './entities'
import { readParts, render, serializeTask, yamlText } from './task-file'

/**
 * 三种实体统一的「文件 ↔ 实体」入口。Task 的写回委托 task-file.ts；Event / Thread 用同样的 Document 手法
 * （只改变了的字段，注释和键序保留）。Event / Thread 没有 notes：正文原样保留，不进实体。
 */
export type EntityKind = 'task' | 'event' | 'thread'
export type AnyEntity = Task | Event | Thread

export const ENTITY_SCHEMAS = { task: TaskSchema, event: EventSchema, thread: ThreadSchema } as const

/** rev = 原文内容 sha256。所有 rev 都必须经此函数（或 parseTaskFile 的同一算法）产生。 */
export const revOfRaw = (raw: string): string => createHash('sha256').update(raw).digest('hex')

/**
 * code=parse_error：不是合法的 frontmatter 文件（无 frontmatter / 多文档 / 锚点 / YAML 语法错）；
 * code=invalid：结构对，但字段没过校验。id 尽力从 frontmatter 取，取不到就没有。
 */
export class EntityFileError extends Error {
  constructor(
    readonly code: 'parse_error' | 'invalid',
    message: string,
    readonly id?: string,
  ) {
    super(message)
    this.name = 'EntityFileError'
  }
}

type Parsed = { success: true; data: AnyEntity } | { success: false; error: ZodError }

function describeIssues(data: unknown, error: ZodError): string {
  return error.issues
    .map((i) => {
      const path = i.path.map(String)
      let v: unknown = data
      for (const p of path) v = (v as Record<string, unknown> | undefined)?.[p]
      return `${path.join('.') || '(root)'}: ${i.message}${v === undefined ? '' : `（原值 ${JSON.stringify(v)}）`}`
    })
    .join('；')
}

function validate(kind: EntityKind, data: unknown): AnyEntity {
  const r = ENTITY_SCHEMAS[kind].safeParse(data) as unknown as Parsed
  if (r.success) return r.data
  const id = (data as { id?: unknown } | null)?.id
  throw new EntityFileError('invalid', `${kind} 校验失败：${describeIssues(data, r.error)}`, typeof id === 'string' && id ? id : undefined)
}

export function parseEntityFile(kind: EntityKind, raw: string): { entity: AnyEntity; rev: string } {
  let parts: ReturnType<typeof readParts>
  let data: Record<string, unknown>
  try {
    parts = readParts(raw)
    data = (parts.doc.toJS() ?? {}) as Record<string, unknown>
  } catch (e) {
    throw new EntityFileError('parse_error', e instanceof Error ? e.message : String(e))
  }
  const entity = validate(kind, kind === 'task' ? { ...data, notes: parts.body } : data)
  return { entity, rev: revOfRaw(raw) }
}

const LAYOUT = {
  event: { keys: ['id', 'title', 'date', 'end_date', 'kind', 'thread'], optional: ['end_date', 'thread'] },
  thread: { keys: ['id', 'title', 'domain', 'color', 'state', 'canvas', 'rank'], optional: ['canvas', 'rank'] },
} as const

function serializeFrontmatterEntity(kind: 'event' | 'thread', entity: unknown, originalRaw?: string | null): string {
  const keys: readonly string[] = LAYOUT[kind].keys
  const optional: readonly string[] = LAYOUT[kind].optional
  const next = validate(kind, entity) as unknown as Record<string, unknown>
  const parts = originalRaw == null ? null : readParts(originalRaw)
  const old = parts ? (validate(kind, parts.doc.toJS()) as unknown as Record<string, unknown>) : null
  const doc: Document = parts ? parts.doc : new Document({})
  const map = doc.contents as YAMLMap

  for (const k of keys) {
    const v = next[k]
    if (old && JSON.stringify(old[k]) === JSON.stringify(v)) continue
    if (optional.includes(k) && v === null) {
      doc.delete(k)
    } else if (map.has(k)) {
      doc.set(k, v)
    } else {
      const later = keys.slice(keys.indexOf(k) + 1)
      const at = map.items.findIndex((p) => isScalar(p.key) && later.includes(String(p.key.value)))
      const pair = doc.createPair(k, v)
      if (at < 0) map.items.push(pair)
      else map.items.splice(at, 0, pair)
    }
  }
  return render(yamlText(doc), parts ? parts.body : '')
}

/** originalRaw 缺省 = 新文件（canonical 键序）。校验失败抛 EntityFileError / TaskFileError。 */
export function serializeEntity(kind: EntityKind, entity: unknown, originalRaw?: string | null): string {
  return kind === 'task' ? serializeTask(entity as Task, originalRaw) : serializeFrontmatterEntity(kind, entity, originalRaw)
}
