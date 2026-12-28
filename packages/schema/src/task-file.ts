import { createHash } from 'node:crypto'
import { Document, YAMLMap, isAlias, isScalar, parseAllDocuments, visit } from 'yaml'
import { TaskSchema, type Task } from './entities'

/**
 * Task 文件 = YAML frontmatter + Markdown 正文（正文即 notes）。
 * 读用 yaml 的 Document API，写也用它：只改变了的字段，注释和键序原样保留。
 * canonical = LF、无 BOM、单文档、无锚点、块风格、不折行；键序见 KEYS，空的可选字段省略。
 */
export class TaskFileError extends Error {
  readonly issues: string[]
  constructor(message: string, issues: string[] = []) {
    super(issues.length ? `${message}：${issues.join('；')}` : message)
    this.name = 'TaskFileError'
    this.issues = issues
  }
}

const KEYS = ['id', 'title', 'status', 'do_on', 'done_on', 'due', 'rank', 'thread', 'parent', 'links'] as const
const OPTIONAL = new Set<string>(['do_on', 'done_on', 'due', 'thread', 'parent', 'links'])

export type Parts = { doc: Document.Parsed; body: string }

/** 低层：拆出 frontmatter Document 与正文，供 entity-file.ts 复用。 */
export function readParts(raw: string): Parts {
  const text = (raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw).replace(/\r\n/g, '\n')
  const open = /^---[ \t]*\n/.exec(text)
  if (!open) throw new TaskFileError('缺少 frontmatter：文件必须以 --- 开头')
  const close = /^---[ \t]*(?:\n|$)/gm
  close.lastIndex = open[0].length
  const end = close.exec(text)
  if (!end) throw new TaskFileError('frontmatter 没有闭合：找不到单独成行的 ---')

  const docs = parseAllDocuments(text.slice(open[0].length, end.index)) as Document.Parsed[]
  if (docs.length === 0) throw new TaskFileError('frontmatter 为空')
  if (docs.length > 1) throw new TaskFileError('frontmatter 含多文档（multiple documents），不支持')
  const doc = docs[0]
  if (doc.errors.length) throw new TaskFileError('frontmatter 不是合法 YAML', doc.errors.map((e) => e.message))
  visit(doc, {
    Node(_k, node) {
      if (isAlias(node) || (node as { anchor?: string }).anchor) throw new TaskFileError('frontmatter 含锚点/别名（anchor/alias），不支持')
    },
  })
  if (!(doc.contents instanceof YAMLMap)) throw new TaskFileError('frontmatter 必须是键值映射')
  return { doc, body: text.slice(end.index + end[0].length) }
}

/** 规范化后的 frontmatter 文本：行内 flow 改块风格、不折行。 */
export function yamlText(doc: Document): string {
  visit(doc, {
    Collection(_k, node) {
      node.flow = false
    },
  })
  return doc.toString({ lineWidth: 0 })
}

export const render = (yaml: string, body: string) => `---\n${yaml}---\n${body}`

/** 校验并给出可读错误：字段名 + 原值。 */
function validate(data: unknown): Task {
  const r = TaskSchema.safeParse(data)
  if (r.success) return r.data
  throw new TaskFileError(
    'Task 校验失败',
    r.error.issues.map((i) => {
      const path = i.path.map(String)
      let v: unknown = data
      for (const p of path) v = (v as Record<string, unknown> | undefined)?.[p]
      return `${path.join('.') || '(root)'}: ${i.message}${v === undefined ? '' : `（原值 ${JSON.stringify(v)}）`}`
    }),
  )
}

const taskOf = ({ doc, body }: Parts) => validate({ ...doc.toJS(), notes: body })

/** rev = 原文内容 hash。服务端专用（node:crypto）。 */
export function parseTaskFile(raw: string): { task: Task; rev: string } {
  return { task: taskOf(readParts(raw)), rev: createHash('sha256').update(raw).digest('hex') }
}

/** raw 已经是 canonical，即 parse → 规范化输出 与原文逐字节相同。 */
export function isCanonical(raw: string): boolean {
  try {
    const { doc, body } = readParts(raw)
    return render(yamlText(doc), body) === raw
  } catch {
    return false
  }
}

/**
 * 把 task 写回 originalRaw：只动变了的字段（注释、键序保留），正文换成 notes。
 * originalRaw 为空 = 新文件，按 canonical 键序生成。非 canonical 的原文会被整体规范化一次。
 */
export function serializeTask(task: Task, originalRaw?: string | null): string {
  const next = validate(task)
  const parts = originalRaw == null ? null : readParts(originalRaw)
  const old = parts && taskOf(parts)
  const doc: Document = parts ? parts.doc : new Document({})
  const map = doc.contents as YAMLMap

  for (const k of KEYS) {
    const v = next[k]
    if (k === 'done_on' && v === undefined) { doc.delete(k); continue }
    // 旧文件的 `status: inbox` 读出来已经是 todo（见 entities.ts），「没变」会让它原样留在磁盘上；这里认出来，顺手改成 todo（ADR-0013 的迁移，只在这个任务被写入时发生）。
    const legacyOnDisk = k === 'status' && doc.get('status') === 'inbox'
    if (old && !legacyOnDisk && JSON.stringify(old[k]) === JSON.stringify(v)) continue
    const existing = map.items.find((pair) => isScalar(pair.key) && pair.key.value === k)
    const hasComment = existing && [existing.key, existing.value].some((node) =>
      node && typeof node === 'object' && ('comment' in node && node.comment || 'commentBefore' in node && node.commentBefore))
    if (OPTIONAL.has(k) && (v === null || (Array.isArray(v) && v.length === 0)) && !hasComment) {
      doc.delete(k)
    } else if (map.has(k)) {
      doc.set(k, Array.isArray(v) ? doc.createNode(v) : v)
    } else if (OPTIONAL.has(k) && (v === null || (Array.isArray(v) && v.length === 0))) {
      continue
    } else {
      // 新键插到第一个「键序更靠后」的键之前，保持 canonical 键序
      const later: readonly string[] = KEYS.slice(KEYS.indexOf(k) + 1)
      const at = map.items.findIndex((p) => isScalar(p.key) && later.includes(String(p.key.value)))
      const pair = doc.createPair(k, Array.isArray(v) ? doc.createNode(v) : v)
      if (at < 0) map.items.push(pair)
      else map.items.splice(at, 0, pair)
    }
  }
  return render(yamlText(doc), next.notes.replace(/\r\n/g, '\n'))
}
