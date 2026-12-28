/*
 * 第十七轮：面板回来了（上面输入框 = 新建，下面一排静态的快捷操作），而且新建时能选日期 / 分组。
 * 行为在浏览器里用真实指针验过；这里钉住「改回去就会再坏」的：
 *   · 输入框不过滤条目、没有搜任务、没有 cmdk；回车优先级；Ctrl/⌘+K
 *   · 条目齐全（撤销 / 按主题分组 / 三个视图 / 三档密度 / dev 的三条 mock 注入）
 *   · 日期 / 主题选择器：和卡片上的改期 / 换主题是同一套组件；建完复位；什么都不选 = 收件箱
 */
import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { paletteItems, type PaletteActions, type PaletteState } from './paletteItems'
import { newTaskExtra } from '@/data/actions'
import { buildView } from '@/domain/view'
import { TaskSchema } from '@itinerary/schema/browser'
import { setToday, nextWeek, thisWeek } from '@/lib/clock'
import { draftDateLabel, draftHint, draftThread, EMPTY_DRAFT, resolveDraft } from '@/lib/newTaskDraft'
import { enterAction, moveActive } from '@/lib/panelKeys'

const path = (rel: string) => fileURLToPath(new URL(rel, import.meta.url))
const read = (rel: string) => readFileSync(path(rel), 'utf8')
const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')

const noop = () => {}
const acts: PaletteActions = { undo: noop, toggleGrouping: noop, goView: noop, setDensity: noop, mock: { toggleFail: noop, externalEdit: noop, reset: noop } }
const state: PaletteState = { grouped: false, canGroup: true, view: 'work', density: 'default', mock: false }

