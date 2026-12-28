/*
 * 顶栏的密度：三个并排的小图标钮（紧凑 / 默认 / 宽松），当前档高亮（aria-pressed）。和主题切换同一量级，三档都够得到、不套菜单。
 * 只是入口——档位的具体数值在 styles/tokens.css 的 [data-density]，这里不碰。
 */
import { Rows2, Rows3, Rows4 } from 'lucide-react'
import { useState } from 'react'
import { applyDensity, currentDensity, type Density } from '@/lib/tokens'
import { cn } from '@/lib/utils'

const LEVELS: { id: Density; label: string; Icon: typeof Rows3 }[] = [
  { id: 'compact', label: '紧凑', Icon: Rows4 },
  { id: 'default', label: '默认', Icon: Rows3 },
  { id: 'comfortable', label: '宽松', Icon: Rows2 },
]

export function DensityToggle() {
  const [cur, setCur] = useState<Density>(currentDensity)
  return (
    <div role="group" aria-label="密度" className="flex items-center rounded-md border border-line p-px max-[900px]:order-11 max-[900px]:mt-1.5">
      {LEVELS.map(({ id, label, Icon }) => (
        <button
          key={id}
          type="button"
          aria-pressed={cur === id}
          aria-label={`密度：${label}`}
          title={`密度：${label}`}
          onClick={() => {
            applyDensity(id)
            setCur(id)
          }}
          className={cn('focus-ring flex size-5 items-center justify-center rounded-sm text-faint transition-colors hover:text-fg max-[900px]:size-8 [&_svg]:size-3.5', cur === id && 'bg-brand-soft text-brand')}
        >
          <Icon />
        </button>
      ))}
    </div>
  )
}
