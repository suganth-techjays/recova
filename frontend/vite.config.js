import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// Backend target; override with RECOVA_API=http://127.0.0.1:8100 npm run dev
const target = process.env.RECOVA_API || 'http://127.0.0.1:8100'

export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      '/api': target,
      '/twilio': target,
      '/ws': { target, ws: true },
    },
  },
})
