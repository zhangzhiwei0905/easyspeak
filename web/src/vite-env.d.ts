/// <reference types="vite/client" />
/// <reference types="vite-plugin-pwa/react" />

/** Disable for frontend-only releases against a backend without voice support. */
declare const __CONVERSATION_ENABLED__: boolean

/** True for a Capacitor app build. */
declare const __MOBILE_BUILD__: boolean
