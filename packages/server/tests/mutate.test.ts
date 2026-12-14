/** 阶段 2b：POST /api/mutate 写入协议——stale、故障注入、部分批量、并发、canonical 单行 diff、备份。 */
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { COMMENTED, changedLineCount, eventMd, sleep, start, taskMd, threadMd, waitFor, type Json } from './helpers'

const P1 = 'tasks/t1--proposal.md'
const P2 = 'tasks/t2--visa.md'
const P3 = 'tasks/t3--misc.md'
const T2 = taskMd('t2', { title: 'visa', do_on: '2026-12-18' })
const T3 = taskMd('t3', { title: 'misc', parent: 't2' })
const FILES = {
  [P1]: COMMENTED,
  [P2]: T2,
  [P3]: T3,
  'threads/product.md': threadMd('product'),
  'events/e1--interview.md': eventMd('e1', '2026-12-20'),
}

describe('响应契约', () => {
  it('成功项：{id, ok:true, newRev}；canonical 文件没有 normalized 键；newRev 即快照里的新 rev', async () => {
    const h = await start(FILES)
    const rev = await h.revOf('t1')
    const { status, body } = await h.mutate([{ id: 't1', rev, patch: { do_on: '2026-12-17' } }], 'm-contract')
    expect(status).toBe(200)
    expect(body).toEqual({ mutationId: 'm-contract', results: [{ id: 't1', ok: true, newRev: expect.any(String) }] })
    expect(body.results[0].newRev).not.toBe(rev)
    expect(await h.revOf('t1')).toBe(body.results[0].newRev)
  })

  it('一个批次可混合 task / thread / event，results 与 items 同序同长', async () => {
    const h = await start(FILES)
    const items = [
      { id: 'product', rev: await h.revOf('product'), patch: { state: 'hidden' } },
      { id: 't1', rev: await h.revOf('t1'), patch: { status: 'doing' } },
      { id: 'e1', rev: await h.revOf('e1'), patch: { date: '2026-12-21' } },
    ]
    const { body } = await h.mutate(items)
    expect(body.results.map((r: Json) => [r.id, r.ok])).toEqual([['product', true], ['t1', true], ['e1', true]])
    expect(changedLineCount(threadMd('product'), h.read('threads/product.md'))).toBe(1)
    expect(changedLineCount(eventMd('e1', '2026-12-20'), h.read('events/e1--interview.md'))).toBe(1)
  })

  it('stale 项：{ok:false, reason:"stale", currentRev, current}，HTTP 仍是 200', async () => {
    const h = await start(FILES)
    const { status, body } = await h.mutate([{ id: 't1', rev: 'not-a-real-rev', patch: { title: 'x' } }])
    expect(status).toBe(200)
    expect(body.results[0]).toEqual({
      id: 't1', ok: false, reason: 'stale', currentRev: await h.revOf('t1'),
      current: expect.objectContaining({ id: 't1', title: '提交 proposal', do_on: '2026-12-16' }),
    })
  })
})

