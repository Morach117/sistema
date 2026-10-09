import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import '@testing-library/jest-dom/vitest'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import api from '@/lib/api'
import { clearSession, saveSession } from '@/auth/session'
import { canAccess, EMPLOYEE_PERMISSION_OPTIONS } from '@/auth/permissions'
import ProtectedRoute from '@/auth/ProtectedRoute'
import AvisosPrecios from './AvisosPrecios'
import Dashboard from './Dashboard'
import Recepciones from './Recepciones'
import App from '@/App'

const originalAdapter = api.defaults.adapter
const clients = []
const employee = (permisos) => ({ id: 7, usuario: 'recepcion', nombre: 'María', rol: 'empleado', permisos })
const admin = { id: 1, usuario: 'admin', nombre: 'Administrador', rol: 'admin', permisos: [] }
const notice = {
  id: 'aviso-1', claveSicar: 'SICAR-9', codigoBarras: '750123', descripcion: 'Cuaderno', folio: 'REM-3',
  precioAnterior: 20, precioNuevo: 25.5, nota: 'Cambiar etiquetas', origenSucursal: 'Central', creadoEn: '2026-10-06T12:00:00Z',
  sincronizacionPendiente: false, puedeConfirmar: true,
  sucursales: [{ id: 'centro', nombre: 'Centro', estado: 'pendiente' }, { id: 'norte', nombre: 'Norte', estado: 'confirmado', confirmadoPor: 'Ana', confirmadoEn: '2026-10-06T12:30:00Z' }],
}

function response(config, data = {}) { return { config, data, status: 200, statusText: 'OK', headers: {} } }
function listing(avisos = [notice], total = avisos.length) {
  return { success: true, data: { avisos, total, sucursal: { id: 'centro', nombre: 'Centro', rol: 'sucursal' }, configuracionRequerida: false, centralVinculada: true } }
}

function renderPage(element, adapter, user = employee(['recepciones']), path = '/') {
  saveSession({ token: 'test-token', user })
  api.defaults.adapter = adapter
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  clients.push(client)
  render(<QueryClientProvider client={client}><MemoryRouter initialEntries={[path]}>{element}</MemoryRouter></QueryClientProvider>)
  return client
}

beforeEach(() => {
  window.scrollTo = () => {}
  window.matchMedia = (query) => ({ media: query, matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} })
})

afterEach(() => {
  cleanup()
  clients.splice(0).forEach((client) => client.clear())
  clearSession()
  api.defaults.adapter = originalAdapter
  vi.restoreAllMocks()
})

