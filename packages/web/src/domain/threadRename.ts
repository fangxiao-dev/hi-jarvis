/*
 * 主题改名的写入计划（纯函数）：只改 frontmatter 的 title——**id 和文件名不动**（主题文件名就是 id，title 只是显示名）。
 * 走现有 POST /api/mutate 的 update（主题 title 本来就是可 patch 的字段），不开新端点。
 * 上限 THREAD_NAME_MAX 个字符（按码点）：输入框里已经拦了，这里是第二道——哪怕有别的入口，也不会写进超长的名字。
 * 空名字 / 没变 / 找不到主题 = null（不写，调用方回退原值）。
 */
import { clampCp, THREAD_NAME_MAX } from '@/lib/nameLimit'
import { normalizeTitle } from '@/lib/inlineMd'
import { describeThreadRename } from './describe'
import type { Patch } from './types'
import type { View } from './view'

export interface ThreadRenamePlan {
  items: { id: string; patch: Patch }[]
  label: string
}

export function planThreadRename(v: View, id: string, raw: string): ThreadRenamePlan | null {
  const t = v.threadById.get(id)
  if (!t) return null
  const next = clampCp(normalizeTitle(raw).replace(/\s+/g, ' ').trim(), THREAD_NAME_MAX)
  if (!next || next === t.title) return null
  return { items: [{ id, patch: { title: next } }], label: describeThreadRename(t.title, next) }
}
