/*
 * 拖动卡片（widget）调整位置：长按标题 → 拖到别的位置 → 放手。只在宽屏三栏、非专注态生效。
 *
 * 为什么不用 dnd-kit：工作台已经有一个 DndContext（DndLayer）包着所有卡片做「任务」拖拽，
 * 卡片里的 useDraggable 都解析到它；再嵌一个 widget 级的 context，要么抢走任务卡的拖拽，要么拿不到标题上的抓手。
 * 这里只有「按住 → 跟随指针 → 插入线 → 放手」四步，和同一文件里调栏宽的分隔条（ColumnResizer）一样直接接指针事件，
 * 落点的计算是纯函数（layout.ts 的 dropSlot / moveWidget，有单测）。
 *
 * 手势：标题（[data-widget-head]）上按住 HOLD_MS 不动 = 起手；按住期间指针走出 TOLERANCE = 放弃（那是在选字 / 点击）。
 * 视觉：原卡变淡留在原地（不让位——和任务拖拽一致，落点只用一条插入线表达），一份副本跟着指针；Esc 取消。
 * 键盘：标题可聚焦，Shift+Alt+方向键移动（上下 = 列内换位，左右 = 换列；在最左 / 最右再往外按 = 新开一栏）。
 * 拖到网格最左 / 最右 56px 的虚线竖条 = 在那一侧新开一栏（栏数 < 3，或被拖的是它那栏唯一的一张）。搬空的栏自动消失（ADR-0014）。
 * 写入走 updateWorkspace → commit()：乐观、失败回滚；静默（不弹 toast、不进撤销栈，想还原就再拖回去）。
 */
import { useEffect, useRef, type KeyboardEvent, type PointerEvent } from 'react'
import { getDisplayedWorkspace } from '@/data/syncStore'
import { updateWorkspace } from '@/data/workspace'
import { canAddColumn, dropSlot, edgeSlot, EDGE_PX, locateWidget, moveWidget, type SlotCol } from './layout'

export const HOLD_MS = 280
const TOLERANCE = 6
const EDGE = 72
const INTERACTIVE = 'button,a,input,textarea,select,summary,label,[role=checkbox],[role=menuitem],[role=switch],[role=combobox],[data-no-drag]'

interface Gesture {
  key: string
  section: HTMLElement
  x0: number
  y0: number
  x: number
  y: number
  active: boolean
  ghost?: HTMLElement
  bar?: HTMLElement
  dx: number
  dy: number
  timer?: ReturnType<typeof setTimeout>
  raf?: number
  slot?: { col: number; index: number }
  pointerId: number
  /** 这张卡拖动时能不能「新开一栏」（栏数没到上限，或它是自己那栏唯一的一张） */
  canAdd: boolean
  edges?: { start: HTMLElement; end: HTMLElement }
}

const titleOf = (key: string) => key.split('|')[1] ?? key

