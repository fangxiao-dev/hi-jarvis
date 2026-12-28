/**
 * ADR-0014：配置里不存在空栏。磁盘上的旧文件可能带空栏（用户把一栏拖空时旧版本是留着的）——读时压缩，磁盘只在下一次 PUT 才变；rev 仍是原文的 sha。
 */
import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { start, taskMd, type Json } from './helpers'

const sha = (s: string) => createHash('sha256').update(s).digest('hex')
const WITH_EMPTY = {
  breakpoint: 1280,
  spans: { main: 44, side: 28, rail: 28 },
  columns: [
    { span: 'side', width: 33.64, widgets: [{ widget: 'TodayList', title: '今日' }, { widget: 'Overdue', title: '逾期' }] },
    { span: 'main', width: 35.98, widgets: [{ widget: 'WeekList', title: '本周' }] },
    { span: 'rail', width: 30.38, sticky: true, widgets: [] },
  ],
}
const COMPACT = { ...WITH_EMPTY, columns: WITH_EMPTY.columns.slice(0, 2) }
const RAW = `${JSON.stringify(WITH_EMPTY, null, 2)}\n`

describe('workspace 空栏', () => {
  it('GET 给的是压缩后的配置；rev 仍是原文的 sha；磁盘没被动', async () => {
    const h = await start({ 'tasks/t1.md': taskMd('t1'), 'workspace.json': RAW })
    const ws = (await (await h.request('GET', '/api/workspace')).json()) as Json
    expect(ws).toEqual({ config: COMPACT, rev: sha(RAW) })
    expect(h.read('workspace.json')).toBe(RAW)
  })

  it('PUT 一份带空栏的配置：落盘的是压缩后的', async () => {
    const h = await start({ 'tasks/t1.md': taskMd('t1'), 'workspace.json': RAW })
    const put = await h.request('PUT', '/api/workspace', { config: WITH_EMPTY, rev: sha(RAW) })
    expect(((await put.json()) as Json).ok).toBe(true)
    expect(JSON.parse(h.read('workspace.json'))).toEqual(COMPACT)
  })
})
