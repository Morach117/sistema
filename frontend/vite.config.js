import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { fileURLToPath, URL } from 'node:url'

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [react()],
  // Edge 109 is the final Edge release for Windows 8.1. CSS is also lowered
  // by the PostCSS pipeline so the development preview uses the same baseline.
  build: {
    target: ['chrome109', 'edge109'],
    cssTarget: ['chrome109', 'edge109'],
  },
  test: {
    include: ['src/**/*.{test,spec}.{js,jsx,ts,tsx}'],
  },
  resolve: {
    alias: {
      "@": fileURLToPath(new URL('./src', import.meta.url))
    },
  },
  server: {
    proxy: {
      '/api': {
        target: 'http://localhost:3000',
        changeOrigin: true,
      }
    }
  }
})
