import { describe, expect, it } from 'vitest'
import { WorkspaceConfigSchema, compactColumns, migrateWorkspace, type WorkspaceConfig } from '../src/index'

const w = (widget: string, title: string, extra: object = {}) => ({ widget, title, ...extra })
const cfg = (...cols: ReturnType<typeof w>[][]): WorkspaceConfig => ({
  breakpoint: 1280,
  spans: { main: 44, side: 28, rail: 28 },
  columns: cols.map((widgets, i) => ({ span: ['side', 'main', 'rail'][i] ?? 'main', widgets })),
})
const keys = (c: WorkspaceConfig) => c.columns.map((col) => col.widgets.map((x) => x.widget))

describe('migrateWorkspace（ADR-0013：收件箱与待定合并）', () => {
  const legacyDefault = cfg(
    [w('Inbox', '收件箱', { stackOrder: 3, focus: 'pill' }), w('Someday', '待定', { stackOrder: 4, focus: 'hide' })],
    [w('TodayList', '今日', { groupBy: 'thread', stackOrder: 0 }), w('WeekList', '本周', { stackOrder: 2, focus: 'hide' })],
    [w('Overdue', '逾期', { groupBy: 'thread', stackOrder: 1, focus: 'pill' })],
  )

  it('Inbox + Someday 都在：删掉 Someday，Inbox 的标题 / 位置 / focus / stackOrder 原样', () => {
    const out = migrateWorkspace(legacyDefault)
    expect(keys(out)).toEqual([['Inbox'], ['TodayList', 'WeekList'], ['Overdue']])
    expect(out.columns[0].widgets[0]).toEqual({ widget: 'Inbox', title: '收件箱', stackOrder: 3, focus: 'pill' })
    expect(out.columns.slice(1)).toEqual(legacyDefault.columns.slice(1))
    expect(WorkspaceConfigSchema.safeParse(out).success).toBe(true)
  })

  it('Inbox + Someday：Inbox 用户改过的标题保留；filter / groupBy 取 Someday 的（合并后的卡查的是旧待定）', () => {
    const out = migrateWorkspace(cfg([w('Inbox', '待看', { stackOrder: 3 }), w('Someday', '待定', { filter: { thread: 'life' }, groupBy: 'thread' })]))
    expect(out.columns[0].widgets).toEqual([{ widget: 'Inbox', title: '待看', stackOrder: 3, filter: { thread: 'life' }, groupBy: 'thread' }])
  })

  it('安全网不被缩窄：旧 Inbox 带 filter、Someday 不带 → 合并后的卡没有 filter（主题之外的没排期任务仍在工作台里）', () => {
    const out = migrateWorkspace(cfg([w('Inbox', '收件箱', { filter: { thread: 'life' }, groupBy: 'thread' }), w('Someday', '待定')]))
    expect(out.columns[0].widgets).toEqual([{ widget: 'Inbox', title: '收件箱' }])
  })

  it('Inbox 和 Someday 分在两列：删掉 Someday，它那一列空了就整列拿掉（ADR-0014）', () => {
    const out = migrateWorkspace(cfg([w('Inbox', '收件箱')], [w('Someday', '待定')], [w('Overdue', '逾期')]))
    expect(keys(out)).toEqual([['Inbox'], ['Overdue']])
  })

  it('只有 Someday：改名成 Inbox，标题「待定」→「收件箱」，位置 / stackOrder / groupBy / filter 保留；focus hide → pill', () => {
    const out = migrateWorkspace(cfg([w('Someday', '待定', { stackOrder: 4, focus: 'hide', groupBy: 'thread', filter: { thread: 'life' } })], [w('TodayList', '今日')]))
    expect(keys(out)).toEqual([['Inbox'], ['TodayList']])
    expect(out.columns[0].widgets[0]).toEqual({ widget: 'Inbox', title: '收件箱', stackOrder: 4, focus: 'pill', groupBy: 'thread', filter: { thread: 'life' } })
  })

  it('只有 Someday：用户自己起的标题不动；没写 focus 的不替用户加；pill 保持 pill', () => {
    expect(migrateWorkspace(cfg([w('Someday', '以后')])).columns[0].widgets).toEqual([{ widget: 'Inbox', title: '以后' }])
    expect(migrateWorkspace(cfg([w('Someday', '待定', { focus: 'pill' })])).columns[0].widgets[0].focus).toBe('pill')
  })

  it('Someday 排在列中间时，改名后原位不动', () => {
    const out = migrateWorkspace(cfg([w('WeekList', '本周'), w('Someday', '待定'), w('Overdue', '逾期')]))
    expect(keys(out)).toEqual([['WeekList', 'Inbox', 'Overdue']])
  })

  it('多张 Someday：只有一张接班（没有 Inbox 时），或全部丢掉（有 Inbox 时）——结果里 Inbox 至多一张', () => {
    expect(keys(migrateWorkspace(cfg([w('Someday', 'a'), w('Someday', 'b')])))).toEqual([['Inbox']])
    expect(keys(migrateWorkspace(cfg([w('Inbox', 'i'), w('Someday', 'a'), w('Someday', 'b')])))).toEqual([['Inbox']])
  })

  it('已经是新形状 / 只有 Inbox / 没有这两张：返回同一个对象（不动）', () => {
    for (const c of [cfg([w('Inbox', '收件箱')]), cfg([w('TodayList', '今日')]), cfg([])]) expect(migrateWorkspace(c)).toBe(c)
  })

  it('幂等，且不改入参', () => {
    const before = structuredClone(legacyDefault)
    const once = migrateWorkspace(legacyDefault)
    expect(legacyDefault).toEqual(before)
    expect(migrateWorkspace(once)).toBe(once)
    const sOnly = cfg([w('Someday', '待定')])
    const sBefore = structuredClone(sOnly)
    const a = migrateWorkspace(sOnly)
    expect(sOnly).toEqual(sBefore)
    expect(migrateWorkspace(a)).toBe(a)
  })

  it('别的字段（breakpoint / spans / 列的 sticky / width / stackOrder）原样带过去', () => {
    const c: WorkspaceConfig = { breakpoint: 999, spans: { a: 1 }, columns: [{ span: 'a', width: 33, sticky: true, stackOrder: 7, widgets: [w('Someday', '待定')] }] }
    expect(migrateWorkspace(c)).toEqual({ breakpoint: 999, spans: { a: 1 }, columns: [{ span: 'a', width: 33, sticky: true, stackOrder: 7, widgets: [w('Inbox', '收件箱')] }] })
  })

  it('compactColumns：空栏拿掉；没有空栏返回同一个对象；全空至少留一列；不改入参', () => {
    const full = cfg([w('A', 'a')], [w('B', 'b')])
    expect(compactColumns(full)).toBe(full)
    const holey = cfg([w('A', 'a')], [], [w('B', 'b')], [])
    const before = structuredClone(holey)
    expect(keys(compactColumns(holey))).toEqual([['A'], ['B']])
    expect(holey).toEqual(before)
    const none = cfg([], [])
    expect(compactColumns(none).columns).toHaveLength(1)
    expect(compactColumns(cfg([]))).toEqual(cfg([]))
  })

  it('migrateWorkspace 也做压缩，列上的 width / sticky 跟着留下来的列走', () => {
    const c: WorkspaceConfig = {
      breakpoint: 1280,
      spans: { main: 44 },
      columns: [
        { span: 'main', width: 60, widgets: [w('TodayList', '今日')] },
        { span: 'rail', width: 40, sticky: true, widgets: [] },
      ],
    }
    expect(migrateWorkspace(c).columns).toEqual([{ span: 'main', width: 60, widgets: [w('TodayList', '今日')] }])
  })
})
