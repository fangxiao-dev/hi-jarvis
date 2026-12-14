/* 「今天」。独立成模块，方便 mock 固定日期、以后测试注入。 */
import { isoWeekOf, todayString, addDays } from '@/domain/dates'

let today = todayString()
export const getToday = () => today
export const setToday = (d: string) => {
  today = d
}
export const thisWeek = () => isoWeekOf(today)
export const nextWeek = () => isoWeekOf(addDays(today, 7))
