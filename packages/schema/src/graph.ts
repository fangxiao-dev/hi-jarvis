/** 链（不是树）上的两个查询。只依赖 parent；数据里已有环也不会死循环。 */
type Node = { id: string; parent: string | null }

/** 所有后代（深度不限），不含自己。 */
export function descendantsOf<T extends Node>(tasks: readonly T[], id: string): T[] {
  const children = new Map<string, T[]>()
  for (const t of tasks) if (t.parent !== null) (children.get(t.parent) ?? children.set(t.parent, []).get(t.parent)!).push(t)
  const seen = new Set([id])
  const out: T[] = []
  const queue = [id]
  while (queue.length) {
    for (const c of children.get(queue.shift()!) ?? []) {
      if (seen.has(c.id)) continue
      seen.add(c.id)
      out.push(c)
      queue.push(c.id)
    }
  }
  return out
}

/** 把 id 挂到 newParent 下会不会成环：newParent 是 id 自己或它的后代。null（清空 parent）永远安全。 */
export function wouldCycle(tasks: readonly Node[], id: string, newParent: string | null): boolean {
  const parentOf = new Map(tasks.map((t) => [t.id, t.parent]))
  const seen = new Set<string>()
  for (let cur = newParent; cur !== null && cur !== undefined && !seen.has(cur); cur = parentOf.get(cur) ?? null) {
    if (cur === id) return true
    seen.add(cur)
  }
  return false
}
