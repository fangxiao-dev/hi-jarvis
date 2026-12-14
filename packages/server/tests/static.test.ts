import { execFileSync } from 'node:child_process'
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { afterEach, expect, it } from 'vitest'
import { buildApp } from '../src/app'
import type { Service } from '../src/service'

let dir = ''
afterEach(async () => { if (dir) await rm(dir, { recursive: true, force: true }) })

async function makeDist(): Promise<string> {
  dir = await mkdtemp(join(tmpdir(), 'itinerary-static-'))
  const dist = join(dir, 'dist')
  await mkdir(join(dist, 'assets'), { recursive: true })
  await writeFile(join(dist, 'index.html'), '<html>SPA</html>')
  await writeFile(join(dist, 'assets', 'app.js'), 'asset content')
  await writeFile(join(dir, 'secret.txt'), 'top secret') // dist 之外
  return dist
}

it('serves built assets and SPA fallback without swallowing unknown API routes', async () => {
  const dist = await makeDist()
  const app = buildApp({ closed: false } as Service, dist)
  expect(await (await app.request('/')).text()).toContain('SPA')
  expect(await (await app.request('/assets/app.js')).text()).toBe('asset content')
  expect(await (await app.request('/some/view')).text()).toContain('SPA')
  expect((await app.request('/api/unknown')).status).toBe(404)
})

it('does not serve files outside dist (path traversal)', async () => {
  const dist = await makeDist()
  const app = buildApp({ closed: false } as Service, dist)
  for (const p of ['/%2e%2e/secret.txt', '/..%5csecret.txt', '/assets/..%2f..%2fsecret.txt']) {
    const body = await (await app.request(p)).text()
    expect(body, p).not.toContain('top secret')
  }
})

// 以后做开机自启时任务计划程序给的 cwd 是任意的：静态文件必须与 cwd 无关。
it('serves static files regardless of the process cwd (fresh process per cwd)', async () => {
  const dist = await makeDist()
  const here = dirname(fileURLToPath(import.meta.url))
  const serverDir = resolve(here, '..')
  const repoRoot = resolve(serverDir, '..', '..')
  const tsxEsm = pathToFileURL(createRequire(import.meta.url).resolve('tsx/esm')).href
  const probe = join(here, 'fixtures', 'cwd-probe.ts')
  for (const cwd of [repoRoot, serverDir, tmpdir(), resolve(repoRoot, '..')]) {
    const stdout = execFileSync(process.execPath, ['--import', tsxEsm, probe, dist], { cwd, encoding: 'utf8', timeout: 60_000 })
    const { cwd: seen, out } = JSON.parse(stdout.trim().split('\n').pop()!)
    expect(resolve(seen).toLowerCase(), 'child really ran in that cwd').toBe(resolve(cwd).toLowerCase())
    expect(out['/'].body, cwd).toContain('SPA')
    expect(out['/index.html'].type).toMatch(/text\/html/)
    expect(out['/assets/app.js'].body, cwd).toBe('asset content')
    expect(out['/assets/app.js'].type).toMatch(/javascript/)
    expect(out['/some/view'].body, cwd).toContain('SPA')
    expect(out['/%2e%2e/secret.txt'].body).not.toContain('top secret')
    expect(out['/..%5csecret.txt'].body).not.toContain('top secret')
    expect(out['/api/unknown'].status).toBe(404)
  }
}, 120_000)
