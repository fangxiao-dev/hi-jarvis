/* 整组拖动（抓分组头）的语义：落点归属、顺序、不发明新规则。纯函数，不需要 DOM。 */
import { TaskSchema } from '@itinerary/schema/browser'
import { describe, expect, it } from 'vitest'
import { describeGroupMove } from './describe'
import { acceptsGroup, planDrop, planGroupDrop, type ZoneSpec } from './dnd'
import type { Task } from './types'
import { buildView } from './view'
import { setToday } from '@/lib/clock'

const TODAY = '2026-12-14'
setToday(TODAY)
const mk = (id: string, o: Partial<Task> = {}): Task => TaskSchema.parse({ id, title: id.toUpperCase(), status: 'todo', ...o })
const world = (...tasks: Task[]) => buildView(tasks, [], [])
const zone = (kind: ZoneSpec['kind'], doOn: string | null, ids: string[] = [], extra: Partial<ZoneSpec> = {}): ZoneSpec => ({ kind, doOn, scope: 'w', ids, ...extra })
const patchOf = (p: ReturnType<typeof planGroupDrop>, id: string) => p?.items.find((i) => i.id === id)?.patch

describe('planGroupDrop：落点归属（每一条都按单条拖动的规则落进同一个区）', () => {
  it('收件箱一组 → 今日：每一条 do_on 今天（认领），status 不动，和逐条拖一样', () => {
    const v = world(mk('a', { rank: 1 }), mk('b', { rank: 2 }), mk('t', { do_on: TODAY, rank: 5 }))
    const p = planGroupDrop(v, ['a', 'b'], { zone: zone('today', TODAY, ['t']), overId: 't', place: 'after' })
    expect(patchOf(p, 'a')).toMatchObject({ do_on: TODAY })
    expect(patchOf(p, 'b')).toMatchObject({ do_on: TODAY })
    expect(patchOf(p, 'a')).not.toHaveProperty('status')
    expect(p!.items.map((i) => i.id).sort()).toEqual(['a', 'b'])
  })
  it('今日一组 → 本周的某一天：整组 do_on = 那一天', () => {
    const v = world(mk('a', { do_on: TODAY, rank: 1 }), mk('b', { do_on: TODAY, rank: 2 }), mk('c', { do_on: TODAY, rank: 3 }))
    const p = planGroupDrop(v, ['a', 'b'], { zone: zone('day', '2026-12-17'), overId: null, place: 'after' })
    expect(patchOf(p, 'a')).toMatchObject({ do_on: '2026-12-17' })
    expect(patchOf(p, 'b')).toMatchObject({ do_on: '2026-12-17' })
    expect(p!.items.find((i) => i.id === 'c')).toBeUndefined() // 组外的不动
  })
  it('今日一组 → 本周浮动池：整组降到那一周（周型 do_on）', () => {
    const v = world(mk('a', { do_on: TODAY }), mk('b', { do_on: TODAY }))
    const p = planGroupDrop(v, ['a', 'b'], { zone: zone('float', '2026-W51'), overId: null, place: 'after' })
    expect(patchOf(p, 'a')?.do_on).toBe('2026-W51')
    expect(patchOf(p, 'b')?.do_on).toBe('2026-W51')
  })
  it('→ 下周的浮动池：整组是下一周的周编号', () => {
    const v = world(mk('a', { do_on: TODAY }), mk('b', { do_on: TODAY }))
    const p = planGroupDrop(v, ['a', 'b'], { zone: zone('float', '2026-W52'), overId: null, place: 'after' })
    expect([patchOf(p, 'a')?.do_on, patchOf(p, 'b')?.do_on]).toEqual(['2026-W52', '2026-W52'])
  })
  it('→ 收件箱：清空 do_on（单条规则：doing / blocked 也写成 todo）', () => {
    const v = world(mk('a', { do_on: TODAY, status: 'doing' }), mk('b', { do_on: TODAY }))
    const p = planGroupDrop(v, ['a', 'b'], { zone: zone('inbox', null), overId: null, place: 'after' })
    expect(patchOf(p, 'a')).toMatchObject({ do_on: null, status: 'todo' })
    expect(patchOf(p, 'b')).toMatchObject({ do_on: null })
  })
  it('组里原来已经在落点那天的：不写（没变化的不产生改动）', () => {
    const v = world(mk('a', { do_on: '2026-12-17', rank: 1 }), mk('b', { do_on: TODAY, rank: 2 }))
    const p = planGroupDrop(v, ['a', 'b'], { zone: zone('day', '2026-12-17', ['x']), overId: null, place: 'after' })
    expect(patchOf(p, 'b')).toMatchObject({ do_on: '2026-12-17' })
    expect(p!.items.find((i) => i.id === 'a')?.patch.do_on).toBeUndefined()
  })
})

