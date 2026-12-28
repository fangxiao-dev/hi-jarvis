/**
 * 撤销 drop = 把文件从 _trash/ 原路挪回；撤销 create = 真删（先备份）；改标题不改文件名。
 * 真临时 vault、真 createServer，所有断言读磁盘原文。
 */
import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { start, threadMd, type Harness, type Json } from './helpers'

const T4 = `---
# 这行注释必须原样回来
id: t4
title: 跑通发票识别验收
status: doing
do_on: 2026-12-16
due: 2027-01-10
rank: 2048
thread: product
parent: t1
links:
  - assets/README.txt
---
# 验收备注

第二段，含中文和 **markdown**。
`
const T1 = `---\nid: t1\ntitle: 父任务\nstatus: todo\nrank: 1024\n---\n`
const FILES = {
  'tasks/t1--parent.md': T1,
  'tasks/t4--invoice-recognition.md': T4,
  'threads/product.md': threadMd('product'),
}
const trashFiles = (h: Harness) => (existsSync(h.abs('_trash')) ? readdirSync(h.abs('_trash')) : [])
const tasksDir = (h: Harness) => readdirSync(h.abs('tasks')).filter((f) => f.endsWith('.md')).sort()
const drop = async (h: Harness, id: string) => (await h.mutate([{ op: 'drop', id, rev: await h.revOf(id) }])).body.results[0] as Json

