/*
 * httpAdapter 的契约测试：用 packages/server/contract/*.json（服务端自己的测试校验过它们）当「服务端响应」，
 * 确认前端 adapter 对每种响应的处理——解析、校验、错误保留 body、SSE 帧。
 * 真服务端到端的验证见交付说明（pnpm dev + 浏览器 + 改文件）；这里固定的是 adapter 本身的行为。
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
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
  onopen: (() => void) | null = null
  onerror: (() => void) | null = null
  onmessage: ((m: { data: string }) => void) | null = null
  closed = false
  constructor(readonly url: string) {
    FakeES.last = this
  }
  close() {
    this.closed = true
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
