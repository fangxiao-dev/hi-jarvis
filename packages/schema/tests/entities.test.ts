import { describe, expect, it } from 'vitest'
import { EventSchema, TaskSchema, ThreadSchema, WorkspaceConfigSchema } from '../src/index'

describe('TaskSchema', () => {
  it('title 之外都有默认值（id 是稳定标识，必填）', () => {
    expect(TaskSchema.parse({ id: 't1', title: 'x' })).toMatchObject({
      id: 't1',
      title: 'x',
      status: 'inbox',
      do_on: null,
      due: null,
      thread: null,
      parent: null,
      links: [],
      notes: '',
    })
  })

  it.each(['inbox', 'todo', 'doing', 'blocked', 'done', 'dropped'])('接受 status=%s', (status) => {
    expect(TaskSchema.parse({ id: 't1', title: 'x', status }).status).toBe(status)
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
