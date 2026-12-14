/** 阶段 2a + 2d(snapshot)：启动扫描、坏文件、重复 id、索引可丢弃（ADR-0005）。 */
import { existsSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { COMMENTED, eventMd, start, taskMd, threadMd, waitFor, type Json } from './helpers'

const BASE = {
  'tasks/t1--proposal.md': COMMENTED,
  'tasks/t2--visa.md': taskMd('t2', { title: 'visa', status: 'inbox' }),
  'threads/product.md': threadMd('product'),
  'events/e1--interview.md': eventMd('e1', '2026-12-20'),
}

const byId = (a: Json[]) => [...a].sort((x, y) => x.id.localeCompare(y.id))
const norm = (s: Json) => ({
  tasks: byId(s.tasks), events: byId(s.events), threads: byId(s.threads), workspace: s.workspace,
  errors: [...s.errors].sort((x: Json, y: Json) => x.path.localeCompare(y.path)),
})

describe('GET /api/snapshot 契约', () => {
  it('三类实体的完整字段 + rev；缺省字段是 null / [] / ""', async () => {
    const h = await start(BASE)
    const s = await h.snapshot()

    expect(s.tasks).toHaveLength(2)
    expect(s.tasks.find((t: Json) => t.id === 't1')).toEqual({
      id: 't1', title: '提交 proposal', status: 'todo', do_on: '2026-12-16', due: '2027-01-10', rank: 2048,
      thread: 'thesis', parent: null, links: [], notes: '备注正文\n', rev: expect.any(String),
    })
    expect(s.tasks.find((t: Json) => t.id === 't2')).toMatchObject({ do_on: null, due: null, thread: null, parent: null, links: [], notes: '' })
    expect(s.events).toEqual([
      { id: 'e1', title: 'Event e1', date: '2026-12-20', end_date: null, kind: 'appointment', thread: null, rev: expect.any(String) },
    ])
    expect(s.threads).toEqual([
      { id: 'product', title: 'PRODUCT', domain: 'work', color: '#2563eb', state: 'active', canvas: null, rev: expect.any(String) },
    ])
    expect(s.workspace).toEqual({ config: expect.objectContaining({ columns: expect.any(Array) }), rev: expect.any(String) })
    expect(s.errors).toEqual([])
  })

  it('rev 是内容的函数：改一个字节就变，同内容同 rev', async () => {
    const h = await start({ 'tasks/a.md': taskMd('a'), 'tasks/b.md': taskMd('b') }) // 只有 id/title 不同
    const before = await h.revOf('a')
    expect(await h.revOf('b')).not.toBe(before)
    h.obsidianSave('tasks/a.md', taskMd('a', { rank: 2 }))
    await waitFor(async () => (await h.revOf('a')) !== before, 5000, 'rev changes after edit')
  })

  it('索引文件真的落盘（不是纯内存）', async () => {
    const h = await start(BASE)
    expect(existsSync(h.srv.indexPath)).toBe(true)
  })

  it('未注入 rename 时走默认实现（写入照常成功）', async () => {
    const h = await start(BASE, { injectRename: false })
    const rev = await h.revOf('t1')
    const { body } = await h.mutate([{ id: 't1', rev, patch: { do_on: '2026-12-17' } }])
    expect(body.results[0].ok).toBe(true)
    expect(h.renameCalls).toEqual([])
  })

  it('非 .md 文件被忽略，不进 errors', async () => {
    const h = await start({ ...BASE, 'tasks/readme.txt': 'hi', 'tasks/x.md.obs-1.tmp': '---\nnope' })
    expect((await h.snapshot()).errors).toEqual([])
  })
})

describe('坏文件：服务不崩，进 errors[]', () => {
  it('非法枚举：错误带 path / kind / 指明字段，好文件照常可读可写', async () => {
    const h = await start({ ...BASE, 'tasks/bad--x.md': taskMd('bad', { status: 'finished' }) })
    const s = await h.snapshot()
    expect(s.errors).toEqual([
      { path: 'tasks/bad--x.md', id: expect.any(String), kind: 'invalid', message: expect.stringMatching(/status/) },
    ])
    expect(s.tasks.map((t: Json) => t.id).sort()).toEqual(['t1', 't2'])

    const { body } = await h.mutate([{ id: 't1', rev: await h.revOf('t1'), patch: { do_on: '2026-12-17' } }])
    expect(body.results[0].ok).toBe(true)
  })

  it('非法周 / 缺 title / 没有 frontmatter / 多文档 都只是 errors，不崩', async () => {
    const h = await start({
      ...BASE,
      'tasks/w.md': taskMd('w', { do_on: '2026-W60' }),
      'tasks/nt.md': '---\nid: nt\nstatus: todo\n---\n',
      'tasks/plain.md': '就是一段话，没有 frontmatter',
      'tasks/multi.md': '---\nid: m1\ntitle: a\n--- # second\nid: m2\ntitle: b\n---\n',
    })
    const s = await h.snapshot()
    const errs = Object.fromEntries(s.errors.map((e: Json) => [e.path, e]))
    expect(Object.keys(errs).sort()).toEqual(['tasks/multi.md', 'tasks/nt.md', 'tasks/plain.md', 'tasks/w.md'])
    expect(errs['tasks/w.md'].kind).toBe('invalid')
    expect(errs['tasks/w.md'].message).toMatch(/do_on/)
    expect(errs['tasks/nt.md'].message).toMatch(/title/)
    expect(errs['tasks/plain.md'].kind).toBe('parse_error')
    expect(errs['tasks/multi.md'].kind).toBe('parse_error')
    expect(s.tasks.map((t: Json) => t.id).sort()).toEqual(['t1', 't2'])
  })

  it('同 id 两个文件：两者都进 errors（kind=duplicate_id），谁都不进 tasks，不猜哪个对', async () => {
    const h = await start({
      ...BASE,
      'tasks/dup--a.md': taskMd('dup', { title: 'A' }),
      'tasks/sub/dup--b.md': taskMd('dup', { title: 'B' }),
    })
    const s = await h.snapshot()
    const dups = s.errors.filter((e: Json) => e.kind === 'duplicate_id')
    expect(dups.map((e: Json) => e.path).sort()).toEqual(['tasks/dup--a.md', 'tasks/sub/dup--b.md'])
    expect(dups.every((e: Json) => e.id === 'dup')).toBe(true)
    expect(s.tasks.some((t: Json) => t.id === 'dup')).toBe(false)

    // 对重复 id 写入：不许猜
    const res = await h.mutate([{ id: 'dup', rev: 'whatever', patch: { title: 'C' } }])
    expect(res.status).toBe(404)
    expect(h.read('tasks/dup--a.md')).toBe(taskMd('dup', { title: 'A' }))
    expect(h.read('tasks/sub/dup--b.md')).toBe(taskMd('dup', { title: 'B' }))
  })

  it('运行中：好文件被改坏 → errors 出现；改回去 → errors 消失、任务回来', async () => {
    const h = await start(BASE)
    h.obsidianSave('tasks/t2--visa.md', taskMd('t2', { status: 'finished' }))
    await waitFor(async () => (await h.snapshot()).errors.some((e: Json) => e.path === 'tasks/t2--visa.md'), 5000, 'error appears')

    h.obsidianSave('tasks/t2--visa.md', taskMd('t2', { title: 'fixed', status: 'todo' }))
    await waitFor(async () => {
      const s = await h.snapshot()
      return s.errors.length === 0 && s.tasks.some((t: Json) => t.id === 't2' && t.title === 'fixed')
    }, 5000, 'error cleared')
  })

  it('运行中：复制出一个同 id 文件（Obsidian 复制）→ 两者都 error；删掉副本 → 原文件恢复', async () => {
    const h = await start(BASE)
    h.write('tasks/t2--visa 副本.md', taskMd('t2', { title: 'visa', status: 'inbox' }))
    await waitFor(async () => (await h.snapshot()).errors.filter((e: Json) => e.kind === 'duplicate_id').length === 2, 5000, 'both dup')
    expect((await h.snapshot()).tasks.some((t: Json) => t.id === 't2')).toBe(false)

    rmSync(h.abs('tasks/t2--visa 副本.md'))
    await waitFor(async () => {
      const s = await h.snapshot()
      return s.errors.length === 0 && s.tasks.some((t: Json) => t.id === 't2')
    }, 5000, 'dup resolved')
  })
})

describe('ADR-0005：删掉 index.db 重启，所有数据一条不差', () => {
  const MESSY = {
    ...BASE,
    'tasks/t3--child.md': taskMd('t3', { parent: 't2', thread: 'product', do_on: '2026-W51' }),
    'tasks/bad--x.md': taskMd('bad', { status: 'finished' }),
    'tasks/dup--a.md': taskMd('dup'),
    'tasks/dup--b.md': taskMd('dup'),
    'workspace.json': JSON.stringify({ breakpoint: 700, spans: { a: 1 }, columns: [{ span: 'a', widgets: [] }] }),
  }

  it('删库（含 -wal/-shm）重启：snapshot 深度相等（含 rev 和 errors）', async () => {
    const h = await start(MESSY)
    const before = norm(await h.snapshot())
    expect(before.errors.length).toBeGreaterThan(0)

    const p = h.srv.indexPath
    await h.stop()
    for (const f of readdirSync(dirname(p)).filter((f) => f.startsWith('index.db'))) rmSync(join(dirname(p), f), { force: true })
    expect(existsSync(p)).toBe(false)

    await h.restart()
    expect(norm(await h.snapshot())).toEqual(before)
    expect(existsSync(p)).toBe(true)
  })

  it('索引文件被写成垃圾：照样启动并重建', async () => {
    const h = await start(MESSY)
    const before = norm(await h.snapshot())
    await h.stop()
    writeFileSync(h.srv.indexPath, 'this is not a sqlite database'.repeat(100))
    await h.restart()
    expect(norm(await h.snapshot())).toEqual(before)
  })

  it('索引不是第二真相源：停机期间改/删/加文件，重启后以磁盘为准', async () => {
    const h = await start(BASE)
    const oldRev = await h.revOf('t2')
    await h.stop()

    h.write('tasks/t2--visa.md', taskMd('t2', { title: '停机期间被改', status: 'inbox' }))
    h.write('tasks/new.md', taskMd('new'))
    rmSync(h.abs('tasks/t1--proposal.md'))

    await h.restart()
    const s = await h.snapshot()
    expect(s.tasks.map((t: Json) => t.id).sort()).toEqual(['new', 't2'])
    expect(s.tasks.find((t: Json) => t.id === 't2').title).toBe('停机期间被改')
    expect(await h.revOf('t2')).not.toBe(oldRev)
  })

  it('重建后的 rev 可直接用于写入', async () => {
    const h = await start(BASE)
    await h.stop()
    rmSync(h.srv.indexPath, { force: true })
    await h.restart()
    const { body } = await h.mutate([{ id: 't1', rev: await h.revOf('t1'), patch: { do_on: '2026-12-18' } }])
    expect(body.results[0].ok).toBe(true)
  })
})
