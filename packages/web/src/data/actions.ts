/*
 * 领域动作 = 把「用户意图」翻译成 patch，然后交给 commit()。
 * 这里不碰 adapter、不管回滚/撤销/反馈——那些是 commit 的事，写一遍就够。
 */
import { TaskSchema } from '@itinerary/schema/browser'
import { commit } from './commit'
import { getDisplayedView } from './syncStore'
import { getToday, nextWeek, thisWeek } from '@/lib/clock'
import { addDays } from '@/domain/dates'
import { nextNewRank } from '@/domain/panorama'
import { UNCAT } from '@/domain/queries'
import { threadMovePlan } from '@/domain/threadMove'
import { planThreadRename } from '@/domain/threadRename'
import type { Patch, Task } from '@/domain/types'
import { type View } from '@/domain/view'

function maxRankOn(v: View, doOn: string | null, exceptId: string): number {
  let m = 0
  for (const t of v.tasks) if (t.id !== exceptId && t.do_on === doOn && t.rank > m) m = t.rank
  return m
}

/** 'week' = 本周、'nextWeek' = 下周：永远是字面意思，和今天星期几无关（以前周五起 'week' 会自己变成下周，已去掉）。 */
export type MoveKind = 'today' | 'tomorrow' | 'week' | 'nextWeek' | 'later'

/** 把任务排到一个具体的 do_on（日期型或周型都行）：排在那一组的最后。 */
export function datePatch(v: View, id: string, doOn: string): Patch | null {
  const t = v.taskById.get(id)
  if (!t) return null
  return { do_on: doOn, rank: maxRankOn(v, doOn, id) + 1 }
}

export function movePatch(v: View, id: string, kind: MoveKind): Patch | null {
  const t = v.taskById.get(id)
  if (!t) return null
  if (kind === 'later') {
    // 清空 do_on 且 status→todo：「先放着」= 落进收件箱（ADR-0013：do_on 空是唯一的「没排期」）
    return { do_on: null, status: 'todo', rank: maxRankOn(v, null, id) + 1 }
  }
  const today = getToday()
  return datePatch(v, id, kind === 'today' ? today : kind === 'tomorrow' ? addDays(today, 1) : kind === 'nextWeek' ? nextWeek() : thisWeek())
}

/** 改期到指定的某一天（改期菜单的「明天 / 选日期」）。和 moveTask 一样只是 commit，没有自己的撤销 / 提示逻辑。 */
export function moveTaskToDate(id: string, date: string) {
  const patch = datePatch(getDisplayedView(), id, date)
  return patch ? commit({ items: [{ id, patch }] }) : Promise.resolve(null)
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

/** 批量完成：唯一保留的批量动作（它是「我真的做完了」的断言）。批量顺延已删——见 docs/ux-backlog.md「明确不做的」 */
export function batchComplete(ids: string[], label: string) {
  return commit({ items: ids.map((id) => ({ id, patch: { status: 'done' } as Patch })), label })
}

/**
 * 新建面板里「选了日期 / 主题」之后，新任务多带的字段（纯函数，可测）。
 *   · 什么都没选 → {}：status 缺省 todo、do_on 空 = 先放着，进收件箱（走到这里的是「明确清掉日期」——不碰日期的默认是今天，见 resolveDraft）
 *   · 选了日期 → status todo、do_on、排在那一组的最后
 *   · 只选了主题 → 仍是先放着（进收件箱），带上 thread
 */
export function newTaskExtra(v: View, pick: { doOn: string | null; thread: string | null }): Partial<Task> {
  const extra: Partial<Task> = {}
  if (pick.thread && v.threadById.has(pick.thread)) extra.thread = pick.thread
  if (pick.doOn) Object.assign(extra, { status: 'todo', do_on: pick.doOn, rank: maxRankOn(v, pick.doOn, '') + 1 })
  return extra
}

/** 全景里点分组头改主题名：只改 title（id / 文件名不动），一次 commit = 一条 toast、一次撤销。没变 / 空名 = 不写。 */
export function renameThread(id: string, raw: string): Promise<unknown> | undefined {
  const plan = planThreadRename(getDisplayedView(), id, raw)
  return plan ? commit({ items: plan.items, label: plan.label, compact: true }) : undefined
}

/** 新建任务（status 缺省 todo、do_on 缺省空 = 进收件箱）。id 由前端生成（乐观显示要用）；默认值由同一份 TaskSchema 补齐。 */
export function createTask(title: string, extra: Partial<Task> = {}) {
  const t = title.trim()
  if (!t) return Promise.resolve(null)
  const id = `t-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`
  const entity = TaskSchema.parse({ ...extra, id, title: t })
  return commit({ items: [{ op: 'create', kind: 'task', entity }] })
}

/** 挂历某一天的「+ 新建」：这一天的一条任务（do_on = 那天，status todo），排在那天的最后。和任何新建一样走 commit，可撤销。 */
export function createOnDay(title: string, date: string) {
  const v = getDisplayedView()
  return createTask(title, { status: 'todo', do_on: date, rank: maxRankOn(v, date, '') + 1 })
}

/**
 * 全景里某个主题区的「+ 新建」：一条**顶层**项。thread = 这个区（UNCAT → 空），status todo、do_on 空（拆解和排期是两个动作：不进今日，进收件箱），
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

