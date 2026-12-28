/*
 * 平台判断（只用于展示快捷键的写法）。这是 Windows 为主的应用：不该在 Windows 上露出 Mac 的 ⌘。
 * 快捷键本身两种修饰键都认（QuickPanel 里 metaKey || ctrlKey）——这里只决定「写给人看的那个」。
 */
export function isMacPlatform(platform: string): boolean {
  return /mac|iphone|ipad|ipod/i.test(platform)
}

function platformString(): string {
  if (typeof navigator === 'undefined') return ''
  const nav = navigator as Navigator & { userAgentData?: { platform?: string } }
  return nav.userAgentData?.platform || nav.platform || nav.userAgent || ''
}

/** 「新建」快捷键的展示：Mac → '⌘K'，其余 → 'Ctrl K'。 */
export function newTaskShortcut(platform: string = platformString()): string {
  return isMacPlatform(platform) ? '⌘K' : 'Ctrl K'
}
