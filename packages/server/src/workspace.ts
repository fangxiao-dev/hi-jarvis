import { join } from 'node:path'
import { WorkspaceConfigSchema, revOfRaw, type SnapshotError, type WorkspaceConfig } from '@itinerary/schema'
import { errCode } from './errors'
import { readTextRetrying } from './transient'

/** vault 里没有（或坏了）workspace.json 时给的默认布局。形状照原型：只有 spans + columns，没有 x/y。 */
export const DEFAULT_WORKSPACE: WorkspaceConfig = {
  breakpoint: 1180,
  spans: { main: 58, side: 42 },
  columns: [
    { span: 'main', widgets: [{ widget: 'TodayList', title: '今日待办', groupBy: 'thread' }] },
    {
      span: 'side',
      widgets: [
        { widget: 'WeekList', title: '本周待办' },
        { widget: 'Inbox', title: '收件箱' },
        { widget: 'Someday', title: '待定' },
      ],
    },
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
  return { config: r.data, rev, raw }
}

export const serializeWorkspace = (config: WorkspaceConfig): string => `${JSON.stringify(config, null, 2)}\n`
