/**
 * 测试夹具。canonical 样例是**手工拼**出来的（不用 serializeTask 生成，否则是循环论证）。
 * canonical = LF、无 BOM、单文档、无锚点；键序 id,title,status,do_on,due,rank,thread,parent,links；空字段省略。
 */
const STATUSES = ['todo', 'doing', 'blocked', 'done', 'dropped'] as const

const BODIES = [
  '',
  '一句备注\n',
  '- a\n- b\n\n**加粗** 和 `code`\n',
  '# 标题\n\n1. 第一\n2. 第二\n',
  'text\n\n---\n\n正文里的分隔线不是多文档\n',
]

export function canonicalSample(i: number): string {
  const lines = [`id: t${i}`, i % 3 === 0 ? `title: 整理报销材料 ${i}` : `title: Task ${i}`, `status: ${STATUSES[i % STATUSES.length]}`]
  if (i % 4 === 0) lines.push(`do_on: 2026-12-${String(1 + (i % 28)).padStart(2, '0')}`)
  else if (i % 4 === 1) lines.push(`do_on: 2026-W${String(1 + (i % 52)).padStart(2, '0')}`)
  if (i % 5 === 0) lines.push('due: 2027-01-10')
  lines.push(`rank: ${i % 2 ? i * 1024 : i * 1024 + 0.5}`)
  if (i % 3 === 1) lines.push('thread: product')
  if (i % 7 === 3) lines.push(`parent: t${i - 1}`)
  if (i % 6 === 2) lines.push('links:', '  - assets/a.png', '  - https://example.com/x')
  return `---\n${lines.join('\n')}\n---\n${BODIES[i % BODIES.length]}`
}

/** 带注释的 canonical 文件，用于「只改一行」测试。 */
export const COMMENTED = `---
# 键序和这行注释都必须保留
id: t1
title: 提交 proposal
status: todo
do_on: 2026-12-16
due: 2027-01-10
rank: 2048
thread: thesis
---
备注正文
`

export function changedLineCount(a: string, b: string): number {
  const x = a.split('\n')
  const y = b.split('\n')
  if (x.length !== y.length) return Math.max(x.length, y.length)
  return x.filter((l, k) => l !== y[k]).length
}
