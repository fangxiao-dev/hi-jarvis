/* 把一个 patch 描述成人话（toast / 批量抽屉用）。commit 时算好存进记录，不在渲染时重算——
   这样即使后来主题被删、任务被改，撤销抽屉里读到的还是「当时」的描述。 */
import { fmtDoOnFull } from './doOn'
import { md } from './dates'
import type { Entity, Patch, WorkspaceConfig } from './types'
import type { View } from './view'

const rankText = (x: number) => String(Math.round(x * 1000) / 1000)

export function fmtField(v: View, key: string, val: unknown): string {
  if (key === 'do_on') return fmtDoOnFull(val as string | null)
  if (key === 'rank') return rankText(val as number)
  if (key === 'thread') return val ? (v.threadById.get(val as string)?.title ?? String(val)) : '未分类'
  if (key === 'due') return val ? md(val as string) : '—'
  if (key === 'parent') return val ? `「${v.taskById.get(val as string)?.title ?? val}」` : '—'
  if (key === 'notes') return '…'
  return val === null || val === undefined ? '—' : String(val)
}

/** 每个键一条 `key 旧 → 新`。rank 只有在它是唯一变化时才说（排序细节不该淹没真正的改动）。 */
export function describePatch(v: View, before: Entity, patch: Patch, withRank = false): string[] {
  const b = before as unknown as Record<string, unknown>
  const keys = Object.keys(patch)
  const parts = keys
    .filter((k) => k !== 'rank' && k !== 'notes')
    .map((k) => `${k} ${fmtField(v, k, b[k])} → ${fmtField(v, k, patch[k])}`)
  if (keys.includes('notes')) parts.push('备注已更新')
  if (keys.includes('rank') && (withRank || !parts.length)) parts.push(`rank ${fmtField(v, 'rank', b.rank)} → ${fmtField(v, 'rank', patch.rank)}`)
  return parts
}

/** workspace 布局的改动，说成人话（按 widget 的先后位置对比；布局是纯数据，没有别的身份）。 */
export function describeWorkspace(a: WorkspaceConfig, b: WorkspaceConfig): string[] {
  const out: string[] = []
  if (a.breakpoint !== b.breakpoint) out.push(`breakpoint ${a.breakpoint} → ${b.breakpoint}`)
  const wa = a.columns.flatMap((c) => c.widgets)
  const wb = b.columns.flatMap((c) => c.widgets)
  if (wa.length !== wb.length) out.push(`widget ${wa.length} 个 → ${wb.length} 个`)
  else {
    wb.forEach((w, i) => {
      const o = wa[i]
      if (o.groupBy !== w.groupBy) out.push(`${w.title} 分组 ${o.groupBy ?? '无'} → ${w.groupBy ?? '无'}`)
      if (JSON.stringify(o.filter) !== JSON.stringify(w.filter)) out.push(`${w.title} 筛选已改`)
      if (o.title !== w.title) out.push(`标题 ${o.title} → ${w.title}`)
    })
  }
  if (!out.length && JSON.stringify(a) !== JSON.stringify(b)) out.push('布局已修改')
  return out
}

/** 服务端回 normalized:true 时给人看的话：它写的那个文件，原来的排版不是规范格式，被整体整理了。 */
export const normalizedShort = (title: string) => `「${title}」这个文件的格式被规范化了`
export const NORMALIZED_DETAIL = '字段内容没变，只是排版（换行 / 缩进 / 引号等）被整理成规范格式；原文已备份在 vault 的 .backup/。'
