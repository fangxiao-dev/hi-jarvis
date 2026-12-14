/*
 * 连接状态：顶栏那个小指示读它。**说真话**，但不吓人——
 *
 * 两路信号，缺一不可：
 *   sse     实时通道（EventSource）本身的状态：connecting（还没连上过）/ open / error（出错，正在重连）/ gaveUp（重连次数用完）
 *   fetchOk 最近一次取快照是否成功。为什么要它：Vite 开发代理在后端被杀之后**不会**关掉已建立的 SSE 连接
 *           （实测 25s+ 页面里 readyState 一直是 1，没有任何 error 事件），只有取数请求会拿到 502。
 *           单看 SSE 会一直显示「已连接」。
 *
 * 展示相位 phase：
 *   connected     两路都好
 *   connecting    还没第一次 open（启动瞬间）
 *   reconnecting  有一路不好，不到 DOWN_AFTER_MS —— 多数是服务重启、笔记本合盖这类几秒的事，别吓人
 *   down          不好超过 DOWN_AFTER_MS，或实时通道放弃重连 —— 页面实际只剩 15s 轮询（后台标签页连轮询都没有）
 *
 * 断线期间磁盘上的改动不会丢（重连的 onOpen 会整体重拉快照），所以这里只告知，不弹窗、不红框。
 */
import { create } from 'zustand'

export const DOWN_AFTER_MS = 10_000

export type SseState = 'connecting' | 'open' | 'error' | 'gaveUp'
export type ConnPhase = 'connected' | 'connecting' | 'reconnecting' | 'down'

interface ConnState {
  sse: SseState
  fetchOk: boolean
  /** 从什么时候起一直不好（两路都好了就是 null） */
  troubleSince: number | null
  phase: ConnPhase
  setSse(s: SseState): void
  setFetchOk(ok: boolean): void
  /** 测试 / 重新订阅时回到初始 */
  reset(): void
}

let timer: ReturnType<typeof setTimeout> | undefined

export const useConn = create<ConnState>((set, get) => {
  /** 按两路信号重算 phase；不好的时候安排一次「到点转 down」。 */
  const recompute = (patch: Partial<Pick<ConnState, 'sse' | 'fetchOk'>>) => {
    const s = { ...get(), ...patch }
    clearTimeout(timer)
    const bad = s.sse === 'error' || s.sse === 'gaveUp' || !s.fetchOk
    if (!bad) {
      set({ ...patch, troubleSince: null, phase: s.sse === 'open' ? 'connected' : 'connecting' })
      return
    }
    const since = s.troubleSince ?? Date.now()
    const left = DOWN_AFTER_MS - (Date.now() - since)
    if (s.sse === 'gaveUp' || left <= 0) {
      set({ ...patch, troubleSince: since, phase: 'down' })
      return
    }
    set({ ...patch, troubleSince: since, phase: 'reconnecting' })
    timer = setTimeout(() => recompute({}), left)
  }

  return {
    sse: 'connecting',
    fetchOk: true,
    troubleSince: null,
    phase: 'connecting',
    setSse: (sse) => recompute({ sse }),
    setFetchOk: (fetchOk) => recompute({ fetchOk }),
    reset() {
      clearTimeout(timer)
      set({ sse: 'connecting', fetchOk: true, troubleSince: null, phase: 'connecting' })
    },
  }
})