describe('请求校验：400 / 404 都发生在写任何文件之前（整批预校验）', () => {
  const ok = { id: 't2', patch: { title: 'would-be-written' } }
  const cases: [string, (rev: Record<string, string>) => unknown][] = [
    ['body 不是 JSON', () => '{not json'],
    ['缺 mutationId', (r) => ({ items: [{ ...ok, rev: r.t2 }] })],
    ['item 缺 rev', () => ({ mutationId: 'm', items: [ok] })],
    ['patch 含未知字段', (r) => ({ mutationId: 'm', items: [{ id: 't2', rev: r.t2, patch: { nope: 1 } }] })],
    ['patch 改 id', (r) => ({ mutationId: 'm', items: [{ id: 't2', rev: r.t2, patch: { id: 'other' } }] })],
    ['patch 枚举非法', (r) => ({ mutationId: 'm', items: [{ id: 't2', rev: r.t2, patch: { status: 'finished' } }] })],
    ['patch 周非法', (r) => ({ mutationId: 'm', items: [{ id: 't2', rev: r.t2, patch: { do_on: '2026-W60' } }] })],
    ['patch 成环（t3.parent=t2 已存在，再让 t2.parent=t3）', (r) => ({ mutationId: 'm', items: [{ id: 't2', rev: r.t2, patch: { parent: 't3' } }] })],
    // 第二项非法 → 第一项（合法）也不能落盘
    ['批量里后一项非法', (r) => ({ mutationId: 'm', items: [{ id: 't2', rev: r.t2, patch: { title: 'would-be-written' } }, { id: 't1', rev: r.t1, patch: { status: 'finished' } }] })],
  ]
  it.each(cases)('%s → 400，磁盘不变', async (_n, build) => {
    const h = await start(FILES)
    const revs = { t1: await h.revOf('t1'), t2: await h.revOf('t2') }
    const res = await h.request('POST', '/api/mutate', build(revs))
    expect(res.status).toBe(400)
    expect(h.read(P1)).toBe(COMMENTED)
    expect(h.read(P2)).toBe(T2)
    expect(h.backups()).toEqual([])
  })

  it('不存在的 id → 404，同批里合法的项也不落盘', async () => {
    const h = await start(FILES)
    const { status } = await h.mutate([
      { id: 't2', rev: await h.revOf('t2'), patch: { title: 'would-be-written' } },
      { id: 'ghost', rev: 'x', patch: { title: 'y' } },
    ])
    expect(status).toBe(404)
    expect(h.read(P2)).toBe(T2)
  })
})

describe('canonical 保真', () => {
  it('只改 do_on：磁盘 diff 恰好一行，注释与键序保留，正文不动', async () => {
    const h = await start(FILES)
    await h.mutate([{ id: 't1', rev: await h.revOf('t1'), patch: { do_on: '2026-12-17' } }])
    const out = h.read(P1)
    expect(out).toBe(COMMENTED.replace('do_on: 2026-12-16', 'do_on: 2026-12-17'))
    expect(changedLineCount(COMMENTED, out)).toBe(1)
  })

  it('只改 notes：frontmatter 逐字节不变', async () => {
    const h = await start(FILES)
    await h.mutate([{ id: 't1', rev: await h.revOf('t1'), patch: { notes: '新备注\n' } }])
    expect(h.read(P1)).toBe(COMMENTED.replace('备注正文', '新备注'))
  })

  it('清空字段（do_on: null）= 删掉那一行，其余不动', async () => {
    const h = await start(FILES)
    const { body } = await h.mutate([{ id: 't1', rev: await h.revOf('t1'), patch: { do_on: null } }])
    expect(body.results[0].ok).toBe(true)
    expect(h.read(P1)).toBe(COMMENTED.replace('do_on: 2026-12-16\n', ''))
    expect((await h.snapshot()).tasks.find((t: Json) => t.id === 't1').do_on).toBeNull()
  })

  it('外部手改成非 canonical（CRLF）：第一次写入整体规范化一次，返回 normalized:true，备份是未经改动的原文', async () => {
    const crlf = T2.replace(/\n/g, '\r\n')
    const h = await start({ ...FILES, [P2]: crlf })
    const { body } = await h.mutate([{ id: 't2', rev: await h.revOf('t2'), patch: { do_on: '2026-12-19' } }])
    expect(body.results[0]).toEqual({ id: 't2', ok: true, newRev: expect.any(String), normalized: true })
    expect(h.read(P2)).not.toMatch(/\r/)
    expect(h.read(P2)).toContain('do_on: 2026-12-19')
    expect(h.backups().find((b) => b.path === P2)!.content).toBe(crlf)

    // 第二次写入：已经 canonical，不再带 normalized，且只改一行
    const before = h.read(P2)
    const r2 = await h.mutate([{ id: 't2', rev: body.results[0].newRev, patch: { do_on: '2026-12-20' } }])
    expect(r2.body.results[0].normalized).toBeUndefined()
    expect(changedLineCount(before, h.read(P2))).toBe(1)
  })
})

