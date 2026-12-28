/* 全景改名和卡片标题是同一个就地编辑组件（EditableText）：交互共用，只有 inline / maxChars / onSave 三个参数不同。 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8')
const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')

describe('EditableText 共用', () => {
  const src = strip(read('./EditableTitle.tsx'))
  const pano = strip(read('../views/PanoramaView.tsx'))
  it('EditableTitle（任务）只是 EditableText 的薄壳：写入仍是 commit({ items: [{ id, patch: { title } }] })，标签仍是「任务标题」', () => {
    expect(src).toContain('export function EditableTitle(')
    expect(src).toMatch(/<EditableText value=\{title\} label="任务标题"/)
    expect(src).toContain('void commit({ items: [{ id, patch: { title: next } }] })')
  })
  it('全景的主题名用同一个组件：纯文字（inline={false}）、上限 THREAD_NAME_MAX、写入走 renameThread', () => {
    expect(pano).toMatch(/<EditableText[\s\S]*?inline=\{false\}[\s\S]*?maxChars=\{THREAD_NAME_MAX\}[\s\S]*?renameThread\(zone\.thread!\.id, next\)/)
    expect(pano).not.toContain('contentEditable') // 没有另写一套编辑交互
  })
  it('上限在 beforeinput 里拦（输不进去），不是存了再报错；用 fitInsert（码点）；输入法组字不拦、结束后兜底截断', () => {
    expect(src).toContain("el.addEventListener('beforeinput', onBefore)")
    expect(src).toContain('fitInsert(cur, s, e,')
    expect(src).toContain('ev.preventDefault()')
    expect(src).toContain('if (ev.isComposing')
    expect(src).toContain("el.addEventListener('compositionend', clampNow)")
    expect(src).not.toMatch(/maxChars[^\n]*\.length/) // 不用 .length 数字符
  })
  it('空名字回退原值（和任务标题同一条：清空 = 放弃）；Esc 放弃；Enter 保存；Ctrl+B 只在 inline 时生效', () => {
    expect(src).toContain('if (!next) {')
    expect(src).toContain('show(latest.current) // 标题必填：清空 = 放弃')
    expect(src).toContain("e.key === 'Enter'")
    expect(src).toContain("e.key === 'Escape'")
    expect(src).toContain('if (inline && editing.current && ref.current) toggleBold(ref.current)')
  })
  it('点空白处不吸附聚焦的三层防线仍在同一份代码里（blankClick.test.ts 钉的那些）', () => {
    expect(src).toContain('select-text')
    expect(src).toMatch(/!pointerDown\.current && performance\.now\(\) - lastPointerDownAt < SNAP_WINDOW_MS/)
  })
  it('全景里改名写入走现有 commit（主题 update），不开新端点：actions.renameThread 只调 commit', () => {
    const a = strip(read('../data/actions.ts'))
    expect(a).toMatch(/export function renameThread\(id: string, raw: string\)[\s\S]*?commit\(\{ items: plan\.items, label: plan\.label, compact: true \}\)/)
    expect(a).not.toMatch(/fetch\(|adapter\./)
  })
})
