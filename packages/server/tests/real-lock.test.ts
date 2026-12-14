/**
 * 真实 Windows 文件占用 → rename 失败路径（docs/IMPLEMENTATION-PLAN.md「Windows 文件占用」验收）。
 *
 * 与 mutate.test.ts 的「故障注入」不同：这里**不注入** rename，而是在测试进程里对目标文件
 * 持有一个真实的打开句柄（等价于 Obsidian / 杀毒 / OneDrive 的占用）。实测（2026-12，Windows 11 + Node 24）：
 *   - 只要目标上有任何打开的句柄，覆盖式 rename 就失败，错误码是 **EPERM**（errno -4048），不是 EBUSY；
 *     连 Node 默认的 FILE_SHARE_READ|WRITE|DELETE 打开也一样。
 *   - 同一个句柄不会阻止截断重写（open 'w' 成功）——所以「退化为截断重写」在真实环境里是**会成功、会毁数据**的路径，
 *     这条约定必须靠代码守住，不能指望系统拦。
 * 非 Windows 上句柄不挡 rename，真实占用用例自动跳过；错误码分类用例（注入）到处都跑。
 */
import { spawn } from 'node:child_process'
import { closeSync, openSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { sleep, start, taskMd } from './helpers'

const P = 'tasks/t2--visa.md'
const T2 = taskMd('t2', { title: 'visa', do_on: '2026-12-18' })
const tmpsOf = (h: { abs(r: string): string }) => readdirSync(h.abs('tasks')).filter((f) => f.endsWith('.tmp'))

describe('rename 重试对「瞬时占用」错误码的分类', () => {
  // 真实 Windows 报 EPERM；EBUSY / EACCES 是杀毒 / 云盘 / 其它 API 路径上也见过的同族错误。三者都必须被重试。
  it.each(['EPERM', 'EBUSY', 'EACCES'])('只失败一次的 %s → 退避重试后成功', async (code) => {
    const h = await start({ [P]: T2 })
    h.fault = { match: (p) => p === P, times: 1, code }
    const { body } = await h.mutate([{ id: 't2', rev: await h.revOf('t2'), patch: { do_on: '2026-12-25' } }])
    expect(body.results[0].ok).toBe(true)
    expect(h.renameCalls.filter((p) => p === P).length).toBe(2)
  })

  it('非瞬时错误码（ENOSPC）不重试，立刻放弃，原文不动', async () => {
    const h = await start({ [P]: T2 })
    h.fault = { match: (p) => p === P, times: Infinity, code: 'ENOSPC' }
    const { body } = await h.mutate([{ id: 't2', rev: await h.revOf('t2'), patch: { do_on: '2026-12-25' } }])
    expect(body.results[0]).toMatchObject({ ok: false, reason: 'write_failed', detail: expect.stringMatching(/ENOSPC/) })
    expect(h.renameCalls.filter((p) => p === P).length).toBe(1)
    expect(h.read(P)).toBe(T2)
  })
})

describe.skipIf(process.platform !== 'win32')('真实 Windows 文件占用（不注入 rename）', () => {
  it('目标上有打开的句柄 → 真实 EPERM；有限退避后 write_failed；原文逐字节完好；临时文件保留；释放后重发成功', async () => {
    const h = await start({ [P]: T2 }, { injectRename: false })
    const rev = await h.revOf('t2')
    const fd = openSync(h.abs(P), 'r+') // 真占用：Node 默认共享模式，Windows 上依然挡住覆盖式 rename
    try {
      const t0 = Date.now()
      const { status, body } = await h.mutate([{ id: 't2', rev, patch: { do_on: '2026-12-25' } }])
      const ms = Date.now() - t0
      expect(status).toBe(200)
      expect(body.results[0]).toMatchObject({ id: 't2', ok: false, reason: 'write_failed' })
      // 真实错误码就是 EPERM——如果哪天变成别的（且不在重试集里），这条会先红
      expect(body.results[0].detail).toMatch(/EPERM/)
      expect(ms).toBeGreaterThan(1000) // 退避确实发生了：40+80+160+320+640 ≈ 1.24s
      expect(ms).toBeLessThan(10_000) // 且是有限的
      expect(h.read(P)).toBe(T2) // 原文完好
      expect(tmpsOf(h).length).toBe(1) // 新内容保留在临时文件里
      expect(h.read(`tasks/${tmpsOf(h)[0]}`)).toContain('do_on: 2026-12-25')
      expect(await h.revOf('t2')).toBe(rev) // 索引没被搞乱
    } finally {
      closeSync(fd)
    }
    const retry = await h.mutate([{ id: 't2', rev, patch: { do_on: '2026-12-25' } }]) // 解除占用后同一请求原样重发
    expect(retry.body.results[0].ok).toBe(true)
    expect(h.read(P)).toContain('do_on: 2026-12-25')
  }, 20_000)

  it('占用在退避窗口内释放 → 同一次请求内重试成功', async () => {
    const h = await start({ [P]: T2 }, { injectRename: false })
    const fd = openSync(h.abs(P), 'r+')
    const release = sleep(400).then(() => closeSync(fd))
    const { body } = await h.mutate([{ id: 't2', rev: await h.revOf('t2'), patch: { do_on: '2026-12-25' } }])
    await release
    expect(body.results[0].ok).toBe(true)
    expect(h.read(P)).toContain('do_on: 2026-12-25')
    expect(tmpsOf(h)).toEqual([]) // 成功的 rename 消耗了临时文件
  }, 20_000)
})

/**
 * 独占占用（FileShare=None）：杀毒扫描 / 云盘同步 / 某些编辑器打开文件时的真实形态。连「读」都会被拒——
 * 所以占用发生在**读原文**这一步（写之前），而不是 rename。Node 的 openSync 做不到 FileShare=None，
 * 只能让 PowerShell 的 [System.IO.File]::Open(.., 'None') 在子进程里持有句柄；往它的 stdin 写一行 = 释放。
 */
async function holdExclusive(abs: string) {
  const script = `$f=[System.IO.File]::Open('${abs.replace(/'/g, "''")}','Open','ReadWrite','None'); [Console]::Out.WriteLine('LOCKED'); [Console]::Out.Flush(); [void][Console]::In.ReadLine(); $f.Close()`
  const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { stdio: ['pipe', 'pipe', 'pipe'] })
  const exited = new Promise<void>((r) => child.once('exit', () => r()))
  child.stdin.on('error', () => {}) // 重复 release / 子进程已退出：EPIPE 不是测试要关心的事
  await new Promise<void>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('powershell 15s 内没有拿到锁')), 15_000)
    child.stdout.on('data', (d) => String(d).includes('LOCKED') && (clearTimeout(t), resolve()))
    child.once('exit', (c) => reject(new Error(`powershell 提前退出（${c}）`)))
    child.once('error', reject)
  })
  return {
    release: () => void child.stdin.write('\n'),
    exited,
    kill: () => void child.kill(),
  }
}

