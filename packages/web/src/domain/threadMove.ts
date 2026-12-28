/*
 * 「换主题」的写入计划（纯函数）：整条下游链跟着走——每个后代都改 thread，且**只改 thread**（不动 status / do_on / rank）。
 * 工作台卡片上的主题菜单（actions.setThread）和全景里的跨区拖拽（dnd.planDrop 的 thread 区）都从这里取计划，
 * 所以「级联」只有一份实现，下游链的遍历用 schema 包的 descendantsOf（BFS + seen 防环），这里不再写第二份。
 */
import { descendantsOf } from '@itinerary/schema/browser'
import { fmtField } from './describe'
import type { Patch } from './types'
import type { View } from './view'
import { plainTitle } from '@/lib/inlineMd'

export interface ThreadMovePlan {
  items: { id: string; patch: Patch }[]
  /** 带子项时的批量抽屉标题；没有子项就是单条写入，不需要 */
  label?: string
  /** 被连带改主题的下游条数（不含自己） */
  followers: number
}

/** nv = 目标主题 id；null = 未分类。已经在目标主题的后代不写（少写一个文件）。 */
export function threadMovePlan(v: View, id: string, nv: string | null): ThreadMovePlan | null {
  const t = v.taskById.get(id)
  if (!t) return null
  const desc = descendantsOf(v.tasks, id).filter((x) => x.thread !== nv)
  const items = [{ id, patch: { thread: nv } as Patch }, ...desc.map((x) => ({ id: x.id, patch: { thread: nv } as Patch }))]
  const label = desc.length
    ? `${plainTitle(t.title)} · 主题 ${fmtField(v, 'thread', t.thread)} → ${fmtField(v, 'thread', nv)}（含 ${desc.length} 条子项）`
    : undefined
  return { items, label, followers: desc.length }
}