describe('Price notices permissions and follow-up', () => {
  it('mounts the real lazy route and navigation with reception permission', async () => {
    renderPage(<App />, async (config) => response(config, listing()), employee(['recepciones']), '/avisos-precios')
    expect(await screen.findByRole('heading', { name: 'Avisos de precios' }, { timeout: 5000 })).toBeVisible()
    expect(screen.getByRole('link', { name: 'Avisos de Precios' })).toHaveAttribute('aria-current', 'page')
  })
  it('inherits recepciones access without adding another employee permission', async () => {
    expect(canAccess(employee(['recepciones']), 'avisos-precios')).toBe(true)
    expect(canAccess(employee(['avisos-precios']), 'avisos-precios')).toBe(false)
    expect(canAccess(employee(['dashboard']), 'avisos-precios')).toBe(false)
    expect(canAccess(admin, 'avisos-precios')).toBe(true)
    expect(EMPLOYEE_PERMISSION_OPTIONS.some((entry) => entry.module === 'avisos-precios')).toBe(false)
    const adapter = vi.fn()
    renderPage(<Routes><Route path="/" element={<ProtectedRoute module="avisos-precios"><AvisosPrecios /></ProtectedRoute>} /><Route path="/dashboard" element={<p>Dashboard permitido</p>} /></Routes>, adapter, employee(['dashboard']))
    expect(await screen.findByText('Dashboard permitido')).toBeVisible()
    expect(adapter).not.toHaveBeenCalled()
  })

  it('shows branch responsibility and only permits confirming notices assigned to this installation', async () => {
    const requests = []
    let done = false
    const client = renderPage(<AvisosPrecios />, async (config) => {
      requests.push(config)
      if (config.method === 'post') { done = true; return response(config, { success: true, data: {} }) }
      return response(config, listing([{ ...notice, puedeConfirmar: !done, sucursales: notice.sucursales.map((branch) => done && branch.id === 'centro' ? { ...branch, estado: 'confirmado', confirmadoPor: 'María', confirmadoEn: '2026-10-06T13:00:00Z' } : branch) }, { ...notice, id: 'aviso-2', descripcion: 'Lápiz', puedeConfirmar: false }]))
    })
    const invalidation = vi.spyOn(client, 'invalidateQueries')
    await screen.findByRole('article', { name: 'Aviso de Cuaderno' })
    expect(screen.getAllByRole('button', { name: 'Confirmar cambio en mi sucursal' })).toHaveLength(1)
    expect(within(screen.getByRole('article', { name: 'Aviso de Cuaderno' })).getByText(/Ana ·/)).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar cambio en mi sucursal' }))
    const dialog = screen.getByRole('dialog', { name: 'Confirmar cambio de precio' })
    expect(within(dialog).getByText(/confirma después de cambiar el precio en SICAR y las etiquetas/i)).toBeVisible()
    expect(within(dialog).getByText('Sucursal: Centro')).toBeVisible()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Ya cambié el precio' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(requests.filter((request) => request.method === 'post')).toHaveLength(1)
    const confirmation = requests.find((request) => request.method === 'post')
    expect(confirmation.url).toBe('/api/avisos-precios/aviso-1/confirmar')
    expect(JSON.parse(confirmation.data)).toEqual({})
    expect(invalidation).toHaveBeenCalledWith({ queryKey: ['avisos-precios'] })
    expect(await screen.findByText(/María ·/)).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Confirmar cambio en mi sucursal' })).not.toBeInTheDocument()
  })

  it('leaves a failed confirmation pending and displays the server error', async () => {
    renderPage(<AvisosPrecios />, async (config) => {
      if (config.method === 'post') throw { response: { status: 503, data: { error: 'No se pudo guardar en esta sucursal' } } }
      return response(config, listing())
    })
    fireEvent.click(await screen.findByRole('button', { name: 'Confirmar cambio en mi sucursal' }))
    fireEvent.click(screen.getByRole('button', { name: 'Ya cambié el precio' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('No se pudo guardar en esta sucursal')
    expect(screen.getByRole('dialog')).toBeVisible()
    expect(screen.getByRole('button', { name: 'Ya cambié el precio' })).toBeEnabled()
  })

  it('paginates beyond fifty notices and resets the page when filtering', async () => {
    const requests = []
    renderPage(<AvisosPrecios />, async (config) => { requests.push(config); return response(config, listing([notice], config.params.status === 'todos' ? 60 : 1)) })
    await screen.findByText('1–25 de 60 avisos')
    fireEvent.click(screen.getByRole('button', { name: 'Siguiente' }))
    await screen.findByText('26–50 de 60 avisos')
    fireEvent.click(screen.getByRole('button', { name: 'Siguiente' }))
    await screen.findByText('51–60 de 60 avisos')
    expect(requests.at(-1).params.offset).toBe(50)
    expect(screen.getByRole('button', { name: 'Siguiente' })).toBeDisabled()
    fireEvent.change(screen.getByLabelText('Estado'), { target: { value: 'pendientes' } })
    await screen.findByText('1–1 de 1 avisos')
    expect(requests.at(-1).params).toEqual({ search: '', status: 'pendientes', limit: 25, offset: 0 })
  })

  it('marks pending synchronization and offers configuration only to administrators', async () => {
    renderPage(<AvisosPrecios />, async (config) => response(config, { ...listing([{ ...notice, sincronizacionPendiente: true }]), data: { ...listing([{ ...notice, sincronizacionPendiente: true }]).data, configuracionRequerida: true } }))
    expect(await screen.findByText(/pendiente de sincronizar con la Central/i)).toBeVisible()
    expect(screen.getByText(/solicita la vinculación al administrador/i)).toBeVisible()
    expect(screen.queryByRole('link', { name: /configurar vinculación/i })).not.toBeInTheDocument()
  })
})

describe('Dashboard price follow-up', () => {
  it('lets dashboard-only readers see all branch statuses without offering a restricted module link', async () => {
    renderPage(<Dashboard />, async (config) => {
      if (config.url === '/api/avisos-precios/resumen') return response(config, { success: true, data: { pendientes: 1, confirmados: 2, recientes: [notice] } })
      return response(config, { kpis: {}, capturas_hoy: {} })
    }, employee(['dashboard']))
    expect(await screen.findByText('Cambios de precios por sucursal')).toBeVisible()
    await screen.findByRole('article', { name: 'Aviso de Cuaderno' })
    expect(screen.getByText('Centro')).toBeVisible()
    expect(screen.getByText('Norte')).toBeVisible()
    expect(screen.getByText(/Ana ·/)).toBeVisible()
    expect(screen.getByText('$20.00')).toBeVisible()
    expect(screen.getByText('$25.50')).toBeVisible()
    expect(screen.queryByRole('link', { name: 'Ver avisos' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /confirmar cambio/i })).not.toBeInTheDocument()
  })

  it('keeps dashboard data visible when price follow-up fails', async () => {
    renderPage(<Dashboard />, async (config) => {
      if (config.url === '/api/avisos-precios/resumen') throw { response: { status: 503, data: { error: 'Seguimiento temporalmente no disponible' } } }
      return response(config, { kpis: {}, capturas_hoy: { count: 7, total_piezas: 20 } })
    }, employee(['dashboard']))
    expect(await screen.findByRole('heading', { name: 'Hola, María' })).toBeVisible()
    expect(await screen.findByText('Seguimiento temporalmente no disponible')).toBeVisible()
    expect(screen.getByText('Registros de hoy')).toBeVisible()
    expect(screen.getByRole('button', { name: 'Reintentar avisos' })).toBeEnabled()
  })
})

describe('Reception price notice entry', () => {
  function receptionAdapter(config) {
    if (config.url === '/api/recepciones') return Promise.resolve(response(config, { data: [{ id: 3, numero_remision: 'REM-3', proveedor: 'PAOLA', estado: 'PENDIENTE', items: 1 }] }))
    if (config.url === '/api/recepciones/3') return Promise.resolve(response(config, { proveedor: 'PAOLA', estado: 'PENDIENTE', datos: { 'REM-3': [{ id: 9, desc: 'Cuaderno', cod_prov: 'PROV-9', clave_final: 'SICAR-9', clave_sicar: 'SICAR-9', cant: 1, costo_unitario: 8, precio_venta_sistema: 20, existencia_lapiz: 1, es_paquete: 0, piezas_por_paquete: 1, revision_pendiente: 0 }] } }))
    return Promise.resolve(response(config, { data: [] }))
  }

  it('offers creation on a reception item to administrators with the correct sale reference', async () => {
    renderPage(<Recepciones />, receptionAdapter, admin)
    fireEvent.click(await screen.findByRole('button', { name: /REM-3/i }))
    fireEvent.click(await screen.findByRole('button', { name: 'Avisar aumento de precio de Cuaderno' }))
    expect(screen.getByRole('dialog', { name: 'Avisar aumento de precio' })).toBeVisible()
    expect(screen.getByLabelText('Precio de venta anterior')).toHaveValue(20)
  })

  it('gives reception employees the notice link and hides creation controls', async () => {
    renderPage(<Recepciones />, receptionAdapter)
    fireEvent.click(await screen.findByRole('button', { name: /REM-3/i }))
    await screen.findByLabelText('FACTURA Cuaderno')
    expect(screen.getByRole('link', { name: 'Ver avisos de precios' })).toHaveAttribute('href', '/avisos-precios')
    expect(screen.queryByRole('button', { name: /avisar aumento de precio/i })).not.toBeInTheDocument()
  })
})
