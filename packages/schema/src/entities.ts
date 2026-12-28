import { z } from 'zod'
import { isValidDay, isValidDoOn } from './do-on'

// 注意：这里一律不用 .transform()——z.toJSONSchema 无法表示 transform，
// 而同一份 schema 还要派生给 agent 工具入参。规范化放在 task-file 层，不放在 schema 里。
// 唯一的例外是 status 的 legacyStatus 预处理（旧值 inbox → todo，ADR-0013）：它让旧文件读得进来；z.toJSONSchema 对它照常工作（派生出来的枚举里没有 inbox，已验证）。

export const DaySchema = z.string().refine(isValidDay, { message: '应为有效日期 YYYY-MM-DD（不含时刻）' })

/** 空 do_on 只用 null 表示；空串不接受（YAML 里留空解析出来就是 null）。 */
export const DoOnSchema = z
  .string()
  .nullable()
  .refine((v) => v === null || (v !== '' && isValidDoOn(v)), { message: '应为 YYYY-MM-DD、有效的 YYYY-Www，或留空' })

export const TASK_STATUSES = ['todo', 'doing', 'blocked', 'done', 'dropped'] as const
/** ADR-0013：`inbox` 已删除。旧值读成 `todo`（它的唯一出口本来就是「看过了 → todo」）；其它值原样交给枚举校验。 */
export const legacyStatus = (v: unknown): unknown => (v === 'inbox' ? 'todo' : v)

export const EVENT_KINDS = ['deadline', 'appointment', 'milestone', 'anniversary'] as const
export const THREAD_DOMAINS = ['work', 'personal', 'side'] as const
export const THREAD_STATES = ['active', 'hidden'] as const

export const TaskSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  // 旧文件 / 旧写入方还会写 `status: inbox`（ADR-0013 之前的取值）：读成 todo。这是整个系统里唯一一处兼容，别的地方不许再出现 inbox。
  // 注意它改的是**读到的值**，磁盘上的 `inbox` 要到这个任务下一次被写入时才会变成 `todo`（task-file.ts 的 serializeTask 保证这一点）。
  status: z.preprocess(legacyStatus, z.enum(TASK_STATUSES).default('todo')),
  do_on: DoOnSchema.default(null),
  done_on: DaySchema.optional(),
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
  /**
   * 主题的轻重次序（分组在今日 / 收件箱 / 待定 / 逾期里的先后）：升序，**语义和任务的 rank 完全一致**（浮点、中点插入、快耗尽时重编号）。
   * **可选**：旧文件没有这个字段 = 没排过 → 排在「有 rank 的」之后、彼此仍按文件名字母序；null 只用于 patch（= 删掉这个字段，撤销「第一次排序」时用）。
   * 没有 .default()：缺省必须保持缺省（不然读一遍旧文件就会被补成 0、写回时改一个字节）。
   */
  rank: z.number().finite().nullable().optional(),
})
export type Thread = z.output<typeof ThreadSchema>

/** 形状照原型：columns[].span 引用 spans 的键；widgets[]{widget,title,groupBy,filter}。没有 x/y。 */
export const WidgetConfigSchema = z.object({
  widget: z.string().min(1),
  title: z.string(),
  groupBy: z.literal('thread').optional(),
  filter: z.object({ thread: z.string().nullable().optional() }).optional(),
  /** 窄屏拉直时这个 widget 的位置（升序），优先于所在列的 stackOrder。同一列里的 widget 需要和别的列交错时才用（今日 → 逾期 → 本周）。缺省 = 跟随所在列。 */
  stackOrder: z.number().optional(),
  /**
   * 专注态（ADR-0011）下这个 widget 怎么办：缺省 = 留着（今日）；'hide' = 收起；'pill' = 收起，并在顶部留一枚只有数字的小胶囊（点它回排期态）。
   * 一列里的 widget 全都写了 focus，这一列在专注态下整列收起（宽屏轨道缩到 0）。专注态本身是纯 UI 状态，不在配置里、不落盘。
   */
  focus: z.enum(['hide', 'pill']).optional(),
})

/**
 * 一列。除了 span（宽度权重）和 widgets，有两个**可选**的布局属性，都是「这一列是个常驻栏」的声明，不是 widget 的事：
 *   sticky     宽屏（≥ breakpoint）下这一列钉在视口里，内容比视口高时列自己滚动，不跟页面走。
 *   stackOrder 窄屏拉直成一列时的位置（升序；缺省 = 它在 columns 里的下标，同值按下标）。
 *              常驻栏在宽屏是「最右」，但窄屏不该沉到最底——逾期要排在今日待办上方（ADR-0003），所以要能单独指定。
 * 两个都缺省 = 旧行为，已有的 workspace.json 不受影响。
 * 空栏（widgets 为空）不会落盘也不会被读到：见 ADR-0014 / compactColumns。
 */
export const WorkspaceColumnSchema = z.object({
  span: z.string(),
  widgets: z.array(WidgetConfigSchema),
  sticky: z.boolean().optional(),
  stackOrder: z.number().optional(),
  /**
   * 用户拖出来的栏宽（宽屏）：这一列的宽度权重（fr，约定三列合计 100，写成百分比）。**可选**——缺省 = 用 spans[span]，
   * 所以旧的 workspace.json 不带它照样加载、行为不变。每一列各自回落（width ?? spans[span] ?? 1），重置 = 删掉所有列的 width。
   * 只是权重，不是像素：窗口大小变了比例还在；最小宽度（像素）是前端渲染时的夹取，不存。
   */
  width: z.number().positive().max(1000).optional(),
})

export const WorkspaceConfigSchema = z.object({
  breakpoint: z.number(),
  spans: z.record(z.string(), z.number()),
  columns: z.array(WorkspaceColumnSchema),
})
export type WorkspaceConfig = z.output<typeof WorkspaceConfigSchema>
