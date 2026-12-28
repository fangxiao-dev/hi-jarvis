/** 主题的 rank（第十五轮）：走现有 POST /api/mutate 的 update，不开新端点；可选字段，旧文件一个字节不动。 */
import { describe, expect, it } from 'vitest'
import { start, taskMd, threadMd } from './helpers'

const FILES = {
  'tasks/t1--a.md': taskMd('t1', { title: 'a', thread: 'chores' }),
  'threads/chores.md': threadMd('chores'),
  'threads/kaispan.md': threadMd('kaispan'),
  'threads/life.md': threadMd('life'),
}

describe('thread.rank 走现有 mutate', () => {
  it('旧主题文件（没有 rank）原样加载：快照里没有 rank 键，也不会被补成 0', async () => {
    const h = await start(FILES)
    const snap = await h.snapshot()
    for (const t of snap.threads as Record<string, unknown>[]) expect('rank' in t).toBe(false)
    expect(h.read('threads/kaispan.md')).toBe(threadMd('kaispan'))
  })

  it('update {rank} 写成一行；任务文件一个字节不动；快照带出 rank', async () => {
    const h = await start(FILES)
    const taskBefore = h.read('tasks/t1--a.md')
    const { status, body } = await h.mutate([{ id: 'kaispan', rev: await h.revOf('kaispan'), patch: { rank: 1024 } }], 'm-rank')
    expect(status).toBe(200)
    expect(body.results[0].ok).toBe(true)
    expect(h.read('threads/kaispan.md')).toBe(threadMd('kaispan').replace('state: active\n', 'state: active\nrank: 1024\n')) // 只多了一行
    expect(h.read('threads/kaispan.md')).toContain('rank: 1024')
    expect(h.read('tasks/t1--a.md')).toBe(taskBefore)
    expect(h.read('threads/chores.md')).toBe(threadMd('chores'))
    const t = ((await h.snapshot()).threads as Record<string, unknown>[]).find((x) => x.id === 'kaispan')
    expect(t).toMatchObject({ rank: 1024 })
  })

  it('一批多个主题一次写（整组换序用）：results 同序、全 ok；没碰的主题不动', async () => {
    const h = await start(FILES)
    const items = [
      { id: 'chores', rev: await h.revOf('chores'), patch: { rank: 1024 } },
      { id: 'kaispan', rev: await h.revOf('kaispan'), patch: { rank: 2048 } },
    ]
    const { body } = await h.mutate(items, 'm-two')
    expect(body.results.map((r: { ok: boolean }) => r.ok)).toEqual([true, true])
    expect(body.renumbered).toBeUndefined() // 主题没有重编号（重编号只管任务的同组）
    expect(h.read('threads/life.md')).toBe(threadMd('life'))
  })

  it('撤销「第一次排序」：patch {rank: null} 把字段删掉，文件回到原样（一个字节不差）', async () => {
    const h = await start(FILES)
    await h.mutate([{ id: 'kaispan', rev: await h.revOf('kaispan'), patch: { rank: 1024 } }])
    const { body } = await h.mutate([{ id: 'kaispan', rev: await h.revOf('kaispan'), patch: { rank: null } }])
    expect(body.results[0].ok).toBe(true)
    expect(h.read('threads/kaispan.md')).toBe(threadMd('kaispan'))
  })

  it('rank 不是有限数（字符串 / NaN 串）→ 400，什么都不写', async () => {
    const h = await start(FILES)
    const { status } = await h.mutate([{ id: 'kaispan', rev: await h.revOf('kaispan'), patch: { rank: 'first' } }])
    expect(status).toBe(400)
    expect(h.read('threads/kaispan.md')).toBe(threadMd('kaispan'))
  })
})
