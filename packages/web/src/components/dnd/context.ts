/* 拖拽的 UI 状态（谁在被拖、悬停在哪个区/哪张卡的上半还是下半）。纯显示用——写入全在 DndLayer 的 onDragEnd 里走 commit()。 */
import { createContext, useContext } from 'react'
import type { ZoneSpec } from '@/domain/dnd'

export interface ItemData {
  type: 'item'
  taskId: string
  zone: ZoneSpec
  /** 整组拖动（抓分组头）：这一组里**当前显示着**的任务 id，按显示顺序；taskId 是其中第一条。单条拖动没有这个字段。 */
  groupIds?: string[]
  /** 整组拖动：组名（「KaiSpan」），toast / 浮层 / 屏幕阅读器用 */
  groupLabel?: string
  /** 全景里抓**主题区的头**（不是任务）：拖到另一个主题区的前 / 后 = 换主题次序。taskId 是空串，没有 groupIds。 */
  threadHead?: { id: string; label: string }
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
  /** 正在整组拖动：这一组的任务 id 和组名（源头那几张卡据此画成「被拿走」的虚线框） */
  groupIds?: string[]
  groupLabel?: string
  /** 正在拖全景里的主题区头：源头那个区画成「被拿走」，浮层画成一条主题头 */
  threadHead?: { id: string; label: string }
  /** 被拖那张卡起手时的高度（px） */
  slotHeight?: number
  /** 被拖那张卡起手时的宽度（px）：拖拽浮层保持原宽 */
  slotWidth?: number
  target: {
    zoneId: string | null
    itemId: string | null
    place: 'before' | 'after' | null
    runKey: string | null
    /** 悬停在翻周按钮上 */
    navDir: -1 | 1 | null
    /** 悬停在一个**不收**这条任务的格子上：原因文案（区变红 + 放手时 toast）。null = 收 */
    rejected: string | null
    /** 整组拖动悬停在**另一组**上（换分组次序）：插入线画在那一组的前面 / 后面。null = 不是换序 */
    groupPlace: 'before' | 'after' | null
    /** 换序的插入线沿哪个方向：'y' = 横线（上下排的分组）；'x' = 竖线（全景网格里左右并排的主题区） */
    groupAxis: 'x' | 'y' | null
  } | null
}
export const DndUiContext = createContext<DndUi>({ activeTaskId: null, target: null })
export const useDndUi = () => useContext(DndUiContext)
