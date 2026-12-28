import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig(async ({ mode, command }) => {
  const env = loadEnv(mode, process.cwd())
  let backendUrl = env.VITE_DISEASE_API_URL ?? 'http://127.0.0.1:8000'

  // On Windows a separate localhost listener can shadow the LAN backend.
  if (command === 'serve' && !env.VITE_DISEASE_API_URL && process.platform === 'win32') {
    const lanLoopback = 'http://127.0.0.2:8000'
    const isHarvestGuard = async (url: string) => {
      try {
        const response = await fetch(url + '/freshness/health', { signal: AbortSignal.timeout(1500) })
        return response.ok && (await response.json()).classes === 2
      } catch {
        return false
      }
    }
    if (process.env.HARVESTGUARD_BACKEND_HOST === '0.0.0.0' ||
        (!process.env.HARVESTGUARD_BACKEND_HOST && !await isHarvestGuard(backendUrl) && await isHarvestGuard(lanLoopback))) {
      backendUrl = lanLoopback
    }
  }

  return {
    base: './',
    plugins: [react(), tailwindcss()],
    server: {
      proxy: {
        '/api/': {
          target: backendUrl,
          changeOrigin: true,
          rewrite: (path: string) => path.slice('/api'.length),
        },
      },
      watch: {
        ignored: ['**/backend/**'],
      },
    },
    build: {
      rollupOptions: {
        output: {
          manualChunks: { charts: ['recharts'], react: ['react', 'react-dom', 'react-router-dom'] },
        },
      },
    },
  }
})
