/*
 * 拖拽的**语义**（纯函数，不碰 DOM、不碰 dnd-kit）：一次拖拽 = 「把任务 X 放进区 Z 的某个位置」→ 一组 patch。
 * 拖拽不是新的写入路径：planDrop 只产出 patch，交给 commit()（AGENTS.md 约定 2、3），撤销、toast 全部继承。
 *
 * ── 区（zone）──
 *   today    do_on = 今天                      day      do_on = 那一天（本周七天）
 *   float    do_on = 周（降精度；周五起是下周）  inbox    do_on 空（「先放着」；收件箱与待定已合并，ADR-0013）
 *   thread   全景里的主题区：放进来 = 改 thread（group = 主题 id，null = 未分类），整条下游链一起走（见 threadMove.ts）。没有 rank、没有位置。
 *   源头区（只能拖出去、不能放进来）：overdue（逾期区）、static（本周待办里的「下周」等只读列表）
 *
 * ── rank ──
 * 顺序是同一个 do_on 下的一维浮点序（ADR-0004）。落点由用户**看见的**相邻两张卡决定（分组、折叠、主题筛选藏起来的不算邻居），
 * 新 rank = 这两张的中点（rankBetween）。只写必要的字段：任务现在的 rank 已经把它排在落点上，就不写 rank（见 planDrop）。
 * 两个邻居放不下（rank 并列——新建任务的默认 rank 就是 0，所以并列很常见；或精度耗尽）→ 用 schema 的 insertRank 在**前端**
 * 把整个 do_on 组按拖完的顺序重新均匀编号（只改 rank 一个字段）。不能写一个并列值指望服务端的自动重编号：它按文件路径排并列项，
 * 会把用户刚拖好的顺序抹掉。
 */
import { insertRank, rankBetween, rankGapTooSmall } from '@itinerary/schema/browser'
import { fmtWeekRange, weekEnd } from './dates'
import type { Patch, Task } from './types'
import { threadMovePlan } from './threadMove'
import type { View } from './view'
import { plainTitle } from '@/lib/inlineMd'

export type ZoneKind = 'today' | 'day' | 'float' | 'inbox' | 'thread'
/** 只能当拖出起点的区：overdue = 逾期区；static = 展示用、不收东西的列表（本周待办里的「下周」「本周浮动」留存项）。 */
export type SourceKind = ZoneKind | 'overdue' | 'static'

export interface ZoneSpec {
  kind: SourceKind
  /** 放进这个区 = 写成这个 do_on（inbox 是 null）。源头区里没意义，写它所在的 do_on 或 null。 */
  doOn: string | null
  /** 同一个 widget 实例的标识（React useId）。同一个任务可以同时出现在两个 widget 里，所以 id 必须带它。 */
  scope: string
  /**
   * 分组 widget（groupBy）里，这个区是哪一组（主题 id / null = 未分类）。undefined = 没分组。
   * 同一个 widget、同一个区里，不同组之间**不能互拖**——拖过去也不会换主题，只会留下一个看不出来的 rank 改动。
   */
  group?: string | null
  /** 这个区（这一组）里**当前显示着**的任务 id，按显示顺序。落点的「前一张 / 后一张」指的是屏幕上相邻的这两张。 */
  ids?: readonly string[]
  /** 给屏幕阅读器 / 反馈用的名字（thread 区需要：group 只是个 id） */
  label?: string
}

export const isDropKind = (k: SourceKind): k is ZoneKind => k !== 'overdue' && k !== 'static'

export function zoneId(z: ZoneSpec): string {
  return `${z.scope}|${z.kind}|${z.doOn ?? ''}|${z.group === undefined ? '' : (z.group ?? '-')}`
}

/**
 * 「过去的格子只收已完成」这条规则被拒时的原因文案（不拒 → null）。单独拿出来是因为挂历要给**明确的反馈**：
 * 这是唯一一种「用户看得见这个格子、拖过去却被拒」的情形（别的拒绝——收件箱不收已完成的——区本身就是灰的/不显眼），
 * 拒了不能默默掉回去。acceptsTask 也用它，所以「收不收」和「为什么不收」不会是两份。
 */
