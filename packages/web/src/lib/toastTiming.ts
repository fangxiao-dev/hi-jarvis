/*
 * toast 停留时长（第二十轮）。**操作 toast 全部 3 秒**：带「撤销」的、「没有改动」、「已撤销」这些，一套数。
 * 消失之后撤销能力不受影响：撤销历史（data/undoLast.ts、记录）、全局 Ctrl+Z 和顶栏撤销钮都不挂在 toast 上。
 * 失败 / 冲突类提示**不在这一套里**——它们是为了不让人错过失败而更久：
 *   · FAIL_TOAST_MS = 4000：失败 / 警告（原来没写 duration，吃的是 sonner 的默认 4000，这里只是把它显式写出来，没变）
 *   · 写入失败回滚 10000、写入冲突 15000：在 data/commit.ts 里各自写着，没动
 * Toaster 的默认时长也设成 TOAST_MS（main.tsx），所以以后新加的普通 toast 不写 duration 就是 3 秒。
 */
export const TOAST_MS = 3000
export const FAIL_TOAST_MS = 4000
