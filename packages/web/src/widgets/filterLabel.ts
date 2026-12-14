import { UNCAT } from '@/domain/queries'
import type { WidgetConfig } from '@/domain/types'
import type { View } from '@/domain/view'

/** 标题旁「主题：xxx」徽标里的名字；没有 filter.thread 就是 null。 */
export function filterLabelOf(view: View, cfg: WidgetConfig): string | null {
  const k = cfg.filter?.thread
  return k ? (k === UNCAT ? '未分类' : (view.threadById.get(k)?.title ?? k)) : null
}
