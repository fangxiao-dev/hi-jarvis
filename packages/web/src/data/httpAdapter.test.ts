/*
 * httpAdapter 的契约测试：用 packages/server/contract/*.json（服务端自己的测试校验过它们）当「服务端响应」，
 * 确认前端 adapter 对每种响应的处理——解析、校验、错误保留 body、SSE 帧。
 * 真服务端到端的验证见交付说明（pnpm dev + 浏览器 + 改文件）；这里固定的是 adapter 本身的行为。
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AdapterError } from './adapter'
import { createHttpAdapter } from './httpAdapter'

const fx = (name: string) => JSON.parse(readFileSync(path.resolve(import.meta.dirname, '../../../server/contract', name), 'utf8'))

const reply = (status: number, body: unknown, raw = false) =>
  new Response(raw ? String(body) : JSON.stringify(body), { status, headers: { 'content-type': raw ? 'text/plain' : 'application/json' } })

function adapterWith(res: Response | (() => Response)) {
  const f = vi.fn(async (_url: unknown, _init?: unknown) => (typeof res === 'function' ? res() : res.clone()))
  return { f, a: createHttpAdapter({ fetch: f as unknown as typeof fetch }) }
}

describe('httpAdapter：请求', () => {
  it('getSnapshot：GET /api/snapshot，扁平结构按 schema 解析（rev 与实体字段平铺）', async () => {
    const { f, a } = adapterWith(reply(200, fx('snapshot.flattened.json')))
    const s = await a.getSnapshot()
    expect(f.mock.calls[0][0]).toBe('/api/snapshot')
    expect(s.tasks[0].rev).toBeTruthy()
    expect(s.workspace.config.columns.length).toBeGreaterThan(0)
    expect(Array.isArray(s.errors)).toBe(true)
  })

  it('mutate：POST JSON，原样发出 create / drop / update 三种 item', async () => {
    const reqBody = fx('mutate-request.create-drop.json')
    const { f, a } = adapterWith(reply(200, fx('mutate-response.all-ok.json')))
    await a.mutate(reqBody)
    const [url, init] = f.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('/api/mutate')
    expect(init.method).toBe('POST')
    expect((init.headers as Record<string, string>)['content-type']).toBe('application/json')
    expect(JSON.parse(init.body as string)).toEqual(reqBody)
    expect(reqBody.items.map((i: { op: string }) => i.op)).toEqual(['create', 'create', 'create', 'drop'])
  })

  it('putWorkspace：PUT /api/workspace', async () => {
    const { f, a } = adapterWith(reply(200, fx('workspace-put-response.ok.json')))
    const r = await a.putWorkspace(fx('workspace-put-request.json'))
    expect(r.ok).toBe(true)
    expect((f.mock.calls[0] as [string, RequestInit])[1].method).toBe('PUT')
  })
})

describe('httpAdapter：响应', () => {
  it('200 + 逐项失败（stale / write_failed）不抛', async () => {
    const { a } = adapterWith(reply(200, fx('mutate-response.per-item-failure.json')))
    const res = await a.mutate({ mutationId: 'x', items: [{ id: 't1', rev: 'r', patch: { title: 'a' } }] })
    const reasons = res.results.map((r) => (r.ok ? 'ok' : r.reason))
    expect(reasons).toContain('stale')
    expect(reasons).toContain('write_failed')
  })

  it('normalized:true 原样透传', async () => {
    const { a } = adapterWith(reply(200, fx('mutate-response.normalized.json')))
    const res = await a.mutate({ mutationId: 'x', items: [{ id: 't2', rev: 'r', patch: { title: 'a' } }] })
    expect(res.results[0]).toMatchObject({ ok: true, normalized: true })
  })

  it('workspace stale：200 + ok:false，不抛，带 current', async () => {
    const { a } = adapterWith(reply(200, fx('workspace-put-response.stale.json')))
    const r = await a.putWorkspace(fx('workspace-put-request.json'))
    expect(r).toMatchObject({ ok: false, reason: 'stale' })
  })

  it('400：抛 AdapterError，保留服务端的 issues[]（旧实现把 body 丢了）', async () => {
    const { a } = adapterWith(reply(400, fx('error.invalid-request-400.json')))
    const e = await a.mutate({ mutationId: 'x', items: [{ id: 't1', rev: 'r', patch: { nope: 1 } }] }).catch((x) => x)
    expect(e).toBeInstanceOf(AdapterError)
    expect(e.status).toBe(400)
    expect(e.body.issues.length).toBeGreaterThan(1)
    expect(e.message).toContain('invalid_request')
  })

  it('404：保留 ids[]', async () => {
    const { a } = adapterWith(reply(404, fx('error.not-found-404.json')))
    const e = await a.mutate({ mutationId: 'x', items: [{ id: 'nope', rev: 'r', patch: { title: 'a' } }] }).catch((x) => x)
    expect(e.status).toBe(404)
    expect(e.body.ids?.length).toBeGreaterThan(0)
  })

  it('非 JSON 的错误响应（比如 Vite 代理连不上后端的 502）：仍是 AdapterError，带状态码和文本', async () => {
    const { a } = adapterWith(reply(502, 'Bad Gateway', true))
    const e = await a.getSnapshot().catch((x) => x)
    expect(e).toBeInstanceOf(AdapterError)
    expect(e.status).toBe(502)
    expect(e.message).toContain('Bad Gateway')
  })

  it('契约漂移在边界上就报错：多出未知字段的 snapshot 被拒绝，而不是悄悄进 UI', async () => {
    const bad = fx('snapshot.flattened.json')
    bad.tasks[0].surprise = 1
    const { a } = adapterWith(reply(200, bad))
    const e = await a.getSnapshot().catch((x) => x)
    expect(e).toBeInstanceOf(AdapterError)
    expect(e.message).toContain('不符合契约')
  })

  it('网络错误（fetch 本身 reject）原样向上抛，commit 会当整批失败', async () => {
    const a = createHttpAdapter({ fetch: (async () => Promise.reject(new TypeError('Failed to fetch'))) as unknown as typeof fetch })
    await expect(a.getSnapshot()).rejects.toThrow('Failed to fetch')
  })
})

class FakeES {
  static last: FakeES
  static all: FakeES[] = []
  onopen: (() => void) | null = null
  onerror: (() => void) | null = null
  onmessage: ((m: { data: string }) => void) | null = null
  closed = false
  /** 规范：0 CONNECTING / 1 OPEN / 2 CLOSED */
  readyState = 0
  constructor(readonly url: string) {
    FakeES.last = this
    FakeES.all.push(this)
  }
  close() {
    this.closed = true
    this.readyState = 2
  }
  /** 模拟浏览器：连接成功 */
  open() {
    this.readyState = 1
    this.onopen?.()
  }
  /** 模拟浏览器：纯网络断连，自己进入重试（CONNECTING）——不会 CLOSED */
  netDrop() {
    this.readyState = 0
    this.onerror?.()
  }
  /** 模拟浏览器：服务回了非 200（502 / 503）——规范规定直接 CLOSED，永不重试 */
  httpFail() {
    this.readyState = 2
    this.onerror?.()
  }
}

