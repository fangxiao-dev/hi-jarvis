/*
 * 就地编辑的文字：任务标题（EditableTitle，下面那个薄壳）和全景里的主题名（PanoramaView）是**同一个组件 EditableText**——
 * 同一套交互（单击进编辑、长按留给拖动、↵ 保存 / Esc 放弃、点别处保存、空 = 放弃）、同一套防线（点空白处不被吸附聚焦）。
 * 区别只有三个参数：inline（任务标题有 **粗体** / `代码`；主题名是纯文字）、maxChars（主题名 ≤ 10 个字符，超出输不进去）、onSave（各自怎么写）。
 *
 * 任务标题：永远可编辑。单击即光标落入，点别处（blur）直接保存。
 * Enter = 保存并退出；Esc = 放弃本次修改。清空 / 没变 = 不写。写入走 commit()（乐观、可撤销）。
 * 标题是纯文本：contenteditable="plaintext-only"，粘贴自动降级，换行一律压成空格。
 *
 * 行内格式（lib/inlineMd）：**粗体** 和 `代码`。存的永远是敲进去的那串原文（Markdown 文件里就是这个），
 *   · 没在编辑时：渲染成 <strong> / <code>（用 createElement 构造，不用 innerHTML）；
 *   · 点进去：换成原文，光标落在点击的那个字对应的原文位置；失焦 / Enter：存原文、重新渲染。
 *   · Ctrl/Cmd+B：选中文字 → 前后包 **；再按取消；没选中 → 插入 **** 光标置中。
 * 不做实时所见即所得（那需要整套 DOM → Markdown 序列化）。
 * 输入法组字期间不响应 Enter / Esc / Ctrl+B（否则中文输入会提前提交）。
 */
import { useEffect, useLayoutEffect, useRef } from 'react'
import { commit } from '@/data/commit'
import { normalizeTitle, parseInline, renderedToRaw, renderInline, type DomDocLike } from '@/lib/inlineMd'
import { clampCp, cpLen, fitInsert } from '@/lib/nameLimit'
import { cn } from '@/lib/utils'
import { isRestoredClick } from './dnd/clickRestore'


/** el 里第 k 个字符所在的（文字节点，偏移）。 */
function pointAt(el: HTMLElement, k: number): [Node, number] {
  const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
  let rest = k
  for (let n = w.nextNode(); n; n = w.nextNode()) {
    const len = n.nodeValue?.length ?? 0
    if (rest <= len) return [n, rest]
    rest -= len
  }
  return [el, el.childNodes.length]
}
function select(el: HTMLElement, a: number, b: number) {
  const [an, ao] = pointAt(el, a)
  const [bn, bo] = pointAt(el, b)
  window.getSelection()?.setBaseAndExtent(an, ao, bn, bo)
}
/** 选区在 el 里的 [起点, 终点]（字符偏移）；选区不在 el 里 = null。 */
function selectionOffsets(el: HTMLElement): [number, number] | null {
  const sel = window.getSelection()
  if (!sel || !sel.rangeCount || !el.contains(sel.anchorNode) || !el.contains(sel.focusNode)) return null
  const at = (node: Node, off: number) => {
    const r = document.createRange()
    r.selectNodeContents(el)
    r.setEnd(node, off)
    return r.toString().length
  }
  const a = at(sel.anchorNode!, sel.anchorOffset)
  const b = at(sel.focusNode!, sel.focusOffset)
  return a <= b ? [a, b] : [b, a]
}
/** 用 insertText 替换 [a, b]（保留浏览器的撤销栈）；不行就直接改文字。 */
function replaceRange(el: HTMLElement, a: number, b: number, text: string) {
  select(el, a, b)
  if (!document.execCommand('insertText', false, text)) {
    const cur = el.textContent ?? ''
    el.textContent = cur.slice(0, a) + text + cur.slice(b)
  }
}

/** Ctrl/Cmd+B：加粗 / 取消加粗。 */
function toggleBold(el: HTMLElement) {
  const off = selectionOffsets(el)
  if (!off) return
  const [s, e] = off
  const text = el.textContent ?? ''
  if (s === e) {
    replaceRange(el, s, e, '****')
    select(el, s + 2, s + 2)
  } else if (text.slice(s - 2, s) === '**' && text.slice(e, e + 2) === '**' && s >= 2) {
    replaceRange(el, s - 2, e + 2, text.slice(s, e))
    select(el, s - 2, e - 2)
  } else if (e - s >= 5 && text.slice(s, s + 2) === '**' && text.slice(e - 2, e) === '**') {
    replaceRange(el, s, e, text.slice(s + 2, e - 2))
    select(el, s, e - 4)
  } else {
    replaceRange(el, s, e, `**${text.slice(s, e)}**`)
    select(el, s + 2, e + 2)
  }
}

