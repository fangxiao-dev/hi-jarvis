/* 挂历：三种 do_on 精度各在哪里；逾期留在原位；跨周导航。 */
import { EventSchema, TaskSchema, ThreadSchema } from '@itinerary/schema/browser'
import { describe, expect, it } from 'vitest'
import { shiftWeek, weekModel } from './calendar'
import { ctxFor } from './queries'
import type { CalEvent, Task, Thread } from './types'
import { buildView } from './view'

const TODAY = '2026-12-16' // 周三，W51（12/14–12/20）
const mk = (id: string, o: Partial<Task> = {}): Task => TaskSchema.parse({ id, title: id, status: 'todo', ...o })
const ev = (id: string, date: string, o: Partial<CalEvent> = {}): CalEvent => EventSchema.parse({ id, title: id, date, kind: 'appointment', ...o })
const th = (id: string, state: 'active' | 'hidden' = 'active'): Thread => ThreadSchema.parse({ id, title: id, domain: 'work', color: '#2563eb', state })
const q = (o = {}) => ({ ...ctxFor({ today: TODAY, showHidden: false, globalThread: null }), ...o })

describe('挂历周模型', () => {
  const v = buildView(
    [
      mk('day', { do_on: '2026-12-17', rank: 2 }),
      mk('day0', { do_on: '2026-12-17', rank: 1 }),
      mk('wk', { do_on: '2026-W51' }),
      mk('nowk', { do_on: '2026-W52' }),
      mk('none'), // do_on 空：不在挂历里
      mk('inbox', { status: 'inbox', do_on: '2026-12-17' }),
      mk('gone', { status: 'dropped', do_on: '2026-12-17' }),
    ],
    [ev('e', '2026-12-18'), ev('multi', '2026-12-19', { end_date: '2026-12-20' })],
    [],
  )
  const m = weekModel(v, q(), '2026-W51')
  it('七天，周一起，只有本周这七天', () => {
    expect(m.days.map((d) => d.date)).toEqual(['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18', '2026-12-19', '2026-12-20'])
    expect(m.days.map((d) => d.isToday)).toEqual([false, false, true, false, false, false, false])
    expect(m.days.map((d) => d.isPast)).toEqual([true, true, false, false, false, false, false])
  })
  it('日期型 → 那一天的格子，按 rank 排；收件箱 / 已删 / 空 do_on 都不进格子', () => {
    expect(m.days[3].tasks.map((t) => t.id)).toEqual(['day0', 'day'])
    expect(m.days.flatMap((d) => d.tasks).map((t) => t.id).sort()).toEqual(['day', 'day0'])
  })
  it('周型 → 该周的横带，不进任何一格；别的周的周型不在这一周', () => {
    expect(m.band.map((t) => t.id)).toEqual(['wk'])
    expect(weekModel(v, q(), '2026-W52').band.map((t) => t.id)).toEqual(['nowk'])
  })
  it('事件进格子；跨天事件每一天都有', () => {
    expect(m.days[4].events.map((e) => e.id)).toEqual(['e'])
    expect(m.days[5].events.map((e) => e.id)).toEqual(['multi'])
    expect(m.days[6].events.map((e) => e.id)).toEqual(['multi'])
  })
  it('隐藏主题的事件随主题隐藏，打开「显示已隐藏」回来', () => {
    const v2 = buildView([], [ev('h', '2026-12-17', { thread: 'hid' })], [th('hid', 'hidden')])
    expect(weekModel(v2, q(), '2026-W51').days[3].events).toHaveLength(0)
    expect(weekModel(v2, q({ showHidden: true }), '2026-W51').days[3].events).toHaveLength(1)
  })
})

describe('逾期留在原位（ADR-0003）', () => {
  const v = buildView(
    [
      mk('od', { do_on: '2026-12-10' }), // 逾期的日期型，W50
      mk('odw', { do_on: '2026-W49' }), // 逾期的周型
      mk('odone', { do_on: '2026-12-09', status: 'done' }), // 完成了：不是逾期
      mk('cur', { do_on: '2026-12-14' }), // 本周早些天、未完成 = 逾期，但就在本周的格子里
    ],
    [],
    [],
  )
  it('逾期任务仍在它自己的 do_on 那一格——挂历不挪、不写', () => {
    const m = weekModel(v, q(), '2026-W50')
    expect(m.days[3].date).toBe('2026-12-10')
    expect(m.days[3].tasks.map((t) => t.id)).toEqual(['od'])
    expect(weekModel(v, q(), '2026-W49').band.map((t) => t.id)).toEqual(['odw'])
    expect(weekModel(v, q(), '2026-W51').days[0].tasks.map((t) => t.id)).toEqual(['cur'])
  })
  it('今天的周看不到更早的格子：用 earlierOverdue 告知有几条、最早在哪一周（不含已完成的）', () => {
    const m = weekModel(v, q(), '2026-W51')
    expect(m.earlierOverdue).toEqual({ count: 2, firstWeek: '2026-W49' })
    expect(weekModel(v, q(), '2026-W49').earlierOverdue.count).toBe(0)
  })
  it('weekModel 是纯查询：调完之后任务一个字没变', () => {
    const before = JSON.stringify(v.tasks)
    weekModel(v, q(), '2026-W50')
    expect(JSON.stringify(v.tasks)).toBe(before)
  })
})

describe('跨周导航', () => {
  it('上一周 / 下一周，含跨年（2026 有 53 周）', () => {
    expect(shiftWeek('2026-W51', 1)).toBe('2026-W52')
    expect(shiftWeek('2026-W51', -1)).toBe('2026-W50')
    expect(shiftWeek('2026-W53', 1)).toBe('2027-W01')
    expect(shiftWeek('2027-W01', -1)).toBe('2026-W53')
  })
})
