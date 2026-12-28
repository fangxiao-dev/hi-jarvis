/** 主题改名（第十九轮）：走现有 POST /api/mutate 的 update；只动 frontmatter 的 title，id 和文件名不跟着变，任务文件不动。 */
import { describe, expect, it } from 'vitest'
import { start, taskMd, threadMd } from './helpers'

const FILES = {
  'tasks/t1--a.md': taskMd('t1', { title: 'a', thread: 'kaispan' }),
  'threads/chores.md': threadMd('chores'),
  'threads/kaispan.md': threadMd('kaispan'),
}

describe('thread.title 改名走现有 mutate', () => {
  it('update {title}：文件名仍是 threads/kaispan.md、id 不变、只有 title 那一行变；任务和别的主题一个字节不动', async () => {
    const h = await start(FILES)
    const task = h.read('tasks/t1--a.md')
    const before = h.read('threads/kaispan.md')
    const { status, body } = await h.mutate([{ id: 'kaispan', rev: await h.revOf('kaispan'), patch: { title: '开跨' } }], 'm-rn')
    expect(status).toBe(200)
    expect(body.results[0].ok).toBe(true)
    const after = h.read('threads/kaispan.md')
    expect(after).toContain('id: kaispan')
    expect(after).toContain('title: 开跨')
    expect(after.split('\n').filter((l, i) => l !== before.split('\n')[i])).toHaveLength(1) // 恰好一行不同
    expect(h.read('tasks/t1--a.md')).toBe(task)
    expect(h.read('threads/chores.md')).toBe(threadMd('chores'))
    expect(h.exists('threads/kaispan.md')).toBe(true)
    expect(h.exists('threads/开跨.md')).toBe(false)
    const snap = await h.snapshot()
    expect((snap.threads as { id: string; title: string }[]).find((t) => t.id === 'kaispan')).toMatchObject({ id: 'kaispan', title: '开跨' })
  })
  it('撤销 = 把 title 写回去：文件逐字回原样', async () => {
    const h = await start(FILES)
    const before = h.read('threads/kaispan.md')
    await h.mutate([{ id: 'kaispan', rev: await h.revOf('kaispan'), patch: { title: '开跨' } }])
    await h.mutate([{ id: 'kaispan', rev: await h.revOf('kaispan'), patch: { title: 'KAISPAN' } }])
    expect(h.read('threads/kaispan.md')).toBe(before)
  })
  it('空 title 被服务端拒（400），什么都不写——前端回退原值是第一道，这是第二道', async () => {
    const h = await start(FILES)
    const { status } = await h.mutate([{ id: 'kaispan', rev: await h.revOf('kaispan'), patch: { title: '' } }])
    expect(status).toBe(400)
    expect(h.read('threads/kaispan.md')).toBe(threadMd('kaispan'))
  })
})
