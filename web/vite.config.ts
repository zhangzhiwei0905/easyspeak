import { fileURLToPath } from 'node:url'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'

const mobile = process.env.EASYSPEAK_MOBILE === '1'

export default defineConfig({
  define: {
    __MOBILE_BUILD__: JSON.stringify(mobile),
    __CONVERSATION_ENABLED__: JSON.stringify(process.env.EASYSPEAK_CONVERSATION !== '0'),
  },
  plugins: [
    react(),
    ...(mobile ? [] : [VitePWA({
      registerType: 'prompt',
      includeAssets: ['audio/correct.wav', 'audio/wrong.wav'],
      manifest: {
        name: 'EasySpeak — 每日英语口语',
        short_name: 'EasySpeak',
        description: '每日短语与单词推送、间隔复习、测验，英语口语学习',
        lang: 'zh-CN',
        display: 'standalone',
        orientation: 'any',
        start_url: '/',
        background_color: '#FFFFFF',
        theme_color: '#FFFFFF',
        icons: [
          { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
          {
            src: '/icons/icon-maskable-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
      },
      workbox: {
        navigateFallback: '/index.html',
        globPatterns: ['**/*.{js,css,html,svg,png,jpg,woff2}'],
        runtimeCaching: [
          {
            // TTS 语音：经后端代理的同源音频，长期缓存。
            // 注意必须放在通用 /api/ 规则之前 —— workbox 按注册顺序匹配，
            // 否则 TTS 请求会先命中 NetworkFirst 规则，本规则永不生效
            // （此前 TTS 实际落在 24h TTL 的 api-cache 里，隔天全部失效重打上游）。
            urlPattern: ({ url }) => url.pathname.startsWith('/api/v1/tts'),
            handler: 'CacheFirst',
            options: {
              cacheName: 'tts-cache',
              expiration: { maxEntries: 500, maxAgeSeconds: 60 * 60 * 24 * 30 },
              cacheableResponse: { statuses: [200] },
            },
          },
          {
            urlPattern: ({ url }) => url.pathname.startsWith('/api/v1/conversation/'),
            handler: 'NetworkOnly',
            options: { fetchOptions: { cache: 'no-store' } },
          },
          {
            urlPattern: ({ url, request }) =>
              url.pathname.startsWith('/api/v1/') && request.method === 'GET',
            handler: 'NetworkFirst',
            options: {
              cacheName: 'api-cache',
              networkTimeoutSeconds: 4,
              expiration: { maxEntries: 120, maxAgeSeconds: 60 * 60 * 24 },
              cacheableResponse: { statuses: [200] },
            },
          },
        ],
      },
    })]),
  ],
  resolve: mobile
    ? {
        alias: {
          'virtual:pwa-register/react': fileURLToPath(
            new URL('./src/lib/pwa-register-stub.ts', import.meta.url),
          ),
        },
      }
    : undefined,
  server: {
    proxy: {
      '/api': {
        target: process.env.EASYSPEAK_API_TARGET || 'http://localhost:8000',
        changeOrigin: true,
      },
    },
  },
})
