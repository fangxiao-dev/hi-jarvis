import type { ComponentType } from 'react'
import type { QueryCtx } from '@/domain/queries'
import type { WidgetConfig } from '@/domain/types'
import type { View } from '@/domain/view'

/** 每个 widget 拿到的只有它自己的配置项；数据自己从 store/query 取。 */
export interface WidgetProps {
  cfg: WidgetConfig
}
export interface WidgetDef {
  /** 给配置界面/Hermes 看的名字 */
  label: string
  component: ComponentType<WidgetProps>
  /** false = 只占了注册位，还没实现（阶段 4） */
  implemented: boolean
  /** 专注态胶囊上的数字（只在配置里写了 focus:'pill' 时用）。没有 = 胶囊只有名字。 */
  count?: (view: View, q: QueryCtx) => number
}
