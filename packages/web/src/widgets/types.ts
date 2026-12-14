import type { ComponentType } from 'react'
import type { WidgetConfig } from '@/domain/types'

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
}
