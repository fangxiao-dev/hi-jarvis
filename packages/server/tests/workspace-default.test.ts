/**
 * 默认布局（vault 里没有 workspace.json 时用）的不变量，以及它和 sample-vault/workspace.json 不许各说各话。
 * 逾期是右侧常驻栏里的独立 Overdue widget：它必须恰好出现一次，否则要么没有逾期（丢活），要么今日待办再内联一份（同一条出现两处）。
 */
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { WorkspaceConfigSchema } from '@itinerary/schema'
import { describe, expect, it } from 'vitest'
import { DEFAULT_WORKSPACE } from '../src/workspace'

const sample = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'sample-vault', 'workspace.json'), 'utf8')) as unknown

describe('DEFAULT_WORKSPACE', () => {
  it('通过 schema（含 sticky / 列级与 widget 级 stackOrder，没被 schema 吞掉）', () => {
    expect(WorkspaceConfigSchema.parse(DEFAULT_WORKSPACE)).toEqual(DEFAULT_WORKSPACE)
  })
  it('逾期恰好一个 Overdue widget，在 sticky 常驻栏里', () => {
    const hosts = DEFAULT_WORKSPACE.columns.filter((c) => c.widgets.some((w) => w.widget === 'Overdue'))
    expect(hosts).toHaveLength(1)
    expect(hosts[0].widgets.filter((w) => w.widget === 'Overdue')).toHaveLength(1)
    expect(hosts[0].sticky).toBe(true)
  })
  it('今日居中三栏 28/44/28；窄屏拉直 今日 → 逾期 → 本周 → 收件箱（收件箱与待定已合并，ADR-0013）', () => {
    const cols = DEFAULT_WORKSPACE.columns
    expect(cols.map((c) => c.widgets.map((w) => w.widget))).toEqual([['Inbox'], ['TodayList', 'WeekList'], ['Overdue']])
    expect(cols.map((c) => DEFAULT_WORKSPACE.spans[c.span])).toEqual([28, 44, 28])
    const order = cols.flatMap((c) => c.widgets).sort((a, b) => (a.stackOrder ?? 99) - (b.stackOrder ?? 99)).map((w) => w.widget)
    expect(order).toEqual(['TodayList', 'Overdue', 'WeekList', 'Inbox'])
  })
  it('专注态（ADR-0011）：今日不声明 focus（留着）；其余都声明，逾期 / 收件箱是 pill', () => {
    const f = Object.fromEntries(DEFAULT_WORKSPACE.columns.flatMap((c) => c.widgets).map((w) => [w.widget, w.focus]))
    expect(f).toEqual({ Inbox: 'pill', TodayList: undefined, WeekList: 'hide', Overdue: 'pill' })
  })
  it('没有 Someday（已并入 Inbox）：默认布局和 sample-vault 里都不再出现', () => {
    for (const cfg of [DEFAULT_WORKSPACE, sample as typeof DEFAULT_WORKSPACE]) expect(cfg.columns.flatMap((c) => c.widgets).map((w) => w.widget)).not.toContain('Someday')
  })
  it('和 sample-vault/workspace.json 一致', () => {
    expect(WorkspaceConfigSchema.parse(sample)).toEqual(DEFAULT_WORKSPACE)
  })
})
