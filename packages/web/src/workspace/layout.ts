/*
 * workspace 布局里「纯计算」的部分，从 Workbench 里拿出来是为了能单测（web 的测试环境是 node，没有 DOM）。
 * 渲染器只负责把这里算出来的结果画出来。
 */
import { compactColumns } from '@itinerary/schema/browser'
import type { WidgetConfig, WorkspaceConfig } from '@/domain/types'

type Column = WorkspaceConfig['columns'][number]

/**
 * 每栏最小宽度（px）。卡片内容（左右内边距 14px×2 + 勾选圈 + 间距 ≈ 56px 之外留给标题的宽度）在整张卡 260px 以下开始难看：
 * 标题折成三四行、hover 操作栏（改期 + 主题 ≈ 130px）压在标题上。取 280 = 在 260 的临界值上再留 20px。
 * 三栏最小合计 840 + 两条缝 32 + 页面左右留白 56 = 928 < 宽屏断点 1280，所以宽屏下永远放得下。
 */
export const COL_MIN_PX = 280

/** 这一列的宽度权重：用户拖出来的 width 优先，没有就用 spans[span]，再没有当 1。旧配置不带 width = 行为完全不变。 */
export const columnWeight = (config: WorkspaceConfig, col: Column): number => col.width ?? config.spans[col.span] ?? 1

/**
 * 宽屏：每列一条 grid 轨道，宽度 = columnWeight（fr 权重）。`minmax(最小宽度, Nfr)`：grid 自己保证每列不塌，
 * 窗口缩小到比例放不下时，权重小的列先顶住最小宽度、其余按比例让。总宽恒等于容器宽，不会出横向滚动条。
 */
export const gridTemplate = (config: WorkspaceConfig): string => config.columns.map((c) => `minmax(${COL_MIN_PX}px, ${columnWeight(config, c)}fr)`).join(' ')

/** 专注态下这一列整列收起：它里面的 widget 全都声明了 focus（hide / pill）。空列不算。 */
export const columnFolds = (col: Column): boolean => col.widgets.length > 0 && col.widgets.every((w) => !!w.focus)

/**
 * 专注态的列模板：收起的列轨道缩到 0，其余列保留权重（和最小宽度）。和 gridTemplate 同构（同样的 minmax(0, Nfr) 个数），
 * 所以浏览器可以在两者之间做过渡动画——「专注态只是另一种列布局」。
 */
export const focusGridTemplate = (config: WorkspaceConfig): string =>
  config.columns.map((c) => (columnFolds(c) ? 'minmax(0, 0fr)' : `minmax(${COL_MIN_PX}px, ${columnWeight(config, c)}fr)`)).join(' ')

// ───────────── 拖拽调栏宽（纯计算；Workbench 只负责接指针） ─────────────

/**
 * 拖第 i 条分隔条（第 i 列 | 第 i+1 列）dx 像素：这两列此消彼长，其余列不动，**总宽恒定**。
 * 每一列不低于 min；如果某一列本来就比 min 窄（窗口缩得很小之后），不让它更窄、也不强行撑到 min。
 * px = 拖动开始那一刻各列的实测像素宽。
 */
export function dragBoundary(px: readonly number[], i: number, dx: number, min: number = COL_MIN_PX): number[] {
  if (i < 0 || i + 1 >= px.length) return [...px]
  const a = px[i]
  const b = px[i + 1]
  const sum = a + b
  const lo = Math.min(min, a)
  const hi = sum - Math.min(min, b)
  const na = Math.min(Math.max(a + dx, lo), hi)
  const out = [...px]
  out[i] = na
  out[i + 1] = sum - na
  return out
}

/** 像素 → 写进配置的权重：占总宽的百分比，保留 2 位小数，合计严格 = 100（舍入误差补在最宽的一列上）。 */
export function pxToWeights(px: readonly number[]): number[] {
  const total = px.reduce((s, x) => s + x, 0)
  if (!(total > 0)) return px.map(() => 100 / Math.max(px.length, 1))
  const w = px.map((x) => Math.round((x / total) * 10000) / 100)
  const drift = Math.round((100 - w.reduce((s, x) => s + x, 0)) * 100) / 100
  const widest = w.indexOf(Math.max(...w))
  w[widest] = Math.round((w[widest] + drift) * 100) / 100
  return w
}

/** 把每列权重写进配置（返回新对象）。长度对不上 = 不动。 */
export function withColumnWidths(config: WorkspaceConfig, weights: readonly number[]): WorkspaceConfig {
  if (weights.length !== config.columns.length) return config
  return { ...config, columns: config.columns.map((c, i) => ({ ...c, width: weights[i] })) }
}

/** 有没有任何一列带着用户拖出来的宽度（重置前先看一眼，没有就不用写）。 */
export const hasCustomWidths = (config: WorkspaceConfig | null | undefined): boolean => !!config?.columns.some((c) => c.width !== undefined)

