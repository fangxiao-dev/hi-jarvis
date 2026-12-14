/* ⌘K。cmdk 的搜索/键盘导航/dialog 全是 shadcn command 的。这里只登记命令。 */
import { useEffect, useState } from 'react'
import { Command, CommandDialog, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList, CommandSeparator } from '@/components/ui/command'
import { toast } from 'sonner'
import { mockControl } from '@/data/mockAdapter'
import { createTask } from '@/data/actions'
import { undoRecord } from '@/data/commit'
import { useFeedback } from '@/data/feedbackStore'
import { useSync } from '@/data/syncStore'
import { useUi } from '@/data/uiStore'
import { updateWorkspace } from '@/data/workspace'
import { adapter } from '@/data'
import { applyDensity, type Density } from '@/lib/tokens'
import { navigate, VIEWS } from '@/lib/route'

export function CommandPalette() {
  const open = useUi((s) => s.paletteOpen)
  const setOpen = useUi((s) => s.setPaletteOpen)
  const workspace = useSync((s) => s.workspace)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setOpen(!useUi.getState().paletteOpen)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [setOpen])

  const [search, setSearch] = useState('')
  const run = (fn: () => void) => () => {
    setOpen(false)
    setSearch('')
    fn()
  }

  const toggleGroup = () =>
    void updateWorkspace((c) => {
      for (const col of c.columns)
        for (const w of col.widgets)
          if (w.widget === 'TodayList') {
            if (w.groupBy) delete w.groupBy
            else w.groupBy = 'thread'
          }
      return c
    }, '切换今日待办的分组')

  const lastUndoable = () => [...useFeedback.getState().records].reverse().find((r) => r.undoable && r.items.some((i) => i.state === 'ok'))

  const densities: [Density, string][] = [
    ['compact', '紧凑'],
    ['default', '默认'],
    ['comfortable', '宽松'],
  ]

  return (
    <CommandDialog open={open} onOpenChange={setOpen} title="指令" description="搜索并执行命令">
      <Command>
        <CommandInput placeholder="输入命令，或直接输入标题新建任务…" value={search} onValueChange={setSearch} />
        <CommandList>
          <CommandEmpty>没有匹配的命令</CommandEmpty>
          {search.trim() && (
            <CommandGroup heading="新建">
              {/* forceMount：cmdk 会按输入过滤；这一项的「名字」就是输入本身，必须一直在 */}
              <CommandItem forceMount value={`__new__ ${search}`} onSelect={run(() => void createTask(search))}>
                新建任务「{search.trim()}」→ 收件箱
              </CommandItem>
            </CommandGroup>
          )}
          <CommandGroup heading="动作">
            <CommandItem
              onSelect={run(() => {
                const r = lastUndoable()
                if (r) void undoRecord(r.id)
                else toast('没有可撤销的改动')
              })}
            >
              撤销上一次改动
            </CommandItem>
            <CommandItem disabled={!workspace} onSelect={run(toggleGroup)}>
              切换今日待办的 groupBy（改的是 workspace 配置）
            </CommandItem>
          </CommandGroup>
          <CommandSeparator />
          <CommandGroup heading="视图">
            {VIEWS.map((v) => (
              <CommandItem key={v.id} onSelect={run(() => navigate({ view: v.id, week: null }))}>
                切换到{v.label}
              </CommandItem>
            ))}
          </CommandGroup>
          <CommandSeparator />
          <CommandGroup heading="密度（design token）">
            {densities.map(([d, label]) => (
              <CommandItem key={d} onSelect={run(() => applyDensity(d))}>
                密度：{label}
              </CommandItem>
            ))}
          </CommandGroup>
          {adapter.kind === 'mock' && import.meta.env.DEV && (
            <>
              <CommandSeparator />
              <CommandGroup heading="Mock 故障注入（仅开发）">
                <CommandItem
                  onSelect={run(() => {
                    const on = mockControl.failIds.has('c03a')
                    if (on) mockControl.failIds.delete('c03a')
                    else mockControl.failIds.add('c03a')
                    toast(`c03a（请假流程）写入 ${on ? '恢复正常' : '会失败 (EBUSY)'}`)
                  })}
                >
                  切换：让 c03a 写入失败（用来造批量部分失败）
                </CommandItem>
                <CommandItem
                  onSelect={run(() => {
                    mockControl.externalEdit('t02', { do_on: '2026-12-17' })
                    toast('已模拟外部编辑：t02 的 do_on → 12/17')
                  })}
                >
                  模拟在 Obsidian 里把 t02 改到 12/17
                </CommandItem>
                <CommandItem onSelect={run(() => mockControl.reset())}>重置 mock 数据</CommandItem>
              </CommandGroup>
            </>
          )}
        </CommandList>
      </Command>
    </CommandDialog>
  )
}
