import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App.tsx'
import { installAiBridge } from './bridge/install.ts'
import { bootStudio, engine } from './studio.ts'
import './index.css'

bootStudio()
installAiBridge(engine)

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
