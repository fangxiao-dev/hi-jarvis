/* do_on 的展示：周型一律是日期范围，但存的值（输入）不被改写（ADR-0001：do_on 单字段编码三种精度）。 */
import { TaskSchema } from '@itinerary/schema/browser'
import { describe, expect, it } from 'vitest'
import { describePatch } from './describe'
import { doOnHint, fmtDoOn, fmtDoOnFull } from './doOn'
import { setToday } from '@/lib/clock'
import type { Task } from './types'
import { buildView } from './view'

const mk = (id: string, o: Partial<Task> = {}): Task => TaskSchema.parse({ id, title: id, status: 'todo', ...o })

describe('fmtDoOn / fmtDoOnFull / doOnHint：周型显示成日期范围', () => {
  it('日期型 → 月/日；周型 → 范围；空 → —', () => {
    expect(fmtDoOn('2026-12-16')).toBe('12/16')
    expect(fmtDoOn('2026-W51')).toBe('12/14–12/20')
    expect(fmtDoOn(null)).toBe('—')
  })
  it('跨年的周：2026-W53 → 12/28–01/03；2027-W01 → 01/04–01/10', () => {
    expect(fmtDoOn('2026-W53')).toBe('12/28–01/03')
    expect(fmtDoOn('2027-W01')).toBe('01/04–01/10')
    expect(fmtDoOn('2026-W01')).toBe('12/29–01/04')
  })
  it('fmtDoOnFull 给了 today 才区分这周 / 下周 / 整周；不给 = 老写法（这周）', () => {
    expect(fmtDoOnFull('2026-W51', '2026-12-15')).toBe('12/14–12/20 这周')
    expect(fmtDoOnFull('2026-W52', '2026-12-15')).toBe('12/21–12/27 下周')
    expect(fmtDoOnFull('2026-W01', '2026-12-15')).toBe('12/29–01/04 整周')
    expect(fmtDoOnFull('2026-W52')).toBe('12/21–12/27 这周')
    expect(fmtDoOnFull('2026-12-16', '2026-12-15')).toBe('12/16')
  })
  it('describe 用的完整写法也没有 W 编号，并带上「这周」以区别于单日', () => {
    expect(fmtDoOnFull('2026-W51')).toBe('12/14–12/20 这周')
    expect(fmtDoOnFull('2026-W51')).not.toMatch(/W\d/)
    expect(fmtDoOnFull('2026-12-16')).toBe('12/16')
  })
  it('悬浮说明保留「认了这周，没定哪天」这句教心智模型的话', () => {
    expect(doOnHint('2026-W51')).toBe('认了这周（12/14–12/20），没定哪天')
    expect(doOnHint('2026-12-16')).toBe('认了 12/16 这天')
    expect(doOnHint(null)).toBe('没排期')
  })
  it('非法值当作没认（展示层不抛）', () => {
    expect(fmtDoOn('not-a-date')).toBe('—')
  })
})

describe('describePatch：toast / 抽屉里不出现内部字段名和 W 编号', () => {
  const t = mk('t1', { do_on: '2026-12-16' })
  const v = buildView([t], [], [])
  it('改成周型：「排期 12/16 → 12/14–12/20 这周」；下周写「下周」、更远的周写「整周」（改期菜单的「下周」不能说成「这周」）', () => {
    setToday('2026-12-15')
    expect(describePatch(v, t, { do_on: '2026-W52' })).toEqual(['排期 12/16 → 12/21–12/27 下周'])
    expect(describePatch(v, t, { do_on: '2026-W53' })).toEqual(['排期 12/16 → 12/28–01/03 整周'])
    const [line] = describePatch(v, t, { do_on: '2026-W51' })
    expect(line).toBe('排期 12/16 → 12/14–12/20 这周')
    expect(line).not.toMatch(/do_on|W\d/)
  })
  it('清空 do_on + status → 「排期 12/16 → —」「状态 待办 → 待办」不露字段名', () => {
    const lines = describePatch(v, mk('t2', { do_on: '2026-12-16', status: 'doing' }), { do_on: null, status: 'todo' })
    expect(lines).toEqual(['排期 12/16 → —', '状态 进行中 → 待办'])
  })
  it('rank 只有在它是唯一变化时才说，且叫「顺序」', () => {
    expect(describePatch(v, t, { rank: 5 })).toEqual(['顺序 0 → 5'])
    expect(describePatch(v, t, { do_on: '2026-12-17', rank: 5 })).toHaveLength(1)
  })
})
