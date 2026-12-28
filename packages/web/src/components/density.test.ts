/*
 * 信息密度（第十二轮）的结构钉子。真正的像素是在浏览器里量的（见交付记录）；这里钉的是「改回去就会再坏」的那几条规则：
 *   · 密度 token 的取值（内边距 8px 12px、卡片间距 6px、标题 14px / 1.4、外层容器 16px、今日大标题 24px）
 *   · 单行卡的高度算术（落在 36–40px）
 *   · 元数据是「右侧固定列」：标题 min-w-0 + flex-1，标签列 flex-none + nowrap + 一个行盒高（锚在第一行）——不许退回「标题短飘右边 / 标题长掉下一行」
 *   · hover 操作栏仍在底部那一行（不搬回右上角），且和标题最后一行的间隙 ≥ 4px
 *   · 本周空池折叠、没有提示文案、仍然注册了落点
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8')
const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
const tokens = read('../styles/tokens.css')
/** 默认档（第一个 @theme 块）里某个 token 的值；密度档位（html[data-density]）在后面，不取 */
const tok = (name: string) => {
  const m = new RegExp(`${name.replace(/[-]/g, '\\-')}:\\s*([0-9.]+)rem`).exec(tokens)
  if (!m) throw new Error(`tokens.css 里没有 ${name}`)
  return parseFloat(m[1]) * 16
}
const card = strip(read('./TaskCard.tsx'))
const week = strip(read('../widgets/WeekList.tsx'))

describe('密度 token', () => {
  it('卡片内边距 8px 12px、卡片间距 6px', () => {
    expect(tok('--spacing-row-y')).toBe(8)
    expect(tok('--spacing-row-x')).toBe(12)
    expect(tok('--spacing-stack')).toBe(6)
  })
  it('任务标题 14px / 行高 1.4；今日大标题 24px、其它栏标题 17px；外层容器内边距 16px（今日也是）', () => {
    expect(tok('--text-row')).toBe(14)
    expect(/--text-row--line-height:\s*1\.4/.test(tokens)).toBe(true)
    expect(tok('--text-display')).toBe(24)
    expect(tok('--text-title')).toBe(17)
    expect(tok('--spacing-card')).toBe(16)
    expect(tok('--spacing-card-hero')).toBe(16)
  })
  it('单行卡高度 = 上下边框 2px + 内边距 16px + 一个行盒 19.6px = 37.6px，落在 36–40px', () => {
    const h = 2 + 2 * tok('--spacing-row-y') + tok('--text-row') * 1.4
    expect(h).toBeCloseTo(37.6, 5)
    expect(h).toBeGreaterThanOrEqual(36)
    expect(h).toBeLessThanOrEqual(40)
  })
  it('任务卡标题字号 token 不叫 text-task：那是任务卡底色 --color-task 的名字，会生成成颜色类、字号不生效', () => {
    expect(tokens).toMatch(/--color-task:/)
    expect(tokens).not.toMatch(/--text-task:/)
    expect(card).toContain("'text-row'")
  })
})

