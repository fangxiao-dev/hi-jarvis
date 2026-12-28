/*
 * 只有一套任务卡片。工作台、本周、挂历、全景画的都是 components/TaskCard——
 * 这条测试钉住「别的文件里不许再出现自己的卡」：标题（EditableTitle）、勾选圈（DoneCheck）、抓手只在 TaskCard 里渲染。
 * 在别处再画一张卡，就会再出现一套圆角、一套内部排版，同一列里的卡片又开始各长各的。
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const SRC = fileURLToPath(new URL('..', import.meta.url))
const walk = (d: string): string[] => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]))
const files = walk(SRC).filter((f) => f.endsWith('.tsx') && !f.includes('.test.'))
const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')

describe('只有一套任务卡片', () => {
  const uses = (tag: string) => files.filter((f) => strip(readFileSync(f, 'utf8')).includes(`<${tag}`)).map((f) => f.slice(SRC.length).split(String.fromCharCode(92)).join('/'))
  it('<EditableTitle 只在 TaskCard 里（任务标题只有一种画法）', () => {
    expect(uses('EditableTitle')).toEqual(['components/TaskCard.tsx'])
  })
  it('任务的勾选圈 <DoneCheck 只在 TaskCard 里', () => {
    expect(uses('DoneCheck')).toEqual(['components/TaskCard.tsx'])
  })
  it('挂历 / 全景 / 本周都通过 TaskCard 画卡，不自己写一张', () => {
    for (const f of ['views/CalendarView.tsx', 'views/PanoramaView.tsx']) expect(uses('TaskCard'), f).toContain(f)
    expect(uses('TaskCard')).toContain('components/dnd/DropZone.tsx') // 本周 / 今日 / 收件箱…的 SortableTask / DraggableTask 默认画的就是它
    expect(uses('TaskCard')).toContain('components/dnd/DndLayer.tsx') // 拖拽浮层也是它
  })
})
