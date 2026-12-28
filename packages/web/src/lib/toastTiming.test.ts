/* toast 时长：操作 toast 只有一套数（3 秒）；失败 / 冲突更久且不在这一套里；撤销能力不挂在 toast 上。 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { FAIL_TOAST_MS, TOAST_MS } from './toastTiming'

const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8')
const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')

describe('toast 停留时长', () => {
  it('操作 toast = 3000ms；失败提示比它久（不会被一起砍短）', () => {
    expect(TOAST_MS).toBe(3000)
    expect(FAIL_TOAST_MS).toBeGreaterThan(TOAST_MS)
  })
  it('commit.ts：带「撤销」的操作 toast 和「已撤销」都用 TOAST_MS，不再有 ×2 / 7000 这套', () => {
    const c = strip(read('../data/commit.ts'))
    expect(c).not.toMatch(/TOAST_MS \* 2|7000/)
    expect(c.match(/duration: TOAST_MS/g)).toHaveLength(2)
  })
  it('Toaster 的默认时长也是 TOAST_MS：新加的普通 toast 不写 duration 就是 3 秒', () => {
    expect(strip(read('../main.tsx'))).toContain('<Toaster position="bottom-center" duration={TOAST_MS} />')
  })
  it('失败 / 冲突类：写入失败 10000、冲突 15000 没动；其余失败 / 警告显式写 FAIL_TOAST_MS（原来吃 sonner 默认 4000，数值没变）', () => {
    const c = strip(read('../data/commit.ts'))
    expect(c).toContain('duration: 15000')
    expect(c).toContain('duration: 10000')
    expect(c.match(/duration: FAIL_TOAST_MS/g)).toHaveLength(3)
    expect(strip(read('../components/dnd/DndLayer.tsx'))).toContain('duration: FAIL_TOAST_MS')
  })
  it('撤销能力不挂在 toast 上：undoLast / 顶栏撤销钮 / Ctrl+Z 不读 toast 时长或 toast id', () => {
    for (const f of ['../data/undoLast.ts', '../components/UndoButton.tsx', '../workspace/useUndoHotkey.ts']) expect(strip(read(f)), f).not.toMatch(/TOAST_MS|toast\.dismiss|duration/)
  })
})
