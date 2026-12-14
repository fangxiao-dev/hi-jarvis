import { readFile } from 'node:fs/promises'
import { errCode, errMsg } from './errors'
import { sleep } from './queue'

/**
 * 「资源暂时被占」的退避（ms）。rename 和读原文**共用这一套**：共 1 + 5 次尝试，合计等待约 1.2s——
 * Obsidian / 杀毒 / 云盘的占用通常几百毫秒内释放。
 */
export const BACKOFF_MS = [40, 80, 160, 320, 640]
/** 只有「资源暂时被占」才值得重试；ENOENT / EXDEV / ENOSPC 重试没有意义。 */
export const TRANSIENT = new Set(['EBUSY', 'EPERM', 'EACCES', 'EAGAIN', 'EMFILE', 'ENFILE'])
/** TRANSIENT 里「文件被别的程序占着 / 不让碰」的那几个（其余是系统资源暂时不足）。 */
const OCCUPIED = new Set(['EBUSY', 'EPERM', 'EACCES'])

export const isTransient = (e: unknown): boolean => TRANSIENT.has(errCode(e) ?? '')

/** 退避耗尽（或遇到非瞬时错误）后的读失败：保留原始 code，并记下重试了几次，供拼人话。 */
export class ReadFailure extends Error {
  readonly code: string | undefined
  constructor(
    readonly rel: string,
    /** 实际重试的次数（不含首次尝试）。 */
    readonly retries: number,
    cause: unknown,
  ) {
    super(errMsg(cause), { cause })
    this.name = 'ReadFailure'
    this.code = errCode(cause)
  }
}

/**
 * 读文件原文，对「瞬时占用」做和 rename 一样的有限退避。独占打开（FileShare=None，杀毒 / 云盘 / 编辑器常见）时
 * Windows 上 readFile 直接 EBUSY；它们通常几百毫秒就放手，所以应该在同一次请求里等一等，而不是立刻 write_failed。
 * 睡眠发生在任何锁之外。ENOENT 等非瞬时错误不重试。
 */
export async function readTextRetrying(abs: string, rel: string): Promise<string> {
  for (let i = 0; ; i++) {
    try {
      return await readFile(abs, 'utf8')
    } catch (e) {
      if (i >= BACKOFF_MS.length || !isTransient(e)) throw new ReadFailure(rel, i, e)
      console.warn(`[io] 读取 ${rel} 失败（${errCode(e)}），${BACKOFF_MS[i]}ms 后重试（第 ${i + 1}/${BACKOFF_MS.length} 次）`)
      await sleep(BACKOFF_MS[i])
    }
  }
}

/**
 * 读失败 → 给人看的一句话（进 `write_failed.detail`）。**区分两种情形**：
 *   ENOENT            → 文件确实不在了（被移动 / 删除）
 *   EBUSY/EPERM/EACCES → 文件在，只是被别的程序占着（杀毒 / 云盘 / 编辑器）——不能说成「被删除」
 */
export function readFailDetail(rel: string, e: unknown, what = '文件'): string {
  const code = errCode(e) ?? errMsg(e)
  const retries = e instanceof ReadFailure ? e.retries : 0
  if (code === 'ENOENT') return `${what} ${rel} 找不到了（可能刚被移动或删除；已让索引重新对账，稍后重试）：ENOENT`
  if (OCCUPIED.has(code)) {
    return `${what} ${rel} 正被别的程序占用（杀毒软件 / 云盘同步 / 编辑器），已等待重试 ${retries} 次仍未释放（也可能是权限不足）。文件还在、没有被改动，这次的改动没有写入——稍后重试即可：${code}`
  }
  if (isTransient(e)) return `${what} ${rel} 暂时读不了（系统资源不足），已重试 ${retries} 次，这次的改动没有写入——稍后重试即可：${code}`
  return `${what} ${rel} 读取失败：${code} ${errMsg(e)}`
}
