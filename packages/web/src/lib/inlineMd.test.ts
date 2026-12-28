/* 标题行内格式：解析规则、DOM 渲染（不碰 innerHTML）、md → DOM → md 的 round-trip，以及随机 fuzz。 */
import { describe, expect, it } from 'vitest'
import { canonicalize, normalizeTitle, parseInline, plainTitle, renderedToRaw, renderInline, serializeDom, toMarkdown, type DomNodeLike, type Inline } from './inlineMd'

// 一个最小的假 DOM：渲染函数只准用 createElement / createTextNode / appendChild，所以假的就够——
// 它同时证明渲染代码没有碰 innerHTML（这里根本没有这个属性）
class FNode implements DomNodeLike {
  childNodes: FNode[] = []
  constructor(
    public nodeType: number,
    public nodeName: string,
    private text = '',
  ) {}
  appendChild(n: FNode) {
    this.childNodes.push(n)
  }
  get textContent(): string {
    return this.nodeType === 3 ? this.text : this.childNodes.map((c) => c.textContent).join('')
  }
}
const doc = { createElement: (t: string) => new FNode(1, t.toUpperCase()), createTextNode: (s: string) => new FNode(3, '#text', s) }
const dom = (raw: string): FNode => {
  const root = new FNode(1, 'DIV')
  for (const n of renderInline(doc, raw)) root.appendChild(n)
  return root
}
/** 形状：<strong>…</strong> / <code>…</code> / 其余是文字 */
const shape = (raw: string): string => {
  const w = (n: FNode): string => (n.nodeType === 3 ? n.textContent : n.nodeName === 'DIV' ? n.childNodes.map(w).join('') : `<${n.nodeName.toLowerCase()}>${n.childNodes.map(w).join('')}</${n.nodeName.toLowerCase()}>`)
  return w(dom(raw))
}

describe('行内解析：规则', () => {
  it('粗体和代码', () => {
    expect(shape('修 `lint` 的 **根因**')).toBe('修 <code>lint</code> 的 <strong>根因</strong>')
    expect(shape('`qa:document` 这种命令怎么实现的')).toBe('<code>qa:document</code> 这种命令怎么实现的')
    expect(shape('pdf + kasse csv')).toBe('pdf + kasse csv')
  })
  it('粗体里可以有代码；代码里不解析任何标记', () => {
    expect(shape('**修 `lint`**')).toBe('<strong>修 <code>lint</code></strong>')
    expect(shape('`**not bold**`')).toBe('<code>**not bold**</code>')
    expect(shape('`a\\b`')).toBe('<code>a\\b</code>') // 代码里的反斜杠不是转义
  })
  it('只认单反引号：三反引号 / 双反引号不渲染成代码块', () => {
    expect(shape('```js\nx\n```')).toBe('```js\nx\n```')
    expect(shape('``')).toBe('``')
  })
  it('代码内容为空 / 只有空白 → 整段退化成纯文本', () => {
    expect(shape('a ` ` b')).toBe('a ` ` b')
    expect(shape('a `   ` b')).toBe('a `   ` b')
    expect(shape('**   **')).toBe('****'.slice(0, 2) + '   ' + '**')
  })
  it('没闭合的标记是字面文字', () => {
    expect(shape('`abc')).toBe('`abc')
    expect(shape('**abc')).toBe('**abc')
    expect(shape('abc**')).toBe('abc**')
    expect(shape('****')).toBe('****')
  })
  it('边缘空格挪到标记外面', () => {
    expect(shape('a ` x ` b')).toBe('a  <code>x</code>  b')
    expect(shape('a** x **b')).toBe('a <strong>x</strong> b')
  })
  it('反斜杠转义：\\* 和 \\` 是字面字符', () => {
    expect(shape('\\*\\*a\\*\\*')).toBe('**a**')
    expect(shape('\\`a\\`')).toBe('`a`')
    expect(shape('a \\\\ b')).toBe('a \\ b')
    expect(shape('C:\\path')).toBe('C:\\path') // 反斜杠后面不是特殊字符：原样
  })
  it('零宽空格去掉，NBSP 当普通空格', () => {
    expect(normalizeTitle('a\u200bb\u00a0c')).toBe('ab c')
    expect(plainTitle('a\u200b `x`\u00a0b')).toBe('a x b')
  })
  it('标题是用户输入：HTML 一律是文字节点，不会变成元素', () => {
    const d = dom('<img src=x onerror=alert(1)> **b**')
    expect(d.childNodes.filter((n) => n.nodeType === 1).map((n) => n.nodeName)).toEqual(['STRONG'])
    expect(d.childNodes[0].textContent).toBe('<img src=x onerror=alert(1)> ')
  })
})

