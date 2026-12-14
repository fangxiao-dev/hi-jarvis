import { randomUUID } from 'node:crypto'
import { mkdir, open, readdir, rename as fsRename, rm } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { WriteError, errCode, errMsg } from './errors'
import { KeyedQueue, sleep } from './queue'
import type { ChangeSet, VaultIndex } from './vault-index'

export type RenameFn = (from: string, to: string) => Promise<void>

/** rename 失败后的退避（ms）。共 1 + 5 次尝试，合计等待约 1.2s——Obsidian / 杀毒 / 云盘的占用通常几百毫秒内释放。 */
const BACKOFF_MS = [40, 80, 160, 320, 640]
/** 只有「资源暂时被占」才值得重试；ENOENT / EXDEV / ENOSPC 重试没有意义。 */
const TRANSIENT = new Set(['EBUSY', 'EPERM', 'EACCES', 'EAGAIN', 'EMFILE', 'ENFILE'])
const BACKUP_KEEP_DAYS = 14

const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10)

/**
 * 所有写盘都从这里走（update / create / drop / workspace / 孤儿清理）：
 *   备份原文（先于一切）→ 同目录临时文件 → fsync → rename（带有限退避）→ 在索引锁内同步索引。
 * rename 失败**绝不**退化成截断重写：原文不动，临时文件保留供恢复，抛 WriteError。
 */
export class FileIO {
  private readonly queue = new KeyedQueue()
  private lastPurgeDay = ''

  constructor(
    private readonly root: string,
    private readonly idx: VaultIndex,
    private readonly rename: RenameFn = fsRename,
  ) {}

  /** 写 content 到 rel（vault 相对）。original = 被覆盖的原文（新建为 null）。返回这次写入对索引造成的变化。 */
  async commit(rel: string, original: string | null, content: string): Promise<ChangeSet> {
    const abs = join(this.root, rel)
    if (original !== null) await this.backup(rel, original)
    try {
      await mkdir(dirname(abs), { recursive: true })
    } catch (e) {
      throw new WriteError(`无法创建目录 ${dirname(rel)}：${errMsg(e)}`, { cause: e })
    }
    const tmp = `${abs}.${randomUUID().slice(0, 8)}.tmp`
    try {
      const fh = await open(tmp, 'wx')
      try {
        await fh.writeFile(content, 'utf8')
        await fh.sync()
      } finally {
        await fh.close()
      }
    } catch (e) {
      await rm(tmp, { force: true }).catch(() => {})
      throw new WriteError(`写临时文件失败：${errCode(e) ?? ''} ${errMsg(e)}`, { cause: e })
    }
    const cs = await this.renameWithRetry(tmp, abs, [rel], `新内容保留在 ${basename(tmp)}`)
    await syncDir(dirname(abs))
    return cs
  }

  /** 把 fromRel 移到 toRel（同卷 rename），然后同步索引（源和目标两个路径都对账）。失败抛 WriteError，源文件原样保留。 */
  async move(fromRel: string, toRel: string): Promise<ChangeSet> {
    await mkdir(dirname(join(this.root, toRel)), { recursive: true })
    return this.renameWithRetry(join(this.root, fromRel), join(this.root, toRel), [fromRel, toRel], '文件保持原位')
  }

  /**
   * 物理删除一个文件：**先备份原文**（.backup，fsync），再删，再同步索引。备份失败 = 不删。
   * 只给「撤销新建」用——其余删除一律是 drop（改状态 + 进 _trash）。
   */
  async remove(rel: string, original: string): Promise<ChangeSet> {
    await this.backup(rel, original)
    return this.retrySynced(() => rm(join(this.root, rel)), [rel], '删除失败', '文件保持原位')
  }

  private renameWithRetry(from: string, to: string, syncRels: string[], onFail: string): Promise<ChangeSet> {
    return this.retrySynced(() => this.rename(from, to), syncRels, 'rename 失败', onFail)
  }

  /** 文件操作与「索引同步」放在同一把索引锁里；退避睡眠在锁外，不卡住 watcher 和别的写入。 */
  private async retrySynced(op: () => Promise<void>, syncRels: string[], what: string, onFail: string): Promise<ChangeSet> {
    let last: unknown
    for (let i = 0; i <= BACKOFF_MS.length; i++) {
      const res = await this.idx.exclusive(async () => {
        try {
          await op()
        } catch (e) {
          return { err: e }
        }
        return { cs: await this.idx.syncLocked({ paths: syncRels }) }
      })
      if (res.cs !== undefined) return res.cs
      last = res.err
      if (i === BACKOFF_MS.length || !TRANSIENT.has(errCode(last) ?? '')) break
      await sleep(BACKOFF_MS[i])
    }
    throw new WriteError(`${what}：${errCode(last) ?? ''} ${errMsg(last)}；${onFail}`, { cause: last })
  }

  /** .backup/YYYY-MM-DD.jsonl 追加一行 {path, content, ts}，fsync 后才返回。备份失败 = 不许写。 */
  async backup(rel: string, original: string): Promise<void> {
    try {
      await this.queue.run('backup', async () => {
        const dir = join(this.root, '.backup')
        await mkdir(dir, { recursive: true })
        const now = Date.now()
        const line = `${JSON.stringify({ path: rel, content: original, ts: new Date(now).toISOString() })}\n`
        const fh = await open(join(dir, `${isoDay(now)}.jsonl`), 'a')
        try {
          await fh.writeFile(line, 'utf8')
          await fh.sync()
        } finally {
          await fh.close()
        }
        if (this.lastPurgeDay !== isoDay(now)) {
          this.lastPurgeDay = isoDay(now)
          await this.purgeBackups().catch(() => {})
        }
      })
    } catch (e) {
      throw new WriteError(`备份失败，未写入：${errMsg(e)}`, { cause: e })
    }
  }

  /** 删掉超过 14 天的备份文件。启动时和每天第一次备份时各跑一次。 */
  async purgeBackups(): Promise<void> {
    const dir = join(this.root, '.backup')
    let names: string[]
    try {
      names = await readdir(dir)
    } catch {
      return
    }
    const cutoff = isoDay(Date.now() - BACKUP_KEEP_DAYS * 86_400_000)
    for (const n of names) {
      const m = /^(\d{4}-\d{2}-\d{2})\.jsonl$/.exec(n)
      if (m && m[1] < cutoff) await rm(join(dir, n), { force: true }).catch(() => {})
    }
  }
}

/** best-effort：让 rename 本身落盘。Windows 打不开目录句柄，直接忽略。 */
async function syncDir(dir: string): Promise<void> {
  try {
    const fh = await open(dir, 'r')
    try {
      await fh.sync()
    } finally {
      await fh.close()
    }
  } catch {
    /* 不支持就算了 */
  }
}