export function pastRejection(t: Pick<Task, 'status'>, zone: Pick<ZoneSpec, 'kind' | 'doOn'>, today: string): string | null {
  if (t.status === 'done' || !zone.doOn) return null
  if (zone.kind === 'day' && zone.doOn < today) return '过去的日子只收已完成的任务（放进去会立刻变逾期）'
  // 过去的周也一样：周型 do_on 在该周结束后才算逾期，把未完成项放进已结束的周 = 放下就逾期
  if (zone.kind === 'float' && weekEnd(zone.doOn) < today) return '已结束的周只收已完成的任务（放进去会立刻变逾期）'
  return null
}

/** 这个区能不能放进这个任务。today 是「今天」，所以过去的日子只收已完成的（记录补做的事），不收「会立刻变逾期」的未完成项。 */
export function acceptsTask(t: Pick<Task, 'status'>, zone: ZoneSpec, source: ZoneSpec | null, today: string): boolean {
  if (!isDropKind(zone.kind)) return false
  if (t.status === 'dropped') return false
  if (zone.kind === 'thread') return true // 换主题和排期无关：任何状态都能换
  if (zone.kind === 'inbox' && t.status === 'done') return false // 已完成的不是「先放着」
  if (pastRejection(t, zone, today)) return false
  // 同一 widget 同一区、不同分组：不收
  if (source && source.scope === zone.scope && source.kind === zone.kind && source.doOn === zone.doOn && source.group !== zone.group) return false
  return true
}

/** 整组能不能放进这个区：要**每一条**都收（不发明「收一半」的语义：过去的日子只收已完成的、收件箱不收已完成的……整组一起判）。空组不收。 */
export function acceptsGroup(tasks: readonly Pick<Task, 'status'>[], zone: ZoneSpec, source: ZoneSpec | null, today: string): boolean {
  return tasks.length > 0 && tasks.every((t) => acceptsTask(t, zone, source, today))
}

/**
 * 同一个区里，整组拖到另一组的前 / 后 = 换分组的先后次序（写主题自己的 rank，见 threadOrder.ts）。
 * 只给「整组拖动」用——单条卡片仍然不能跨分组互拖（那会改主题，acceptsTask 的 group 规则不变）。
 * 两边都得是真的主题组（未分类不是主题实体，永远最后，不能挪也不能当落点）；逾期区不是落点、也没有整组把手，这里再挡一道。
 */
export function canReorderGroups(source: ZoneSpec, target: ZoneSpec): boolean {
  if (!isDropKind(source.kind) || source.kind === 'thread') return false
  if (source.scope !== target.scope || source.kind !== target.kind || source.doOn !== target.doOn) return false
  return typeof source.group === 'string' && typeof target.group === 'string' && source.group !== target.group
}

/**
 * 全景里整个「主题区」拖到另一个主题区的前 / 后 = 换主题的先后次序（和工作台抓分组头是**同一个次序**：主题的 rank，planThreadMove）。
 * 两边都得是真主题区（未分类不是主题实体，永远最后，既不能挪也不能当落点）；同一个全景（scope）里；不能落在自己身上。
 * 和单条拖到别的主题区（改 thread）是两回事：那个走 planDrop，这个不动任何任务。
 */
export function canReorderThreadZones(source: ZoneSpec, target: ZoneSpec): boolean {
  if (source.kind !== 'thread' || target.kind !== 'thread' || source.scope !== target.scope) return false
  return typeof source.group === 'string' && typeof target.group === 'string' && source.group !== target.group
}

export interface DropTarget {
  zone: ZoneSpec
  /** 落在哪张卡上；null = 落在区的空白处 / 尾部（放到组的最后） */
  overId: string | null
  place: 'before' | 'after'
}
export interface DropPlan {
  items: { id: string; patch: Patch }[]
  /** 非空 = 同组被重新编号（多条写入），commit 用它做批量抽屉的标题 */
  label?: string
}

