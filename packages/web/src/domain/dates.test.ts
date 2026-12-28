import { describe, expect, it } from 'vitest'
import { addDays, dowMon0, fmtWeekRange, fmtWeekRangeRel, fridayOfWeek, isoWeekOf, nextMonday, weekEnd, weekStart } from './dates'

/*
 * 周型 do_on（'2026-W51'）在界面上一律显示成日期范围（docs/ux-backlog.md「ISO 周记法」）。
 * 这是最容易错一天的地方：ISO 周从周一算，W01 是「含 1 月 4 日的那周」，所以 W01 的周一常常落在上一年的 12 月。
 * 下面的期望值都是手算出来的（对着日历），不是拿被测函数自己的输出回填。
 */
describe('fmtWeekRange：ISO 周 → 实际日期范围（周一到周日）', () => {
  it('普通的一周：2026-W51 = 12/14（周一）– 12/20（周日）', () => {
    expect(fmtWeekRange('2026-W51')).toBe('12/14–12/20')
    expect(fmtWeekRange('2026-W52')).toBe('12/21–12/27')
  })

  it('跨年（W53 横跨年底）：2026-W53 = 12/28 – 次年 01/03', () => {
    // 2026-01-01 是周四 → 2026 有 53 个 ISO 周；W53 的周一是 12/28，周日是 2027-01-03
    expect(fmtWeekRange('2026-W53')).toBe('12/28–01/03')
    expect(weekStart('2026-W53')).toBe('2026-12-28')
    expect(weekEnd('2026-W53')).toBe('2027-01-03')
  })

  it('跨年（W01 的周一在上一年）：2027-W01 = 01/04–01/10（这一年的 W01 完全在新年里）', () => {
    // 2027-01-01 是周五，1 月 4 日（周一）所在周 = W01
    expect(fmtWeekRange('2027-W01')).toBe('01/04–01/10')
  })

  it('跨年（W01 的周一在上一年）：2026-W01 = 12/29（2025）– 01/04', () => {
    // 2026-01-04 是周日 → 含 1/4 的那周从 2025-12-29（周一）开始
    expect(fmtWeekRange('2026-W01')).toBe('12/29–01/04')
    expect(weekStart('2026-W01')).toBe('2025-12-29')
  })

  it('跨年：2025-W01 = 12/30（2024）– 01/05；2020-W53 = 12/28 – 01/03（2021）', () => {
    expect(fmtWeekRange('2025-W01')).toBe('12/30–01/05')
    expect(weekStart('2025-W01')).toBe('2024-12-30')
    expect(fmtWeekRange('2020-W53')).toBe('12/28–01/03')
    expect(weekEnd('2020-W53')).toBe('2021-01-03')
  })

  it('闰年的 2 月底不错位：2024-W09 = 02/26–03/03', () => {
    expect(fmtWeekRange('2024-W09')).toBe('02/26–03/03')
  })

  it('范围永远是 7 天、永远从周一开始到周日结束（扫 2019–2031 的每一周）', () => {
    for (let y = 2019; y <= 2031; y++) {
      for (let n = 1; n <= 52; n++) {
        const w = `${y}-W${String(n).padStart(2, '0')}`
        const s = weekStart(w)
        expect(dowMon0(s), w).toBe(0)
        expect(addDays(s, 6), w).toBe(weekEnd(w))
        expect(dowMon0(weekEnd(w)), w).toBe(6)
      }
    }
  })

  it('范围里的每一天回算回这一周（isoWeekOf 与 weekStart 互为反函数，含跨年）', () => {
    for (const w of ['2026-W53', '2027-W01', '2026-W01', '2025-W01', '2020-W53', '2026-W51']) {
      for (let i = 0; i < 7; i++) expect(isoWeekOf(addDays(weekStart(w), i)), `${w}+${i}`).toBe(w)
      expect(isoWeekOf(addDays(weekStart(w), -1)), `${w}-1`).not.toBe(w)
      expect(isoWeekOf(addDays(weekStart(w), 7)), `${w}+7`).not.toBe(w)
    }
  })

  it('界面文案里不出现 W 编号', () => {
    expect(fmtWeekRange('2026-W51')).not.toMatch(/W\d/)
    expect(fmtWeekRangeRel('2026-W51', '2026-W51')).not.toMatch(/W\d/)
  })

  it('认不得的输入原样返回，不抛错（展示层的纵深防御）', () => {
    expect(fmtWeekRange('2026-12-16')).toBe('2026-12-16')
    expect(fmtWeekRange('')).toBe('')
  })
})

describe('fmtWeekRangeRel：本周 / 下周 前缀', () => {
  it('本周、下周带上说明，其余只有范围', () => {
    expect(fmtWeekRangeRel('2026-W51', '2026-W51')).toBe('本周 12/14–12/20')
    expect(fmtWeekRangeRel('2026-W52', '2026-W51')).toBe('下周 12/21–12/27')
    expect(fmtWeekRangeRel('2027-W02', '2026-W51')).toBe('01/11–01/17')
  })
  it('「下周」跨年也对：今天在 2026-W53 → 下周是 2027-W01（不是 2026-W54）', () => {
    expect(fmtWeekRangeRel('2027-W01', '2026-W53')).toBe('下周 01/04–01/10')
  })
})

describe('日期快捷项', () => {
  it('nextMonday：严格晚于今天的下一个周一（今天就是周一 → 7 天后）', () => {
    expect(nextMonday('2026-12-14')).toBe('2026-12-21') // 周一
    expect(nextMonday('2026-12-16')).toBe('2026-12-21') // 周三
    expect(nextMonday('2026-12-20')).toBe('2026-12-21') // 周日
    expect(nextMonday('2026-12-28')).toBe('2027-01-04') // 跨年
  })
  it('fridayOfWeek：这一周的周五', () => {
    expect(fridayOfWeek('2026-12-14')).toBe('2026-12-18')
    expect(fridayOfWeek('2026-12-20')).toBe('2026-12-18') // 周日 → 本周（已过去）的周五
    expect(fridayOfWeek('2026-12-28')).toBe('2027-01-01')
  })
})
