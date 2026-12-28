/*
 * 新建 + 快捷操作面板（Ctrl / ⌘ K，或顶栏按钮）。
 *   上：输入框 = 新建任务（打字 = 标题，回车 = 新建）；下面一行是日期 / 主题选择器。日期默认「今天」（看得见的预选值，可改可清掉），主题默认不选；建完复位。
 *   下：一排**静态**的快捷操作（撤销、按主题分组、切视图、切密度）：鼠标直接点，或 ↑↓ 选、回车执行。
 * 输入框里的字**只**喂给新建：不筛选、不搜索下面的条目，条目永远全部可见（所以也不需要 cmdk）。
 * 回车的优先级见 lib/panelKeys.ts：选中了某个快捷操作 → 执行它；没选 → 新建。
 * 日期 / 主题选择器和卡片上的改期 / 换主题是同一套菜单（ScheduleMenu / ThreadMenuItems）。
 */
import { CalendarDays, ChevronDown } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { ThreadDot } from '@/components/ThreadLabel'
import { ScheduleMenu, type WeekKind } from '@/components/ScheduleMenu'
import { ThreadMenuItems } from '@/components/ThreadMenu'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { paletteItems, type PaletteItem } from '@/components/paletteItems'
import { adapter } from '@/data'
import { createTask, newTaskExtra } from '@/data/actions'
import { useView, useWorkspaceConfig } from '@/data/hooks'
import { mockControl } from '@/data/mockAdapter'
import { getDisplayedView } from '@/data/syncStore'
import { undoLast } from '@/data/undoLast'
import { useUi } from '@/data/uiStore'
import { isThreadGrouped, toggleThreadGrouping } from '@/data/workspace'
import { UNCAT } from '@/domain/queries'
import { getToday, nextWeek, thisWeek } from '@/lib/clock'
import { draftDateLabel, draftHint, draftThread, EMPTY_DRAFT, resolveDraft, type NewTaskDraft } from '@/lib/newTaskDraft'
import { enterAction, moveActive } from '@/lib/panelKeys'
import { navigate, useRoute } from '@/lib/route'
import { applyDensity, currentDensity } from '@/lib/tokens'
import { cn } from '@/lib/utils'

