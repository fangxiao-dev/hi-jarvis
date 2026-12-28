/* 拖拽语义（planDrop / acceptsTask）。纯函数，不需要 DOM、不需要 dnd-kit。 */
import { TaskSchema } from '@itinerary/schema/browser'
import { describe, expect, it } from 'vitest'
import { acceptsTask, pastRejection, planDrop, type ZoneSpec } from './dnd'
import type { Task } from './types'
import { buildView } from './view'

const TODAY = '2026-12-14'
const mk = (id: string, o: Partial<Task> = {}): Task => TaskSchema.parse({ id, title: id.toUpperCase(), status: 'todo', ...o })
const world = (...tasks: Task[]) => buildView(tasks, [], [])
const zone = (kind: ZoneSpec['kind'], doOn: string | null, ids: string[] = [], extra: Partial<ZoneSpec> = {}): ZoneSpec => ({ kind, doOn, scope: 'w', ids, ...extra })
const patchOf = (p: ReturnType<typeof planDrop>, id: string) => p?.items.find((i) => i.id === id)?.patch

describe('planDrop：跨区（改 do_on / status）', () => {
  it('收件箱 → 今日：只写 do_on（和 rank）——status 本来就是 todo，不再有「分诊」这一步', () => {
    const v = world(mk('a', { rank: 0 }), mk('t', { do_on: TODAY, rank: 1 }))
    const p = planDrop(v, 'a', { zone: zone('today', TODAY, ['t']), overId: 't', place: 'after' })
    expect(patchOf(p, 'a')).toEqual({ do_on: TODAY, rank: 1 + 1024 })
  })

  it('收件箱 → 今日：当前 rank 已经把它排在落点上 → 不写 rank（撤销也就不必把 rank 写回）', () => {
    const v = world(mk('t', { do_on: TODAY, rank: 1024 }), mk('a', { rank: 1024 }))
    // a 与 t 并列，快照顺序 t 在前：放在 t 后面 = 本来就在那
    const p = planDrop(v, 'a', { zone: zone('today', TODAY, ['t']), overId: 't', place: 'after' })
    expect(patchOf(p, 'a')).toEqual({ do_on: TODAY })
  })

  it('收件箱区内换顺序：只改 rank，不写 do_on、不写 status', () => {
    const v = world(mk('a', { rank: 9 }), mk('s', { rank: 7 }))
    const p = planDrop(v, 'a', { zone: zone('inbox', null, ['s']), overId: 's', place: 'before' })
    expect(patchOf(p, 'a')).toEqual({ rank: 7 - 1024 })
  })

  it('今日 → 收件箱：清空 do_on，doing / blocked 也写成 todo（从日程退回 = 先放着）', () => {
    const v = world(mk('a', { status: 'doing', do_on: TODAY }), mk('b', { status: 'blocked', do_on: TODAY }), mk('c', { do_on: TODAY }), mk('s', { rank: 3 }))
    for (const [id, status] of [['a', 'todo'], ['b', 'todo']] as const) {
      const p = planDrop(v, id, { zone: zone('inbox', null, ['s']), overId: 's', place: 'after' })
      expect(patchOf(p, id)).toMatchObject({ do_on: null, status })
    }
    // 本来就是 todo 的：不多写一个 status
    expect(patchOf(planDrop(v, 'c', { zone: zone('inbox', null, ['s']), overId: 's', place: 'after' }), 'c')).not.toHaveProperty('status')
  })

  it('收件箱区内排序：blocked / doing 换顺序时 status 不被抹成 todo', () => {
    const v = world(mk('a', { status: 'blocked', rank: 9 }), mk('b', { status: 'doing', rank: 8 }), mk('s', { rank: 3 }))
    for (const id of ['a', 'b']) {
      const p = planDrop(v, id, { zone: zone('inbox', null, ['s']), overId: 's', place: 'before' })
      expect(patchOf(p, id)).toHaveProperty('rank')
      expect(patchOf(p, id)).not.toHaveProperty('status')
      expect(patchOf(p, id)).not.toHaveProperty('do_on')
    }
  })

  it('逾期 → 今日：do_on 改成今天（= 「放今天」），逾期项只在被拖时才改数据', () => {
    const v = world(mk('o', { do_on: '2026-12-10', rank: 9 }))
    const p = planDrop(v, 'o', { zone: zone('today', TODAY, []), overId: null, place: 'after' })
    expect(patchOf(p, 'o')).toMatchObject({ do_on: TODAY })
    expect(v.taskById.get('o')!.do_on).toBe('2026-12-10') // 规划本身不改任何东西
  })

  it('今日 → 本周浮动 = 周型 do_on（降精度）；→ 某天 = 日期', () => {
    const v = world(mk('a', { do_on: TODAY }))
    expect(patchOf(planDrop(v, 'a', { zone: zone('float', '2026-W51'), overId: null, place: 'after' }), 'a')).toMatchObject({ do_on: '2026-W51' })
    expect(patchOf(planDrop(v, 'a', { zone: zone('day', '2026-12-16'), overId: null, place: 'after' }), 'a')).toMatchObject({ do_on: '2026-12-16' })
  })

  it('完成的任务拖到别处：status 保持 done（不悄悄重开）', () => {
    const v = world(mk('a', { status: 'done', do_on: TODAY }))
    const p = planDrop(v, 'a', { zone: zone('day', '2026-12-16'), overId: null, place: 'after' })
    expect(patchOf(p, 'a')).toEqual({ do_on: '2026-12-16' })
  })
})