describe('快捷操作条目：静态、齐全', () => {
  it('撤销 / 按主题分组 / 三个视图 / 三档密度 都在（共 8 项），顺序固定', () => {
    expect(paletteItems(state, acts).map((i) => i.id)).toEqual(['undo', 'group', 'view-work', 'view-cal', 'view-pano', 'density-compact', 'density-default', 'density-comfortable'])
  })
  it('不吃任何输入文字：paletteItems 的参数里没有 search / query（输入框打什么都不会少一条）', () => {
    expect(paletteItems.length).toBe(2)
    expect(Object.keys(state)).not.toContain('search')
    const src = strip(read('./paletteItems.ts'))
    expect(src).not.toMatch(/search|query|filter\(|includes\(/i)
  })
  it('当前档 / 当前视图 / 分组开关用文字标出来（「当前」「已开启」），不靠对勾', () => {
    const items = paletteItems({ ...state, grouped: true, view: 'cal', density: 'compact' }, acts)
    const hint = (id: string) => items.find((i) => i.id === id)?.hint
    expect(hint('view-cal')).toBe('当前')
    expect(hint('view-work')).toBeUndefined()
    expect(hint('density-compact')).toBe('当前')
    expect(hint('group')).toBe('已开启')
    expect(paletteItems(state, acts).find((i) => i.id === 'group')?.hint).toBe('未开启')
  })
  it('workspace 没加载好时「按主题分组」置灰', () => {
    expect(paletteItems({ ...state, canGroup: false }, acts).find((i) => i.id === 'group')?.disabled).toBe(true)
  })
  it('dev + mock 才多出三条故障注入（原来就有，上一轮误删，已恢复）；平时没有', () => {
    expect(paletteItems({ ...state, mock: true }, acts).map((i) => i.id).slice(-3)).toEqual(['mock-fail', 'mock-ext', 'mock-reset'])
    expect(paletteItems(state, acts).some((i) => i.id.startsWith('mock'))).toBe(false)
  })
  it('每一项 run 都接到传进来的动作上', () => {
    const calls: string[] = []
    const a: PaletteActions = { undo: () => calls.push('undo'), toggleGrouping: () => calls.push('group'), goView: (v) => calls.push(`view:${v}`), setDensity: (d) => calls.push(`density:${d}`), mock: acts.mock }
    for (const i of paletteItems(state, a)) i.run()
    expect(calls).toEqual(['undo', 'group', 'view:work', 'view:cal', 'view:pano', 'density:compact', 'density:default', 'density:comfortable'])
  })
})

describe('回车优先级（输入框里）', () => {
  it('没用方向键选过：回车 = 新建（标题非空）；标题空 = 什么都不做', () => {
    expect(enterAction(-1, 8, '修发票')).toEqual({ type: 'create' })
    expect(enterAction(-1, 8, '   ')).toEqual({ type: 'none' })
  })
  it('方向键选中了某个条目：回车 = 执行那一条（哪怕输入框里有字）', () => {
    expect(enterAction(3, 8, '修发票')).toEqual({ type: 'run', index: 3 })
    expect(enterAction(0, 8, '')).toEqual({ type: 'run', index: 0 })
  })
  it('选中项越界（条目变少了）当作没选', () => {
    expect(enterAction(9, 8, 'x')).toEqual({ type: 'create' })
  })
  it('↓↑ 两头循环；没选时 ↓ 到第一项、↑ 到最后一项；没有条目恒为 -1', () => {
    expect(moveActive(-1, 1, 8)).toBe(0)
    expect(moveActive(-1, -1, 8)).toBe(7)
    expect(moveActive(7, 1, 8)).toBe(0)
    expect(moveActive(0, -1, 8)).toBe(7)
    expect(moveActive(2, 1, 8)).toBe(3)
    expect(moveActive(-1, 1, 0)).toBe(-1)
  })
  it('面板里：打字清掉选中项（onChange → setActive(-1)）；回车走 enterAction；输入法组字时不处理', () => {
    const p = strip(read('./QuickPanel.tsx'))
    expect(p).toMatch(/onChange=\{\(e\) => \{\s*setTitle\(e\.target\.value\)\s*setActive\(-1\)/)
    expect(p).toContain('enterAction(active, nav.length, title)')
    expect(p).toContain('e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229')
  })
})

describe('面板结构', () => {
  const p = strip(read('./QuickPanel.tsx'))
  it('用户可见文字里没有「命令」「指令」；占位符是「输入任务标题，回车新建」', () => {
    expect(p).toContain('placeholder="输入任务标题，回车新建"')
    expect(p).not.toMatch(/命令|指令/)
    expect(strip(read('../App.tsx'))).not.toMatch(/命令|指令/)
  })
  it('没有 cmdk、没有搜任务：不 import cmdk / ui/command / domain/search，条目不按输入过滤', () => {
    for (const bad of ['cmdk', 'ui/command', 'domain/search', 'searchTasks', 'revealTask', 'forceMount', 'CommandInput']) expect(p, bad).not.toContain(bad)
    expect(existsSync(path('./ui/command.tsx'))).toBe(false)
    expect(existsSync(path('../domain/search.ts'))).toBe(false)
    // 渲染条目用的是 all（全部），不是按 title 过滤后的
    expect(p).toContain('.filter((i) => i.group === g)')
    expect(p).not.toMatch(/\.filter\([^)]*title/)
  })
  it('条目是真按钮：点一下就执行（onClick → runItem），不是只能键盘', () => {
    expect(p).toContain('onClick={() => runItem(i)}')
    expect(p).toContain('<button')
  })
  it('Ctrl / ⌘ + K 仍然开关面板', () => {
    expect(p).toMatch(/\(e\.metaKey \|\| e\.ctrlKey\) && !e\.altKey && e\.key\.toLowerCase\(\) === 'k'/)
  })
  it('顶栏按钮就叫「快捷操作」（不要加号、不要「新建」、不要分隔点），kbd 提示保留；不叫「指令」', () => {
    const app = strip(read('../App.tsx'))
    expect(app).toContain('快捷操作 <kbd')
    expect(app).not.toMatch(/新建|·\s*快捷操作/)
    expect(app).not.toContain('<Plus')
    expect(app).toContain('快捷操作')
    expect(app).toContain('<QuickPanel />')
  })
})

describe('新建时选日期 / 分组', () => {
  const p = strip(read('./QuickPanel.tsx'))
  it('日期默认「今天」（看得见的预选值）：没动过的草稿 resolve 成今天；提示行同步写明；按钮上是「今天 12/16」', () => {
    setToday('2026-12-16')
    const v = buildView([], [], [])
    expect(EMPTY_DRAFT.doOn).toBeUndefined()
    expect(resolveDraft(EMPTY_DRAFT, '2026-12-16')).toEqual({ doOn: '2026-12-16', thread: null })
    expect(draftDateLabel(resolveDraft(EMPTY_DRAFT, '2026-12-16').doOn, '2026-12-16')).toBe('今天 12/16')
    expect(draftHint(EMPTY_DRAFT, '2026-12-16')).toBe('回车新建，排到 今天 12/16')
    // 直接回车 = todo + do_on 今天（排在今天这一组的最后）
    expect(newTaskExtra(v, resolveDraft(EMPTY_DRAFT, '2026-12-16'))).toMatchObject({ status: 'todo', do_on: '2026-12-16' })
  })
  it('「今天」在渲染时才取，不是存死的：面板开着过了午夜，没动过的草稿就是新的今天', () => {
    expect(resolveDraft(EMPTY_DRAFT, '2026-12-16').doOn).toBe('2026-12-16')
    expect(resolveDraft(EMPTY_DRAFT, '2026-12-17').doOn).toBe('2026-12-17')
    expect(resolveDraft({ doOn: '2026-12-20', thread: null }, '2026-12-17').doOn).toBe('2026-12-20') // 手动选的不跟着变
  })
  it('清掉日期（null）= 不排期：按钮写「不排期」（不是空白、不是「日期」）、提示放进收件箱、不带任何排期字段', () => {
    setToday('2026-12-16')
    const v = buildView([], [], [])
    const cleared = { doOn: null, thread: null }
    expect(resolveDraft(cleared, '2026-12-16').doOn).toBeNull()
    expect(draftDateLabel(null, '2026-12-16')).toBe('不排期')
    expect(draftHint(cleared, '2026-12-16')).toBe('回车新建，先放着 · 进收件箱')
    expect(newTaskExtra(v, resolveDraft(cleared, '2026-12-16'))).toEqual({})
  })
  it('清掉后能选回今天：菜单里有「今天」（只有新建面板传 todayItem；卡片的改期菜单不传，保持原样）', () => {
    expect(strip(read('./ScheduleMenu.tsx'))).toContain("{todayItem && dayItem('今天', today)}")
    expect(strip(read('./QuickPanel.tsx'))).toMatch(/<ScheduleMenu\s+doOn=\{picked\.doOn\}\s+todayItem/)
    expect(strip(read('./RescheduleMenu.tsx'))).not.toContain('todayItem')
    expect(resolveDraft({ doOn: '2026-12-16', thread: null }, '2026-12-16').doOn).toBe('2026-12-16')
  })
  it('主题不预选：默认未分类', () => {
    expect(EMPTY_DRAFT.thread).toBeNull()
    expect(newTaskExtra(buildView([], [], []), { doOn: null, thread: null })).toEqual({})
  })
  it('回车写入的就是屏幕上显示的那个值：面板用同一个 picked（resolveDraft）画按钮、提示、并提交', () => {
    const p2 = strip(read('./QuickPanel.tsx'))
    expect(p2).toContain('const picked = resolveDraft(draft, today)')
    expect(p2).toContain('newTaskExtra(getDisplayedView(), resolveDraft(draft, getToday()))')
    expect(p2).toContain('draftDateLabel(picked.doOn, today)')
  })
  it('选了日期：status todo + do_on + 排在那一天的最后；只选了主题：仍是收件箱，只多一个 thread', () => {
    setToday('2026-12-16')
    const mk = (id: string, o = {}) => TaskSchema.parse({ id, title: id, status: 'todo', ...o })
    const th = [{ id: 'kaispan', title: 'KaiSpan', domain: 'work' as const, color: '#0ea5e9', state: 'active' as const, canvas: null }]
    const v = buildView([mk('a', { do_on: '2026-12-17', rank: 7 })], [], th)
    expect(newTaskExtra(v, { doOn: '2026-12-17', thread: 'kaispan' })).toEqual({ thread: 'kaispan', status: 'todo', do_on: '2026-12-17', rank: 8 })
    expect(newTaskExtra(v, { doOn: null, thread: 'kaispan' })).toEqual({ thread: 'kaispan' })
    expect(newTaskExtra(v, { doOn: thisWeek(), thread: null })).toMatchObject({ status: 'todo', do_on: thisWeek() })
    expect(newTaskExtra(v, { doOn: null, thread: 'ghost' })).toEqual({}) // 不存在的主题不写
  })
  it('选择器按钮上的字一眼看得出选了什么：明天 12/17 / 本周 / 下周 / 某一天；清掉了是「不排期」', () => {
    setToday('2026-12-16')
    expect(draftDateLabel(null, '2026-12-16')).toBe('不排期')
    expect(draftDateLabel('2026-12-17', '2026-12-16')).toBe('明天 12/17')
    expect(draftDateLabel('2026-12-16', '2026-12-16')).toBe('今天 12/16')
    expect(draftDateLabel('2026-12-20', '2026-12-16')).toMatch(/^12\/20 周/)
    expect(draftDateLabel(thisWeek(), '2026-12-16')).toBe('本周 12/14–12/20')
    expect(draftDateLabel(nextWeek(), '2026-12-16')).toBe('下周 12/21–12/27')
    expect(draftHint({ doOn: '2026-12-17', thread: null }, '2026-12-16')).toBe('回车新建，排到 明天 12/17')
    expect(draftHint({ doOn: thisWeek(), thread: null }, '2026-12-16')).toBe('回车新建，排到 本周 12/14–12/20')
    expect(draftThread('KaiSpan')).toBe('KaiSpan')
  })
  it('建完 / 不管怎么关面板都复位成 EMPTY_DRAFT = 回到「今天」（不是复位成空；上一条的选择不粘住）', () => {
    expect(p).toMatch(/useEffect\(\(\) => \{\s*if \(open\) return\s*setTitle\(''\)\s*setDraft\(EMPTY_DRAFT\)\s*setActive\(-1\)/)
    expect(p).toContain('const extra = newTaskExtra(getDisplayedView(), resolveDraft(draft, getToday()))')
    expect(p).toMatch(/void createTask\(title, extra\)\s*close\(\)/)
  })
  it('选完日期 / 主题焦点回到输入框（否则回车会去按选择器按钮）', () => {
    expect(p).toContain('restoreFocus={restoreFocus}')
    expect(p).toMatch(/inputRef\.current\?\.focus\(\)/)
  })
  it('没有内联语法：标题原样交给 createTask，不解析 #主题 / 日期词', () => {
    expect(p).not.toMatch(/match\(|RegExp|\.replace\(|#/)
  })
})

describe('共用组件：卡片上的改期 / 换主题和面板里的选择器是同一套', () => {
  const sched = strip(read('./ScheduleMenu.tsx'))
  const resched = strip(read('./RescheduleMenu.tsx'))
  const thread = strip(read('./ThreadMenu.tsx'))
  const panel = strip(read('./QuickPanel.tsx'))
  it('日期：RescheduleMenu 和 QuickPanel 都用 ScheduleMenu；选项（明天 / 选日期… / 放入本周 / 下周）只在 ScheduleMenu 里写一份', () => {
    expect(resched).toMatch(/<ScheduleMenu[\s>]/)
    expect(panel).toMatch(/<ScheduleMenu[\s>]/)
    for (const text of ['明天', '选日期…', '放入本周', '下周']) {
      expect(sched, text).toContain(text)
      expect(panel.replace('放进收件箱', ''), text).not.toContain(`>${text}<`)
      expect(resched, text).not.toContain(`>${text}<`)
    }
    expect(resched).not.toMatch(/<Calendar[\s/>]/)
    expect(panel).not.toMatch(/<Calendar[\s/>]/)
    expect(sched).toMatch(/<Calendar[\s/>]/)
  })
  it('卡片独有的（以后再说 / 删除）仍在 RescheduleMenu，不泄漏进共用部分；面板独有的「不排期」只在面板', () => {
    expect(resched).toContain('以后再说')
    expect(resched).toContain('删除')
    expect(sched).not.toMatch(/以后再说|删除|不排期/)
    expect(panel).toContain('不排期')
  })
  it('主题：ThreadMenu 和 QuickPanel 都用 ThreadMenuItems（同样的主题列表、色点、「当前」、未分类）', () => {
    expect(thread).toMatch(/<ThreadMenuItems[\s>]/)
    expect(panel).toMatch(/<ThreadMenuItems[\s>]/)
    expect(thread.match(/未分类/g)?.length).toBeGreaterThanOrEqual(1)
    expect(panel).not.toContain('<ThreadDot thread={t}')
  })
  it('卡片改期仍然只是 moveTask / moveTaskToDate（没有自己的数据逻辑）；选项值来自同一个 scheduleOptions', () => {
    expect(resched).toContain('moveTaskToDate(task.id, date)')
    expect(resched).toContain('moveTask(task.id, kind)')
    expect(sched).toContain('export function scheduleOptions')
  })
})
