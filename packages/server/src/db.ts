import { mkdirSync, rmSync } from 'node:fs'
import { dirname } from 'node:path'
import Database from 'better-sqlite3'
import type { EntityKind } from '@itinerary/schema'
import { StartupError, errMsg } from './errors'

/**
 * 派生索引（ADR-0005）：只为查得快，永远可丢弃。
 * 没有任何字段只活在这里——启动时整库对账（强制重读每个文件，同一个事务里写入），
 * 文件损坏 / 版本不对 / 打不开，一律删掉重建。
 */
export type RowStatus = 'ok' | 'invalid' | 'parse_error'

export interface Row {
  /** vault 相对路径，正斜杠 */
  path: string
  kind: EntityKind
  status: RowStatus
  id: string | null
  /** 原文内容 sha256 */
  rev: string
  mtime_ms: number
  size: number
  /** status=ok：实体 JSON（不含 rev） */
  data: string | null
  /** status!=ok：错误信息 */
  message: string | null
}

const SCHEMA_VERSION = 1
const DDL = `
CREATE TABLE IF NOT EXISTS files (
  path     TEXT PRIMARY KEY,
  kind     TEXT NOT NULL,
  status   TEXT NOT NULL,
  id       TEXT,
  rev      TEXT NOT NULL,
  mtime_ms REAL NOT NULL,
  size     INTEGER NOT NULL,
  data     TEXT,
  message  TEXT
);
CREATE INDEX IF NOT EXISTS files_id ON files(id);
`

function removeDbFiles(file: string): void {
  for (const f of [file, `${file}-wal`, `${file}-shm`, `${file}-journal`]) rmSync(f, { force: true })
}

export class IndexDb {
  private readonly getStmt
  private readonly allStmt
  private readonly byIdStmt
  private readonly childrenStmt
  private readonly applyTx

  private constructor(private readonly db: Database.Database) {
    this.getStmt = db.prepare('SELECT * FROM files WHERE path = ?')
    this.allStmt = db.prepare('SELECT * FROM files ORDER BY path')
    this.byIdStmt = db.prepare('SELECT * FROM files WHERE id = ? ORDER BY path')
    this.childrenStmt = db.prepare(
      "SELECT id FROM files WHERE kind = 'task' AND status = 'ok' AND json_extract(data, '$.parent') = ? ORDER BY path",
    )
    const upsert = db.prepare(
      `INSERT OR REPLACE INTO files (path, kind, status, id, rev, mtime_ms, size, data, message)
       VALUES (@path, @kind, @status, @id, @rev, @mtime_ms, @size, @data, @message)`,
    )
    const del = db.prepare('DELETE FROM files WHERE path = ?')
    this.applyTx = db.transaction((ups: Row[], dels: string[]) => {
      for (const p of dels) del.run(p)
      for (const r of ups) upsert.run(r)
    })
  }

  /** 打不开 / 不是 SQLite / 版本不符 → 删掉重来一次；还不行才算启动失败。 */
  static open(file: string): IndexDb {
    try {
      mkdirSync(dirname(file), { recursive: true })
    } catch (e) {
      throw new StartupError(`无法创建索引目录 ${dirname(file)}：${errMsg(e)}`, { cause: e })
    }
    let last: unknown
    for (let attempt = 0; attempt < 2; attempt++) {
      let db: Database.Database | undefined
      try {
        db = new Database(file)
        db.pragma('journal_mode = WAL')
        db.pragma('synchronous = FULL')
        const v = db.pragma('user_version', { simple: true }) as number
        if (v !== 0 && v !== SCHEMA_VERSION) throw new Error(`索引版本 ${v} ≠ ${SCHEMA_VERSION}`)
        db.exec(DDL)
        db.pragma(`user_version = ${SCHEMA_VERSION}`)
        db.prepare('SELECT count(*) FROM files').get() // 真的读一次：垃圾文件在这里才会报错
        return new IndexDb(db)
      } catch (e) {
        last = e
        try {
          db?.close()
        } catch {
          /* 已经坏了 */
        }
        try {
          removeDbFiles(file)
        } catch (rmErr) {
          throw new StartupError(`索引文件 ${file} 损坏且无法删除（是否已有另一个服务进程在用它？）：${errMsg(rmErr)}`, { cause: rmErr })
        }
      }
    }
    throw new StartupError(`无法打开索引数据库 ${file}：${errMsg(last)}`, { cause: last })
  }

  getRow(path: string): Row | undefined {
    return this.getStmt.get(path) as Row | undefined
  }
  allRows(): Row[] {
    return this.allStmt.all() as Row[]
  }
  rowsById(id: string): Row[] {
    return this.byIdStmt.all(id) as Row[]
  }
  /** 能被前端看见的那一行：status=ok 且全 vault 只有这一个文件用这个 id。重复 id 谁都不可见。 */
  visibleRow(id: string): Row | undefined {
    const ok = this.rowsById(id).filter((r) => r.status === 'ok')
    return ok.length === 1 ? ok[0] : undefined
  }
  childrenOf(parentId: string): string[] {
    return (this.childrenStmt.all(parentId) as { id: string }[]).map((r) => r.id)
  }
  /** 一个事务：要么全进，要么全不进。 */
  apply(upserts: Row[], deletes: string[]): void {
    this.applyTx(upserts, deletes)
  }
  close(): void {
    if (this.db.open) this.db.close()
  }
}
