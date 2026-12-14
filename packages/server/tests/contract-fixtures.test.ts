/** packages/server/contract 里的每一份样例都必须能过对应的 Zod schema——样例和代码一起腐烂是契约文档最常见的死法。 */
import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  ApiErrorSchema, MutateRequestSchema, MutateResponseSchema, PutWorkspaceRequestSchema,
  PutWorkspaceResultSchema, ServerEventSchema, SnapshotSchema,
} from '@itinerary/schema'
import { describe, expect, it } from 'vitest'

const DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'contract')

const SCHEMAS = [
  ['mutate-request.', MutateRequestSchema],
  ['mutate-response.', MutateResponseSchema],
  ['error.', ApiErrorSchema],
  ['event.', ServerEventSchema],
  ['workspace-put-request', PutWorkspaceRequestSchema],
  ['workspace-get-response', PutWorkspaceRequestSchema],
  ['workspace-put-response.', PutWorkspaceResultSchema],
  ['snapshot.', SnapshotSchema],
] as const

const files = readdirSync(DIR).filter((f) => f.endsWith('.json')).sort()

describe('契约样例（packages/server/contract）', () => {
  it('目录里有样例', () => {
    expect(files.length).toBeGreaterThan(0)
  })
  it.each(files)('%s 通过对应 schema', (f) => {
    const hit = SCHEMAS.find(([prefix]) => f.startsWith(prefix))
    expect(hit, `${f} 没有对应的 schema：按文件名前缀在这个测试里登记`).toBeDefined()
    const r = hit![1].safeParse(JSON.parse(readFileSync(join(DIR, f), 'utf8')))
    expect(r.success ? [] : r.error.issues, f).toEqual([])
  })
})
