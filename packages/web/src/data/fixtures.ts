/*
 * 原型的那套 fixture 数据（日期锚定在 FIXTURE_TODAY）。仅 mock adapter 使用。
 * Thread.title 用原型里的短名——CONTEXT.md 的 Thread 没有 short 字段，所以不能再带一个长名一个短名。
 */
import type { CalEvent, SnapshotError, Task, TaskStatus, Thread, WorkspaceConfig } from '@/domain/types'

export const FIXTURE_TODAY = '2026-12-13'

export const THREADS: Thread[] = [
  { id: 'product', title: '产品', domain: 'work', color: '#5b9cff', state: 'active', canvas: null },
  { id: 'hiring', title: '招人', domain: 'work', color: '#34c7b0', state: 'active', canvas: null },
  { id: 'side', title: '副业', domain: 'work', color: '#e5c04a', state: 'active', canvas: null },
  { id: 'study', title: '学习', domain: 'side', color: '#a78bfa', state: 'active', canvas: null },
  { id: 'gift', title: '生日礼物', domain: 'personal', color: '#f06fa8', state: 'active', canvas: null },
  { id: 'chores', title: '琐事', domain: 'personal', color: '#f0a35e', state: 'active', canvas: null },
]

const rankCounter: Record<string, number> = {}
function task(
  id: string,
  title: string,
  thread: string | null,
  status: TaskStatus,
  doOn: string | null,
  due: string | null,
  notes = '',
): Task {
  const key = doOn ?? '_none'
  rankCounter[key] = (rankCounter[key] ?? 0) + 1
  return { id, title, thread, status, do_on: doOn, due, rank: rankCounter[key], parent: null, links: [], notes }
}

export const TASKS: Task[] = [
  task('t01', '报表模块 staging 上线', 'product', 'todo', '2026-12-13', '2026-12-16', '# 上线前检查\n\n**必须**先跑完迁移，再切流量。'),
  task('t02', '邮件通知配置好，测收件', 'product', 'doing', '2026-12-13', null),
  task('t03', '对齐通知邮箱需求与最新代码', 'hiring', 'todo', '2026-12-13', '2026-12-13'),
  task('t04', '整理报销材料', 'chores', 'todo', '2026-12-13', '2026-12-20'),
  task('t05', '查清 pnpm workspace 怎么互相引用', 'study', 'todo', '2026-12-13', null),
  task('t06', 'fix：任务取消后不应阻塞下游', 'product', 'todo', '2026-12-10', null),
  task('t07', '提交课程大作业', 'study', 'todo', '2026-12-11', '2026-12-19'),
  task('t08', '对账：退款单不参与对账', 'product', 'todo', '2026-W51', null),
  task('t09', '统计：月度支出分类汇总 PDF', 'product', 'todo', '2026-W51', null),
  task('t10', '把课程笔记整理成卡片', 'study', 'todo', '2026-W51', null),
  task('t11', '3D 建模：食物 6 件（汉堡/奶茶/饼干…）', 'gift', 'doing', '2026-12-14', '2026-12-24'),
  task('t12', '时间轴播放版：加 BGM 对齐节奏', 'gift', 'todo', '2026-12-20', null),
  task('t13', '副业店铺库存系统升级（搁置两月）', 'side', 'blocked', '2026-12-22', null),
  task('t14', '新同事 onboarding：开代码权限', 'hiring', 'done', '2026-12-11', null),
  task('i01', '间隔重复这个方法试一下', null, 'todo', null, null),
  task('i02', '把定时任务外包出去', null, 'todo', null, null),
  task('i03', '账单统计报表（按商家、类别）', null, 'todo', null, null),
  task('i04', '更新年度预算表', null, 'todo', null, null),
  task('s01', '整理 Obsidian vault 里的旧笔记', 'study', 'todo', null, null),
  task('s02', '副业店铺加多语言支持', 'side', 'todo', null, null),
]

