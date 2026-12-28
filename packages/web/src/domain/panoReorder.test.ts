/*
 * 全景整个主题区拖到另一个主题区前 / 后 = 换主题次序。
 * 钉住：和工作台抓分组头是**同一套**（同一个 planThreadMove、同一个 DndLayer 分支、一个 commit）；未分类 / 隐藏的没有把手也不是落点；
 * 全景里换完，工作台的分组顺序跟着变（一个主题只有一个次序，不存全景自己的视图参数）。
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { TaskSchema, ThreadSchema } from '@itinerary/schema/browser'
import { describe, expect, it } from 'vitest'
import { canReorderGroups, canReorderThreadZones, type ZoneSpec } from './dnd'
import { groupTasks } from './dims'
import { panoramaZones } from './panorama'
import { ctxFor } from './queries'
import { planThreadMove } from './threadOrder'
import type { Task, Thread } from './types'
import { buildView } from './view'

const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8')
const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
const mk = (id: string, o: Partial<Task> = {}): Task => TaskSchema.parse({ id, title: id, status: 'todo', ...o })
const th = (id: string, o = {}): Thread => ThreadSchema.parse({ id, title: id, domain: 'work', color: '#2563eb', state: 'active', ...o })
const zone = (group: string | null, o: Partial<ZoneSpec> = {}): ZoneSpec => ({ kind: 'thread', doOn: null, scope: 'pano', group, ...o }) as ZoneSpec

describe('canReorderThreadZones：哪里是换序的落点', () => {
  it('另一个真主题区、同一个全景 = 可以', () => expect(canReorderThreadZones(zone('a'), zone('b'))).toBe(true))
  it('自己 = 不行', () => expect(canReorderThreadZones(zone('a'), zone('a'))).toBe(false))
  it('未分类（group = null）既不能挪也不能当落点——永远最后', () => {
    expect(canReorderThreadZones(zone(null), zone('b'))).toBe(false)
    expect(canReorderThreadZones(zone('a'), zone(null))).toBe(false)
  })
  it('别的全景实例（scope 不同）/ 不是主题区（工作台的今日区）= 不行', () => {
    expect(canReorderThreadZones(zone('a'), zone('b', { scope: 'other' }))).toBe(false)
    expect(canReorderThreadZones(zone('a'), { kind: 'today', doOn: '2026-12-16', scope: 'pano', group: 'b' } as ZoneSpec)).toBe(false)
  })
  it('不放宽工作台那套：工作台的分组换序（canReorderGroups）仍然不认 thread 区；单条卡片跨分组仍由 acceptsTask 拒（本轮没动 acceptsTask）', () => {
    expect(canReorderGroups(zone('a'), zone('b'))).toBe(false)
    expect(canReorderGroups({ kind: 'today', doOn: '2026-12-16', scope: 's', group: 'a' } as ZoneSpec, { kind: 'today', doOn: '2026-12-16', scope: 's', group: 'b' } as ZoneSpec)).toBe(true)
  })
})

describe('同一个次序：全景换序 → 工作台的分组顺序跟着变', () => {
  const threads = [th('chores'), th('kaispan'), th('life')]
  const tasks = [mk('t1', { thread: 'chores', do_on: '2026-12-16' }), mk('t2', { thread: 'kaispan', do_on: '2026-12-16' }), mk('t3', { thread: 'life', do_on: '2026-12-16' })]
  const v0 = buildView(tasks, [], threads)
  const q = ctxFor({ today: '2026-12-16', showHidden: false, globalThread: null })
  const panoKeys = (v: typeof v0) => panoramaZones(v, q).map((z) => z.key)
  const wbKeys = (v: typeof v0) => groupTasks(v.tasks, v, 'thread')!.map((g) => g.key)

  it('全景里把 life 拖到 chores 前面：用的是工作台同一个 planThreadMove(v.threads, …)；写完重建视图，全景和工作台次序一致', () => {
    expect(panoKeys(v0)).toEqual(['chores', 'kaispan', 'life', '__uncat__'].filter((k) => k !== '__uncat__').concat(panoKeys(v0).slice(3)))
    const writes = planThreadMove(v0.threads, 'life', 'chores', 'before')!
    expect(writes.length).toBeGreaterThan(0)
    const v1 = buildView(tasks, [], threads.map((t) => ({ ...t, ...(writes.find((w) => w.id === t.id) ? { rank: writes.find((w) => w.id === t.id)!.rank } : {}) })))
    expect(panoKeys(v1).slice(0, 3)).toEqual(['life', 'chores', 'kaispan'])
    expect(wbKeys(v1)).toEqual(['life', 'chores', 'kaispan'])
  })
  it('只写主题的 rank：每条写入的 patch 只有 rank；不碰任何任务', () => {
    const writes = planThreadMove(v0.threads, 'life', 'chores', 'before')!
    for (const w of writes) {
      expect(v0.threadById.has(w.id)).toBe(true)
      expect(v0.taskById.has(w.id)).toBe(false)
    }
  })
  it('挪完顺序没变（挪到自己原来的位置）= null，不写', () => {
    expect(planThreadMove(v0.threads, 'chores', 'kaispan', 'before')).toBeNull()
  })
})

describe('接线：全景和工作台走同一个落点分支、同一个 commit', () => {
  const layer = strip(read('../components/dnd/DndLayer.tsx'))
  const pano = strip(read('../views/PanoramaView.tsx'))
  it('DndLayer：onDragEnd 里 (groupIds || threadHead) 共用同一个 reorder 分支，一次 planThreadMove、一次 commit、compact（不开抽屉）、label 用 describeGroupReorder', () => {
    expect(layer).toContain('if ((a.groupIds || a.threadHead) && r.zone && r.reorder)')
    expect(layer.match(/planThreadMove\(/g)).toHaveLength(1)
    expect(layer).toContain('const from = a.threadHead?.id ?? a.zone.group')
    expect(layer).toMatch(/commit\(\{ items: writes\.map\(\(w\) => \(\{ id: w\.id, patch: \{ rank: w\.rank \} \}\)\), label: describeGroupReorder\(v, from, to, r\.place\), compact: true \}\)/)
  })
  it('抓主题区头时，只有「另一个真主题区（非隐藏）」是落点；条目 / 翻周按钮 / 空日都不是', () => {
    expect(layer).toContain('if (a.threadHead) return d.type === \'zone\' && threadZoneTarget(a, d.zone)')
    expect(layer).toContain('canReorderThreadZones(a.zone, zone)')
    expect(layer).toContain("threadById.get(zone.group as string)?.state !== 'hidden'")
  })
  it('未分类和隐藏的主题：不给拖动把手（画普通 <header>），名字也不是 EditableText（未分类）', () => {
    expect(pano).toContain('zone.thread && !zone.hidden ?')
    expect(pano).toMatch(/<DraggableThreadHead thread=\{zone\.thread\} zone=\{spec\}/)
    expect(pano).toMatch(/\) : \(\s*title\s*\)\}/) // 未分类：名字只是文字
    expect(pano.match(/<EditableText/g)).toHaveLength(1)
    expect(pano).toContain('zone.thread ? (')
  })
  it('没有为全景另存次序：不读不写 workspace / localStorage，不出现 panoOrder / viewOrder', () => {
    for (const f of ['../views/PanoramaView.tsx', '../components/dnd/DraggableThreadHead.tsx', '../domain/threadRename.ts']) expect(strip(read(f)), f).not.toMatch(/localStorage|panoOrder|viewOrder|putWorkspace|workspace/)
  })
  it('起手走同一个 mayStartDrag（sensors.ts 认 [data-thread-head]）、不挂键盘监听', () => {
    expect(read('../components/dnd/sensors.ts')).toContain("[data-card],[data-group-head],[data-thread-head]")
    const h = strip(read('../components/dnd/DraggableThreadHead.tsx'))
    expect(h).toContain('onKeyDown: _keyboard')
    expect(h).toContain('data-thread-head={thread.id}')
  })
})
