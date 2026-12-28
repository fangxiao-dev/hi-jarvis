import { describe, expect, it } from 'vitest'
import { isMacPlatform, newTaskShortcut } from './platform'

describe('快捷键展示按平台取其一', () => {
  it('Windows / Linux → Ctrl K，不出现 ⌘', () => {
    for (const p of ['Win32', 'Windows', 'Linux x86_64', 'Linux']) {
      expect(newTaskShortcut(p)).toBe('Ctrl K')
      expect(newTaskShortcut(p)).not.toContain('⌘')
    }
  })
  it('Mac / iPad → ⌘K，不出现 Ctrl', () => {
    for (const p of ['MacIntel', 'macOS', 'iPad', 'iPhone']) {
      expect(isMacPlatform(p)).toBe(true)
      expect(newTaskShortcut(p)).toBe('⌘K')
    }
  })
  it('拿不到平台信息 → 按非 Mac（Ctrl K）', () => {
    expect(newTaskShortcut('')).toBe('Ctrl K')
  })
})
