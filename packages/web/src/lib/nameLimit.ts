/*
 * 名字长度上限（全景里点分组头就地改主题名：不超过 10 个字符，汉字和英文都按 1 个算）。
 * 按**码点**数（Array.from），不用 .length——否则一个 emoji（UTF-16 两个单元）会被算成 2。
 * 纯函数：EditableText 在 beforeinput 里用 fitInsert 决定「这一次输入能放进去几个字」，超出的**输不进去**（不是存了再报错）。
 */
export const THREAD_NAME_MAX = 10

export const cpLen = (s: string): number => Array.from(s).length
export const clampCp = (s: string, max: number): string => (cpLen(s) <= max ? s : Array.from(s).slice(0, max).join(''))

/**
 * 当前文字 cur，选区 [s, e)（UTF-16 偏移，和 DOM 的 Range 一致），要输入 ins：返回**放得下的那一段** ins。
 * 选区会被替换掉，所以容量 = max − 选区之外剩下的字数；已经超长的旧名字再输入就是 0（只能删、不能加）。
 */
export function fitInsert(cur: string, s: number, e: number, ins: string, max: number): string {
  const rest = cpLen(cur.slice(0, s) + cur.slice(e))
  const room = max - rest
  return room <= 0 ? '' : clampCp(ins, room)
}
