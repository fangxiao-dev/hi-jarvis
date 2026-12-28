/*
 * 顶栏分行的结构钉子（第二十三轮）。布局本身在浏览器里用设备模拟量过；这里钉住「改回去就会再挤」的结构约定：
 * 窄屏的两行是写死的（断行占位 + order），不是靠 flex-wrap 碰运气；视图标签有触控命中高度；连接状态在窄屏只收文字、不删。
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const read = (f: string) => readFileSync(fileURLToPath(new URL(f, import.meta.url)), 'utf8')
const app = read('../App.tsx')
const tabs = read('./ViewTabs.tsx')
const density = read('./DensityToggle.tsx')
const conn = read('./ConnectionStatus.tsx')
const errors = read('./ErrorsBadge.tsx')
const header = app.slice(app.indexOf('<header'), app.indexOf('</header>'))

describe('顶栏：<900 两行，视图标签与密度在第二行', () => {
  it('桌面顺序 = JSX 顺序，没变：标题+连接 → 视图标签 → 日期 → 错误 → 撤销 → 密度 → 主题 → 快捷操作；窄屏只靠 order 把视图标签和密度挪到第二行', () => {
    const at = (s: string) => header.indexOf(s)
    const seq = ['<ConnectionStatus', '<ViewTabs', '<ErrorsBadge', '<UndoButton', '<DensityToggle', '<ThemeToggle', '快捷操作', 'basis-full']
    for (let i = 1; i < seq.length; i++) expect(at(seq[i - 1]), `${seq[i - 1]} 应在 ${seq[i]} 之前`).toBeLessThan(at(seq[i]))
  })
  it('断行占位：只在 <900 显示、整行宽、零高、order 夹在第一行和第二行之间', () => {
    expect(header).toMatch(/aria-hidden className="hidden h-0 basis-full max-\[900px\]:order-9 max-\[900px\]:block"/)
    expect(tabs).toContain('max-[900px]:order-10')
    expect(density).toContain('max-[900px]:order-11')
  })
  it('一个控件都没删：视图 / 撤销 / 密度 / 主题 / 快捷操作 / 连接状态 / 错误徽标 都还在顶栏里', () => {
    for (const c of ['<ConnectionStatus', '<ViewTabs', '<ErrorsBadge', '<UndoButton', '<DensityToggle', '<ThemeToggle', '快捷操作']) expect(header).toContain(c)
  })
  it('桌面（≥900）不拆行：header 的列间距 / 换行只在 max-[900px] 下改', () => {
    expect(header).toContain('gap-x-2.5')
    expect(header).toContain('max-[900px]:gap-x-1.5')
  })
})

describe('顶栏：触控尺寸（<900）', () => {
  it('视图标签条 40px 高、占满第二行剩余宽度；触发器外扩命中区 ≥ 41px', () => {
    expect(tabs).toContain('max-[900px]:h-10')
    expect(tabs).toContain('max-[900px]:w-full')
    expect(tabs).toContain('before:-inset-y-1')
  })
  it('密度钮、主题钮、撤销、快捷操作在 <900 都有 32px 高', () => {
    expect(density).toContain('max-[900px]:size-8')
    expect(read('./ThemeToggle.tsx')).toContain('max-[900px]:size-8')
    expect(read('./UndoButton.tsx')).toContain('max-[900px]:h-8')
    expect(header).toContain('max-[900px]:h-8')
  })
})

describe('顶栏：窄屏只收文字，不删', () => {
  it('连接状态：<480 且已连接时文字只留给读屏（sr-only），圆点和 aria-label 仍在；不正常时文字照常显示', () => {
    expect(conn).toContain("phase === 'connected' ? 'max-[480px]:sr-only' : undefined")
    expect(conn).toContain('aria-label={`连接状态：')
  })
  it('错误徽标：窄屏收成「⚠ N」，完整文字在 aria-label', () => {
    expect(errors).toContain('aria-label={`${errors.length} 个文件有问题`}')
    expect(errors).toContain('max-sm:hidden')
  })
})
