/*
 * 领域动作 = 把「用户意图」翻译成 patch，然后交给 commit()。
 * 这里不碰 adapter、不管回滚/撤销/反馈——那些是 commit 的事，写一遍就够。
 */
import { TaskSchema } from '@itinerary/schema/browser'
import { commit } from './commit'
import { getDisplayedView } from './syncStore'
import { getToday, nextWeek, thisWeek } from '@/lib/clock'
import { addDays } from '@/domain/dates'
import { weekDemoteTarget } from '@/domain/doOn'
import { nextNewRank } from '@/domain/panorama'
import { UNCAT } from '@/domain/queries'
import { threadMovePlan } from '@/domain/threadMove'
import type { Patch, Task } from '@/domain/types'
import { type View } from '@/domain/view'

function maxRankOn(v: View, doOn: string | null, exceptId: string): number {
  let m = 0
  for (const t of v.tasks) if (t.id !== exceptId && t.do_on === doOn && t.status !== 'inbox' && t.rank > m) m = t.rank
  return m
}

export type MoveKind = 'today' | 'tomorrow' | 'week' | 'later'

export function weekDemote() {
  const to = weekDemoteTarget(getToday(), thisWeek(), nextWeek())
  return { to, label: to === nextWeek() ? '下周' : '本周' }
}

export function movePatch(v: View, id: string, kind: MoveKind): Patch | null {
  const t = v.taskById.get(id)
  if (!t) return null
  if (kind === 'later') {
    // 清空 do_on 且 status→todo：「看过了、想做、不排期」落进待定，绝不退回收件箱
    return { do_on: null, status: 'todo', rank: maxRankOn(v, null, id) + 1 }
  }
  const today = getToday()
  const doOn = kind === 'today' ? today : kind === 'tomorrow' ? addDays(today, 1) : weekDemote().to
  const patch: Patch = { do_on: doOn, rank: maxRankOn(v, doOn, id) + 1 }
  if (t.status === 'inbox') patch.status = 'todo' // 认领 = 分诊
  return patch
}

export function moveTask(id: string, kind: MoveKind) {
  const v = getDisplayedView()
  const patch = movePatch(v, id, kind)
  return patch ? commit({ items: [{ id, patch }] }) : Promise.resolve(null)
}

export function toggleDone(id: string) {
  const t = getDisplayedView().taskById.get(id)
  if (!t) return Promise.resolve(null)
  return commit({ items: [{ id, patch: { status: t.status === 'done' ? 'todo' : 'done' } }] })
}

/**
 * 换主题：整条下游链跟着走（每个后代都改 thread，且只改 thread）。
 * 一次 commit → ≥3 条自动进批量抽屉，可「全部撤销」。目标就是它当前的主题 → 不是写入。
 */
export function setThread(id: string, key: string) {
  const v = getDisplayedView()
  const plan = threadMovePlan(v, id, key === UNCAT ? null : key)
  return plan ? commit({ items: plan.items, label: plan.label }) : Promise.resolve(null)
}

/** 一个 widget 里的批量动作（头部菜单）：这是「批量」走 commit 的另一个真实入口 */
export function batchMove(ids: string[], kind: MoveKind, label: string) {
  const v = getDisplayedView()
  const used = new Map<string | null, number>() // 同一批里落到同一天的几条，rank 要依次递增，不然全是同一个值
  const items = ids.flatMap((id) => {
    const patch = movePatch(v, id, kind)
    if (!patch) return []
    const doOn = patch.do_on as string | null
    const rank = Math.max(used.get(doOn) ?? 0, patch.rank as number)
    used.set(doOn, rank + 1)
    return [{ id, patch: { ...patch, rank } }]
  })
  return commit({ items, label })
}
export function batchComplete(ids: string[], label: string) {
  return commit({ items: ids.map((id) => ({ id, patch: { status: 'done' } as Patch })), label })
}

/** 新建任务（默认进收件箱）。id 由前端生成（乐观显示要用）；默认值由同一份 TaskSchema 补齐。 */
export function createTask(title: string, extra: Partial<Task> = {}) {
  const t = title.trim()
  if (!t) return Promise.resolve(null)
  const id = `t-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`
  const entity = TaskSchema.parse({ ...extra, id, title: t })
  return commit({ items: [{ op: 'create', kind: 'task', entity }] })
}

/**
 * 全景里某个主题区的「+ 新建」：一条**顶层**项。thread = 这个区（UNCAT → 空），status todo、do_on 空（拆解和排期是两个动作：不进今日，进待定），
 * rank 排在 do_on 空这一整组的最后（见 nextNewRank：不与任何别的任务并列）。隐藏的主题不给新建（UI 不画入口，这里再拦一次）。
 */
export function createTopLevel(title: string, key: string) {
  const v = getDisplayedView()
  const th = key === UNCAT ? null : v.threadById.get(key)
  if (key !== UNCAT && (!th || th.state === 'hidden')) return Promise.resolve(null)
  return createTask(title, { thread: th ? th.id : null, status: 'todo', do_on: null, rank: nextNewRank(v) })
}

/** 新建子项：继承父项的主题，do_on 空（还没认领），status todo，rank 同上。 */
export function createSubItem(parentId: string, title: string) {
  const v = getDisplayedView()
  const p = v.taskById.get(parentId)
  if (!p) return Promise.resolve(null)
  return createTask(title, { parent: parentId, thread: p.thread, status: 'todo', do_on: null, rank: nextNewRank(v) })
}

/** 删除任务 = status:dropped + 文件移入 _trash/（不物理删除）。撤销 = 用删除前的内容重新创建。 */
export function dropTask(id: string) {
  return commit({ items: [{ op: 'drop', id }] })
}

