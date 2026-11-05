/** 移动端（Capacitor）构建的 PWA 替身：vite-plugin-pwa 被关闭，
 * vite.config.ts 把 `virtual:pwa-register/react` 别名到本文件。
 * AppStatus 的刷新提示在原生壳里没有意义 —— 更新走应用商店。 */
export function useRegisterSW() {
  return {
    needRefresh: [false, () => {}] as [boolean, (_v: boolean) => void],
    offlineReady: [false, () => {}] as [boolean, (_v: boolean) => void],
    updateServiceWorker: async (_reloadPage?: boolean) => {},
  }
}
