/*
 * 单键 F 切换专注态（ADR-0011）。只在工作台挂着时生效。
 * 以下情况一律不触发——否则在输入框、EditableTitle（contentEditable）、新建任务对话框、菜单里打字母 f 会被吞掉：
 *   带修饰键（Ctrl/Meta/Alt/Shift）· 输入法组字中 · 按住不放的重复 · 焦点在 input / textarea / select / contenteditable / textbox / 菜单 / 对话框里 · 新建任务对话框开着。
 */
import { useEffect } from 'react'
import { useUi } from '@/data/uiStore'

const TYPING = 'input,textarea,select,[contenteditable],[role=textbox],[role=combobox],[role=listbox],[role=menu],[role=dialog],[role=alertdialog]'

export function isTypingTarget(t: EventTarget | null): boolean {
  if (!(t instanceof HTMLElement)) return false
  return t.isContentEditable || !!t.closest(TYPING)
}

export function useFocusHotkey() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== 'f' || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || e.repeat || e.isComposing || e.defaultPrevented) return
      if (isTypingTarget(e.target) || isTypingTarget(document.activeElement) || useUi.getState().newTaskOpen) return
      e.preventDefault()
      const { focus, setFocus } = useUi.getState()
      setFocus(!focus)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
}
