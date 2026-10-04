import { Moon, Sun } from 'lucide-react'
import { useTheme } from 'next-themes'

const focusStyles = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background'

export default function ThemeToggle() {
  const { forcedTheme, resolvedTheme, setTheme } = useTheme()
  const isDark = (forcedTheme || resolvedTheme) === 'dark'

  return (
    <button
      type="button"
      aria-label="Cambiar tema"
      aria-pressed={isDark}
      disabled={Boolean(forcedTheme)}
      title={isDark ? 'Usar tema claro' : 'Usar tema oscuro'}
      onClick={() => setTheme(isDark ? 'light' : 'dark')}
      className={`relative inline-flex min-h-11 min-w-11 items-center justify-center rounded-md border border-transparent bg-card text-muted-foreground transition-colors hover:border-border hover:bg-muted hover:text-foreground ${focusStyles}`}
    >
      {isDark ? <Sun aria-hidden="true" strokeWidth={1.75} className="h-[18px] w-[18px]" /> : <Moon aria-hidden="true" strokeWidth={1.75} className="h-[18px] w-[18px]" />}
    </button>
  )
}