describe.skipIf(process.platform !== 'win32')('真实独占锁（FileShare=None）→ 读原文也要走和 rename 同一套退避', () => {
  const retriesOf = (warn: { mock: { calls: unknown[][] } }) => warn.mock.calls.filter((c) => String(c[0]).startsWith('[io] 读取')).length
  const ADD = { do_on: '2026-12-25' }

  it('前提：独占锁真的让 readFile 报 EBUSY（不是假 fs）', async () => {
    const h = await start({ [P]: T2 }, { injectRename: false })
    const lock = await holdExclusive(h.abs(P))
    try {
      expect(() => readFileSync(h.abs(P))).toThrow(/EBUSY/)
    } finally {
      lock.release()
      await lock.exited
    }
    expect(readFileSync(h.abs(P), 'utf8')).toBe(T2)
  }, 30_000)

  it('短暂占用（~500ms 后释放）→ 同一次请求内自愈成功，不是立刻 write_failed', async () => {
    const h = await start({ [P]: T2 }, { injectRename: false })
    const rev = await h.revOf('t2')
    const lock = await holdExclusive(h.abs(P))
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const t0 = Date.now()
      const releaser = sleep(500).then(() => lock.release())
      const { status, body } = await h.mutate([{ id: 't2', rev, patch: ADD }])
      const ms = Date.now() - t0
      await releaser
      await lock.exited
      const retries = retriesOf(warn)
      console.info(`[real-lock] 独占锁 ~500ms：status=${status} ok=${body.results[0].ok} 耗时=${ms}ms 读取重试=${retries} 次`)
      expect(status).toBe(200)
      expect(body.results[0]).toMatchObject({ id: 't2', ok: true })
      expect(retries).toBeGreaterThanOrEqual(3) // 40+80+160(+320) 才跨过 500ms
      expect(retries).toBeLessThanOrEqual(5)
      expect(ms).toBeGreaterThanOrEqual(400) // 真的等过了
      expect(ms).toBeLessThan(3000)
      expect(h.read(P)).toContain('do_on: 2026-12-25')
      expect(h.backups().filter((b) => b.path === P)).toHaveLength(1) // 备份在读到原文之后才发生，且只一次
    } finally {
      warn.mockRestore()
      lock.release()
    }
  }, 30_000)

  it('占用超过退避窗口 → 有限重试后 write_failed，文案说「被占用」而不是「被删除」；原文不动；释放后重发成功', async () => {
    const h = await start({ [P]: T2 }, { injectRename: false })
    const rev = await h.revOf('t2')
    const lock = await holdExclusive(h.abs(P))
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const t0 = Date.now()
      const { status, body } = await h.mutate([{ id: 't2', rev, patch: ADD }])
      const ms = Date.now() - t0
      const retries = retriesOf(warn)
      console.info(`[real-lock] 独占锁一直不放：耗时=${ms}ms 读取重试=${retries} 次 detail=${body.results[0].detail}`)
      expect(status).toBe(200)
      expect(body.results[0]).toMatchObject({ id: 't2', ok: false, reason: 'write_failed' })
      const detail: string = body.results[0].detail
      expect(detail).toMatch(/占用/)
      expect(detail).toMatch(/EBUSY/)
      expect(detail).not.toMatch(/移动或删除|找不到/) // 文件好好地在那儿，不能说它被删了
      expect(retries).toBe(5) // BACKOFF_MS 的全部 5 次，和 rename 一样
      expect(ms).toBeGreaterThan(1000) // 40+80+160+320+640 ≈ 1.24s
      expect(ms).toBeLessThan(10_000) // 且是有限的
      expect(h.backups()).toEqual([]) // 没读到原文就没有备份、没有写
      expect(tmpsOf(h)).toEqual([])
    } finally {
      warn.mockRestore()
      lock.release()
      await lock.exited
    }
    expect(h.read(P)).toBe(T2) // 原文逐字节完好
    const retry = await h.mutate([{ id: 't2', rev, patch: ADD }])
    expect(retry.body.results[0].ok).toBe(true)
  }, 30_000)

  it('ENOENT（索引还没追上的真删除）→ 立刻失败、不重试，文案才说「被移动或删除」', async () => {
    const h = await start({ [P]: T2 }, { injectRename: false })
    const rev = await h.revOf('t2')
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      rmSync(h.abs(P)) // watcher 有 ≥120ms 去抖：索引里此刻还有这一行
      const t0 = Date.now()
      const { body } = await h.mutate([{ id: 't2', rev, patch: ADD }])
      const ms = Date.now() - t0
      expect(body.results[0]).toMatchObject({ ok: false, reason: 'write_failed' })
      expect(body.results[0].detail).toMatch(/移动或删除/)
      expect(body.results[0].detail).toMatch(/ENOENT/)
      expect(body.results[0].detail).not.toMatch(/占用/)
      expect(retriesOf(warn)).toBe(0)
      expect(ms).toBeLessThan(500)
    } finally {
      warn.mockRestore()
    }
  }, 30_000)

  it('restore：_trash 里的文件被独占 ~500ms → 同一次请求内自愈', async () => {
    const h = await start({ [P]: T2 }, { injectRename: false })
    const dropped = await h.mutate([{ op: 'drop', id: 't2', rev: await h.revOf('t2') }])
    const d = dropped.body.results[0]
    expect(d).toMatchObject({ ok: true })
    const lock = await holdExclusive(h.abs(d.trashed.trash))
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const releaser = sleep(500).then(() => lock.release())
      const t0 = Date.now()
      const { body } = await h.mutate([{ op: 'restore', id: 't2', rev: d.newRev, trashed: d.trashed }])
      const ms = Date.now() - t0
      await releaser
      await lock.exited
      console.info(`[real-lock] restore 独占 ~500ms：ok=${body.results[0].ok} 耗时=${ms}ms 读取重试=${retriesOf(warn)} 次`)
      expect(body.results[0]).toMatchObject({ id: 't2', ok: true })
      expect(retriesOf(warn)).toBeGreaterThanOrEqual(3)
      expect(h.exists(P)).toBe(true)
      expect(h.exists(d.trashed.trash)).toBe(false)
    } finally {
      warn.mockRestore()
      lock.release()
    }
  }, 30_000)

  it('discard：目标被独占 ~500ms → 同一次请求内自愈', async () => {
    const h = await start({ [P]: T2 }, { injectRename: false })
    const rev = await h.revOf('t2')
    const lock = await holdExclusive(h.abs(P))
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const releaser = sleep(500).then(() => lock.release())
      const { body } = await h.mutate([{ op: 'discard', id: 't2', rev }])
      await releaser
      await lock.exited
      expect(body.results[0]).toMatchObject({ id: 't2', ok: true })
      expect(retriesOf(warn)).toBeGreaterThanOrEqual(3)
      expect(h.exists(P)).toBe(false)
      expect(h.backups().some((b) => b.path === P && b.content === T2)).toBe(true) // 真删之前备份了原文
    } finally {
      warn.mockRestore()
      lock.release()
    }
  }, 30_000)
})
