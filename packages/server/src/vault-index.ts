import type { Dirent } from 'node:fs'
import { lstat, readdir, readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { EntityFileError, parseEntityFile, revOfRaw, type EntityKind } from '@itinerary/schema'
import type { IndexDb, Row } from './db'
import { errCode, errMsg } from './errors'
import { KeyedQueue } from './queue'

/** 实体目录 → 种类。vault 里只有这三个目录会被扫描；其余（assets、.backup、_trash、.index…）一律不碰。 */
export const ENTITY_DIRS: Record<string, EntityKind> = { tasks: 'task', events: 'event', threads: 'thread' }

export function kindOfPath(rel: string): EntityKind | undefined {
  const i = rel.indexOf('/')
  if (i < 0 || !rel.toLowerCase().endsWith('.md')) return undefined
  const dir = rel.slice(0, i)
  return Object.hasOwn(ENTITY_DIRS, dir) ? ENTITY_DIRS[dir] : undefined
}

/** 一次同步对「前端可见集合」造成的变化。 */
export interface ChangeSet {
  changed: { id: string; rev: string }[]
  removed: string[]
  /** 文件被真正删除（路径从磁盘消失）且全 vault 再没有这个 id 的 task：要去清引用它的 parent。 */
  goneTasks: string[]
}
export const emptyChange = (): ChangeSet => ({ changed: [], removed: [], goneTasks: [] })

/** 按时间顺序把 from 并进 into：同一个 id 以后到的为准。 */
export function mergeChange(into: ChangeSet, from: ChangeSet): ChangeSet {
  for (const c of from.changed) {
    into.removed = into.removed.filter((id) => id !== c.id)
    into.changed = [...into.changed.filter((x) => x.id !== c.id), c]
  }
  for (const id of from.removed) {
    into.changed = into.changed.filter((x) => x.id !== id)
    if (!into.removed.includes(id)) into.removed.push(id)
  }
  for (const id of from.goneTasks) if (!into.goneTasks.includes(id)) into.goneTasks.push(id)
  return into
}

interface Cand {
  rel: string
  mtimeMs: number
  size: number
}

async function walk(root: string): Promise<Cand[]> {
  const out: Cand[] = []
  const visit = async (dirRel: string): Promise<void> => {
    let entries: Dirent[]
    try {
      entries = await readdir(join(root, dirRel), { withFileTypes: true })
    } catch {
      return // 目录不存在 / 刚被删：当作空
    }
    await Promise.all(
      entries.map(async (e) => {
        if (e.name.startsWith('.')) return
        const rel = `${dirRel}/${e.name}`
        if (e.isDirectory()) return visit(rel)
        // isFile() 对符号链接为 false：符号链接的实体文件不读不写（写会把链接本身替换掉）
        if (e.isFile() && e.name.toLowerCase().endsWith('.md')) {
          try {
            const s = await stat(join(root, rel))
            out.push({ rel, mtimeMs: s.mtimeMs, size: s.size })
          } catch {
            /* 扫描途中被删 */
          }
        }
      }),
    )
  }
  await Promise.all(Object.keys(ENTITY_DIRS).map((d) => visit(d)))
  return out
}

async function statEntity(root: string, rel: string): Promise<Cand | null> {
  if (!kindOfPath(rel)) return null
  try {
    const s = await lstat(join(root, rel))
    return s.isFile() ? { rel, mtimeMs: s.mtimeMs, size: s.size } : null
  } catch {
    return null
  }
}

export type SyncMode =
  /** 只处理这几个路径（写入器用：不顺带吞掉别人的外部改动，否则会被误记成自己的事件）。 */
  | { paths: string[] }
  /** 全量对账：遍历磁盘，dirty 里的路径（或 'all'）强制重读，其余按 mtime+size 判断。 */
  | { scan: 'all' | ReadonlySet<string> }

/**
 * 索引的唯一写入者。所有对 SQLite 的改动都经 syncLocked，且都在同一把锁里——
 * 写入器的「rename + 同步索引」也在这把锁里，所以 watcher 永远不会在两者之间插进来抢走这次变更。
 */
export class VaultIndex {
  private readonly lock = new KeyedQueue()
  /** 读文件遇到非 ENOENT 的瞬时错误（EBUSY 等）：保留旧行，交给调用方稍后重试。 */
  onTransient: (rel: string, e: unknown) => void = () => {}

  constructor(
    readonly root: string,
    readonly db: IndexDb,
  ) {}

  exclusive<T>(fn: () => Promise<T>): Promise<T> {
    return this.lock.run('index', fn)
  }

  sync(mode: SyncMode): Promise<ChangeSet> {
    return this.exclusive(() => this.syncLocked(mode))
  }

  /** 必须在 exclusive 里调用。 */
  async syncLocked(mode: SyncMode): Promise<ChangeSet> {
    const cands = new Map<string, Cand | null>()
    let force: (rel: string) => boolean
    if ('paths' in mode) {
      for (const rel of new Set(mode.paths)) cands.set(rel, await statEntity(this.root, rel))
      force = () => true
    } else {
      for (const c of await walk(this.root)) cands.set(c.rel, c)
      for (const r of this.db.allRows()) if (!cands.has(r.path)) cands.set(r.path, null)
      const dirty = mode.scan
      force = (rel) => dirty === 'all' || dirty.has(rel)
    }

    const ups: Row[] = []
    const dels: string[] = []
    const touched = new Set<string>()
    const deletedTaskIds = new Set<string>()
    const remove = (rel: string, old: Row | undefined) => {
      if (!old) return
      dels.push(rel)
      if (old.id) touched.add(old.id)
      if (old.kind === 'task' && old.status === 'ok' && old.id) deletedTaskIds.add(old.id)
    }

    for (const [rel, cand] of cands) {
      const old = this.db.getRow(rel)
      if (!cand) {
        remove(rel, old)
        continue
      }
      if (old && !force(rel) && old.mtime_ms === cand.mtimeMs && old.size === cand.size) continue
      const row = await this.loadRow(cand)
      if (row === 'transient') continue
      if (row === null) {
        remove(rel, old)
        continue
      }
      ups.push(row)
      if (row.id) touched.add(row.id)
      if (old?.id) touched.add(old.id)
    }

    if (!ups.length && !dels.length) return emptyChange()

    const before = this.view(touched)
    this.db.apply(ups, dels)
    const after = this.view(touched)

    const cs = emptyChange()
    for (const [id, rev] of after) if (before.get(id) !== rev) cs.changed.push({ id, rev })
    for (const id of before.keys()) if (!after.has(id)) cs.removed.push(id)
    cs.goneTasks = [...deletedTaskIds].filter((id) => this.db.rowsById(id).length === 0)
    return cs
  }

  /** id → rev，只含前端可见的实体。 */
  private view(ids: Set<string>): Map<string, string> {
    const m = new Map<string, string>()
    for (const id of ids) {
      const r = this.db.visibleRow(id)
      if (r) m.set(id, r.rev)
    }
    return m
  }

  /** null = 文件已不存在；'transient' = 读失败但文件还在。stat 取在读之前：读到比 stat 更新的内容只会多读一次。 */
  private async loadRow(c: Cand): Promise<Row | null | 'transient'> {
    let raw: string
    try {
      raw = await readFile(join(this.root, c.rel), 'utf8')
    } catch (e) {
      if (errCode(e) === 'ENOENT') return null
      this.onTransient(c.rel, e)
      return 'transient'
    }
    const kind = kindOfPath(c.rel) as EntityKind
    const base = { path: c.rel, kind, mtime_ms: c.mtimeMs, size: c.size }
    try {
      const { entity, rev } = parseEntityFile(kind, raw)
      return { ...base, status: 'ok', id: entity.id, rev, data: JSON.stringify(entity), message: null }
    } catch (e) {
      const err = e instanceof EntityFileError ? e : undefined
      return {
        ...base,
        status: err?.code ?? 'parse_error',
        id: err?.id ?? null,
        rev: revOfRaw(raw),
        data: null,
        message: errMsg(e),
      }
    }
  }
}