describe('元数据 = 右侧固定列（任务卡）', () => {
  it('主行是 flex；标题列 min-w-0（长标题在这里折行，不挤走标签）；宽栏下 basis 0 + 可伸展', () => {
    expect(card).toMatch(/data-slot="card-main" className=\{cn\('flex min-w-0 items-start/)
    expect(card).toMatch(/cn\('min-w-0', metaRight \? 'min-w-\[7em\] flex-\[1_1_0\]' : 'flex-1'\)/)
    expect(card).toMatch(/data-slot="card-title" className="min-w-0 flex-1 break-words"/)
  })
  it('标签列 flex-none + whitespace-nowrap（不收缩），至少 1 个行盒（min-h-[1lh]）居中 → 锚在标题第一行，靠右（ml-auto），和勾选圈同一条视觉线', () => {
    const m = /data-slot="card-tags" className="([^"]+)"/.exec(card)
    expect(m).not.toBeNull()
    const cls = m![1].split(/\s+/)
    for (const c of ['flex-none', 'whitespace-nowrap', 'min-h-[1lh]', 'items-center', 'ml-auto', 'max-w-full']) expect(cls, c).toContain(c)
  })
  it('窄栏降级（第十三轮）：主行 flex-wrap，标题 min-w-[7em] 分不到时标签列整体换到标题下面一行（而不是把标题挤成 28px 宽）', () => {
    expect(card).toContain("metaRight && 'flex-wrap gap-y-0.5'")
    expect(card).toContain('min-w-[7em]')
    // 勾选圈那一列也是 1lh 高、居中：两者用同一个行盒
    expect(card).toMatch(/flex h-\[1lh\] flex-none items-center gap-cluster/)
  })
  it('标签包装 span 为空时不占位（empty:hidden），否则多出一个 gap，可见标签就比别的卡靠左 6px', () => {
    expect(card.match(/className="empty:hidden"/g)?.length).toBe(2)
  })
  it('小号卡（挂历 / 全景）仍把元数据放在标题下面：card-meta 只在 !metaRight 时渲染', () => {
    expect(card).toMatch(/const metaRight = !compact/)
    expect(card).toMatch(/\{!metaRight && \(\s*<div data-slot="card-meta"/)
  })
})

describe('hover 操作栏仍在底部一行', () => {
  it('操作栏 absolute 贴底（bottom-…），不在右上角：没有 top- / right-top 的定位', () => {
    const m = /data-slot="card-actions"\s*className=\{cn\(([\s\S]*?)\n\s*\)\}\s*>/.exec(card)
    expect(m).not.toBeNull()
    expect(m![1]).toMatch(/pointer-fine:sm:bottom-\[calc\(\(var\(--card-reserve\)/)
    expect(m![1]).not.toMatch(/pointer-fine:sm:top-/)
  })
  it('展开行 21px（--card-reserve）、操作栏 20px 在「这一行 + 下内边距」里居中：和标题最后一行的间隙 ≥ 4px', () => {
    expect(card).toMatch(/\[--card-reserve:21px\]/)
    const reserve = 21
    const pad = tok('--spacing-row-y')
    const bar = 20
    const bottom = (reserve + pad - bar) / 2 // 和 TaskCard 里 bottom-[calc((reserve + py - 1.25rem)/2)] 同一个式子
    const gapToTitle = reserve + pad - (bottom + bar)
    expect(gapToTitle).toBeGreaterThanOrEqual(4)
    expect(bottom).toBeGreaterThanOrEqual(4)
  })
  it('这一行平时高度 0、hover 展开（0fr → 1fr），且对「有标签的卡」也存在（标签不再占那一行）', () => {
    expect(card).toMatch(/grid-rows-\[0fr\]/)
    expect(card).toMatch(/card-live:grid-rows-\[1fr\]/)
    // 只有小号卡（元数据行在标题下面）才会因为有元数据把它藏掉
    expect(card).toMatch(/!metaRight && 'group-has-\[\[data-slot=card-meta\]/)
  })
})

describe('本周空浮动池', () => {
  it('没有「拖到这里，放入本周」提示文案', () => {
    expect(read('../widgets/WeekList.tsx')).not.toContain('拖到这里，放入本周')
  })
  it('空池折叠成 0 高度（h-0），但仍然注册了 float 落点（ids 为空的 DropZone）——折叠不等于不是落点', () => {
    expect(week).toMatch(/dragging \? 'h-9 opacity-100' : 'h-0 opacity-0'/)
    expect(week).toMatch(/ids=\{\[\]\}\s+data-pool="empty"/)
    expect(week).toContain('放入本周')
  })
  it('拖动一开始（dragging，不是悬停）就撑开、放手后收起：高度走 transition，不靠 JS 手动量；不盖在「本周」标题上（没有 absolute）', () => {
    const m = /data-pool="empty"\s+className=\{cn\(\s*'([^']+)'/.exec(week)
    expect(m).not.toBeNull()
    const cls = m![1].split(/\s+/)
    expect(cls).not.toContain('absolute')
    expect(cls).toContain('overflow-hidden')
    expect(cls.some((c) => c.startsWith('transition-[height'))).toBe(true)
    expect(week).toMatch(/const dragging = useDndUi\(\)\.activeTaskId !== null/)
  })
})
