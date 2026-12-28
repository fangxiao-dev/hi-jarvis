import { useState, type KeyboardEvent } from 'react'
import { Input } from '@/components/ui/input'

/** 一行输入（新建任务）：回车创建并留在输入框里（拆解 / 排日程通常连着加好几条），Esc 关。全景和挂历共用。 */
export function AddRow({ label, hint, placeholder, onCreate, onClose }: { label: string; hint: string; /** 默认「<label>，回车创建 · Esc 取消」；窄的地方（挂历格子）传个短的 */ placeholder?: string; onCreate(title: string): void; onClose(): void }) {
  const [v, setV] = useState('')
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
      e.preventDefault()
      const t = v.trim()
      if (!t) return
      onCreate(t)
      setV('')
    } else if (e.key === 'Escape') {
      e.stopPropagation()
      onClose()
    }
  }
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 px-1.5 py-1">
      <Input autoFocus value={v} onChange={(e) => setV(e.target.value)} onKeyDown={onKey} maxLength={200} aria-label={label} placeholder={placeholder ?? `${label}，回车创建 · Esc 取消`} className="h-6 min-w-0 flex-[1_1_10em] px-2 text-sm" />
      <span className="min-w-0 text-2xs text-faint">{hint}</span>
    </div>
  )
}
