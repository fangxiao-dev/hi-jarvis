import { orderThreads } from './threadOrder'
import type { CalEvent, Task, Thread } from './types'

/** 乐观叠加之后、UI 看到的世界。纯数据，查询函数都是它的纯函数（「视图即查询」）。 */
export interface View {
  tasks: Task[]
  events: CalEvent[]
  threads: Thread[]
  taskById: Map<string, Task>
  threadById: Map<string, Thread>
  /** 直接子项（链：只数一跳，不跨层汇总） */
  childrenOf: Map<string, Task[]>
}

export function buildView(tasks: Task[], events: CalEvent[], rawThreads: Thread[]): View {
  // 主题的先后次序（分组头、主题菜单都按它）：有 rank 的在前按 rank，没有的在后保持文件名字母序——见 threadOrder.ts
  const threads = orderThreads(rawThreads)
  const taskById = new Map(tasks.map((t) => [t.id, t]))
  const threadById = new Map(threads.map((t) => [t.id, t]))
  const childrenOf = new Map<string, Task[]>()
  for (const t of tasks) {
    if (!t.parent) continue
    const arr = childrenOf.get(t.parent)
    if (arr) arr.push(t)
    else childrenOf.set(t.parent, [t])
  }
  return { tasks, events, threads, taskById, threadById, childrenOf }
}
