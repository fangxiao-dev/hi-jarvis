/*
 * 挂历（一周、7 列）。自己写的 grid，没有日历库（AGENTS.md：挂历网格自己写）。
 * 数据全来自 domain/calendar.ts 的 weekModel；拖拽复用工作台那一个 DndLayer / DropZone（同一个 planDrop → commit()），这里没有第二套。
 *
 *   日期型 do_on → 那天的格子（落点 kind=day；格内可拖动排序 = 改 rank）
 *   周型 do_on   → 该周顶部的横带（落点 kind=float：拖进来 = 降精度到这一周）。不属于任何一天，所以不塞进格子（ADR-0001）
 *   逾期         → 留在原来那一格 / 那一周的横带，只加「逾期 N 天」标记，绝不改 do_on（ADR-0003）
 *   事件         → 格子里只读的色条（Event 不能被顺延，所以不可拖）
 *
 * 跨周：拖着任务悬停在「上一周 / 下一周」按钮上（NavDrop）约半秒自动翻周，仍悬停则继续翻（DndLayer 的 onNavigate）；翻完接着拖进新那周的格子。
 *       过去的格子仍只收已完成的任务：拖未完成项进去 → 格子变红写明原因，放手 toast，不写盘。
 *
 * 响应式：≥ lg(1024px) 是 7 列；更窄时 7 个格子竖着排成一列（每格占满宽度）——7 列在 620px 下每列只有 ~75px，
 * 中文标题会被挤成一字一行，所以不硬塞。
 */
import { ChevronLeft, ChevronRight, Plus } from 'lucide-react'
import { useEffect, useId, useState, type CSSProperties } from 'react'
import { AddRow } from '@/components/AddRow'
import { ThreadDot, ThreadLabel } from '@/components/ThreadLabel'
import { ShowHiddenToggle } from '@/components/ShowHiddenToggle'
import { DndLayer } from '@/components/dnd/DndLayer'
import { NavDrop } from '@/components/dnd/NavDrop'
import { DropZone, SortableTask, DraggableTask } from '@/components/dnd/DropZone'
import { TaskCard, type CardDnd } from '@/components/TaskCard'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { createOnDay } from '@/data/actions'
import { useQueryCtx, useView } from '@/data/hooks'
import { fmtWeekRange, md, wdName } from '@/domain/dates'
import { overdueDays } from '@/domain/doOn'
import { isOverdueOn, shiftWeek, weekModel, type CalDay } from '@/domain/calendar'
import type { CalEvent, Task } from '@/domain/types'
import type { View } from '@/domain/view'
import { getToday, thisWeek } from '@/lib/clock'
import { navigate } from '@/lib/route'
import { cn } from '@/lib/utils'

const KIND: Record<CalEvent['kind'], { label: string; cls: string; bar: string }> = {
  deadline: { label: '截止', cls: 'border-l-danger bg-danger/10 text-danger', bar: 'bg-danger' },
  appointment: { label: '预约', cls: 'border-l-brand bg-brand/10 text-brand', bar: 'bg-brand' },
  milestone: { label: '里程碑', cls: 'border-l-warn bg-warn/10 text-warn', bar: 'bg-warn' },
  anniversary: { label: '纪念日', cls: 'border-l-thread-5 bg-thread-5/10 text-thread-5', bar: 'bg-thread-5' },
}

/**
 * 格子里事件色条的图例。**它是图例，不是筛选器**（这几个标签从来没有 onClick，也不改任何查询）——
 * 所以画成「小色条 + 灰字」：没有底色、没有边框、不能点，放在网格下面，不再紧挨着「显示已隐藏」开关（那个才是真开关）。
 */
function EventLegend() {
  return (
    <ul data-slot="cal-legend" aria-label="事件色条图例" className="m-0 mt-2 flex list-none flex-wrap items-center gap-x-3 gap-y-0.5 p-0 text-2xs text-faint">
      <li>事件色条：</li>
      {(Object.keys(KIND) as CalEvent['kind'][]).map((k) => (
        <li key={k} className="flex items-center gap-1">
          <span aria-hidden className={cn('inline-block h-3 w-[3px] rounded-xs', KIND[k].bar)} />
          {KIND[k].label}
        </li>
      ))}
    </ul>
  )
}

/**
 * 挂历里的任务卡：就是工作台那个 TaskCard（同一套圆角、同一个「标题行 + 元数据行」结构），只是换了几个开关——
 * 小号、没有勾选圈（只拖不勾，CONTEXT.md「视图」：执行动作留在工作台）、没有操作区、抓手常显（触屏和键盘都要能起手）、左缘主题色条。
 */
