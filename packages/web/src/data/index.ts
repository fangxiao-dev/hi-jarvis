/*
 * 换 adapter 只改这一处。默认连真后端（packages/server，经 Vite 的 /api 代理）。
 * mock 保留作开关：`VITE_ADAPTER=mock pnpm dev`（无后端时看 UI / 故障注入），单测里由 vite.config.ts 的 test.env 设置。
 */
import type { Adapter } from './adapter'
import { createHttpAdapter } from './httpAdapter'
import { createMockAdapter } from './mockAdapter'

export const adapter: Adapter = import.meta.env.VITE_ADAPTER === 'mock' ? createMockAdapter() : createHttpAdapter()
