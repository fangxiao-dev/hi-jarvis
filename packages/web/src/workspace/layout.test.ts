/* 布局的纯计算：栏宽模板、窄屏拉直顺序、「配置里放没放某个 widget」；以及三份默认配置的不变量。 */
import { WorkspaceConfigSchema } from '@itinerary/schema/browser'
import { describe, expect, it } from 'vitest'
import sampleVault from '../../../../sample-vault/workspace.json'
import { readFileSync } from 'node:fs'
import { COL_MIN_PX, columnFolds, columnWeight, dragBoundary, focusGridTemplate, focusPills, gridTemplate, hasCustomWidths, hasWidget, effectiveBreakpoint, locateWidget, moveWidget, dropSlot, edgeSlot, canAddColumn, MAX_COLUMNS, keyedWidgets, widgetKey, pxToWeights, resetColumnWidths, stackedColumns, stackedWidgets, withColumnWidths } from './layout'
import { WORKSPACE } from '@/data/fixtures'
import { describeWorkspace } from '@/domain/describe'
import { overdueSummary } from '@/domain/doOn'
import type { WorkspaceConfig } from '@/domain/types'
import { WIDGETS } from '@/widgets/registry'

const w = (widget: string) => ({ widget, title: widget })
const cfg = (columns: WorkspaceConfig['columns'], spans: Record<string, number> = { a: 2, b: 1, c: 1 }): WorkspaceConfig => ({ breakpoint: 1000, spans, columns })

describe('gridTemplate', () => {
  it('每列一条轨道，权重来自 spans；没登记的 span 当 1', () => {
    expect(gridTemplate(cfg([{ span: 'a', widgets: [] }, { span: 'b', widgets: [] }, { span: 'zzz', widgets: [] }]))).toBe(`minmax(${COL_MIN_PX}px, 2fr) minmax(${COL_MIN_PX}px, 1fr) minmax(${COL_MIN_PX}px, 1fr)`)
  })
})

describe('栏宽（拖拽调整）', () => {
  const three = cfg(
    [
      { span: 'side', widgets: [] },
      { span: 'main', widgets: [] },
      { span: 'rail', widgets: [] },
    ],
    { side: 28, main: 44, rail: 28 },
  )

  it('最小宽度 280px：写在模板里，每一条轨道都是 minmax(280px, Nfr)——grid 自己保证不塌、总宽恒等于容器宽', () => {
    expect(COL_MIN_PX).toBe(280)
    expect(gridTemplate(three)).toBe('minmax(280px, 28fr) minmax(280px, 44fr) minmax(280px, 28fr)')
  })

  it('旧配置不带 width：权重回落到 spans（28 / 44 / 28），行为和以前完全一样；没登记的 span 当 1', () => {
    expect(three.columns.map((c) => columnWeight(three, c))).toEqual([28, 44, 28])
    expect(columnWeight(three, { span: 'zzz', widgets: [] })).toBe(1)
    expect(hasCustomWidths(three)).toBe(false)
  })

  it('写了 width 就压过 spans；每一列各自回落（只写了一列时，别的列仍用 spans）', () => {
    const w = withColumnWidths(three, [20, 60, 20])
    expect(gridTemplate(w)).toBe('minmax(280px, 20fr) minmax(280px, 60fr) minmax(280px, 20fr)')
    const partial = { ...three, columns: three.columns.map((c, i) => (i === 0 ? { ...c, width: 33 } : c)) }
    expect(partial.columns.map((c) => columnWeight(partial, c))).toEqual([33, 44, 28])
    expect(hasCustomWidths(w)).toBe(true)
  })

  it('专注态模板也认 width（留下的那一列保留用户的权重，收起的列仍是 0fr）', () => {
    const w = withColumnWidths(
      cfg([{ span: 'a', widgets: [{ ...{ widget: 'X', title: 'X' }, focus: 'hide' as const }] }, { span: 'b', widgets: [{ widget: 'T', title: 'T' }] }]),
      [30, 70],
    )
    expect(focusGridTemplate(w)).toBe('minmax(0, 0fr) minmax(280px, 70fr)')
  })

  it('往返：拖动 → 权重 → 写进配置 → 过 schema（落盘再读）→ 渲染出来的模板和拖完的一致', () => {
    const px = [367, 577, 367]
    const dragged = pxToWeights(dragBoundary(px, 0, 100))
    const saved = JSON.parse(JSON.stringify(withColumnWidths(three, dragged)))
    const loaded = WorkspaceConfigSchema.parse(saved)
    expect(loaded.columns.map((c) => c.width)).toEqual(dragged)
    expect(gridTemplate(loaded)).toBe(gridTemplate(withColumnWidths(three, dragged)))
    expect(dragged[0]).toBeGreaterThan(28) // 左栏变宽了
    expect(dragged[2]).toBeCloseTo(28, 0) // 右栏没动（367/1311 = 27.99）
  })

  it('重置 = 删掉每一列的 width（不是写成 28/44/28）：回到 spans，和从没拖过的配置逐字段相等', () => {
    const dragged = withColumnWidths(three, [50, 30, 20])
    const back = resetColumnWidths(dragged)
    expect(back).toEqual(three)
    expect(back.columns.some((c) => 'width' in c)).toBe(false)
    expect(hasCustomWidths(back)).toBe(false)
    expect(dragged.columns.every((c) => 'width' in c)).toBe(true) // 没有改到入参
  })

  it('withColumnWidths 长度对不上 = 原样返回，不写半截', () => {
    expect(withColumnWidths(three, [50, 50])).toBe(three)
  })
})

