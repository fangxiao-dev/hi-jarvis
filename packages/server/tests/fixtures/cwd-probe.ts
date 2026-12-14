// 在子进程里被 static.test.ts 以不同 cwd 启动：用 argv[2] 作静态目录，请求几个路径，把结果以 JSON 打到 stdout。
import { buildApp } from '../../src/app'
import type { Service } from '../../src/service'

const dist = process.argv[2]
const app = buildApp({ closed: false } as Service, dist)
const out: Record<string, { status: number; type: string | null; body: string }> = {}
for (const p of ['/', '/index.html', '/assets/app.js', '/some/view', '/%2e%2e/secret.txt', '/..%5csecret.txt', '/api/unknown']) {
  const r = await app.request(p)
  out[p] = { status: r.status, type: r.headers.get('content-type'), body: (await r.text()).slice(0, 80) }
}
console.log(JSON.stringify({ cwd: process.cwd(), out }))