describe('撤销 drop：原路挪回', () => {
  it('drop → 文件进 _trash 且 status: dropped → restore → 原路径、原文件名、逐字节相同，_trash 里不再有它', async () => {
    const h = await start(FILES)
    const ev = await h.events()
    const dropped = await drop(h, 't4')
    expect(dropped).toMatchObject({ ok: true, trashed: { from: 'tasks/t4--invoice-recognition.md', trash: '_trash/t4--invoice-recognition.md', status: 'doing' } })
    expect(trashFiles(h)).toEqual(['t4--invoice-recognition.md'])
    expect(h.read('_trash/t4--invoice-recognition.md')).toContain('status: dropped')
    expect(h.exists('tasks/t4--invoice-recognition.md')).toBe(false)

    const { status, body } = await h.mutate(
      [{ op: 'restore', id: 't4', rev: dropped.newRev, trashed: dropped.trashed }],
      'm-restore',
    )
    expect(status).toBe(200)
    expect(body.results).toEqual([{ id: 't4', ok: true, newRev: expect.any(String) }])

    expect(h.read('tasks/t4--invoice-recognition.md')).toBe(T4) // 逐字节
    expect(trashFiles(h)).toEqual([]) // _trash 里没有残留
    expect(tasksDir(h)).toEqual(['t1--parent.md', 't4--invoice-recognition.md']) // 没有同 id 的第二个文件
    const s = await h.snapshot()
    expect(s.errors).toEqual([])
    expect(s.tasks.find((t: Json) => t.id === 't4')).toMatchObject({ status: 'doing', rev: body.results[0].newRev })
    // 事件：drop 时 removed，restore 时 changed，带各自的 mutationId
    const e = await ev.waitFor((x) => x.mutationId === 'm-restore')
    expect(e.changed).toContainEqual({ id: 't4', rev: body.results[0].newRev })
    // 备份里有 drop 之前的原文（drop 的第一步）和 restore 的 dropped 版
    expect(h.backups().some((b) => b.path === 'tasks/t4--invoice-recognition.md' && b.content === T4)).toBe(true)
    await ev.close()
  })

  it('原 status 是什么就回什么（todo / blocked / done 都试）', async () => {
    for (const st of ['todo', 'blocked', 'done'] as const) {
      const raw = `---\nid: s1\ntitle: x\nstatus: ${st}\nrank: 1024\n---\nbody\n`
      const h = await start({ 'tasks/s1--x.md': raw })
      const d = await drop(h, 's1')
      expect(d.trashed.status).toBe(st)
      const r = (await h.mutate([{ op: 'restore', id: 's1', rev: d.newRev, trashed: d.trashed }])).body.results[0]
      expect(r.ok, JSON.stringify(r)).toBe(true)
      expect(h.read('tasks/s1--x.md')).toBe(raw)
      expect(trashFiles(h)).toEqual([])
    }
  })

  it('旧文件的 status: inbox（ADR-0013）：drop 记下的是读出来的 todo，restore 之后文件写的是 todo', async () => {
    const h = await start({ 'tasks/s1--x.md': `---\nid: s1\ntitle: x\nstatus: inbox\nrank: 1024\n---\nbody\n` })
    const d = await drop(h, 's1')
    expect(d.trashed.status).toBe('todo')
    const r = (await h.mutate([{ op: 'restore', id: 's1', rev: d.newRev, trashed: d.trashed }])).body.results[0]
    expect(r.ok, JSON.stringify(r)).toBe(true)
    expect(h.read('tasks/s1--x.md')).toBe(`---\nid: s1\ntitle: x\nstatus: todo\nrank: 1024\n---\nbody\n`)
  })

  it('在子目录里的任务：回到原来的子目录', async () => {
    const raw = `---\nid: s2\ntitle: x\nstatus: todo\nrank: 1\n---\n`
    const h = await start({ 'tasks/2026/w50/s2--x.md': raw })
    const d = await drop(h, 's2')
    expect(d.trashed.from).toBe('tasks/2026/w50/s2--x.md')
    await h.mutate([{ op: 'restore', id: 's2', rev: d.newRev, trashed: d.trashed }])
    expect(h.read('tasks/2026/w50/s2--x.md')).toBe(raw)
    expect(trashFiles(h)).toEqual([])
  })

  it('_trash 里有同名旧文件：drop 换名，restore 按 trashed.trash 找到正确的那份、挪回原文件名，旧的不动', async () => {
    const h = await start({ ...FILES, '_trash/t4--invoice-recognition.md': 'older trashed copy' })
    const d = await drop(h, 't4')
    expect(d.trashed.trash).not.toBe('_trash/t4--invoice-recognition.md')
    await h.mutate([{ op: 'restore', id: 't4', rev: d.newRev, trashed: d.trashed }])
    expect(h.read('tasks/t4--invoice-recognition.md')).toBe(T4)
    expect(trashFiles(h)).toEqual(['t4--invoice-recognition.md']) // 只剩那份旧的
    expect(h.read('_trash/t4--invoice-recognition.md')).toBe('older trashed copy')
  })

  it('_trash 里的文件被人改过 → stale，不挪', async () => {
    const h = await start(FILES)
    const d = await drop(h, 't4')
    const edited = h.read(d.trashed.trash) + '\n人工加了一行\n'
    h.write(d.trashed.trash, edited)
    const r = (await h.mutate([{ op: 'restore', id: 't4', rev: d.newRev, trashed: d.trashed }])).body.results[0]
    expect(r).toMatchObject({ ok: false, reason: 'stale' })
    expect(h.read(d.trashed.trash)).toBe(edited)
    expect(h.exists('tasks/t4--invoice-recognition.md')).toBe(false)
  })

  it('原位置已被别的文件占用 → write_failed，文件仍在 _trash，什么都没覆盖', async () => {
    const h = await start(FILES)
    const d = await drop(h, 't4')
    h.write('tasks/t4--invoice-recognition.md', '---\nid: other\ntitle: squatter\nstatus: todo\nrank: 1\n---\n')
    const r = (await h.mutate([{ op: 'restore', id: 't4', rev: d.newRev, trashed: d.trashed }])).body.results[0]
    expect(r).toMatchObject({ ok: false, reason: 'write_failed', detail: expect.stringMatching(/已被别的文件占用/) })
    expect(h.read('tasks/t4--invoice-recognition.md')).toContain('squatter')
    expect(trashFiles(h)).toEqual(['t4--invoice-recognition.md'])
  })

  it('id 现在已经有可见任务 → exists（不制造重复 id）', async () => {
    const h = await start(FILES)
    const d = await drop(h, 't4')
    await h.mutate([{ op: 'create', kind: 'task', entity: { id: 't4', title: '同 id 新建', status: 'todo' } }])
    const r = (await h.mutate([{ op: 'restore', id: 't4', rev: d.newRev, trashed: d.trashed }])).body.results[0]
    expect(r).toEqual({ id: 't4', ok: false, reason: 'exists' })
    expect(trashFiles(h)).toEqual(['t4--invoice-recognition.md'])
  })

  it('rename 失败（移回时）→ write_failed，文件仍在 _trash，没丢', async () => {
    const h = await start(FILES)
    const d = await drop(h, 't4')
    h.fault = { match: (rel) => rel.startsWith('tasks/'), times: Infinity, code: 'ENOSPC' }
    const r = (await h.mutate([{ op: 'restore', id: 't4', rev: d.newRev, trashed: d.trashed }])).body.results[0]
    h.fault = null
    expect(r).toMatchObject({ ok: false, reason: 'write_failed' })
    expect(trashFiles(h)).toEqual(['t4--invoice-recognition.md'])
    expect(h.exists('tasks/t4--invoice-recognition.md')).toBe(false)
    // 故障排除后重试成功
    const r2 = (await h.mutate([{ op: 'restore', id: 't4', rev: d.newRev, trashed: d.trashed }])).body.results[0]
    expect(r2.ok).toBe(true)
    expect(h.read('tasks/t4--invoice-recognition.md')).toBe(T4)
  })

  it('回传的路径被篡改 → 400，整批不写（只认 tasks/ 与 _trash/<一层>.md）', async () => {
    const h = await start(FILES)
    const d = await drop(h, 't4')
    const bad = [
      { ...d.trashed, from: '../outside.md' },
      { ...d.trashed, from: 'tasks/../threads/product.md' },
      { ...d.trashed, from: 'threads/x.md' },
      { ...d.trashed, from: 'tasks/.hidden/x.md' },
      { ...d.trashed, from: 'tasks\\x.md' },
      { ...d.trashed, trash: '_trash/../threads/product.md' },
      { ...d.trashed, trash: '_trash/sub/x.md' },
      { ...d.trashed, trash: 'tasks/t1--parent.md' },
      { ...d.trashed, status: 'dropped' },
    ]
    for (const trashed of bad) {
      const res = await h.mutate([{ op: 'restore', id: 't4', rev: d.newRev, trashed }])
      expect(res.status, JSON.stringify(trashed)).toBe(400)
    }
    expect(trashFiles(h)).toEqual(['t4--invoice-recognition.md'])
    expect(h.read('threads/product.md')).toBe(threadMd('product'))
  })
})

