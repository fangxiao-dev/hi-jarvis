import { WidgetFrame } from './WidgetFrame'
import type { WidgetProps } from './types'

/** 阶段 4 才做的 widget 的占位。只证明「注册表 → 配置渲染器 → 外框」这条链是通的。 */
export function Placeholder({ cfg }: WidgetProps) {
  return (
    <WidgetFrame cfg={cfg}>
      <div className="px-head-x py-3 text-xs text-faint">{cfg.widget} · 已注册，尚未实现（阶段 4）</div>
    </WidgetFrame>
  )
}