describe('dragBoundary（拖分隔条的夹取）', () => {
  const px = [360, 580, 360] // 合计 1300
  const sum = (a: number[]) => a.reduce((s, x) => s + x, 0)

  it('拖左分隔条：左中此消彼长、右栏不动、总宽恒定', () => {
    const r = dragBoundary(px, 0, 50)
    expect(r).toEqual([410, 530, 360])
    expect(sum(r)).toBe(1300)
    expect(dragBoundary(px, 0, -50)).toEqual([310, 630, 360])
  })

  it('拖右分隔条同理：中右此消彼长、左栏不动', () => {
    expect(dragBoundary(px, 1, 40)).toEqual([360, 620, 320])
    expect(dragBoundary(px, 1, -40)).toEqual([360, 540, 400])
  })

  it('最小宽度夹取：往左拖到底，左栏停在 280、不会更小，中栏拿走差额；往右拖到底，中栏停在 280', () => {
    expect(dragBoundary(px, 0, -9999)).toEqual([280, 660, 360])
    expect(dragBoundary(px, 0, 9999)).toEqual([660, 280, 360])
    expect(dragBoundary(px, 1, 9999)).toEqual([360, 660, 280])
    expect(dragBoundary(px, 1, -9999)).toEqual([360, 280, 660])
  })

  it('夹取后总宽仍恒定，任意位移下每栏都 ≥ 最小宽度', () => {
    for (let dx = -2000; dx <= 2000; dx += 37) {
      for (const i of [0, 1]) {
        const r = dragBoundary(px, i, dx)
        expect(sum(r)).toBeCloseTo(1300, 9)
        for (const x of r) expect(x).toBeGreaterThanOrEqual(COL_MIN_PX)
      }
    }
  })

  it('本来就比最小宽度窄的栏（窗口缩得很小后）不会被推得更窄，也不会被强行撑宽；越界的下标 = 不动', () => {
    const r = dragBoundary([250, 600, 300], 0, -100)
    expect(r[0]).toBe(250)
    expect(sum(r)).toBe(1150)
    expect(dragBoundary(px, 2, 10)).toEqual(px)
    expect(dragBoundary(px, -1, 10)).toEqual(px)
  })

  it('自定义最小宽度参数生效（不是写死 280）', () => {
    expect(dragBoundary([300, 300], 0, -999, 100)).toEqual([100, 500])
  })
})

