/* 全景：分区、顶层项、隐藏主题、新建 rank；换主题的级联；排布层是纯数据。 */
import { TaskSchema, ThreadSchema } from '@itinerary/schema/browser'
import { describe, expect, it } from 'vitest'
import { acceptsTask, planDrop, zoneId, type ZoneSpec } from './dnd'
import { gridLayout, type PanoLayout } from './panoLayout'
import { isTopLevel, kidsOf, nextNewRank, openKidsOf, panoramaZones } from './panorama'
import { ctxFor, UNCAT } from './queries'
import { threadMovePlan } from './threadMove'
import type { Task, Thread } from './types'
import { buildView } from './view'

const mk = (id: string, o: Partial<Task> = {}): Task => TaskSchema.parse({ id, title: id, status: 'todo', ...o })
const th = (id: string, state: 'active' | 'hidden' = 'active'): Thread => ThreadSchema.parse({ id, title: id, domain: 'work', color: '#2563eb', state })
const q = (o = {}) => ({ ...ctxFor({ today: '2026-12-14', showHidden: false, globalThread: null }), ...o })

describe('全景分区', () => {
  const v = buildView(
    [
      mk('a', { thread: 'k', rank: 2 }),
      mk('a0', { thread: 'k', rank: 1 }),
      mk('a1', { thread: 'k', parent: 'a', rank: 1 }),
      mk('a1x', { thread: 'k', parent: 'a1' }),
      mk('i', { thread: 'k' }), // 没排期（工作台的「收件箱」里）：和别的任务一样在这一区里
      mk('d', { thread: 'k', status: 'dropped' }),
      mk('u'), // 无主题
      mk('h', { thread: 'hid' }),
      mk('orph', { thread: 'k', parent: 'gone', rank: 9 }), // 父项不存在：升格为顶层，不能凭空消失
      mk('ghost', { thread: 'nope' }), // 指向不存在的主题：落未分类
    ],
    [],
    [th('k'), th('hid', 'hidden'), th('empty')],
  )
  it('每个主题一区，未分类固定最后（含空的主题区）；隐藏的默认不出现', () => {
    expect(panoramaZones(v, q()).map((z) => z.key)).toEqual(['k', 'empty', UNCAT])
  })
  it('显示已隐藏 → 隐藏区排在活跃主题之后、未分类之前，且不给新建入口', () => {
    const zs = panoramaZones(v, q({ showHidden: true }))
    expect(zs.map((z) => z.key)).toEqual(['k', 'empty', 'hid', UNCAT])
    expect(zs.find((z) => z.key === 'hid')).toMatchObject({ hidden: true, canCreate: false })
    expect(zs.filter((z) => z.key !== 'hid').every((z) => z.canCreate)).toBe(true)
  })
  it('区内只有顶层项、按 rank；子项、已删都不在顶层；没排期的（收件箱里的）和别的任务一样在，没有特殊对待', () => {
    const k = panoramaZones(v, q()).find((z) => z.key === 'k')!
    expect(k.top.map((t) => t.id)).toEqual(['i', 'a0', 'a', 'orph'])
    expect(k).not.toHaveProperty('inboxCount')
    expect(k.openCount).toBe(4)
    expect(k.subCount).toBe(2) // a1 + a1x 两层都数在「信息数字」里，但不做汇总
  })
  it('未分类 = thread 为空，或指向不存在主题的', () => {
    expect(panoramaZones(v, q()).find((z) => z.key === UNCAT)!.top.map((t) => t.id).sort()).toEqual(['ghost', 'u'])
    expect(panoramaZones(v, q()).find((z) => z.key === 'empty')!.top).toEqual([])
  })
  it('全局主题筛选只留那一区', () => {
    expect(panoramaZones(v, q({ globalThread: 'k' })).map((z) => z.key)).toEqual(['k'])
  })
  it('isTopLevel / kidsOf：直接子项，已删的不算', () => {
    expect(isTopLevel(v, v.taskById.get('a1')!)).toBe(false)
    expect(kidsOf(v, 'a').map((t) => t.id)).toEqual(['a1'])
  })
  it('新建项的 rank 比 do_on 空这一整组里任何任务都大——不与别处并列（并列会让服务端把整组重编号、改写无关文件）', () => {
    // 组里最大的是 orph(9)；收件箱、别的主题、子项共用这一组，所以只看本区会撞车
    expect(nextNewRank(v)).toBe(10)
    expect(nextNewRank(buildView([], [], []))).toBe(1)
    const withDay = buildView([mk('x', { rank: 3 }), mk('y', { rank: 50, do_on: '2026-12-16' })], [], [])
    expect(nextNewRank(withDay)).toBe(4) // 有日期的在别的组，不算
    expect(nextNewRank(buildView([mk('f', { rank: 1024.5 })], [], []))).toBe(1025)
  })
})

