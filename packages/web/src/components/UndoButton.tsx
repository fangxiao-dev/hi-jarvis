/* 顶栏的「撤销」：只在真的有东西可撤时出现，没有就不占位。 */
import { Undo2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { undoLast, useCanUndo } from '@/data/undoLast'

export function UndoButton() {
  const can = useCanUndo()
  if (!can) return null
  return (
    <Button variant="outline" size="xs" className="h-6 gap-1 text-dim max-[900px]:h-8 max-sm:min-w-8" onClick={undoLast} title="撤销上一次改动（Ctrl Z）">
      <Undo2 /> <span className="max-sm:hidden">撤销</span>
    </Button>
  )
}
