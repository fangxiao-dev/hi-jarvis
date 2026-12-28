/* 工作台 widget 注册表：收件箱与待定合并后只剩一张 Inbox（ADR-0013）。 */
import { TaskSchema } from '@itinerary/schema/browser'
import { describe, expect, it } from 'vitest'
import { WIDGETS } from './registry'
import { ctxFor } from '@/domain/queries'
import { buildView } from '@/domain/view'

describe('WIDGETS', () => {
  it('只有 TodayList / Overdue / WeekList / Inbox；Someday 已并入 Inbox（旧配置里残留的 Someday 走 Workbench 的「未知 widget」卡，不抛）', () => {
    expect(Object.keys(WIDGETS).sort()).toEqual(['Inbox', 'Overdue', 'TodayList', 'WeekList'])
    expect(WIDGETS.Someday).toBeUndefined()
    expect(WIDGETS.Inbox.label).toBe('收件箱')
  })

  it('Inbox 的计数就是收件箱查询的条数：没排期的 todo / doing / blocked，已排期的和已完成的不算；FocusPills 读的是同一个数', () => {
    const mk = (id: string, o = {}) => TaskSchema.parse({ id, title: id, status: 'todo', ...o })
    const v = buildView([mk('a'), mk('b', { status: 'doing' }), mk('c', { status: 'blocked' }), mk('d', { do_on: '2026-12-14' }), mk('e', { status: 'done' })], [], [])
    const q = ctxFor({ today: '2026-12-14', showHidden: false, globalThread: null })
    expect(WIDGETS.Inbox.count!(v, q)).toBe(3)
  })
})
