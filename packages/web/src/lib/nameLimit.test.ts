/* 主题名 ≤ 10 个字符：按码点数，汉字和英文都算 1 个；超出的输入放不进去。 */
import { describe, expect, it } from 'vitest'
import { clampCp, cpLen, fitInsert, THREAD_NAME_MAX } from './nameLimit'

describe('字符数按码点', () => {
  it('上限是 10', () => expect(THREAD_NAME_MAX).toBe(10))
  it('汉字 / 英文 / 数字都算 1 个：「个人 AI 工作流」9（含空格）、「KaiSpan」7', () => {
    expect(cpLen('个人 AI 工作流')).toBe(9) // 含两个空格；用户口头说「8」是没数空格——9 仍在上限内
    expect(cpLen('KaiSpan')).toBe(7)
    expect(cpLen('琐事')).toBe(2)
  })
  it('emoji 算 1 个（不是 .length 的 2）；组合字符按码点（不按字形）', () => {
    expect('😀'.length).toBe(2)
    expect(cpLen('😀')).toBe(1)
    expect(cpLen('😀😀😀😀😀😀😀😀😀😀')).toBe(10)
    expect(cpLen('😀'.repeat(11))).toBe(11)
  })
  it('clampCp：截到上限，不把一个 emoji 劈成两半', () => {
    expect(clampCp('一二三四五六七八九十十一', 10)).toBe('一二三四五六七八九十')
    expect(clampCp('😀'.repeat(12), 10)).toBe('😀'.repeat(10))
    expect(clampCp('短', 10)).toBe('短')
  })
})

describe('fitInsert：这一次输入放得下几个字', () => {
  it('还有空位：整段放进去', () => expect(fitInsert('KaiSpan', 7, 7, '12', 10)).toBe('12'))
  it('正好 10 个再输：一个都放不进去（第 11 个输不进去）', () => {
    expect(fitInsert('一二三四五六七八九十', 10, 10, '一', 10)).toBe('')
    expect(fitInsert('一二三四五六七八九', 9, 9, '十一', 10)).toBe('十') // 只剩一个位置：放前一个
  })
  it('选中一段再输入：选区会被替换，容量按「选区之外」算', () => {
    expect(fitInsert('一二三四五六七八九十', 0, 10, '新名字', 10)).toBe('新名字')
    expect(fitInsert('一二三四五六七八九十', 2, 4, '甲乙丙', 10)).toBe('甲乙') // 剩 8 个，空 2 个
  })
  it('粘贴一大段：只放进放得下的前一段', () => expect(fitInsert('ab', 2, 2, '0123456789ABC', 10)).toBe('01234567'))
  it('emoji 按 1 个算', () => {
    expect(fitInsert('😀'.repeat(9), 18, 18, '😀😀', 10)).toBe('😀')
    expect(fitInsert('😀'.repeat(10), 20, 20, '😀', 10)).toBe('')
  })
  it('已经超长的旧名字（比如 12 个）：只能删、不能加', () => {
    const long = '一二三四五六七八九十甲乙'
    expect(fitInsert(long, 12, 12, '加', 10)).toBe('')
    expect(fitInsert(long, 0, 1, '换', 10)).toBe('') // 选区之外还剩 11 个：仍然超，放不进
    expect(fitInsert(long, 0, 3, '换', 10)).toBe('换') // 选区之外剩 9 个：只放得下 1 个
  })
})
