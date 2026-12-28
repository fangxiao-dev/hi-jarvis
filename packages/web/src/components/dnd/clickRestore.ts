/*
 * 「按住不动再松手」= 一次点击（第二十一轮）。
 *
 * 长按阈值缩到 75ms 之后暴露了一个早就存在的毛病：点击按下到抬起超过阈值（人手常见 80–150ms），dnd-kit 就已经起拖了——
 * 起拖时我们会把正拿着焦点的标题 blur 掉（拖着一个正在编辑的标题不对），松手后 dnd-kit 又把紧跟着的 click 吞掉（它在 document 上
 * 捕获 click 并 stopPropagation，到 detach 之后 50ms 才撤）。结果：单击标题 / 全景主题名进不了编辑。
 *
 * 通用修法，不给任何一个目标特判：整次拖动指针**从没离开过容差圈**（和起手的 tolerance 同一个数：触屏 8px；鼠标现在零延迟，没有「起了拖却没动」这种事），
 * 就不是拖动——不走落点逻辑（不写文件、不弹「没有改动 · 顺序没变 / 已经在这里」），而是在原来按下的那个元素上**补发一个 click**。
 * 谁响应 click 谁自己决定（EditableText 的 onClick：进编辑）；没人响应（卡片空白、分组头文字）就什么都不发生，和以前短按一样。
 * 位移超过容差的拖动完全不受影响。
 */
import { MOUSE_DISTANCE, TOUCH_TOLERANCE } from './sensors'

/** 补发 click 要等 dnd-kit 撤掉它的 click 拦截（detach 之后 50ms），留 20ms 余量。 */
export const CLICK_RESTORE_DELAY_MS = 70

/**
 * 起拖和松手几乎同时（人手点击 75–100ms，正好压在阈值上）时 dnd-kit 有个竞态：它在松手前一刻刚起拖，onDragStart 已经调了，
 * 但内部的 active 要等下一次渲染才有，松手时 handler 里 active 还是空的——于是 onDragEnd **根本不会被调**，我们的拖动状态（body[data-dnd]、
 * 浮层、「被拿走」的样式）停在半空，点击也没被还原（第二十一轮在全景主题名上用 20 次 50–90ms 的按压实测到 3 次）。
 * 补救：松手（pointerup / pointercancel）后 LOST_DRAG_GRACE_MS 内 onDragEnd / onDragCancel 还没来清状态 = 丢了，当场收尾；位移没出过容差圈就同样补发点击。
 */
export const LOST_DRAG_GRACE_MS = 60

/** 这次拖动从头到尾都没离开过容差圈 = 点击。maxMove = 拖动期间指针离按下点的最远距离（px）。 */
export function isClickLike(maxMove: number, activator: Event | null): boolean {
  const touch = typeof TouchEvent !== 'undefined' && activator instanceof TouchEvent
  const mouse = typeof MouseEvent !== 'undefined' && activator instanceof MouseEvent
  if (!touch && !mouse) return false // 键盘拖动（空格拿起 / 放下）没有「点击」这回事
  // 触屏：按住够久才起拖，所以「起了拖但没动」是慢点击，要还原。
  // 鼠标（第二十二轮起没有时间门槛）：起拖本身就要求位移 ≥ MOUSE_DISTANCE，起了拖的就不是点击——这里恒为 false（严格小于，边界值也算拖动）；
  // 鼠标的点击根本不会进到 onDragEnd。保留这一支是因为 pen 之类设备走鼠标事件、以及以后阈值改动时语义仍然正确。
  return touch ? maxMove <= TOUCH_TOLERANCE : maxMove < MOUSE_DISTANCE
}

let restoredAt = -Infinity
/** 这个 click 是不是我们补发的（EditableText 要绕过「别处按下指针后 100ms 内的焦点 = 被吸附」那道防线）。 */
export const isRestoredClick = () => performance.now() - restoredAt < 5

/** 在原来按下的元素上补发一个 click（等 dnd-kit 放开 click 拦截之后）。元素已经不在页面上就算了。 */
export function restoreClick(target: EventTarget | null, schedule: (fn: () => void, ms: number) => unknown = setTimeout) {
  if (!(target instanceof Element)) return
  schedule(() => {
    if (!target.isConnected) return
    restoredAt = performance.now()
    target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1, view: window }))
  }, CLICK_RESTORE_DELAY_MS)
}
