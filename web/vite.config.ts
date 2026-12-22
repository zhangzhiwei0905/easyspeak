import { fileURLToPath } from 'node:url'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'

// Capacitor 构建（EASYSPEAK_MOBILE=1）：静态资源打进安装包、service worker
// 无意义 —— 关闭 PWA 插件，并把 virtual:pwa-register/react 指到 no-op 替身
const mobile = process.env.EASYSPEAK_MOBILE === '1'
const demo = process.env.EASYSPEAK_DEMO === '1'

export default defineConfig({
  // 注入给客户端代码的构建形态：true = Capacitor App 构建。
  // Settings 的后台入口与 /admin 路由据此整体排除，Admin 代码在 App 包中
  // 会被 tree-shake 掉；网页端（运营者维护内容用）不受影响
  define: {
    __MOBILE_BUILD__: JSON.stringify(mobile),
    __CONVERSATION_ENABLED__: JSON.stringify(process.env.EASYSPEAK_CONVERSATION !== '0'),
    __SPEAKING_ENABLED__: JSON.stringify(process.env.EASYSPEAK_SPEAKING !== '0'),
    // 构建时间戳：设置页展示，用户可自行核对线上版本
    __APP_BUILD__: JSON.stringify(new Date().toISOString().replace('T', ' ').slice(0, 16)),
  },
  plugins: [
    react(),
    ...(mobile || demo ? [] : [VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['audio/correct.mp3', 'audio/correct-20261110.mp3', 'audio/error.mp3', 'audio/error-20261106.mp3', 'audio/completion-20261110.mp3', 'audio/completion-20261209.mp3'],
      manifest: {
        name: 'EasySpeak — 每日英语口语',
        short_name: 'EasySpeak',
        description: '每日短语与单词推送、间隔复习、测验，英语口语学习',
        lang: 'zh-CN',
        display: 'standalone',
        orientation: 'any',
        start_url: '/',
        background_color: '#fffdf5',
        theme_color: '#fffdf5',
        icons: [
          { src: '/icons/app-20261106-192.png', sizes: '192x192', type: 'image/png' },
          { src: '/icons/app-20261106-512.png', sizes: '512x512', type: 'image/png' },
          {
            src: '/icons/app-20261106-maskable-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
      },
      workbox: {
        navigateFallback: '/index.html',
        // 纯静态页（如 /privacy）与静态文件下载（如 /downloads/*.apk）不能被 SPA 兜底接管：
        // 否则 SW 会直接返回 index.html，React Router 的 * 路由再把用户弹回首页 —— 必须放行给网络
        navigateFallbackDenylist: [/^\/privacy/, /^\/downloads\//, /^\/api\//],
        globPatterns: ['**/*.{js,css,html,svg,png,jpg,webp,woff2,ttf}'],
        runtimeCaching: [
          {
            // TTS 语音：经后端代理的同源音频，长期缓存。
            // 注意必须放在通用 /api/ 规则之前 —— workbox 按注册顺序匹配，
            // 否则 TTS 请求会先命中 NetworkFirst 规则，本规则永不生效
            // （此前 TTS 实际落在 24h TTL 的 api-cache 里，隔天全部失效重打上游）。
            urlPattern: ({ url }) => url.pathname.startsWith('/api/v1/tts'),
            handler: 'CacheFirst',
            options: {
              cacheName: 'tts-cache-v2',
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
            urlPattern: ({ url }) => url.pathname.startsWith('/api/v1/speaking/'),
            handler: 'NetworkOnly',
            options: { fetchOptions: { cache: 'no-store' } },
          },
          {
            // 对话额度余额/流水/兑换：必须实时，不能被通用 api-cache 陈旧兜底
            // （与 /conversation/ 同策略，且要先于下方通用 GET 缓存规则注册）
            urlPattern: ({ url }) => url.pathname.startsWith('/api/v1/quota/'),
            handler: 'NetworkOnly',
            options: { fetchOptions: { cache: 'no-store' } },
          },
          {
            // Approval and withdrawal must not fall back to pre-release API data.
            urlPattern: ({ url }) =>
              /^\/api\/v1\/(?:daily|learn|quiz|review|favorites|admin)(?:\/|$)/.test(url.pathname),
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
  build: demo ? {
    outDir: 'dist-playful',
    rollupOptions: {
      input: {
        playful: fileURLToPath(new URL('./playful-demo.html', import.meta.url)),
      },
    },
  } : undefined,
})
