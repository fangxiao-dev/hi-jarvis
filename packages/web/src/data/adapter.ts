/*
 * Adapter：前端和后端之间唯一的接缝。端点形状的权威是 packages/server/contract/README.md，
 * 类型来自 @itinerary/schema（同一份 Zod）：
 *
 *   getSnapshot()  ↔ GET  /api/snapshot     全量 + errors[]
 *   mutate()       ↔ POST /api/mutate       {mutationId, items:[update | create | drop]} → 逐项结果
 *   subscribe()    ↔ GET  /api/events       SSE：{changed:[{id,rev}], removed:[], mutationId?}
 *   putWorkspace() ↔ PUT  /api/workspace    rev 乐观锁
 *
 * 实现有两个：httpAdapter（默认，连真后端）和 mockAdapter（`VITE_ADAPTER=mock`，测试 / 无后端时用）。
 * 约定：mutate 返回 200 + 逐项结果时【不抛】；只有传输层 / 4xx / 5xx 才 reject（commit 当作整批失败）。
 */
import type { ApiError, MutateRequest, MutateResponse, PutWorkspaceRequest, PutWorkspaceResult, ServerEvent, Snapshot } from '@/domain/types'

export interface SubscribeHandlers {
  onEvent: (e: ServerEvent) => void
  /** 连接（重新）建立。重连时调用方应当整体重取 snapshot——断线期间的事件不会补发。 */
  onOpen?: () => void
  /**
   * 连接出错（每次失败都会来一次，包括浏览器自己在重试期间）。实现负责重连，调用方只用它来**说真话**：
   * 连接状态指示、「断线了」的提示。不要在这里重连。
   */
  onError?: () => void
  /** 实现把重连次数用完、放弃了。调用方只能靠轮询兜底；之后需要重连就重新 subscribe。 */
  onGiveUp?: () => void
}

export interface Adapter {
  readonly kind: 'mock' | 'http'
  getSnapshot(): Promise<Snapshot>
  mutate(req: MutateRequest): Promise<MutateResponse>
  /** 返回取消订阅函数 */
  subscribe(h: SubscribeHandlers): () => void
  putWorkspace(req: PutWorkspaceRequest): Promise<PutWorkspaceResult>
}

export class AdapterError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    /** 服务端的错误体（`{error, message, issues?, ids?}`）。400 的 issues[] / 404 的 ids[] 在这里。 */
    readonly body?: ApiError,
  ) {
    super(message)
    this.name = 'AdapterError'
  }
}
