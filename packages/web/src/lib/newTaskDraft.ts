/*
 * 新建面板的草稿：日期 + 主题。建完 / 关掉面板就复位成 EMPTY_DRAFT——连着记几条是常态，上一条的选择不能粘住。
 *
 * 日期有默认：**今天**（用户裁定，和「没说时间 = 排今天」对齐，整个系统只有这一个默认）。
 * doOn 三态：undefined = 没动过 → 按「今天」算（resolveDraft）；string = 选了某天 / 某周；null = 手动清掉了 → 不排期（先放着）、进收件箱。
 * 「今天」在渲染时才取（不是在打开那一刻存死），所以面板开着过了午夜也不会排到昨天。
 * 主题没有默认：不选 = 未分类。
 */
import { addDays, fmtWeekRange, md, wdName } from '@/domain/dates'
import { nextWeek, thisWeek } from '@/lib/clock'
import { UNCAT } from '@/domain/queries'

export interface NewTaskDraft {
  /** undefined = 没动过（= 今天）；日期型或周型 do_on；null = 手动清掉了（不排期） */
  doOn: string | null | undefined
  /** 主题 id；null = 未分类 */
  thread: string | null
}
/** 刚打开的面板：日期没动过（显示并按「今天」算）、主题没选。 */
export const EMPTY_DRAFT: NewTaskDraft = Object.freeze({ doOn: undefined, thread: null })

/** 把草稿变成「真的会写进去的」值：没动过的日期 = 今天。 */
export function resolveDraft(d: NewTaskDraft, today: string): { doOn: string | null; thread: string | null } {
  return { doOn: d.doOn === undefined ? today : d.doOn, thread: d.thread }
}
export const draftThread = (key: string): string | null => (key === UNCAT ? null : key)

/** 选择器按钮上的字：永远是一个明确的值（「今天 12/17」「明天 12/17」「下周 12/21–12/27」），清掉了就是「不排期」——不会是空白。 */
export function draftDateLabel(doOn: string | null, today: string): string {
  if (!doOn) return '不排期'
  if (/^\d{4}-W\d\d$/.test(doOn)) return doOn === thisWeek() ? `本周 ${fmtWeekRange(doOn)}` : doOn === nextWeek() ? `下周 ${fmtWeekRange(doOn)}` : fmtWeekRange(doOn)
  const rel = doOn === today ? '今天 ' : doOn === addDays(today, 1) ? '明天 ' : ''
  return rel ? `${rel}${md(doOn)}` : `${md(doOn)} ${wdName(doOn)}`
}

/** 输入框下面那行小字：说清楚回车会把它放哪。 */
export function draftHint(d: NewTaskDraft, today: string): string {
  const { doOn } = resolveDraft(d, today)
  return doOn ? `回车新建，排到 ${draftDateLabel(doOn, today)}` : '回车新建，先放着 · 进收件箱'
}
