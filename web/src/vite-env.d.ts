/// <reference types="vite/client" />
/// <reference types="vite-plugin-pwa/react" />

/** 由 vite.config.ts 的 define 注入：true = Capacitor App 构建（EASYSPEAK_MOBILE=1） */
declare const __MOBILE_BUILD__: boolean

declare const __APP_BUILD__: string

/** Disable for frontend-only releases against a backend without voice support. */
declare const __CONVERSATION_ENABLED__: boolean

/** Scenario-translation practice; backend readiness is checked independently. */
declare const __SPEAKING_ENABLED__: boolean