describe('拖到别的主题区 = 换主题，整条下游链一起走', () => {
  // p → c1 → g（三层）；p → c2（已经在目标主题）；x 无关
  const v = buildView(
    [
      mk('p', { thread: 'a', status: 'doing', do_on: '2026-12-16', rank: 7 }),
      mk('c1', { thread: 'a', parent: 'p' }),
      mk('g', { thread: 'a', parent: 'c1', status: 'done' }),
      mk('c2', { thread: 'b', parent: 'p' }),
      mk('x', { thread: 'a' }),
    ],
    [],
    [th('a'), th('b')],
  )
  const zone = (group: string | null): ZoneSpec => ({ kind: 'thread', doOn: null, scope: 's', group })
  it('父项 + 所有后代的 thread 都变；已经在目标主题的不写；只写 thread，不碰 status / do_on / rank', () => {
    const plan = planDrop(v, 'p', { zone: zone('b'), overId: null, place: 'after' })!
    expect(plan.items.map((i) => i.id)).toEqual(['p', 'c1', 'g'])
    for (const i of plan.items) expect(i.patch).toEqual({ thread: 'b' })
    expect(plan.label).toContain('含 2 条子项')
  })
  it('拖到未分类 → thread: null', () => {
    const plan = planDrop(v, 'p', { zone: zone(null), overId: null, place: 'after' })!
    expect(plan.items.map((i) => i.patch)).toEqual([{ thread: null }, { thread: null }, { thread: null }, { thread: null }])
    expect(plan.items.map((i) => i.id)).toEqual(['p', 'c1', 'c2', 'g']) // 下游链按 BFS 发现顺序
  })
  it('落回原主题 = 没有改动（不把散落在别处的子项再拉回来）', () => {
    expect(planDrop(v, 'p', { zone: zone('a'), overId: null, place: 'after' })).toBeNull()
  })
  it('数据里有环也不会死循环（schema 的 descendantsOf 有 seen）', () => {
    const cyc = buildView([mk('m', { parent: 'n', thread: 'a' }), mk('n', { parent: 'm', thread: 'a' })], [], [th('a'), th('b')])
    expect(threadMovePlan(cyc, 'm', 'b')!.items.map((i) => i.id).sort()).toEqual(['m', 'n'])
  })
  it('thread 区收任何状态（含 done / doing），不收 dropped；zoneId 区分 group=null 与没分组', () => {
    for (const s of ['todo', 'doing', 'blocked', 'done'] as const) expect(acceptsTask({ status: s }, zone('b'), null, '2026-12-14')).toBe(true)
    expect(acceptsTask({ status: 'dropped' }, zone('b'), null, '2026-12-14')).toBe(false)
    expect(zoneId(zone(null))).not.toBe(zoneId({ kind: 'thread', doOn: null, scope: 's' }))
  })
})

