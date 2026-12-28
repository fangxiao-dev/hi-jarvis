/**
 * 自动重编号（ADR-0004 的代价）——**全部真文件**：真临时 vault、真 createServer（真 SQLite、真 chokidar）、
 * 每次插入都走 POST /api/mutate 真落盘，顺序一律从**磁盘文件**读回来（独立的正则，不经过服务端的解析/索引）。
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { rankBetween, RANK_STEP } from '@itinerary/schema'
import { describe, expect, it } from 'vitest'
import { start, taskMd, type Harness, type Json } from './helpers'

const DAY = '2026-12-16'
const OTHER_DAY = '2026-12-17'

/** 直接读 tasks/*.md 原文，按 do_on 分组、按 rank 升序（并列按文件名）。 */
function diskGroup(h: Harness, doOn: string | null): { id: string; rank: number; file: string }[] {
  const dir = join(h.vault, 'tasks')
  return readdirSync(dir)
    .filter((f) => f.endsWith('.md'))
    .sort()
    .map((file) => {
      const raw = readFileSync(join(dir, file), 'utf8')
      const m = (k: string) => new RegExp(`^${k}: (.*)$`, 'm').exec(raw)?.[1]
      return { id: m('id') as string, rank: Number(m('rank') ?? 0), doOn: m('do_on') ?? null, file }
    })
    .filter((t) => t.doOn === doOn)
    .sort((a, b) => a.rank - b.rank)
}
const diskOrder = (h: Harness, doOn: string | null) => diskGroup(h, doOn).map((t) => t.id)
const fileOf = (h: Harness, id: string) => `tasks/${diskGroup(h, DAY).concat(diskGroup(h, OTHER_DAY), diskGroup(h, null)).find((t) => t.id === id)!.file}`
const withoutRank = (raw: string) => raw.replace(/^rank: .*\n/m, '')

