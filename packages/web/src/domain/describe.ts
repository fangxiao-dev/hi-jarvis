/* 把一个 patch 描述成人话（toast / 批量抽屉用）。commit 时算好存进记录，不在渲染时重算——
   这样即使后来主题被删、任务被改，撤销抽屉里读到的还是「当时」的描述。 */
import { fmtDoOnFull } from './doOn'
import { md } from './dates'
import { getToday } from '@/lib/clock'
import type { Entity, Patch, WorkspaceConfig } from './types'
import { keyedWidgets, locateWidget } from '@/workspace/layout'
import type { View } from './view'
import { plainTitle } from '@/lib/inlineMd'

const rankText = (x: number) => String(Math.round(x * 1000) / 1000)

/** toast / 抽屉里给人看的字段名：不把 do_on / rank 这类内部字段名直接当文案（docs/ux-backlog.md B 组）。 */
const FIELD_LABEL: Record<string, string> = { do_on: '排期', rank: '顺序', thread: '主题', due: '截止', parent: '父项', status: '状态', title: '标题' }
const STATUS_LABEL: Record<string, string> = { todo: '待办', doing: '进行中', blocked: '阻塞', done: '已完成', dropped: '已删除' }
const fieldLabel = (k: string) => FIELD_LABEL[k] ?? k

export function fmtField(v: View, key: string, val: unknown): string {
  if (key === 'do_on') return fmtDoOnFull(val as string | null, getToday())
  if (key === 'rank') return rankText(val as number)
  if (key === 'status') return STATUS_LABEL[val as string] ?? String(val)
  if (key === 'thread') return val ? (v.threadById.get(val as string)?.title ?? String(val)) : '未分类'
  if (key === 'due') return val ? md(val as string) : '—'
  if (key === 'parent') return val ? `「${plainTitle(v.taskById.get(val as string)?.title ?? String(val))}」` : '—'
  if (key === 'title') return plainTitle(String(val ?? ''))
  if (key === 'notes') return '…'
  return val === null || val === undefined ? '—' : String(val)
}

/** 每个键一条 `key 旧 → 新`。rank 只有在它是唯一变化时才说（排序细节不该淹没真正的改动）。 */
export function describePatch(v: View, before: Entity, patch: Patch, withRank = false): string[] {
  const b = before as unknown as Record<string, unknown>
  const keys = Object.keys(patch)
  const parts = keys
    .filter((k) => k !== 'rank' && k !== 'notes')
    .map((k) => `${fieldLabel(k)} ${fmtField(v, k, b[k])} → ${fmtField(v, k, patch[k])}`)
  if (keys.includes('notes')) parts.push('备注已更新')
  if (keys.includes('rank') && (withRank || !parts.length)) parts.push(`${fieldLabel('rank')} ${fmtField(v, 'rank', b.rank)} → ${fmtField(v, 'rank', patch.rank)}`)
  return parts
}

/**
 * 整组拖动的 toast 文案：「KaiSpan 2 条 · 排期 — → 12/17」。组里任务原来的 do_on 不止一种时说「多个日期」（一个组里可以有昨天的、今天的）。
 * 只说组的整体改动：排期变了说排期；没变但状态变了（如 进行中 → 待办）说状态；都没变只是换了位置说顺序。
 */
export function describeGroupMove(v: View, name: string, memberIds: readonly string[], items: readonly { id: string; patch: Patch }[]): string {
  const patchOf = new Map(items.map((i) => [i.id, i.patch]))
  const members = memberIds.map((id) => v.taskById.get(id)).filter((t): t is NonNullable<typeof t> => !!t)
  const head = `${name} ${members.length} 条`
  const withKey = (k: string) => members.filter((t) => k in (patchOf.get(t.id) ?? {}))
  const doOn = withKey('do_on')
  if (doOn.length) {
    const froms = [...new Set(members.map((t) => fmtField(v, 'do_on', t.do_on)))]
    return `${head} · 排期 ${froms.length === 1 ? froms[0] : '多个日期'} → ${fmtField(v, 'do_on', patchOf.get(doOn[0].id)!.do_on)}`
  }
  const st = withKey('status')
  if (st.length) {
    const froms = [...new Set(members.map((t) => fmtField(v, 'status', t.status)))]
    return `${head} · 状态 ${froms.length === 1 ? froms[0] : '多种'} → ${fmtField(v, 'status', patchOf.get(st[0].id)!.status)}`
  }
  return `${head} · 调整了顺序`
}

/** 主题改名的 toast：变的是主题的显示名（文件名和 id 不变），所有显示它的地方一起变。 */
export function describeThreadRename(from: string, to: string): string {
  return `主题改名 · ${from} → ${to}（所有区里显示的名字一起变）`
}

/** 整组换分组先后次序的 toast：变的是主题自己的顺序，不是排期，也不动任何任务。 */
export function describeGroupReorder(v: View, movedId: string, targetId: string, place: 'before' | 'after'): string {
  const name = (id: string) => v.threadById.get(id)?.title ?? id
  return `分组顺序 · ${name(movedId)} 移到 ${name(targetId)} ${place === 'before' ? '前面' : '后面'}（所有区里的分组一起变）`
}

/** workspace 布局的改动，说成人话（按 widget 的先后位置对比；布局是纯数据，没有别的身份）。 */
export function describeWorkspace(a: WorkspaceConfig, b: WorkspaceConfig): string[] {
  const out: string[] = []
  if (a.breakpoint !== b.breakpoint) out.push(`breakpoint ${a.breakpoint} → ${b.breakpoint}`)
  const wa = a.columns.flatMap((c) => c.widgets)
  const wb = b.columns.flatMap((c) => c.widgets)
  const ka = keyedWidgets(a)
  const kb = keyedWidgets(b)
  const ids = (k: typeof ka) => JSON.stringify(k.flat().map((x) => x.key).sort())
  if (wa.length !== wb.length) out.push(`模块 ${wa.length} 个 → ${wb.length} 个`)
  else if (ids(ka) === ids(kb)) {
    // 同一批卡：按身份（widget|标题，重复的带 #n）对比，说清楚谁换了栏、哪一栏换了顺序（拖动卡片重排）
    const old = new Map(ka.flat().map((x) => [x.key, x.w]))
    for (const { w, key } of kb.flat()) {
      const o = old.get(key)!
      if (o.groupBy !== w.groupBy) out.push(`${w.title} 分组 ${o.groupBy ?? '无'} → ${w.groupBy ?? '无'}`)
      if (JSON.stringify(o.filter) !== JSON.stringify(w.filter)) out.push(`${w.title} 筛选已改`)
      if (locateWidget(a, key)!.col !== locateWidget(b, key)!.col) out.push(`${w.title} 移到第 ${locateWidget(b, key)!.col + 1} 栏`)
    }
    kb.forEach((col, ci) => {
      const before = ka[ci]?.map((x) => x.key)
      const after = col.map((x) => x.key)
      const sameMembers = !!before && JSON.stringify([...before].sort()) === JSON.stringify([...after].sort())
      if (sameMembers && JSON.stringify(before) !== JSON.stringify(after)) out.push(`第 ${ci + 1} 栏顺序已调整`)
    })
  } else {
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
export const normalizedShort = (title: string) => `「${plainTitle(title)}」这个文件的格式被规范化了`
export const NORMALIZED_DETAIL = '字段内容没变，只是排版（换行 / 缩进 / 引号等）被整理成规范格式；原文已备份在 vault 的 .backup/。'
