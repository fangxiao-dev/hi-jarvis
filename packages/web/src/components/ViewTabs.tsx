/* 工作台 / 挂历 / 全景 的切换。路由在 lib/route.ts（hash），所以刷新不丢、能直达；这里只是它的 shadcn Tabs 皮肤。 */
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { navigate, useRoute, VIEWS, type ViewId } from '@/lib/route'

export function ViewTabs() {
  const route = useRoute()
  return (
    <Tabs value={route.view} onValueChange={(v) => navigate({ view: v as ViewId, week: null })}>
      <TabsList aria-label="视图" className="h-7">
        {VIEWS.map((v) => (
          <TabsTrigger key={v.id} value={v.id} className="px-2.5 text-xs">
            {v.label}
          </TabsTrigger>
        ))}
      </TabsList>
    </Tabs>
  )
}
