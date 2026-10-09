import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import '@testing-library/jest-dom/vitest'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import api from '@/lib/api'
import { clearSession, saveSession } from '@/auth/session'
import { canAccess, defaultPathFor, EMPLOYEE_PERMISSION_OPTIONS } from '@/auth/permissions'
import ProtectedRoute from '@/auth/ProtectedRoute'
import Actualizaciones from './Actualizaciones'

const originalAdapter = api.defaults.adapter
const targetCommit = 'b'.repeat(40)
const admin = { id: 1, usuario: 'admin', nombre: 'Admin local', rol: 'admin', permisos: [] }
const employee = { id: 2, usuario: 'empleado', nombre: 'Empleado local', rol: 'empleado', permisos: ['actualizaciones', 'bodega'] }
const clients = []

function status(overrides = {}) {
  return {
    installed: { commit: 'a'.repeat(40), shortCommit: 'aaaaaaa', version: '2.0.0', branch: 'main' },
    source: { repository: 'Morach117/sistema', branch: 'main' },
    available: { commit: targetCommit, shortCommit: 'bbbbbbb', subject: 'Mejora del registro de compras', date: '2026-10-03T12:00:00Z' },
    check: { checkedAt: '2026-10-03T12:05:00Z', error: null },
    capabilities: { canInstall: true, reason: null },
    automatic: { enabled: true, lastRun: null },
    job: null,
    history: [],
    ...overrides,
  }
}

function response(config, data) {
  return { data: { success: true, data }, status: 200, statusText: 'OK', headers: {}, config, request: {} }
}

function renderPage(adapter, user = admin) {
  saveSession({ token: 'signed-token', user })
  api.defaults.adapter = adapter
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  clients.push(queryClient)
  return render(<QueryClientProvider client={queryClient}><MemoryRouter initialEntries={['/actualizaciones']}><Routes><Route path="/actualizaciones" element={<ProtectedRoute module="actualizaciones"><Actualizaciones /></ProtectedRoute>} /><Route path="/bodega" element={<p>Bodega permitida</p>} /><Route path="/login" element={<p>Iniciar sesión</p>} /></Routes></MemoryRouter></QueryClientProvider>)
}

afterEach(() => {
  cleanup()
  for (const client of clients.splice(0)) client.clear()
  clearSession()
  sessionStorage.clear()
  api.defaults.adapter = originalAdapter
  vi.useRealTimers()
})

describe('Actualizaciones permissions', () => {
  it('allows only administrators even if an employee has a legacy update permission', async () => {
    const requests = []
    renderPage(async (config) => { requests.push(config); return response(config, status()) }, employee)

    expect(canAccess(employee, 'actualizaciones')).toBe(false)
    expect(canAccess(admin, 'actualizaciones')).toBe(true)
    expect(defaultPathFor(employee)).toBe('/bodega')
    expect(EMPLOYEE_PERMISSION_OPTIONS.some((option) => option.module === 'actualizaciones')).toBe(false)
    expect(await screen.findByText('Bodega permitida')).toBeInTheDocument()
    expect(requests).toHaveLength(0)
  })
})