/** 屏幕坐标 → 它落在 el 渲染文字里的第几个字符（点进去时用来把光标放回同一处）。 */
function renderedOffsetAt(el: HTMLElement, x: number, y: number): number | null {
  const d = document as unknown as { caretRangeFromPoint?: (x: number, y: number) => Range | null; caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null }
  let node: Node | null = null
  let off = 0
  if (d.caretRangeFromPoint) {
    const r = d.caretRangeFromPoint(x, y)
    if (r) [node, off] = [r.startContainer, r.startOffset]
  } else if (d.caretPositionFromPoint) {
    const p = d.caretPositionFromPoint(x, y)
    if (p) [node, off] = [p.offsetNode, p.offset]
  }
  if (!node || !el.contains(node)) return null
  const r = document.createRange()
  r.selectNodeContents(el)
  r.setEnd(node, off)
  return r.toString().length
}

/** 最近一次指针按下的时刻（window 捕获阶段记，全页一个）。
 *  用途：标题的 onFocus 里分辨「是不是被鼠标点空白处时浏览器吸附过来的」——见 onFocus。 */
let lastPointerDownAt = -Infinity
if (typeof window !== 'undefined') window.addEventListener('pointerdown', () => (lastPointerDownAt = performance.now()), true)
const SNAP_WINDOW_MS = 100

export function EditableTitle({ id, title, className }: { id: string; title: string; className?: string }) {
  return <EditableText value={title} label="任务标题" className={className} onSave={(next) => void commit({ items: [{ id, patch: { title: next } }] })} />
}

export interface EditableTextProps {
  value: string
  /** 改完、和原来不一样、非空时调用（已压成单行、去首尾空白、不超 maxChars）。写入怎么走由调用方定。 */
  onSave: (next: string) => void
  label: string
  className?: string
  /** 默认 true：行内 **粗体** / `代码`（任务标题）。false = 纯文字（主题名），Ctrl+B 不起作用 */
  inline?: boolean
  /** 字符数上限（按码点）。超出的输入直接放不进去；粘贴只放进放得下的前一段 */
  maxChars?: number
  hint?: string
}