const byRank = (a: Task, b: Task) => a.rank - b.rank // Array.prototype.sort 是稳定的：并列保持快照顺序

/**
 * prev、next 之间取一个 rank，且**不与组里任何别的任务撞车**（包括屏幕上看不见的：别的主题、折叠起来的、以及 do_on 空组里的别的主题 / 子项）。
 * 为什么：服务端对「显式写了 rank、且与同 do_on 组里相邻项并列 / 太近」的写入，会把整组重新编号——
 * 那会改写一堆无关文件。中点正好撞上某个看不见的任务（1024 的倍数很常见：重编号的结果就是 1024、2048…）时，往 prev 那一侧挪。
 * 挪不出来返回 null，由调用方走前端重编号。
 */
function pickRank(prev: number | null, next: number | null, others: readonly number[]): number | null {
  let c = rankBetween(prev, next)
  for (let i = 0; i < 12 && c !== null; i++) {
    const hit = others.some((o) => rankGapTooSmall(Math.min(o, c!), Math.max(o, c!)))
    if (!hit) return c
    c = rankBetween(prev, c) // 往 prev 一侧再取半
  }
  return null
}

export function planDrop(v: View, activeId: string, target: DropTarget): DropPlan | null {
  const t = v.taskById.get(activeId)
  if (!t || !isDropKind(target.zone.kind)) return null
  const { kind, doOn } = target.zone

  // 全景的主题区：只有 thread（+ 下游链的 thread）会变，do_on / status / rank 一概不碰。已经在这个主题 = 没有改动（不替用户把散落的子项再拉回来）
  if (kind === 'thread') {
    const nv = target.zone.group ?? null
    if (t.thread === nv) return null
    const p = threadMovePlan(v, activeId, nv)
    return p && { items: p.items, label: p.label }
  }

  // ── 字段：do_on / status ──
  const patch: Patch = {}
  if (t.do_on !== doOn) patch.do_on = doOn
  // 从日程里退回收件箱 = 清空 do_on，doing / blocked 也写成 todo。但**已经在收件箱里的**（do_on 空）只是在区内换顺序：
  // 收件箱收 todo / doing / blocked（安全网），拖一下排序不能悄悄把 blocked / doing 抹成 todo——那是丢信息。
  if (kind === 'inbox' && t.status !== 'todo' && t.do_on !== null) patch.status = 'todo'

  // ── rank：看屏幕上相邻的两张 ──
  const sib = (target.zone.ids ?? []).filter((id) => id !== t.id && v.taskById.has(id))
  const oi = target.overId ? sib.indexOf(target.overId) : -1
  const si = oi >= 0 ? oi + (target.place === 'after' ? 1 : 0) : sib.length // 落点在 sib 里的下标
  const prev = v.taskById.get(sib[si - 1] ?? '')
  const next = v.taskById.get(sib[si] ?? '')

  // 只写必要的字段：任务现在的 rank 若已经（rank 升序，并列按快照顺序——服务端是按文件路径）把它排在这两张之间，就不写 rank。
  // 这样「收件箱 → 今日」通常只改 do_on，撤销时也不必把 rank 再写回去
  // （把 rank 写回一个与别人并列的值会触发服务端的整组重编号，撤销就不再逐字节还原了）。
  const at = new Map(v.tasks.map((x, i) => [x.id, i]))
  const before = (a: Task, b: Task) => a.rank < b.rank || (a.rank === b.rank && at.get(a.id)! < at.get(b.id)!)
  const fits = (!prev || before(prev, t)) && (!next || before(t, next))

  const items: DropPlan['items'] = []
  let label: string | undefined
  if (!fits) {
    const others = v.tasks.filter((x) => x.id !== t.id && x.do_on === doOn).map((x) => x.rank)
    const r = pickRank(prev?.rank ?? null, next?.rank ?? null, others)
    if (r !== null) patch.rank = r
    else {
      // 并列 / 精度耗尽：把**整个 do_on 组**按新顺序重新均匀编号，只改 rank。
      // 不能只编这个区：do_on 空这一整组（收件箱、各主题、各层子项）共用一个 rank 序，各自编出来的 1024 的倍数会互相撞车，服务端又会再编一遍。
      const group = v.tasks.filter((x) => x.id !== t.id && x.do_on === doOn).sort(byRank)
      const gi = prev ? group.findIndex((x) => x.id === prev.id) + 1 : next ? group.findIndex((x) => x.id === next.id) : group.length
      const res = insertRank(
        group.map((x) => ({ id: x.id, rank: x.rank })),
        gi,
        t.id,
      )
      for (const c of res.changed) {
        if (c.id === t.id) patch.rank = c.rank
        else items.push({ id: c.id, patch: { rank: c.rank } })
      }
      label = `「${plainTitle(t.title)}」拖动 · 同组 ${items.length + 1} 项重新编号`
    }
  }

  if (!Object.keys(patch).length) return null
  return { items: [{ id: t.id, patch }, ...items], label }
}

