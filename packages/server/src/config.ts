import { existsSync, readFileSync } from 'node:fs'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { z } from 'zod'
import { StartupError, errMsg } from './errors'

const ConfigFileSchema = z.strictObject({
  /** vault 目录；相对路径相对于配置文件所在目录。 */
  vault: z.string().min(1),
  /** 只允许回环地址：本服务没有认证。 */
  host: z.enum(['127.0.0.1', 'localhost', '::1']).default('127.0.0.1'),
  port: z.number().int().min(1).max(65535).default(4700),
})

export interface ServerConfig {
  vault: string
  host: string
  port: number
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
  const { vault, host, port } = r.data
  return { vault: isAbsolute(vault) ? vault : resolve(dirname(configPath), vault), host, port, configPath }
}
