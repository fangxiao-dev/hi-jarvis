/**
 * packages/server 集成测试的共用夹具。**不 mock 任何东西**：真临时 vault（磁盘文件）+ 真 createServer（真 SQLite、真 chokidar）。
 * 唯一的"注入"是官方接口里的 `rename` 选项——故障注入必须经由它，否则无法在 Windows 上稳定复现 rename 失败。
 *
 * ───────────── 被测接口（测试对服务端的全部假设都在这里，实现时照此落地）─────────────
 *
 *   createServer(opts: {
 *     vault: string                                     // vault 根目录（绝对路径，已存在）
 *     rename?: (from: string, to: string) => Promise<void>   // 写入提交（临时文件 → 目标）用的 rename，默认 fs.promises.rename；绝对路径
 *     indexPath?: string                                // 默认 <vault>/.index/index.db
 *   }): Promise<{
 *     app: Hono                                         // 测试只用 app.request(path, init)，不监听端口
 *     indexPath: string
 *     close(): Promise<void>                            // 停 watcher、关 db、结束所有 SSE 流；幂等
 *   }>
 *   // resolve 的时刻：首次全量扫描已写入索引，watcher 已就绪（resolve 之后外部改文件必须被看见）。
 *
 * vault 布局：
 *   tasks/**\/*.md  events/**\/*.md  threads/**\/*.md     实体（递归扫描，文件名不参与身份，只认 frontmatter 的 id）
 *   workspace.json                                         布局配置（缺失时服务端给一份合法默认值）
 *   assets/…                                               附件
 *   .backup/YYYY-MM-DD.jsonl                               每行 {path: vault 相对 / 分隔, content: 原文, ts: ISO 字符串}
 *   path 一律是「相对 vault、正斜杠」——errors[].path、backup.path 同。
 *
 * HTTP 约定（沿用 web 端 httpAdapter：只有传输层/校验层错误才非 2xx）：
 *   GET  /api/snapshot  200 {tasks,events,threads: [{...实体, rev}], workspace:{config,rev}, errors:[{path,id?,kind,message}]}
 *   POST /api/mutate    200 {mutationId, results[]}，results 与 items 同序同长；stale / write_failed 也是 200（逐项结果）
 *                       400 整批未写任何文件：body 非法 / patch 未过 Zod（含未知字段、改 id、成环）
 *                       404 整批未写任何文件：items 里有不存在的 id
 *   GET  /api/events    200 text/event-stream。连接后**立即**先 flush 一行注释（`: ok\n\n`），之后每个 data 帧是一个 ServerEvent。
 *                       同一个 (id, rev) 只推一次（写入器已推过，watcher 看到相同 rev 不再重复推）。失败的写不推事件。
 *   GET  /api/workspace 200 {config, rev}
 *   PUT  /api/workspace {config, rev} → 200 {ok:true,newRev} | 200 {ok:false,reason:'stale',currentRev,current} ；400 形状非法
 *   GET  /api/asset?path=  200 原字节 | 400 缺参数 | 403 越出 vault（.. / 绝对路径 / 反斜杠 / 符号链接） | 404 不存在
 */
import { randomUUID } from 'node:crypto'
import {
  existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative } from 'node:path'
import { afterEach, expect, vi } from 'vitest'
import { createServer } from '../src/index'

vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 })

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Json = any
type ServerOpts = Parameters<typeof createServer>[0]
type Srv = Awaited<ReturnType<typeof createServer>>

export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

export async function waitFor<T>(fn: () => T | Promise<T>, ms = 5000, what = 'condition'): Promise<NonNullable<T>> {
  const end = Date.now() + ms
  let last: unknown
  for (;;) {
    try {
      const v = await fn()
      if (v) return v as NonNullable<T>
    } catch (e) {
      last = e
    }
    if (Date.now() > end) throw new Error(`waitFor timeout (${what})${last ? `: ${String(last)}` : ''}`)
    await sleep(40)
  }
}

export function changedLineCount(a: string, b: string): number {
  const x = a.split('\n')
  const y = b.split('\n')
  if (x.length !== y.length) return Math.max(x.length, y.length)
  return x.filter((l, k) => l !== y[k]).length
}

// ───────────── 文件夹具（手工拼的 canonical：LF、无 BOM、单文档；不依赖 schema 包的序列化） ─────────────

/** 带注释的 canonical 任务。注释和键序必须在改写后保留。 */
export const COMMENTED = `---
# 键序和这行注释都必须保留
id: t1
title: 提交 proposal
status: todo
do_on: 2026-12-16
due: 2027-01-10
rank: 2048
thread: thesis
---
备注正文
`

