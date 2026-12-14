/*
 * 翻周按钮的「落点」外衣：拖着任务悬停在它上面，DndLayer 会在 NAV_FIRST_MS 后自动翻周（跨周拖）。
 * 按钮本身照样能点（keyboard / 鼠标 / 触屏的普通翻周不依赖拖拽）。
 * 拖动期间：按钮周围出一圈虚线提示「这里可以翻周」，悬停时变实 + 底色加深。命中区比按钮大一圈（手指 / 鼠标好瞄准）。
 */
import { useDroppable } from '@dnd-kit/core'
import type { ReactNode } from 'react'
import { useDndUi, type NavData } from './context'
import { cn } from '@/lib/utils'

export function NavDrop({ dir, children }: { dir: -1 | 1; children: ReactNode }) {
  const data: NavData = { type: 'nav', dir }
  const { setNodeRef } = useDroppable({ id: `nav|${dir}`, data })
  const ui = useDndUi()
  const dragging = ui.activeTaskId !== null
  const hot = ui.target?.navDir === dir
  return (
    <span className="relative inline-flex" data-nav-drop={dir} data-hot={hot ? '' : undefined}>
      <span
        ref={setNodeRef}
        aria-hidden
        className={cn(
          'pointer-events-none absolute -inset-1.5 rounded-md outline-1 outline-transparent transition-[background-color,outline-color]',
          dragging && 'outline-dashed outline-brand/50',
          hot && 'bg-brand/25 outline-solid outline-brand',
        )}
      />
      {children}
    </span>
  )
}