describe('planDrop：组内排序（只改 rank）', () => {
  const v = world(mk('a', { do_on: TODAY, rank: 100 }), mk('b', { do_on: TODAY, rank: 200 }), mk('c', { do_on: TODAY, rank: 300 }))
  const z = zone('today', TODAY, ['a', 'b', 'c'])

  it('放到某张之前 / 之后 = 取两邻居的中点，别的字段不动', () => {
    expect(planDrop(v, 'c', { zone: z, overId: 'b', place: 'before' })!.items).toEqual([{ id: 'c', patch: { rank: 150 } }])
    expect(planDrop(v, 'a', { zone: z, overId: 'c', place: 'after' })!.items).toEqual([{ id: 'a', patch: { rank: 300 + 1024 } }])
    expect(planDrop(v, 'c', { zone: z, overId: 'a', place: 'before' })!.items).toEqual([{ id: 'c', patch: { rank: 100 - 1024 } }])
  })

  it('放回原位 = 不是写入', () => {
    expect(planDrop(v, 'b', { zone: z, overId: 'c', place: 'before' })).toBeNull()
    expect(planDrop(v, 'b', { zone: z, overId: 'a', place: 'after' })).toBeNull()
  })

  it('邻居是「屏幕上相邻的两张」，不是组里 rank 相邻的：被筛选 / 分组藏起来的夹在中间也不影响', () => {
    // 组里还有 h（别的主题，没显示），rank 夹在 a 和 b 之间；屏幕上 a、b 是相邻的
    const v2 = world(mk('a', { do_on: TODAY, rank: 100 }), mk('h', { do_on: TODAY, rank: 150 }), mk('b', { do_on: TODAY, rank: 200 }), mk('c', { do_on: TODAY, rank: 300 }))
    const p = planDrop(v2, 'c', { zone: zone('today', TODAY, ['a', 'b', 'c']), overId: 'b', place: 'before' })
    // 夹在 a(100) 与 b(200) 之间（屏幕上就是这两张相邻）；中点 150 恰好是看不见的 h 的 rank，所以挪开一点
    const r = patchOf(p, 'c')!.rank as number
    expect(p!.items).toHaveLength(1)
    expect(r).toBeGreaterThan(100)
    expect(r).toBeLessThan(200)
    expect(r).not.toBe(150)
  })

  it('邻居 rank 并列（新建任务默认 rank 0）：前端把这个区重新均匀编号，只改 rank，顺序是拖出来的那个', () => {
    const t = world(mk('a'), mk('b'), mk('c'))
    // c 放进 a、b 之间，而 a、b 的 rank 都是 0：中点放不下
    const p = planDrop(t, 'c', { zone: zone('inbox', null, ['a', 'b', 'c']), overId: 'b', place: 'before' })!
    expect(p.label).toMatch(/重新编号/)
    expect(p.items.every((i) => Object.keys(i.patch).join() === 'rank')).toBe(true)
    const rank = new Map(p.items.map((i) => [i.id, i.patch.rank as number]))
    expect([...rank.keys()].sort()).toEqual(['a', 'b', 'c'])
    expect(rank.get('a')!).toBeLessThan(rank.get('c')!)
    expect(rank.get('c')!).toBeLessThan(rank.get('b')!)
  })

  it('中点正好撞上一个看不见的任务的 rank（do_on 空组里别的主题 / 折叠的子项）：挪开，别触发服务端整组重编号', () => {
    // 收件箱里 s1=2048；同一个 do_on 空组里还有一张被筛选藏起来的 i=3072。把 x 放在 s1 后面 = 2048+1024=3072，与 i 撞车
    const v = world(mk('s1', { rank: 2048 }), mk('i', { thread: 'other', rank: 3072 }), mk('x', { do_on: TODAY, rank: 5 }))
    const p = planDrop(v, 'x', { zone: zone('inbox', null, ['s1']), overId: 's1', place: 'after' })!
    const r = patchOf(p, 'x')!.rank as number
    expect(r).toBeGreaterThan(2048)
    expect(Math.abs(r - 3072)).toBeGreaterThan(1) // 不与 i 并列、也不贴着 i
  })

  it('重编号编的是整个 do_on 组（含屏幕上看不见的）：只编这个区会撞出 1024 的倍数相同，服务端又会再编一遍', () => {
    const t = world(mk('a'), mk('b'), mk('c'), mk('s1', { rank: 1024 }), mk('s2', { rank: 1024 }))
    const p = planDrop(t, 'c', { zone: zone('inbox', null, ['a', 'b', 'c']), overId: 'b', place: 'before' })!
    const ranks = p.items.map((i) => i.patch.rank as number)
    expect(p.items.map((i) => i.id).sort()).toEqual(['a', 'b', 'c', 's1', 's2'])
    expect(new Set(ranks).size).toBe(ranks.length) // 全组两两不同
  })
})

