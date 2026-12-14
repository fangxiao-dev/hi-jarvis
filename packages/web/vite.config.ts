import path from 'node:path'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: { alias: { '@': path.resolve(import.meta.dirname, './src') } },
  test: { environment: 'node', include: ['src/**/*.test.ts'], env: { VITE_ADAPTER: 'mock' } },
  server: {
    port: 5173,
    // 真服务默认 127.0.0.1:4700（vault.config.json 的 host/port）；前端同源请求 /api，由这里转发
    proxy: { '/api': 'http://127.0.0.1:4700' },
  },
})
