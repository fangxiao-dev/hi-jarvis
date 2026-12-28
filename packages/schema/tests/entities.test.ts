import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { EventSchema, TASK_STATUSES, TaskSchema, ThreadSchema, WorkspaceConfigSchema } from '../src/index'

describe('TaskSchema', () => {
  it('title 之外都有默认值（id 是稳定标识，必填）', () => {
    expect(TaskSchema.parse({ id: 't1', title: 'x' })).toMatchObject({
      id: 't1',
      title: 'x',
      status: 'todo',
      do_on: null,
      due: null,
      thread: null,
      parent: null,
      links: [],
      notes: '',
    })
  })

  it.each(['todo', 'doing', 'blocked', 'done', 'dropped'])('接受 status=%s', (status) => {
    expect(TaskSchema.parse({ id: 't1', title: 'x', status }).status).toBe(status)
  })

  it('TASK_STATUSES 里没有 inbox（ADR-0013）', () => {
    expect([...TASK_STATUSES]).toEqual(['todo', 'doing', 'blocked', 'done', 'dropped'])
  })

  it('旧文件 / 旧写入方的 status: inbox 读成 todo（唯一的兼容），别的未知值仍然拒绝', () => {
    expect(TaskSchema.parse({ id: 't1', title: 'x', status: 'inbox' }).status).toBe('todo')
    expect(TaskSchema.safeParse({ id: 't1', title: 'x', status: 'Inbox' }).success).toBe(false)
    expect(TaskSchema.safeParse({ id: 't1', title: 'x', status: null }).success).toBe(false)
  })

  it('派生给 agent 的 JSON Schema 里没有 inbox，缺省 todo', () => {
    const j = z.toJSONSchema(TaskSchema, { io: 'input' }) as unknown as { properties: { status: { enum: string[]; default: string } } }
    expect(j.properties.status.enum).not.toContain('inbox')
    expect(j.properties.status.default).toBe('todo')
  })

  it('拒绝非法 status / 缺 title / 非法 due / 非法 do_on', () => {
    expect(TaskSchema.safeParse({ id: 't1', title: 'x', status: 'finished' }).success).toBe(false)
    expect(TaskSchema.safeParse({ id: 't1' }).success).toBe(false)
    expect(TaskSchema.safeParse({ id: 't1', title: '' }).success).toBe(false)
    expect(TaskSchema.safeParse({ id: 't1', title: 'x', due: '2026-02-30' }).success).toBe(false)
    expect(TaskSchema.safeParse({ id: 't1', title: 'x', do_on: '2026-W60' }).success).toBe(false)
  })

  it('没有 priority 字段（ADR-0004）：未知键不会被带进结果', () => {
    expect('priority' in TaskSchema.parse({ id: 't1', title: 'x', priority: 'P0' })).toBe(false)
  })
})

describe('EventSchema', () => {
  const ok = { id: 'e1', title: '面试', date: '2026-12-20', kind: 'appointment' }

  it('合法事件；end_date/thread 可空；没有 status', () => {
    const e = EventSchema.parse(ok)
    expect(e).toMatchObject({ end_date: null, thread: null })
    expect('status' in e).toBe(false)
  })

  it.each(['deadline', 'appointment', 'milestone', 'anniversary'])('kind=%s', (kind) => {
    expect(EventSchema.safeParse({ ...ok, kind }).success).toBe(true)
  })

  it('拒绝非法 kind、带时刻的 date、缺 date', () => {
    expect(EventSchema.safeParse({ ...ok, kind: 'meeting' }).success).toBe(false)
    expect(EventSchema.safeParse({ ...ok, date: '2026-12-20T09:00' }).success).toBe(false)
    expect(EventSchema.safeParse({ id: 'e1', title: 'x', kind: 'deadline' }).success).toBe(false)
  })
})

