import { act, cleanup, render, waitFor } from '@testing-library/react'
import '@testing-library/jest-dom/vitest'
import { afterEach, describe, expect, it, vi } from 'vitest'

const themeContext = vi.hoisted(() => ({ resolvedTheme: 'light', forcedTheme: undefined }))
vi.mock('next-themes', () => ({ useTheme: () => themeContext }))

import ThemeToaster from './ThemeToaster'
import { toast } from 'sonner'

afterEach(() => {
  act(() => toast.dismiss())
  cleanup()
  themeContext.resolvedTheme = 'light'
  themeContext.forcedTheme = undefined
})

describe('ThemeToaster', () => {
  it('keeps notifications in the resolved application theme after the theme changes', async () => {
    const { rerender } = render(<ThemeToaster />)
    act(() => toast('Notificación de prueba', { duration: Infinity }))
    await waitFor(() => expect(document.querySelector('[data-sonner-toaster]')).toHaveAttribute('data-sonner-theme', 'light'))

    themeContext.resolvedTheme = 'dark'
    rerender(<ThemeToaster />)

    await waitFor(() => expect(document.querySelector('[data-sonner-toaster]')).toHaveAttribute('data-sonner-theme', 'dark'))
  })

  it('uses a forced theme when it differs from the saved theme', async () => {
    themeContext.resolvedTheme = 'light'
    themeContext.forcedTheme = 'dark'
    render(<ThemeToaster />)
    act(() => toast('Notificación con tema fijo', { duration: Infinity }))

    await waitFor(() => expect(document.querySelector('[data-sonner-toaster]')).toHaveAttribute('data-sonner-theme', 'dark'))
  })
})
