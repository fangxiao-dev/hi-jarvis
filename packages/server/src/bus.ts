import type { ServerEvent } from '@itinerary/schema'

export interface Subscriber {
  send(ev: ServerEvent): void
  end(): void
}

/**
 * SSE 事件的唯一出口。调用方的纪律：**先更新索引，再 emit**（否则前端收到事件去拉 snapshot 会拿到旧数据）。
 * 去重不在这里做：事件只由「索引的可见集合真的变了」产生，所以同一个 (id, rev) 天然只会出现一次。
 */
export class EventBus {
  private subs = new Set<Subscriber>()

  subscribe(s: Subscriber): () => void {
    this.subs.add(s)
    return () => void this.subs.delete(s)
  }

  emit(ev: ServerEvent): void {
    if (!ev.changed.length && !ev.removed.length) return
    for (const s of this.subs) {
      try {
        s.send(ev)
      } catch {
        this.subs.delete(s) // 写失败的连接（对端已断）直接丢掉
      }
    }
  }

  closeAll(): void {
    for (const s of this.subs) {
      try {
        s.end()
      } catch {
        /* 已关闭 */
      }
    }
    this.subs.clear()
  }
}