describe('pxToWeights（像素 → 写进配置的百分比）', () => {
  it('合计严格 = 100，保留 2 位小数', () => {
    for (const px of [[367, 577, 367], [333.33, 333.33, 333.34], [280, 740, 280], [1, 1, 1]]) {
      const w = pxToWeights(px)
      expect(Math.round(w.reduce((s, x) => s + x, 0) * 100) / 100).toBe(100)
      for (const x of w) expect(Math.round(x * 100) / 100).toBe(x)
    }
    expect(pxToWeights([28, 44, 28])).toEqual([28, 44, 28])
  })
  it('总宽为 0（还没排好版）不除零，均分', () => {
    expect(pxToWeights([0, 0])).toEqual([50, 50])
  })
})

describe('stackedColumns（窄屏拉直的列顺序）', () => {
  const [a, b, c] = ['a', 'b', 'c'].map((span) => ({ span, widgets: [w(span)] }))
  it('没有任何列写 stackOrder = 原来的 column 顺序（旧配置行为不变）', () => {
    expect(stackedColumns(cfg([a, b, c])).map((x) => x.span)).toEqual(['a', 'b', 'c'])
  })
  it('stackOrder 升序：宽屏最右的常驻栏可以在窄屏排最前', () => {
    expect(stackedColumns(cfg([a, b, { ...c, stackOrder: -1 }])).map((x) => x.span)).toEqual(['c', 'a', 'b'])
  })
  it('同值按下标（稳定），不改原数组', () => {
    const cols = [{ ...a, stackOrder: 5 }, { ...b, stackOrder: 5 }, c]
    expect(stackedColumns(cfg(cols)).map((x) => x.span)).toEqual(['c', 'a', 'b']) // c 缺省 = 下标 2，排在两个 5 前面；a、b 同值按下标
    expect(cols.map((x) => x.span)).toEqual(['a', 'b', 'c'])
  })
})

describe('stackedWidgets（窄屏拉直的 widget 顺序）', () => {
  const names = (c: WorkspaceConfig) => stackedWidgets(c).map((x) => x.widget)
  it('没有任何 stackOrder = 列顺序 + 列内顺序（旧配置行为不变）', () => {
    expect(names(cfg([{ span: 'a', widgets: [w('A1'), w('A2')] }, { span: 'b', widgets: [w('B1')] }]))).toEqual(['A1', 'A2', 'B1'])
  })
  it('列级 stackOrder 仍然生效（旧的「逾期栏排最前」写法）', () => {
    expect(names(cfg([{ span: 'a', widgets: [w('A1')] }, { span: 'b', stackOrder: -1, widgets: [w('B1')] }]))).toEqual(['B1', 'A1'])
  })
  it('widget 级 stackOrder 优先于列级，可以和别的列交错（同一列的今日和本周之间插进逾期）', () => {
    const c = cfg([{ span: 'a', widgets: [{ ...w('Today'), stackOrder: 0 }, { ...w('Week'), stackOrder: 2 }] }, { span: 'b', stackOrder: -1, widgets: [{ ...w('Od'), stackOrder: 1 }] }])
    expect(names(c)).toEqual(['Today', 'Od', 'Week'])
  })
})

