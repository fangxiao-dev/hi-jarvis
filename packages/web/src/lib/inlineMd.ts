/*
 * 任务标题的行内格式：纯文本 Markdown 存储 + 行内正则渲染。没有库，没有 innerHTML。
 *
 * 为什么是这个形态：标题存在 Markdown 文件里，Obsidian 要能直接读改，`**粗**` 和反引号本来就是合法 Markdown。
 * 所以存的永远是敲进去的那串字符；编辑时看原文，失焦 / 回车后渲染（EditableTitle）。这里没有任何所见即所得的序列化负担。
 *
 * 只认两种语法（单反引号、双星号），以及反斜杠转义：
 *   `代码`    → <code>。只认单反引号，不处理三反引号。内容为空 / 只有空白 → 整段退化成字面文字。代码里不解析任何标记，也没有转义。
 *   **粗体**  → <strong>。里面可以有代码。没闭合 / 内容只有空白 → 退化成字面文字。
 *   \* \` \\  → 字面字符，不触发格式。
 * 标记内侧的边缘空格挪到标记外面：`** x **` = 空格 + <strong>x</strong> + 空格。
 * 解析之前先去掉 U+200B，U+00A0 当普通空格（粘贴进来的脏字符不该让两条看起来一样的标题不一样）。
 */

export type Inline =
  | { t: 'text'; s: string; /** 每个字符在原文里的起点，末尾多一项 = 最后一个字符之后（光标映射用） */ map: number[] }
  | { t: 'code'; s: string; map: number[] }
  | { t: 'strong'; kids: Inline[] }

/** 去掉零宽空格，NBSP 当普通空格。比较 / 存储 / 解析之前都先过这一道。 */
export const normalizeTitle = (s: string): string => s.replace(/\u200b/g, '').replace(/\u00a0/g, ' ')

interface Seq {
  nodes: Inline[]
  end: number
  closed: boolean
}

function mergeText(nodes: Inline[]): Inline[] {
  const out: Inline[] = []
  for (const n of nodes) {
    const p = out[out.length - 1]
    if (n.t === 'text' && p && p.t === 'text') out[out.length - 1] = { t: 'text', s: p.s + n.s, map: p.map.slice(0, -1).concat(n.map) }
    else out.push(n)
  }
  return out
}

const plainOf = (nodes: Inline[]): string => nodes.map((n) => (n.t === 'strong' ? plainOf(n.kids) : n.s)).join('')

/** 把一串字符当字面文字（逐字符带映射）。 */
function literal(s: string, rawStart: number): Inline {
  const map: number[] = []
  for (let k = 0; k < s.length; k++) map.push(rawStart + k)
  map.push(rawStart + s.length)
  return { t: 'text', s, map }
}

function seq(s: string, start: number, inStrong: boolean): Seq {
  const nodes: Inline[] = []
  let buf = ''
  let map: number[] = []
  let endRaw = start
  const push = (ch: string, at: number, len: number) => {
    buf += ch
    map.push(at)
    endRaw = at + len
  }
  const flush = () => {
    if (buf) nodes.push({ t: 'text', s: buf, map: [...map, endRaw] })
    buf = ''
    map = []
  }
  let i = start
  while (i < s.length) {
    const c = s[i]
    if (c === '\\' && (s[i + 1] === '*' || s[i + 1] === '`' || s[i + 1] === '\\')) {
      push(s[i + 1], i, 2)
      i += 2
    } else if (c === '`' && s[i + 1] === '`') {
      // 连着两个以上的反引号（含三反引号围栏）：只认单反引号，整串当字面文字
      let k = i
      while (s[k] === '`') push('`', k++, 1)
      i = k
    } else if (c === '`') {
      const j = s.indexOf('`', i + 1)
      const body = j < 0 ? '' : s.slice(i + 1, j)
      if (j < 0) {
        push('`', i, 1)
        i++
      } else if (!body.trim()) {
        // 空 / 只有空白：整段（含两个反引号）退化成字面文字
        for (let k = i; k <= j; k++) push(s[k], k, 1)
        i = j + 1
      } else {
        flush()
        const lead = body.length - body.trimStart().length
        const trail = body.length - body.trimEnd().length
        if (lead) nodes.push(literal(body.slice(0, lead), i + 1))
        const text = body.trim()
        const m: number[] = []
        for (let k = 0; k <= text.length; k++) m.push(i + 1 + lead + k)
        nodes.push({ t: 'code', s: text, map: m })
        if (trail) nodes.push(literal(body.slice(body.length - trail), j - trail))
        i = j + 1
      }
    } else if (c === '*' && s[i + 1] === '*') {
      if (inStrong) {
        flush()
        return { nodes: mergeText(nodes), end: i + 2, closed: true }
      }
      const r = seq(s, i + 2, true)
      if (r.closed && plainOf(r.nodes).trim()) {
        flush()
        let kids = r.nodes
        const first = kids[0]
        if (first.t === 'text' && /^\s/.test(first.s)) {
          const n = first.s.length - first.s.trimStart().length
          nodes.push(literal(first.s.slice(0, n), first.map[0]))
          kids = [{ t: 'text', s: first.s.slice(n), map: first.map.slice(n) }, ...kids.slice(1)]
        }
        const last = kids[kids.length - 1]
        let tail: Inline | null = null
        if (last.t === 'text' && /\s$/.test(last.s)) {
          const n = last.s.length - last.s.trimEnd().length
          const cut = last.s.length - n
          tail = literal(last.s.slice(cut), last.map[cut])
          kids = [...kids.slice(0, -1), { t: 'text', s: last.s.slice(0, cut), map: last.map.slice(0, cut + 1) }]
        }
        kids = kids.filter((k) => k.t !== 'text' || k.s)
        nodes.push({ t: 'strong', kids })
        if (tail) nodes.push(tail)
        i = r.end
      } else {
        // 没闭合，或里面只有空白：开头的两颗星当字面文字，从它后面继续
        push('*', i, 1)
        push('*', i + 1, 1)
        i += 2
      }
    } else {
      push(c, i, 1)
      i++
    }
  }
  flush()
  return { nodes: mergeText(nodes), end: i, closed: false }
}

