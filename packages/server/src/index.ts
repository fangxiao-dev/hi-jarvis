import { access, mkdir, stat } from 'node:fs/promises'
import { constants } from 'node:fs'
import { join, resolve } from 'node:path'
import type { Hono } from 'hono'
import { buildApp } from './app'
import { IndexDb } from './db'
import { StartupError, errMsg } from './errors'
import type { RenameFn } from './file-io'
import { Service } from './service'
import { ENTITY_DIRS } from './vault-index'
import { startWatcher } from './watcher'

export { StartupError } from './errors'
export type { RenameFn } from './file-io'

export interface CreateServerOptions {
  /** vault 根目录，必须已存在。 */
  vault: string
  /** 写入提交（临时文件 → 目标）用的 rename，绝对路径。默认 fs.promises.rename。故障注入的唯一入口。 */
  rename?: RenameFn
  /** 默认 <vault>/.index/index.db */
  indexPath?: string
  /** 额外放行的 Host/Origin 主机名（小写、不含端口）。默认空 = 只认回环。 */
  allowedHosts?: string[]
}

export interface ServerHandle {
  /** 只暴露 fetch 语义，测试用 app.request(path, init)，不监听端口；main.ts 把它交给 @hono/node-server。 */
  app: Hono
  indexPath: string
  /** 停 watcher、结束所有 SSE、等在途写入收尾、关库。幂等。 */
  close(): Promise<void>
}

/**
 * resolve 的时刻：首次全量对账已写入索引，watcher 已就绪（此后外部改文件一定会被看见）。
 * 任何启动期问题都抛 StartupError（message 是给人看的一句话），并保证没有遗留的 watcher / 数据库句柄。
 */
export async function createServer(opts: CreateServerOptions): Promise<ServerHandle> {
  const root = resolve(opts.vault)
  try {
    if (!(await stat(root)).isDirectory()) throw new StartupError(`vault 路径不是目录：${root}`)
    await access(root, constants.R_OK | constants.W_OK)
  } catch (e) {
    if (e instanceof StartupError) throw e
    throw new StartupError(`vault 目录不存在或不可读写：${root}（${errMsg(e)}）`, { cause: e })
  }
  try {
    for (const d of Object.keys(ENTITY_DIRS)) await mkdir(join(root, d), { recursive: true })
  } catch (e) {
    throw new StartupError(`无法在 vault 里创建实体目录：${errMsg(e)}`, { cause: e })
  }

  const indexPath = opts.indexPath ? resolve(opts.indexPath) : join(root, '.index', 'index.db')
  const db = IndexDb.open(indexPath)
  const svc = new Service(root, db, opts.rename)
  let watcher: { close(): Promise<void> } | undefined
  try {
    watcher = await startWatcher(root, (rel) => svc.noteDirty(rel))
    await svc.start()
  } catch (e) {
    await watcher?.close().catch(() => {})
    await svc.close().catch(() => {})
    throw e instanceof StartupError ? e : new StartupError(`首次扫描 vault 失败：${errMsg(e)}`, { cause: e })
  }

  let closing: Promise<void> | undefined
  return {
    app: buildApp(svc, undefined, opts.allowedHosts),
    indexPath,
    close() {
      closing ??= (async () => {
        await watcher?.close().catch(() => {})
        await svc.close()
      })()
      return closing
    },
  }
}