/** 重置 = 删掉所有列的 width，回到 spans（默认 28 / 44 / 28）。 */
export function resetColumnWidths(config: WorkspaceConfig): WorkspaceConfig {
  return { ...config, columns: config.columns.map(({ width: _w, ...c }) => c) }
}


/**
 * 窄屏拉直成一列时的列顺序：按 stackOrder 升序，缺省 = 下标，同值按下标（稳定）。
 * 没有任何列写 stackOrder 时 = 原来的「按 column 顺序」，旧配置行为不变。
 */
export function stackedColumns(config: WorkspaceConfig): Column[] {
  return config.columns
    .map((col, i) => ({ col, key: col.stackOrder ?? i, i }))
    .sort((a, b) => a.key - b.key || a.i - b.i)
    .map((x) => x.col)
}

/**
 * 窄屏拉直后的 widget 顺序（Workbench 用这个）。排序键 = widget.stackOrder ?? 所在列的 stackOrder ?? 列下标；
 * 同键按（列下标，列内下标）。没有任何 widget 写 stackOrder 时 = stackedColumns 的结果，旧配置行为不变。
 * 单独存在是因为「今日 → 逾期 → 本周」要在同一列的两个 widget 之间插进别的列的 widget。
 */
export function stackedWidgets(config: WorkspaceConfig): WidgetConfig[] {
  return config.columns
    .flatMap((col, ci) => col.widgets.map((w, wi) => ({ w, key: w.stackOrder ?? col.stackOrder ?? ci, ci, wi })))
    .sort((a, b) => a.key - b.key || a.ci - b.ci || a.wi - b.wi)
    .map((x) => x.w)
}

/** 专注态顶部的胶囊：声明了 focus:'pill' 的 widget，顺序同窄屏拉直顺序（逾期 → 收件箱）。 */
export const focusPills = (config: WorkspaceConfig): WidgetConfig[] => stackedWidgets(config).filter((w) => w.focus === 'pill')

/** 配置里有没有放这个 widget（任意一列）。 */
export const hasWidget = (config: WorkspaceConfig | null | undefined, widget: string): boolean =>
  !!config?.columns.some((c) => c.widgets.some((w) => w.widget === widget))

// ───────────── 拖动卡片（widget）重排（纯计算；useWidgetDrag 只负责接指针） ─────────────

/** widget 的类型 + 标题：身份的基础部分，不保证唯一（同类型同标题可以放两张）。 */
export const widgetKey = (w: WidgetConfig): string => `${w.widget}|${w.title}`

/**
 * 每张卡在配置里的**唯一**身份：widgetKey，重复的从第二张起补 `#n`（按出现顺序）。
 * DOM 上写成 data-wkey（Workbench 的 Fold 壳）、React key、拖动 / 键盘移动找人，全都用这一份——
 * 不然两张同类型同标题的卡，拖第二张会动到第一张。返回值和 config.columns 同形。
 */
export function keyedWidgets(config: WorkspaceConfig): { w: WidgetConfig; key: string }[][] {
  const seen = new Map<string, number>()
  return config.columns.map((c) =>
    c.widgets.map((w) => {
      const base = widgetKey(w)
      const n = (seen.get(base) ?? 0) + 1
      seen.set(base, n)
      return { w, key: n === 1 ? base : `${base}#${n}` }
    }),
  )
}

/** 某个 widget 现在在第几列、列里第几个；配置里没有 = null。 */
export function locateWidget(config: WorkspaceConfig, key: string): { col: number; index: number } | null {
  const cols = keyedWidgets(config)
  for (let col = 0; col < cols.length; col++) {
    const index = cols[col].findIndex((x) => x.key === key)
    if (index >= 0) return { col, index }
  }
  return null
}

/** 一栏「放得舒服」的最小宽度（px）。比 COL_MIN_PX 宽：分栏与否看这个，不是看挤到不能再挤。 */
export const COL_FIT_PX = 340
/** 页面左右留白 + 滚动条 + 缝以外的固定开销（px） */
const GRID_CHROME_PX = 80

/**
 * 视口多宽就该分栏：n 栏各给 COL_FIT_PX、加上缝和页边距放得下，就分栏——不再死等 config.breakpoint（默认 1280）。
 * 叠成一栏时单栏占满视口（远超 50%），宽屏上卡片被拉得过宽；所以以「放得下」为准。config.breakpoint 仍是上限（用户配得更小就更早分）。
 */
export function effectiveBreakpoint(config: WorkspaceConfig): number {
  const n = Math.max(config.columns.length, 1)
  return Math.min(config.breakpoint, n * COL_FIT_PX + (n - 1) * 16 + GRID_CHROME_PX)
}

/** 最多几栏：COL_MIN_PX × 3 + 缝 + 页边距 < 宽屏断点，放得下。 */
export const MAX_COLUMNS = 3
/** 拖动时网格最左 / 最右这么宽的竖条 = 「新开一栏」的落点（px）。 */
export const EDGE_PX = 56

