/*
 * 全景的数据（只有「分哪几个区、每个区里是哪些顶层项」）。视图即查询；**不含任何位置**（ADR-0004 / AGENTS.md 约定 5）。
 * 区怎么排到屏幕上是另一层：panoLayout.ts。
 *
 * 区 = 每个 Thread 一个 + 固定排最后的「未分类」（thread == null，不是 Thread 实体）。
 * 区内 = 该主题的**顶层**任务（没有活着的父项的），按 rank 排；直接子项在展开时才出现。
 * 收件箱不在全景里（它有自己的 widget；全景是俯瞰已经分拣过的）。
 * 隐藏的主题：默认整区不出现；「显示已隐藏」打开（或全局筛选就是它）才出现，且**不给新建入口**。
 */
import type { QueryCtx } from './queries'
import { matchThread, UNCAT } from './queries'
import type { Task, Thread } from './types'
import type { View } from './view'

export interface PanoZone {
  /** Thread id，或 UNCAT */
  key: string
  /** null = 未分类 */
  thread: Thread | null
  hidden: boolean
  top: Task[]
  openCount: number
  /** 这一区的未完成的非顶层项数（子项、子子项……）：只是个信息数字，不做跨层汇总 */
  subCount: number
  /** 属于这一区、但还在收件箱里没分拣的条数 */
  inboxCount: number
  /** 隐藏的主题区不给新建入口（「搁下的线里不该再冒新东西」） */
  canCreate: boolean
}

/** 同一层的排序：rank，再 do_on（空排后），再 id——和 rank 并列时顺序仍然确定。 */
export function sibSort(a: Task, b: Task): number {
  if (a.rank !== b.rank) return a.rank - b.rank
  const da = a.do_on ?? '~'
  const db = b.do_on ?? '~'
  if (da !== db) return da < db ? -1 : 1
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
}

const alive = (t: Task) => t.status !== 'dropped'

/** 有一个活着的父项（存在且没被删）= 子项，不是顶层。父项已删 / 不存在的子项升格为顶层，否则它在全景里就消失了。 */
export function isTopLevel(v: View, t: Task): boolean {
  if (!t.parent) return true
  const p = v.taskById.get(t.parent)
  return !p || !alive(p)
}

/** 直接子项（不含已删），排好序。 */
export function kidsOf(v: View, id: string): Task[] {
  return (v.childrenOf.get(id) ?? []).filter(alive).sort(sibSort)
}

/**
 * 勾完成前要拦的东西：这一项**直接**子项里还没完成的（不含已删；不跨层汇总，CONTEXT.md「链，不是树」）。
 * 工作台的 TaskCard 和全景的行共用同一个完成圆圈（components/DoneCheck），拦不拦只由这一个函数说了算。
 */
export function openKidsOf(v: View, id: string): Task[] {
  return kidsOf(v, id).filter((k) => k.status !== 'done')
}

export function panoramaZones(v: View, q: QueryCtx): PanoZone[] {
  const visible = (th: Thread) => th.state !== 'hidden' || q.showHidden || q.globalThread === th.id
  const active = v.threads.filter((t) => t.state !== 'hidden' && visible(t))
  const hidden = v.threads.filter((t) => t.state === 'hidden' && visible(t))
  const keys = [...active, ...hidden].map((t) => t.id).concat(UNCAT) // 未分类固定排最后
  const wanted = q.globalThread ? keys.filter((k) => k === q.globalThread) : keys
  return wanted.map((key): PanoZone => {
    const thread = key === UNCAT ? null : (v.threadById.get(key) ?? null)
    const inZone = v.tasks.filter((t) => alive(t) && matchThread(v, t, key))
    const top = inZone.filter((t) => t.status !== 'inbox' && isTopLevel(v, t)).sort(sibSort)
    const isHidden = thread?.state === 'hidden'
    return {
      key,
      thread,
      hidden: !!isHidden,
      top,
      openCount: top.filter((t) => t.status !== 'done').length,
      subCount: inZone.filter((t) => !isTopLevel(v, t) && t.status !== 'done').length,
      inboxCount: inZone.filter((t) => t.status === 'inbox' && isTopLevel(v, t)).length,
      canCreate: !isHidden,
    }
  })
}

/**
 * 新建项（顶层或子项，都是 do_on 空）的 rank：比 do_on 空这一整组里**任何**任务的 rank 都大。
 * 为什么不是「只看这一区 / 这个父项的最大值 + 1」：服务端对「显式写了 rank、且与同 do_on 组里别的任务并列」的新建会把整组重新编号，
 * 而 do_on 空这一组是收件箱、待定、各主题、各层子项**全部**共用的——只看本区取到的 rank 很容易和别处的撞上（实测：撞上后改写了 3 个无关文件）。
 * 排在整组最后，自然也排在这一区 / 这个父项的最后。
 */
export function nextNewRank(v: View): number {
  let m = 0
  for (const t of v.tasks) if (t.do_on === null && t.rank > m) m = t.rank
  return Math.floor(m) + 1
}
