/**
 * ADR-0013：`inbox` 状态已删除。旧文件 / 旧写入方 / 旧 workspace.json 仍要读得进来（读时迁移），但磁盘只在「下一次被写入」时才变。
 */
import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { changedLineCount, start, taskMd, type Json } from './helpers'

const sha = (s: string) => createHash('sha256').update(s).digest('hex')
const LEGACY_WS = {
  breakpoint: 1280,
  spans: { main: 44, side: 28, rail: 28 },
  columns: [
    { span: 'side', width: 28, widgets: [{ widget: 'Inbox', title: '收件箱', stackOrder: 3, focus: 'pill' }, { widget: 'Someday', title: '待定', stackOrder: 4, focus: 'hide' }] },
    { span: 'main', width: 44, widgets: [{ widget: 'TodayList', title: '今日', groupBy: 'thread', stackOrder: 0 }] },
  ],
}
const MIGRATED_WS = { ...LEGACY_WS, columns: [{ ...LEGACY_WS.columns[0], widgets: [LEGACY_WS.columns[0].widgets[0]] }, LEGACY_WS.columns[1]] }

describe('旧 status: inbox 的任务文件', () => {
  const T = taskMd('t1', { title: '旧收件箱里的', status: 'inbox', rank: 5 })

  it('快照里它是 todo；文件在被写入之前一个字节都不动', async () => {
    const h = await start({ 'tasks/t1--x.md': T })
    const s = await h.snapshot()
    expect(s.tasks.find((t: Json) => t.id === 't1').status).toBe('todo')
    expect(s.errors).toEqual([])
    expect(h.read('tasks/t1--x.md')).toBe(T)
  })

  it('第一次被写入（改别的字段）：status 行变成 todo，其余只有被改的那一行；不报 normalized（它本来就是 canonical）', async () => {
    const h = await start({ 'tasks/t1--x.md': T })
    const { body } = await h.mutate([{ id: 't1', rev: await h.revOf('t1'), patch: { rank: 9 } }])
    expect(body.results[0]).toEqual({ id: 't1', ok: true, newRev: expect.any(String) })
    const out = h.read('tasks/t1--x.md')
    expect(out).toBe(T.replace('status: inbox', 'status: todo').replace('rank: 5', 'rank: 9'))
    expect(changedLineCount(T, out)).toBe(2)
  })

  it('旧写入方还在 create / patch 里写 status:"inbox"：接受，落盘的是 todo', async () => {
    const h = await start({ 'tasks/t1--x.md': taskMd('t1', { status: 'doing' }) })
    const c = await h.mutate([{ op: 'create', kind: 'task', entity: { id: 'n1', title: '旧写法', status: 'inbox' } }])
    expect(c.body.results[0].ok, JSON.stringify(c.body)).toBe(true)
    const p = await h.mutate([{ id: 't1', rev: await h.revOf('t1'), patch: { status: 'inbox' } }])
    expect(p.body.results[0].ok, JSON.stringify(p.body)).toBe(true)
    const s = await h.snapshot()
    expect(s.tasks.map((t: Json) => [t.id, t.status]).sort()).toEqual([['n1', 'todo'], ['t1', 'todo']])
    for (const f of ['tasks/n1.md', 'tasks/t1--x.md']) if (h.exists(f)) expect(h.read(f)).not.toContain('inbox')
  })

  it('新建任务什么都不给：status 缺省 todo、do_on 空（= 先放着）', async () => {
    const h = await start({})
    const c = await h.mutate([{ op: 'create', kind: 'task', entity: { id: 'n2', title: '只有标题' } }])
    expect(c.body.results[0].ok).toBe(true)
    expect((await h.snapshot()).tasks.find((t: Json) => t.id === 'n2')).toMatchObject({ status: 'todo', do_on: null })
  })

  it('从 done 重开（patch status:todo）会清掉 done_on，inbox 已不在这条名单里', async () => {
    const h = await start({ 'tasks/t1--x.md': taskMd('t1', { status: 'done' }).replace('rank:', 'done_on: 2026-12-01\nrank:') })
    const { body } = await h.mutate([{ id: 't1', rev: await h.revOf('t1'), patch: { status: 'todo' } }])
    expect(body.results[0].ok).toBe(true)
    expect(h.read('tasks/t1--x.md')).not.toContain('done_on')
  })
})

