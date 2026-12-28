/*
 * 第十三轮：「点页面空白处 → 某条标题被聚焦 → 按键打进标题 → 失焦自动保存写进 vault」。
 *
 * 根因（浏览器里实测，不是推测）：标题是 contenteditable。鼠标按在页面任何空白处（页边距、栏缝、卡片之间、widget 内边距）时，
 * Chrome 的默认动作是把光标放到离点击位置最近的「可选文字」上，最近的就是某条标题，于是它拿到焦点。没有任何 JS 调用 .focus()
 * （给 HTMLElement.prototype.focus 装探针：focusin 之前没有调用栈），事件序列是 pointerdown(MAIN) → mousedown(MAIN) → focusin(标题) → click(MAIN)。
 * 修法：html { user-select: none }（blank 点击不再产生选区，也就没有可吸附的文字）。body 上设无效、main 上设漏掉 main 以外的页边距（都实测过），必须是 html。
 *
 * 浏览器行为本身只能在浏览器里验（见交付记录：320 个空白点逐个真点，修前 43 次聚焦到标题，修后 0 次）。
 * 这里钉的是「谁把它改回去就会再坏」的结构：CSS 规则在、标题自己开回 select-text、需要复制文字的浮层开回 text、F 热键的防线。
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8')
const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '')
const css = strip(read('../index.css'))

/** 取 `selector { ... }` 的块体（只认第一层，index.css 里这些规则不嵌套） */
const block = (src: string, selector: string): string => {
  const i = src.search(new RegExp(`(^|\\n)\\s*${selector.replace(/[[\]'.*]/g, '\\$&')}\\s*[,{]`))
  if (i < 0) throw new Error(`index.css 里没有 ${selector}`)
  const open = src.indexOf('{', i)
  return src.slice(open + 1, src.indexOf('}', open))
}

describe('空白点击不许把焦点吸进标题', () => {
  it('html 上有 user-select: none（不是 body、不是 main：那两处实测挡不住）', () => {
    expect(block(css, 'html')).toMatch(/user-select:\s*none/)
    expect(block(css, 'body')).not.toMatch(/user-select/)
  })
  it('标题编辑器自己开回 select-text（否则标题里点不进光标、也选不了字）', () => {
    expect(read('./EditableTitle.tsx')).toMatch(/className=\{cn\('[^']*\bselect-text\b/)
    expect(read('./EditableTitle.tsx')).toMatch(/contentEditable="plaintext-only"/)
  })
  it('toast / 对话框 / 抽屉开回 user-select: text（错误信息要能复制）', () => {
    const b = block(css, "[data-sonner-toast]")
    expect(b).toMatch(/user-select:\s*text/)
    expect(css).toMatch(/\[role='dialog'\]/)
  })
  it('没有任何代码在点击空白处时调用标题的 .focus()（吸附是浏览器干的，不是 JS）：EditableTitle 里唯一的 focus 相关是 onFocus / blur', () => {
    const src = strip(read('./EditableTitle.tsx'))
    // 第二十一轮：唯一的 .focus() 是响应「补发的点击」（dnd/clickRestore.ts，用户在标题上按住不动再松手）——且只在 isRestoredClick() 为真时才调
    const calls = src.match(/\.focus\(/g) ?? []
    expect(calls).toHaveLength(1)
    expect(src).toMatch(/isRestoredClick\(\) && document\.activeElement !== el\) \{[^}]*el\.focus\(\)/)
  })
})

describe('第二道防线：标题在「别处按下指针后 100ms 内」拿到焦点 = 被吸附，立刻放掉', () => {
  const src = strip(read('./EditableTitle.tsx'))
  it('window 捕获阶段记录 pointerdown 时刻，onFocus 里：不是自己的按下 + 距上次按下 < 阈值 → blur() 并 return（不进编辑态）', () => {
    expect(src).toMatch(/window\.addEventListener\('pointerdown', \(\) => \(lastPointerDownAt = performance\.now\(\)\), true\)/)
    expect(src).toMatch(/!pointerDown\.current && performance\.now\(\) - lastPointerDownAt < SNAP_WINDOW_MS/)
    expect(src).toMatch(/e\.currentTarget\.blur\(\)\s*return/)
  })
  it('阈值在 50–200ms 之间：太短拦不住（焦点在 mousedown 后几 ms 内到），太长会误伤「点别处后立刻 Tab 进标题」', () => {
    const m = /SNAP_WINDOW_MS = (\d+)/.exec(src)
    expect(m).not.toBeNull()
    expect(+m![1]).toBeGreaterThanOrEqual(50)
    expect(+m![1]).toBeLessThanOrEqual(200)
  })
})

describe('F 热键在任何可编辑元素聚焦时都不触发（isTypingTarget）', () => {
  // vitest 跑在 node 里，没有 DOM：造一个最小的 HTMLElement 替身，只实现 isTypingTarget 用到的两样（isContentEditable / closest）
  const g = globalThis as unknown as { HTMLElement?: unknown }
  const had = 'HTMLElement' in g
  let isTypingTarget: (t: unknown) => boolean
  class FakeEl {
    constructor(
      public isContentEditable = false,
      private matches: string[] = [],
    ) {}
    closest(sel: string) {
      return this.matches.some((m) => sel.split(',').includes(m)) ? this : null
    }
  }
  beforeAll(async () => {
    g.HTMLElement = FakeEl
    // useUi 在 import 时会碰 store，只要 node 里能 import 就行
    isTypingTarget = (await import('../workspace/useFocusHotkey')).isTypingTarget as (t: unknown) => boolean
  })
  afterAll(() => {
    if (!had) delete g.HTMLElement
  })

  it('contenteditable（isContentEditable=true，tagName 是 span / div 都一样）→ 拦', () => {
    expect(isTypingTarget(new FakeEl(true))).toBe(true)
  })
  it('input / textarea / select / [contenteditable] / textbox / combobox / 菜单 / 对话框的后代 → 拦', () => {
    for (const sel of ['input', 'textarea', 'select', '[contenteditable]', '[role=textbox]', '[role=combobox]', '[role=menu]', '[role=dialog]']) {
      expect(isTypingTarget(new FakeEl(false, [sel])), sel).toBe(true)
    }
  })
  it('普通元素 / body / null / 非元素 → 不拦（F 要能用）', () => {
    expect(isTypingTarget(new FakeEl(false))).toBe(false)
    expect(isTypingTarget(null)).toBe(false)
    expect(isTypingTarget({})).toBe(false)
  })
  it('热键同时查 event.target 和 document.activeElement（焦点在标题里、事件却冒泡自别处也拦）', () => {
    const src = strip(read('../workspace/useFocusHotkey.ts'))
    expect(src).toMatch(/isTypingTarget\(e\.target\)\s*\|\|\s*isTypingTarget\(document\.activeElement\)/)
  })
})
