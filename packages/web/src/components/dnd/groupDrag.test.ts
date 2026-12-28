/*
 * 整组拖动的结构钉子：
 *   · 逾期区没有分组头的拖动把手（ADR-0003 / ADR-0011：逾期必须逐条认领，不提供批量——整组把手 = 把摩擦绕过去）
 *   · 把手只是分组头本身（不是整块区域：组里的卡片仍是各自的把手）；空组没有把手；只挂鼠标 / 触屏监听
 *   · 起手判定和卡片走同一个 mayStartDrag
 *   · 整组拖动不另起一套写入：走 commit（一个 mutationId）
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8')
const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')

describe('逾期区没有整组拖动把手', () => {
  const overdue = strip(read('../../widgets/Overdue.tsx'))
  it('Overdue 不用 DraggableGroupHead / data-group-head / useDraggable 的 group id：分组头仍是不可抓的 <GroupHead>', () => {
    expect(overdue).not.toContain('DraggableGroupHead')
    expect(overdue).not.toContain('data-group-head')
    expect(overdue).not.toMatch(/group:\$\{/)
    expect(overdue).toContain('<GroupHead group={g} view={view} />')
  })
  it('整个 src 里只有 TaskZoneList（今日 / 收件箱 / 待定）渲染 <DraggableGroupHead', async () => {
    const { readdirSync, statSync } = await import('node:fs')
    const { join } = await import('node:path')
    const root = fileURLToPath(new URL('../..', import.meta.url))
    const walk = (d: string): string[] => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]))
    const users = walk(root)
      .filter((f) => f.endsWith('.tsx') && !f.includes('.test.'))
      .filter((f) => strip(readFileSync(f, 'utf8')).includes('<DraggableGroupHead'))
      .map((f) => f.slice(root.length).split(String.fromCharCode(92)).join('/'))
    expect(users).toEqual(['components/dnd/TaskZoneList.tsx'])
  })
  it('逾期的整组仍然「不是落点也不是来源」：逾期区的 zone kind 是 overdue，isDropKind 拒绝', async () => {
    const { isDropKind } = await import('../../domain/dnd')
    expect(isDropKind('overdue')).toBe(false)
  })
})

describe('DraggableGroupHead', () => {
  const src = strip(read('./DraggableGroupHead.tsx'))
  it('把手只有分组头这一个 div（data-group-head），不包住组里的卡片', () => {
    expect(src).toMatch(/data-group-head=""/)
    expect(src).toMatch(/<GroupHead group=\{group\} view=\{view\} \/>\s*<\/div>/) // div 里只有头，没有 children
    expect(src).not.toContain('children')
  })
  it('空组没有把手：disabled + 退回普通 <GroupHead>', () => {
    expect(src).toMatch(/disabled: ids\.length === 0/)
    expect(src).toMatch(/if \(ids\.length === 0\) return <GroupHead/)
  })
  it('只挂鼠标 / 触屏监听，去掉键盘（onKeyDown）', () => {
    expect(src).toMatch(/onKeyDown: _keyboard, \.\.\.pointer/)
  })
  it('拖的数据是 type:item + groupIds（整组一份），taskId 是第一条；id 带 group: 前缀不与任务 id 撞', () => {
    expect(src).toMatch(/type: 'item', taskId: ids\[0\] \?\? '', zone, groupIds: ids, groupLabel: label/)
    expect(src).toMatch(/id: `group:\$\{zoneId\(zone\)\}`/)
  })
  it('TaskZoneList 里每一组的头都是它，且 zone 用的是这一组自己的 zone（kind / doOn / scope / group）', () => {
    const z = strip(read('./TaskZoneList.tsx'))
    expect(z).toContain('<DraggableGroupHead group={g} view={view} zone={zone} />')
    expect(z).toContain('const zone = { kind, doOn, scope, group: g.key }')
  })
})

describe('mayStartDrag：分组头和卡片走同一套守卫', () => {
  /** 最小的 Element 替身：tags = 它「匹配」的单个选择器；closest 接受逗号分隔的选择器串，命中任意一个就算 */
  class FakeEl {
    constructor(private tags: string[]) {}
    closest(s: string) {
      return s.split(',').some((x) => this.tags.includes(x.trim())) ? this : null
    }
  }
  const g = globalThis as unknown as { Element?: unknown; document?: unknown }
  const had = { Element: 'Element' in g, document: 'document' in g }
  let mayStartDrag: (t: unknown) => boolean
  beforeAll(async () => {
    g.Element = FakeEl
    g.document = { activeElement: null }
    mayStartDrag = (await import('./sensors')).mayStartDrag as (t: unknown) => boolean
  })
  afterAll(() => {
    if (!had.Element) delete g.Element
    if (!had.document) delete g.document
  })
  it('分组头上的非交互区域（文字、色点、空白）→ 可起手', () => {
    expect(mayStartDrag(new FakeEl(['[data-group-head]']))).toBe(true)
  })
  it('卡片里的非交互区域仍可起手（单条长按拖动没被分组头吃掉）', () => {
    expect(mayStartDrag(new FakeEl(['[data-card]']))).toBe(true)
  })
  it('分组头 / 卡片里的按钮、链接、输入框、勾选圈等交互元素 → 不起手（同一份 INTERACTIVE）', () => {
    for (const host of ['[data-group-head]', '[data-card]']) for (const el of ['button', 'a', 'input', '[role=checkbox]', '[data-no-drag]']) expect(mayStartDrag(new FakeEl([host, el])), `${host} ${el}`).toBe(false)
  })
  it('既不在卡片也不在分组头里（portal 出去的菜单 / 弹窗）→ 不起手', () => {
    expect(mayStartDrag(new FakeEl([]))).toBe(false)
    expect(mayStartDrag(new FakeEl(['button']))).toBe(false)
    expect(mayStartDrag(null)).toBe(false)
  })
  it('守卫的选择器串是 `[data-card],[data-group-head],[data-thread-head]`（第十九轮：全景的主题区头也走同一套）', () => {
    expect(strip(read('./sensors.ts'))).toContain("target.closest('[data-card],[data-group-head],[data-thread-head]')")
  })
})

