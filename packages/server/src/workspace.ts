import { join } from 'node:path'
import { WorkspaceConfigSchema, migrateWorkspace, revOfRaw, type SnapshotError, type WorkspaceConfig } from '@itinerary/schema'
import { errCode } from './errors'
import { readTextRetrying } from './transient'

/** vault 里没有（或坏了）workspace.json 时给的默认布局。形状照原型：只有 spans + columns，没有 x/y。width（栏宽权重，可选）写成和 spans 一致的 28/44/28，当作参考写法；旧 workspace.json 不带它也照常加载。 */
export const DEFAULT_WORKSPACE: WorkspaceConfig = {
  breakpoint: 1280,
  spans: { main: 44, side: 28, rail: 28 },
  // 今日居中三栏（ADR-0011/0012）：左 收件箱（收件箱与待定已合并，ADR-0013）/ 中 今日+本周（主角）/ 右 逾期（常驻）。
  // 窄屏拉直：今日 → 逾期 → 本周 → 收件箱，靠 widget 级 stackOrder（逾期要插在同一列的今日和本周之间）。
  // 专注态（ADR-0011）：今日留着；本周收起；逾期 / 收件箱收起并在顶部留一枚只有数字的胶囊。左右两列的 widget 全带 focus → 整列收起。
  columns: [
    { span: 'side', width: 28, widgets: [{ widget: 'Inbox', title: '收件箱', stackOrder: 3, focus: 'pill' }] },
    { span: 'main', width: 44, widgets: [{ widget: 'TodayList', title: '今日', groupBy: 'thread', stackOrder: 0 }, { widget: 'WeekList', title: '本周', stackOrder: 2, focus: 'hide' }] },
    { span: 'rail', width: 28, sticky: true, widgets: [{ widget: 'Overdue', title: '逾期', groupBy: 'thread', stackOrder: 1, focus: 'pill' }] },
  ],
}

export const WORKSPACE_FILE = 'workspace.json'

export interface WorkspaceState {
  config: WorkspaceConfig
  /** 文件原文 sha256；文件不存在 = 空串的 sha256（所以「还没有文件」也有一个可比对的 rev，PUT 可以直接创建）。 */
  rev: string
  /** 磁盘上的原文；不存在为 null。写入前备份用。 */
  raw: string | null
  /** 文件存在但不合法：config 回落到默认值，同时在 snapshot.errors 里暴露。 */
  error?: SnapshotError
}

/** 每次都读盘：它很小，而且 rev 必须是「此刻磁盘」的，不是某个缓存的。 */
export async function readWorkspace(root: string): Promise<WorkspaceState> {
  let raw: string
  try {
    raw = await readTextRetrying(join(root, WORKSPACE_FILE), WORKSPACE_FILE)
  } catch (e) {
    if (errCode(e) === 'ENOENT') return { config: structuredClone(DEFAULT_WORKSPACE), rev: revOfRaw(''), raw: null }
    throw e
  }
  const rev = revOfRaw(raw)
  const fallback = (kind: 'invalid' | 'parse_error', message: string): WorkspaceState => ({
    config: structuredClone(DEFAULT_WORKSPACE),
    rev,
    raw,
    error: { path: WORKSPACE_FILE, kind, message },
  })
  let json: unknown
  try {
    json = JSON.parse(raw)
  } catch (e) {
    return fallback('parse_error', `workspace.json 不是合法 JSON：${e instanceof Error ? e.message : String(e)}`)
  }
  const r = WorkspaceConfigSchema.safeParse(json)
  if (!r.success) {
    return fallback('invalid', `workspace.json 校验失败：${r.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`).join('；')}`)
  }
  // 旧配置（收件箱 + 待定两张卡）在读的时候迁移（ADR-0013）：快照拿到的是新形状，磁盘文件要到下一次 PUT 才会被重写；rev 仍是**原文**的 sha。
  return { config: migrateWorkspace(r.data), rev, raw }
}

export const serializeWorkspace = (config: WorkspaceConfig): string => `${JSON.stringify(config, null, 2)}\n`