describe('acceptsTask：哪些落点收', () => {
  const src = zone('overdue', null, [])
  it('收件箱收 todo / doing / blocked（不再有「分诊过的不退回」）；不收已完成；dropped 谁都不收', () => {
    for (const status of ['todo', 'doing', 'blocked'] as const) expect(acceptsTask({ status }, zone('inbox', null), src, TODAY)).toBe(true)
    expect(acceptsTask({ status: 'done' }, zone('inbox', null), src, TODAY)).toBe(false)
    expect(acceptsTask({ status: 'dropped' }, zone('inbox', null), src, TODAY)).toBe(false)
    expect(acceptsTask({ status: 'dropped' }, zone('today', TODAY), src, TODAY)).toBe(false)
  })
  it('过去的日子：未完成的不收（会立刻变逾期）；已完成的收', () => {
    expect(acceptsTask({ status: 'todo' }, zone('day', '2026-12-13'), src, TODAY)).toBe(false)
    expect(acceptsTask({ status: 'done' }, zone('day', '2026-12-13'), src, TODAY)).toBe(true)
    expect(acceptsTask({ status: 'todo' }, zone('day', TODAY), src, TODAY)).toBe(true)
  })
  it('pastRejection：拒绝带原因（挂历要告诉用户为什么）；和 acceptsTask 同一条规则；已完成的 / 今天以后的 / 非日期区不拒', () => {
    expect(pastRejection({ status: 'todo' }, zone('day', '2026-12-13'), TODAY)).toMatch(/过去的日子/)
    expect(pastRejection({ status: 'doing' }, zone('float', '2026-W50'), TODAY)).toMatch(/已结束的周/) // 2026-W50 = 12/07–12/13，TODAY 12/14 已过
    expect(pastRejection({ status: 'todo' }, zone('float', '2026-W51'), TODAY)).toBeNull() // 本周：还没结束
    expect(pastRejection({ status: 'done' }, zone('day', '2026-12-13'), TODAY)).toBeNull()
    expect(pastRejection({ status: 'todo' }, zone('day', TODAY), TODAY)).toBeNull()
    expect(pastRejection({ status: 'todo' }, zone('inbox', null), TODAY)).toBeNull()
    for (const [d, w] of [['2026-12-13', 'day'], ['2026-W50', 'float'], [TODAY, 'day']] as const)
      expect(acceptsTask({ status: 'todo' }, zone(w, d), src, TODAY)).toBe(pastRejection({ status: 'todo' }, zone(w, d), TODAY) === null)
  })
  it('逾期区 / 只读列表本身不是落点', () => {
    expect(acceptsTask({ status: 'todo' }, zone('overdue', null), null, TODAY)).toBe(false)
    expect(acceptsTask({ status: 'todo' }, zone('static', null), null, TODAY)).toBe(false)
  })
  it('分组 widget 里：同一个区的不同组之间不能互拖；别的 widget 来的可以', () => {
    const a = zone('today', TODAY, [], { group: 'product' })
    expect(acceptsTask({ status: 'todo' }, zone('today', TODAY, [], { group: 'life' }), a, TODAY)).toBe(false)
    expect(acceptsTask({ status: 'todo' }, zone('today', TODAY, [], { group: 'product' }), a, TODAY)).toBe(true)
    expect(acceptsTask({ status: 'todo' }, zone('today', TODAY, [], { group: 'life', scope: 'other' }), a, TODAY)).toBe(true)
  })
})

