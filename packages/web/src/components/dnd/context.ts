/* 拖拽的 UI 状态（谁在被拖、悬停在哪个区/哪张卡的上半还是下半）。纯显示用——写入全在 DndLayer 的 onDragEnd 里走 commit()。 */
import { createContext, useContext } from 'react'
import type { ZoneSpec } from '@/domain/dnd'

export interface ItemData {
  type: 'item'
  taskId: string
  zone: ZoneSpec
}
export interface ZoneData {
  type: 'zone'
  zone: ZoneSpec
  empty: boolean
}
/** 折叠成一行的连续空日：悬停一会儿自动展开，落在它上面 = 展开并取消（不替用户猜是哪天）。 */
export interface RunData {
  type: 'run'
  key: string
}
/** 挂历的「上一周 / 下一周」按钮：拖着任务悬停一小段时间 → 自动翻周（跨周拖）。落在它上面 = 不改动。 */
export interface NavData {
  type: 'nav'
  dir: -1 | 1
}
export type DndData = ItemData | ZoneData | RunData | NavData

export interface DndUi {
  activeTaskId: string | null
  target: {
    zoneId: string | null
    itemId: string | null
    place: 'before' | 'after' | null
    runKey: string | null
    /** 悬停在翻周按钮上 */
    navDir: -1 | 1 | null
    /** 悬停在一个**不收**这条任务的格子上：原因文案（区变红 + 放手时 toast）。null = 收 */
    rejected: string | null
  } | null
}
export const DndUiContext = createContext<DndUi>({ activeTaskId: null, target: null })
export const useDndUi = () => useContext(DndUiContext)
