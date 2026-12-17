import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  server: {
    host: 'localhost',
    port: 5173
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          const moduleId = id.replaceAll(String.fromCharCode(92), '/')
          if (!moduleId.includes('/node_modules/')) return undefined
          if (
            moduleId.includes('/node_modules/react/') ||
            moduleId.includes('/node_modules/react-dom/') ||
            moduleId.includes('/node_modules/scheduler/')
          ) return 'react-vendor'
          if (moduleId.includes('/node_modules/@supabase/')) return 'supabase-vendor'
          if (
            moduleId.includes('/node_modules/@tiptap/') ||
            moduleId.includes('/node_modules/prosemirror-')
          ) return 'editor-vendor'
          return undefined
        }
      }
    }
  }
})
