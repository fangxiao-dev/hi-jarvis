/*
 * 主题（ADR-0012）：只决定颜色。这里只做两件事——把选择写到 <html data-theme> 上、存进 localStorage。
 * 所有「长什么样」都由 styles/tokens.css 里的两套调色板承担；组件对主题无感知，不读这个值。
 * 偏好是浏览器本地的，不进 vault。首帧前的套用在 index.html 的内联脚本里（防闪烁），key 必须一致。
 */
export type Theme = 'light' | 'dark'
const KEY = 'itinerary.theme'

export function applyTheme(t: Theme) {
  document.documentElement.dataset.theme = t
  try {
    localStorage.setItem(KEY, t)
  } catch {
    /* 隐私模式写不了就算了：本次会话仍然生效 */
  }
}
export function initTheme() {
  let t: Theme = 'light'
  try {
    if (localStorage.getItem(KEY) === 'dark') t = 'dark'
  } catch {
    /* ignore */
  }
  document.documentElement.dataset.theme = t
}
/** 在两套之间翻转。读的是 DOM 上的当前值，所以调用方（按钮）不需要知道现在是哪套。 */
export function toggleTheme() {
  applyTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark')
}
