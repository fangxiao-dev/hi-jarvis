/* 标题会进文件名：行内 Markdown 的标记（星号 / 反引号 / 转义）不许出现在文件名里。 */
import { describe, expect, it } from 'vitest'
import { slugify, stripInlineMarks } from '../src/service'

describe('slugify：标题 → 文件名', () => {
  it('反引号和星号剥掉；代码里的内容保留', () => {
    expect(slugify('`qa:document` 这种命令怎么实现的')).toBe('qa-document-这种命令怎么实现的')
    expect(slugify('修 `lint` 的 **根因**')).toBe('修-lint-的-根因')
  })
  it('结果里不可能有 * 或反引号（含转义形式）', () => {
    for (const t of ['**a**', '`b`', '\*c\*', '\`d\`', 'e*f', 'g`h', '**`i`**', '``']) {
      expect(slugify(t), t).not.toMatch(/[*`\\]/)
    }
  })
  it('转义不会留下孤零零的分隔：\*x\* → x', () => {
    expect(slugify('\*x\*')).toBe('x')
    expect(stripInlineMarks('\*x\*')).toBe('x')
  })
  it('纯标记的标题 → 空 slug（调用方回退到 kind）', () => {
    expect(slugify('**``**')).toBe('')
  })
  it('没有标记的标题行为不变', () => {
    expect(slugify('提交课程大作业')).toBe('提交课程大作业')
    expect(slugify('pdf + kasse csv')).toBe('pdf-kasse-csv')
  })
})
