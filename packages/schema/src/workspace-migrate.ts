/**
 * 旧版 workspace 配置 → 当前形状（纯函数，浏览器 / 服务端都能用，不碰磁盘）。
 *
 * ADR-0013：收件箱（status:inbox）与待定（Someday）合并成一张卡，叫「收件箱」，widget key 是 `Inbox`。
 * 旧的 workspace.json 里可能有：
 *   · Inbox + Someday 两张   → 删掉 Someday（保留 Inbox 的标题、位置、focus、stackOrder；filter / groupBy 取 Someday 的——合并后的卡查的是旧待定）
 *   · 只有 Someday           → 把它改名成 Inbox（标题「待定」→「收件箱」；用户自己改过的标题不动）
 *   · 只有 Inbox / 都没有    → 原样
 * 只动 widget；ADR-0014 起空栏会被 `compactColumns` 拿掉。
 * 只改读到的值：服务端 readWorkspace 调它，磁盘上的文件要到下一次 PUT 才会被重写。幂等；没有任何改动时返回同一个对象。
 */
import type { WorkspaceConfig } from './entities'

type WidgetConfig = WorkspaceConfig['columns'][number]['widgets'][number]

const MERGED = 'Inbox'
const RETIRED = 'Someday'
const OLD_TITLE = '待定'
const NEW_TITLE = '收件箱'

function mergeSomeday(config: WorkspaceConfig): WorkspaceConfig {
  const all = config.columns.flatMap((c) => c.widgets)
  if (!all.some((w) => w.widget === RETIRED)) return config
  const hasInbox = all.some((w) => w.widget === MERGED)
  const retired = all.find((w) => w.widget === RETIRED)!
  // 合并后的这张卡**就是旧待定的查询**（旧 Inbox 查的 status:inbox 已不存在）。所以留下来的 Inbox 要接过 Someday 的 filter / groupBy：
  // 否则旧 Inbox 带着 filter.thread 而 Someday 没有时，主题之外的没排期任务会从工作台消失（安全网被缩窄）。标题 / 位置 / focus / stackOrder 仍是 Inbox 自己的。
  let adopted = false

  let renamed = false
  const columns = config.columns.map((col) => {
    const widgets: WidgetConfig[] = []
    for (const w of col.widgets) {
      if (w.widget === MERGED && hasInbox && !adopted) {
        adopted = true
        const { filter: _f, groupBy: _g, ...rest } = w
        widgets.push({ ...rest, ...(retired.filter ? { filter: retired.filter } : {}), ...(retired.groupBy ? { groupBy: retired.groupBy } : {}) })
      } else if (w.widget !== RETIRED) {
        widgets.push(w)
      } else if (!hasInbox && !renamed) {
        renamed = true // 只有 Someday：第一张改名接班（再有第二张 Someday 就和「已有 Inbox」同样处理：丢掉）
        // 合并后的这张卡是专注态里「收件箱 N」那枚胶囊；旧待定默认是 'hide'，改名接班时一并成 'pill'。没写 focus 的不替用户加。
        widgets.push({ ...w, widget: MERGED, title: w.title === OLD_TITLE ? NEW_TITLE : w.title, ...(w.focus === 'hide' ? { focus: 'pill' as const } : {}) })
      }
    }
    return { ...col, widgets }
  })
  return { ...config, columns }
}

/**
 * ADR-0014：配置里不存在空栏。没有任何 widget 的列整列拿掉（栏宽是 fr 相对权重，剩下的栏自动铺满，不用重算）；
 * 全是空的也至少留一列。没有空栏时返回同一个对象。
 */
export function compactColumns(config: WorkspaceConfig): WorkspaceConfig {
  if (config.columns.every((c) => c.widgets.length > 0)) return config
  const kept = config.columns.filter((c) => c.widgets.length > 0)
  if (kept.length === 0 && config.columns.length <= 1) return config
  return { ...config, columns: kept.length ? kept : config.columns.slice(0, 1) }
}

/** 旧版配置 → 当前形状：合并 Someday（ADR-0013）+ 拿掉空栏（ADR-0014）。服务端读 / 写 workspace 都过它。 */
export function migrateWorkspace(config: WorkspaceConfig): WorkspaceConfig {
  return compactColumns(mergeSomeday(config))
}
