/*
 * 「按住不动再松手」= 点击（第二十一轮）。行为在浏览器里用真实指针验过（按下到抬起 30/80/120/200ms × 五类目标）；
 * 这里钉住改回去就会再坏的：判据（容差圈）、补发 click、DndLayer 的接线（早退在所有落点逻辑和 toast 之前）、EditableText 响应补发的点击。
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { CLICK_RESTORE_DELAY_MS, isClickLike, LOST_DRAG_GRACE_MS, restoreClick } from './clickRestore'
import { MOUSE_DISTANCE, TOUCH_HOLD_MS, TOUCH_TOLERANCE } from './sensors'

const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8')
const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')

class FakeMouse {}
class FakeTouch {}
class FakeKey {}
const g = globalThis as Record<string, unknown>
const saved: Record<string, unknown> = {}
beforeAll(() => {
  for (const k of ['MouseEvent', 'TouchEvent', 'Element', 'window']) saved[k] = g[k]
  g.MouseEvent = FakeMouse
  g.TouchEvent = FakeTouch
})
afterEach(() => vi.restoreAllMocks())

describe('isClickLike：整次拖动都没出过容差圈', () => {
  it('触屏 150ms / 8px；鼠标没有时间门槛，只有 6px 位移阈值', async () => {
    expect(TOUCH_HOLD_MS).toBe(150)
    expect(TOUCH_TOLERANCE).toBe(8)
    expect(MOUSE_DISTANCE).toBe(6)
  })
  it('鼠标：能起拖就是位移已经 ≥ 6px，所以从来不是点击（5.99 以内是理论值，边界 6 也算拖动）', () => {
    const m = new FakeMouse() as unknown as Event
    expect(isClickLike(0, m)).toBe(true)
    expect(isClickLike(3, m)).toBe(true)
    expect(isClickLike(5.99, m)).toBe(true)
    expect(isClickLike(6, m)).toBe(false)
    expect(isClickLike(120, m)).toBe(false)
  })
  it('触屏容差是 8：7 / 8px 是点击（慢点击起了拖没动）、9px 是拖动', () => {
    const t = new FakeTouch() as unknown as Event
    expect(isClickLike(0, t)).toBe(true)
    expect(isClickLike(7, t)).toBe(true)
    expect(isClickLike(8, t)).toBe(true)
    expect(isClickLike(9, t)).toBe(false)
  })
  it('键盘拖动（空格拿起、空格放下，位移为 0 很正常）不是点击', () => {
    expect(isClickLike(0, new FakeKey() as unknown as Event)).toBe(false)
    expect(isClickLike(0, null)).toBe(false)
  })
  it('起手参数和这里的判据是同一组常量：DndLayer 引用的就是 sensors.ts 的 TOUCH_TOLERANCE / MOUSE_DISTANCE', () => {
    const layer = strip(read('./DndLayer.tsx'))
    expect(layer).toContain('tolerance: TOUCH_TOLERANCE')
    expect(layer).toContain('distance: MOUSE_DISTANCE')
  })
})

describe('restoreClick：在原来按下的元素上补发 click', () => {
  it('等 dnd-kit 撤掉它的 click 拦截之后再发（它在 detach 后 50ms 才撤）：延迟 > 50ms', () => {
    expect(CLICK_RESTORE_DELAY_MS).toBeGreaterThan(50)
  })
  it('延迟到点才发；元素还在页面上 → dispatch 一个冒泡的 click', () => {
    class FakeEl {
      isConnected = true
      sent: unknown[] = []
      dispatchEvent(e: unknown) {
        this.sent.push(e)
        return true
      }
    }
    g.Element = FakeEl
    class Ev {
      constructor(public type: string, public init: Record<string, unknown>) {}
    }
    g.MouseEvent = Ev
    g.window = {}
    const el = new FakeEl()
    const queue: [() => void, number][] = []
    restoreClick(el as unknown as EventTarget, (fn, ms) => queue.push([fn, ms]))
    expect(el.sent).toHaveLength(0) // 还没到点
    expect(queue[0][1]).toBe(CLICK_RESTORE_DELAY_MS)
    queue[0][0]()
    expect(el.sent).toHaveLength(1)
    expect((el.sent[0] as Ev).type).toBe('click')
    expect((el.sent[0] as Ev).init).toMatchObject({ bubbles: true, cancelable: true })
    // 元素已经被拿走：不发
    el.isConnected = false
    restoreClick(el as unknown as EventTarget, (fn) => fn())
    expect(el.sent).toHaveLength(1)
    // 不是元素（null / window）：什么都不排
    const q2: unknown[] = []
    restoreClick(null, (fn) => q2.push(fn))
    expect(q2).toHaveLength(0)
    g.MouseEvent = FakeMouse
  })
})

describe('接线', () => {
  const layer = strip(read('./DndLayer.tsx'))
  const title = strip(read('../EditableTitle.tsx'))
  it('DndLayer.onDragEnd：点击判定是函数里的第一件事——在 resolve / 任何 toast / commit 之前', () => {
    const end = layer.slice(layer.indexOf('const onDragEnd'))
    const click = end.indexOf('isClickLike(')
    expect(click).toBeGreaterThan(-1)
    for (const later of ['resolve(', 'toast', 'commit(', 'planDrop(', 'planGroupDrop(', 'planThreadMove(']) expect(click, later).toBeLessThan(end.indexOf(later))
    expect(end.slice(click, end.indexOf('const a = itemOf'))).toMatch(/reset\(\)[\s\S]*restoreClick\(e\.activatorEvent\.target\)[\s\S]*return/)
  })
  it('位移用 onDragMove 里累计的最大值 + 结束时的 delta 一起判（拖出去又拖回原点的真拖动不算点击）', () => {
    expect(layer).toContain('maxMove.current = Math.max(maxMove.current, Math.hypot(e.delta.x, e.delta.y))')
    expect(layer).toContain('maxMove.current = 0')
    expect(layer).toContain('isClickLike(Math.max(maxMove.current, Math.hypot(e.delta.x, e.delta.y)), e.activatorEvent)')
  })
  it('EditableText 响应补发的点击：没聚焦就聚焦（不是单给标题或主题名写的两套，是组件里的一处）；聚焦时绕过「吸附」防线', () => {
    expect(title).toContain('isRestoredClick() && document.activeElement !== el')
    expect(title).toContain('restored.current = true')
    expect(title).toContain('!restored.current && !pointerDown.current && performance.now() - lastPointerDownAt < SNAP_WINDOW_MS')
    expect(title.match(/isRestoredClick\(/g)).toHaveLength(1)
  })
  it('没有为标题 / 主题名各写一份：全景和卡片都不引用 clickRestore', () => {
    for (const f of ['../../views/PanoramaView.tsx', '../TaskCard.tsx', './DraggableThreadHead.tsx', './DraggableGroupHead.tsx']) expect(strip(read(f)), f).not.toMatch(/clickRestore|restoreClick/)
  })
})

describe('丢了 onDragEnd 的拖动（起拖和松手几乎同时）', () => {
  const layer = strip(read('./DndLayer.tsx'))
  it('宽限期比一帧长、比用户能察觉的短：30–100ms', () => {
    expect(LOST_DRAG_GRACE_MS).toBeGreaterThanOrEqual(30)
    expect(LOST_DRAG_GRACE_MS).toBeLessThanOrEqual(100)
  })
  it('onDragStart 记下起手的目标和是不是指针起的；reset 清掉它（onDragEnd / onDragCancel 都走 reset）', () => {
    expect(layer).toContain('live.current = { target: e.activatorEvent.target, pointer: !(e.activatorEvent instanceof KeyboardEvent), activator: e.activatorEvent }')
    expect(layer).toMatch(/dragItem = null\s*live\.current = null/)
  })
  it('松手（pointerup / pointercancel，捕获阶段）后宽限期一过 live 还在 = 丢了：当场 reset + clearRuns，位移没出圈就补点击；键盘拖动不碰', () => {
    expect(layer).toMatch(/window\.addEventListener\('pointerup', onUp, true\)/)
    expect(layer).toMatch(/window\.addEventListener\('pointercancel', onUp, true\)/)
    expect(layer).toContain('if (!l?.pointer) return')
    expect(layer).toContain('if (live.current === l) finishLostRef.current()')
    expect(layer).toMatch(/const click = isClickLike\(maxMove\.current, l\.activator\)\s*reset\(\)\s*useUi\.getState\(\)\.clearRuns\(\)\s*if \(click\) restoreClick\(l\.target\)/)
    expect(layer).toContain('}, LOST_DRAG_GRACE_MS)')
  })
})
