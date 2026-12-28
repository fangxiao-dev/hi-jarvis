/*
 * 全景里主题区的头：长按它 = 整个主题区拖走，放到另一个主题区的前 / 后 = 换主题的先后次序（写主题自己的 rank，
 * 和工作台抓分组头换序是同一套：domain/threadOrder.ts 的 planThreadMove，DndLayer 的同一个 onDragEnd 分支）。不动任何任务。
 *
 * 起手判定走和卡片 / 分组头同一个 mayStartDrag：头里的名字是就地编辑的（EditableText）——单击 = 改名，长按（150ms）= 起拖，
 * 和卡片标题同一个手感。只挂鼠标 / 触屏监听，不挂键盘。
 * 不给把手：未分类（不是主题实体，没有 rank 可写）、被隐藏的主题（全景里它们永远排在后面，换序在这里看不出效果）——这两种调用方画普通的头。
 */
import { useDraggable } from '@dnd-kit/core'
import type { ReactNode } from 'react'
import type { ItemData } from './context'
import type { ZoneSpec } from '@/domain/dnd'
import type { Thread } from '@/domain/types'
import { cn } from '@/lib/utils'

export function DraggableThreadHead({ thread, zone, className, children }: { thread: Thread; zone: ZoneSpec; className?: string; children: ReactNode }) {
  const data: ItemData = { type: 'item', taskId: '', zone, threadHead: { id: thread.id, label: thread.title } }
  const { setNodeRef, listeners, isDragging } = useDraggable({ id: `thread-head:${thread.id}`, data })
  const { onKeyDown: _keyboard, ...pointer } = listeners ?? {}
  void _keyboard
  return (
    <header ref={setNodeRef} data-thread-head={thread.id} data-dragging={isDragging ? '' : undefined} className={cn('cursor-grab', className)} {...pointer}>
      {children}
    </header>
  )
}