describe('逾期 → 本周浮动 / 某一天 / 下周：三条落点都收，归属算对', () => {
  // TODAY = 周一 12/14（W51）。逾期项 do_on 在上周。逾期区是「只能拖出」的源头区（kind overdue），本周卡片里的三个落点各是一个区。
  const OVERDUE = zone('overdue', null, [], { scope: 'overdue-widget' })
  const v = world(mk('o', { do_on: '2026-12-08', rank: 9 }), mk('w', { do_on: '2026-W51', rank: 5 }), mk('th', { do_on: '2026-12-17', rank: 5 }))
  const week = (kind: ZoneSpec['kind'], doOn: string, ids: string[] = []) => zone(kind, doOn, ids, { scope: 'week-widget' })
  const o = v.taskById.get('o')!

  it('三个落点都接受逾期的任务（不是 droppable 没收，也不是被「过去」规则拒绝：落点是本周 / 以后的日子）', () => {
    expect(acceptsTask(o, week('float', '2026-W51'), OVERDUE, TODAY)).toBe(true) // 本周浮动池
    expect(acceptsTask(o, week('day', '2026-12-17'), OVERDUE, TODAY)).toBe(true) // 周四
    expect(acceptsTask(o, week('float', '2026-W52'), OVERDUE, TODAY)).toBe(true) // 下周（浮动）
  })
  it('→ 本周浮动池：do_on = 本周（周型），不定哪天', () => {
    const p = planDrop(v, 'o', { zone: week('float', '2026-W51', ['w']), overId: 'w', place: 'after' })
    expect(patchOf(p, 'o')).toMatchObject({ do_on: '2026-W51' })
  })
  it('→ 某一天（含展开后的空日）：do_on = 那一天；落在已有任务前 / 空日里都一样', () => {
    expect(patchOf(planDrop(v, 'o', { zone: week('day', '2026-12-17', ['th']), overId: 'th', place: 'before' }), 'o')).toMatchObject({ do_on: '2026-12-17' })
    expect(patchOf(planDrop(v, 'o', { zone: week('day', '2026-12-18', []), overId: null, place: 'after' }), 'o')).toMatchObject({ do_on: '2026-12-18' })
  })
  it('→ 下周折叠区：do_on = 下周（周型）', () => {
    expect(patchOf(planDrop(v, 'o', { zone: week('float', '2026-W52', []), overId: null, place: 'after' }), 'o')).toMatchObject({ do_on: '2026-W52' })
  })
  it('规划本身不改数据：逾期项的 do_on 在落下之前一个字节都没动', () => {
    planDrop(v, 'o', { zone: week('float', '2026-W52', []), overId: null, place: 'after' })
    expect(v.taskById.get('o')!.do_on).toBe('2026-12-08')
  })
  it('已结束的周 / 过去的日子仍然不收未完成的（放进去会立刻逾期）——这条规则没被放宽', () => {
    expect(acceptsTask(o, week('float', '2026-W50'), OVERDUE, TODAY)).toBe(false)
    expect(acceptsTask(o, week('day', '2026-12-13'), OVERDUE, TODAY)).toBe(false)
  })
})