describe('stale：旧 rev 被拒绝，文件保持原样', () => {
  it('客户端过期（磁盘没变，但客户端拿的是已被别人改掉的旧版）→ stale，磁盘保持第一次写入的结果', async () => {
    const h = await start(FILES)
    const rev0 = await h.revOf('t1')
    const first = await h.mutate([{ id: 't1', rev: rev0, patch: { do_on: '2026-12-17' } }])
    const afterFirst = h.read(P1)

    const { body } = await h.mutate([{ id: 't1', rev: rev0, patch: { do_on: '2026-12-30' } }])
    expect(body.results[0]).toMatchObject({ ok: false, reason: 'stale', currentRev: first.body.results[0].newRev })
    expect(body.results[0].current.do_on).toBe('2026-12-17')
    expect(h.read(P1)).toBe(afterFirst) // 字节不变
  })

  it('外部（Obsidian）刚改过磁盘 → stale 且外部内容原样保留，不被覆盖', async () => {
    const h = await start(FILES)
    const rev0 = await h.revOf('t1')
    const external = COMMENTED.replace('提交 proposal', '外部改的标题')
    h.obsidianSave(P1, external) // 不等 watcher：服务端写入前必须自己重读磁盘比对

    const { body } = await h.mutate([{ id: 't1', rev: rev0, patch: { do_on: '2026-12-30' } }])
    expect(body.results[0]).toMatchObject({ ok: false, reason: 'stale' })
    expect(body.results[0].current.title).toBe('外部改的标题')
    expect(h.read(P1)).toBe(external)
  })

  it('stale 的拒绝不重试覆盖；用 currentRev 重新提交即可成功', async () => {
    const h = await start(FILES)
    const rev0 = await h.revOf('t1')
    h.obsidianSave(P1, COMMENTED.replace('提交 proposal', 'X'))
    const r = (await h.mutate([{ id: 't1', rev: rev0, patch: { do_on: '2026-12-30' } }])).body.results[0]
    const retry = await h.mutate([{ id: 't1', rev: r.currentRev, patch: { do_on: '2026-12-30' } }])
    expect(retry.body.results[0].ok).toBe(true)
    expect(h.read(P1)).toContain('title: X')
    expect(h.read(P1)).toContain('do_on: 2026-12-30')
  })
})

