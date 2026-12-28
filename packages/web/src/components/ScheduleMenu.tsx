/*
 * 「排到哪天」的菜单：卡片上的 hover 改期（RescheduleMenu）和新建面板的日期选择器共用这一个。
 * 同一套选项（明天 / 选日期… / 放入本周 / 下周）、同一套文案、同一份日历、同一套键盘行为（Radix DropdownMenu + Popover）。
 * 这里不写任何数据：选了什么只通过 onDay / onWeek 交给调用方——卡片去 moveTask / moveTaskToDate，新建面板去记下草稿。
 * 调用方可以在「放入本周 / 下周」后面追加自己的项（卡片：以后再说、删除；新建：不排期）。
 */
import { CalendarDays } from 'lucide-react'
import { zhCN } from 'react-day-picker/locale'
import { useRef, useState, type ReactNode } from 'react'
import { Calendar } from '@/components/ui/calendar'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Popover, PopoverAnchor, PopoverContent } from '@/components/ui/popover'
import { addDays, fmtWeekRange, md, todayString, wdName } from '@/domain/dates'
import { getToday, nextWeek, thisWeek } from '@/lib/clock'

const DAY_RE = /^\d{4}-\d\d-\d\d$/

/** 'YYYY-MM-DD' → 本地午夜的 Date（日历组件用本地时间；dparse 是 UTC，直接喂给它会在 UTC 以西差一天）。 */
export const localDate = (s: string) => {
  const [y, m, d] = s.split('-').map(Number)
  return new Date(y, m - 1, d)
}

/** 菜单里的几个固定选项的值（纯函数，测试和草稿的文案都用它）。 */
export function scheduleOptions(today: string) {
  return { tomorrow: addDays(today, 1), week: thisWeek(), nextWeek: nextWeek() }
}

export type WeekKind = 'week' | 'nextWeek'

export function ScheduleMenu({
  doOn,
  onDay,
  onWeek,
  trigger,
  label,
  calendarLabel,
  children,
  restoreFocus,
  todayItem,
}: {
  /** 当前的 do_on（卡片：任务现在的；新建：草稿现在的）。等于某一项的值时那一项置灰 */
  doOn: string | null
  onDay: (date: string) => void
  onWeek: (kind: WeekKind) => void
  /** 触发按钮（由调用方画：卡片是「改期 ⌄」，新建是日期选择器） */
  trigger: ReactNode
  label?: ReactNode
  calendarLabel: string
  /** 追加在「下周」后面的项 */
  children?: ReactNode
  /** 在最前面多一项「今天」（只有新建面板要：它默认就是今天，清掉之后得能选回来）。卡片的改期菜单不传——卡片上已经有「放今天」的认领入口，再加会打架，菜单也保持原样 */
  todayItem?: boolean
  /** 菜单 / 日历关掉后把焦点还给谁（新建面板要还给输入框，不然回车会去按那个按钮）。缺省 = Radix 默认（还给触发按钮） */
  restoreFocus?: () => HTMLElement | null
}) {
  const today = getToday()
  const o = scheduleOptions(today)
  const [pick, setPick] = useState(false)
  const openingPicker = useRef(false)
  const isDay = !!doOn && DAY_RE.test(doOn)
  const dayItem = (text: string, date: string) => (
    <DropdownMenuItem disabled={doOn === date} onSelect={() => onDay(date)}>
      <span className="flex-1">{text}</span>
      <span className="text-xs text-faint">
        {md(date)} {wdName(date)}
      </span>
    </DropdownMenuItem>
  )
  return (
    <Popover open={pick} onOpenChange={setPick}>
      <DropdownMenu>
        {/* data-state=open 让卡片上的操作区在选日期期间保持可见（它靠 has-[[data-state=open]] 判断「有东西开着」） */}
        <PopoverAnchor asChild>
          <span data-state={pick ? 'open' : 'closed'} className="inline-flex">
            <DropdownMenuTrigger asChild>{trigger}</DropdownMenuTrigger>
          </span>
        </PopoverAnchor>
        <DropdownMenuContent
          align="end"
          className="w-60"
          onCloseAutoFocus={(e) => {
            // 马上要弹日历：别把焦点还给触发按钮，不然会和日历的自动聚焦打架
            if (openingPicker.current) {
              e.preventDefault()
              openingPicker.current = false
            } else if (restoreFocus) {
              e.preventDefault()
              restoreFocus()?.focus()
            }
          }}
        >
          {label && <DropdownMenuLabel className="truncate">{label}</DropdownMenuLabel>}
          {todayItem && dayItem('今天', today)}
          {dayItem('明天', o.tomorrow)}
          <DropdownMenuItem
            onSelect={() => {
              openingPicker.current = true
              setPick(true)
            }}
          >
            <span className="flex-1">选日期…</span>
            <CalendarDays className="size-3.5 text-faint" />
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          {/* 菜单恒定：「放入本周」永远是本周，「下周」永远是下周，不随星期几增减 */}
          <DropdownMenuItem disabled={doOn === o.week} onSelect={() => onWeek('week')}>
            <span className="flex-1">放入本周</span>
            <span className="text-xs text-faint">不定哪天 · {fmtWeekRange(o.week)}</span>
          </DropdownMenuItem>
          <DropdownMenuItem disabled={doOn === o.nextWeek} onSelect={() => onWeek('nextWeek')}>
            <span className="flex-1">下周</span>
            <span className="text-xs text-faint">不定哪天 · {fmtWeekRange(o.nextWeek)}</span>
          </DropdownMenuItem>
          {children}
        </DropdownMenuContent>
      </DropdownMenu>
      <PopoverContent
        align="end"
        className="w-auto p-0"
        aria-label={calendarLabel}
        onCloseAutoFocus={(e) => {
          if (restoreFocus) {
            e.preventDefault()
            restoreFocus()?.focus()
          }
        }}
      >
        <Calendar
          mode="single"
          locale={zhCN}
          weekStartsOn={1}
          defaultMonth={localDate(isDay && doOn! >= today ? doOn! : today)}
          selected={isDay ? localDate(doOn!) : undefined}
          disabled={{ before: localDate(today) }}
          onSelect={(d) => {
            if (!d) return
            setPick(false)
            onDay(todayString(d))
          }}
        />
      </PopoverContent>
    </Popover>
  )
}
