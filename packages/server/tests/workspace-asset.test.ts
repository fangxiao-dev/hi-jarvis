/** 阶段 2d：GET/PUT /api/workspace（rev 乐观锁）与 GET /api/asset（路径必须限制在 vault 内）。 */
import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { WORKSPACE_CFG, start, taskMd, type Json } from './helpers'

const FILES = { 'tasks/t1.md': taskMd('t1'), 'workspace.json': JSON.stringify(WORKSPACE_CFG, null, 2) }
const NEXT = { ...WORKSPACE_CFG, breakpoint: 700 }

const get = async (h: Awaited<ReturnType<typeof start>>) => (await h.request('GET', '/api/workspace')).json() as Promise<Json>
const put = async (h: Awaited<ReturnType<typeof start>>, body: unknown) => {
  const res = await h.request('PUT', '/api/workspace', body)
  return { status: res.status, body: (await res.json()) as Json }
}

describe('GET /api/workspace', () => {
  it('{config, rev}，且与 snapshot.workspace 一致', async () => {
    const h = await start(FILES)
    const ws = await get(h)
    expect(ws).toEqual({ config: WORKSPACE_CFG, rev: expect.any(String) })
    expect((await h.snapshot()).workspace).toEqual(ws)
  })

  it('vault 里没有 workspace.json：给一份形状合法的默认值（不是 404/500）', async () => {
    const h = await start({ 'tasks/t1.md': taskMd('t1') })
    const ws = await get(h)
    expect(ws.config).toEqual({
      breakpoint: expect.any(Number), spans: expect.any(Object),
      columns: expect.arrayContaining([expect.objectContaining({ span: expect.any(String), widgets: expect.any(Array) })]),
    })
    expect(ws.rev).toEqual(expect.any(String))
  })
})

describe('PUT /api/workspace', () => {
  it('rev 一致 → {ok:true,newRev}；落盘到 workspace.json；GET 与 snapshot 立刻是新的', async () => {
    const h = await start(FILES)
    const { rev } = await get(h)
    const { status, body } = await put(h, { config: NEXT, rev })
    expect(status).toBe(200)
    expect(body).toEqual({ ok: true, newRev: expect.any(String) })
    expect(body.newRev).not.toBe(rev)
    expect(JSON.parse(h.read('workspace.json'))).toEqual(NEXT)
    expect(await get(h)).toEqual({ config: NEXT, rev: body.newRev })
    expect((await h.snapshot()).workspace).toEqual({ config: NEXT, rev: body.newRev })
  })

  it('栏宽往返：PUT 带 columns[].width → 落盘 → 重新 GET / snapshot 原样回来；再 PUT 一份不带 width 的（重置）→ 字段真的消失', async () => {
    const h = await start(FILES)
    const { rev } = await get(h)
    const sized = { ...WORKSPACE_CFG, columns: WORKSPACE_CFG.columns.map((c, i) => ({ ...c, width: [31.5, 40, 28.5][i % 3] })) }
    const a = await put(h, { config: sized, rev })
    expect(a.body).toEqual({ ok: true, newRev: expect.any(String) })
    expect(JSON.parse(h.read('workspace.json')).columns.map((c: { width?: number }) => c.width)).toEqual(sized.columns.map((c) => c.width))
    expect((await get(h)).config).toEqual(sized)
    expect((await h.snapshot()).workspace).toEqual({ config: sized, rev: a.body.newRev })
    const b = await put(h, { config: WORKSPACE_CFG, rev: a.body.newRev })
    expect(b.body.ok).toBe(true)
    expect(h.read('workspace.json')).not.toContain('"width"')
    expect((await get(h)).config).toEqual(WORKSPACE_CFG)
  })

  it('旧配置（workspace.json 里没有 width）照常加载，不报 invalid、不进 errors', async () => {
    const h = await start(FILES)
    expect(h.read('workspace.json')).not.toContain('width')
    expect((await get(h)).config).toEqual(WORKSPACE_CFG)
    expect((await h.snapshot()).errors).toEqual([])
  })

  it('width 不合法（0）的 workspace.json：整份回落默认并报 invalid，不是悄悄接受', async () => {
    const bad = { ...WORKSPACE_CFG, columns: WORKSPACE_CFG.columns.map((c) => ({ ...c, width: 0 })) }
    const h = await start({ 'tasks/t1.md': taskMd('t1'), 'workspace.json': JSON.stringify(bad) })
    const snap = await h.snapshot()
    expect(snap.errors.map((e: { path: string; kind: string }) => [e.path, e.kind])).toContainEqual(['workspace.json', 'invalid'])
    expect(JSON.stringify(snap.workspace.config)).not.toContain('"width":0')
  })

  it('旧 rev → 200 {ok:false,reason:"stale",currentRev,current}，文件不变', async () => {
    const h = await start(FILES)
    const { rev } = await get(h)
    const first = await put(h, { config: NEXT, rev })
    const onDisk = h.read('workspace.json')

    const { status, body } = await put(h, { config: { ...WORKSPACE_CFG, breakpoint: 111 }, rev })
    expect(status).toBe(200)
    expect(body).toEqual({ ok: false, reason: 'stale', currentRev: first.body.newRev, current: NEXT })
    expect(h.read('workspace.json')).toBe(onDisk)
  })

  it('外部直接改了 workspace.json → 用旧 rev PUT 得到 stale，外部内容保留', async () => {
    const h = await start(FILES)
    const { rev } = await get(h)
    const external = JSON.stringify({ ...WORKSPACE_CFG, breakpoint: 555 }, null, 2)
    h.obsidianSave('workspace.json', external)

    const { body } = await put(h, { config: NEXT, rev })
    expect(body).toMatchObject({ ok: false, reason: 'stale', current: { breakpoint: 555 } })
    expect(h.read('workspace.json')).toBe(external)
  })

  it('两个并发 PUT 带同一个 rev：一个成功，一个 stale', async () => {
    const h = await start(FILES)
    const { rev } = await get(h)
    const rs = await Promise.all([700, 800].map((bp) => put(h, { config: { ...WORKSPACE_CFG, breakpoint: bp }, rev })))
    const oks = rs.filter((r) => r.body.ok)
    expect(oks).toHaveLength(1)
    expect(rs.filter((r) => !r.body.ok && r.body.reason === 'stale')).toHaveLength(1)
    const win = rs.findIndex((r) => r.body.ok) === 0 ? 700 : 800
    expect(JSON.parse(h.read('workspace.json')).breakpoint).toBe(win)
  })

  it.each([
    ['config 缺 columns', (rev: string) => ({ config: { breakpoint: 1, spans: {} }, rev })],
    ['widget 缺 title', (rev: string) => ({ config: { ...WORKSPACE_CFG, columns: [{ span: 'main', widgets: [{ widget: 'today' }] }] }, rev })],
    ['groupBy 不是已知维度', (rev: string) => ({ config: { ...WORKSPACE_CFG, columns: [{ span: 'main', widgets: [{ widget: 'x', title: 'y', groupBy: 'nope' }] }] }, rev })],
    ['缺 rev', () => ({ config: NEXT })],
  ])('%s → 400，文件不变', async (_n, build) => {
    const h = await start(FILES)
    const before = h.read('workspace.json')
    const res = await h.request('PUT', '/api/workspace', build((await get(h)).rev))
    expect(res.status).toBe(400)
    expect(h.read('workspace.json')).toBe(before)
  })
})