export function QuickPanel() {
  const open = useUi((s) => s.newTaskOpen)
  const setOpen = useUi((s) => s.setNewTaskOpen)
  const workspace = useWorkspaceConfig()
  const route = useRoute()
  const view = useView()
  const [title, setTitle] = useState('')
  const [draft, setDraft] = useState<NewTaskDraft>(EMPTY_DRAFT)
  /** ↑↓ 选中的快捷操作（在可用条目里的下标）；-1 = 没选。打字会清掉它。 */
  const [active, setActive] = useState(-1)
  const inputRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setOpen(!useUi.getState().newTaskOpen)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [setOpen])

  // 不管怎么关的（Esc、点外面、再按 Ctrl K、执行了某个操作）：输入、选择、选中项全部复位。下一次打开永远是干净的
  useEffect(() => {
    if (open) return
    setTitle('')
    setDraft(EMPTY_DRAFT)
    setActive(-1)
  }, [open])

  const close = () => setOpen(false)
  const all = paletteItems(
    {
      grouped: isThreadGrouped(workspace),
      canGroup: !!workspace,
      view: route.view,
      density: currentDensity(),
      mock: adapter.kind === 'mock' && import.meta.env.DEV,
    },
    {
      undo: () => void undoLast(),
      toggleGrouping: () => void toggleThreadGrouping(),
      goView: (v) => navigate({ view: v, week: null }),
      setDensity: applyDensity,
      mock: {
        toggleFail: () => {
          const on = mockControl.failIds.has('c03a')
          if (on) mockControl.failIds.delete('c03a')
          else mockControl.failIds.add('c03a')
          toast(`c03a（请假流程）写入 ${on ? '恢复正常' : '会失败 (EBUSY)'}`)
        },
        externalEdit: () => {
          mockControl.externalEdit('t02', { do_on: '2026-12-17' })
          toast('已模拟外部编辑：t02 的排期 → 12/17')
        },
        reset: () => mockControl.reset(),
      },
    },
  )
  const nav = all.filter((i) => !i.disabled) // ↑↓ 只在可用的条目里走
  const runItem = (i: PaletteItem) => {
    close()
    i.run()
  }
  const submit = () => {
    const extra = newTaskExtra(getDisplayedView(), resolveDraft(draft, getToday()))
    void createTask(title, extra)
    close()
  }

  const today = getToday()
  const picked = resolveDraft(draft, today) // 屏幕上显示的、回车真会写的，是同一个值
  const th = draft.thread ? view.threadById.get(draft.thread) : undefined
  const restoreFocus = () => inputRef.current
  const groups = [...new Set(all.map((i) => i.group))]
  const activeId = active >= 0 ? `panel-item-${nav[active]?.id}` : undefined

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogHeader className="sr-only">
        <DialogTitle>新建与快捷操作</DialogTitle>
        <DialogDescription>输入标题回车新建；下面的快捷操作可以直接点击</DialogDescription>
      </DialogHeader>
      <DialogContent className="top-1/3 translate-y-0 gap-0 overflow-hidden p-0 sm:max-w-md" showCloseButton={false} onOpenAutoFocus={(e) => { e.preventDefault(); inputRef.current?.focus() }}>
        <div className="flex flex-col gap-2 p-3 pb-2">
          <Input
            ref={inputRef}
            autoFocus
            role="combobox"
            aria-expanded
            aria-controls="panel-list"
            aria-activedescendant={activeId}
            aria-label="新任务标题"
            value={title}
            placeholder="输入任务标题，回车新建"
            onChange={(e) => {
              setTitle(e.target.value)
              setActive(-1)
            }}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return // 输入法组字：回车是选词，方向键是选候选
              if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                e.preventDefault()
                const next = moveActive(active, e.key === 'ArrowDown' ? 1 : -1, nav.length)
                setActive(next)
                requestAnimationFrame(() => listRef.current?.querySelector('[data-active=true]')?.scrollIntoView({ block: 'nearest' }))
              } else if (e.key === 'Enter') {
                e.preventDefault()
                const a = enterAction(active, nav.length, title)
                if (a.type === 'run') runItem(nav[a.index])
                else if (a.type === 'create') submit()
              }
            }}
          />
          <div className="flex flex-wrap items-center gap-1.5" data-slot="new-task-pickers">
            <ScheduleMenu
              doOn={picked.doOn}
              todayItem
              onDay={(date) => setDraft((d) => ({ ...d, doOn: date }))}
              onWeek={(kind: WeekKind) => setDraft((d) => ({ ...d, doOn: kind === 'week' ? thisWeek() : nextWeek() }))}
              label="新任务排到哪天"
              calendarLabel="新任务排到哪一天"
              restoreFocus={restoreFocus}
              trigger={
                <Button variant="outline" size="xs" data-slot="date-picker" data-set={picked.doOn ? '' : undefined} className={cn('h-6 gap-1 px-2 text-xs', picked.doOn ? 'border-brand/40 bg-brand-soft text-brand' : 'text-dim')} title="新任务排到哪天（默认今天；选「不排期」= 先放着，进收件箱）">
                  <CalendarDays /> {draftDateLabel(picked.doOn, today)} <ChevronDown />
                </Button>
              }
            >
              <DropdownMenuItem disabled={!picked.doOn} onSelect={() => setDraft((d) => ({ ...d, doOn: null }))}>
                <span className="flex-1">不排期</span>
                <span className="text-xs text-faint">先放着 · 进收件箱</span>
              </DropdownMenuItem>
            </ScheduleMenu>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" size="xs" data-slot="thread-picker" data-set={draft.thread ? '' : undefined} className={cn('h-6 gap-1 px-2 text-xs', draft.thread ? 'border-brand/40 bg-brand-soft text-brand' : 'text-dim')} title="新任务的主题（不选 = 未分类）">
                  {th ? <ThreadDot thread={th} /> : null}
                  {th ? th.title : '分组'} <ChevronDown />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent
                align="start"
                className="w-52"
                onCloseAutoFocus={(e) => {
                  e.preventDefault()
                  inputRef.current?.focus()
                }}
              >
                <DropdownMenuLabel>新任务的主题</DropdownMenuLabel>
                <ThreadMenuItems view={view} current={draft.thread ?? UNCAT} onPick={(key) => setDraft((d) => ({ ...d, thread: draftThread(key) }))} />
              </DropdownMenuContent>
            </DropdownMenu>
            <span className="ml-auto min-w-0 truncate text-xs text-faint" data-slot="new-task-hint">
              {draftHint(draft, today)}
              {!picked.doOn && picked.thread ? ' · 带主题' : ''}
            </span>
          </div>
        </div>
        <div className="h-px bg-border" />
        <div id="panel-list" ref={listRef} role="listbox" aria-label="快捷操作" className="max-h-[min(34rem,calc(66dvh-9rem))] overflow-x-hidden overflow-y-auto p-1 pb-1.5 [scrollbar-width:thin]">
          {groups.map((g) => (
            <div key={g} role="group" aria-label={g} className="p-1">
              <div className="px-2 py-1 text-xs font-medium text-muted-foreground">{g}</div>
              {all
                .filter((i) => i.group === g)
                .map((i) => {
                  const idx = nav.indexOf(i)
                  const on = idx >= 0 && idx === active
                  return (
                    <button
                      key={i.id}
                      id={`panel-item-${i.id}`}
                      type="button"
                      role="option"
                      aria-selected={on}
                      aria-disabled={i.disabled || undefined}
                      data-active={on}
                      data-slot="panel-item"
                      tabIndex={-1}
                      disabled={i.disabled}
                      onClick={() => runItem(i)}
                      className={cn('flex w-full cursor-default items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm outline-hidden select-none hover:bg-muted disabled:pointer-events-none disabled:opacity-50', on && 'bg-muted')}
                    >
                      <span className="min-w-0 flex-1 truncate">{i.label}</span>
                      {i.hint && <span className={cn('flex-none text-xs text-faint', i.hint === '当前' || i.hint === '已开启' ? 'text-brand' : '')}>{i.hint}</span>}
                    </button>
                  )
                })}
            </div>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  )
}
