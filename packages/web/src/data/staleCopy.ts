/*
 * 「这条在别处被改过」（stale）的文案。toast 和批量抽屉共用，免得两处各说各的。
 *
 * 写给单机用户看的：「对方」在这个项目里其实就是他自己——在 Obsidian 里保存了这个文件、或另一个标签页 / agent 写了它。
 * 所以直说「文件在页面之外被改过」，并且把两个按钮各自会发生什么写清楚。
 */
import { plainTitle } from '@/lib/inlineMd'
export const STALE_KEEP = '保留文件里的'
export const STALE_OVERWRITE = '用我的覆盖'

/** 同一条记录只留一个 toast：连点 / 连续写同一个东西时，相同 id 的 toast 是被替换而不是叠起来。 */
export const staleToastId = (itemId: string) => `stale:${itemId}`
export const failToastId = (itemId: string) => `fail:${itemId}`

/**
 * @param title 磁盘上**当前**的标题（不是我们发请求时手里的旧标题——列表显示的已经是新的了）
 * @param diff  用户这次想做的改动（describePatch 的输出），可为空
 */
export function staleToastCopy(title: string, diff: string[]): { title: string; description: string } {
  const mine = diff.length ? diff.join('；').slice(0, 80) : '你这次的改动'
  return {
    title: `「${plainTitle(title)}」在页面之外被改过（比如你在 Obsidian 里保存了它）`,
    description: [
      `页面已换成文件里的最新内容，你这次的改动没有保存。想改的话请再操作一次，或：`,
      `· ${STALE_KEEP}：不再改动，以文件为准`,
      `· ${STALE_OVERWRITE}：把「${mine}」重新写进去，会替换文件里刚才那处新改动（可撤销）`,
    ].join('\n'),
  }
}

export const STALE_DRAWER_NOTE = '这条在页面之外被改过 —— 页面已换成文件里的最新内容，你的改动没有保存。'
export const STALE_DRAWER_HINT = `${STALE_KEEP}：以文件为准，不再改动。${STALE_OVERWRITE}：把你的改动重新写进去，替换文件里那处新改动（可撤销）。`