describe('落点矩形拖动中周期性重量（第十四轮：只写 strategy: Always 不够，默认 frequency 是 optimized = 只在拖动开始量一次）', () => {
  const layer = strip(read('./DndLayer.tsx'))
  it('DndContext 的 measuring.droppable 带 frequency（数字）：空池撑开 / hover 行收起之后矩形才跟得上', () => {
    expect(layer).toMatch(/measuring=\{\{ droppable: \{ strategy: MeasuringStrategy\.Always, frequency: DROPPABLE_REMEASURE_MS \} \}\}/)
    const m = /DROPPABLE_REMEASURE_MS = (\d+)/.exec(layer)
    expect(m).not.toBeNull()
    expect(+m![1]).toBeGreaterThanOrEqual(30) // 太勤：每次都量一遍所有落点，拖动会卡
    expect(+m![1]).toBeLessThanOrEqual(250) // 太懒：撑开 200ms 内放手仍是旧矩形
  })
  it('空本周池撑开结束后还有一次确定的重量（按住不动等池子撑开的情况，周期重量只在指针移动时重新排期）', () => {
    const week = strip(read('../../widgets/WeekList.tsx'))
    expect(week).toMatch(/measureDroppableContainers\(droppableContainers\.toArray\(\)\.map\(\(c\) => c\.id\)\), POOL_REVEAL_MS \+ 60\)/)
    expect(week).toContain('const POOL_REVEAL_MS = 200')
  })
})

