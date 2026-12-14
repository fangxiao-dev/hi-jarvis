/** 启动期错误：message 是给人看的一句话，main.ts 打印后以非 0 退出，不打印堆栈。 */
export class StartupError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options)
    this.name = 'StartupError'
  }
}

/** 写盘失败（备份 / 临时文件 / rename）。detail 直接进 `write_failed` 结果。 */
export class WriteError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options)
    this.name = 'WriteError'
  }
}

export const errMsg = (e: unknown): string => (e instanceof Error ? e.message : String(e))
export const errCode = (e: unknown): string | undefined => (e as NodeJS.ErrnoException | null)?.code
