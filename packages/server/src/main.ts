import type { Server } from 'node:http'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { webDist } from './app'
import { serve } from '@hono/node-server'
import { loadConfig } from './config'
import { StartupError, errCode, errMsg } from './errors'
import { createServer } from './index'

function listen(app: { fetch: (req: Request) => Response | Promise<Response> }, hostname: string, port: number): Promise<Server> {
  return new Promise((resolve, reject) => {
    const server = serve({ fetch: app.fetch, hostname, port }) as Server
    server.once('error', (e) => {
      if (errCode(e) === 'EADDRINUSE') reject(new StartupError(`端口 ${hostname}:${port} 已被占用（是否已有一个服务进程在运行？改 vault.config.json 的 port，或先停掉那个进程）`, { cause: e }))
      else if (errCode(e) === 'EACCES') reject(new StartupError(`没有权限监听 ${hostname}:${port}`, { cause: e }))
      else reject(e)
    })
    server.once('listening', () => resolve(server))
  })
}

async function main(): Promise<void> {
  const cfg = loadConfig()
  if (!existsSync(join(webDist, 'index.html'))) console.warn('前端还没构建，先在仓库根目录运行 pnpm build（开发时可使用 pnpm dev）')
  const srv = await createServer({ vault: cfg.vault, allowedHosts: cfg.allowedHosts, ...(cfg.indexPath ? { indexPath: cfg.indexPath } : {}) })
  let http: Server
  try {
    http = await listen(srv.app, cfg.host, cfg.port)
  } catch (e) {
    await srv.close()
    throw e
  }
  console.log(`itinerary server  http://${cfg.host}:${cfg.port}\n  vault  ${cfg.vault}\n  index  ${srv.indexPath}\n  config ${cfg.configPath}`)

  let stopping = false
  const stop = async (signal: string) => {
    if (stopping) return
    stopping = true
    console.log(`\n${signal}：正在关闭…`)
    await srv.close() // 先结束 SSE 流，否则 http.close() 会一直等长连接
    http.close()
    http.closeAllConnections?.()
    process.exit(0)
  }
  process.on('SIGINT', () => void stop('SIGINT'))
  process.on('SIGTERM', () => void stop('SIGTERM'))
}

main().catch((e) => {
  if (e instanceof StartupError) console.error(`启动失败：${e.message}`)
  else console.error(`启动失败（未预期的错误）：${errMsg(e)}\n${e instanceof Error ? e.stack : ''}`)
  process.exit(1)
})
