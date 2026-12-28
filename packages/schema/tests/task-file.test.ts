import { describe, expect, it } from 'vitest'
import { TaskFileError, isCanonical, parseTaskFile, serializeTask } from '../src/index'
import { COMMENTED, canonicalSample, changedLineCount } from './helpers'

const roundtrip = (raw: string) => serializeTask(parseTaskFile(raw).task, raw)

describe('parseTaskFile', () => {
  it('解析字段；正文即 notes；rev 是内容 hash', () => {
    const { task, rev } = parseTaskFile(COMMENTED)
    expect(task).toMatchObject({ id: 't1', title: '提交 proposal', status: 'todo', do_on: '2026-12-16', due: '2027-01-10', rank: 2048, thread: 'thesis' })
    expect(task.notes).toBe('备注正文\n')
    expect(rev).toBeTruthy()
    expect(parseTaskFile(COMMENTED).rev).toBe(rev)
    expect(parseTaskFile(COMMENTED.replace('2048', '2049')).rev).not.toBe(rev)
  })

  it('正文里的 --- 分隔线不会被当成 frontmatter 结束或多文档', () => {
    expect(parseTaskFile(canonicalSample(4)).task.notes).toContain('---')
  })
})

describe('canonical 往返', () => {
  it('50 个 canonical 样例 parse → serialize 逐字节相同', () => {
    for (let i = 0; i < 50; i++) {
      const raw = canonicalSample(i)
      expect(isCanonical(raw), `sample ${i}`).toBe(true)
      expect(roundtrip(raw), `sample ${i}`).toBe(raw)
    }
  })

  it('只改 do_on：diff 只有那一行，注释与键序保留', () => {
    const { task } = parseTaskFile(COMMENTED)
    const out = serializeTask({ ...task, do_on: '2026-12-17' }, COMMENTED)
    expect(changedLineCount(COMMENTED, out)).toBe(1)
    expect(out).toContain('do_on: 2026-12-17')
    expect(out).toContain('# 键序和这行注释都必须保留')
  })

  it('清空 do_on 时保留其行内注释和其他键的注释', () => {
    const raw = COMMENTED.replace('do_on: 2026-12-16', 'do_on: 2026-12-16 # 承诺')
    const { task } = parseTaskFile(raw)
    const out = serializeTask({ ...task, do_on: null }, raw)
    expect(out).toContain('# 承诺')
    expect(out).toContain('# 键序和这行注释都必须保留')
    expect(parseTaskFile(out).task.do_on).toBe(null)
  })

  it('改 notes 只动正文，frontmatter 不变', () => {
    const { task } = parseTaskFile(COMMENTED)
    const out = serializeTask({ ...task, notes: '新备注\n' }, COMMENTED)
    expect(out).toBe(COMMENTED.replace('备注正文', '新备注'))
  })
})

describe('非 canonical 输入：不报错，规范化一次，之后稳定', () => {
  const messy: Record<string, string> = {
    CRLF: COMMENTED.replace(/\n/g, '\r\n'),
    BOM: '﻿' + COMMENTED,
    多余空格: COMMENTED.replace('id: t1', 'id   :   t1'),
    中文引号: COMMENTED.replace('title: 提交 proposal', 'title   :   提交 “proposal” 初稿'),
    行内flow: COMMENTED.replace('rank: 2048', 'links: [ assets/a.png,assets/b.png ]\nrank: 2048'),
  }

  it.each(Object.keys(messy))('%s', (name) => {
    const raw = messy[name]
    expect(isCanonical(raw)).toBe(false)
    const once = roundtrip(raw)
    expect(isCanonical(once)).toBe(true)
    expect(once).not.toMatch(/\r|﻿/)
    expect(once).toContain('# 键序和这行注释都必须保留')
    expect(parseTaskFile(once).task).toEqual(parseTaskFile(raw).task)
    expect(roundtrip(once)).toBe(once) // 第二次往返稳定
  })
})

describe('明确拒绝并给可读错误', () => {
  const wrap = (yaml: string, body = '') => `---\n${yaml}\n---\n${body}`

  it('frontmatter 内多文档', () => {
    const raw = wrap('id: t1\ntitle: a\n--- # second\nid: t2\ntitle: b')
    expect(() => parseTaskFile(raw)).toThrow(TaskFileError)
    expect(() => parseTaskFile(raw)).toThrow(/多文档|multiple documents/i)
  })

  it('含锚点/别名', () => {
    const raw = wrap('id: t1\ntitle: &a x\nthread: *a')
    expect(() => parseTaskFile(raw)).toThrow(TaskFileError)
    expect(() => parseTaskFile(raw)).toThrow(/锚点|anchor|alias/i)
  })

  it('没有 frontmatter / 没闭合', () => {
    expect(() => parseTaskFile('just text')).toThrow(TaskFileError)
    expect(() => parseTaskFile('---\nid: t1\ntitle: x\n')).toThrow(TaskFileError)
  })

  it('非法枚举：错误指明字段和原值', () => {
    expect(() => parseTaskFile(wrap('id: t1\ntitle: x\nstatus: finished'))).toThrow(/status.*finished|finished.*status/s)
  })

  it('非法周 2026-W60：错误指明字段和原值', () => {
    expect(() => parseTaskFile(wrap('id: t1\ntitle: x\ndo_on: 2026-W60'))).toThrow(/do_on.*2026-W60|2026-W60.*do_on/s)
  })

  it('缺 title / 缺 id', () => {
    expect(() => parseTaskFile(wrap('id: t1'))).toThrow(/title/)
    expect(() => parseTaskFile(wrap('title: x'))).toThrow(/id/)
  })

  it('serializeTask 不会写出非法 task', () => {
    const { task } = parseTaskFile(COMMENTED)
    expect(() => serializeTask({ ...task, do_on: '2026-W60' }, COMMENTED)).toThrow(/do_on/)
  })
})

describe('旧文件里的 status: inbox（ADR-0013）', () => {
  const legacy = '---\nid: t9\ntitle: 旧收件箱里的\nstatus: inbox\nrank: 1\n---\n备注\n'

  it('读成 todo；文件本身仍是 canonical（不是「格式被规范化」）', () => {
    expect(parseTaskFile(legacy).task.status).toBe('todo')
    expect(isCanonical(legacy)).toBe(true)
  })

  it('这个任务下一次被写入时，磁盘上的 inbox 变成 todo——只改那一行，其余原样', () => {
    const { task } = parseTaskFile(legacy)
    const out = serializeTask({ ...task, rank: 2 }, legacy)
    expect(out).toBe(legacy.replace('status: inbox', 'status: todo').replace('rank: 1', 'rank: 2'))
    expect(changedLineCount(legacy, out)).toBe(2)
    expect(parseTaskFile(out).task.status).toBe('todo')
    // 写过一次之后稳定：再写不会再碰 status
    expect(serializeTask(parseTaskFile(out).task, out)).toBe(out)
  })

  it('没有 status 行的文件（缺省 todo）不会因为写别的字段被硬塞一行 status', () => {
    const raw = '---\nid: t8\ntitle: x\nrank: 1\n---\n'
    const out = serializeTask({ ...parseTaskFile(raw).task, rank: 2 }, raw)
    expect(out).not.toContain('status')
    expect(parseTaskFile(raw).task.status).toBe('todo')
  })
})
