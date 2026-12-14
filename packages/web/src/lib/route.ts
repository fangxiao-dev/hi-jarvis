/*
 * 页面级视图的路由（纯函数 + 一个 hook）。用 location.hash：刷新不丢当前视图、可以直接发链接，
 * 又不需要服务端为 /cal /pano 做回退。`?today=` 之类的 query 不受影响。
 *
 *   #/          工作台（workspace 配置渲染的那个）
 *   #/cal       挂历，当前周          #/cal/2026-W51   挂历，指定周
 *   #/pano      全景
 * 认不得的 hash 一律回到工作台，不抛错（人手敲的链接）。
 */
import { parseDoOn } from '@itinerary/schema/browser'
import { useSyncExternalStore } from 'react'

export type ViewId = 'work' | 'cal' | 'pano'
export interface Route {
  view: ViewId
  /** 仅 cal：ISO 周（YYYY-Www）。null = 当前周 */
  week: string | null
}

export const VIEWS: { id: ViewId; label: string }[] = [
  { id: 'work', label: '工作台' },
  { id: 'cal', label: '挂历' },
  { id: 'pano', label: '全景' },
]

function validWeek(w: string | undefined): string | null {
  if (!w) return null
  try {
    const p = parseDoOn(w)
    return p.kind === 'week' ? p.week : null
  } catch {
    return null
  }
}

export function parseRoute(hash: string): Route {
  const [, view, arg] = hash.replace(/^#/, '').split('/')
  if (view === 'cal') return { view: 'cal', week: validWeek(arg) }
  if (view === 'pano') return { view: 'pano', week: null }
  return { view: 'work', week: null }
}

export function formatRoute(r: Route): string {
  if (r.view === 'cal') return r.week ? `#/cal/${r.week}` : '#/cal'
  if (r.view === 'pano') return '#/pano'
  return '#/'
}

export function navigate(r: Route) {
  const h = formatRoute(r)
  if (location.hash !== h) location.hash = h
}

const subscribe = (cb: () => void) => {
  window.addEventListener('hashchange', cb)
  return () => window.removeEventListener('hashchange', cb)
}
const snapshot = () => location.hash

/** 订阅的是 hash 字符串（稳定的原语值），解析放在外面，所以不会每次渲染都得到新对象而死循环。 */
export function useRoute(): Route {
  const hash = useSyncExternalStore(subscribe, snapshot, () => '')
  return parseRoute(hash)
}
