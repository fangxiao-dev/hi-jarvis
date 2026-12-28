import { TriangleAlert } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { useSync } from '@/data/syncStore'

/** snapshot.errors[]：校验失败/同 id 的文件。服务不崩，但错误必须看得见，不能被吞。 */
export function ErrorsBadge() {
  const errors = useSync((s) => s.errors)
  if (!errors.length) return null
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="outline" size="xs" className="h-6 gap-1 border-warn/40 text-warn max-[900px]:h-8" aria-label={`${errors.length} 个文件有问题`}>
          <TriangleAlert />
          {errors.length}
          <span className="max-sm:hidden"> 个文件有问题</span>
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 gap-1.5">
        <div className="text-xs text-dim">这些文件没有被加载（其余数据正常）：</div>
        {errors.map((e) => (
          <div key={e.path} className="text-xs">
            <div className="font-mono break-all text-fg">{e.path}</div>
            <div className="break-words text-warn">{e.message}</div>
          </div>
        ))}
      </PopoverContent>
    </Popover>
  )
}
