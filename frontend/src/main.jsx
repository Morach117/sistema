import React from 'react'
import ReactDOM from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { BrowserRouter } from 'react-router-dom'
import { ThemeProvider } from 'next-themes'
import ThemeToaster from './components/layout/ThemeToaster'
import App from './App.jsx'
import './lib/api'
import './index.css'
import './styles/accessibility.css'
import { applyPreferences, readPreferences } from './lib/accessibilityPreferences'
import { synchronizeSessionCache } from './auth/sessionCache'

// Apply workstation preferences to the sign-in screen as well as the workspace.
applyPreferences(readPreferences())

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      refetchOnWindowFocus: false,
      staleTime: 10000,
    },
  },
})

synchronizeSessionCache(queryClient)

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <ThemeProvider attribute="class" defaultTheme="system" enableSystem storageKey="theme" disableTransitionOnChange>
      <QueryClientProvider client={queryClient}>
        <BrowserRouter>
          <App />
          <ThemeToaster />
        </BrowserRouter>
      </QueryClientProvider>
    </ThemeProvider>
  </React.StrictMode>,
)
