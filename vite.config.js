import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { assertPreviewNotProduction, commitDefines } from './scripts/buildEnv.js'

export default defineConfig(({ mode }) => {
  assertPreviewNotProduction(process.env, mode)
  return {
    plugins: [react()],
    // GitHub Pages serves this project from a repository subpath; Vercel serves it at the domain root.
    base: process.env.GITHUB_ACTIONS ? '/purplewave-music-player/' : '/',
    define: commitDefines(process.env),
    // Libraries change far less often than the app, so a returning browser keeps them through an update.
    build: { rollupOptions: { output: { manualChunks: id =>
      /node_modules[\\/](react|react-dom|scheduler)[\\/]/.test(id) ? 'react' : /node_modules[\\/](@supabase|iceberg-js)[\\/]/.test(id) ? 'supabase' : undefined } } },
    test: { environment: 'jsdom' },
  }
})
