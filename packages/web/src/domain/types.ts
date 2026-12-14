/*
 * 前端的类型入口。**这里不定义任何实体 / 契约类型**——全部来自 @itinerary/schema（Zod 单一真相，AGENTS.md 约定 6）。
 * 这个文件只做两件事：给 schema 的类型起前端习惯的名字（CalEvent 避免和 DOM 的 Event 撞名），
 * 以及声明纯前端的类型（Patch / Entity / DimKey）。改实体字段 = 去改 packages/schema/src/entities.ts。
 */
import type { Event, Task, Thread, WorkspaceConfig } from '@itinerary/schema/browser'

export type {
  ApiError,
  EntityKind,
  MutateItem,
  MutateRequest,
  MutateResponse,
  MutateResult,
  PutWorkspaceRequest,
  PutWorkspaceResult,
  ServerEvent,
  Snapshot,
  SnapshotError,
  Task,
  Thread,
  Trashed,
  RenumberReport,
  WorkspaceConfig,
} from '@itinerary/schema/browser'

export type CalEvent = Event
export type Entity = Task | CalEvent | Thread

export type TaskStatus = Task['status']

/** 要改的字段子集。键必须是实体的真实字段；值由服务端（同一份 Zod）校验。 */
export type Patch = Record<string, unknown>

export type WidgetConfig = WorkspaceConfig['columns'][number]['widgets'][number]

/** 服务端接受的 groupBy（来自 schema 的 WidgetConfigSchema）。目前只有 thread。 */
export type GroupBy = NonNullable<WidgetConfig['groupBy']>

/**
 * 卡片上的维度键。注意它比 GroupBy 多一个 'due'：due 只是卡片上的一个 chip，**不能 groupBy**
 * （服务端的 WorkspaceConfigSchema 只认 'thread'，写 'due' 会让整份 workspace.json 回落默认）。
 */
export type DimKey = GroupBy | 'due'
