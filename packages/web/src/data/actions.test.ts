/* 改期到指定日期的 patch：只写 do_on / rank，do_on 的值原样是传进来的那个（周型仍是 ISO 周）。 */
import { TaskSchema } from '@itinerary/schema/browser'
import { describe, expect, it } from 'vitest'
import { datePatch, movePatch } from './actions'
import { setToday, nextWeek } from '@/lib/clock'
import type { Task } from '@/domain/types'
import { buildView } from '@/domain/view'

const mk = (id: string, o: Partial<Task> = {}): Task => TaskSchema.parse({ id, title: id, status: 'todo', ...o })

describe('datePatch', () => {
  it('排在那一天的最后（rank = 该组最大值 + 1，不含自己）', () => {
    const v = buildView([mk('a', { do_on: '2026-12-21', rank: 5 }), mk('b', { do_on: '2026-12-21', rank: 9 }), mk('c', { do_on: '2026-12-16', rank: 100 })], [], [])
    expect(datePatch(v, 'c', '2026-12-21')).toEqual({ do_on: '2026-12-21', rank: 10 })
  })
  it('收件箱里的任务改期 = 认领：只写 do_on + rank，status 不动（没有「分诊」这一步了）', () => {
    const v = buildView([mk('i'), mk('d', { status: 'doing' })], [], [])
    expect(datePatch(v, 'i', '2026-12-21')).toEqual({ do_on: '2026-12-21', rank: 1 })
    expect(datePatch(v, 'd', '2026-12-21')).not.toHaveProperty('status')
  })
  it('do_on 存的仍是传进来的 ISO 格式：周型不会被改写成日期范围', () => {
    const v = buildView([mk('a')], [], [])
    expect(datePatch(v, 'a', '2026-W53')!.do_on).toBe('2026-W53')
  })
  it('不存在的任务 → null', () => {
    expect(datePatch(buildView([], [], []), 'nope', '2026-12-21')).toBeNull()
  })
})

describe('movePatch：改期菜单的「下周」', () => {
  it("nextWeek = do_on 编码成下一周（ISO 周型），排在那一周浮动池的最后；不是某一天", () => {
    setToday('2026-12-15') // 周二，下周 = 2026-W52
    const v = buildView([mk('a', { do_on: '2026-12-15', rank: 1 }), mk('b', { do_on: '2026-W52', rank: 7 })], [], [])
    expect(nextWeek()).toBe('2026-W52')
    expect(movePatch(v, 'a', 'nextWeek')).toEqual({ do_on: '2026-W52', rank: 8 })
  })
  it('菜单恒定：「放入本周」永远是本周、「下周」永远是下周，周一到周日一天不差（以前周五起本周会自己变成下周）', () => {
    const v = buildView([mk('a', { do_on: '2026-12-10' })], [], [])
    const days: [string, string, string][] = [
      ['2026-12-14', '2026-W51', '2026-W52'], // 周一
      ['2026-12-15', '2026-W51', '2026-W52'], // 周二
      ['2026-12-17', '2026-W51', '2026-W52'], // 周四
      ['2026-12-18', '2026-W51', '2026-W52'], // 周五
      ['2026-12-19', '2026-W51', '2026-W52'], // 周六
      ['2026-12-20', '2026-W51', '2026-W52'], // 周日
      ['2026-12-21', '2026-W52', '2026-W53'], // 下周一：本周翻页，两项一起前进一周
    ]
    for (const [today, w, nw] of days) {
      setToday(today)
      expect(movePatch(v, 'a', 'week')!.do_on, `${today} 放入本周`).toBe(w)
      expect(movePatch(v, 'a', 'nextWeek')!.do_on, `${today} 下周`).toBe(nw)
    }
    setToday('2026-12-15')
  })
  it('收件箱里的任务放入下周 = 认领', () => {
    setToday('2026-12-15')
    const v = buildView([mk('i')], [], [])
    expect(movePatch(v, 'i', 'nextWeek')).toEqual({ do_on: nextWeek(), rank: 1 })
  })
})

describe('movePatch later（先放着）：清空 do_on、status todo，排在 do_on 空这一整组的最后', () => {
  it('从日程退回：do_on → null，doing / blocked 也写成 todo；rank 比 do_on 空组里任何一条都大', () => {
    const v = buildView([mk('a', { do_on: '2026-12-15', status: 'doing', rank: 1 }), mk('s', { rank: 40 }), mk('k', { rank: 7, thread: 'x' })], [], [])
    expect(movePatch(v, 'a', 'later')).toEqual({ do_on: null, status: 'todo', rank: 41 })
  })
})