describe('专注态（ADR-0011）的布局计算', () => {
  const three = cfg(
    [
      { span: 'a', widgets: [{ ...w('Inbox'), focus: 'pill' as const, stackOrder: 3 }, { ...w('Someday'), focus: 'hide' as const }] },
      { span: 'b', widgets: [w('Today'), { ...w('Week'), focus: 'hide' as const }] },
      { span: 'c', widgets: [{ ...w('Od'), focus: 'pill' as const, stackOrder: 1 }] },
    ],
    { a: 28, b: 44, c: 28 },
  )
  it('一列里的 widget 全声明了 focus 才整列收起；有一个没声明（今日）就留着；空列不算', () => {
    expect(three.columns.map(columnFolds)).toEqual([true, false, true])
    expect(columnFolds({ span: 'x', widgets: [] })).toBe(false)
  })
  it('focusGridTemplate 和 gridTemplate 同构（轨道个数一样 → 浏览器能过渡），收起的列是 0fr，留下的保留权重', () => {
    expect(gridTemplate(three)).toBe('minmax(280px, 28fr) minmax(280px, 44fr) minmax(280px, 28fr)')
    expect(focusGridTemplate(three)).toBe('minmax(0, 0fr) minmax(280px, 44fr) minmax(0, 0fr)')
  })
  it('没有任何 focus 声明 = 专注态模板和排期态一样（旧配置不变）', () => {
    const old = cfg([{ span: 'a', widgets: [w('A')] }, { span: 'b', widgets: [w('B')] }])
    expect(focusGridTemplate(old)).toBe(gridTemplate(old))
    expect(focusPills(old)).toEqual([])
  })
  it('胶囊 = focus:pill 的 widget，顺序同窄屏拉直顺序', () => {
    expect(focusPills(three).map((x) => x.widget)).toEqual(['Od', 'Inbox'])
  })
  it('专注态是纯 UI 状态：uiStore 里没有 persist / localStorage（ADR-0011 的核心闸：不跨天持久化）', () => {
    const src = readFileSync(new URL('../data/uiStore.ts', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')
    expect(src).not.toMatch(/persist|localStorage|sessionStorage/)
  })
})

describe('旧配置兼容（真 vault 的 workspace.json 不带 width）', () => {
  it('fixtures.WORKSPACE 没有任何 width，照常通过 schema，hasCustomWidths = false', () => {
    const ws = WorkspaceConfigSchema.parse(WORKSPACE)
    expect(ws.columns.some((c) => 'width' in c)).toBe(false)
    expect(hasCustomWidths(ws)).toBe(false)
  })
})

describe('hasWidget', () => {
  it('任意一列里有就算有；null / 没有 = false', () => {
    const c = cfg([{ span: 'a', widgets: [w('TodayList')] }, { span: 'b', widgets: [w('Overdue')] }])
    expect(hasWidget(c, 'Overdue')).toBe(true)
    expect(hasWidget(c, 'Inbox')).toBe(false)
    expect(hasWidget(null, 'Overdue')).toBe(false)
  })
})

describe('overdueSummary：标题行永远要说的两个数', () => {
  it('条数 + 最早卡了几天（取最大，周型按周末算）', () => {
    const today = '2026-12-15'
    expect(overdueSummary([{ do_on: '2026-12-10' }, { do_on: '2026-12-02' }, { do_on: '2026-12-14' }], today)).toEqual({ count: 3, oldestDays: 13 })
    expect(overdueSummary([{ do_on: '2026-W49' }], today)).toEqual({ count: 1, oldestDays: 9 }) // W49 = 11/30–12/6，周日 12/6 → 9 天
  })
  it('没有逾期 = 0 条 0 天', () => {
    expect(overdueSummary([], '2026-12-15')).toEqual({ count: 0, oldestDays: 0 })
  })
})

describe.each([
  ['sample-vault/workspace.json', sampleVault as unknown],
  ['fixtures.WORKSPACE', WORKSPACE as unknown],
])('默认布局不变量：%s', (_name, raw) => {
  const ws = WorkspaceConfigSchema.parse(raw)
  const all = ws.columns.flatMap((c) => c.widgets.map((x) => ({ col: c, w: x })))
  it('通过 schema；每个 widget 都已登记', () => {
    for (const { w: x } of all) expect(WIDGETS[x.widget], x.widget).toBeDefined()
  })
  it('逾期恰好出现一次（而且是独立的 Overdue widget——否则今日待办会再内联一份，同一条出现两处）', () => {
    expect(all.filter((x) => x.w.widget === 'Overdue')).toHaveLength(1)
  })
  it('逾期在 sticky 的常驻栏里（宽屏钉在右栏）', () => {
    expect(all.find((x) => x.w.widget === 'Overdue')!.col.sticky).toBe(true)
  })
  it('今日居中三栏：左 收件箱（和待定合并，ADR-0013）/ 中 今日+本周 / 右 逾期；中栏权重最大，左右相等（28/44/28）', () => {
    expect(ws.columns.map((c) => c.widgets.map((x) => x.widget))).toEqual([['Inbox'], ['TodayList', 'WeekList'], ['Overdue']])
    const [l, m, r] = ws.columns.map((c) => ws.spans[c.span])
    expect(m).toBeGreaterThan(l)
    expect(l).toBe(r)
  })
  it('有效栏宽（width ?? spans）= 28 / 44 / 28：sample-vault 写了 width 作参考，fixtures 不写也一样', () => {
    expect(ws.columns.map((c) => columnWeight(ws, c))).toEqual([28, 44, 28])
  })
  it('专注态：今日留着；本周收起；逾期 / 收件箱收起并留胶囊（逾期在前）；左右两列整列收起、中间列留着', () => {
    const f = Object.fromEntries(all.map((x) => [x.w.widget, x.w.focus]))
    expect(f).toEqual({ Inbox: 'pill', TodayList: undefined, WeekList: 'hide', Overdue: 'pill' })
    expect(ws.columns.map(columnFolds)).toEqual([true, false, true])
    expect(focusPills(ws).map((x) => x.widget)).toEqual(['Overdue', 'Inbox'])
  })
  it('每个 span 都有权重；窄屏拉直顺序 = 今日 → 逾期 → 本周 → 收件箱（今日是主角，不再是逾期排最前）', () => {
    for (const c of ws.columns) expect(ws.spans[c.span], c.span).toBeGreaterThan(0)
    expect(stackedWidgets(ws).map((x) => x.widget)).toEqual(['TodayList', 'Overdue', 'WeekList', 'Inbox'])
  })
})

describe('拖动卡片重排', () => {
  const base = cfg([
    { span: 'a', widgets: [{ ...w('A'), stackOrder: 2 }, w('B')], sticky: true, width: 30 },
    { span: 'b', widgets: [w('C')], width: 40 },
  ])
  const names = (c: WorkspaceConfig) => c.columns.map((x) => x.widgets.map((y) => y.widget).join(''))

  it('列内换位：index 是「拿走之后」的下标', () => {
    expect(names(moveWidget(base, widgetKey(w('A')), 0, 1)!)).toEqual(['BA', 'C'])
    expect(names(moveWidget(base, widgetKey(w('B')), 0, 0)!)).toEqual(['BA', 'C'])
  })
  it('跨列：放到别的列的指定位置；越界夹到列尾', () => {
    expect(names(moveWidget(base, widgetKey(w('A')), 1, 0)!)).toEqual(['B', 'AC'])
    expect(names(moveWidget(base, widgetKey(w('A')), 1, 99)!)).toEqual(['B', 'CA'])
  })
  it('原地放下 / 找不到 / 列号不对 = null（不写）', () => {
    expect(moveWidget(base, widgetKey(w('A')), 0, 0)).toBeNull()
    expect(moveWidget(base, widgetKey(w('B')), 0, 1)).toBeNull()
    expect(moveWidget(base, 'Nope|Nope', 0, 0)).toBeNull()
    expect(moveWidget(base, widgetKey(w('A')), 5, 0)).toBeNull()
    expect(moveWidget(base, widgetKey(w('A')), -2, 0)).toBeNull()
  })
  it('只动归属和顺序：栏宽 / sticky / stackOrder 原样，原配置不被改', () => {
    const before = JSON.stringify(base)
    const out = moveWidget(base, widgetKey(w('A')), 1, 0)!
    expect(JSON.stringify(base)).toBe(before)
    expect(out.columns.map((c) => c.width)).toEqual([30, 40])
    expect(out.columns[0].sticky).toBe(true)
    expect(out.columns[1].widgets[0]).toMatchObject({ widget: 'A', stackOrder: 2 })
    expect(WorkspaceConfigSchema.safeParse(out).success).toBe(true)
    expect(locateWidget(out, widgetKey(w('A')))).toEqual({ col: 1, index: 0 })
  })

  it('搬空一栏：那一栏整列消失，剩下的栏带着自己的 width / sticky', () => {
    const out = moveWidget(base, widgetKey(w('C')), 0, 1)!
    expect(out.columns).toHaveLength(1)
    expect(out.columns[0]).toMatchObject({ span: 'a', width: 30, sticky: true })
    expect(out.columns[0].widgets.map((x) => x.widget)).toEqual(['A', 'C', 'B'])
  })

  it('在最右 / 最左新开一栏：新栏权重 = 现有各栏权重的平均，span 取没用过的', () => {
    const right = moveWidget(base, widgetKey(w('B')), base.columns.length, 0)!
    expect(names(right)).toEqual(['A', 'C', 'B'])
    expect(right.columns[2]).toMatchObject({ span: 'side', width: 35 })
    const left = moveWidget(base, widgetKey(w('B')), -1, 0)!
    expect(names(left)).toEqual(['B', 'A', 'C'])
    expect(left.columns[0]).toMatchObject({ span: 'side', width: 35 })
    expect(WorkspaceConfigSchema.safeParse(right).success).toBe(true)
  })
  it('只有一栏时，从中拿一张到最右 = 2 栏；新栏权重取现有的（spans 回落）', () => {
    const one = cfg([{ span: 'a', widgets: [w('A'), w('B'), w('C')] }])
    const out = moveWidget(one, widgetKey(w('C')), 1, 0)!
    expect(names(out)).toEqual(['AB', 'C'])
    expect(out.columns[1].width).toBe(2) // spans.a = 2
  })
  it('栏数到上限（3）不能再新开；但「从只有它一张的栏搬出去」净栏数不增，可以（相当于换栏位）', () => {
    expect(MAX_COLUMNS).toBe(3)
    const three = cfg([{ span: 'a', widgets: [w('A'), w('B')] }, { span: 'b', widgets: [w('C')] }, { span: 'c', widgets: [w('D')] }])
    expect(moveWidget(three, widgetKey(w('A')), 3, 0)).toBeNull()
    expect(moveWidget(three, widgetKey(w('A')), -1, 0)).toBeNull()
    expect(names(moveWidget(three, widgetKey(w('C')), 3, 0)!)).toEqual(['AB', 'D', 'C'])
    expect(names(moveWidget(three, widgetKey(w('D')), -1, 0)!)).toEqual(['D', 'AB', 'C'])
  })
  it('已经是最边上那一栏里唯一的一张，再往同一侧新开 = 没动 = null', () => {
    const c = cfg([{ span: 'a', widgets: [w('X')] }, { span: 'b', widgets: [w('Y'), w('Z')] }])
    expect(moveWidget(c, widgetKey(w('X')), -1, 0)).toBeNull()
    const d = cfg([{ span: 'a', widgets: [w('Y'), w('Z')] }, { span: 'b', widgets: [w('X')] }])
    expect(moveWidget(d, widgetKey(w('X')), d.columns.length, 0)).toBeNull()
  })

  it('新栏宽度合法：spans 里有 0 / 超大权重时夹进 (0, 1000]；搬走唯一的中间栏再新开，span 不与留下的栏重复；内容完全相同的两张卡互换 = null', () => {
    const zero: WorkspaceConfig = { breakpoint: 1000, spans: { a: 0 }, columns: [{ span: 'a', widgets: [w('A'), w('B')] }] }
    const z = moveWidget(zero, widgetKey(w('B')), 1, 0)!
    expect(z.columns[1].width).toBe(1)
    expect(WorkspaceConfigSchema.safeParse(z).success).toBe(true)
    const three = cfg([{ span: 'side', widgets: [w('A')] }, { span: 'main', widgets: [w('B')] }, { span: 'rail', widgets: [w('C')] }], { side: 1, main: 1, rail: 1 })
    const out = moveWidget(three, widgetKey(w('B')), 3, 0)!
    expect(out.columns.map((c) => c.span)).toEqual(['side', 'rail', 'main'])
    const twins = cfg([{ span: 'a', widgets: [w('T'), w('T')] }])
    expect(moveWidget(twins, 'T|T', 0, 1)).toBeNull()
  })

  it('canAddColumn：没到上限，或被拖的卡是它那一栏唯一的一张', () => {
    const three = cfg([{ span: 'a', widgets: [w('A'), w('B')] }, { span: 'b', widgets: [w('C')] }, { span: 'c', widgets: [w('D')] }])
    expect(canAddColumn(three, widgetKey(w('A')))).toBe(false)
    expect(canAddColumn(three, widgetKey(w('C')))).toBe(true)
    expect(canAddColumn(base, widgetKey(w('A')))).toBe(true)
    expect(canAddColumn(base, 'Nope|Nope')).toBe(false)
  })

  it('edgeSlot：网格最左 / 最右 56px 是「新开一栏」的落点，别处是 null', () => {
    expect(edgeSlot(10, 100, 900)).toBe('start')
    expect(edgeSlot(155, 100, 900)).toBe('start')
    expect(edgeSlot(156, 100, 900)).toBeNull()
    expect(edgeSlot(500, 100, 900)).toBeNull()
    expect(edgeSlot(843, 100, 900)).toBeNull()
    expect(edgeSlot(844, 100, 900)).toBe('end')
    expect(edgeSlot(2000, 100, 900)).toBe('end')
  })

  it('dropSlot：列看 x，列内位置 = 中线在指针上方的卡数；空列 index 0；列外取最近的列', () => {
    const cols = [
      { left: 0, right: 100, items: [{ top: 0, bottom: 100 }, { top: 110, bottom: 210 }] },
      { left: 116, right: 216, items: [] },
    ]
    expect(dropSlot(cols, 50, 10)).toEqual({ col: 0, index: 0 })
    expect(dropSlot(cols, 50, 60)).toEqual({ col: 0, index: 1 })
    expect(dropSlot(cols, 50, 999)).toEqual({ col: 0, index: 2 })
    expect(dropSlot(cols, 150, 500)).toEqual({ col: 1, index: 0 })
    expect(dropSlot(cols, 108, 0).col).toBe(0)
    expect(dropSlot(cols, 900, 0).col).toBe(1)
  })

  it('toast 文案：说清楚谁换了栏 / 哪一栏换了顺序', () => {
    expect(describeWorkspace(base, moveWidget(base, widgetKey(w('A')), 1, 0)!)).toEqual(['A 移到第 2 栏'])
    const same = cfg([{ span: 'a', widgets: [w('A'), w('B')] }, { span: 'b', widgets: [w('Y')] }])
    expect(describeWorkspace(same, moveWidget(same, widgetKey(w('A')), 0, 1)!)).toEqual(['第 1 栏顺序已调整'])
  })

  it('同类型同标题的两张卡有各自的身份：拖第二张动的是第二张', () => {
    const dup = cfg([{ span: 'a', widgets: [w('T'), w('T'), w('X')] }, { span: 'b', widgets: [w('Y')] }])
    expect(keyedWidgets(dup)[0].map((x) => x.key)).toEqual(['T|T', 'T|T#2', 'X|X'])
    const out = moveWidget(dup, 'T|T#2', 1, 0)!
    expect(out.columns[0].widgets.map((x) => x.widget)).toEqual(['T', 'X'])
    expect(out.columns[1].widgets.map((x) => x.widget)).toEqual(['T', 'Y'])
    expect(locateWidget(dup, 'T|T#2')).toEqual({ col: 0, index: 1 })
  })
})

describe('effectiveBreakpoint：放得下就分栏，不等 config.breakpoint', () => {
  const col = { span: 'a', widgets: [] as { widget: string; title: string }[] }
  const mk = (n: number, breakpoint = 1280): WorkspaceConfig => ({ breakpoint, spans: { a: 1 }, columns: Array.from({ length: n }, () => ({ ...col })) })
  it('2 栏 776px、3 栏 1132px；config.breakpoint 更小时取它', () => {
    expect(effectiveBreakpoint(mk(2))).toBe(776)
    expect(effectiveBreakpoint(mk(3))).toBe(1132)
    expect(effectiveBreakpoint(mk(3, 900))).toBe(900)
    expect(effectiveBreakpoint(mk(0))).toBe(420)
  })
  it('分栏时每栏至少 COL_FIT_PX，不会把 minmax(280) 的轨道挤出视口', () => {
    for (const n of [1, 2, 3]) expect(effectiveBreakpoint(mk(n)) - 80 - (n - 1) * 16).toBeGreaterThanOrEqual(n * 340)
  })
})
