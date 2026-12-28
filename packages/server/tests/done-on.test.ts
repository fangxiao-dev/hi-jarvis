import { describe, it, expect } from 'vitest'
import { start, taskMd } from './helpers'

const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}` }

describe('done_on transitions', () => {
  it('records completion, preserves on title edit, and removes on reopening', async () => {
    const h = await start({ 'tasks/t1.md': taskMd('t1') })
    let r = await h.mutate([{ id: 't1', rev: await h.revOf('t1'), patch: { status: 'done' } }])
    expect(r.body.results[0].ok).toBe(true)
    expect(h.read('tasks/t1.md')).toContain(`done_on: ${today()}`)
    const date = (await h.snapshot()).tasks[0].done_on
    r = await h.mutate([{ id: 't1', rev: await h.revOf('t1'), patch: { title: 'renamed' } }])
    expect(r.body.results[0].ok).toBe(true)
    expect((await h.snapshot()).tasks[0].done_on).toBe(date)
    r = await h.mutate([{ id: 't1', rev: await h.revOf('t1'), patch: { status: 'todo' } }])
    expect(r.body.results[0].ok).toBe(true)
    expect(h.read('tasks/t1.md')).not.toContain('done_on:')
  })
  it('records every task in a batch', async () => {
    const h = await start({ 'tasks/a.md': taskMd('a'), 'tasks/b.md': taskMd('b') })
    const r = await h.mutate(await Promise.all(['a','b'].map(async id => ({ id, rev: await h.revOf(id), patch: { status: 'done' } }))))
    expect(r.body.results.every((x: {ok: boolean}) => x.ok)).toBe(true)
    for (const id of ['a','b']) expect(h.read(`tasks/${id}.md`)).toContain(`done_on: ${today()}`)
  })
})