describe('Actualizaciones automatic startup status', () => {
  it('explains automatic startup updates while keeping the manual controls available', async () => {
    const requests = []
    renderPage(async (config) => { requests.push(config); return response(config, status()) })

    expect(await screen.findByText('Actualizaciones automáticas al iniciar')).toBeInTheDocument()
    expect(screen.getByText(/cada vez que arranca el servidor/i)).toBeInTheDocument()
    expect(screen.getByText('La revisión de este arranque comenzará en segundo plano.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Instalar actualización' })).toBeEnabled()
    expect(requests.every((request) => request.method === 'get')).toBe(true)
  })

  it('shows why an automatic attempt was blocked and leaves manual review available', async () => {
    renderPage(async (config) => response(config, status({ automatic: { enabled: true, lastRun: { state: 'blocked', checkedAt: '2026-10-03T12:05:00Z', message: 'Esta versión falló antes. Revisa el historial antes de instalarla manualmente.' } } })))

    expect(await screen.findByText('Esta versión falló antes. Revisa el historial antes de instalarla manualmente.')).toBeInTheDocument()
    expect(screen.getByText(/revisión del arranque:/i)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Buscar actualizaciones' })).toBeEnabled()
  })

  it('reports disabled automatic updates without suggesting a pending startup attempt', async () => {
    renderPage(async (config) => response(config, status({ automatic: { enabled: false, lastRun: null } })))

    expect(await screen.findByText(/la actualización automática está desactivada/i)).toBeInTheDocument()
    expect(screen.queryByText('La revisión de este arranque comenzará en segundo plano.')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Instalar actualización' })).toBeEnabled()
  })

  it('observes an automatic install that starts after opening the page without posting an install', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    const requests = []
    let current = status()
    renderPage(async (config) => { requests.push(config); return response(config, current) })

    expect(await screen.findByText('La revisión de este arranque comenzará en segundo plano.')).toBeInTheDocument()
    current = status({
      automatic: { enabled: true, lastRun: { state: 'started', checkedAt: '2026-10-03T12:05:00Z', message: 'La actualización automática comenzó en segundo plano.', jobId: 'automatic-one' } },
      job: { id: 'automatic-one', targetCommit, state: 'running', stage: 'preparing', progress: 20, message: 'Preparando la nueva versión automáticamente' },
    })
    await act(async () => { await vi.advanceTimersByTimeAsync(10000) })

    expect(await screen.findByText('La actualización automática comenzó en segundo plano.')).toBeInTheDocument()
    expect(screen.getByText('Preparando la nueva versión automáticamente')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Instalar actualización' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Buscar actualizaciones' })).toBeDisabled()
    expect(requests.length).toBeGreaterThan(1)
    expect(requests.every((request) => request.method === 'get')).toBe(true)
  })
})

