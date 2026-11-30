import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// Dev: Django runs on :8000; same-origin proxy so session cookies + CSRF work like production (nginx).
const django = 'http://127.0.0.1:8000'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: { proxy: { '/api': django, '/admin': django, '/media': django, '/static': django } },
})
