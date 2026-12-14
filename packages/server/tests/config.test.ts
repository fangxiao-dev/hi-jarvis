/**
 * 配置文件的 indexPath（可选）：
 *   - 不写 → ServerConfig 里没有这个键 → createServer 用默认 <vault>/.index/index.db（行为不变）
 *   - 相对路径相对**配置文件所在目录**（和 vault 一样），不是 cwd
 *   - createServer 真的把 SQLite 建在那里，vault 下不出现 .index
 */
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { loadConfig } from '../src/config'
import { StartupError } from '../src/errors'
import { createServer } from '../src/index'

const dirs: string[] = []
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
})

function configDir(json: unknown) {
  const dir = mkdtempSync(join(tmpdir(), 'itin-cfg-'))
  dirs.push(dir)
  const file = join(dir, 'conf', 'my.config.json')
  mkdirSync(join(dir, 'conf'), { recursive: true })
  writeFileSync(file, typeof json === 'string' ? json : JSON.stringify(json))
  return { dir, file }
}

describe('config：indexPath', () => {
  it('不配 → 结果里没有 indexPath 键（默认行为不变）', () => {
    const { file } = configDir({ vault: '../v', port: 4750 })
    const cfg = loadConfig(['--config', file], {})
    expect('indexPath' in cfg).toBe(false)
    expect(cfg.port).toBe(4750)
  })

  it('相对路径相对配置文件所在目录，而不是 cwd；vault 同理', () => {
    const { dir, file } = configDir({ vault: '../vault', indexPath: '../cache/index.db' })
    const cfg = loadConfig(['--config', file], {})
    expect(cfg.vault).toBe(resolve(dir, 'vault'))
    expect(cfg.indexPath).toBe(resolve(dir, 'cache', 'index.db'))
    expect(cfg.indexPath).not.toBe(resolve(process.cwd(), '../cache/index.db'))
  })

  it('绝对路径原样保留', () => {
    const abs = resolve(tmpdir(), 'somewhere', 'index.db')
    const { file } = configDir({ vault: '../vault', indexPath: abs })
    expect(loadConfig(['--config', file], {}).indexPath).toBe(abs)
  })

  it('仍然是 strict：未知键被拒；空 indexPath 被拒；"//" 注释键被接受并忽略', () => {
    expect(() => loadConfig(['--config', configDir({ vault: 'v', indexpath: 'x' }).file], {})).toThrow(StartupError)
    expect(() => loadConfig(['--config', configDir({ vault: 'v', indexPath: '' }).file], {})).toThrow(StartupError)
    const cfg = loadConfig(['--config', configDir({ '//': '说明', vault: 'v' }).file], {})
    expect(Object.keys(cfg)).not.toContain('//')
  })

  it('createServer 真的把索引建在 indexPath，vault 下不出现 .index；不传则在 <vault>/.index/index.db', async () => {
    const { dir, file } = configDir({ vault: '../vault', indexPath: '../cache/deep/index.db' })
    mkdirSync(join(dir, 'vault'), { recursive: true })
    const cfg = loadConfig(['--config', file], {})
    const srv = await createServer({ vault: cfg.vault, ...(cfg.indexPath ? { indexPath: cfg.indexPath } : {}) })
    try {
      expect(srv.indexPath).toBe(cfg.indexPath)
      expect(existsSync(join(dir, 'cache', 'deep', 'index.db'))).toBe(true)
      expect(existsSync(join(dir, 'vault', '.index'))).toBe(false)
    } finally {
      await srv.close()
    }

    const plain = await createServer({ vault: cfg.vault })
    try {
      expect(plain.indexPath).toBe(join(cfg.vault, '.index', 'index.db'))
      expect(existsSync(plain.indexPath)).toBe(true)
    } finally {
      await plain.close()
    }
  })
})