function CalChip({ task, view, dnd, today }: { task: Task; view: View; dnd: CardDnd; today: string }) {
  const th = task.thread ? view.threadById.get(task.thread) : undefined
  const overdue = isOverdueOn(task, today)
  return (
    <TaskCard
      task={task}
      view={view}
      dnd={dnd}
      compact
      check={false}
      actions={null}
      accent={th?.color}
      warn={overdue}
      slotName="cal-chip"
      meta={
        <>
          {/* 宽格里只有色点（名字太占地方，title 里有）；一列竖排时有的是地方，显示全名 */}
          <span className="lg:hidden">
            <ThreadLabel thread={th} />
          </span>
          <span className="hidden lg:inline" title={th ? th.title : '未分类'}>
            <ThreadDot thread={th} />
          </span>
          {overdue && <Badge variant="over">逾期 {overdueDays(task, today)} 天</Badge>}
          {task.status === 'doing' && <Badge variant="doing">进行中</Badge>}
          {task.status === 'blocked' && <Badge variant="blocked">阻塞</Badge>}
        </>
      }
    />
  )
}

function EventBar({ e }: { e: CalEvent }) {
  const k = KIND[e.kind]
  return (
    <div data-slot="cal-event" title={`${k.label}${e.end_date ? ` · 到 ${md(e.end_date)}` : ''}`} className={cn('my-0.5 flex min-w-0 items-baseline gap-1 rounded-xs border-l-[3px] px-1.5 py-px text-xs', k.cls)}>
      <b className="flex-none text-2xs font-semibold">{k.label}</b>
      <span className="min-w-0 break-words">{e.title}</span>
    </div>
  )
}

function DayCell({ day, scope, view, today }: { day: CalDay; scope: string; view: View; today: string }) {
  const [adding, setAdding] = useState(false)
  const zone = { kind: 'day' as const, doOn: day.date, scope, label: `${md(day.date)} 这天` }
  // 过去的格子不收未完成项（放进去立刻逾期），新建出来的也是未完成——所以只有今天及以后有入口
  const canAdd = !day.isPast || day.isToday
  return (
    <div data-day={day.date} className={cn('group/day min-w-0 bg-panel', day.isToday && 'bg-brand/8', day.isPast && !day.isToday && 'bg-panel/70')}>
      <DropZone zone={zone} spring={false} ids={day.tasks.map((t) => t.id)} className="h-full min-h-14 p-1 lg:min-h-36">
        <div className={cn('mb-0.5 flex items-baseline gap-1.5 px-0.5 text-xs', day.isToday ? 'font-semibold text-brand' : 'text-dim')}>
          <span>{wdName(day.date)}</span>
          <span>{md(day.date)}</span>
          {day.isToday && <Badge variant="when">今天</Badge>}
        </div>
        {day.events.map((e) => (
          <EventBar key={e.id} e={e} />
        ))}
        {day.tasks.map((t) => (
          <SortableTask key={t.id} task={t} view={view} render={(dnd) => <CalChip task={t} view={view} dnd={dnd} today={today} />} />
        ))}
        {canAdd &&
          (adding ? (
            <AddRow label="新建任务" placeholder="标题，回车创建" hint={`排在 ${md(day.date)} · Esc 取消`} onCreate={(t) => void createOnDay(t, day.date)} onClose={() => setAdding(false)} />
          ) : (
            <Button
              variant="ghost"
              size="xs"
              data-slot="cal-add"
              title={`在 ${md(day.date)} ${wdName(day.date)} 新建一条任务`}
              onClick={() => setAdding(true)}
              // 桌面 hover / 键盘聚焦时浮现；触屏和一列竖排（< lg）常显——不能只有 hover 才够得着
              className="mt-0.5 h-5 gap-1 px-1.5 text-xs font-normal text-dim opacity-0 group-focus-within/day:opacity-100 group-hover/day:opacity-100 pointer-coarse:opacity-100 max-lg:opacity-100"
            >
              <Plus className="size-3" /> 新建
            </Button>
          ))}
      </DropZone>
    </div>
  )
}

