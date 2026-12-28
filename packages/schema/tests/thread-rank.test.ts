import { describe, expect, it } from 'vitest'
import { ThreadSchema, parseEntityFile, serializeEntity, validatePatch } from '../src'

const RAW = '---\nid: kaispan\ntitle: KaiSpan\ndomain: work\ncolor: "#2563eb"\nstate: active\n---\n'

describe('ThreadSchema.rank：可选、不补默认值', () => {
  it('旧文件没有 rank：解析后没有这个键（不是 0，也不是 null），原样写回一个字节不差', () => {
    const { entity } = parseEntityFile('thread', RAW)
    expect('rank' in entity).toBe(false)
    expect(serializeEntity('thread', entity, RAW)).toBe(RAW)
  })
  it('有 rank 的文件解析出数字；加 / 改 / 删（null）都只动这一行，键序在末尾', () => {
    const withRank = serializeEntity('thread', { ...parseEntityFile('thread', RAW).entity, rank: 1024 }, RAW)
    expect(withRank).toBe(RAW.replace('state: active\n', 'state: active\nrank: 1024\n'))
    expect((parseEntityFile('thread', withRank).entity as { rank?: number }).rank).toBe(1024)
    const changed = serializeEntity('thread', { ...parseEntityFile('thread', withRank).entity, rank: 1536.5 }, withRank)
    expect(changed).toContain('rank: 1536.5')
    const removed = serializeEntity('thread', { ...parseEntityFile('thread', changed).entity, rank: null }, changed)
    expect(removed).toBe(RAW)
  })
  it('patch 校验：数字 / null 合法；字符串、Infinity 不合法', () => {
    expect(validatePatch('thread', { rank: 3 })).toEqual([])
    expect(validatePatch('thread', { rank: -1024.5 })).toEqual([])
    expect(validatePatch('thread', { rank: null })).toEqual([])
    expect(validatePatch('thread', { rank: 'a' }).length).toBeGreaterThan(0)
    expect(validatePatch('thread', { rank: Infinity }).length).toBeGreaterThan(0)
  })
  it('ThreadSchema.parse 缺省不补 rank', () => {
    expect('rank' in ThreadSchema.parse({ id: 'x', title: 'X', domain: 'work', color: '#000' })).toBe(false)
  })
})
