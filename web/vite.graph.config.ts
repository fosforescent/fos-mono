import { defineConfig } from 'vite'
import { fileURLToPath } from 'node:url'

export default defineConfig({
  server: { open: '/graph.html' },
  build: { outDir: 'dist-graph', rollupOptions: { input: fileURLToPath(new URL('./graph.html', import.meta.url)) } },
})