export function taskMd(
  id: string,
  o: { title?: string; status?: string; do_on?: string; due?: string; rank?: number; thread?: string; parent?: string; body?: string } = {},
): string {
  const l = [`id: ${id}`, `title: ${o.title ?? `Task ${id}`}`, `status: ${o.status ?? 'todo'}`]
  if (o.do_on) l.push(`do_on: ${o.do_on}`)
  if (o.due) l.push(`due: ${o.due}`)
  l.push(`rank: ${o.rank ?? 1024}`)
  if (o.thread) l.push(`thread: ${o.thread}`)
  if (o.parent) l.push(`parent: ${o.parent}`)
  return `---\n${l.join('\n')}\n---\n${o.body ?? ''}`
}

export const threadMd = (id: string, state = 'active') =>
  `---\nid: ${id}\ntitle: ${id.toUpperCase()}\ndomain: work\ncolor: "#2563eb"\nstate: ${state}\n---\n`

export const eventMd = (id: string, date: string) =>
  `---\nid: ${id}\ntitle: Event ${id}\ndate: ${date}\nkind: appointment\n---\n`

export const WORKSPACE_CFG = {
  breakpoint: 900,
  spans: { main: 2, side: 1 },
  columns: [
    { span: 'main', widgets: [{ widget: 'today', title: '今日', groupBy: 'thread' }] },
    { span: 'side', widgets: [{ widget: 'inbox', title: '收件箱', filter: { thread: 'product' } }] },
  ],
}

// ───────────── Harness ─────────────

export interface Fault {
  /** 参数是 vault 相对路径（正斜杠）。 */
  match: (relTarget: string) => boolean
  /** 还剩几次失败；Infinity = 一直失败。 */
  times: number
  code?: string
}

export interface Harness {
  /** 临时根；vault = base/vault，所以 base 下还能放"vault 外"的文件。 */
  base: string
  vault: string
  srv: Srv
  fault: Fault | null
  /** 每次 rename 调用的目标（vault 相对路径），用来断言重试是有限次。 */
  renameCalls: string[]
  abs(rel: string): string
  read(rel: string): string
  write(rel: string, content: string): void
  exists(rel: string): boolean
  /** 模拟 Obsidian 保存：同目录写临时文件，再 rename 覆盖目标。 */
  obsidianSave(rel: string, content: string): void
  request(method: string, path: string, body?: unknown): Promise<Response>
  snapshot(): Promise<Json>
  mutate(items: Json[], mutationId?: string): Promise<{ status: number; body: Json }>
  revOf(id: string): Promise<string>
  backups(): { path: string; content: string; ts: string }[]
  stop(): Promise<void>
  /** 用同一个 vault 重新 createServer（模拟进程重启）。 */
  restart(opts?: Partial<ServerOpts>): Promise<void>
  events(): Promise<EventStream>
}