describe('planGroupDrop：顺序', () => {
  it('组内相对顺序保持，整组落在目标卡的前面 / 后面（连续的一块）', () => {
    const v = world(
      mk('a', { do_on: TODAY, rank: 10 }),
      mk('b', { do_on: TODAY, rank: 20 }),
      mk('x', { do_on: '2026-12-17', rank: 100 }),
      mk('y', { do_on: '2026-12-17', rank: 200 }),
    )
    const p = planGroupDrop(v, ['a', 'b'], { zone: zone('day', '2026-12-17', ['x', 'y']), overId: 'x', place: 'after' })
    const rank = (id: string) => (patchOf(p, id) as { rank?: number }).rank!
    expect(rank('a')).toBeGreaterThan(100)
    expect(rank('a')).toBeLessThan(rank('b'))
    expect(rank('b')).toBeLessThan(200)
  })
  it('落在区尾（overId = null）：整组排在最后，且 a 在 b 前', () => {
    const v = world(mk('a', { do_on: TODAY, rank: 1 }), mk('b', { do_on: TODAY, rank: 2 }), mk('x', { do_on: '2026-12-17', rank: 100 }))
    const p = planGroupDrop(v, ['a', 'b'], { zone: zone('day', '2026-12-17', ['x']), overId: null, place: 'after' })
    const rank = (id: string) => (patchOf(p, id) as { rank?: number }).rank!
    expect(rank('a')).toBeGreaterThan(100)
    expect(rank('b')).toBeGreaterThan(rank('a'))
  })
  it('落回自己的区、位置没变 = 没有改动（null）', () => {
    const v = world(mk('a', { do_on: TODAY, rank: 1 }), mk('b', { do_on: TODAY, rank: 2 }))
    expect(planGroupDrop(v, ['a', 'b'], { zone: zone('today', TODAY, ['a', 'b']), overId: null, place: 'after' })).toBeNull()
  })
  it('产出的每一条 patch，单条规则下都等价：整组计划 = 逐条 planDrop 的接力', () => {
    const v = world(mk('a', { rank: 1 }), mk('b', { rank: 2 }), mk('t', { do_on: TODAY, rank: 5 }))
    const g = planGroupDrop(v, ['a', 'b'], { zone: zone('today', TODAY, ['t']), overId: 't', place: 'before' })!
    const first = planDrop(v, 'a', { zone: zone('today', TODAY, ['t']), overId: 't', place: 'before' })!
    expect(patchOf(g, 'a')).toEqual(first.items.find((i) => i.id === 'a')!.patch)
  })
})

describe('planGroupDrop：边界', () => {
  it('全景的主题区不支持整组（换主题要带下游链，那是另一套语义）→ null', () => {
    const v = world(mk('a'), mk('b'))
    expect(planGroupDrop(v, ['a', 'b'], { zone: zone('thread', null, [], { group: 'p' }), overId: null, place: 'after' })).toBeNull()
  })
  it('逾期 / 只读区不是落点 → null；空组 / 找不到的 id → null', () => {
    const v = world(mk('a'))
    expect(planGroupDrop(v, ['a'], { zone: zone('overdue', null), overId: null, place: 'after' })).toBeNull()
    expect(planGroupDrop(v, [], { zone: zone('today', TODAY), overId: null, place: 'after' })).toBeNull()
    expect(planGroupDrop(v, ['nope'], { zone: zone('today', TODAY), overId: null, place: 'after' })).toBeNull()
  })
})

describe('acceptsGroup：整组要每一条都收', () => {
  const src = zone('today', TODAY, [], { group: 'p' })
  it('过去的日子只收已完成的：组里有一条未完成 → 整组不收；全是已完成 → 收', () => {
    const past = zone('day', '2026-12-10')
    expect(acceptsGroup([{ status: 'done' }, { status: 'todo' }], past, src, TODAY)).toBe(false)
    expect(acceptsGroup([{ status: 'done' }, { status: 'done' }], past, src, TODAY)).toBe(true)
  })
  it('收件箱不收已完成的：整组里有一条 done 就不收；todo / doing / blocked 都收', () => {
    expect(acceptsGroup([{ status: 'todo' }, { status: 'done' }], zone('inbox', null), src, TODAY)).toBe(false)
    expect(acceptsGroup([{ status: 'todo' }, { status: 'doing' }, { status: 'blocked' }], zone('inbox', null), src, TODAY)).toBe(true)
  })
  it('同一个 widget 里不同分组之间不能互拖（和单条一样）；空组不收', () => {
    expect(acceptsGroup([{ status: 'todo' }], zone('today', TODAY, [], { group: 'q' }), src, TODAY)).toBe(false)
    expect(acceptsGroup([{ status: 'todo' }], zone('today', TODAY, [], { group: 'p' }), src, TODAY)).toBe(true)
    expect(acceptsGroup([], zone('day', '2026-12-17'), src, TODAY)).toBe(false)
  })
})

describe('describeGroupMove：一条 toast 说清楚', () => {
  it('排期：「KaiSpan 2 条 · 排期 — → 12/17」（原来都没排期时说一个值，不一致说「多个日期」）', () => {
    const v = world(mk('a'), mk('b'))
    const items = [
      { id: 'a', patch: { do_on: '2026-12-17' } },
      { id: 'b', patch: { do_on: '2026-12-17' } },
    ]
    const s = describeGroupMove(v, 'KaiSpan', ['a', 'b'], items)
    expect(s).toMatch(/^KaiSpan 2 条 · 排期 .+ → 12\/17/)
    const v2 = world(mk('a', { do_on: TODAY }), mk('b', { do_on: '2026-12-15' }))
    expect(describeGroupMove(v2, 'X', ['a', 'b'], items)).toContain('多个日期')
  })
  it('只换了顺序：说「调整了顺序」；只改状态说状态', () => {
    const v = world(mk('a'), mk('b'))
    expect(describeGroupMove(v, 'X', ['a', 'b'], [{ id: 'a', patch: { rank: 5 } }])).toBe('X 2 条 · 调整了顺序')
    expect(describeGroupMove(v, 'X', ['a', 'b'], [{ id: 'a', patch: { status: 'todo' } }])).toMatch(/状态/)
  })
})
