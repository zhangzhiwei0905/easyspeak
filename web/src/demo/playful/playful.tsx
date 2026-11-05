import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import './playful.css'

createRoot(document.getElementById('playful-root')!).render(<StrictMode><App /></StrictMode>)
