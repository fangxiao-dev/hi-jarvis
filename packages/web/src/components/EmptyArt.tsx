/*
 * 空态占位插画。两张图共用同一套画法：同一个地面椭圆、panel-2 底 + line-2 描边、只用主题色（ok / brand / warn），
 * 所以今日和逾期的空态看起来是一家的。以后换成正式插画时只换这一个文件。
 */
import { cn } from '@/lib/utils'

/** 没有逾期：一株冒出来的小苗 + 两颗星。 */
export function EncouragementArt({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 160 120" role="img" aria-label="没有逾期" className={cn('h-28 w-auto', className)}>
      <ellipse cx="80" cy="104" rx="46" ry="6" className="fill-line-2/60" />
      <path d="M52 94 h56 l-6 -22 h-44 z" className="fill-panel-2 stroke-line-2" strokeWidth="2" strokeLinejoin="round" />
      <path d="M80 72 V46" className="stroke-ok" strokeWidth="3" strokeLinecap="round" fill="none" />
      <path d="M80 56 C80 40 62 36 54 40 C54 54 66 62 80 56 Z" className="fill-ok/25 stroke-ok" strokeWidth="2.5" strokeLinejoin="round" />
      <path d="M80 46 C80 28 98 22 108 28 C108 44 94 52 80 46 Z" className="fill-ok/25 stroke-ok" strokeWidth="2.5" strokeLinejoin="round" />
      <path d="M126 30 l3 7 7 3 -7 3 -3 7 -3 -7 -7 -3 7 -3 z" className="fill-brand/40 stroke-brand" strokeWidth="1.5" strokeLinejoin="round" />
      <path d="M32 50 l2 5 5 2 -5 2 -2 5 -2 -5 -5 -2 5 -2 z" className="fill-warn/40 stroke-warn" strokeWidth="1.5" strokeLinejoin="round" />
    </svg>
  )
}

/** 今天还空着：一页空白的日程 + 后面升起来的日头 + 两颗星（和小苗那张同一套配色和笔触）。 */
export function EmptyDayArt({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 160 120" role="img" aria-label="今天还空着" className={cn('h-28 w-auto', className)}>
      <ellipse cx="80" cy="104" rx="46" ry="6" className="fill-line-2/60" />
      <path
        d="M46 50 h68 a5 5 0 0 1 5 5 v40 a5 5 0 0 1 -5 5 h-68 a5 5 0 0 1 -5 -5 v-40 a5 5 0 0 1 5 -5 z"
        className="fill-panel-2 stroke-line-2"
        strokeWidth="2"
        strokeLinejoin="round"
      />
      <path d="M54 66 h30 M54 78 h50 M54 90 h38" className="stroke-line-2" strokeWidth="2.5" strokeLinecap="round" fill="none" />
      <circle cx="112" cy="34" r="11" className="fill-ok/25 stroke-ok" strokeWidth="2.5" />
      <path d="M112 16 V10 M126 22 l4 -4 M98 22 l-4 -4" className="stroke-ok" strokeWidth="2.5" strokeLinecap="round" fill="none" />
      <path d="M138 76 l3 7 7 3 -7 3 -3 7 -3 -7 -7 -3 7 -3 z" className="fill-brand/40 stroke-brand" strokeWidth="1.5" strokeLinejoin="round" />
      <path d="M26 36 l2 5 5 2 -5 2 -2 5 -2 -5 -5 -2 5 -2 z" className="fill-warn/40 stroke-warn" strokeWidth="1.5" strokeLinejoin="round" />
    </svg>
  )
}
