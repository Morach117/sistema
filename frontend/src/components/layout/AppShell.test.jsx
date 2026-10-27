import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import '@testing-library/jest-dom/vitest'
import { ThemeProvider } from 'next-themes'
import { MemoryRouter } from 'react-router-dom'
import { clearSession, saveSession } from '@/auth/session'
import AppShell from './AppShell'
import ThemeToggle from './ThemeToggle'

let desktopViewport = false
let legacyViewportAPI = false
const desktopViewportListeners = new Set()

beforeAll(() => {
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: vi.fn((query) => ({
      matches: query === '(min-width: 1024px)' ? desktopViewport : false,
      media: query,
      onchange: null,
      addListener: (listener) => {
        if (query === '(min-width: 1024px)') desktopViewportListeners.add(listener)
      },
      removeListener: (listener) => {
        if (query === '(min-width: 1024px)') desktopViewportListeners.delete(listener)
      },
      addEventListener: legacyViewportAPI ? undefined : (event, listener) => {
        if (query === '(min-width: 1024px)' && event === 'change') {
          desktopViewportListeners.add(listener)
        }
      },
      removeEventListener: legacyViewportAPI ? undefined : (event, listener) => {
        if (query === '(min-width: 1024px)' && event === 'change') {
          desktopViewportListeners.delete(listener)
        }
      },
      dispatchEvent: vi.fn(),
    })),
  })
})

function enterDesktopViewport() {
  desktopViewport = true
  for (const listener of desktopViewportListeners) {
    listener({ matches: true, media: '(min-width: 1024px)' })
  }
}

function employee(permisos) {
  return {
    id: 7,
    usuario: 'empleado',
    nombre: 'Empleado',
    rol: 'empleado',
    permisos,
  }
}

function renderShell(user = employee(['dashboard']), path = '/dashboard', children = <p>Contenido</p>) {
  saveSession({ token: 'signed-token', user })

  return render(
    <ThemeProvider attribute="class" defaultTheme="light" enableSystem={false}>
      <MemoryRouter initialEntries={[path]}>
        <AppShell>{children}</AppShell>
      </MemoryRouter>
    </ThemeProvider>,
  )
}

afterEach(() => {
  cleanup()
  desktopViewport = false
  legacyViewportAPI = false
  clearSession()
  localStorage.removeItem('theme')
  document.documentElement.classList.remove('light', 'dark')
})