describe('自动重编号：同一位置连插 100 次，每次真落盘', () => {
  it('顺序始终与插入意图一致；重编号至少触发过一次；只改 rank；备份、事件、新 rev 都对得上', async () => {
    const other = taskMd('o1', { title: '别的日子的任务', do_on: OTHER_DAY, rank: 1024, body: '不许被碰\n' })
    const h = await start({
      'tasks/a--first.md': taskMd('a', { title: 'first', do_on: DAY, rank: 1024, body: 'a 的正文\n' }),
      'tasks/z--last.md': taskMd('z', { title: 'last', do_on: DAY, rank: 2048, body: 'z 的正文\n' }),
      'tasks/o1--other.md': other,
    })
    const ev = await h.events()
    const born = new Map<string, string>([
      ['a', h.read('tasks/a--first.md')],
      ['z', h.read('tasks/z--last.md')],
    ])
    const renumberLog: { n: number; steps: number; complete: boolean }[] = []
    let renumberWrites = 0

    for (let n = 0; n < 100; n++) {
      // 「客户端」：从快照拿 a 和它的下一个，取中点（与前端同一个 rankBetween）。每次都从服务端重新读，所以重编号后自然用上新 rank。
      const snap = await h.snapshot()
      const group = snap.tasks.filter((t: Json) => t.do_on === DAY).sort((x: Json, y: Json) => x.rank - y.rank)
      const k = group.findIndex((t: Json) => t.id === 'a')
      const rank = rankBetween(group[k].rank, group[k + 1]?.rank ?? null)
      expect(rank, `第 ${n} 次：rankBetween 不应该撞到 null（服务端应已提前重编号）`).not.toBeNull()

      const mutationId = `ins-${n}`
      const { status, body } = await h.mutate(
        [{ op: 'create', kind: 'task', entity: { id: `n${n}`, title: `inserted ${n}`, status: 'todo', do_on: DAY, rank } }],
        mutationId,
      )
      expect(status).toBe(200)
      expect(body.results[0]).toMatchObject({ id: `n${n}`, ok: true })
      const file = readdirSync(join(h.vault, 'tasks')).find((f) => f.startsWith(`n${n}--`))!
      born.set(`n${n}`, h.read(`tasks/${file}`)) // 创建时的原样；下面比对「之后只有 rank 行变过」

      if (body.renumbered) {
        expect(body.renumbered).toHaveLength(1)
        const rep = body.renumbered[0]
        expect(rep.doOn).toBe(DAY)
        expect(rep.complete).toBe(true)
        expect(rep.notAttempted).toEqual([])
        expect(rep.results.every((r: Json) => r.ok)).toBe(true)
        renumberWrites += rep.results.length
        renumberLog.push({ n, steps: rep.results.length, complete: rep.complete })

        // 新 rev：每个被重编号的任务，结果里的 newRev == 此刻快照里的 rev，且都出现在这次请求的唯一一个事件里
        const after = await h.snapshot()
        const revNow = new Map<string, string>(after.tasks.map((t: Json) => [t.id, t.rev]))
        const event = await ev.waitFor((e) => e.mutationId === mutationId)
        for (const r of rep.results) {
          expect(revNow.get(r.id)).toBe(r.newRev)
          expect(event.changed).toContainEqual({ id: r.id, rev: r.newRev })
        }
        // 另一天的任务一个字节都没动
        expect(h.read('tasks/o1--other.md')).toBe(other)
      }

      // ★ 从磁盘读回来的顺序 == 插入意图：每次都插在 a 之后 → a, n(k), …, n1, n0, z
      const expected = ['a', ...Array.from({ length: n + 1 }, (_, j) => `n${n - j}`), 'z']
      expect(diskOrder(h, DAY), `第 ${n} 次插入之后（磁盘）`).toEqual(expected)
    }

    // 重编号确实发生过（不允许在一条永远不触发的路径上绿）
    expect(renumberLog.length, `重编号触发次数 ${JSON.stringify(renumberLog)}`).toBeGreaterThanOrEqual(1)
    console.log(`[100 次插入] 重编号触发 ${renumberLog.length} 次，分别在第 ${renumberLog.map((x) => x.n).join(', ')} 次插入；共 ${renumberWrites} 次 rank 改写；每次步数 ${renumberLog.map((x) => x.steps).join(', ')}`)

    // 终态：磁盘上全组 rank 严格递增
    const ranks = diskGroup(h, DAY).map((t) => t.rank)
    expect(ranks).toHaveLength(102)
    expect(ranks.every((x, i) => i === 0 || x > ranks[i - 1])).toBe(true)

    // 「只改 rank」：每个文件与它被创建时（或初始）的原文相比，去掉 rank 行后逐字节相同
    for (const [id, text] of born) {
      if (!text) continue
      expect(withoutRank(h.read(fileOf(h, id))), `${id} 的非 rank 内容`).toBe(withoutRank(text))
    }
    // z 被重编号过 → 备份里应有它的原文（自动带备份）
    expect(h.backups().some((b) => b.path === 'tasks/z--last.md' && b.content === born.get('z'))).toBe(true)
    // 另一天的组不受影响
    expect(diskOrder(h, OTHER_DAY)).toEqual(['o1'])
    expect(h.read('tasks/o1--other.md')).toBe(other)
    await ev.close()
  }, 240_000) // 真落盘：每次写 = 备份 fsync + 临时文件 fsync + rename；三次重编号共 195 次改写，Windows 上要几十秒

  it('撤销并列 rank 时跳过重编号，所有真实文件逐字节还原', async () => {
    const files = {
      'tasks/a--x.md': taskMd('a', { do_on: DAY, rank: 1024 }),
      'tasks/b--x.md': taskMd('b', { do_on: DAY, rank: 1024 }),
      'tasks/c--x.md': taskMd('c', { do_on: DAY, rank: 2048 }),
    }
    const h = await start(files)
    const before = Object.fromEntries(Object.keys(files).map((p) => [p, readFileSync(join(h.vault, p))]))
    const moved = await h.mutate([{ id: 'b', rev: await h.revOf('b'), patch: { rank: 2048 } }])
    expect(moved.body.renumbered?.[0]?.complete).toBe(true)
    const undo = await h.mutate([
      { id: 'b', rev: await h.revOf('b'), patch: { rank: 1024 }, noRenumber: true },
      { id: 'c', rev: await h.revOf('c'), patch: { rank: 2048 }, noRenumber: true },
    ])
    expect(undo.status).toBe(200)
    expect(undo.body.results).toEqual([
      expect.objectContaining({ id: 'b', ok: true }),
      expect.objectContaining({ id: 'c', ok: true }),
    ])
    expect(undo.body.renumbered).toBeUndefined()
    for (const [p, bytes] of Object.entries(before)) expect(readFileSync(join(h.vault, p))).toEqual(bytes)
  })

  it('普通写入并列 rank 仍触发整组重编号', async () => {
    const h = await start({
      'tasks/a--x.md': taskMd('a', { do_on: DAY, rank: 1024 }),
      'tasks/b--x.md': taskMd('b', { do_on: DAY, rank: 2048 }),
    })
    const result = await h.mutate([{ id: 'b', rev: await h.revOf('b'), patch: { rank: 1024 } }])
    expect(result.status).toBe(200)
    expect(result.body.results[0]).toMatchObject({ id: 'b', ok: true })
    expect(result.body.renumbered?.[0]?.complete).toBe(true)
    expect(diskGroup(h, DAY).map((t) => t.rank)).toEqual([1024, 2048])
  })

  it('不碰 rank / do_on 的批次（勾完成之类）永远不触发重编号，哪怕组里有并列的 rank', async () => {
    const h = await start({
      'tasks/a--x.md': taskMd('a', { do_on: DAY, rank: 5 }),
      'tasks/b--x.md': taskMd('b', { do_on: DAY, rank: 5 }),
      'tasks/c--x.md': taskMd('c', { do_on: DAY, rank: 5 }),
    })
    const before = ['a', 'b', 'c'].map((id) => h.read(`tasks/${id}--x.md`))
    const { body } = await h.mutate([{ id: 'b', rev: await h.revOf('b'), patch: { status: 'done' } }])
    expect(body.results[0].ok).toBe(true)
    expect(body.renumbered).toBeUndefined()
    expect(h.read('tasks/a--x.md')).toBe(before[0])
    expect(h.read('tasks/c--x.md')).toBe(before[2])
    const done = h.read('tasks/b--x.md')
    expect(done).toMatch(/done_on: \d{4}-\d{2}-\d{2}\n/)
    expect(done.replace(/done_on: \d{4}-\d{2}-\d{2}\n/, '')).toBe(before[1].replace('status: todo', 'status: done'))
  })

  it('新建时不给 rank（默认 0，do_on 为空的一堆 0 很正常）：并列不触发整组改写；显式写了并列的 rank 才触发', async () => {
    const h = await start({
      'tasks/a--x.md': taskMd('a', { rank: 0 }),
      'tasks/b--x.md': taskMd('b', { rank: 0 }),
    })
    const r1 = await h.mutate([{ op: 'create', kind: 'task', entity: { id: 'c', title: 'c' } }])
    expect(r1.body.results[0].ok).toBe(true)
    expect(r1.body.renumbered).toBeUndefined()
    expect(h.read('tasks/a--x.md')).toBe(taskMd('a', { rank: 0 }))
    expect(h.read('tasks/b--x.md')).toBe(taskMd('b', { rank: 0 }))

    const r2 = await h.mutate([{ id: 'a', rev: await h.revOf('a'), patch: { rank: 7 } }])
    expect(r2.body.renumbered).toBeUndefined() // 7 与 0 之间间隔正常

    const r3 = await h.mutate([{ id: 'b', rev: await h.revOf('b'), patch: { rank: 7 } }]) // 显式写成和 a 并列
    expect(r3.body.renumbered?.[0]?.complete).toBe(true)
    expect(diskGroup(h, null).map((t) => t.id)).toEqual(['c', 'a', 'b']) // c(0) < a(7) = b(7，path 序 a 在前)
    expect(diskGroup(h, null).map((t) => t.rank)).toEqual([1, 2, 3].map((k) => k * RANK_STEP))
  })

  it('拖拽（update rank）把间隔挤到阈值以下，同样触发；间隔正常时不触发', async () => {
    const h = await start({
      'tasks/a--x.md': taskMd('a', { do_on: DAY, rank: 1024 }),
      'tasks/b--x.md': taskMd('b', { do_on: DAY, rank: 2048 }),
      'tasks/c--x.md': taskMd('c', { do_on: DAY, rank: 3072 }),
    })
    const ok = await h.mutate([{ id: 'c', rev: await h.revOf('c'), patch: { rank: 1536 } }])
    expect(ok.body.renumbered).toBeUndefined()
    expect(diskOrder(h, DAY)).toEqual(['a', 'c', 'b'])

    const tight = await h.mutate([{ id: 'b', rev: await h.revOf('b'), patch: { rank: 1536.0000000001 } }])
    expect(tight.body.renumbered).toHaveLength(1)
    expect(tight.body.renumbered[0].complete).toBe(true)
    expect(diskGroup(h, DAY).map((t) => [t.id, t.rank])).toEqual([['a', RANK_STEP], ['c', 2 * RANK_STEP], ['b', 3 * RANK_STEP]])
  })
})

