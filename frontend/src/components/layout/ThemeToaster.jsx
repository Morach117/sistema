import { useTheme } from 'next-themes'
import { Toaster } from 'sonner'

const toastStyle = {
  fontFamily: 'var(--font-body)',
  '--normal-bg': 'hsl(var(--surface))',
  '--normal-text': 'hsl(var(--foreground))',
  '--normal-border': 'hsl(var(--border))',
  '--success-bg': 'hsl(var(--surface))',
  '--success-text': 'hsl(var(--success))',
  '--success-border': 'hsl(var(--border))',
  '--info-bg': 'hsl(var(--surface))',
  '--info-text': 'hsl(var(--primary))',
  '--info-border': 'hsl(var(--border))',
  '--warning-bg': 'hsl(var(--surface))',
  '--warning-text': 'hsl(var(--warning))',
  '--warning-border': 'hsl(var(--border))',
  '--error-bg': 'hsl(var(--surface))',
  '--error-text': 'hsl(var(--destructive))',
  '--error-border': 'hsl(var(--border))',
}

export default function ThemeToaster() {
  const { forcedTheme, resolvedTheme } = useTheme()

  return <Toaster theme={(forcedTheme || resolvedTheme) === 'dark' ? 'dark' : 'light'} richColors position="bottom-right" style={toastStyle} />
}
