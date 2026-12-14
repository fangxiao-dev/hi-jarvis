import { z } from 'zod'
import { isValidDay, isValidDoOn } from './do-on'

// 注意：这里一律不用 .transform()——z.toJSONSchema 无法表示 transform，
// 而同一份 schema 还要派生给 agent 工具入参。规范化放在 task-file 层，不放在 schema 里。

export const DaySchema = z.string().refine(isValidDay, { message: '应为有效日期 YYYY-MM-DD（不含时刻）' })

/** 空 do_on 只用 null 表示；空串不接受（YAML 里留空解析出来就是 null）。 */
export const DoOnSchema = z
  .string()
  .nullable()
  .refine((v) => v === null || (v !== '' && isValidDoOn(v)), { message: '应为 YYYY-MM-DD、有效的 YYYY-Www，或留空' })

export const TASK_STATUSES = ['inbox', 'todo', 'doing', 'blocked', 'done', 'dropped'] as const
export const EVENT_KINDS = ['deadline', 'appointment', 'milestone', 'anniversary'] as const
export const THREAD_DOMAINS = ['work', 'personal', 'side'] as const
export const THREAD_STATES = ['active', 'hidden'] as const

export const TaskSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  status: z.enum(TASK_STATUSES).default('inbox'),
  do_on: DoOnSchema.default(null),
  due: DaySchema.nullable().default(null),
  rank: z.number().finite().default(0),
  thread: z.string().min(1).nullable().default(null),
  parent: z.string().min(1).nullable().default(null),
  links: z.array(z.string().min(1)).default([]),
  notes: z.string().default(''),
})
export type Task = z.output<typeof TaskSchema>

export const EventSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  date: DaySchema,
  end_date: DaySchema.nullable().default(null),
  kind: z.enum(EVENT_KINDS),
  thread: z.string().min(1).nullable().default(null),
})
export type Event = z.output<typeof EventSchema>

export const ThreadSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  domain: z.enum(THREAD_DOMAINS),
  color: z.string().min(1),
  state: z.enum(THREAD_STATES).default('active'),
  canvas: z.string().min(1).nullable().default(null),
})
export type Thread = z.output<typeof ThreadSchema>

/** 形状照原型：columns[].span 引用 spans 的键；widgets[]{widget,title,groupBy,filter}。没有 x/y。 */
export const WidgetConfigSchema = z.object({
  widget: z.string().min(1),
  title: z.string(),
  groupBy: z.literal('thread').optional(),
  filter: z.object({ thread: z.string().nullable().optional() }).optional(),
})

export const WorkspaceConfigSchema = z.object({
  breakpoint: z.number(),
  spans: z.record(z.string(), z.number()),
  columns: z.array(z.object({ span: z.string(), widgets: z.array(WidgetConfigSchema) })),
})
export type WorkspaceConfig = z.output<typeof WorkspaceConfigSchema>
