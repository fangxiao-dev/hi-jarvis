/*
 * 勾完成圆圈的契约（第二十四轮）。起因：有人报「带子任务的卡勾不动、也没有任何反馈」——查下来不是故障，
 * 是 CONTEXT.md「父项不自动完成」的拦截：父项还有未完成的直接子项 → 先弹「一起完成 / 只完成这条」，不写任何文件。
 * 弹窗就是那条规则的反馈。这里钉住两件事，防止以后重构把它改成「悄悄吞掉」或「悄悄放过」：
 *   1. 有未完成直接子项 → 必须弹窗（setAsking），而不是直接 toggleDone，也不是什么都不做；
 *   2. 弹窗里两个出口都真的写东西：一起完成 = 父项 + 全部未完成直接子项（一次 commit）；只完成这条 = 只动父项。
 * 行为本身在浏览器里用真实指针验过（工作台各区 + 全景、鼠标 / 键盘 / 触摸）；这里是结构钉子。
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { openKidsOf } from '../domain/panorama'
import { TaskSchema } from '@itinerary/schema'
import { buildView } from '../domain/view'

const src = readFileSync(fileURLToPath(new URL('./DoneCheck.tsx', import.meta.url)), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')

describe('DoneCheck：父项有未完成子项时，点圈 = 弹窗（有反馈），不是静默', () => {
  it('勾选分支：未完成 且 有未完成直接子项 → setAsking(true)；否则才直接 toggleDone', () => {
    expect(src).toMatch(/onCheckedChange=\{\(\) => \(!done && openKids\.length \? setAsking\(true\) : void toggleDone\(task\.id\)\)\}/)
  })
  it('已完成的点它是重开，不拦（!done 在判断里）', () => {
    expect(src).toContain('!done && openKids.length')
  })
  it('弹窗文案说明原因：还有 N 条子项未完成', () => {
    expect(src).toContain('还有 {openKids.length} 条子项未完成')
  })
  it('「一起完成」= batchComplete([父项, ...未完成直接子项])，一次 commit；「只完成这条」= toggleDone(父项)，子项不动', () => {
    expect(src).toMatch(/batchComplete\(\[task\.id, \.\.\.openKids\.map\(\(k\) => k\.id\)\]/)
    expect(src).toMatch(/void toggleDone\(task\.id\)\s*\}\}\s*>\s*只完成这条/)
  })
  it('拦不拦只由 openKidsOf 说了算（工作台和全景共用，别处不再写一份）', () => {
    expect(src).toContain("openKidsOf(view, task.id)")
  })
})

describe('拦截规则本身：只看直接子项、已完成/已删不算', () => {
  const mk = (id: string, o = {}) => TaskSchema.parse({ id, title: id, status: 'todo', ...o })
  it('t4 → t2 → t3 链：t4 只看 t2（不跨层）；t2 完成后 t4 不再拦，哪怕 t3 还没完成', () => {
    const open = buildView([mk('t4'), mk('t2', { parent: 't4' }), mk('t3', { parent: 't2' })], [], [])
    expect(openKidsOf(open, 't4').map((t) => t.id)).toEqual(['t2'])
    expect(openKidsOf(open, 't2').map((t) => t.id)).toEqual(['t3'])
    const t2done = buildView([mk('t4'), mk('t2', { parent: 't4', status: 'done' }), mk('t3', { parent: 't2' })], [], [])
    expect(openKidsOf(t2done, 't4')).toEqual([])
  })
  it('子项全完成后父项不拦；叶子（含只是别人子项的叶子）不拦', () => {
    const v = buildView([mk('p'), mk('k', { parent: 'p', status: 'done' }), mk('leafkid', { parent: 'p' })], [], [])
    expect(openKidsOf(v, 'leafkid')).toEqual([])
    const all = buildView([mk('p'), mk('k', { parent: 'p', status: 'done' })], [], [])
    expect(openKidsOf(all, 'p')).toEqual([])
  })
})
