/*
 * 维度（dimension）：thread、due …… 是任何 widget 都能用的分组/筛选/展示维度（CONTEXT.md「Thread 是视图的一个维度」）。
 *
 * ctxDims 照搬原型：widget 的 groupBy 已经在分组头里说了「这一组是哪个维度」，
 * 卡片就不许再重复这个维度（否则每张卡都挂一遍同一个主题名）。
 * 关键：这里完全不认识「thread」这个词——是 groupBy 里写了什么维度，就藏什么维度。
 * groupBy 能写什么由服务端的 schema 决定（目前只有 'thread'；'due' 只是卡片维度，不能分组）。
 * 以后 schema 加了新的 groupBy 值，只要卡片维度表里有同名项，它自动被藏，不用改这个函数。
 */
import type { DimKey, GroupBy, Task, WidgetConfig } from './types'
import type { View } from './view'

/** 卡片上要藏掉的维度（卡片维度表的键）。ctxDims 只会往里放 groupBy 的取值，也就是服务端认的那些。 */
export type HideDims = Partial<Record<DimKey, true>>

export function ctxDims(cfg: Pick<WidgetConfig, 'groupBy' | 'filter'> | undefined): HideDims {
  const d: HideDims = {}
  // groupBy：分组头已经说了「这一组是哪个维度」
  if (cfg?.groupBy) d[cfg.groupBy] = true
  // filter：整个 widget 都只有这一个取值（标题旁的「主题：产品」徽标已经说了）——每张卡再挂一遍就是冗余。
  // 同样不认识具体维度名：filter 里写了哪个维度、且有取值，就藏哪个。
  for (const [k, v] of Object.entries(cfg?.filter ?? {})) if (v) d[k as DimKey] = true
  return d
}

export interface Group {
  dim: GroupBy
  /** 该维度上的取值；null = 该维度为空（如「未分类」），固定排最后 */
  key: string | null
  list: Task[]
}
type Grouper = (list: Task[], v: View) => Group[]

/** 每个可分组维度一个分组函数。渲染器只按 cfg.groupBy 查表，不写 if (groupBy === 'thread')。 */
const GROUPERS: Record<GroupBy, Grouper> = {
  thread: (list, v) => {
    // 顺序：Thread 实体的声明顺序，未分类（null）固定排最后
    const keys: (string | null)[] = [...v.threads.map((t) => t.id), null]
    const out: Group[] = []
    for (const k of keys) {
      const g = list.filter((t) => (t.thread && v.threadById.has(t.thread) ? t.thread : null) === k)
      if (g.length) out.push({ dim: 'thread', key: k, list: g })
    }
    return out
  },
}

/** 该维度不可分组（或没配 groupBy）→ null，调用方走平铺。 */
export function groupTasks(list: Task[], v: View, dim: GroupBy | undefined): Group[] | null {
  const g = dim ? GROUPERS[dim] : undefined
  return g ? g(list, v) : null
}