export function EditableText({ value: title, onSave, label, className, inline = true, maxChars, hint }: EditableTextProps) {
  const ref = useRef<HTMLSpanElement>(null)
  const onSaveRef = useRef(onSave)
  onSaveRef.current = onSave
  const composing = useRef(false)
  /** 已经切成原文、可以编辑了（focus 之后的下一拍才切——见 onFocus） */
  const editing = useRef(false)
  /** 按下那一刻点在渲染文字的第几个字符；focus 时用它把光标放进原文的同一处 */
  const pending = useRef<number | null>(null)
  /** 指针正按着（按下到抬起之间）。按下时 focus 已经来了，但卡片是长按拖动的：要等「抬起」才确认这是一次点击、才切成原文——
   *  否则长按标题（要拖它）会先闪一下原文，还没拖就进了编辑态。 */
  const pointerDown = useRef(false)
  const wantEdit = useRef(false)
  /** 正在响应「补发的点击」：这次聚焦是用户的真点击，别当成被浏览器吸附过来的 */
  const restored = useRef(false)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const latest = useRef(title)
  latest.current = title

  const show = (raw: string) => {
    if (inline) ref.current?.replaceChildren(...renderInline(document as unknown as DomDocLike<Node>, raw))
    else if (ref.current) ref.current.textContent = normalizeTitle(raw)
  }

  // 外部（SSE / 乐观回滚）改了标题：没在编辑时同步进 DOM；正在编辑时不抢光标
  useLayoutEffect(() => {
    if (document.activeElement !== ref.current) show(title)
  }, [title])
  useEffect(() => () => clearTimeout(timer.current), [])

  // 字数上限（只有传了 maxChars 才挂）：在 beforeinput 里就拦——超出的字根本进不了输入框，不是存进去再报错。
  //   · 打字 / 粘贴 / 输入法直接上屏：算出放得下的前一段，放不下的丢掉（一个都放不下就整个取消）
  //   · 输入法组字中（isComposing）不拦（拦了会把拼音打断）：组字结束（compositionend）、以及任何漏网的 input 之后兜底截到上限
  useEffect(() => {
    const el = ref.current
    if (!el || !maxChars) return
    let before = 0
    const clampNow = () => {
      const t = el.textContent ?? ''
      if (cpLen(t) <= maxChars || cpLen(t) <= before) return
      el.textContent = clampCp(t, maxChars)
      select(el, el.textContent.length, el.textContent.length)
    }
    const onBefore = (ev: InputEvent) => {
      if (!ev.isComposing) before = cpLen(el.textContent ?? '')
      if (ev.isComposing || /^(delete|history|format)/.test(ev.inputType) || /^insert(Paragraph|LineBreak)$/.test(ev.inputType)) return
      const ins = ev.data ?? ev.dataTransfer?.getData('text/plain') ?? ''
      if (!ins) return
      const cur = el.textContent ?? ''
      const [s, e] = selectionOffsets(el) ?? [cur.length, cur.length]
      const fit = fitInsert(cur, s, e, ins.replace(/\s+/g, ' '), maxChars)
      if (fit === ins) return
      ev.preventDefault()
      if (fit) replaceRange(el, s, e, fit)
    }
    const onInput = (ev: Event) => {
      if (!(ev as InputEvent).isComposing) clampNow()
    }
    const onCompStart = () => (before = cpLen(el.textContent ?? ''))
    el.addEventListener('compositionstart', onCompStart)
    el.addEventListener('beforeinput', onBefore)
    el.addEventListener('input', onInput)
    el.addEventListener('compositionend', clampNow)
    return () => {
      el.removeEventListener('compositionstart', onCompStart)
      el.removeEventListener('beforeinput', onBefore)
      el.removeEventListener('input', onInput)
      el.removeEventListener('compositionend', clampNow)
    }
  }, [maxChars])

  /** 切成原文、放光标。focus 之后下一拍（浏览器还要按点击位置放光标，见 onFocus），指针按住的话要等抬起。 */
  const startEdit = (at: number | null) => {
    const el = ref.current
    timer.current = setTimeout(() => {
      if (!el || document.activeElement !== el || editing.current) return
      const raw = normalizeTitle(latest.current)
      el.textContent = raw
      editing.current = true
      const k = at == null ? raw.length : inline ? renderedToRaw(parseInline(raw), at, raw.length) : Math.min(at, raw.length)
      select(el, k, k)
    }, 0)
  }

  const save = () => {
    wantEdit.current = false
    clearTimeout(timer.current)
    const el = ref.current
    if (!el) return
    if (!editing.current) {
      show(latest.current) // 还没来得及切成原文就失焦了：什么都不存，只确保是渲染态
      return
    }
    editing.current = false
    const next = normalizeTitle(el.textContent ?? '').replace(/\s+/g, ' ').trim()
    if (!next) {
      show(latest.current) // 标题必填：清空 = 放弃
      return
    }
    const fit = maxChars && next !== normalizeTitle(latest.current).replace(/\s+/g, ' ').trim() ? clampCp(next, maxChars) : next // 兜底：没改过的旧名字（可能已超长）原样不动，改过的一律不超上限
    show(fit)
    if (fit !== normalizeTitle(latest.current).replace(/\s+/g, ' ').trim()) onSaveRef.current(fit)
  }

  return (
    <span
      ref={ref}
      role="textbox"
      aria-label={label}
      title={hint}
      contentEditable="plaintext-only"
      suppressContentEditableWarning
      spellCheck={false}
      data-slot="editable-title"
      className={cn('inline-md cursor-text caret-brand outline-none select-text', className)}
      onPointerDown={(e) => {
        const el = ref.current
        pending.current = el && document.activeElement !== el ? renderedOffsetAt(el, e.clientX, e.clientY) : null
        pointerDown.current = true
        const up = () => {
          pointerDown.current = false
          window.removeEventListener('pointerup', up, true)
          window.removeEventListener('pointercancel', up, true)
          if (wantEdit.current) {
            wantEdit.current = false
            startEdit(pending.current)
            pending.current = null
          }
        }
        window.addEventListener('pointerup', up, true)
        window.addEventListener('pointercancel', up, true)
      }}
      onClick={() => {
        // 「按住不动再松手」：起拖时标题被 blur、dnd-kit 又吞了真正的 click——DndLayer 在原处补发了一个（dnd/clickRestore.ts）。
        // 这里把它当成一次普通点击：聚焦（pending 里还留着按下时点在第几个字符，光标放回原处）。真点击到这里时早就聚焦了，不会重复。
        const el = ref.current
        if (el && isRestoredClick() && document.activeElement !== el) {
          restored.current = true
          el.focus()
          restored.current = false
        }
      }}
      onFocus={(e) => {
        // 第二道防线（根因在 index.css 的 html user-select:none，见那里的注释）：焦点是在「别处按下指针」之后的 100ms 内来的、
        // 而指针不是按在这条标题上 = 浏览器把点击吸附到了最近的可选文字（点在卡片自己的内边距上时 html 的 none 管不到，因为标题自己是 select-text）。
        // 不进编辑态，直接放掉焦点；键盘 Tab 进来、点标题本身都不受影响。
        if (!restored.current && !pointerDown.current && performance.now() - lastPointerDownAt < SNAP_WINDOW_MS) {
          e.currentTarget.blur()
          return
        }
        if (pointerDown.current) {
          wantEdit.current = true // 等指针抬起（是点击）再切；长按会起拖动，拖动起手时会把它 blur 掉——那就不会进编辑
          return
        }
        const at = pending.current
        pending.current = null
        startEdit(at)
      }}
      onCompositionStart={() => (composing.current = true)}
      onCompositionEnd={() => (composing.current = false)}
      onKeyDown={(e) => {
        if (composing.current || e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return
        if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'b') {
          e.preventDefault()
          if (inline && editing.current && ref.current) toggleBold(ref.current)
        } else if (e.key === 'Enter') {
          e.preventDefault()
          e.currentTarget.blur()
        } else if (e.key === 'Escape') {
          e.preventDefault()
          if (ref.current && editing.current) ref.current.textContent = normalizeTitle(latest.current)
          e.currentTarget.blur()
        }
      }}
      onBlur={save}
    />
  )
}
