import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { VitePWA } from 'vite-plugin-pwa'
import { fileURLToPath, URL } from 'node:url'
import { devApiPlugin } from './scripts/dev-api-plugin.ts'

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    devApiPlugin(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['favicon.svg', 'icons/icon-192.png', 'icons/icon-512.png'],
      manifest: {
        name: 'FocusPM — 个人项目管理工作台',
        short_name: 'FocusPM',
        description: '面向个人项目经理的本地优先、AI 辅助项目管理工作台',
        lang: 'zh-CN',
        theme_color: '#2563EB',
        background_color: '#ffffff',
        display: 'standalone',
        start_url: '/',
        scope: '/',
        icons: [
          { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
          {
            src: '/icons/icon-512-maskable.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,ico,woff2}'],
        // 拼音词库按需加载，不进入首屏预缓存
        globIgnores: ['**/assets/pinyin-*.js'],
        navigateFallback: '/index.html',
        navigateFallbackDenylist: [/^\/api\//],
        maximumFileSizeToCacheInBytes: 6 * 1024 * 1024,
        cleanupOutdatedCaches: true,
      },
    }),
  ],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
      '@functions': fileURLToPath(new URL('./functions', import.meta.url)),
    },
  },
  build: {
    target: 'es2022',
    sourcemap: false,
    rollupOptions: {
      output: {
        advancedChunks: {
          groups: [
            { name: 'react-vendor', test: /node_modules\/(react|react-dom|scheduler|react-router|react-router-dom|zustand|sonner|use-sync-external-store|react-compiler-runtime|@tanstack)\// },
            { name: 'mindmap', test: /node_modules\/mind-elixir\// },
            { name: 'pinyin', test: /node_modules\/pinyin-pro\// },
            { name: 'pdf', test: /node_modules\/pdfjs-dist\// },
            { name: 'xlsx', test: /node_modules\/xlsx\// },
            { name: 'mammoth', test: /node_modules\/mammoth\// },
            { name: 'dexie', test: /node_modules\/dexie/ },
            { name: 'date-fns', test: /node_modules\/date-fns\// },
          ],
        },
      },
    },
  },
  test: {
    globals: true,
    environment: 'jsdom',
    setupFiles: ['./tests/setup.ts'],
    include: ['tests/**/*.test.{ts,tsx}'],
    css: false,
    testTimeout: 15000,
  },
})