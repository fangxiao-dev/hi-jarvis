/* commit() 产生的「记录」：toast、批量抽屉、撤销都从这里读。纯 UI 侧状态，不是数据真相。 */
import { create } from 'zustand'
import type { Entity, EntityKind, Patch, Trashed } from '@/domain/types'

/** restore / discard 只出现在「撤销」产生的记录里：撤销 drop = restore，撤销 create = discard。 */
export type ItemOp = 'update' | 'create' | 'drop' | 'workspace' | 'restore' | 'discard'

export type ItemState =
  | 'pending' // 已乐观显示，等服务端
  | 'ok' // 已落盘
  | 'stale' // 服务端拒绝：客户端那一版已过期（recs 里已是对方的版本）
  | 'failed' // write_failed / exists / 传输失败 / 本地前置检查失败
  | 'undone' // 已被撤销

export interface ItemRecord {
  id: string
  /** update：改字段；create：新建；drop：删除任务（status:dropped + 移入 _trash）；workspace：整份布局（id = WORKSPACE_ID） */
  op: ItemOp
  title: string
  /** update：改了哪些字段。workspace：{ config: 新布局 }。create / drop：{} */
  patch: Patch
  /** update：patch 涉及的字段在 commit 时刻的旧值——撤销就是把它写回去。workspace：{ config: 旧布局 }。 */
  before: Patch
  /** create：新建的整个实体；drop：删除前的整个实体（撤销 restore 时乐观显示用，文件本身由服务端从 _trash 挪回）。 */
  entity?: Entity
  entityKind?: EntityKind
  diff: string[]
  state: ItemState
  /** 这次写入产出的 rev；撤销用它做乐观锁，确保撤销不会覆盖之后别人的改动。重编号会让它过期，commit 会把它更新成最新的 */
  newRev?: string
  /**
   * drop 成功时服务端交回的 {from, trash, status}。**只给这一次，服务端不记**——
   * 撤销 drop（restore）只能靠它；丢了就只能去 _trash/ 手动捡。
   * restore 项自己也带着它（发出去的那份）。
   */
  trashed?: Trashed
  /** 服务端说：原文件不是 canonical 格式，这次写入把它整体规范化了。UI 必须让人看见（文件是真相，用户可能在别的编辑器里看它）。 */
  normalized?: boolean
  /** stale 时服务端的当前 rev（「覆盖」就基于它重发） */
  currentRev?: string
  /** failed 的原因文案 */
  detail?: string
  /** stale 的处理结果 */
  resolved?: 'theirs' | 'overwritten'
  /** 撤销这一项时失败了 */
  undoError?: string
  /**
   * drop：commit 那一刻它的直接子项（id + 原 parent = 被 drop 的 id）。服务端 drop 时会把这些子项的 parent 置空，
   * 而 restore 不负责挂回去（契约 §3 / §103）——撤销时前端对它们补发 patch。
   */
  orphans?: { id: string; parent: string }[]
}

export type RecordKind = 'user' | 'undo' | 'overwrite'

export interface CommitRecord {
  id: string // = mutationId
  label?: string
  kind: RecordKind
  at: number
  /** kind=undo 时：被撤销的那条记录的 id */
  undoOf?: string
  undoable: boolean
  status: 'pending' | 'settled'
  items: ItemRecord[]
}

interface FeedbackState {
  records: CommitRecord[]
  drawerId: string | null
  addRecord(r: CommitRecord): void
  patchRecord(id: string, fn: (r: CommitRecord) => CommitRecord): void
  patchItem(recordId: string, itemId: string, fn: (i: ItemRecord) => ItemRecord): void
  openDrawer(id: string): void
  closeDrawer(): void
}

const MAX_RECORDS = 50

export const useFeedback = create<FeedbackState>((set) => ({
  records: [],
  drawerId: null,
  addRecord: (r) => set((s) => ({ records: [...s.records, r].slice(-MAX_RECORDS) })),
  patchRecord: (id, fn) => set((s) => ({ records: s.records.map((r) => (r.id === id ? fn(r) : r)) })),
  patchItem: (recordId, itemId, fn) =>
    set((s) => ({
      records: s.records.map((r) => (r.id === recordId ? { ...r, items: r.items.map((i) => (i.id === itemId ? fn(i) : i)) } : r)),
    })),
  openDrawer: (id) => set({ drawerId: id }),
  closeDrawer: () => set({ drawerId: null }),
}))

export const counts = (r: CommitRecord) => {
  const n = (st: ItemState) => r.items.filter((i) => i.state === st).length
  return { ok: n('ok'), undone: n('undone'), bad: n('stale') + n('failed'), pending: n('pending'), total: r.items.length }
}
