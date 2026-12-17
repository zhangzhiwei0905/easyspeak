import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './styles/tokens.css'
import './styles/fonts.css'
import './styles/base.css'
import './styles/components.css'
import './styles/pages.css'
import './styles/experience.css'
import './styles/motion.css'
import './styles/camp.css'
import App from './App.tsx'
import { initNative } from './lib/native'
import { initTheme } from './lib/theme'
import { installFunnelListeners } from './lib/funnel'
import { installGlobalExceptionHandlers } from './lib/userExceptionReporter'

initTheme()
installGlobalExceptionHandlers()
installFunnelListeners()

// 原生壳的凭证恢复必须先于首帧（与 App 里的 ensureAuth 有竞态）；Web 端立即返回
initNative().finally(() => {
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  )
})