describe('同区内整组换分组次序（第十五轮）', () => {
  const layer = strip(read('./DndLayer.tsx'))
  it('落点只给「整组拖动 + 同区另一组的区」；卡片仍不收（单条不能跨分组互拖）', async () => {
    const { acceptsTask, canReorderGroups } = await import('../../domain/dnd')
    const p = { kind: 'today', doOn: '2026-12-16', scope: 'w', group: 'kaispan' } as const
    const q = { ...p, group: 'chores' }
    // 单条：不同组 = 不收（规则没放宽）
    expect(acceptsTask({ status: 'todo' }, q, p, '2026-12-16')).toBe(false)
    expect(acceptsTask({ status: 'todo' }, p, p, '2026-12-16')).toBe(true)
    // 整组换序：只对同 widget、同区、不同的真主题组成立
    expect(canReorderGroups(p, q)).toBe(true)
    expect(canReorderGroups(p, p)).toBe(false)
    expect(canReorderGroups(p, { ...q, scope: 'other' })).toBe(false)
    expect(canReorderGroups(p, { ...q, kind: 'inbox' })).toBe(false) // 换了区 = 跨区（改排期），不是换序
    expect(canReorderGroups(p, { ...q, doOn: '2026-12-17' })).toBe(false)
    expect(canReorderGroups(p, { ...q, group: null })).toBe(false) // 未分类不是主题，不能当落点
    expect(canReorderGroups({ ...p, group: null }, q)).toBe(false) // 也不能被挪
    expect(canReorderGroups({ ...p, group: undefined }, q)).toBe(false) // 没分组的区
  })
  it('逾期区不能换序：来源 / 落点是 overdue 一律不成立（逾期区本来就没有整组把手）', async () => {
    const { canReorderGroups } = await import('../../domain/dnd')
    const o = { kind: 'overdue', doOn: null, scope: 'w', group: 'kaispan' } as const
    expect(canReorderGroups(o, { ...o, group: 'chores' })).toBe(false)
    expect(canReorderGroups({ ...o, kind: 'today' }, { ...o, group: 'chores' })).toBe(false)
  })
  it('DndLayer：accepted 对「卡」仍走 acceptsGroup（卡不收），只有 zone 类型额外认 canReorderGroups，且只在整组拖动时', () => {
    expect(layer).toContain("if (a.groupIds && d.type === 'zone' && canReorderGroups(a.zone, d.zone)) return true")
    expect(layer).toContain('if (a.groupIds && canReorderGroups(a.zone, d.zone)) return { zone: d.zone, overId: null, place: placeOf(active, activatorEvent, over), reorder: true }')
  })
  it('onDragEnd 换序分支：planThreadMove 的 rank 写进主题（一次 commit，compact），不碰任务；不产生 planGroupDrop', () => {
    const branch = /if \(\(a\.groupIds \|\| a\.threadHead\) && r\.zone && r\.reorder\) \{[\s\S]*?\r?\n    \}\r?\n/.exec(layer)?.[0] ?? ''
    expect(branch).toContain('planThreadMove(v.threads, from, to, r.place)')
    expect(branch).toMatch(/writes\.map\(\(w\) => \(\{ id: w\.id, patch: \{ rank: w\.rank \} \}\)\)/)
    expect(branch).toContain('compact: true')
    expect(branch).not.toContain('planGroupDrop')
    expect(branch).not.toContain('do_on')
  })
  it('换序在跨区分支之前判断（跨区拖动不变：落到别的区仍走 planGroupDrop 改排期）', () => {
    expect(layer.indexOf('r.reorder) {')).toBeLessThan(layer.indexOf('planGroupDrop(v, a.groupIds'))
  })
  it('落点提示是插入线（同单条的 drop-indicator 视觉），画在那一组的前 / 后；不用底色 / 虚线框', () => {
    const z = strip(read('./DropZone.tsx'))
    expect(z).toContain('data-slot="drop-indicator"')
    expect(z).toContain("groupPlace === 'before' ? '-top-px' : '-bottom-px'")
    expect(z).toContain('hot && !rejected && !groupPlace')
  })
})

describe('DndLayer：整组走同一条写入路径', () => {
  const layer = strip(read('./DndLayer.tsx'))
  it('onDragEnd 的整组分支：acceptsGroup → planGroupDrop → 一次 commit({ compact: true })', () => {
    expect(layer).toMatch(/acceptsGroup\(dragTasks\(a\), zone, a\.zone, getToday\(\)\)/)
    expect(layer).toMatch(/planGroupDrop\(v, a\.groupIds, \{ zone, overId: r\.overId, place: r\.place \}\)/)
    expect(layer).toMatch(/void commit\(\{ items: plan\.items, label: describeGroupMove\([^)]*\), compact: true \}\)/)
  })
  it('碰撞检测的「收不收」判整组（每一条）；悬停在组内任何一条上 = 悬停在自己上，不动', () => {
    expect(layer).toContain('return acceptsGroup(dragTasks(a), d.zone, a.zone, getToday())')
    expect(layer).toContain('const isSelf = (a: ItemData, taskId: string) => (a.groupIds ? a.groupIds.includes(taskId) : a.taskId === taskId)')
  })
  it('DragOverlay 拖的是一摞（GroupPile：组名 + 共 N 条 + 叠层），不是只画第一条', () => {
    expect(layer).toContain('<GroupPile view={view} ids={ui.groupIds} label={ui.groupLabel')
    expect(layer).toContain('共 {ids.length} 条')
  })
})