describe('旧写入方把 done 任务 patch 成 status:"inbox"', () => {
  it('按 todo 算：done_on 被清掉（不会留下 todo + done_on 的矛盾状态）', async () => {
    const h = await start({ 'tasks/t1--x.md': taskMd('t1', { status: 'done' }).replace('rank:', 'done_on: 2026-12-01\nrank:') })
    const { body } = await h.mutate([{ id: 't1', rev: await h.revOf('t1'), patch: { status: 'inbox' } }])
    expect(body.results[0].ok).toBe(true)
    const out = h.read('tasks/t1--x.md')
    expect(out).toContain('status: todo')
    expect(out).not.toContain('done_on')
  })
})

describe('旧 workspace.json（收件箱 + 待定两张卡）', () => {
  const RAW = `${JSON.stringify(LEGACY_WS, null, 2)}\n`

  it('GET / snapshot 给的是迁移后的配置；rev 仍是原文的 sha；磁盘文件没被动', async () => {
    const h = await start({ 'tasks/t1.md': taskMd('t1'), 'workspace.json': RAW })
    const ws = (await (await h.request('GET', '/api/workspace')).json()) as Json
    expect(ws).toEqual({ config: MIGRATED_WS, rev: sha(RAW) })
    expect((await h.snapshot()).workspace).toEqual(ws)
    expect((await h.snapshot()).errors).toEqual([])
    expect(h.read('workspace.json')).toBe(RAW)
  })

  it('读了迁移后的配置再 PUT（带原文 rev）：成功，磁盘变成迁移后的形状；拿旧 rev 再 PUT = stale', async () => {
    const h = await start({ 'tasks/t1.md': taskMd('t1'), 'workspace.json': RAW })
    const ws = (await (await h.request('GET', '/api/workspace')).json()) as Json
    const put = await h.request('PUT', '/api/workspace', { config: ws.config, rev: ws.rev })
    const body = (await put.json()) as Json
    expect(body).toEqual({ ok: true, newRev: expect.any(String) })
    expect(JSON.parse(h.read('workspace.json'))).toEqual(MIGRATED_WS)
    expect(h.read('workspace.json')).not.toContain('Someday')
    const stale = (await (await h.request('PUT', '/api/workspace', { config: ws.config, rev: ws.rev })).json()) as Json
    expect(stale).toMatchObject({ ok: false, reason: 'stale', currentRev: body.newRev, current: MIGRATED_WS })
  })

  it('外部写入方直接 PUT 旧形状的配置（带有效 rev）：落盘的是迁移后的形状', async () => {
    const h = await start({ 'tasks/t1.md': taskMd('t1'), 'workspace.json': RAW })
    const put = await h.request('PUT', '/api/workspace', { config: LEGACY_WS, rev: sha(RAW) })
    expect(((await put.json()) as Json).ok).toBe(true)
    expect(JSON.parse(h.read('workspace.json'))).toEqual(MIGRATED_WS)
  })

  it('只有 Someday 的旧配置：读成 Inbox「收件箱」', async () => {
    const only = { ...LEGACY_WS, columns: [{ span: 'side', widgets: [{ widget: 'Someday', title: '待定', focus: 'hide' }] }] }
    const h = await start({ 'workspace.json': JSON.stringify(only) })
    const ws = (await (await h.request('GET', '/api/workspace')).json()) as Json
    expect(ws.config.columns[0].widgets).toEqual([{ widget: 'Inbox', title: '收件箱', focus: 'pill' }])
  })
})