describe('httpAdapter：SSE', () => {
  const setup = () => {
    const h = { onEvent: vi.fn(), onOpen: vi.fn(), onError: vi.fn() }
    const a = createHttpAdapter({ EventSource: FakeES as unknown as typeof EventSource })
    const off = a.subscribe(h)
    return { h, off, es: FakeES.last }
  }

  it('连 /api/events；纯 data 帧按 ServerEvent 解析（三种契约样例）', () => {
    const { h, es } = setup()
    expect(es.url).toBe('/api/events')
    for (const n of ['event.own-mutation.json', 'event.external-edit.json', 'event.drop-with-orphan-fix.json']) {
      es.onmessage!({ data: JSON.stringify(fx(n)) })
    }
    expect(h.onEvent).toHaveBeenCalledTimes(3)
    expect(h.onEvent.mock.calls[2][0].removed.length).toBeGreaterThan(0)
  })

  it('不合法的帧（坏 JSON、不符合 ServerEvent）被忽略，不炸', () => {
    const { h, es } = setup()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    es.onmessage!({ data: 'not json' })
    es.onmessage!({ data: JSON.stringify({ changed: 'x' }) })
    expect(h.onEvent).not.toHaveBeenCalled()
    warn.mockRestore()
  })

  it('onopen 每次（含重连）都回调；onerror 回调；取消订阅会 close', () => {
    const { h, off, es } = setup()
    es.onopen!()
    es.onerror!()
    es.onopen!() // EventSource 自动重连成功后再次 open
    expect(h.onOpen).toHaveBeenCalledTimes(2)
    expect(h.onError).toHaveBeenCalledTimes(1)
    off()
    expect(es.closed).toBe(true)
  })
})

