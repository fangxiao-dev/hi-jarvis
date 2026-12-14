import { readFile, stat } from 'node:fs/promises'
import { join, resolve, sep } from 'node:path'
import { getMimeType } from 'hono/utils/mime'

/**
 * 自己读文件，不用 @hono/node-server 的 serveStatic：
 * 1. 它的 root 按文档只支持「相对 process.cwd()」，绝对路径不受支持（目前能用只是 join 的副作用）；本函数全程用绝对路径，与 cwd 无关。
 * 2. 它的 ESM 入口含 `import { versions } from "process"`。在 `pnpm --parallel` + `tsx watch` 下，加载内建 process 模块会同步触碰
 *    process.stdin 并永久卡死整个后端（无报错、无输出）。这里刻意不引入任何会 import "process" / "node:process" 的模块。
 */
export async function readStatic(root: string, urlPath: string): Promise<Response | null> {
  let rel: string
  try {
    rel = decodeURIComponent(urlPath)
  } catch {
    return null
  }
  if (rel.includes('\0') || rel.includes('\\') || rel.split('/').includes('..')) return null
  const base = resolve(root)
  let file = resolve(base, `.${rel.startsWith('/') ? rel : `/${rel}`}`)
  if (file !== base && !file.startsWith(base + sep)) return null
  try {
    let st = await stat(file)
    if (st.isDirectory()) {
      file = join(file, 'index.html')
      st = await stat(file)
    }
    if (!st.isFile()) return null
    const body = await readFile(file)
    const headers: Record<string, string> = {
      'content-type': getMimeType(file) ?? 'application/octet-stream',
      'content-length': String(body.byteLength),
    }
    if (file.endsWith(`${sep}index.html`)) headers['cache-control'] = 'no-cache' // 入口页必须随构建更新；assets/ 文件名带 hash
    return new Response(new Uint8Array(body), { headers })
  } catch {
    return null
  }
}