const SPAN_POOL = ['side', 'main', 'rail']
/** 新栏的 span：优先用没被占用的（保持 data-col 有区分度），都占了就用 side。span 只是 spans 里的键，新栏的真实宽度由 width 决定。 */
const unusedSpan = (columns: WorkspaceConfig['columns']) => SPAN_POOL.find((s) => !columns.some((c) => c.span === s)) ?? 'side'

/**
 * 把一张卡移到第 toCol 列的第 toIndex 个位置（toIndex = 先把它从原位置拿走之后，在目标列里的下标；越界夹到列尾）。
 * toCol === -1 / toCol === columns.length = 在最左 / 最右**新开一栏**把它放进去（toIndex 忽略）；新栏权重 = 现有各栏权重的平均（fr 是相对值，不用动别的栏）。
 * 搬空的栏整列消失（ADR-0014）：配置里没有空栏。栏数不能超过 MAX_COLUMNS（按「搬走之后」算：从只有它一张的栏搬出去，净栏数不增，允许）。
 * 没动（原地放下 / 已经是最边上那栏里唯一的一张又往同一侧新开）/ 找不到 / 列号不对 / 超上限 = null，调用方不写。
 * 只改 widgets 的归属、顺序和栏的有无：栏宽、sticky、focus、窄屏的 stackOrder 都不碰——
 * 窄屏拉直顺序是另一份声明（逾期 → 今日要排在前面，ADR-0003），不跟着宽屏的摆法走。
 */
export function moveWidget(config: WorkspaceConfig, key: string, toCol: number, toIndex: number): WorkspaceConfig | null {
  const from = locateWidget(config, key)
  const n = config.columns.length
  if (!from || toCol < -1 || toCol > n) return null
  const toNew = toCol === -1 || toCol === n
  if (toNew && config.columns[from.col].widgets.length === 1 && from.col === (toCol === -1 ? 0 : n - 1)) return null
  const columns = config.columns.map((c) => ({ ...c, widgets: [...c.widgets] }))
  const [w] = columns[from.col].widgets.splice(from.index, 1)
  if (toNew) {
    const remaining = columns.filter((c) => c.widgets.length > 0) // 搬走之后还活着的栏：新栏的 span 要避开它们，不是避开搬走之前的
    if (remaining.length >= MAX_COLUMNS) return null
    const ws = config.columns.map((c) => columnWeight(config, c))
    const avg = Math.round((ws.reduce((a, b) => a + b, 0) / ws.length) * 100) / 100
    const width = Math.min(Math.max(avg, 1), 1000) // schema 要求 width 为 (0, 1000]；spans 里有 0 / 超大权重时别写出非法配置
    columns.splice(toCol === -1 ? 0 : columns.length, 0, { span: unusedSpan(remaining), widgets: [w], width })
  } else {
    const idx = Math.max(0, Math.min(toIndex, columns[toCol].widgets.length))
    if (from.col === toCol && idx === from.index) return null
    columns[toCol].widgets.splice(idx, 0, w)
  }
  const next = compactColumns({ ...config, columns })
  return JSON.stringify(next) === JSON.stringify(config) ? null : next // 两张内容完全相同的卡互换位置：落盘内容没变 = 没动
}

/** 拖这张卡时要不要给「新开一栏」的边缘竖条：没到栏数上限，或它是自己那一栏唯一的一张（搬出去净栏数不增）。 */
export function canAddColumn(config: WorkspaceConfig, key: string): boolean {
  const at = locateWidget(config, key)
  return !!at && (config.columns.length < MAX_COLUMNS || config.columns[at.col].widgets.length === 1)
}

/** 指针在网格最左 / 最右 EDGE_PX 内 = 'start' / 'end'（落点是新栏），别处 null。只看 x。 */
export function edgeSlot(x: number, gridLeft: number, gridRight: number, edge: number = EDGE_PX): 'start' | 'end' | null {
  if (x < gridLeft + edge) return 'start'
  if (x >= gridRight - edge) return 'end'
  return null
}

/** 拖动时的落点输入：每一列的水平范围 + 列里**除了被拖那张**每张卡的垂直范围（从上到下）。 */
export interface SlotCol {
  left: number
  right: number
  items: { top: number; bottom: number }[]
}

/**
 * 指针 (x, y) 落在哪：列只看 x（指针拖到列下方的空白处也算那一列；在所有列的缝里 / 外面取中心最近的列），
 * 列内的位置 = 中线在指针上方的卡有几张。所以空列也是合法落点（index 0）。
 */
export function dropSlot(cols: readonly SlotCol[], x: number, y: number): { col: number; index: number } {
  let col = cols.findIndex((c) => x >= c.left && x < c.right)
  if (col < 0) {
    let best = Infinity
    cols.forEach((c, i) => {
      const d = Math.abs(x - (c.left + c.right) / 2)
      if (d < best) {
        best = d
        col = i
      }
    })
  }
  if (col < 0) return { col: 0, index: 0 }
  return { col, index: cols[col].items.filter((it) => (it.top + it.bottom) / 2 < y).length }
}