describe('挂历落点的限制', () => {
  const day = (doOn: string, kind: 'day' | 'float' = 'day'): ZoneSpec => ({ kind, doOn, scope: 's' })
  it('已结束的周的横带不收未完成项（放进去立刻逾期），收已完成的', () => {
    expect(acceptsTask({ status: 'todo' }, day('2026-W49', 'float'), null, '2026-12-14')).toBe(false)
    expect(acceptsTask({ status: 'done' }, day('2026-W49', 'float'), null, '2026-12-14')).toBe(true)
    expect(acceptsTask({ status: 'todo' }, day('2026-W51', 'float'), null, '2026-12-14')).toBe(true) // 本周
    expect(acceptsTask({ status: 'todo' }, day('2026-W52', 'float'), null, '2026-12-14')).toBe(true)
  })
  it('过去的日子只收已完成的；今天和将来都收', () => {
    expect(acceptsTask({ status: 'todo' }, day('2026-12-13'), null, '2026-12-14')).toBe(false)
    expect(acceptsTask({ status: 'todo' }, day('2026-12-14'), null, '2026-12-14')).toBe(true)
  })
  it('日期型 → 日期型（改期）只写 do_on；→ 周型横带（降精度）只写 do_on；rank 不动（横带不是排序区）', () => {
    const v = buildView([mk('t', { do_on: '2026-12-16', rank: 5 })], [], [])
    expect(planDrop(v, 't', { zone: { ...day('2026-12-18'), ids: [] }, overId: null, place: 'after' })!.items).toEqual([{ id: 't', patch: { do_on: '2026-12-18' } }])
    expect(planDrop(v, 't', { zone: { ...day('2026-W51', 'float'), ids: [] }, overId: null, place: 'after' })!.items).toEqual([{ id: 't', patch: { do_on: '2026-W51' } }])
  })
})

describe('全景的排布层（怎么排 ≠ 排什么）', () => {
  const v = buildView([mk('a', { thread: 'k' })], [], [th('k')])
  const zones = panoramaZones(v, q())
  it('网格算法：输出纯数据（容器样式 + 每区一个 cell，顺序 = 区顺序），不含任何 x / y', () => {
    const a = gridLayout.arrange(zones)
    expect(a.cells.map((c) => c.zone.key)).toEqual(['k', UNCAT])
    const styleKeys = [...Object.keys(a.containerStyle ?? {}), ...a.cells.flatMap((c) => Object.keys(c.style ?? {}))]
    expect(styleKeys.filter((k) => ['left', 'top', 'x', 'y', 'position'].includes(k))).toEqual([])
  })
  it('换算法只需要实现 PanoLayout：例如绝对定位的（力导向会产出这种）——算出来的位置不进任何实体', () => {
    const scatter: PanoLayout = {
      id: 'scatter',
      label: '散点',
      arrange: (zs) => ({ containerStyle: { position: 'relative', height: 400 }, cells: zs.map((zone, i) => ({ zone, style: { position: 'absolute', left: i * 120, top: 0 } })) }),
    }
    expect(scatter.arrange(zones).cells[1].style).toEqual({ position: 'absolute', left: 120, top: 0 })
    expect(v.tasks.every((t) => !('x' in t) && !('y' in t))).toBe(true)
  })
})

describe('openKidsOf：勾完成前要拦的未完成直接子项（工作台和全景共用）', () => {
  const v = buildView(
    [mk('p'), mk('k1', { parent: 'p' }), mk('k2', { parent: 'p', status: 'doing' }), mk('kd', { parent: 'p', status: 'done' }), mk('kx', { parent: 'p', status: 'dropped' }), mk('g', { parent: 'k1' }), mk('leaf')],
    [],
    [],
  )
  it('只数直接的、没完成的、没删的；孙项不跨层汇总', () => {
    expect(openKidsOf(v, 'p').map((t) => t.id).sort()).toEqual(['k1', 'k2'])
  })
  it('没有子项 / 子项全完成 → 空（调用方据此不弹窗）', () => {
    expect(openKidsOf(v, 'leaf')).toEqual([])
    expect(openKidsOf(buildView([mk('p'), mk('d', { parent: 'p', status: 'done' })], [], []), 'p')).toEqual([])
  })
})