describe('httpAdapter：SSE 进入 CLOSED 后自己爬起来（浏览器对非 200 永不重试）', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    FakeES.all = []
  })
  afterEach(() => vi.useRealTimers())

  const setup = (reconnect?: { baseMs?: number; maxMs?: number; maxAttempts?: number }) => {
    const h = { onEvent: vi.fn(), onOpen: vi.fn(), onError: vi.fn(), onGiveUp: vi.fn() }
    const a = createHttpAdapter({ EventSource: FakeES as unknown as typeof EventSource, reconnect })
    return { h, off: a.subscribe(h) }
  }

  it('纯网络断连（CONNECTING）：浏览器自己会重试，我们不新建连接', () => {
    const { h } = setup()
    FakeES.all[0].netDrop()
    vi.advanceTimersByTime(60_000)
    expect(FakeES.all).toHaveLength(1)
    expect(h.onError).toHaveBeenCalledTimes(1)
  })

  it('CLOSED：close 掉旧的，按 1s、2s、4s… 退避重新 new；成功 open 后触发 onOpen', () => {
    const { h } = setup()
    FakeES.all[0].open()
    FakeES.all[0].httpFail() // 503 closing
    expect(FakeES.all[0].closed).toBe(true)
    expect(h.onError).toHaveBeenCalledTimes(1)
    expect(FakeES.all).toHaveLength(1) // 还没到点，不能立刻重连（别死循环）
    vi.advanceTimersByTime(999)
    expect(FakeES.all).toHaveLength(1)
    vi.advanceTimersByTime(1) // 1s
    expect(FakeES.all).toHaveLength(2)
    FakeES.all[1].httpFail() // 还是 503
    vi.advanceTimersByTime(1999)
    expect(FakeES.all).toHaveLength(2)
    vi.advanceTimersByTime(1) // 2s
    expect(FakeES.all).toHaveLength(3)
    FakeES.all[2].open() // 服务回来了
    expect(h.onOpen).toHaveBeenCalledTimes(2) // 首次 + 重连成功（调用方据此整体重取快照）
    expect(FakeES.all).toHaveLength(3)
  })

  it('退避有最大间隔；open 之后计数清零', () => {
    const { h } = setup({ baseMs: 1000, maxMs: 4000, maxAttempts: 50 })
    const waits: number[] = []
    for (let i = 0; i < 6; i++) {
      const n = FakeES.all.length
      FakeES.all[n - 1].httpFail()
      let t = 0
      while (FakeES.all.length === n) {
        vi.advanceTimersByTime(100)
        t += 100
      }
      waits.push(t)
    }
    expect(waits).toEqual([1000, 2000, 4000, 4000, 4000, 4000]) // 封顶 4s
    FakeES.all[FakeES.all.length - 1].open()
    const n = FakeES.all.length
    FakeES.all[n - 1].httpFail()
    vi.advanceTimersByTime(1000)
    expect(FakeES.all).toHaveLength(n + 1) // 又从 1s 开始
    expect(h.onGiveUp).not.toHaveBeenCalled()
  })

  it('连续失败超过 maxAttempts：放弃，onGiveUp 一次，不再 new', () => {
    const { h } = setup({ baseMs: 10, maxMs: 10, maxAttempts: 3 })
    for (let i = 0; i < 3; i++) {
      FakeES.all[i].httpFail()
      vi.advanceTimersByTime(10)
    }
    expect(FakeES.all).toHaveLength(4) // 首次 + 3 次重连
    FakeES.all[3].httpFail()
    vi.advanceTimersByTime(100_000)
    expect(FakeES.all).toHaveLength(4)
    expect(h.onGiveUp).toHaveBeenCalledTimes(1)
  })

  it('取消订阅：待执行的重连被取消，旧连接的迟到错误被忽略', () => {
    const { h, off } = setup()
    FakeES.all[0].httpFail()
    off()
    vi.advanceTimersByTime(60_000)
    expect(FakeES.all).toHaveLength(1)
    FakeES.all[0].onerror?.()
    expect(h.onError).toHaveBeenCalledTimes(1) // 取消之后不再回调
  })

  it('被我们 close 掉的旧连接再冒出的 error 不会再触发一次重连（不会叠出多条连接）', () => {
    const { h } = setup()
    FakeES.all[0].httpFail()
    FakeES.all[0].onerror?.() // 迟到的重复事件
    vi.advanceTimersByTime(1000)
    expect(FakeES.all).toHaveLength(2)
    expect(h.onError).toHaveBeenCalledTimes(1)
  })
})