describe('光标映射：渲染后的第 k 个字符 ↔ 原文位置', () => {
  const raw = '修 `lint` 的 **根因**'
  const ast = parseInline(raw)
  it('点在代码 / 粗体里面，编辑时光标落在原文里同一个字的位置', () => {
    // 渲染文字 = "修 lint 的 根因"：k=6 在 lint 之后，k=10 在「根」之后
    expect(raw.slice(0, renderedToRaw(ast, 6, raw.length))).toBe('修 `lint')
    expect(raw.slice(0, renderedToRaw(ast, 10, raw.length))).toBe('修 `lint` 的 **根')
    expect(renderedToRaw(ast, 0, raw.length)).toBe(0)
    expect(renderedToRaw(ast, 999, raw.length)).toBe(raw.length)
  })
})

// ───────── round-trip ─────────

const FIXTURES = [
  '修 `lint` 的 **根因**',
  '`qa:document` 这种命令怎么实现的',
  'pdf + kasse csv',
  '**a****b**',
  '\\*not bold\\*',
  '\\`not code\\`',
  'a ` ` b',
  '`',
  '``',
  '****',
  '** x **',
  '` x `',
  '**`x`**',
  '\\\\`x`',
  'C:\\path\\to',
  '```js\nx\n```',
  '***a***',
  '**a`b**c`',
  '中文 **加粗** 和 `代码` 混排',
  'a\u200bb\u00a0c `d\u200b`',
  '',
]

describe('round-trip：md → DOM → md', () => {
  const dom1 = (s: string) => serializeDom(dom(s))

  it('连做三次结果一致（规范形式是不动点），并且和 AST 序列化是同一个结果', () => {
    for (const s of FIXTURES) {
      const m1 = dom1(s)
      const m2 = dom1(m1)
      const m3 = dom1(m2)
      expect(m2, `「${JSON.stringify(s)}」第二次`).toBe(m1)
      expect(m3, `「${JSON.stringify(s)}」第三次`).toBe(m1)
      expect(m1).toBe(canonicalize(s))
      expect(plainTitle(m1)).toBe(plainTitle(s)) // 渲染出来的文字一个字都没变
    }
  })

  it('已经是规范形式的原文，三次之后一个字符都不差', () => {
    for (const s of ['修 `lint` 的 **根因**', '`qa:document` 这种命令怎么实现的', 'pdf + kasse csv', '\\*not bold\\*', '**a****b**', '**`x`**']) {
      expect(dom1(dom1(dom1(s)))).toBe(s)
    }
  })

  it('fuzz：2000 条随机字符串（反引号 / 星号 / 反斜杠 / CJK / 空白 / U+200B / U+00A0 / 换行），三次一致 + 文字不变', () => {
    let seed = 20261215
    const rnd = (n: number) => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
      return seed % n
    }
    const PIECES = ['`', '`', '*', '**', '**', '\\', '\\*', '\\`', ' ', ' ', 'a', 'b', 'lint', '中', '文字', '\u200b', '\u00a0', '\n', '\t', '<b>', '：', '_']
    // 迭代里**不调 expect**：每次 expect + 给每条断言现拼一个 JSON.stringify 的消息，占了这条用例 ~85% 的时间
    // （纯逻辑 2000 条只要 ~60ms，带 expect 要 ~430ms；机器忙 / 冷启动时被放大到 4–5s，撞上 vitest 5s 的默认超时）。
    // 迭代次数不是问题（线性：8000 条 ~290ms），正则也没有回溯（1 万字的重复标记 ≤ 35ms，线性）。
    // 所以覆盖面不砍：仍是 2000 条；违例攒起来，最后一次断言，失败时照样打出具体是哪条输入、哪条规则。
    const bad: string[] = []
    const check = (ok: boolean, rule: string, s: string) => {
      if (!ok) bad.push(`${rule}: ${JSON.stringify(s)}`)
    }
    let n = 0
    for (let c = 0; c < 2000; c++) {
      let s = ''
      for (let k = rnd(14); k >= 0; k--) s += PIECES[rnd(PIECES.length)]
      const c1 = canonicalize(s)
      const c2 = canonicalize(c1)
      const c3 = canonicalize(c2)
      check(c2 === c1, '规范形式不是不动点（第二次）', s)
      check(c3 === c1, '规范形式不是不动点（第三次）', s)
      const m1 = dom1(s)
      check(m1 === c1, 'DOM 路径和 AST 序列化不一致', s) // 真的走过 DOM 的那条路，和 AST 序列化结果相同
      check(dom1(m1) === m1, 'DOM 路径不是不动点', s)
      check(plainTitle(c1) === plainTitle(s), '文字变了', s)
      // 规范形式里不再有零宽 / NBSP
      check(!/[\u200b\u00a0]/.test(c1), '规范形式里还有零宽 / NBSP', s)
      n++
    }
    expect(bad.slice(0, 5)).toEqual([])
    expect(n).toBe(2000)
  })

  it('AST 是确定的：同一个输入两次解析结构相同；toMarkdown 不依赖 DOM', () => {
    const a: Inline[] = parseInline('a **b `c`** d')
    expect(toMarkdown(a)).toBe('a **b `c`** d')
    expect(parseInline('a **b `c`** d')).toEqual(a)
  })
})
