/*
 * 新建面板的键盘语义（纯函数，测试钉住）。
 *   · 焦点一直在输入框；↑↓ 在下面的快捷操作里移动「选中项」（-1 = 没选，回车 = 新建）
 *   · 回车的优先级：选中了某个快捷操作 → 执行它；没选 → 新建（标题非空）；标题空且没选 → 什么都不做
 *   · 往输入框里打字会把选中项清掉（active 回到 -1）：打字就是要新建，不会因为之前按过 ↓ 而去执行某个操作
 */
export type EnterAction = { type: 'run'; index: number } | { type: 'create' } | { type: 'none' }

export function enterAction(active: number, count: number, title: string): EnterAction {
  if (active >= 0 && active < count) return { type: 'run', index: active }
  return title.trim() ? { type: 'create' } : { type: 'none' }
}

/** ↓ = +1，↑ = -1；两头循环；-1（没选）按 ↓ 到第一项、按 ↑ 到最后一项。count 为 0 时恒为 -1。 */
export function moveActive(active: number, dir: 1 | -1, count: number): number {
  if (count <= 0) return -1
  if (active < 0) return dir === 1 ? 0 : count - 1
  return (active + dir + count) % count
}
