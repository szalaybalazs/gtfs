import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { hungarianReview } from './review/plugin.ts'

// In dev, /graphql is proxied to the API. Defaults to the live API; set
// API_PROXY=http://localhost:4000 to use a local server (`pnpm dev` in ../server).
const apiTarget = process.env.API_PROXY ?? 'https://gtfs.szalay.me/graphql'
// The offline schedule (/schedule/…) and its realtime deltas (/realtime): the live site by default; SCHEDULE_PROXY=http://127.0.0.1:4002
// for a local build (`npx tsx scripts/serve-schedule.ts` in ../server).
const scheduleTarget = process.env.SCHEDULE_PROXY ?? 'https://budapestgone.com'

export default defineConfig({
  plugins: [react(), tailwindcss(), hungarianReview()],
  build: {
    rollupOptions: { output: { manualChunks: (id: string) => (id.includes('node_modules/maplibre-gl') ? 'maplibre' : undefined) } },
  },
  server: {
    port: 5800,
    // Reachable from other devices on the tailnet (`pnpm dev --host`)
    allowedHosts: ['.ts.net'],
    proxy: {
      '/graphql': {
        target: apiTarget,
        changeOrigin: true,
        // Keep the query string (GET requests to the API)
        rewrite: (path: string) => path.replace(/^\/graphql\/?/, '/'),
      },
      '/schedule': { target: scheduleTarget, changeOrigin: true },
      '/realtime': { target: scheduleTarget, changeOrigin: true },
    },
  },
})
