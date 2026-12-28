/*
 * 「撤销上一次改动」：全局 Ctrl/⌘+Z 和顶栏的「撤销」按钮共用。撤销的是 commit 记录（一个 mutationId = 一次动作，整组拖动 / 批量写入也是一次），
 * 和 toast 上的「撤销」是同一个东西，只是不用赶在 toast 消失前点。连按 = 一步步往回退（已撤销的记录不再算）。
 */
import { toast } from 'sonner'
import { undoRecord } from './commit'
import { useFeedback, type CommitRecord } from './feedbackStore'

/** 最近一条还有东西可撤的记录（撤销产生的记录本身 undoable=false，不算）。 */
export const lastUndoable = (records: readonly CommitRecord[]): CommitRecord | undefined =>
  [...records].reverse().find((r) => r.undoable && r.items.some((i) => i.state === 'ok'))

export const useCanUndo = () => useFeedback((s) => !!lastUndoable(s.records))

export function undoLast(): boolean {
  const r = lastUndoable(useFeedback.getState().records)
  if (!r) {
    toast('没有可撤销的改动')
    return false
  }
  void undoRecord(r.id)
  return true
}
