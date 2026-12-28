/**
 * 浏览器安全的入口（@itinerary/schema/browser）。
 * 根入口 index.ts 还导出 entity-file / task-file，它们依赖 node:crypto（算 rev），不能进前端 bundle。
 * 这里只导出纯 Zod + 纯函数的部分：实体、线上契约、do_on、链、rank。rev 永远由服务端算，前端只透传。
 */
export * from './today'
export * from './contract'
export * from './do-on'
export * from './entities'
export * from './graph'
export * from './rank'
export * from './workspace-migrate'
export type { EntityKind } from './entity-file'
