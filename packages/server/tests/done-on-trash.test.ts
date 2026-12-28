import { describe, expect, it } from 'vitest'
import { start } from './helpers'

describe('drop and restore preserve completion facts', () => {
  it('preserves the original completion date in trash and after restore', async () => {
    const raw = '---\nid: dated\ntitle: dated\nstatus: done\ndone_on: 2020-01-02\nrank: 1024\n---\n'
    const h = await start({ 'tasks/dated.md': raw })
    const d = (await h.mutate([{ op: 'drop', id: 'dated', rev: await h.revOf('dated') }])).body.results[0]
    expect(d.ok).toBe(true)
    expect(h.read(d.trashed.trash)).toBe(raw.replace('status: done', 'status: dropped'))
    const r = (await h.mutate([{ op: 'restore', id: 'dated', rev: d.newRev, trashed: d.trashed }])).body.results[0]
    expect(r.ok).toBe(true)
    expect(h.read('tasks/dated.md')).toBe(raw)
  })
  it('preserves completion date when status is directly set to dropped', async () => {
    const raw = '---\nid: dated\ntitle: dated\nstatus: done\ndone_on: 2020-01-02\nrank: 1024\n---\n'
    const h = await start({ 'tasks/dated.md': raw })
    const r = (await h.mutate([{ id: 'dated', rev: await h.revOf('dated'), patch: { status: 'dropped' } }])).body.results[0]
    expect(r.ok).toBe(true)
    expect(h.read('tasks/dated.md')).toBe(raw.replace('status: done', 'status: dropped'))
  })
  it('does not let a non-status update overwrite completion facts', async () => {
    const raw = '---\nid: dated\ntitle: dated\nstatus: done\ndone_on: 2020-01-02\nrank: 1024\n---\n'
    const h = await start({ 'tasks/dated.md': raw })
    const r = (await h.mutate([{ id: 'dated', rev: await h.revOf('dated'), patch: { title: 'renamed', done_on: '2021-01-02' } }])).body.results[0]
    expect(r.ok).toBe(true)
    expect(h.read('tasks/dated.md')).toBe(raw.replace('title: dated', 'title: renamed'))
  })
  it('does not invent a completion date for a legacy task', async () => {
    const raw = '---\nid: legacy\ntitle: legacy\nstatus: done\nrank: 1024\n---\n'
    const h = await start({ 'tasks/legacy.md': raw })
    const d = (await h.mutate([{ op: 'drop', id: 'legacy', rev: await h.revOf('legacy') }])).body.results[0]
    expect(d.ok).toBe(true)
    expect(h.read(d.trashed.trash)).toBe(raw.replace('status: done', 'status: dropped'))
    const r = (await h.mutate([{ op: 'restore', id: 'legacy', rev: d.newRev, trashed: d.trashed }])).body.results[0]
    expect(r.ok).toBe(true)
    expect(h.read('tasks/legacy.md')).toBe(raw)
  })
})
