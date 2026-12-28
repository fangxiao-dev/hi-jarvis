/* 只读的标题渲染（行内 **粗体** / `代码`）：给不是 EditableTitle 的地方用（父项那一行、认领入口）。React 元素，没有 innerHTML。 */
import { Fragment } from 'react'
import { parseInline, type Inline } from '@/lib/inlineMd'

const nodes = (ns: Inline[]) =>
  ns.map((n, i) => (n.t === 'text' ? <Fragment key={i}>{n.s}</Fragment> : n.t === 'code' ? <code key={i}>{n.s}</code> : <strong key={i}>{nodes(n.kids)}</strong>))

export function InlineTitle({ text, className }: { text: string; className?: string }) {
  return <span className={`inline-md${className ? ` ${className}` : ''}`}>{nodes(parseInline(text))}</span>
}