describe('Actualizaciones installation flow', () => {
  it('shows the exact target for review and cancelling never installs anything', async () => {
    const requests = []
    renderPage(async (config) => { requests.push(config); return response(config, status()) })

    fireEvent.click(await screen.findByRole('button', { name: 'Instalar actualización' }))
    const dialog = screen.getByRole('dialog', { name: 'Instalar la actualización' })
    expect(within(dialog).getByText('bbbbbbb')).toBeInTheDocument()
    expect(within(dialog).getByText('Mejora del registro de compras')).toBeInTheDocument()
    expect(within(dialog).getByText(/se creará un respaldo local y se reiniciará/i)).toBeInTheDocument()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Ahora no' }))

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(requests.filter((request) => request.method === 'post')).toHaveLength(0)
  })

  it('sends one install request only after explicit confirmation and locks the controls while installing', async () => {
    const requests = []
    let current = status()
    renderPage(async (config) => {
      requests.push(config)
      if (config.url.endsWith('/instalar')) {
        current = status({ job: { id: 'update-one', state: 'running', stage: 'backing-up', progress: 45, message: 'Creando respaldo local' } })
        return response(config, { job: current.job })
      }
      return response(config, current)
    })

    fireEvent.click(await screen.findByRole('button', { name: 'Instalar actualización' }))
    fireEvent.click(screen.getByRole('button', { name: 'Instalar y reiniciar' }))

    expect(await screen.findByText('Creando respaldo local')).toBeInTheDocument()
    const installs = requests.filter((request) => request.url.endsWith('/instalar'))
    expect(installs).toHaveLength(1)
    expect(JSON.parse(installs[0].data)).toEqual({ targetCommit })
    expect(screen.getByRole('button', { name: 'Instalar actualización' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Buscar actualizaciones' })).toBeDisabled()
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '45')
    expect(JSON.parse(sessionStorage.getItem('papeleria-update-in-progress')).targetCommit).toBe(targetCommit)
  })

  it('keeps installation disabled until a successful check finds a new version', async () => {
    const requests = []
    renderPage(async (config) => {
      requests.push(config)
      return response(config, config.url.endsWith('/comprobar') ? status() : status({ available: null, check: null }))
    })

    expect(await screen.findByRole('button', { name: 'Instalar actualización' })).toBeDisabled()
    expect(screen.getByText('Comprueba la última versión')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Buscar actualizaciones' }))

    await waitFor(() => expect(screen.getByRole('button', { name: 'Instalar actualización' })).toBeEnabled())
    expect(requests.filter((request) => request.url.endsWith('/comprobar'))).toHaveLength(1)
    expect(requests.filter((request) => request.url.endsWith('/instalar'))).toHaveLength(0)
  })

  it('recovers an accepted installation when its response is lost without issuing a duplicate request', async () => {
    const requests = []
    let current = status()
    renderPage(async (config) => {
      requests.push(config)
      if (config.url.endsWith('/instalar')) {
        current = status({ job: { id: 'update-one', targetCommit, state: 'running', stage: 'preparing', progress: 20, message: 'Preparando la nueva versión' } })
        throw new Error('Network Error')
      }
      return response(config, current)
    })

    fireEvent.click(await screen.findByRole('button', { name: 'Instalar actualización' }))
    fireEvent.click(screen.getByRole('button', { name: 'Instalar y reiniciar' }))
    expect(await screen.findByText('Preparando la nueva versión')).toBeInTheDocument()
    await waitFor(() => expect(screen.queryByText(/no se recibió la confirmación del servidor/i)).not.toBeInTheDocument())
    expect(screen.getByRole('button', { name: 'Instalar actualización' })).toBeDisabled()
    expect(requests.filter((request) => request.url.endsWith('/instalar'))).toHaveLength(1)
  })

  it('explains blocked installations and failed checks without letting an outdated result start an install', async () => {
    renderPage(async (config) => {
      if (config.url.endsWith('/comprobar')) throw { response: { status: 502, data: { error: 'No se pudo conectar con el origen de actualizaciones.' } } }
      return response(config, status())
    })

    await waitFor(() => expect(screen.getByRole('button', { name: 'Instalar actualización' })).toBeEnabled())
    fireEvent.click(screen.getByRole('button', { name: 'Buscar actualizaciones' }))
    expect(await screen.findByText('No se pudo conectar con el origen de actualizaciones.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Instalar actualización' })).toBeDisabled()
  })

  it('shows a server preparation reason without enabling installation', async () => {
    renderPage(async (config) => response(config, status({ capabilities: { canInstall: false, reason: 'Esta instalación tiene cambios locales pendientes.' } })))
    expect(await screen.findByText('Esta instalación tiene cambios locales pendientes.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Instalar actualización' })).toBeDisabled()
  })

  it('resumes polling through a restart and reports completion without posting a second install', async () => {
    const requests = []
    let getCount = 0
    sessionStorage.setItem('papeleria-update-in-progress', JSON.stringify({ targetCommit, startedAt: Date.now() - 10000 }))
    renderPage(async (config) => {
      requests.push(config)
      getCount += 1
      if (getCount === 2) throw new Error('Network Error')
      const job = getCount < 3 ? { id: 'update-one', state: 'running', stage: 'restarting', progress: 95, message: 'Reiniciando el sistema' } : { id: 'update-one', state: 'completed', stage: 'completed', progress: 100, message: 'El sistema se actualizó correctamente', finishedAt: '2026-10-03T12:10:00Z' }
      return response(config, status({ job }))
    })

    expect(await screen.findByText('Reiniciando el sistema')).toBeInTheDocument()
    expect(await screen.findByText(/el servidor está reiniciando/i, {}, { timeout: 3500 })).toBeInTheDocument()
    expect(await screen.findByText('Actualización instalada', {}, { timeout: 3500 })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Abrir la versión nueva' })).toBeEnabled()
    await waitFor(() => expect(sessionStorage.getItem('papeleria-update-in-progress')).toBeNull())
    expect(requests.every((request) => request.method === 'get')).toBe(true)
  }, 8000)

  it('keeps a restored-version explanation visible and clears the pending marker after rollback', async () => {
    sessionStorage.setItem('papeleria-update-in-progress', JSON.stringify({ targetCommit, startedAt: Date.now() - 10000 }))
    renderPage(async (config) => response(config, status({ job: { id: 'update-one', state: 'rolled-back', stage: 'rolled-back', error: 'La versión nueva no respondió al reiniciar.', finishedAt: '2026-10-03T12:10:00Z' }, history: [{ id: 'update-one', targetCommit, state: 'rolled-back', finishedAt: '2026-10-03T12:10:00Z' }] })))

    expect(await screen.findByText('Se restauró la versión anterior')).toBeInTheDocument()
    expect(screen.getByText('La versión nueva no respondió al reiniciar.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Consultar estado' })).toBeEnabled()
    await waitFor(() => expect(sessionStorage.getItem('papeleria-update-in-progress')).toBeNull())
  })

  it('returns to login if restarting the server invalidates the current session', async () => {
    sessionStorage.setItem('papeleria-update-in-progress', JSON.stringify({ targetCommit, startedAt: Date.now() - 10000 }))
    renderPage(async (config) => { throw { config, response: { status: 401, data: { error: 'Sesión expirada' } } } })
    expect(await screen.findByText('Iniciar sesión')).toBeInTheDocument()
    expect(JSON.parse(sessionStorage.getItem('papeleria-update-in-progress')).targetCommit).toBe(targetCommit)
  })
})