/** 页头（sticky）的实时高度：窄屏上挂历的工具条要钉在它下面（≤ ~400px 页头会折成两行，不能写死 45px）。 */
function useHeaderHeight(): number {
  const [h, setH] = useState(45)
  useEffect(() => {
    const el = document.querySelector('header')
    if (!el) return
    const ro = new ResizeObserver(() => setH(el.getBoundingClientRect().height))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  return h
}

export function CalendarView({ week }: { week: string | null }) {
  const scope = useId()
  const headerH = useHeaderHeight()
  const view = useView()
  const q = useQueryCtx()
  const today = getToday()
  const cur = thisWeek()
  const w = week ?? cur
  const m = weekModel(view, q, w)
  const go = (to: string) => navigate({ view: 'cal', week: to === cur ? null : to })
  // 横带不是排序区：周型任务没有「这一周里的第几个」的屏幕邻居（横向铺开），所以只当落点（ids 空 = 放下不写 rank）
  const range = fmtWeekRange(w)
  const bandZone = { kind: 'float' as const, doOn: w, scope, label: `${range} 周浮动` }
  // 副标题：本周 / 不在今年时说年份（范围里没有年）
  const [sy, ey, ty] = [m.start.slice(0, 4), m.end.slice(0, 4), today.slice(0, 4)]
  const sub = [w === cur ? '本周' : null, sy !== ty || ey !== ty ? `${sy === ey ? sy : `${sy}–${ey}`} 年` : null].filter(Boolean).join(' · ')

  return (
    <DndLayer onNavigate={(dir) => go(shiftWeek(w, dir))}>
      <div data-view="calendar" className="min-w-0">
        {/* 竖排（< lg）时页面很长：从下面的格子起手拖，翻周按钮早滚出屏幕了。所以窄屏上工具条钉在页头下面，拖动全程都够得着 */}
        <div
          data-slot="cal-toolbar"
          className="mb-2 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1.5 max-lg:sticky max-lg:top-(--cal-top) max-lg:z-20 max-lg:-mx-1 max-lg:bg-bg max-lg:px-1 max-lg:py-1.5"
          style={{ '--cal-top': `${headerH}px` } as CSSProperties}
        >
          <NavDrop dir={-1}>
            <Button variant="outline" size="icon-xs" aria-label="上一周" title="上一周（拖着任务悬停在这里也会翻）" onClick={() => go(shiftWeek(w, -1))}>
              <ChevronLeft />
            </Button>
          </NavDrop>
          <NavDrop dir={1}>
            <Button variant="outline" size="icon-xs" aria-label="下一周" title="下一周（拖着任务悬停在这里也会翻）" onClick={() => go(shiftWeek(w, 1))}>
              <ChevronRight />
            </Button>
          </NavDrop>
          <Button variant="outline" size="xs" disabled={w === cur} onClick={() => go(cur)}>
            回到本周
          </Button>
          <h1 className="m-0 text-hero font-semibold whitespace-nowrap">{range}</h1>
          {sub && <span className="text-xs whitespace-nowrap text-dim">{sub}</span>}
          <div className="ml-auto flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
            <ShowHiddenToggle />
          </div>
        </div>

        {m.earlierOverdue.count > 0 && m.earlierOverdue.firstWeek && (
          <div data-slot="earlier-overdue" className="mb-2 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 rounded-md border border-warn/30 bg-warn/5 px-2 py-1 text-xs text-warn">
            <span>更早的周还有 {m.earlierOverdue.count} 项逾期，留在原来的日子上（不会自动顺延）</span>
            <Button variant="outline" size="xs" className="h-5 px-1.5 text-xs" onClick={() => go(m.earlierOverdue.firstWeek!)}>
              看最早的一周 {fmtWeekRange(m.earlierOverdue.firstWeek)}
            </Button>
          </div>
        )}

        <div data-slot="cal-grid" className="grid min-w-0 grid-cols-1 gap-px overflow-hidden rounded-lg border border-line bg-line lg:grid-cols-7">
          <div data-slot="cal-band" data-week={w} className="min-w-0 bg-panel-2 lg:col-span-7">
            <DropZone zone={bandZone} ids={[]} className="min-h-9 px-2 py-1">
              <div className="flex min-w-0 flex-wrap items-center gap-1">
                <span className="mr-1 text-xs whitespace-nowrap text-brand" title="认了这一周，还没定哪天">
                  {range} 周内
                </span>
                {m.band.length === 0 && <span className="min-w-0 text-xs text-faint">没定哪天的放这里 · 拖到这里 = 放入本周 {range}</span>}
                {m.band.map((t) => (
                  <div key={t.id} className="min-w-0 max-w-full lg:max-w-[16rem]">
                    <DraggableTask task={t} view={view} zone={{ ...bandZone, ids: [] }} render={(dnd) => <CalChip task={t} view={view} dnd={dnd} today={today} />} />
                  </div>
                ))}
              </div>
            </DropZone>
          </div>
          {m.days.map((d) => (
            <DayCell key={d.date} day={d} scope={scope} view={view} today={today} />
          ))}
        </div>
        <EventLegend />
        <p className="mt-2 text-xs text-faint">
          只拖不勾：拖到另一天 = 改期，拖到顶部横带 = 放入本周；要换一周，拖着任务停在「上一周 / 下一周」按钮上，翻过去再放。过去的日子不收未完成项（放进去会立刻变逾期）；逾期项留在原来的日子上。
        </p>
      </div>
    </DndLayer>
  )
}
