import path from 'node:path'
import { fileURLToPath } from 'node:url'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'
import { aiBridgePlugin } from './server/vitePlugin.ts'

const root = path.dirname(fileURLToPath(import.meta.url))

export default defineConfig({
  base: './',
  plugins: [react(), tailwindcss(), aiBridgePlugin()],
  resolve: {
    alias: { '@': path.resolve(root, 'src') },
    dedupe: ['three'],
  },
  server: {
    host: '127.0.0.1',
    port: 4730,
    strictPort: true,
  },
  preview: {
    host: '127.0.0.1',
    port: 4730,
    strictPort: true,
  },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    testTimeout: 20000,
  },
})