describe('撤销 create：不在 _trash 里留垃圾', () => {
  it('create → discard：文件消失、_trash 不存在/为空、原文进备份、事件 removed', async () => {
    const h = await start(FILES)
    const ev = await h.events()
    const c = (await h.mutate([{ op: 'create', kind: 'task', entity: { id: 'n1', title: 'New one', status: 'todo' } }])).body.results[0]
    const text = h.read('tasks/n1--new-one.md')
    const { body } = await h.mutate([{ op: 'discard', id: 'n1', rev: c.newRev }], 'm-discard')
    expect(body.results).toEqual([{ id: 'n1', ok: true, newRev: c.newRev }])
    expect(h.exists('tasks/n1--new-one.md')).toBe(false)
    expect(trashFiles(h)).toEqual([])
    expect(h.backups().some((b) => b.path === 'tasks/n1--new-one.md' && b.content === text)).toBe(true)
    const s = await h.snapshot()
    expect(s.tasks.some((t: Json) => t.id === 'n1')).toBe(false)
    expect(s.errors).toEqual([])
    expect(await ev.waitFor((e) => e.mutationId === 'm-discard')).toMatchObject({ removed: ['n1'] })
    await ev.close()
  })

  it('create 之后被改过 → discard 得 stale，文件不删', async () => {
    const h = await start(FILES)
    const c = (await h.mutate([{ op: 'create', kind: 'task', entity: { id: 'n1', title: 'New one', status: 'todo' } }])).body.results[0]
    await h.mutate([{ id: 'n1', rev: c.newRev, patch: { title: '后来改了' } }])
    const r = (await h.mutate([{ op: 'discard', id: 'n1', rev: c.newRev }])).body.results[0]
    expect(r).toMatchObject({ ok: false, reason: 'stale' })
    expect(h.read('tasks/n1--new-one.md')).toContain('后来改了')
  })

  it('event / thread 也能撤销新建；不存在的 id → 404', async () => {
    const h = await start(FILES)
    const c = (await h.mutate([
      { op: 'create', kind: 'event', entity: { id: 'e1', title: 'Visa', date: '2026-12-22', kind: 'appointment' } },
      { op: 'create', kind: 'thread', entity: { id: 'life', title: 'Life', domain: 'personal', color: '#16a34a' } },
    ])).body.results
    const { body } = await h.mutate([{ op: 'discard', id: 'e1', rev: c[0].newRev }, { op: 'discard', id: 'life', rev: c[1].newRev }])
    expect(body.results.map((r: Json) => r.ok)).toEqual([true, true])
    expect(h.exists('events/e1--visa.md')).toBe(false)
    expect(h.exists('threads/life--life.md')).toBe(false)
    expect((await h.mutate([{ op: 'discard', id: 'nope', rev: 'x' }])).status).toBe(404)
  })

  it('discard 一个有子任务的父任务 → 子项 parent 被置空（和 drop 一样走孤儿清理）', async () => {
    const h = await start(FILES)
    const c = (await h.mutate([{ op: 'create', kind: 'task', entity: { id: 'p', title: 'parent', status: 'todo' } }])).body.results[0]
    await h.mutate([{ op: 'create', kind: 'task', entity: { id: 'k', title: 'kid', status: 'todo', parent: 'p' } }])
    const dr = await h.mutate([{ op: 'discard', id: 'p', rev: c.newRev }])
    expect(dr.body.results[0].ok, JSON.stringify(dr.body)).toBe(true)
    expect((await h.snapshot()).tasks.find((t: Json) => t.id === 'k').parent).toBeNull()
  })
})