describe('AppShell', () => {
  it('keeps the session when the active page blocks navigation with pending changes', () => {
    renderShell()
    const savedUser = localStorage.getItem('user')
    const block = (event) => event.preventDefault()
    window.addEventListener('app:before-navigation', block)
    try {
      fireEvent.click(screen.getAllByRole('button', { name: /cerrar sesión/i })[0])
      expect(localStorage.getItem('user')).toBe(savedUser)
      expect(localStorage.getItem('token')).toBe('signed-token')
    } finally {
      window.removeEventListener('app:before-navigation', block)
    }
  })

  it('uses one viewport-bound scroll area for the application content', () => {
    renderShell()

    const main = document.getElementById('main-content')

    expect(main).toHaveClass('min-h-0', 'overflow-y-auto')
    expect(main.parentElement.parentElement).toHaveClass('h-dvh', 'overflow-hidden')
  })

  it('opens the mobile navigation with an accessible control', () => {
    renderShell()

    const trigger = screen.getByRole('button', { name: /abrir navegación/i })
    expect(trigger).toHaveAttribute('aria-expanded', 'false')

    fireEvent.click(trigger)

    expect(trigger).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByRole('navigation', { name: /principal/i })).toBeVisible()
  })

  it('preserves permission filtering in the application navigation', () => {
    renderShell()
    fireEvent.click(screen.getByRole('button', { name: /abrir navegación/i }))

    expect(screen.getByRole('link', { name: /dashboard/i })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /bodega/i })).not.toBeInTheDocument()
  })

  it('updates navigation when another tab changes the signed-in account', async () => {
    renderShell({ id: 1, usuario: 'admin', nombre: 'Administrador', rol: 'admin', permisos: [] })
    fireEvent.click(screen.getByRole('button', { name: /abrir navegación/i }))
    expect(screen.getByRole('link', { name: /usuarios/i })).toBeInTheDocument()

    localStorage.setItem('token', 'employee-token')
    localStorage.setItem('user', JSON.stringify(employee(['bodega'])))
    fireEvent(window, new StorageEvent('storage', { key: 'user', storageArea: localStorage }))

    await waitFor(() => expect(screen.queryByRole('link', { name: /usuarios/i })).not.toBeInTheDocument())
    expect(screen.getByRole('link', { name: /bodega/i })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /^dashboard$/i })).not.toBeInTheDocument()
  })

  it('shows clients by permission while keeping LAN configuration administrator-only', () => {
    const { unmount } = renderShell(employee(['clientes']), '/clientes')

    expect(screen.getByRole('link', { name: /^clientes$/i })).toHaveAttribute('aria-current', 'page')
    expect(screen.queryByRole('link', { name: /configuración de clientes/i })).not.toBeInTheDocument()

    unmount()
    renderShell({ id: 1, usuario: 'admin', nombre: 'Administrador', rol: 'admin', permisos: [] }, '/clientes-configuracion')

    expect(screen.getByRole('link', { name: /^clientes$/i })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /configuración de clientes/i })).toHaveAttribute('aria-current', 'page')
  })

  it('keeps updates administrator-only in navigation even with a legacy employee permission', () => {
    const { unmount } = renderShell(employee(['dashboard', 'actualizaciones']))
    expect(screen.queryByRole('link', { name: /^actualizaciones$/i })).not.toBeInTheDocument()

    unmount()
    renderShell({ id: 1, usuario: 'admin', nombre: 'Administrador', rol: 'admin', permisos: [] }, '/actualizaciones')
    expect(screen.getByRole('link', { name: /^actualizaciones$/i })).toHaveAttribute('aria-current', 'page')
  })

  it('moves focus into the drawer and returns it after Escape', () => {
    renderShell()
    const trigger = screen.getByRole('button', { name: /abrir navegación/i })

    fireEvent.click(trigger)

    expect(screen.getByRole('dialog', { name: /menú de aplicación/i })).toHaveFocus()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(trigger).toHaveAttribute('aria-expanded', 'false')
    expect(trigger).toHaveFocus()
  })

  it('contains keyboard focus and makes covered content inert while open', () => {
    renderShell()
    fireEvent.click(screen.getByRole('button', { name: /abrir navegación/i }))

    const drawer = screen.getByRole('dialog', { name: /menú de aplicación/i })
    const firstDrawerControl = within(drawer).getByRole('button', { name: 'Cambiar tema' })
    const coveredContent = document.getElementById('main-content').parentElement

    expect(coveredContent).toHaveAttribute('inert')
    expect(document.body.style.overflow).toBe('hidden')

    fireEvent.keyDown(drawer, { key: 'Tab' })
    expect(firstDrawerControl).toHaveFocus()

    fireEvent.keyDown(document, { key: 'Escape' })
    expect(coveredContent).not.toHaveAttribute('inert')
    expect(document.body.style.overflow).toBe('')
  })

  it('closes reading options before the mobile navigation when Escape comes from the options', () => {
    renderShell()
    fireEvent.click(screen.getByRole('button', { name: /abrir navegación/i }))
    const drawer = screen.getByRole('dialog', { name: /menú de aplicación/i })
    const reading = within(drawer).getByRole('button', { name: /abrir opciones de lectura/i })
    fireEvent.click(reading)
    const normal = within(drawer).getByRole('button', { name: 'Normal' })
    expect(normal).toHaveFocus()

    fireEvent.keyDown(normal, { key: 'Escape' })

    expect(drawer).toBeVisible()
    expect(within(drawer).queryByRole('region', { name: /opciones de lectura/i })).not.toBeInTheDocument()
    expect(reading).toHaveFocus()
  })

  it('clears mobile modal state when the viewport becomes desktop sized', () => {
    renderShell()
    const trigger = screen.getByRole('button', { name: /abrir navegación/i })
    fireEvent.click(trigger)

    act(() => enterDesktopViewport())

    expect(trigger).toHaveAttribute('aria-expanded', 'false')
    expect(document.getElementById('main-content').parentElement).not.toHaveAttribute('inert')
    expect(document.body.style.overflow).toBe('')
  })

  it('closes the drawer at desktop width when matchMedia only exposes legacy listeners', () => {
    legacyViewportAPI = true
    renderShell()
    const trigger = screen.getByRole('button', { name: /abrir navegación/i })
    fireEvent.click(trigger)
    expect(trigger).toHaveAttribute('aria-expanded', 'true')

    act(() => enterDesktopViewport())

    expect(trigger).toHaveAttribute('aria-expanded', 'false')
    expect(document.body.style.overflow).toBe('')
  })

  it('searches only modules the current user can access', () => {
    renderShell(employee(['dashboard', 'clientes']))
    fireEvent.click(screen.getByRole('button', { name: 'Buscar módulos' }))

    const search = screen.getByRole('combobox', { name: 'Buscar módulos' })
    expect(search).toHaveFocus()
    expect(screen.getAllByRole('option')).toHaveLength(2)
    expect(screen.queryByRole('option', { name: /inventario/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('option', { name: /gestión usuarios/i })).not.toBeInTheDocument()

    fireEvent.change(search, { target: { value: 'folio' } })
    expect(screen.getAllByRole('option')).toHaveLength(1)
    expect(screen.getByRole('option', { name: /clientes/i })).toHaveAttribute('aria-selected', 'true')
  })

  it('opens a module with the keyboard and updates the current navigation item', async () => {
    renderShell(employee(['dashboard', 'bodega', 'clientes']))
    fireEvent.keyDown(document, { key: 'k', ctrlKey: true })
    const search = screen.getByRole('combobox', { name: 'Buscar módulos' })

    fireEvent.keyDown(search, { key: 'ArrowDown' })
    expect(screen.getByRole('option', { name: /inventario/i })).toHaveAttribute('aria-selected', 'true')
    fireEvent.keyDown(search, { key: 'Enter' })

    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Ir a un módulo' })).not.toBeInTheDocument())
    expect(screen.getByRole('link', { name: /inventario/i })).toHaveAttribute('aria-current', 'page')
  })

  it('searches accents and useful names such as invoices', () => {
    renderShell({ id: 1, usuario: 'admin', nombre: 'Administrador', rol: 'admin', permisos: [] })
    fireEvent.click(screen.getByRole('button', { name: 'Buscar módulos' }))
    const search = screen.getByRole('combobox', { name: 'Buscar módulos' })

    fireEvent.change(search, { target: { value: 'evolucion' } })
    expect(screen.getByRole('option', { name: /evolución precios/i })).toBeInTheDocument()
    fireEvent.change(search, { target: { value: 'facturas' } })
    expect(screen.getAllByRole('option')).toHaveLength(2)
    fireEvent.change(search, { target: { value: 'ningun modulo' } })
    expect(screen.getByText('No encontramos ese módulo')).toBeInTheDocument()
    expect(search).not.toHaveAttribute('aria-activedescendant')
    fireEvent.keyDown(search, { key: 'Enter' })
    expect(screen.getByRole('dialog', { name: 'Ir a un módulo' })).toBeInTheDocument()
  })

  it('returns focus to the module search control after Escape', async () => {
    renderShell()
    const trigger = screen.getByRole('button', { name: 'Buscar módulos' })
    fireEvent.click(trigger)
    fireEvent.keyDown(screen.getByRole('combobox', { name: 'Buscar módulos' }), { key: 'Escape' })

    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Ir a un módulo' })).not.toBeInTheDocument())
    expect(trigger).toHaveFocus()
  })

  it('preserves the Clientes Ctrl+K shortcut and offers Ctrl+Shift+K for modules', () => {
    renderShell(employee(['clientes']), '/clientes')
    fireEvent.keyDown(document, { key: 'k', ctrlKey: true })
    expect(screen.queryByRole('dialog', { name: 'Ir a un módulo' })).not.toBeInTheDocument()

    fireEvent.keyDown(document, { key: 'k', ctrlKey: true, shiftKey: true })
    expect(screen.getByRole('dialog', { name: 'Ir a un módulo' })).toBeInTheDocument()
  })

  it('does not capture shortcuts in editable fields or an existing dialog', () => {
    const { unmount } = renderShell(employee(['dashboard']), '/dashboard', <input aria-label="Código" />)
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Código' }), { key: 'k', ctrlKey: true })
    expect(screen.queryByRole('dialog', { name: 'Ir a un módulo' })).not.toBeInTheDocument()

    unmount()
    renderShell(employee(['dashboard']), '/dashboard', <div role="dialog" data-state="open" aria-label="Editar producto">Producto</div>)
    fireEvent.keyDown(document, { key: 'k', ctrlKey: true })
    expect(screen.queryByRole('dialog', { name: 'Ir a un módulo' })).not.toBeInTheDocument()
  })
})

describe('ThemeToggle', () => {
  it('applies and persists the selected theme', async () => {
    render(
      <ThemeProvider attribute="class" defaultTheme="light" enableSystem={false}>
        <ThemeToggle />
      </ThemeProvider>,
    )

    const toggle = await screen.findByRole('button', { name: 'Cambiar tema' })
    fireEvent.click(toggle)

    await waitFor(() => {
      expect(document.documentElement).toHaveClass('dark')
      expect(localStorage.getItem('theme')).toBe('dark')
    })
    expect(toggle).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(toggle)
    await waitFor(() => {
      expect(document.documentElement).toHaveClass('light')
      expect(document.documentElement).not.toHaveClass('dark')
      expect(localStorage.getItem('theme')).toBe('light')
    })
    expect(toggle).toHaveAttribute('aria-pressed', 'false')
  })
})
