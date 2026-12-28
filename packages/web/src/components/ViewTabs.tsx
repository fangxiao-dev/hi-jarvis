/* 工作台 / 挂历 / 全景 的切换。路由在 lib/route.ts（hash），所以刷新不丢、能直达；这里只是它的 shadcn Tabs 皮肤。 */
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { navigate, useRoute, VIEWS, type ViewId } from '@/lib/route'

export function ViewTabs() {
  const route = useRoute()
  return (
    <Tabs
      value={route.view}
      onValueChange={(v) => navigate({ view: v as ViewId, week: null })}
      className="max-[900px]:order-10 max-[900px]:mt-1.5 max-[900px]:min-w-0 max-[900px]:flex-1"
    >
      {/* <900（触屏为主）：标签条 40px 高、占满第二行剩余宽度；触发器再用 ::before 上下各外扩 4px，实际命中 ≥ 41px，视觉不跟着变胖 */}
      <TabsList aria-label="视图" className="h-7 max-[900px]:h-10 max-[900px]:w-full">
        {VIEWS.map((v) => (
          <TabsTrigger key={v.id} value={v.id} className="px-2.5 text-xs before:absolute before:inset-x-0 before:-inset-y-1 before:content-[''] max-[900px]:text-sm">
            {v.label}
          </TabsTrigger>
        ))}
      </TabsList>
    </Tabs>
  )
}