function kid(id: string, parentId: string, title: string, status: TaskStatus, doOn: string | null) {
  const p = TASKS.find((t) => t.id === parentId)!
  const k = task(id, title, p.thread, status, doOn, null)
  k.parent = parentId
  k.rank = TASKS.filter((x) => x.parent === parentId).length + 1 // 子项顺序按父项算
  TASKS.push(k)
}
// 链，不是树：t01 → c03 → c03a 是三层链；子项 do_on 为空 = 拆了但还没认领
kid('c01', 't01', '备份 staging 数据库', 'done', null)
kid('c02', 't01', '跑报表模块迁移脚本', 'todo', '2026-12-13') // 已认领：今天
kid('c03', 't01', '冒烟测试（导入 / 导出两条流程）', 'todo', null)
kid('c04', 't01', '对齐通知邮箱字段 notify_email', 'done', null)
kid('c05', 't01', '邮件通知先配好', 'todo', null)
kid('c03a', 'c03', '导入流程', 'todo', '2026-12-14')
kid('c03b', 'c03', '导出流程', 'todo', null)
kid('p01', 't07', '读文献、列综述提纲', 'todo', null)
kid('p02', 't07', '写大作业初稿', 'todo', '2026-W51')
kid('g01', 't11', '汉堡', 'done', null)
kid('g02', 't11', '奶茶杯', 'todo', null)
kid('g03', 't11', '饼干', 'todo', null)

export const EVENTS: CalEvent[] = [
  { id: 'e1', title: '负责人验收 onboarding 能力', date: '2026-12-13', end_date: null, kind: 'deadline', thread: 'hiring' },
  { id: 'e2', title: '报表模块 staging 评审', date: '2026-12-16', end_date: null, kind: 'milestone', thread: 'product' },
  { id: 'e3', title: '新同事试工第 10 天', date: '2026-12-18', end_date: null, kind: 'milestone', thread: 'hiring' },
  { id: 'e4', title: '体检预约', date: '2026-12-22', end_date: null, kind: 'appointment', thread: 'chores' },
  { id: 'e5', title: '朋友生日', date: '2026-12-24', end_date: null, kind: 'anniversary', thread: 'gift' },
  { id: 'e6', title: '跨年', date: '2026-12-31', end_date: null, kind: 'anniversary', thread: null },
]

/**
 * 默认 workspace：整个工作台布局就是这个对象。
 * 渲染规则：视口 ≥ breakpoint → 每个 column 一条 grid 轨道，宽度 = spans[column.span]（fr 权重）；
 *           更窄 → 所有 column 拉直成一列（按 column.stackOrder，缺省按 column 顺序；再按 widget 顺序）。
 * column.sticky = 常驻栏（宽屏钉在视口里，内容太高时自己滚）；逾期就是放在这样一列里的 Overdue widget。
 * 把 widget 挪到别的 column / 加一列 / 改 groupBy / 加 filter = 只改这个对象。
 */
export const WORKSPACE: WorkspaceConfig = {
  breakpoint: 1280,
  spans: { main: 44, side: 28, rail: 28 },
  // 今日居中三栏（ADR-0011/0012）：左 收件箱（和待定合并，ADR-0013）/ 中 今日+本周（主角）/ 右 逾期（常驻）。
  // 窄屏拉直：今日 → 逾期 → 本周 → 收件箱，靠 widget 级 stackOrder（逾期要插在同一列的今日和本周之间）。
  // 专注态（ADR-0011）：今日留着；本周收起；逾期 / 收件箱收起并在顶部留一枚只有数字的胶囊。左右两列的 widget 全带 focus → 整列收起。
  columns: [
    { span: 'side', widgets: [{ widget: 'Inbox', title: '收件箱', stackOrder: 3, focus: 'pill' }] },
    { span: 'main', widgets: [{ widget: 'TodayList', title: '今日', groupBy: 'thread', stackOrder: 0 }, { widget: 'WeekList', title: '本周', stackOrder: 2, focus: 'hide' }] },
    { span: 'rail', sticky: true, widgets: [{ widget: 'Overdue', title: '逾期', groupBy: 'thread', stackOrder: 1, focus: 'pill' }] },
  ],
}

/** 模拟 2a：校验失败的文件不让服务崩，而是进 errors[] */
export const ERRORS: SnapshotError[] = [
  { path: 'tasks/t99--bad-status.md', id: 't99', kind: 'invalid', message: 'status: "wip" 不是合法枚举（todo/doing/blocked/done/dropped）' },
]