export function parseInline(raw: string): Inline[] {
  return seq(normalizeTitle(raw), 0, false).nodes
}

/** 渲染后的纯文字（没有任何标记）——给 aria-label / 菜单标题 / 提示这类不能放 DOM 的地方。 */
export const plainTitle = (raw: string): string => plainOf(parseInline(raw))

const escapeText = (s: string) => s.replace(/[\\*`]/g, '\\$&')

/** AST → Markdown。规范形式：边缘空格在标记外，字面的 \ * ` 一律转义。 */
export function toMarkdown(nodes: Inline[]): string {
  return nodes.map((n) => (n.t === 'text' ? escapeText(n.s) : n.t === 'code' ? '`' + n.s + '`' : '**' + toMarkdown(n.kids) + '**')).join('')
}

/** 原文 → 规范形式。parse → toMarkdown：幂等（canon(canon(x)) === canon(x)）。 */
export const canonicalize = (raw: string): string => toMarkdown(parseInline(raw))

// ───────── DOM（只用 createElement / createTextNode / appendChild——绝不碰 innerHTML）─────────

export interface DomNodeLike {
  nodeType: number
  textContent: string | null
  childNodes: ArrayLike<DomNodeLike>
  nodeName?: string
}
export interface DomDocLike<N> {
  createElement(tag: string): N & { appendChild(n: N): unknown }
  createTextNode(s: string): N
}

/** 原文 → 一串 DOM 节点（标题是用户输入：全部用 createElement / createTextNode 构造）。 */
export function renderInline<N>(doc: DomDocLike<N>, raw: string): N[] {
  const build = (nodes: Inline[]): N[] =>
    nodes.map((n) => {
      if (n.t === 'text') return doc.createTextNode(n.s)
      const el = doc.createElement(n.t === 'code' ? 'code' : 'strong')
      if (n.t === 'code') el.appendChild(doc.createTextNode(n.s))
      else for (const k of build(n.kids)) el.appendChild(k)
      return el
    })
  return build(parseInline(raw))
}

/** DOM → Markdown（渲染出来的 DOM 反过来读回去；测试用它证明 md → DOM → md 不丢东西）。 */
export function serializeDom(node: DomNodeLike): string {
  if (node.nodeType === 3) return escapeText(node.textContent ?? '')
  const kids = Array.from(node.childNodes).map(serializeDom).join('')
  const tag = (node.nodeName ?? '').toUpperCase()
  if (tag === 'CODE') return '`' + (node.textContent ?? '') + '`'
  if (tag === 'STRONG' || tag === 'B') return '**' + kids + '**'
  return kids
}

/** 渲染后的第 k 个字符对应原文的第几个字符（编辑时把光标放回同一处）。k 超出 = 原文末尾。 */
export function renderedToRaw(nodes: Inline[], k: number, rawLength: number): number {
  if (k >= plainOf(nodes).length) return rawLength // 点在整行末尾之后 = 原文末尾（包括收尾的标记之后）
  let cum = 0
  let last = rawLength
  const walk = (ns: Inline[]): number | null => {
    for (const n of ns) {
      if (n.t === 'strong') {
        const r = walk(n.kids)
        if (r != null) return r
      } else {
        if (k <= cum + n.s.length) return n.map[k - cum]
        cum += n.s.length
        last = n.map[n.map.length - 1]
      }
    }
    return null
  }
  return walk(nodes) ?? last
}
