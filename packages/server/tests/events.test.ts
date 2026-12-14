/** 阶段 2a(watcher) + 2c：SSE 事件形状、索引先于事件、按 rev 去重、外部编辑 / 删除 / 移动。 */
import { mkdirSync, renameSync, rmSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { COMMENTED, sleep, start, taskMd, threadMd, waitFor, type Json } from './helpers'

const P1 = 'tasks/t1--proposal.md'
const FILES = {
  [P1]: COMMENTED,
  'tasks/t2--parent.md': taskMd('t2', { title: 'parent' }),
  'tasks/t3--child.md': taskMd('t3', { title: 'child', parent: 't2' }),
  'threads/product.md': threadMd('product'),
}

describe('GET /api/events：自己的写', () => {
  it('流头：text/event-stream，连接即 flush 注释；mutate 后恰好一个 {changed,removed,mutationId} 事件，且事件到达时索引已更新', async () => {
    const h = await start(FILES)
    const ev = await h.events()

    const { body } = await h.mutate([{ id: 't1', rev: await h.revOf('t1'), patch: { do_on: '2026-12-17' } }], 'm-1')
    const newRev = body.results[0].newRev
    const e = await ev.waitFor((x) => x.mutationId === 'm-1')
    expect(e).toEqual({ changed: [{ id: 't1', rev: newRev }], removed: [], mutationId: 'm-1' })

    // 索引先更新、事件后发：收到事件时前端拉 snapshot 必须已经是这个 rev
    expect(await h.revOf('t1')).toBe(newRev)

    // 按 rev 去重：watcher 随后也会看见这次 rename，但同一个 (id, rev) 不再推第二次
    await sleep(1000)
    expect(ev.seen.filter((x) => x.changed.some((c: Json) => c.id === 't1' && c.rev === newRev))).toHaveLength(1)
    await ev.close()
  })

  it('批量部分失败：事件只含成功的项；全 stale / 全失败的请求不发任何事件', async () => {
    const h = await start(FILES)
    const ev = await h.events()
    h.fault = { match: (p) => p === 'tasks/t2--parent.md', times: Infinity }

    const { body } = await h.mutate(
      [
        { id: 't1', rev: await h.revOf('t1'), patch: { do_on: '2026-12-17' } },
        { id: 't2', rev: await h.revOf('t2'), patch: { title: 'x' } },
        { id: 't3', rev: 'stale-rev', patch: { title: 'y' } },
      ],
      'm-partial',
    )
    const e = await ev.waitFor((x) => x.mutationId === 'm-partial')
    expect(e.changed).toEqual([{ id: 't1', rev: body.results[0].newRev }])

    await h.mutate([{ id: 't3', rev: 'stale-rev', patch: { title: 'z' } }], 'm-allstale')
    await sleep(800)
    expect(ev.seen.some((x) => x.mutationId === 'm-allstale')).toBe(false)
    expect(ev.seen.filter((x) => x.mutationId === 'm-partial')).toHaveLength(1)
    await ev.close()
  })

  it('多个订阅者都收到事件', async () => {
    const h = await start(FILES)
    const [a, b] = await Promise.all([h.events(), h.events()])
    await h.mutate([{ id: 't1', rev: await h.revOf('t1'), patch: { do_on: '2026-12-17' } }], 'm-multi')
    await Promise.all([a.waitFor((x) => x.mutationId === 'm-multi'), b.waitFor((x) => x.mutationId === 'm-multi')])
    await Promise.all([a.close(), b.close()])
  })

  it('close() 结束所有 SSE 流', async () => {
    const h = await start(FILES)
    const ev = await h.events()
    await h.stop()
    expect(await ev.ended(3000)).toBe(true)
  })
})

describe('外部编辑（无 mutationId）', () => {
  it('Obsidian 式保存（临时文件 + rename）→ 事件无 mutationId，rev 即此刻 snapshot 里的 rev', async () => {
    const h = await start(FILES)
    const ev = await h.events()
    const rev0 = await h.revOf('t1')

    h.obsidianSave(P1, COMMENTED.replace('2026-12-16', '2026-12-19'))
    const e = await ev.waitFor((x) => x.changed.some((c: Json) => c.id === 't1'))
    expect(e.mutationId).toBeUndefined()
    expect(e.removed).toEqual([])
    const c = e.changed.find((c: Json) => c.id === 't1')
    expect(c.rev).not.toBe(rev0)
    expect(await h.revOf('t1')).toBe(c.rev) // 索引先于事件
    expect((await h.snapshot()).tasks.find((t: Json) => t.id === 't1').do_on).toBe('2026-12-19')
    await ev.close()
  })

  it('直接覆写（非原子，截断再写）：最终收敛到新内容，没有残留 errors', async () => {
    const h = await start(FILES)
    h.write(P1, COMMENTED.replace('提交 proposal', '直接覆写'))
    await waitFor(async () => {
      const s = await h.snapshot()
      return s.errors.length === 0 && s.tasks.find((t: Json) => t.id === 't1').title === '直接覆写'
    }, 5000, 'converges')
  })

  it('新建文件 → changed 里出现新 id', async () => {
    const h = await start(FILES)
    const ev = await h.events()
    h.write('tasks/new--x.md', taskMd('new'))
    const e = await ev.waitFor((x) => x.changed.some((c: Json) => c.id === 'new'))
    expect(e.mutationId).toBeUndefined()
    expect(await h.revOf('new')).toBe(e.changed.find((c: Json) => c.id === 'new').rev)
    await ev.close()
  })

  it('外部删除文件 → removed 含该 id；引用它的子项 parent 被置空（落盘 + 快照 + 事件 + 有备份）', async () => {
    const h = await start(FILES)
    const ev = await h.events()
    const child = h.read('tasks/t3--child.md')

    rmSync(h.abs('tasks/t2--parent.md'))
    await ev.waitFor((x) => x.removed.includes('t2'))
    const s = await h.snapshot()
    expect(s.tasks.some((t: Json) => t.id === 't2')).toBe(false)
    const t3 = s.tasks.find((t: Json) => t.id === 't3')
    expect(t3.parent).toBeNull()
    expect(h.read('tasks/t3--child.md')).not.toMatch(/parent:/)
    expect(h.backups()).toContainEqual({ path: 'tasks/t3--child.md', content: child, ts: expect.any(String) })
    await ev.waitFor((x) => x.changed.some((c: Json) => c.id === 't3' && c.rev === t3.rev))
    await ev.close()
  })

  it('文件被 Obsidian 重命名 / 移动：按 id 重新绑定，不当成「删除+新增」，之后写入落在新路径', async () => {
    const h = await start(FILES)
    const ev = await h.events()
    const rev0 = await h.revOf('t1')

    mkdirSync(h.abs('tasks/archive'), { recursive: true })
    renameSync(h.abs(P1), h.abs('tasks/archive/t1--renamed-slug.md'))
    await sleep(1500)
    expect(ev.seen.some((x) => x.removed.includes('t1'))).toBe(false)
    const s = await h.snapshot()
    expect(s.tasks.find((t: Json) => t.id === 't1')).toBeDefined()
    expect(s.errors).toEqual([])
    expect(await h.revOf('t1')).toBe(rev0) // 内容没变，rev 不变

    const { body } = await h.mutate([{ id: 't1', rev: rev0, patch: { do_on: '2026-12-17' } }])
    expect(body.results[0].ok).toBe(true)
    expect(h.read('tasks/archive/t1--renamed-slug.md')).toContain('do_on: 2026-12-17')
    expect(h.exists(P1)).toBe(false) // 没有在旧路径复活
    await ev.close()
  })
})

describe('外部编辑延迟（实测并记录 p50/p95，不写死拍脑袋的阈值）', () => {
  it('连续 8 次 Obsidian 式保存：每次都收到事件；打印 p50/p95；单次 < 3s 的宽松兜底', async () => {
    const h = await start(FILES)
    const ev = await h.events()
    const lat: number[] = []
    for (let i = 0; i < 8; i++) {
      const prev = await h.revOf('t1')
      const t0 = performance.now()
      h.obsidianSave(P1, COMMENTED.replace('2026-12-16', `2026-12-${10 + i}`))
      await ev.waitFor((x) => x.changed.some((c: Json) => c.id === 't1' && c.rev !== prev && !x._seen), 3000).then((x) => { x._seen = true })
      lat.push(performance.now() - t0)
    }
    lat.sort((a, b) => a - b)
    const q = (p: number) => Math.round(lat[Math.min(lat.length - 1, Math.floor(p * lat.length))])
    console.info(`[watcher latency ms] p50=${q(0.5)} p95=${q(0.95)} max=${Math.round(lat.at(-1)!)} n=${lat.length}`)
    expect(lat.at(-1)!).toBeLessThan(3000)
    await ev.close()
  })
})