describe('GET /api/asset?path=', () => {
  const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3])
  const seed = async () => {
    const h = await start(FILES)
    mkdirSync(h.abs('assets'), { recursive: true })
    writeFileSync(h.abs('assets/a.png'), PNG)
    writeFileSync(join(h.base, 'secret.txt'), 'TOP SECRET') // vault 之外
    return h
  }
  const asset = (h: Awaited<ReturnType<typeof start>>, p: string) => h.request('GET', `/api/asset?path=${encodeURIComponent(p)}`)

  it('vault 内的文件：200，原字节，按扩展名给 content-type', async () => {
    const h = await seed()
    const res = await asset(h, 'assets/a.png')
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toContain('image/png')
    expect(Buffer.from(await res.arrayBuffer())).toEqual(PNG)
  })

  it('缺 path → 400；vault 内不存在 → 404', async () => {
    const h = await seed()
    expect((await h.request('GET', '/api/asset')).status).toBe(400)
    expect((await asset(h, 'assets/nope.png')).status).toBe(404)
  })

  it.each([
    ['..', '../secret.txt'],
    ['先进后出', 'assets/../../secret.txt'],
    ['反斜杠', '..\\secret.txt'],
    ['已编码的 ..', '%2e%2e/secret.txt'],
  ])('越界 %s → 403，且响应里没有 secret', async (_n, p) => {
    const h = await seed()
    const res = await asset(h, p)
    expect(res.status).toBe(403)
    expect(await res.text()).not.toContain('TOP SECRET')
  })

  it('绝对路径 → 403', async () => {
    const h = await seed()
    const res = await asset(h, join(h.base, 'secret.txt'))
    expect(res.status).toBe(403)
    expect(await res.text()).not.toContain('TOP SECRET')
  })

  it('vault 内指向 vault 内的符号链接也拒绝', async (ctx) => {
    const h = await seed()
    try {
      writeFileSync(h.abs('assets/local.txt'), 'local')
      symlinkSync(h.abs('assets/local.txt'), h.abs('assets/internal-link.txt'), 'file')
    } catch {
      ctx.skip()
      return
    }
    expect((await asset(h, 'assets/internal-link.txt')).status).toBe(403)
  })

  it('vault 内指向 vault 外的符号链接 → 403', async (ctx) => {
    const h = await seed()
    try {
      symlinkSync(join(h.base, 'secret.txt'), h.abs('assets/link.txt'), 'file')
    } catch {
      ctx.skip() // Windows 未开开发者模式 / 无权限创建符号链接
      return
    }
    const res = await asset(h, 'assets/link.txt')
    expect(res.status).toBe(403)
    expect(await res.text()).not.toContain('TOP SECRET')
  })
})
