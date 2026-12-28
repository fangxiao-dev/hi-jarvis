import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import './index.css'
import { Toaster } from '@/components/ui/sonner'
import { TOAST_MS } from '@/lib/toastTiming'
import { TooltipProvider } from '@/components/ui/tooltip'
import { adapter } from '@/data'
import { FIXTURE_TODAY } from '@/data/fixtures'
import { mockControl } from '@/data/mockAdapter'
import { bindQueryClient } from '@/data/sync'
import { setToday } from '@/lib/clock'
import { initTheme } from '@/lib/theme'
import { initDensity } from '@/lib/tokens'

initTheme()
initDensity()

// mock 的 fixture 日期锚定在 FIXTURE_TODAY；?today=YYYY-MM-DD 可覆盖；真 adapter 用系统日期。
const override = new URLSearchParams(location.search).get('today')
if (override) setToday(override)
else if (adapter.kind === 'mock') setToday(FIXTURE_TODAY)

const queryClient = new QueryClient({ defaultOptions: { queries: { retry: 1 } } })
bindQueryClient(queryClient)

// 开发环境把故障注入挂在 window 上，浏览器里自测用
if (import.meta.env.DEV && adapter.kind === 'mock') {
  Object.assign(window, { __mock: mockControl })
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <TooltipProvider delayDuration={300}>
        <App />
        <Toaster position="bottom-center" duration={TOAST_MS} />
      </TooltipProvider>
    </QueryClientProvider>
  </StrictMode>,
)
