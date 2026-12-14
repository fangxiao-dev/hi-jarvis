/** 按 key 串行：同 key 的任务排队依次执行，不同 key 互不阻塞。前一个任务失败不影响后一个。 */
export class KeyedQueue {
  private tails = new Map<string, Promise<void>>()

  run<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.tails.get(key) ?? Promise.resolve()
    const next = prev.then(() => fn())
    const tail = next.then(
      () => undefined,
      () => undefined,
    )
    this.tails.set(key, tail)
    void tail.then(() => {
      if (this.tails.get(key) === tail) this.tails.delete(key)
    })
    return next
  }
}

export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))
