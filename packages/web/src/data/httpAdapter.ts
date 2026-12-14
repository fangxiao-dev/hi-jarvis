/*
 * 真后端的 adapter（packages/server）。已对着实测响应核对过（见 httpAdapter.test.ts + 真服务端到端）。
 *
 *  - 每个 2xx 响应都过 @itinerary/schema 的 Zod 校验：契约漂移会在边界上就报错，而不是在 UI 里变成 undefined。
 *  - 非 2xx：保留服务端的 {error, message, issues?, ids?}，抛 AdapterError（commit 当整批失败）。
 *    400 的 issues[] 说明是哪一项哪个字段不合法；404 的 ids[] 是不存在的 id。
 *  - 200 + 逐项失败（stale / write_failed / exists）不抛，调用方逐项看。
 *  - SSE：EventSource + onmessage。服务端只发纯 `data:` 帧；心跳是注释，不会触发 onmessage。
 *    纯网络断连时 EventSource 自己每 3s 重连，每次重连成功都会再触发 onopen —— 调用方据此整体重取 snapshot。
 *    但 /api/events 一旦返回非 200，EventSource 直接进 readyState=CLOSED、**永不重试**（规范如此）：
 *    subscribe 在 onerror 里识别 CLOSED，自己 close() 并带退避重新 new（见 subscribe）。
 *
 * fetch / EventSource 可注入，测试用。默认走同源 /api（Vite 把它代理到 127.0.0.1:4700）。
 */
import {
  ApiErrorSchema,
  MutateResponseSchema,
  PutWorkspaceResultSchema,
  ServerEventSchema,
  SnapshotSchema,
} from '@itinerary/schema/browser'
import { AdapterError, type Adapter } from './adapter'

type Parser<T> = { safeParse(v: unknown): { success: true; data: T } | { success: false; error: { message: string } } }

export interface HttpAdapterOptions {
  base?: string
  fetch?: typeof fetch
  EventSource?: typeof EventSource
  /** SSE 进入 CLOSED 后自己重连的退避：1s、2s、4s… 封顶 maxMs；连续失败超过 maxAttempts 次放弃（onGiveUp）。 */
  reconnect?: { baseMs?: number; maxMs?: number; maxAttempts?: number }
}

/** EventSource.CLOSED。写成常量：测试里注入的假 EventSource 没有静态常量。 */
const ES_CLOSED = 2
const DEFAULT_RECONNECT = { baseMs: 1000, maxMs: 15_000, maxAttempts: 20 }

async function errorFrom(res: Response): Promise<AdapterError> {
  let text = ''
  try {
    text = await res.text()
  } catch {
    /* 读不出 body：只有状态码 */
  }
  let body
  try {
    const r = ApiErrorSchema.safeParse(JSON.parse(text))
    if (r.success) body = r.data
  } catch {
    /* 不是 JSON（比如 Vite 代理连不上后端时的 502 纯文本） */
  }
  const detail = body ? `${body.error}：${body.message}` : text.slice(0, 120) || res.statusText
  return new AdapterError(`${res.status} ${detail}`, res.status, body)
}

async function read<T>(res: Response, schema: Parser<T>, what: string): Promise<T> {
  if (!res.ok) throw await errorFrom(res)
  let raw: unknown
  try {
    raw = await res.json()
  } catch {
    throw new AdapterError(`${what}：响应不是 JSON`, res.status)
  }
  const r = schema.safeParse(raw)
  if (!r.success) throw new AdapterError(`${what}：响应不符合契约 —— ${r.error.message.slice(0, 300)}`, res.status)
  return r.data
}

export function createHttpAdapter(opts: HttpAdapterOptions = {}): Adapter {
  const base = opts.base ?? ''
  // 不能把 window.fetch 直接存成属性再调用：会 Illegal invocation。包一层。
  const doFetch: typeof fetch = opts.fetch ?? ((...a) => fetch(...a))
  const json = (method: string, body: unknown): RequestInit => ({
    method,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })

  return {
    kind: 'http',
    async getSnapshot() {
      return read(await doFetch(`${base}/api/snapshot`), SnapshotSchema, 'GET /api/snapshot')
    },
    async mutate(req) {
      return read(await doFetch(`${base}/api/mutate`, json('POST', req)), MutateResponseSchema, 'POST /api/mutate')
    },
    async putWorkspace(req) {
      return read(await doFetch(`${base}/api/workspace`, json('PUT', req)), PutWorkspaceResultSchema, 'PUT /api/workspace')
    },
    subscribe({ onEvent, onOpen, onError, onGiveUp }) {
      const ES = opts.EventSource ?? EventSource
      const { baseMs, maxMs, maxAttempts } = { ...DEFAULT_RECONNECT, ...opts.reconnect }
      let es: EventSource | null = null
      let timer: ReturnType<typeof setTimeout> | undefined
      let stopped = false
      let failures = 0 // 连续「进了 CLOSED」的次数；一次 onopen 清零

      const connect = () => {
        const cur = new ES(`${base}/api/events`)
        es = cur
        cur.onopen = () => {
          failures = 0
          onOpen?.()
        }
        cur.onerror = () => {
          if (stopped || es !== cur) return
          onError?.()
          // CONNECTING：浏览器自己在重试（纯网络断连，每 3s 一次），重连成功会再触发 onopen —— 不插手。
          // CLOSED：规范规定 /api/events 返回**非 200**（Vite 代理连不上后端的 502、服务关闭窗口里的 503 closing）
          // 时 EventSource 直接放弃、永不重试 —— 我们接手：自己关掉，退避后重新 new。
          if (cur.readyState !== ES_CLOSED) return
          cur.close()
          es = null
          failures++
          if (failures > maxAttempts) {
            onGiveUp?.()
            return
          }
          timer = setTimeout(connect, Math.min(baseMs * 2 ** (failures - 1), maxMs))
        }
        cur.onmessage = (m) => {
          let raw: unknown
          try {
            raw = JSON.parse(m.data)
          } catch {
            return
          }
          const r = ServerEventSchema.safeParse(raw)
          if (r.success) onEvent(r.data)
          else console.warn('[httpAdapter] 忽略不符合契约的 SSE 帧', r.error.message)
        }
      }

      connect()
      return () => {
        stopped = true
        clearTimeout(timer)
        es?.close()
      }
    },
  }
}
