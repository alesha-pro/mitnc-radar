import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { existsSync, readFileSync } from 'node:fs'

const marker = new URL('./scripts/.sample-feeds.json', import.meta.url)
export default defineConfig({
  plugins: [react(), tailwindcss()],
  define: { __SAMPLE_FEEDS__: existsSync(marker) ? readFileSync(marker, 'utf8') : '[]' },
})