describe('ThreadSchema', () => {
  const ok = { id: 'product', title: '产品', domain: 'work', color: '#3b82f6', state: 'active' }

  it('合法主题；canvas 可空', () => {
    expect(ThreadSchema.parse(ok).canvas).toBeNull()
    expect(ThreadSchema.parse({ ...ok, canvas: 'canvas/feat1210.canvas' }).canvas).toBe('canvas/feat1210.canvas')
  })

  it('拒绝非法 domain / state；state 只有 active|hidden（没有「结束」）', () => {
    expect(ThreadSchema.safeParse({ ...ok, domain: 'family' }).success).toBe(false)
    expect(ThreadSchema.safeParse({ ...ok, state: 'done' }).success).toBe(false)
    expect(ThreadSchema.safeParse({ ...ok, state: 'hidden' }).success).toBe(true)
  })

  it('color 显式必填', () => {
    const { color: _color, ...noColor } = ok
    expect(ThreadSchema.safeParse(noColor).success).toBe(false)
  })
})

describe('WorkspaceConfigSchema（形状照原型）', () => {
  const ok = {
    breakpoint: 900,
    spans: { main: 2, side: 1 },
    columns: [
      { span: 'main', widgets: [{ widget: 'today', title: '今日', groupBy: 'thread', filter: { thread: 'product' } }] },
      { span: 'side', widgets: [{ widget: 'inbox', title: '收件箱' }] },
    ],
  }

  it('合法配置往返不变', () => {
    expect(WorkspaceConfigSchema.parse(ok)).toEqual(ok)
  })

  it('拒绝未知 groupBy、缺 widget、span 非数字', () => {
    const bad = (patch: object) => WorkspaceConfigSchema.safeParse({ ...ok, ...patch }).success
    expect(bad({ columns: [{ span: 'main', widgets: [{ widget: 'x', title: 't', groupBy: 'color' }] }] })).toBe(false)
    expect(bad({ columns: [{ span: 'main', widgets: [{ title: 't' }] }] })).toBe(false)
    expect(bad({ spans: { main: 'wide' } })).toBe(false)
  })

  it('常驻栏属性 sticky / stackOrder 可选：缺省的旧配置往返不变，写了的也往返不变', () => {
    expect(WorkspaceConfigSchema.parse(ok).columns.every((c) => !('sticky' in c) && !('stackOrder' in c))).toBe(true)
    const rail = { ...ok, columns: [...ok.columns, { span: 'rail', sticky: true, stackOrder: -1, widgets: [{ widget: 'Overdue', title: '逾期' }] }] }
    expect(WorkspaceConfigSchema.parse(rail)).toEqual(rail)
    expect(WorkspaceConfigSchema.safeParse({ ...ok, columns: [{ span: 'main', sticky: 'yes', widgets: [] }] }).success).toBe(false)
    expect(WorkspaceConfigSchema.safeParse({ ...ok, columns: [{ span: 'main', stackOrder: 'first', widgets: [] }] }).success).toBe(false)
  })

  it('栏宽 width 可选：旧配置不带它照样通过且不会凭空长出来；写了的往返不变；0 / 负数 / 非数字 / NaN 被拒', () => {
    const parsed = WorkspaceConfigSchema.parse(ok)
    expect(parsed.columns.every((c) => !('width' in c))).toBe(true)
    const sized = { ...ok, columns: ok.columns.map((c, i) => ({ ...c, width: [60, 40][i] })) }
    expect(WorkspaceConfigSchema.parse(sized)).toEqual(sized)
    for (const width of [0, -5, 'wide', Number.NaN, Number.POSITIVE_INFINITY, 5000]) {
      expect(WorkspaceConfigSchema.safeParse({ ...ok, columns: [{ span: 'main', width, widgets: [] }] }).success, String(width)).toBe(false)
    }
  })

  it('不含任何 x/y 位置字段（位置不存）', () => {
    const parsed = WorkspaceConfigSchema.parse({ ...ok, x: 1, y: 2 })
    expect('x' in parsed || 'y' in parsed).toBe(false)
  })
})

describe('z.toJSONSchema 可派生（单一真相，供 agent 工具入参）', () => {
  it('四个 schema 都能转', async () => {
    const { z } = await import('zod')
    for (const s of [TaskSchema, EventSchema, ThreadSchema, WorkspaceConfigSchema]) {
      expect(z.toJSONSchema(s).type).toBe('object')
    }
  })
})
