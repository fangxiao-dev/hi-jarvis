/*
 * Widget 注册表：workspace 配置里的 `widget: 'TodayList'` 就是在这里查。
 * 加一个 widget = 写组件 + 在这里登记一行；配置/布局/渲染器都不用动。
 */
import { Inbox } from './Inbox'
import { Overdue } from './Overdue'
import { TodayList } from './TodayList'
import { WeekList } from './WeekList'
import { inboxTasks, overdueTasks } from '@/domain/queries'
import type { WidgetDef } from './types'

export const WIDGETS: Record<string, WidgetDef> = {
  TodayList: { label: '今日待办', component: TodayList, implemented: true },
  Overdue: { label: '逾期', component: Overdue, implemented: true, count: (v, q) => overdueTasks(v, q).length },
  WeekList: { label: '本周待办', component: WeekList, implemented: true },
  Inbox: { label: '收件箱', component: Inbox, implemented: true, count: (v, q) => inboxTasks(v, q).length },
}
