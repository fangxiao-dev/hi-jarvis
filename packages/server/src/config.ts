import { existsSync, readFileSync } from 'node:fs'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { z } from 'zod'
import { StartupError, errMsg } from './errors'

const ConfigFileSchema = z.strictObject({
  /** vault 目录；相对路径相对于配置文件所在目录。 */
  vault: z.string().min(1),
  /**
   * 派生索引（SQLite）的**文件**路径；相对路径同样相对配置文件所在目录（不是 cwd）。
   * 不写 = `<vault>/.index/index.db`（行为不变）。vault 放在云盘同步目录时指到同步目录之外：云盘不看 .gitignore，
   * 会去扫描 / 锁 SQLite 文件。索引永远可丢弃（ADR-0005），换位置只是下次启动重建一次。
   */
  indexPath: z.string().min(1).optional(),
  /** 只允许回环地址：本服务没有认证。 */
  host: z.enum(['127.0.0.1', 'localhost', '::1']).default('127.0.0.1'),
  port: z.number().int().min(1).max(65535).default(4700),
  /** 额外放行的 Host 主机名（不含端口），如 tailscale serve 的 xxx.ts.net。默认空 = 只认回环；仍只监听回环，由 serve 转发进来。 */
  allowedHosts: z.array(z.string().min(1)).default([]),
  /** JSON 没有注释：`"//"` 键只用来在配置里写说明，内容被忽略（vault.config.example.json 用它）。 */
  '//': z.union([z.string(), z.array(z.string())]).optional(),
})

export interface ServerConfig {
  vault: string
  /** 已解析成绝对路径；没配置 = undefined（createServer 用默认的 `<vault>/.index/index.db`）。 */
  indexPath?: string
  host: string
  port: number
  allowedHosts: string[]
  configPath: string
}

/** --config <path> > 环境变量 ITINERARY_CONFIG > 从当前目录往上找 vault.config.json > 仓库根（相对本文件）。 */
function locate(argv: string[], env: NodeJS.ProcessEnv): string {
  const i = argv.indexOf('--config')
  const explicit = i >= 0 ? argv[i + 1] : env.ITINERARY_CONFIG
  if (i >= 0 && !explicit) throw new StartupError('--config 后面需要一个文件路径')
  if (explicit) return resolve(explicit)
  for (let dir = process.cwd(), n = 0; n < 6; n++, dir = dirname(dir)) {
    const p = join(dir, 'vault.config.json')
    if (existsSync(p)) return p
  }
  const fromRepo = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'vault.config.json')
  if (existsSync(fromRepo)) return fromRepo
  throw new StartupError('找不到 vault.config.json。复制仓库根的 vault.config.example.json 为 vault.config.json 并填入 vault 目录，或用 --config <path> 指定。')
}

export function loadConfig(argv = process.argv.slice(2), env = process.env): ServerConfig {
  const configPath = locate(argv, env)
  let json: unknown
  try {
    json = JSON.parse(readFileSync(configPath, 'utf8'))
  } catch (e) {
    throw new StartupError(`无法读取配置 ${configPath}：${errMsg(e)}`, { cause: e })
  }
  const r = ConfigFileSchema.safeParse(json)
  if (!r.success) {
    throw new StartupError(`配置 ${configPath} 不合法：${r.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`).join('；')}`)
  }
  const { vault, indexPath, host, port, allowedHosts } = r.data
  const here = dirname(configPath)
  const abs = (p: string) => (isAbsolute(p) ? p : resolve(here, p))
  return { vault: abs(vault), ...(indexPath ? { indexPath: abs(indexPath) } : {}), host, port, allowedHosts: allowedHosts.map((h) => h.toLowerCase()), configPath }
}