describe('重编号中途失败：顺序不乱、不丢数据、不回滚，下一次接着做', () => {
  const FILES = Object.fromEntries(
    [1, 2, 3, 4, 5].map((k) => [`tasks/g${k}--x.md`, taskMd(`g${k}`, { title: `G${k}`, do_on: DAY, rank: 99 + k, body: `正文 g${k}\n` })]),
  )
  const insert = (h: Harness, id = 'ins') =>
    h.mutate([{ op: 'create', kind: 'task', entity: { id, title: id, status: 'todo', do_on: DAY, rank: 102.0000000001 } }])

  it('第 4 步 write_failed：已写的保留，没写的原样；全组磁盘顺序始终是 g1 g2 g3 ins g4 g5；之后重试把剩下的做完', async () => {
    const h = await start(FILES)
    const orig = Object.fromEntries(Object.keys(FILES).map((p) => [p, h.read(p)]))
    // 计划顺序（全是上移 → 从右往左）：g5, g4, ins, g3, g2, g1。让 g3 的 rename 失败（ENOSPC 非瞬时错误，立即放弃）。
    h.fault = { match: (rel) => rel === 'tasks/g3--x.md', times: Infinity, code: 'ENOSPC' }
    const r1 = await insert(h)
    expect(r1.body.results[0]).toMatchObject({ id: 'ins', ok: true })
    const rep = r1.body.renumbered[0]
    expect(rep.complete).toBe(false)
    expect(rep.results.map((r: Json) => [r.id, r.ok])).toEqual([['g5', true], ['g4', true], ['ins', true], ['g3', false]])
    expect(rep.results[3]).toMatchObject({ reason: 'write_failed', detail: expect.stringMatching(/ENOSPC/) })
    expect(rep.notAttempted).toEqual(['g2', 'g1'])

    // 磁盘：顺序没乱
    expect(diskOrder(h, DAY)).toEqual(['g1', 'g2', 'g3', 'ins', 'g4', 'g5'])
    expect(diskGroup(h, DAY).map((t) => t.rank)).toEqual([100, 101, 102, 4 * RANK_STEP, 5 * RANK_STEP, 6 * RANK_STEP])
    // 没丢数据：每个旧文件与原文相比只有 rank 行不同；失败的和没写的与原文逐字节相同
    for (const [p, text] of Object.entries(orig)) expect(withoutRank(h.read(p))).toBe(withoutRank(text))
    for (const id of ['g1', 'g2', 'g3']) expect(h.read(`tasks/${id}--x.md`)).toBe(orig[`tasks/${id}--x.md`])
    // 快照与磁盘一致（索引没被写坏）
    const snap = await h.snapshot()
    expect(snap.errors).toEqual([])
    expect(snap.tasks.filter((t: Json) => t.do_on === DAY).sort((x: Json, y: Json) => x.rank - y.rank).map((t: Json) => t.id)).toEqual(['g1', 'g2', 'g3', 'ins', 'g4', 'g5'])

    // 故障排除后，下一次往该组写 rank 会再次检测到（g3 与 ins 的间隔仍然太小？不——ins 已经在 4096，间隔很大）。
    // 所以这里验证的是「混着新旧 rank 的组」仍然可以正常继续插入、并最终被重编号清理：在 g3 和 ins 之间再插一个间隔极小的。
    h.fault = null
    const r2 = await h.mutate([{ op: 'create', kind: 'task', entity: { id: 'ins2', title: 'ins2', status: 'todo', do_on: DAY, rank: 102.0000000002 } }])
    expect(r2.body.renumbered?.[0]?.complete).toBe(true)
    expect(diskOrder(h, DAY)).toEqual(['g1', 'g2', 'g3', 'ins2', 'ins', 'g4', 'g5'])
    expect(diskGroup(h, DAY).map((t) => t.rank)).toEqual([1, 2, 3, 4, 5, 6, 7].map((k) => k * RANK_STEP))
  })

  it('中途遇到 stale（有人在 Obsidian 里改了排在后面的那个文件）：停下，那个文件的外部修改原样保留', async () => {
    const h = await start(FILES)
    const g2Path = 'tasks/g2--x.md'
    const external = h.read(g2Path).replace('title: G2', 'title: G2（Obsidian 里改的）')
    let fired = false
    // 第一次 rename（= g5 的 rank 写入，计划的第 1 步）发生时，外部抢先改了 g2。
    h.fault = {
      match: (rel) => {
        if (rel.startsWith('tasks/g5') && !fired) {
          fired = true
          h.obsidianSave(g2Path, external)
        }
        return false
      },
      times: Infinity,
    }
    const r = await insert(h)
    h.fault = null
    const rep = r.body.renumbered[0]
    expect(rep.complete).toBe(false)
    expect(rep.results.map((x: Json) => [x.id, x.ok, x.reason ?? null])).toEqual([
      ['g5', true, null], ['g4', true, null], ['ins', true, null], ['g3', true, null], ['g2', false, 'stale'],
    ])
    expect(rep.notAttempted).toEqual(['g1'])
    expect(h.read(g2Path)).toBe(external) // 外部修改没被覆盖
    expect(diskOrder(h, DAY)).toEqual(['g1', 'g2', 'g3', 'ins', 'g4', 'g5'])
    expect((await h.snapshot()).errors).toEqual([])
  })

  it('瞬时错误（EBUSY）被现有的 rename 退避吸收：重编号照样完整做完', async () => {
    const h = await start(FILES)
    h.fault = { match: (rel) => rel === 'tasks/g4--x.md', times: 2, code: 'EBUSY' }
    const r = await insert(h)
    expect(r.body.renumbered[0].complete).toBe(true)
    expect(diskGroup(h, DAY).map((t) => t.rank)).toEqual([1, 2, 3, 4, 5, 6].map((k) => k * RANK_STEP))
    expect(diskOrder(h, DAY)).toEqual(['g1', 'g2', 'g3', 'ins', 'g4', 'g5'])
  })
})
