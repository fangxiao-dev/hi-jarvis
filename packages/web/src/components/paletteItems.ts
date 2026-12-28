/*
 * 新建面板下面那排「快捷操作」。**静态**：不吃输入框里的字（输入框只管新建，不筛选、不搜索），永远全部可见。
 * 纯函数：状态进、条目出；真正的动作由调用方通过 act 传进来，所以这里没有副作用、可以直接测。
 */
import type { Density } from '@/lib/tokens'
import type { ViewId } from '@/lib/route'

export interface PaletteItem {
  id: string
  group: '动作' | '视图' | '密度' | 'Mock 故障注入（仅开发）'
  label: string
  /** 右侧的小字（「当前」「已开启」…）：用文字不用对勾，读屏也读得到 */
  hint?: string
  disabled?: boolean
  run: () => void
}

export interface PaletteState {
  grouped: boolean
  /** workspace 还没加载好时「按主题分组」点不了 */
  canGroup: boolean
  view: ViewId
  density: Density
  /** 开发环境 + mock adapter */
  mock: boolean
}

export interface PaletteActions {
  undo: () => void
  toggleGrouping: () => void
  goView: (v: ViewId) => void
  setDensity: (d: Density) => void
  mock: { toggleFail: () => void; externalEdit: () => void; reset: () => void }
}

export const VIEW_LABELS: [ViewId, string][] = [
  ['work', '工作台'],
  ['cal', '挂历'],
  ['pano', '全景'],
]
export const DENSITY_LABELS: [Density, string][] = [
  ['compact', '紧凑'],
  ['default', '默认'],
  ['comfortable', '宽松'],
]

export function paletteItems(s: PaletteState, a: PaletteActions): PaletteItem[] {
  const items: PaletteItem[] = [
    { id: 'undo', group: '动作', label: '撤销上一次改动', hint: 'Ctrl Z', run: a.undo },
    { id: 'group', group: '动作', label: '今日待办与逾期：按主题分组', hint: s.grouped ? '已开启' : '未开启', disabled: !s.canGroup, run: a.toggleGrouping },
    ...VIEW_LABELS.map(([id, label]): PaletteItem => ({ id: `view-${id}`, group: '视图', label: `切换到${label}`, hint: s.view === id ? '当前' : undefined, run: () => a.goView(id) })),
    ...DENSITY_LABELS.map(([id, label]): PaletteItem => ({ id: `density-${id}`, group: '密度', label: `密度：${label}`, hint: s.density === id ? '当前' : undefined, run: () => a.setDensity(id) })),
  ]
  if (s.mock)
    items.push(
      { id: 'mock-fail', group: 'Mock 故障注入（仅开发）', label: '切换：让 c03a 写入失败（用来造批量部分失败）', run: a.mock.toggleFail },
      { id: 'mock-ext', group: 'Mock 故障注入（仅开发）', label: '模拟在 Obsidian 里把 t02 改到 12/17', run: a.mock.externalEdit },
      { id: 'mock-reset', group: 'Mock 故障注入（仅开发）', label: '重置 mock 数据', run: a.mock.reset },
    )
  return items
}
