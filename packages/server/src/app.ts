import { Hono } from 'hono'
import { fileURLToPath } from 'node:url'
import { serveAsset } from './asset'
import { errMsg } from './errors'
import type { Service } from './service'
import { readStatic } from './static'

/** 前端构建产物目录：相对本文件定位的绝对路径，与进程 cwd 无关。 */
export const webDist = fileURLToPath(new URL('../../web/dist/', import.meta.url))

const MAX_BODY = 5 * 1024 * 1024
const LOOPBACK_HOST = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i
const LOOPBACK_NAME = new Set(['localhost', '127.0.0.1', '[::1]'])
const HEARTBEAT_MS = 15_000

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8' } })
const fail = (status: number, error: string, message: string) => json({ error, message }, status)

/** 读 JSON 请求体。要求 content-type: application/json：纯文本表单跨站 POST 到本地端口会被挡在这里。 */
async function readJson(req: Request): Promise<{ ok: true; value: unknown } | { ok: false; res: Response }> {
  if (!/^application\/json\b/i.test(req.headers.get('content-type') ?? '')) {
    return { ok: false, res: fail(415, 'unsupported_media_type', '请求必须是 content-type: application/json') }
  }
  const declared = Number(req.headers.get('content-length') ?? 0)
  if (declared > MAX_BODY) return { ok: false, res: fail(413, 'payload_too_large', '请求体过大') }
  const text = await req.text()
  if (text.length > MAX_BODY) return { ok: false, res: fail(413, 'payload_too_large', '请求体过大') }
  try {
    return { ok: true, value: JSON.parse(text) }
  } catch {
    return { ok: false, res: fail(400, 'invalid_json', '请求体不是合法 JSON') }
  }
}

export function buildApp(svc: Service, dist = webDist, allowedHosts: string[] = []): Hono {
  const app = new Hono()
  const extra = new Set(allowedHosts.map((h) => h.toLowerCase()))
  const hostOk = (hostHeader: string) => LOOPBACK_HOST.test(hostHeader) || extra.has(hostHeader.replace(/:\d+$/, '').toLowerCase())

  // 本服务没有认证，唯一的防线是「只服务本机页面」：Host / Origin 必须是回环地址（防 DNS rebinding 与跨站调用）。
  app.use('*', async (c, next) => {
    if (svc.closed) return fail(503, 'closing', '服务正在关闭')
    const host = c.req.header('host')
    if (host && !hostOk(host)) return fail(403, 'forbidden_host', `不接受 Host: ${host}`)
    const origin = c.req.header('origin')
    if (origin) {
      let name = ''
      try {
        name = new URL(origin).hostname
      } catch {
        /* name 留空 → 拒绝 */
      }
      if (!LOOPBACK_NAME.has(name) && !extra.has(name.toLowerCase())) return fail(403, 'forbidden_origin', `不接受 Origin: ${origin}`)
    }
    await next()
  })
  app.onError((e) => {
    console.error(`[http] ${errMsg(e)}`)
    return fail(500, 'internal', errMsg(e))
  })

  app.get('/api/snapshot', async () => json(await svc.snapshot()))

  app.post('/api/mutate', async (c) => {
    const body = await readJson(c.req.raw)
    if (!body.ok) return body.res
    const r = await svc.mutate(body.value)
    return json(r.body, r.status)
  })

  app.get('/api/workspace', async () => json(await svc.getWorkspace()))
  app.put('/api/workspace', async (c) => {
    const body = await readJson(c.req.raw)
    if (!body.ok) return body.res
    const r = await svc.putWorkspace(body.value)
    return json(r.body, r.status)
  })

  app.get('/api/asset', (c) => serveAsset(svc.root, c.req.query('path')))

  app.get('/api/events', () => {
    const enc = new TextEncoder()
    let unsubscribe = () => {}
    let heartbeat: ReturnType<typeof setInterval> | undefined
    const stream = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(enc.encode(': ok\n\n')) // 立刻 flush：订阅此刻已生效，之后的写入一定能收到
        unsubscribe = svc.bus.subscribe({
          send: (ev) => c.enqueue(enc.encode(`data: ${JSON.stringify(ev)}\n\n`)),
          end: () => {
            clearInterval(heartbeat)
            c.close()
          },
        })
        heartbeat = setInterval(() => {
          try {
            c.enqueue(enc.encode(': hb\n\n'))
          } catch {
            clearInterval(heartbeat)
          }
        }, HEARTBEAT_MS)
        heartbeat.unref()
      },
      cancel() {
        clearInterval(heartbeat)
        unsubscribe()
      },
    })
    return new Response(stream, {
      headers: {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-cache, no-transform',
        'x-accel-buffering': 'no',
      },
    })
  })

  // API（包括未知接口）绝不进入静态文件或 SPA fallback。
  app.get('*', async (c, next) => {
    if (c.req.path === '/api' || c.req.path.startsWith('/api/')) return next()
    return (await readStatic(dist, c.req.path)) ?? (await readStatic(dist, '/index.html')) ?? next()
  })
  app.notFound(() => fail(404, 'not_found', '没有这个接口'))
  return app
}
