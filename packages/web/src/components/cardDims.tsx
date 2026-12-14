/*
 * 卡片维度表：卡片上每个「可被 groupBy 接管的维度」在这里登记一次。
 * TaskCard 遍历这张表渲染；ctxDims(cfg) 说哪个维度已经由分组头表达了，就跳过哪个。
 * —— TaskCard 里没有任何 `if (groupBy === 'thread')`。加新维度 = 这里加一项。
 */
import type { ReactNode } from 'react'
import { ChevronDown } from 'lucide-react'
import { ThreadMenu } from './ThreadMenu'
import { DueChip } from './chips'
import type { DimKey, Task } from '@/domain/types'
import type { View } from '@/domain/view'

export interface CardDim {
  /** lead：状态 chip 之前；trail：之后 */
  slot: 'lead' | 'trail'
  chip(t: Task, v: View): ReactNode
  /** 维度被分组头接管（chip 被藏）后，修改它的入口要挪到操作区，否则用户就改不了了 */
  action?(t: Task, v: View): ReactNode
}

export const CARD_DIMS: Partial<Record<DimKey, CardDim>> = {
  thread: {
    slot: 'lead',
    chip: (t, v) => <ThreadMenu task={t} view={v} variant="tag" />,
    action: (t, v) => <ThreadMenu task={t} view={v} variant="button" />,
  },
  due: {
    slot: 'trail',
    chip: (t) => <DueChip task={t} />,
  },
}

export const DIM_ACTION_ICON = <ChevronDown className="size-3" />
