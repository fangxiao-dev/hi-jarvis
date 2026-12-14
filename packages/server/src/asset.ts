import { lstat, readFile, realpath, stat } from 'node:fs/promises'
import { extname, isAbsolute, relative, resolve } from 'node:path'
import { errCode } from './errors'

const TYPES: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.pdf': 'application/pdf',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.json': 'application/json',
  '.canvas': 'application/json',
}

const reply = (status: number, error: string, message: string) =>
  new Response(JSON.stringify({ error, message }), { status, headers: { 'content-type': 'application/json; charset=utf-8' } })

const inside = (base: string, target: string) => {
  const rel = relative(base, target)
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))
}

/** 隐藏段（.backup / .index / .git / .obsidian…）一律不服务：备份里有全部文件的历史原文。 */
function unsafe(p: string): string | null {
  if (p.includes('\0')) return '路径含空字符'
  if (p.includes('\\')) return '路径不许含反斜杠'
  if (p.includes(':')) return '路径不许含冒号（盘符 / 数据流）'
  if (p.startsWith('/')) return '路径必须是相对 vault 根的相对路径'
  if (p.split('/').some((s) => s === '..' || s.startsWith('.'))) return '路径不许含 .. 或隐藏目录'
  return null
}

/**
 * GET /api/asset?path=<相对 vault 根>。
 * 校验对象是「原串 + 它所有的 URL 解码形态」（%2e%2e 解一次就是 ..）；真正读文件前再 realpath 一次，
 * 所以 vault 内指向 vault 外的符号链接也拒（403）。读的是 realpath 之后的路径，避免检查与使用之间被换掉。
 */
export async function serveAsset(root: string, p: string | undefined): Promise<Response> {
  if (!p) return reply(400, 'invalid_request', '缺少 path 参数')

  const forms = [p]
  for (let cur = p, i = 0; i < 3; i++) {
    let next: string
    try {
      next = decodeURIComponent(cur)
    } catch {
      return reply(403, 'forbidden', '路径编码非法')
    }
    if (next === cur) break
    forms.push(next)
    cur = next
  }
  for (const f of forms) {
    const why = unsafe(f)
    if (why) return reply(403, 'forbidden', why)
  }

  const abs = resolve(root, p)
  if (!inside(root, abs)) return reply(403, 'forbidden', '路径越出 vault')
  try {
    let component = root
    for (const part of p.split('/').filter(Boolean)) {
      component = resolve(component, part)
      if ((await lstat(component)).isSymbolicLink()) return reply(403, 'forbidden', '不允许符号链接')
    }
    const [real, rootReal] = await Promise.all([realpath(abs), realpath(root)])
    if (!inside(rootReal, real)) return reply(403, 'forbidden', '路径（经符号链接）越出 vault')
    if (relative(rootReal, real).split(/[\\/]/).some((s) => s.startsWith('.'))) return reply(403, 'forbidden', '不服务隐藏目录')
    if (!(await stat(real)).isFile()) return reply(404, 'not_found', '不是文件')
    const body = await readFile(real)
    return new Response(new Uint8Array(body), {
      status: 200,
      headers: {
        'content-type': TYPES[extname(real).toLowerCase()] ?? 'application/octet-stream',
        'content-length': String(body.length),
        'x-content-type-options': 'nosniff',
        'content-security-policy': 'sandbox', // 直接打开 svg / html 也不执行脚本
        'cache-control': 'no-cache',
      },
    })
  } catch (e) {
    if (errCode(e) === 'ENOENT' || errCode(e) === 'ENOTDIR') return reply(404, 'not_found', '文件不存在')
    throw e
  }
}
