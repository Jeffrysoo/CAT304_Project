import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd())
  const backendUrl = env.VITE_DISEASE_API_URL ?? 'http://127.0.0.1:8000'

  return {
    base: './',
    plugins: [react(), tailwindcss()],
    server: {
      proxy: {
        '/api/': {
          target: backendUrl,
          changeOrigin: true,
          rewrite: path => path.slice('/api'.length),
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