describe('故障注入：rename 失败', () => {
  it('rename 一直失败 → write_failed；原文完好；备份有原文；临时文件保留；有限次重试；写入队列不被毒化', async () => {
    const h = await start(FILES)
    h.fault = { match: (p) => p === P2, times: Infinity }
    const rev = await h.revOf('t2')

    const t0 = Date.now()
    const { status, body } = await h.mutate([{ id: 't2', rev, patch: { do_on: '2026-12-25' } }])
    expect(Date.now() - t0).toBeLessThan(10_000) // 有限退避后放弃，不是死循环
    expect(status).toBe(200)
    expect(body.results[0]).toEqual({ id: 't2', ok: false, reason: 'write_failed', detail: expect.stringMatching(/\S/) })

    // 原文完好——绝不退化为截断重写
    expect(h.read(P2)).toBe(T2)
    const attempts = h.renameCalls.filter((p) => p === P2).length
    expect(attempts).toBeGreaterThanOrEqual(1)
    expect(attempts).toBeLessThanOrEqual(10)

    // 备份里有原文
    expect(h.backups()).toContainEqual({ path: P2, content: T2, ts: expect.any(String) })
    expect(Number.isNaN(Date.parse(h.backups()[0].ts))).toBe(false)

    // 临时文件在同目录、保留着新内容供恢复；且它不是 .md（不会被当成第二个 t2）
    const siblings = readdirSync(h.abs('tasks')).filter((f) => f !== 't2--visa.md' && !['t1--proposal.md', 't3--misc.md'].includes(f))
    expect(siblings.length).toBeGreaterThanOrEqual(1)
    expect(siblings.every((f) => !f.endsWith('.md'))).toBe(true)
    expect(siblings.some((f) => readFileSyncSafe(h.abs(`tasks/${f}`)).includes('do_on: 2026-12-25'))).toBe(true)

    // 索引与 rev 不变，临时文件不制造 errors
    await sleep(600)
    const s = await h.snapshot()
    expect(s.errors).toEqual([])
    expect(await h.revOf('t2')).toBe(rev)

    // 故障解除后，同一个 rev 直接重试成功
    h.fault = null
    const retry = await h.mutate([{ id: 't2', rev, patch: { do_on: '2026-12-25' } }])
    expect(retry.body.results[0].ok).toBe(true)
    expect(h.read(P2)).toContain('do_on: 2026-12-25')
  })

  it('瞬时占用（只失败一次，如杀毒软件短暂锁文件）→ 退避重试后成功', async () => {
    const h = await start(FILES)
    h.fault = { match: (p) => p === P2, times: 1, code: 'EBUSY' }
    const { body } = await h.mutate([{ id: 't2', rev: await h.revOf('t2'), patch: { do_on: '2026-12-25' } }])
    expect(body.results[0].ok).toBe(true)
    expect(h.read(P2)).toContain('do_on: 2026-12-25')
    expect(h.renameCalls.filter((p) => p === P2).length).toBeGreaterThanOrEqual(2)
  })

  it('失败后文件仍可被 watcher/外部正常处理：外部随后改文件 → 快照跟上', async () => {
    const h = await start(FILES)
    h.fault = { match: (p) => p === P2, times: Infinity }
    await h.mutate([{ id: 't2', rev: await h.revOf('t2'), patch: { do_on: '2026-12-25' } }])
    h.obsidianSave(P2, taskMd('t2', { title: 'edited-after-failure' }))
    await waitFor(async () => (await h.snapshot()).tasks.find((t: Json) => t.id === 't2').title === 'edited-after-failure', 5000, 'external edit seen')
  })
})

describe('批量不是事务：逐项结果', () => {
  it('成功 / write_failed / stale 混合：成功的已落盘，其余未落盘，结果与请求同序', async () => {
    const h = await start(FILES)
    // 让 t3 的客户端版本过期
    const staleRev3 = await h.revOf('t3')
    await h.mutate([{ id: 't3', rev: staleRev3, patch: { title: 'bumped' } }])
    const t3Now = h.read(P3)

    h.fault = { match: (p) => p === P2, times: Infinity }
    const { status, body } = await h.mutate([
      { id: 't1', rev: await h.revOf('t1'), patch: { do_on: '2026-12-17' } },
      { id: 't2', rev: await h.revOf('t2'), patch: { do_on: '2026-12-25' } },
      { id: 't3', rev: staleRev3, patch: { title: 'lost' } },
    ])
    expect(status).toBe(200)
    expect(body.results.map((r: Json) => [r.id, r.ok, r.reason])).toEqual([
      ['t1', true, undefined],
      ['t2', false, 'write_failed'],
      ['t3', false, 'stale'],
    ])
    expect(h.read(P1)).toBe(COMMENTED.replace('2026-12-16', '2026-12-17'))
    expect(h.read(P2)).toBe(T2)
    expect(h.read(P3)).toBe(t3Now)

    // 索引与磁盘一致：只有 t1 的 rev 变了
    expect(await h.revOf('t1')).toBe(body.results[0].newRev)
    expect(await h.revOf('t2')).not.toBe(body.results[0].newRev)
  })
})

