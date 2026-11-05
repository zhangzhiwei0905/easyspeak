import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './styles/tokens.css'
import './styles/base.css'
import './styles/components.css'
import './styles/pages.css'
import './styles/experience.css'
import './styles/motion.css'
import App from './App.tsx'
import { initNative } from './lib/native'

// Restore native credentials before the authentication gate renders.
initNative().finally(() => {
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  )
})
