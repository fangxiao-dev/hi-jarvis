/* 纯文本场景（toast / 抽屉 / 描述 / aria）里的任务标题不许带 Markdown 标记：一律走 plainTitle。 */
import { TaskSchema } from '@itinerary/schema/browser'
import { describe, expect, it } from 'vitest'
import { describePatch, fmtField, normalizedShort } from './describe'
import { buildView } from './view'
import { staleToastCopy } from '@/data/staleCopy'
import { plainTitle } from '@/lib/inlineMd'

const RAW = '修 `lint` 的 **根因**'
const MARKS = /[*`]/
const t = TaskSchema.parse({ id: 'a', title: RAW, status: 'todo' })
const v = buildView([t, TaskSchema.parse({ id: 'k', title: '子项 `x`', status: 'todo', parent: 'a' })], [], [])

describe('展示任务标题的纯文本场景没有标记', () => {
  it('plainTitle 本身', () => {
    expect(plainTitle(RAW)).toBe('修 lint 的 根因')
  })
  it('describe：标题改动、父项、规范化提示', () => {
    expect(fmtField(v, 'title', RAW)).toBe('修 lint 的 根因')
    expect(fmtField(v, 'parent', 'a')).toBe('「修 lint 的 根因」')
    expect(describePatch(v, t, { title: '写 **周报**' }).join('；')).toBe('标题 修 lint 的 根因 → 写 周报')
    expect(normalizedShort(RAW)).not.toMatch(MARKS)
  })
  it('stale toast 标题', () => {
    const c = staleToastCopy(RAW, describePatch(v, t, { title: '`y`' }))
    expect(c.title).not.toMatch(MARKS)
    expect(c.description).not.toMatch(MARKS)
  })
})