const live: Harness[] = []
afterEach(async () => {
  for (const h of live.splice(0)) {
    await h.stop().catch(() => {})
    rmSync(h.base, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
})

export async function start(
  files: Record<string, string> = {},
  opts: Partial<ServerOpts> & { injectRename?: boolean } = {},
): Promise<Harness> {
  const base = mkdtempSync(join(tmpdir(), 'itin-server-'))
  const vault = join(base, 'vault')
  mkdirSync(vault, { recursive: true })
  const h = {} as Harness
  Object.assign(h, {
    base,
    vault,
    fault: null,
    renameCalls: [],
    abs: (rel: string) => join(vault, rel),
    read: (rel: string) => readFileSync(join(vault, rel), 'utf8'),
    write(rel: string, content: string) {
      mkdirSync(dirname(join(vault, rel)), { recursive: true })
      writeFileSync(join(vault, rel), content)
    },
    exists: (rel: string) => existsSync(join(vault, rel)),
    obsidianSave(rel: string, content: string) {
      const tmp = `${join(vault, rel)}.obs-${randomUUID().slice(0, 6)}.tmp`
      writeFileSync(tmp, content)
      renameSync(tmp, join(vault, rel))
    },
    async request(method: string, path: string, body?: unknown) {
      return h.srv.app.request(path, {
        method,
        headers: body === undefined ? undefined : { 'content-type': 'application/json' },
        body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
      })
    },
    async snapshot() {
      const res = await h.request('GET', '/api/snapshot')
      expect(res.status).toBe(200)
      return res.json()
    },
    async mutate(items: Json[], mutationId = randomUUID()) {
      const res = await h.request('POST', '/api/mutate', { mutationId, items })
      return { status: res.status, body: await res.json() }
    },
    async revOf(id: string) {
      const s = await h.snapshot()
      const e = [...s.tasks, ...s.events, ...s.threads].find((x: Json) => x.id === id)
      if (!e) throw new Error(`no entity ${id} in snapshot`)
      return e.rev as string
    },
    backups() {
      const dir = join(vault, '.backup')
      if (!existsSync(dir)) return []
      return readdirSync(dir)
        .filter((f) => /^\d{4}-\d{2}-\d{2}\.jsonl$/.test(f))
        .sort()
        .flatMap((f) => readFileSync(join(dir, f), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)))
    },
    async stop() {
      await h.srv?.close()
    },
    async restart(o: Partial<ServerOpts> = {}) {
      await h.srv.close()
      h.srv = await boot(h, opts.injectRename ?? true, { ...opts, ...o })
    },
    events: () => openEvents(h),
  })
  for (const [rel, content] of Object.entries(files)) h.write(rel, content)
  live.push(h)
  h.srv = await boot(h, opts.injectRename ?? true, opts)
  return h
}

function boot(h: Harness, inject: boolean, opts: Partial<ServerOpts>) {
  const rename: ServerOpts['rename'] = async (from, to) => {
    const rel = relative(h.vault, to).replace(/\\/g, '/')
    h.renameCalls.push(rel)
    const f = h.fault
    if (f && f.times > 0 && f.match(rel)) {
      f.times--
      throw Object.assign(new Error(`injected rename failure for ${rel}`), { code: f.code ?? 'EBUSY' })
    }
    renameSync(from, to)
  }
  const { injectRename: _drop, ...rest } = opts as Json
  return createServer({ vault: h.vault, ...(inject ? { rename } : {}), ...rest })
}

// ───────────── SSE ─────────────

export interface EventStream {
  /** 到目前为止收到的所有 data 帧（已 JSON.parse）。 */
  seen: Json[]
  waitFor(pred: (e: Json) => boolean, ms?: number): Promise<Json>
  /** 流已被服务端结束（close() 之后应该发生）。 */
  ended(ms?: number): Promise<boolean>
  close(): Promise<void>
}

export async function openEvents(h: Harness): Promise<EventStream> {
  const res = await h.request('GET', '/api/events')
  expect(res.status).toBe(200)
  expect(res.headers.get('content-type')).toContain('text/event-stream')
  const reader = res.body!.getReader()
  const dec = new TextDecoder()
  const seen: Json[] = []
  const bad: Json[] = []
  const waiters = new Set<() => void>()
  let buf = ''
  let done = false
  let firstChunk!: () => void
  const first = new Promise<void>((r) => (firstChunk = r))
  const wake = () => [...waiters].forEach((w) => w())

  void (async () => {
    try {
      for (;;) {
        const r = await reader.read()
        if (r.done) break
        buf += dec.decode(r.value, { stream: true }).replace(/\r\n/g, '\n')
        firstChunk()
        let i: number
        while ((i = buf.indexOf('\n\n')) >= 0) {
          const frame = buf.slice(0, i)
          buf = buf.slice(i + 2)
          const data = frame.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trimStart()).join('\n')
          if (!data) continue // 注释 / 心跳
          const ev = JSON.parse(data)
          if (!Array.isArray(ev.changed) || !Array.isArray(ev.removed)) bad.push(ev)
          seen.push(ev)
        }
        wake()
      }
    } catch {
      /* 取消或服务端关闭 */
    }
    done = true
    firstChunk()
    wake()
  })()

  // 订阅必须在响应头之后立刻生效：服务端要先 flush 一行注释，测试才能确定"之后的写入一定能被收到"。
  await Promise.race([first, sleep(3000).then(() => { throw new Error('SSE 连接后 3s 内没有任何字节：服务端必须立即 flush 一行注释（`: ok`）') })])

  return {
    seen,
    async waitFor(pred, ms = 5000) {
      const end = Date.now() + ms
      for (;;) {
        const hit = seen.find(pred)
        if (hit) return hit
        const left = end - Date.now()
        if (left <= 0) throw new Error(`SSE timeout；已收到：${JSON.stringify(seen)}`)
        await new Promise<void>((r) => {
          const fin = () => { clearTimeout(t); waiters.delete(fin); r() }
          const t = setTimeout(fin, left)
          waiters.add(fin)
        })
      }
    },
    async ended(ms = 3000) {
      const end = Date.now() + ms
      while (!done && Date.now() < end) await sleep(30)
      return done
    },
    async close() {
      await reader.cancel().catch(() => {})
      expect(bad, '每个 data 帧都必须是 ServerEvent {changed[], removed[]}').toEqual([])
    },
  }
}