export function useWidgetDrag(enabled: boolean, gridRef: { current: HTMLElement | null }) {
  const g = useRef<Gesture | null>(null)
  const teardown = useRef<() => void>(() => {})

  const columns = () => [...(gridRef.current?.querySelectorAll<HTMLElement>('[data-col-i]') ?? [])]

  function measure(st: Gesture): { cols: SlotCol[]; colEls: HTMLElement[] } {
    const colEls = columns()
    const cols = colEls.map((el) => {
      const r = el.getBoundingClientRect()
      const items = [...el.querySelectorAll<HTMLElement>('[data-wkey]')].filter((s) => s !== st.section).map((s) => s.getBoundingClientRect())
      return { left: r.left, right: r.right, items: items.map((i) => ({ top: i.top, bottom: i.bottom })) }
    })
    return { cols, colEls }
  }

  function place(st: Gesture) {
    const grid = gridRef.current
    if (!grid) return
    const { cols, colEls } = measure(st)
    const g = grid.getBoundingClientRect()
    const edge = st.canAdd ? edgeSlot(st.x, g.left, g.right) : null
    if (st.edges) {
      const top = Math.max(g.top, 0)
      const height = Math.max(Math.min(g.bottom, window.innerHeight) - top, 0)
      st.edges.start.style.left = `${g.left}px`
      st.edges.end.style.left = `${g.right - EDGE_PX}px`
      for (const [side, el] of [['start', st.edges.start], ['end', st.edges.end]] as const) {
        el.style.top = `${top}px`
        el.style.height = `${height}px`
        el.style.background = `color-mix(in srgb, var(--color-brand) ${edge === side ? 22 : 6}%, transparent)`
      }
    }
    if (edge) {
      st.slot = { col: edge === 'start' ? -1 : cols.length, index: 0 } // -1 / 栏数 = 新开一栏（moveWidget 的约定）
      if (st.bar) st.bar.style.display = 'none'
      return
    }
    if (st.bar) st.bar.style.display = ''
    const slot = dropSlot(cols, st.x, st.y)
    st.slot = slot
    const c = cols[slot.col]
    const colRect = colEls[slot.col].getBoundingClientRect()
    const prev = c.items[slot.index - 1]
    const next = c.items[slot.index]
    const y = prev && next ? (prev.bottom + next.top) / 2 : prev ? prev.bottom + 6 : next ? next.top - 6 : colRect.top
    const bar = st.bar
    if (bar) {
      bar.style.left = `${c.left}px`
      bar.style.width = `${c.right - c.left}px`
      bar.style.top = `${y - 1.5}px`
    }
  }

  function frame(st: Gesture) {
    if (!st.active) return
    // 靠近视口上下沿自动滚动（中间那栏很长）；鼠标不动也要继续滚，所以走 rAF 而不是 pointermove
    const h = window.innerHeight
    const v = st.y < EDGE ? -(EDGE - st.y) / 5 : st.y > h - EDGE ? (st.y - (h - EDGE)) / 5 : 0
    if (v) {
      window.scrollBy(0, v)
      place(st)
    }
    st.raf = requestAnimationFrame(() => frame(st))
  }

  function activate(st: Gesture) {
    st.active = true
    const r = st.section.getBoundingClientRect()
    st.dx = st.x - r.left
    st.dy = st.y - r.top
    const ghost = st.section.cloneNode(true) as HTMLElement
    ghost.setAttribute('aria-hidden', 'true')
    ghost.removeAttribute('data-wkey')
    ghost.querySelectorAll('[data-widget-head]').forEach((n) => {
      n.removeAttribute('data-widget-head')
      n.removeAttribute('tabindex')
    })
    ghost.querySelectorAll('[id]').forEach((n) => n.removeAttribute('id'))
    Object.assign(ghost.style, {
      position: 'fixed',
      left: `${r.left}px`,
      top: `${r.top}px`,
      width: `${r.width}px`,
      margin: '0',
      zIndex: '60',
      pointerEvents: 'none',
      boxShadow: 'var(--shadow-lift)',
      transform: 'scale(1.015)',
      transformOrigin: `${st.dx}px ${st.dy}px`,
      opacity: '0.96',
      maxHeight: '60vh',
      overflow: 'hidden',
    })
    const bar = document.createElement('div')
    Object.assign(bar.style, { position: 'fixed', height: '3px', borderRadius: '9999px', background: 'var(--color-brand)', zIndex: '61', pointerEvents: 'none' })
    document.body.append(ghost, bar)
    if (st.canAdd) {
      const mk = (side: 'start' | 'end') => {
        const el = document.createElement('div')
        el.dataset.edgeStrip = side
        el.textContent = '+'
        Object.assign(el.style, {
          position: 'fixed',
          width: `${EDGE_PX}px`,
          zIndex: '59',
          pointerEvents: 'none',
          borderRadius: '12px',
          border: '2px dashed var(--color-brand)',
          color: 'var(--color-brand)',
          fontSize: '22px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          transition: 'background 120ms',
        })
        return el
      }
      st.edges = { start: mk('start'), end: mk('end') }
      document.body.append(st.edges.start, st.edges.end)
    }
    st.ghost = ghost
    st.bar = bar
    st.section.style.opacity = '0.35'
    document.body.style.cursor = 'grabbing'
    document.body.style.userSelect = 'none'
    document.body.dataset.dnd = ''
    ;(document.activeElement as HTMLElement | null)?.blur?.()
    window.getSelection()?.removeAllRanges()
    place(st)
    st.raf = requestAnimationFrame(() => frame(st))
  }

  function cleanup(st: Gesture) {
    clearTimeout(st.timer)
    if (st.raf) cancelAnimationFrame(st.raf)
    st.ghost?.remove()
    st.bar?.remove()
    st.edges?.start.remove()
    st.edges?.end.remove()
    st.section.style.opacity = ''
    document.body.style.cursor = ''
    document.body.style.userSelect = ''
    delete document.body.dataset.dnd
    teardown.current()
    g.current = null
  }

  function onPointerDown(e: PointerEvent<HTMLElement>) {
    if (!enabled || g.current || (e.pointerType === 'mouse' && e.button !== 0)) return
    const t = e.target as Element
    const head = t.closest<HTMLElement>('[data-widget-head]')
    const section = head?.closest<HTMLElement>('[data-wkey]')
    if (!head || !section || t.closest(INTERACTIVE) || !section.dataset.wkey) return
    const cur = getDisplayedWorkspace()
    const st: Gesture = { key: section.dataset.wkey, section, x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, active: false, dx: 0, dy: 0, pointerId: e.pointerId, canAdd: !!cur && canAddColumn(cur, section.dataset.wkey) }
    g.current = st
    st.timer = setTimeout(() => activate(st), HOLD_MS)

    const move = (ev: globalThis.PointerEvent) => {
      if (ev.pointerId !== st.pointerId) return // 第二根手指不算
      st.x = ev.clientX
      st.y = ev.clientY
      if (!st.active) {
        if (Math.hypot(st.x - st.x0, st.y - st.y0) > TOLERANCE) cleanup(st) // 没按够久就动了 = 不是长按
        return
      }
      ev.preventDefault()
      if (st.ghost) {
        st.ghost.style.left = `${st.x - st.dx}px`
        st.ghost.style.top = `${st.y - st.dy}px`
      }
      place(st)
    }
    const up = (ev: globalThis.PointerEvent) => {
      if (ev.pointerId !== st.pointerId) return
      const slot = st.active ? st.slot : undefined
      const key = st.key
      cleanup(st)
      if (slot) apply(key, slot.col, slot.index)
    }
    const cancel = (ev?: Event) => {
      if (ev && 'pointerId' in ev && (ev as globalThis.PointerEvent).pointerId !== st.pointerId) return
      cleanup(st)
    }
    const key = (ev: globalThis.KeyboardEvent) => ev.key === 'Escape' && cancel()
    window.addEventListener('pointermove', move, { passive: false })
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', cancel)
    window.addEventListener('keydown', key, true)
    window.addEventListener('blur', cancel)
    teardown.current = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', cancel)
      window.removeEventListener('keydown', key, true)
      window.removeEventListener('blur', cancel)
    }
  }

  function apply(key: string, col: number, index: number) {
    const cur = getDisplayedWorkspace()
    if (!cur || !moveWidget(cur, key, col, index)) return Promise.resolve(null) // 原地放下：不写（commit 对「没有改动」会弹 toast）
    // 静默：界面偏好，不弹 toast、不进撤销栈（想还原就再拖回去）。和调栏宽（setColumnWidths）同一规则
    return updateWorkspace((c) => moveWidget(c, key, col, index) ?? c, `移动「${titleOf(key)}」`, { silent: true })
  }

  function onKeyDown(e: KeyboardEvent<HTMLElement>) {
    if (!enabled || !e.altKey || !e.shiftKey || !e.target || !(e.target as Element).matches('[data-widget-head]')) return
    const delta = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] }[e.key]
    const key = (e.target as Element).closest<HTMLElement>('[data-wkey]')?.dataset.wkey
    const cur = getDisplayedWorkspace()
    const at = cur && key ? locateWidget(cur, key) : null
    if (!delta || !key || !cur || !at) return
    e.preventDefault()
    const [dc, dr] = delta
    const n = cur.columns.length
    const want = at.col + dc
    const out = dc !== 0 && (want < 0 || want >= n) // 已经在最边上还往外 = 新开一栏
    const col = out ? (want < 0 ? -1 : n) : Math.min(Math.max(want, 0), n - 1)
    const index = out ? 0 : dc ? Math.min(at.index, cur.columns[col].widgets.length) : at.index + dr
    void apply(key, col, index)
    // 跨列移动会让这张卡重挂（换了父节点），同列重排也可能让浏览器丢焦点：等它渲染完，把焦点还给它的标题。
    // 起手时标题还在（旧节点）所以不能「找到就停」：要等到找到的是新节点，或旧节点确实被丢了焦点；最多等 ~600ms
    const prev = e.target as HTMLElement
    const started = Date.now()
    const refocus = () => {
      const h = [...document.querySelectorAll<HTMLElement>('[data-wkey]')].find((s) => s.dataset.wkey === key)?.querySelector<HTMLElement>('[data-widget-head]')
      if (h && (h !== prev || document.activeElement !== h) && Date.now() - started > 40) {
        h.focus()
        if (document.activeElement === h) return
      }
      if (Date.now() - started < 600) setTimeout(refocus, 40)
    }
    setTimeout(refocus, 40)
  }

  // 组件卸载 / 退出宽屏（enabled 变 false）时收掉进行中的手势
  useEffect(() => () => {
    if (g.current) cleanup(g.current)
  }, [enabled]) // eslint-disable-line react-hooks/exhaustive-deps

  return { onPointerDown, onKeyDown }
}
