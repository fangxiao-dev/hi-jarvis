/*
 * 批量改动抽屉：≥3 条的 commit、或任何带失败的批量 commit，在这里逐项展示。
 * 它只读 feedbackStore 里的记录——「3 成功 1 失败」是数出来的，不是编出来的。
 */
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Separator } from '@/components/ui/separator'
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { overwriteStale, resolveStale, undoRecord } from '@/data/commit'
import { counts, useFeedback, type ItemRecord } from '@/data/feedbackStore'
import { STALE_DRAWER_HINT, STALE_DRAWER_NOTE, STALE_KEEP, STALE_OVERWRITE } from '@/data/staleCopy'
import { NORMALIZED_DETAIL, normalizedShort } from '@/domain/describe'

function ItemStatus({ item, recordId }: { item: ItemRecord; recordId: string }) {
  switch (item.state) {
    case 'pending':
      return <Badge variant="muted">提交中…</Badge>
    case 'ok':
      return <Badge variant="ok">已写入</Badge>
    case 'undone':
      return <Badge variant="muted">已撤销</Badge>
    case 'failed':
      return <Badge variant="blocked">失败</Badge>
    case 'stale':
      return item.resolved ? (
        <Badge variant="muted">{item.resolved === 'theirs' ? '已保留文件里的版本' : '已覆盖'}</Badge>
      ) : (
        <span className="flex gap-1">
          <Button size="xs" variant="outline" className="h-5" onClick={() => resolveStale(recordId, item.id, 'theirs')}>
            {STALE_KEEP}
          </Button>
          <Button size="xs" variant="outline" className="h-5" onClick={() => void overwriteStale(recordId, item.id)}>
            {STALE_OVERWRITE}
          </Button>
        </span>
      )
  }
}

export function CommitDrawer() {
  const drawerId = useFeedback((s) => s.drawerId)
  const rec = useFeedback((s) => s.records.find((r) => r.id === drawerId))
  const close = useFeedback((s) => s.closeDrawer)
  const c = rec ? counts(rec) : null
  const undoable = rec ? rec.items.filter((i) => i.state === 'ok').length : 0

  return (
    <Sheet open={!!rec} onOpenChange={(o) => !o && close()}>
      <SheetContent side="right" className="gap-0 p-0">
        {rec && c && (
          <>
            <SheetHeader className="gap-1 border-b border-line p-3 pr-12">
              <SheetTitle className="text-lg">批量改动 · {c.total} 条</SheetTitle>
              <SheetDescription className="text-xs" data-testid="drawer-summary">
                {c.pending > 0 ? (
                  '提交中…'
                ) : c.bad === 0 && c.undone === 0 ? (
                  <span className="text-ok">{c.ok} 条全部成功</span>
                ) : (
                  <span className={c.bad ? 'font-medium text-warn' : 'text-dim'}>
                    {[c.ok && `${c.ok} 成功`, c.undone && `${c.undone} 已撤销`, c.bad && `${c.bad} 失败`].filter(Boolean).join(' · ')}
                  </span>
                )}
                {rec.label && <span className="block text-faint">{rec.label}</span>}
              </SheetDescription>
            </SheetHeader>
            <ScrollArea className="min-h-0 flex-1">
              <ul className="m-0 list-none p-0" data-testid="drawer-items">
                {rec.items.map((it, i) => (
                  <li key={it.id} data-state={it.state} className="px-3 py-1.5">
                    {i > 0 && <Separator className="-mx-3 mb-1.5 w-auto" />}
                    <div className="flex min-w-0 items-start gap-2">
                      <span className="min-w-0 flex-1 text-sm break-words">{it.title}</span>
                      <span className="flex-none">
                        <ItemStatus item={it} recordId={rec.id} />
                      </span>
                    </div>
                    {it.diff.map((d, k) => (
                      <div key={k} className="font-mono text-xs break-words text-dim">
                        {d}
                      </div>
                    ))}
                    {it.state === 'failed' && <div className="text-xs break-words text-danger">{it.detail}</div>}
                    {it.state === 'ok' && it.normalized && (
                      <div className="text-xs break-words text-warn" data-testid="normalized-notice">
                        ⚠ {normalizedShort(it.title)}。{NORMALIZED_DETAIL}
                      </div>
                    )}
                    {it.state === 'stale' && !it.resolved && (
                      <div className="text-xs text-warn">
                        {STALE_DRAWER_NOTE}
                        <span className="mt-0.5 block text-dim">{STALE_DRAWER_HINT}</span>
                      </div>
                    )}
                    {it.undoError && <div className="text-xs break-words text-danger">撤销失败：{it.undoError}</div>}
                  </li>
                ))}
              </ul>
            </ScrollArea>
            <SheetFooter className="flex-row gap-2 border-t border-line p-3">
              {rec.undoable && undoable > 0 && (
                <Button size="sm" disabled={c.pending > 0} onClick={() => void undoRecord(rec.id)}>
                  {c.bad === 0 ? '全部撤销' : `撤销已成功的 ${undoable} 条`}
                </Button>
              )}
              <Button size="sm" variant="outline" onClick={close}>
                关闭
              </Button>
            </SheetFooter>
          </>
        )}
      </SheetContent>
    </Sheet>
  )
}
