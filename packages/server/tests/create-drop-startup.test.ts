/** mutate 的 create / drop（→ _trash）、孤儿清理、启动期错误。 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createServer } from '../src/index'
import { start, taskMd, threadMd, type Json } from './helpers'

const FILES = {
  'tasks/t1--parent.md': taskMd('t1', { title: 'parent' }),
  'tasks/t2--child.md': taskMd('t2', { title: 'child', parent: 't1' }),
  'threads/product.md': threadMd('product'),
}

const post = async (h: Awaited<ReturnType<typeof start>>, items: Json[], mutationId = 'm') => {
  const res = await h.request('POST', '/api/mutate', { mutationId, items })
  return { status: res.status, body: (await res.json()) as Json }
}

describe('create', () => {
  it('新建 task：落到 tasks/<id>--<slug>.md，canonical，结果带 newRev，事件带 mutationId，快照立刻可见', async () => {
    const h = await start(FILES)
    const ev = await h.events()
    const { status, body } = await post(h, [{ op: 'create', kind: 'task', entity: { id: 'n1', title: 'New task', status: 'todo', thread: 'product' } }], 'm-create')
    expect(status).toBe(200)
    expect(body.results).toEqual([{ id: 'n1', ok: true, newRev: expect.any(String) }])

    const text = h.read('tasks/n1--new-task.md')
    expect(text.startsWith('---\nid: n1\ntitle: New task\nstatus: todo\n')).toBe(true)
    expect(text).toContain('thread: product')
    expect(text).not.toMatch(/do_on|due|parent|links/)
    expect(await h.revOf('n1')).toBe(body.results[0].newRev)
    expect(await ev.waitFor((x) => x.mutationId === 'm-create')).toEqual({ changed: [{ id: 'n1', rev: body.results[0].newRev }], removed: [], mutationId: 'm-create' })
    await ev.close()
  })

  it('新建 event / thread', async () => {
    const h = await start(FILES)
    const { body } = await post(h, [
      { op: 'create', kind: 'event', entity: { id: 'e1', title: 'Visa', date: '2026-12-22', kind: 'appointment' } },
      { op: 'create', kind: 'thread', entity: { id: 'life', title: 'Life', domain: 'personal', color: '#16a34a' } },
    ])
    expect(body.results.map((r: Json) => r.ok)).toEqual([true, true])
    const s = await h.snapshot()
    expect(s.events.find((e: Json) => e.id === 'e1')).toMatchObject({ date: '2026-12-22', end_date: null, thread: null })
    expect(s.threads.find((t: Json) => t.id === 'life')).toMatchObject({ color: '#16a34a', state: 'active', canvas: null })
  })

  it('id 已存在 → 该项 {ok:false, reason:"exists"}，不覆盖，其余项照常', async () => {
    const h = await start(FILES)
    const { status, body } = await post(h, [
      { op: 'create', kind: 'task', entity: { id: 't1', title: 'overwrite?' } },
      { op: 'create', kind: 'task', entity: { id: 'n2', title: 'ok' } },
    ])
    expect(status).toBe(200)
    expect(body.results).toEqual([{ id: 't1', ok: false, reason: 'exists' }, { id: 'n2', ok: true, newRev: expect.any(String) }])
    expect(h.read('tasks/t1--parent.md')).toBe(taskMd('t1', { title: 'parent' }))
  })

  it.each([
    ['含路径分隔符的 id', { id: '../evil', title: 'x' }],
    ['id 含点', { id: 'a.b', title: 'x' }],
    ['缺 title', { id: 'n3' }],
    ['未知字段', { id: 'n3', title: 'x', nope: 1 }],
    ['非法枚举', { id: 'n3', title: 'x', status: 'finished' }],
  ])('%s → 400，什么都不写', async (_n, entity) => {
    const h = await start(FILES)
    const { status } = await post(h, [{ op: 'create', kind: 'task', entity }])
    expect(status).toBe(400)
    expect((await h.snapshot()).tasks.map((t: Json) => t.id).sort()).toEqual(['t1', 't2'])
  })

  it('同一批里重复 id → 400', async () => {
    const h = await start(FILES)
    const { status } = await post(h, [
      { op: 'create', kind: 'task', entity: { id: 'n4', title: 'a' } },
      { op: 'create', kind: 'task', entity: { id: 'n4', title: 'b' } },
    ])
    expect(status).toBe(400)
  })
})

describe('drop = status:dropped + 移到 _trash/', () => {
  it('文件移走、内容 status 为 dropped、快照里消失、事件 removed、子项 parent 被清、原文有备份', async () => {
    const h = await start(FILES)
    const ev = await h.events()
    const { body } = await post(h, [{ op: 'drop', id: 't1', rev: await h.revOf('t1') }], 'm-drop')
    expect(body.results).toEqual([
      { id: 't1', ok: true, newRev: expect.any(String), trashed: { from: 'tasks/t1--parent.md', trash: '_trash/t1--parent.md', status: 'todo' } },
    ])

    expect(h.exists('tasks/t1--parent.md')).toBe(false)
    expect(h.read('_trash/t1--parent.md')).toContain('status: dropped')

    const s = await h.snapshot()
    expect(s.tasks.map((t: Json) => t.id)).toEqual(['t2'])
    expect(s.tasks[0].parent).toBeNull()
    expect(s.errors).toEqual([])
    expect(h.read('tasks/t2--child.md')).not.toMatch(/parent:/)
    expect(h.backups().map((b) => b.path).sort()).toEqual(['tasks/t1--parent.md', 'tasks/t2--child.md'])

    const e = await ev.waitFor((x) => x.mutationId === 'm-drop')
    expect(e.removed).toEqual(['t1'])
    expect(e.changed.map((c: Json) => c.id)).toEqual(['t2'])
    await ev.close()
  })

  it('旧 rev → stale，文件不动、不进 _trash', async () => {
    const h = await start(FILES)
    const { body } = await post(h, [{ op: 'drop', id: 't1', rev: 'old' }])
    expect(body.results[0]).toMatchObject({ ok: false, reason: 'stale' })
    expect(h.exists('tasks/t1--parent.md')).toBe(true)
    expect(h.exists('_trash/t1--parent.md')).toBe(false)
  })

  it('_trash 里已有同名文件：不覆盖，换一个名字', async () => {
    const h = await start({ ...FILES, '_trash/t1--parent.md': 'older trashed copy' })
    await post(h, [{ op: 'drop', id: 't1', rev: await h.revOf('t1') }])
    expect(h.read('_trash/t1--parent.md')).toBe('older trashed copy')
    expect(h.exists('tasks/t1--parent.md')).toBe(false)
  })

  it('只能 drop task：thread → 400', async () => {
    const h = await start(FILES)
    const { status } = await post(h, [{ op: 'drop', id: 'product', rev: await h.revOf('product') }])
    expect(status).toBe(400)
    expect(h.exists('threads/product.md')).toBe(true)
  })

  it('_trash 里的文件不会被当成实体（不进快照、不进 errors）', async () => {
    const h = await start({ ...FILES, '_trash/old.md': taskMd('old') })
    const s = await h.snapshot()
    expect(s.tasks.some((t: Json) => t.id === 'old')).toBe(false)
    expect(s.errors).toEqual([])
  })

  it('drop 时 rename 一直失败：如实报 write_failed（status 已落盘、文件仍在 tasks/），不报成功', async () => {
    const h = await start(FILES)
    h.fault = { match: (p) => p.startsWith('_trash/'), times: Infinity }
    const { body } = await post(h, [{ op: 'drop', id: 't1', rev: await h.revOf('t1') }])
    expect(body.results[0]).toMatchObject({ id: 't1', ok: false, reason: 'write_failed', detail: expect.stringMatching(/_trash/) })
    expect(h.read('tasks/t1--parent.md')).toContain('status: dropped')
  })
})

describe('启动期错误：StartupError，没有遗留句柄', () => {
  const tmp = () => mkdtempSync(join(tmpdir(), 'itin-startup-'))

  it('vault 不存在', async () => {
    const base = tmp()
    try {
      await expect(createServer({ vault: join(base, 'nope') })).rejects.toMatchObject({ name: 'StartupError', message: expect.stringMatching(/nope/) })
    } finally {
      rmSync(base, { recursive: true, force: true })
    }
  })

  it('vault 路径是个文件', async () => {
    const base = tmp()
    try {
      writeFileSync(join(base, 'file.txt'), 'x')
      await expect(createServer({ vault: join(base, 'file.txt') })).rejects.toMatchObject({ name: 'StartupError', message: expect.stringMatching(/不是目录/) })
    } finally {
      rmSync(base, { recursive: true, force: true })
    }
  })

  it('索引路径被一个目录占着（无法当数据库打开也删不掉）→ StartupError 而不是崩溃', async () => {
    const base = tmp()
    try {
      await expect(createServer({ vault: base, indexPath: base })).rejects.toMatchObject({ name: 'StartupError' })
    } finally {
      rmSync(base, { recursive: true, force: true })
    }
  })
})
