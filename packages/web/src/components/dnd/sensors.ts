/*
 * 拖动的起手方式（第二十二轮：**按输入设备分开配**，不再一刀切）：整张卡片就是抓手，没有专门的抓手图标。
 *
 *   鼠标（CardMouseSensor）：**没有时间门槛**——按下后指针一走出 MOUSE_DISTANCE 就起拖，零等待；按住不动、或只抖了几 px = 不是拖动，
 *     点击（单击标题进编辑、点勾选圈、点按钮）天然不会被吞。鼠标不需要「按住多久」，因为鼠标不会滚页面。
 *   触屏（CardTouchSensor）：**长按起手**（TOUCH_HOLD_MS）+ 位移容差（TOUCH_TOLERANCE）。触屏上手指按住再动可能是想滚页面，
 *     所以要靠「按住够久才算拖」把滚动让出来：延迟期间手指移出容差 = 放弃起手（那就是在滚页面，不该被抢走）。
 *     触屏的延迟只影响触屏，和鼠标无关。
 *   两个是两个独立的 sensor（dnd-kit 的 PointerSensor 不分设备，所以不用它）：鼠标 sensor 只听 onMouseDown，触屏 sensor 只听 onTouchStart；
 *   触屏点一下之后浏览器补发的那串模拟鼠标事件只有 mousedown / mouseup、没有移动，到不了 MOUSE_DISTANCE，抢不走。
 *
 * 分组头（[data-group-head]）、全景的主题区头（[data-thread-head]）同样、走同一套 mayStartDrag：抓它 = 整组拖走（见 dnd/DraggableGroupHead.tsx）。
 *
 * 起手前先过 mayStartDrag：这些地方按下**永远不起手**——按钮 / 链接 / 输入框 / 勾选圈（命中判定不能互相吃掉）、
 * 正在编辑的标题（里面按住拖是选文字）、以及根本不在卡片 / 分组头里的东西（菜单 / 弹窗是 portal 出去的，但 React 事件仍会冒泡回卡片——
 * 靠 DOM 上 closest('[data-card]') 把它们挡在外面）。
 */
import { KeyboardSensor, MouseSensor, TouchSensor } from '@dnd-kit/core'

/**
 * 鼠标起拖的位移阈值（px，欧氏距离）：6。
 * 判据：一次点击按下到抬起，手自然漂的是 1–3px；6 在它之上留了一倍的余量，所以点击（含「按住想一下再松手」）不会被当成拖动；
 * 又远小于一次有意的拖动（几十 px），所以拖起来只觉得「一动就起」。取 5–8 区间的中间偏下：5 对有手抖的人太紧，8 开始有「拖了一截才起」的迟钝感。
 */
export const MOUSE_DISTANCE = 6
/**
 * 触屏长按阈值：150ms。第二十轮砍到 75 是因为用户嫌慢，但他当时以为鼠标也受它影响；鼠标改成零延迟（只看位移）之后，
 * 这个值只影响触屏，而 75ms 比常见的长按拖拽阈值（250–500ms）短得多——在卡片上「停一下再滑」很容易拖起一张卡而不是滚页面，所以回到 150。
 * 触屏位移容差 8px：延迟期间手指移出这个圈 = 放弃起手（在滚页面）。DndLayer 的 activationConstraint 写的是同一个数，测试钉住。
 */
export const TOUCH_HOLD_MS = 150
export const TOUCH_TOLERANCE = 8

const INTERACTIVE = 'button,a,input,textarea,select,summary,label,[role=checkbox],[role=menuitem],[role=switch],[role=combobox],[data-no-drag]'

export function mayStartDrag(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false
  if (!target.closest('[data-card],[data-group-head],[data-thread-head]')) return false // 不在卡片 / 分组头 / 全景的主题区头里（portal 出去的菜单、弹窗等）
  if (target.closest(INTERACTIVE)) return false
  const title = target.closest<HTMLElement>('[data-slot="editable-title"]')
  if (title && title === document.activeElement) return false // 正在编辑：按住拖是选文字
  return true
}

export class CardMouseSensor extends MouseSensor {
  static override activators = [
    {
      eventName: 'onMouseDown' as const,
      handler: ({ nativeEvent: e }: { nativeEvent: MouseEvent }) => e.button === 0 && mayStartDrag(e.target),
    },
  ]
}

export class CardTouchSensor extends TouchSensor {
  static override activators = [
    {
      eventName: 'onTouchStart' as const,
      handler: ({ nativeEvent: e }: { nativeEvent: TouchEvent }) => e.touches.length === 1 && mayStartDrag(e.target),
    },
  ]
}

export { KeyboardSensor }
