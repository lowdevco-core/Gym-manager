import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import path from 'node:path'
import { defineConfig } from 'vite'

// Dev: Django runs on :8000; same-origin proxy so session cookies + CSRF work like production (nginx).
const django = 'http://127.0.0.1:8000'

const NGROK_HOSTS = ['.ngrok-free.dev', '.ngrok-free.app', '.ngrok.io', '.ngrok.app', '.ngrok.dev']

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: { alias: { '@': path.resolve(import.meta.dirname, './src') } },
  server: {
    allowedHosts: NGROK_HOSTS,
    proxy: { '/api': django, '/admin': django, '/media': django, '/static': django },
  },
})
