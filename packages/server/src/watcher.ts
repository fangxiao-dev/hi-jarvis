import { relative, sep } from 'node:path'
import { watch } from 'chokidar'
import { StartupError, errMsg } from './errors'
import { ENTITY_DIRS } from './vault-index'

/**
 * chokidar v4（无 glob）：监听 vault 根，但用 ignored 把范围收窄到三个实体目录；
 * 扩展名过滤和去抖都不在这里——事件只当作「该对账了」的信号，真正的差异由 VaultIndex 的磁盘对账算出来，
 * 所以 unlink+add（Obsidian 重命名 / 移动 / 原子保存）不会被误判成「删除+新增」。
 * 返回时 watcher 已 ready：此后发生的外部改动一定会被看见。
 */
export async function startWatcher(root: string, onDirty: (rel: string) => void): Promise<{ close(): Promise<void> }> {
  const toRel = (p: string) => relative(root, p).split(sep).join('/')
  const w = watch(root, {
    ignoreInitial: true,
    ignored: (p: string) => {
      const rel = toRel(p)
      if (rel === '') return false
      const parts = rel.split('/')
      if (parts[0] === '..' || !Object.hasOwn(ENTITY_DIRS, parts[0])) return true
      return parts.slice(1).some((s) => s.startsWith('.'))
    },
  })
  w.on('all', (event, p) => {
    const rel = toRel(p)
    if (event === 'addDir' || event === 'unlinkDir' || rel.toLowerCase().endsWith('.md')) onDirty(rel)
  })
  w.on('error', (e) => console.error(`[watcher] ${errMsg(e)}`))
  try {
    await new Promise<void>((resolve, reject) => {
      w.once('ready', () => resolve())
      w.once('error', reject)
    })
  } catch (e) {
    await w.close().catch(() => {})
    throw new StartupError(`无法监听 vault 目录 ${root}：${errMsg(e)}`, { cause: e })
  }
  return { close: () => w.close() }
}