/**
 * 整组拖动（抓分组头）：一组任务一起放进一个区。**不发明新的落点语义**——就是把组里的任务按原有的相对顺序，
 * 一条接一条地当作「单条拖动」放进同一个落点（第一条放在落点上，后面的依次接在它后面），每一步都在「前面几条已经放好」的虚拟快照上算，
 * 所以 rank / 重编号的结果和你手动一条一条拖完全一样。产出仍是一个 DropPlan（同一个 commit、同一个 mutationId、一次撤销）。
 *
 * 不支持全景的主题区（换主题要带下游链，那是另一套语义；全景里也没有分组头可抓）→ null。
 * 任一条不被这个区收（acceptsTask）由调用方挡在碰撞检测里：不收的区整组都不高亮，这里不再重复判。
 */
export function planGroupDrop(v: View, ids: readonly string[], target: DropTarget): DropPlan | null {
  if (!isDropKind(target.zone.kind) || target.zone.kind === 'thread') return null
  const members = ids.filter((id) => v.taskById.has(id))
  if (!members.length) return null
  const gset = new Set(members)
  let sibs = (target.zone.ids ?? []).filter((id) => !gset.has(id)) // 区里本来就有这一组的（落回自己的区）：先拿走，再按落点重新插
  let anchor: { overId: string | null; place: 'before' | 'after' } = target.overId && !gset.has(target.overId) ? { overId: target.overId, place: target.place } : { overId: null, place: 'after' }
  const merged = new Map<string, Patch>()
  let cur = v
  for (const id of members) {
    const plan = planDrop(cur, id, { zone: { ...target.zone, ids: sibs }, overId: anchor.overId, place: anchor.place })
    if (plan) {
      for (const it of plan.items) merged.set(it.id, { ...(merged.get(it.id) ?? {}), ...it.patch })
      const patches = new Map(plan.items.map((it) => [it.id, it.patch]))
      const tasks = cur.tasks.map((t) => (patches.has(t.id) ? ({ ...t, ...patches.get(t.id) } as Task) : t))
      cur = { ...cur, tasks, taskById: new Map(tasks.map((t) => [t.id, t])) }
    }
    const at = anchor.overId ? sibs.indexOf(anchor.overId) + (anchor.place === 'after' ? 1 : 0) : sibs.length
    sibs = [...sibs.slice(0, at), id, ...sibs.slice(at)]
    anchor = { overId: id, place: 'after' }
  }
  if (!merged.size) return null
  return { items: [...merged].map(([id, patch]) => ({ id, patch })) }
}

/** 给屏幕阅读器 / 反馈用的区名。 */
export function zoneLabel(z: ZoneSpec): string {
  switch (z.kind) {
    case 'today':
      return '今日待办'
    case 'day':
      return `${z.doOn!.slice(5).replace('-', '/')} 这天`
    case 'float':
      return `${fmtWeekRange(z.doOn!)} 周浮动`
    case 'inbox':
      return '收件箱'
    case 'thread':
      return z.label ?? (z.group ? `主题「${z.group}」` : '未分类')
    case 'overdue':
      return '逾期区'
    case 'static':
      return '本周待办'
  }
}