describe('并发：同一文件串行，后到的拿冲突而不是静默覆盖', () => {
  it('两个请求带同一个 rev 同时改同一文件 → 恰好一个成功、一个 stale；磁盘是赢家的内容且只改一行', async () => {
    const h = await start(FILES)
    const rev = await h.revOf('t1')
    const dates = ['2026-12-21', '2026-12-22']
    const rs = await Promise.all(dates.map((d, i) => h.mutate([{ id: 't1', rev, patch: { do_on: d } }], `c${i}`)))
    const results = rs.map((r) => r.body.results[0])

    const winners = results.filter((r: Json) => r.ok)
    const losers = results.filter((r: Json) => !r.ok)
    expect(winners).toHaveLength(1)
    expect(losers).toHaveLength(1)
    expect(losers[0].reason).toBe('stale')

    const winDate = dates[results.findIndex((r: Json) => r.ok)]
    expect(losers[0].currentRev).toBe(winners[0].newRev)
    expect(losers[0].current.do_on).toBe(winDate)
    expect(h.read(P1)).toBe(COMMENTED.replace('2026-12-16', winDate))
    expect(changedLineCount(COMMENTED, h.read(P1))).toBe(1)
  })

  it('8 个并发同 rev：只有 1 个成功，其余全 stale，文件仍是合法 canonical', async () => {
    const h = await start(FILES)
    const rev = await h.revOf('t1')
    const rs = await Promise.all(
      Array.from({ length: 8 }, (_, i) => h.mutate([{ id: 't1', rev, patch: { rank: 3000 + i } }], `p${i}`)),
    )
    const res = rs.map((r) => r.body.results[0])
    expect(res.filter((r: Json) => r.ok)).toHaveLength(1)
    expect(res.filter((r: Json) => !r.ok && r.reason === 'stale')).toHaveLength(7)
    expect(changedLineCount(COMMENTED, h.read(P1))).toBe(1)
    expect((await h.snapshot()).errors).toEqual([])
  })

  it('不同文件的写入互不阻塞、都成功', async () => {
    const h = await start(FILES)
    const [a, b] = await Promise.all([
      h.mutate([{ id: 't1', rev: await h.revOf('t1'), patch: { do_on: '2026-12-17' } }]),
      h.mutate([{ id: 't2', rev: await h.revOf('t2'), patch: { do_on: '2026-12-26' } }]),
    ])
    expect(a.body.results[0].ok && b.body.results[0].ok).toBe(true)
  })
})

describe('备份 .backup/YYYY-MM-DD.jsonl', () => {
  it('每次成功写入前追加一条 {path, content, ts}；content 是被改之前的原文', async () => {
    const h = await start(FILES)
    const r1 = await h.mutate([{ id: 't1', rev: await h.revOf('t1'), patch: { do_on: '2026-12-17' } }])
    const afterFirst = h.read(P1)
    await h.mutate([{ id: 't1', rev: r1.body.results[0].newRev, patch: { do_on: '2026-12-18' } }])

    const b = h.backups().filter((x) => x.path === P1)
    expect(b.map((x) => x.content)).toEqual([COMMENTED, afterFirst])
    expect(b.every((x) => !Number.isNaN(Date.parse(x.ts)))).toBe(true)
  })

  it('stale 的拒绝不产生备份', async () => {
    const h = await start(FILES)
    await h.mutate([{ id: 't1', rev: 'old', patch: { do_on: '2026-12-17' } }])
    expect(h.backups()).toEqual([])
  })

  it('保留 14 天：超期的 jsonl 被清理，期内的保留', async () => {
    const day = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10)
    const h = await start(FILES, {})
    await h.stop()
    mkdirSync(h.abs('.backup'), { recursive: true })
    for (const n of [40, 15, 3]) writeFileSync(h.abs(`.backup/${day(n)}.jsonl`), '')
    await h.restart()
    await h.mutate([{ id: 't1', rev: await h.revOf('t1'), patch: { do_on: '2026-12-17' } }]) // 启动或写入时清理都算
    await waitFor(() => !readdirSync(h.abs('.backup')).some((f) => f.startsWith(day(40)) || f.startsWith(day(15))), 3000, 'old backups purged')
    expect(readdirSync(h.abs('.backup'))).toContain(`${day(3)}.jsonl`)
  })
})

function readFileSyncSafe(p: string): string {
  try {
    return readFileSync(p, 'utf8')
  } catch {
    return ''
  }
}
