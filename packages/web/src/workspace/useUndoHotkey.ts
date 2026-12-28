/*
 * 全局 Ctrl/⌘+Z = 撤销上一次改动（见 data/undoLast.ts）。
 * 焦点在任何可编辑的地方（输入框 / 正在编辑的标题 / 菜单 / 对话框）时一律不接管——那里的 Ctrl+Z 是文本撤销，不能劫持。判据和专注 F 键共用 isTypingTarget。
 */
import { useEffect } from 'react'
import { isTypingTarget } from './useFocusHotkey'
import { undoLast } from '@/data/undoLast'

export function useUndoHotkey() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== 'z' || !(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || e.repeat || e.isComposing || e.defaultPrevented) return
      if (isTypingTarget(e.target) || isTypingTarget(document.activeElement)) return
      e.preventDefault()
      undoLast()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
}
