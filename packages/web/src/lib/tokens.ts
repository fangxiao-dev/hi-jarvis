/* 运行时读 design token（CSS 变量 → JS）。色值的唯一来源仍是 styles/tokens.css。 */
const cssVar = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim()

/** 6 个主题色位的当前色值，给「新建/改色」的取色板用。 */
export const readThreadSlots = (): string[] => [1, 2, 3, 4, 5, 6].map((i) => cssVar(`--color-thread-${i}`))

export type Density = 'compact' | 'default' | 'comfortable'
const KEY = 'itinerary.density'
export function applyDensity(d: Density) {
  document.documentElement.dataset.density = d
  localStorage.setItem(KEY, d)
}
export function initDensity() {
  const d = (localStorage.getItem(KEY) as Density | null) ?? 'default'
  document.documentElement.dataset.density = d
}
export const currentDensity = (): Density => (document.documentElement.dataset.density as Density) ?? 'default'