describe('文件名只在创建时生成一次：改标题不重命名', () => {
  it('改 title → 文件名、路径、id 不变，只有 title 那一行变', async () => {
    const h = await start(FILES)
    const before = h.read('tasks/t4--invoice-recognition.md')
    const r = (await h.mutate([{ id: 't4', rev: await h.revOf('t4'), patch: { title: '完全不同的新标题，外部抢先改了标题' } }])).body.results[0]
    expect(r.ok).toBe(true)
    expect(tasksDir(h)).toEqual(['t1--parent.md', 't4--invoice-recognition.md'])
    expect(h.read('tasks/t4--invoice-recognition.md')).toBe(before.replace('title: 跑通发票识别验收', 'title: 完全不同的新标题，外部抢先改了标题'))
  })

  it('drop 再 restore 之间改过标题的路径不存在：restore 回来仍是原文件名（不是按新标题生成的）', async () => {
    const h = await start(FILES)
    await h.mutate([{ id: 't4', rev: await h.revOf('t4'), patch: { title: '改过的标题' } }])
    const d = await drop(h, 't4')
    expect(d.trashed.from).toBe('tasks/t4--invoice-recognition.md')
    await h.mutate([{ op: 'restore', id: 't4', rev: d.newRev, trashed: d.trashed }])
    expect(tasksDir(h)).toEqual(['t1--parent.md', 't4--invoice-recognition.md'])
    expect(readdirSync(join(h.vault, 'tasks')).some((f) => f.includes('改过的标题'))).toBe(false)
  })
})
