import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import '@testing-library/jest-dom/vitest'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { clearSession, saveSession } from '@/auth/session'
import api from '@/lib/api'
import Clientes from './Clientes'
import ClientesConfiguracion from './ClientesConfiguracion'

const originalAdapter = api.defaults.adapter
const BRANCH_ID = '14c5c4e7-443c-42e9-b906-96cc704675ae'
const CLIENT_ID = '7b34f30e-31e8-44f5-9db3-d81220d10070'
const SECOND_CLIENT_ID = '5578afe3-8f2c-4b76-8fa7-daa06ec25e26'

function responseFor(config, data = {}) {
  return { data, status: 200, statusText: 'OK', headers: {}, config, request: {} }
}

function bodyOf(config) {
  if (!config.data) return {}
  return typeof config.data === 'string' ? JSON.parse(config.data) : config.data
}

function syncStatus(overrides = {}) {
  return {
    sucursal: { nombre: 'Sucursal Norte', rol: 'sucursal' },
    centralVinculada: true,
    centralFingerprint: 'a'.repeat(64),
    estado: 'conectado',
    pendientes: 0,
    conflictos: 0,
    ...overrides,
  }
}

function pageResponse(config, rows) {
  const page = Number(config.params?.pagina || 1)
  const limit = Number(config.params?.limite || 25)
  return responseFor(config, {
    success: true,
    data: rows.slice((page - 1) * limit, page * limit),
    paginacion: { pagina: page, limite: limit, total: rows.length, totalPaginas: Math.ceil(rows.length / limit) },
  })
}

function createAdapter({ status = syncStatus(), statusError = false, clientsError = false, requests = [], extraClients = [], purchaseError = false, rankingClients = [], rankingError = false, clientOverrides = {}, deleteError = false, beforeDelete = null } = {}) {
  let currentStatus = status
  let unavailableStatus = statusError
  let clients = [{
    id: CLIENT_ID,
    origen_sucursal_id: BRANCH_ID,
    nombre: 'Ana López',
    telefono: '555-0100',
    correo: 'ana@example.com',
    notas: 'Prefiere factura impresa',
    activo: true,
    version: 1,
    origen_sucursal_nombre: 'Sucursal de origen',
    registrado_por_nombre: 'Administrador original',
    registrado_en: '2026-08-01T12:00:00.000Z',
    actualizado_en: '2026-08-02T12:00:00.000Z',
    estadisticas: { totalCompras: 0, totalGastado: 0, ticketPromedio: 0, ultimaCompra: null },
    ...clientOverrides,
  }, ...extraClients]
  const purchases = []
  const deletedIds = new Set()

  return async (config) => {
    requests.push(config)
    const method = config.method || 'get'

    if (config.url === '/api/clientes-sync/estado' && method === 'get') {
      if (unavailableStatus) {
        const error = new Error('Esta instalación no tiene identidad LAN configurada.')
        error.response = { status: 409, data: { error: error.message } }
        throw error
      }
      return responseFor(config, { success: true, data: currentStatus })
    }
    if (config.url === '/api/clientes-sync/configuracion' && method === 'put') {
      const payload = bodyOf(config)
      currentStatus = syncStatus({
        sucursal: { nombre: payload.nombre, rol: payload.rol_nodo },
        centralVinculada: payload.rol_nodo === 'central',
        centralFingerprint: payload.rol_nodo === 'central' ? 'a'.repeat(64) : null,
        estado: payload.rol_nodo === 'central' ? 'central' : 'sin-vincular',
      })
      unavailableStatus = false
      return responseFor(config, { success: true, data: { sucursal: currentStatus.sucursal } })
    }
    if (config.url === '/api/clientes' && method === 'get') {
      if (clientsError) {
        const error = new Error('Directorio local no disponible')
        error.response = { status: 503, data: { error: error.message } }
        throw error
      }
      const term = String(config.params?.buscar || '').toLowerCase()
      const data = clients.filter((client) => !deletedIds.has(client.id) && (!term || [client.nombre, client.telefono, client.correo]
        .some((value) => String(value || '').toLowerCase().includes(term))))
      return pageResponse(config, data)
    }
    if (config.url === '/api/clientes/analisis') return responseFor(config, { success: true, data: { mesesDisponibles: ['2026-08'], evolucion: [] } })
    if (config.url === '/api/clientes/ranking' && method === 'get') {
      if (rankingError) {
        const error = new Error('Ranking local no disponible')
        error.response = { status: 503, data: { error: error.message } }
        throw error
      }
      const term = String(config.params?.buscar || '').toLowerCase()
      const filtered = rankingClients.filter((client) => !deletedIds.has(client.id) && (!term || [client.nombre, client.telefono, client.correo]
        .some((value) => String(value || '').toLowerCase().includes(term))))
      const response = pageResponse(config, filtered)
      const totalCompras = filtered.reduce((sum, client) => sum + Number(client.estadisticas?.totalCompras || 0), 0)
      const totalGastado = filtered.reduce((sum, client) => sum + Number(client.estadisticas?.totalGastado || 0), 0)
      response.data.resumen = { clientesConCompras: filtered.length, totalCompras, totalGastado, ticketPromedio: totalCompras ? totalGastado / totalCompras : 0 }
      return response
    }
    if (config.url === '/api/clientes' && method === 'post') {
      const payload = bodyOf(config)
      const created = {
        id: '5578afe3-8f2c-4b76-8fa7-daa06ec25e26',
        origen_sucursal_id: BRANCH_ID,
        activo: true,
        version: 1,
        ...payload,
      }
      clients = [created, ...clients]
      return responseFor(config, { success: true, data: created })
    }
    if (config.url === `/api/clientes/${CLIENT_ID}` && method === 'get') {
      return responseFor(config, { success: true, data: clients.find((client) => client.id === CLIENT_ID) })
    }
    if (config.url === `/api/clientes/${SECOND_CLIENT_ID}` && method === 'get') {
      return responseFor(config, { success: true, data: clients.find((client) => client.id === SECOND_CLIENT_ID) })
    }
    if (config.url === `/api/clientes/${CLIENT_ID}` && method === 'put') {
      const payload = bodyOf(config)
      clients = clients.map((client) => client.id === CLIENT_ID
        ? { ...client, ...payload, version: client.version + 1 }
        : client)
      return responseFor(config, { success: true, data: clients.find((client) => client.id === CLIENT_ID) })
    }
    if (config.url === `/api/clientes/${CLIENT_ID}` && method === 'delete') {
      if (deleteError) throw new Error('No se pudo eliminar el cliente duplicado')
      if (beforeDelete) await beforeDelete()
      deletedIds.add(CLIENT_ID)
      return responseFor(config, { success: true, data: { id: CLIENT_ID, eliminado: true } })
    }
    if (config.url === `/api/clientes/${CLIENT_ID}/desactivar` && method === 'post') {
      clients = clients.map((client) => client.id === CLIENT_ID
        ? { ...client, activo: false, version: client.version + 1 }
        : client)
      return responseFor(config, { success: true, data: clients.find((client) => client.id === CLIENT_ID) })
    }
    if (config.url === `/api/clientes/${CLIENT_ID}/compras` && method === 'get') {
      if (purchaseError) throw new Error('Historial local no disponible')
      return responseFor(config, {
        success: true,
        data: purchases,
        paginacion: { pagina: 1, limite: 25, total: purchases.length, totalPaginas: 1 },
      })
    }
    if (config.url === `/api/clientes/${SECOND_CLIENT_ID}/compras` && method === 'get') {
      return responseFor(config, { success: true, data: [], paginacion: { pagina: 1, limite: 25, total: 0, totalPaginas: 0 } })
    }
    if (config.url === `/api/clientes/${CLIENT_ID}/compras` && method === 'post') {
      const payload = bodyOf(config)
      const purchase = {
        id: `purchase-${purchases.length + 1}`,
        cliente_id: CLIENT_ID,
        sucursal_id: BRANCH_ID,
        fecha_compra: '2026-08-15T12:00:00.000Z',
        version: 1,
        ...payload,
      }
      purchases.unshift(purchase)
      return responseFor(config, { success: true, data: purchase })
    }
    if (config.url === '/api/clientes-sync/descubrir' && method === 'post') {
      return responseFor(config, {
        success: true,
        data: { address: '192.168.20.5', port: 4312, centralFingerprint: 'a'.repeat(64) },
      })
    }
    if (config.url === '/api/clientes-sync/codigo-vinculo' && method === 'post') {
      return responseFor(config, { success: true, data: { code: 'codigo-firmado' } })
    }
    if (config.url === '/api/clientes-sync/emparejar' && method === 'post') {
      return responseFor(config, { success: true, data: { centralId: 'central-id' } })
    }
    throw new Error(`Solicitud inesperada: ${method.toUpperCase()} ${config.url}`)
  }
}

function renderPage(element, adapter, { role = 'admin', permissions = ['clientes'], cache = null } = {}) {
  saveSession({
    token: 'signed-token',
    user: { id: 1, usuario: role, nombre: 'Usuario local', rol: role, permisos: permissions },
  })
  api.defaults.adapter = adapter
  const queryClient = cache || new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>{element}</MemoryRouter>
    </QueryClientProvider>,
  )
}

async function openManagement(detail) {
  const summary = within(detail).getByText('Gestionar cliente')
  if (!summary.closest('details').open) fireEvent.click(summary)
  await waitFor(() => expect(summary.closest('details')).toHaveAttribute('open'))
}

async function openClient({ manage = true } = {}) {
  fireEvent.click(await screen.findByRole('button', { name: 'Ana López' }))
  const detail = await screen.findByRole('region', { name: /ficha de Ana López/i })
  const disclosure = within(detail).queryByText('Información e historial')
  if (disclosure) { fireEvent.click(disclosure); await waitFor(() => expect(disclosure.closest('details')).toHaveAttribute('open')) }
  if (manage) await openManagement(detail)
  return detail
}

beforeEach(() => {
  vi.spyOn(window, 'confirm').mockReturnValue(true)
})

afterEach(() => {
  cleanup()
  clearSession()
  api.defaults.adapter = originalAdapter
  vi.restoreAllMocks()
})

describe('Clientes CRUD and local branch attribution', () => {
  it('keeps ticket capture available while management is collapsed and preserves the draft when opening it', async () => {
    renderPage(<Clientes />, createAdapter())
    const detail = await openClient({ manage: false })
    const summary = within(detail).getByText('Gestionar cliente')
    expect(summary.closest('details')).not.toHaveAttribute('open')
    const folio = within(detail).getByLabelText('Folio del ticket')
    const total = within(detail).getByLabelText('Total de la venta')
    expect(folio).toBeVisible()
    expect(total).toBeVisible()
    fireEvent.change(folio, { target: { value: 'T-125' } })
    fireEvent.change(total, { target: { value: '125' } })
    await openManagement(detail)
    expect(within(detail).getByRole('button', { name: 'Editar cliente' })).toBeEnabled()
    fireEvent.click(summary)
    await waitFor(() => expect(summary.closest('details')).not.toHaveAttribute('open'))
    expect(folio).toHaveValue('T-125')
    expect(total).toHaveValue(125)
  })

  it('limits independent scrolling to a long purchase history', async () => {
    renderPage(<Clientes />, createAdapter())

    const detail = await openClient()
    fireEvent.click(within(detail).getByRole('button', { name: /registrar venta/i }))
    const saleForm = screen.getByRole('form', { name: /registrar venta/i })
    fireEvent.change(within(saleForm).getByLabelText('Folio del ticket'), { target: { value: 'T-25' } })
    fireEvent.change(within(saleForm).getByLabelText(/^total/i), { target: { value: '25' } })
    fireEvent.click(within(saleForm).getByRole('button', { name: /guardar y continuar/i }))
    const purchaseTotal = await within(detail).findByText('$25.00')

    expect(purchaseTotal.closest('ul')).toHaveClass('client-purchase-history')
  })

  it('guides a first-run installation to configuration instead of displaying a technical sync failure', async () => {
    renderPage(<Clientes />, createAdapter({
      status: syncStatus({
        configuracionRequerida: true,
        sucursal: null,
        centralVinculada: false,
        centralFingerprint: null,
        estado: 'configuracion-requerida',
      }),
    }))

    expect(await screen.findByText(/primero configura esta pc/i)).toBeVisible()
    expect(screen.getByRole('link', { name: /configurar esta pc/i })).toHaveAttribute('href', '/clientes-configuracion')
  })

  it('creates a client while showing the server-detected branch as non-editable', async () => {
    const requests = []
    renderPage(<Clientes />, createAdapter({ requests }))

    const createButton = screen.getByRole('button', { name: /nuevo cliente/i })
    await waitFor(() => expect(createButton).toBeEnabled())
    fireEvent.click(createButton)
    const form = screen.getByRole('form', { name: /nuevo cliente/i })
    expect(within(form).getByText('Registro en Sucursal Norte')).toBeVisible()
    expect(within(form).queryByLabelText(/sucursal detectada/i)).not.toBeInTheDocument()

    fireEvent.change(within(form).getByLabelText(/^nombre/i), { target: { value: 'Beatriz Ruiz' } })
    fireEvent.change(within(form).getByLabelText(/teléfono/i), { target: { value: '555-0200' } })
    fireEvent.change(within(form).getByLabelText(/correo/i), { target: { value: 'bea@example.com' } })
    fireEvent.change(within(form).getByLabelText(/notas/i), { target: { value: 'Cliente frecuente' } })
    fireEvent.click(within(form).getByRole('button', { name: /guardar cliente/i }))

    expect(await screen.findByRole('button', { name: 'Beatriz Ruiz' })).toBeVisible()
    const createRequest = requests.find((request) => request.url === '/api/clientes' && request.method === 'post')
    expect(bodyOf(createRequest)).toEqual({
      nombre: 'Beatriz Ruiz',
      telefono: '555-0200',
      correo: 'bea@example.com',
      notas: 'Cliente frecuente',
    })
    expect(bodyOf(createRequest)).not.toHaveProperty('sucursal_id')
    expect(bodyOf(createRequest)).not.toHaveProperty('origen_sucursal_id')
  })

  it('edits and deactivates a client without deleting the record', async () => {
    const requests = []
    renderPage(<Clientes />, createAdapter({ requests }))
    const detail = await openClient()

    fireEvent.click(within(detail).getByRole('button', { name: /editar cliente/i }))
    const form = screen.getByRole('form', { name: /editar cliente/i })
    fireEvent.change(within(form).getByLabelText(/^nombre/i), { target: { value: 'Ana López García' } })
    fireEvent.click(within(form).getByRole('button', { name: /guardar cambios/i }))

    expect(await screen.findByRole('button', { name: 'Ana López García' })).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: 'Ana López García' }))
    const updatedDetail = await screen.findByRole('region', { name: /ficha de Ana López García/i })
    fireEvent.click(within(updatedDetail).getByRole('button', { name: /desactivar cliente/i }))

    expect(await within(updatedDetail).findByText(/cliente inactivo/i)).toBeVisible()
    expect(requests.some((request) => request.url === `/api/clientes/${CLIENT_ID}/desactivar` && request.method === 'post')).toBe(true)
    expect(requests.some((request) => request.method === 'delete')).toBe(false)
  })
})

describe('Clientes purchases and synchronization state', () => {
  it('keeps the directory visible when sync status fails', async () => {
    renderPage(<Clientes />, createAdapter({ statusError: true }))

    expect(await screen.findByRole('button', { name: 'Ana López' })).toBeVisible()
    expect(screen.getByText(/siguen guardándose localmente/i)).toBeVisible()
  })

  it('renders a retryable directory error rather than a blank page', async () => {
    renderPage(<Clientes />, createAdapter({ clientsError: true }))

    expect(await screen.findByRole('alert')).toBeVisible()
    expect(screen.getByRole('button', { name: /reintentar clientes/i })).toBeVisible()
  })

  it('reports a purchase history failure instead of claiming the history is empty', async () => {
    renderPage(<Clientes />, createAdapter({ purchaseError: true }))

    const detail = await openClient()

    expect(await within(detail).findByRole('alert')).toHaveTextContent(/historial local no disponible/i)
    expect(within(detail).queryByText(/aún no tiene compras/i)).not.toBeInTheDocument()
  })

  it('clears an in-progress sale when switching to another cached client', async () => {
    renderPage(<Clientes />, createAdapter({
      extraClients: [{
        id: SECOND_CLIENT_ID,
        origen_sucursal_id: BRANCH_ID,
        nombre: 'Beatriz Ruiz',
        telefono: '555-0200',
        correo: null,
        notas: null,
        activo: true,
        version: 1,
      }],
    }))

    fireEvent.click(await screen.findByRole('button', { name: 'Beatriz Ruiz' }))
    await screen.findByRole('region', { name: /ficha de Beatriz Ruiz/i })
    fireEvent.click(screen.getByRole('button', { name: 'Ana López' }))
    const ana = await screen.findByRole('region', { name: /ficha de Ana López/i })
    fireEvent.click(within(ana).getByRole('button', { name: /registrar venta/i }))
    fireEvent.change(screen.getByLabelText('Folio del ticket'), { target: { value: 'A-100' } })
    fireEvent.change(screen.getByLabelText(/^total/i), { target: { value: '80' } })

    fireEvent.click(screen.getByRole('button', { name: 'Beatriz Ruiz' }))
    await screen.findByRole('region', { name: /ficha de Beatriz Ruiz/i })

    expect(screen.getByRole('form', { name: /registrar venta/i })).toBeVisible()
    expect(screen.getByLabelText('Total de la venta')).toHaveValue(null)
  })

  it('requires a visible ticket folio and amount before recording a sale', async () => {
    const requests = []
    renderPage(<Clientes />, createAdapter({ requests }))
    const detail = await openClient()

    fireEvent.click(within(detail).getByRole('button', { name: /registrar venta/i }))
    let saleForm = screen.getByRole('form', { name: /registrar venta/i })
    expect(within(saleForm).getByLabelText('Folio del ticket')).toBeRequired()
    expect(within(saleForm).getByLabelText('Folio del ticket').closest('details')).toBeNull()
    expect(within(saleForm).getByText('Cantidad (importe)')).toBeVisible()
    fireEvent.change(within(saleForm).getByLabelText('Folio del ticket'), { target: { value: ' T-100 ' } })
    fireEvent.change(within(saleForm).getByLabelText(/^total/i), { target: { value: '50' } })
    fireEvent.click(within(saleForm).getByRole('button', { name: /guardar y continuar/i }))
    expect(await within(detail).findByText('T-100')).toBeVisible()

    fireEvent.click(within(detail).getByRole('button', { name: /registrar venta/i }))
    saleForm = screen.getByRole('form', { name: /registrar venta/i })
    fireEvent.change(within(saleForm).getByLabelText(/^total/i), { target: { value: '25' } })
    fireEvent.click(within(saleForm).getByRole('button', { name: /guardar y continuar/i }))
    expect(requests.filter((request) => request.url === `/api/clientes/${CLIENT_ID}/compras` && request.method === 'post')).toHaveLength(1)
    fireEvent.change(within(saleForm).getByLabelText('Folio del ticket'), { target: { value: '   ' } })
    fireEvent.click(within(saleForm).getByRole('button', { name: /guardar y continuar/i }))
    expect(requests.filter((request) => request.url === `/api/clientes/${CLIENT_ID}/compras` && request.method === 'post')).toHaveLength(1)
    expect(within(saleForm).getByLabelText('Total de la venta')).toHaveValue(25)
    fireEvent.change(within(saleForm).getByLabelText('Folio del ticket'), { target: { value: 'T-101' } })
    fireEvent.click(within(saleForm).getByRole('button', { name: /guardar y continuar/i }))

    await within(detail).findByText('$25.00')
    const saleBodies = requests
      .filter((request) => request.url === `/api/clientes/${CLIENT_ID}/compras` && request.method === 'post')
      .map(bodyOf)
    expect(saleBodies).toEqual([
      { folio_ticket: 'T-100', total: 50 },
      { folio_ticket: 'T-101', total: 25 },
    ])
  })

  it('keeps ticket and amount after a duplicate rejection and saves the corrected ticket', async () => {
    const requests = []
    const adapter = createAdapter({ requests })
    renderPage(<Clientes />, async (config) => {
      if (config.url === `/api/clientes/${CLIENT_ID}/compras` && config.method === 'post' && bodyOf(config).folio_ticket === 'T-100') {
        const error = new Error('El folio ya existe en esta sucursal.')
        error.response = { status: 409, data: { error: error.message } }
        throw error
      }
      return adapter(config)
    })
    const detail = await openClient()
    fireEvent.click(within(detail).getByRole('button', { name: /registrar venta/i }))
    const form = screen.getByRole('form', { name: /registrar venta/i })
    const folio = within(form).getByLabelText('Folio del ticket')
    const total = within(form).getByLabelText('Total de la venta')
    fireEvent.change(folio, { target: { value: 'T-100' } })
    fireEvent.change(total, { target: { value: '125.50' } })
    fireEvent.click(within(form).getByRole('button', { name: /guardar y continuar/i }))
    expect(await within(form).findByRole('alert')).toHaveTextContent('El folio ya existe en esta sucursal.')
    expect(folio).toHaveValue('T-100')
    expect(total).toHaveValue(125.5)
    fireEvent.change(folio, { target: { value: 'T-101' } })
    fireEvent.click(within(form).getByRole('button', { name: /guardar y continuar/i }))
    expect(await within(detail).findByText('T-101')).toBeVisible()
    expect(bodyOf(requests.find((request) => request.url === `/api/clientes/${CLIENT_ID}/compras` && request.method === 'post'))).toEqual({ folio_ticket: 'T-101', total: 125.5 })
    expect(folio).toHaveValue('')
    expect(total).toHaveValue(null)
  })

  it('warns that work remains local while the central is offline and exposes pending conflicts', async () => {
    renderPage(<Clientes />, createAdapter({
      status: syncStatus({ estado: 'offline', pendientes: 3, conflictos: 1 }),
    }))

    const status = await screen.findByRole('status', { name: /estado de sincronización/i })
    expect(await within(status).findByText(/sin conexión a central/i)).toBeVisible()
    expect(within(status).getByText(/3 cambios pendientes/i)).toBeVisible()
    expect(within(status).getByText(/1 conflicto/i)).toBeVisible()
    expect(within(status).getByText(/puedes seguir trabajando/i)).toBeVisible()
  })
})

describe('Clientes pagination, privacy and best buyers', () => {
  it('loads later directory pages from the server and resets pagination when searching', async () => {
    const requests = []
    const extraClients = Array.from({ length: 60 }, (_, index) => ({
      id: `cliente-${index + 1}`,
      nombre: `Cliente ${String(index + 1).padStart(2, '0')}`,
      telefono: null,
      correo: null,
      activo: true,
    }))
    renderPage(<Clientes />, createAdapter({ requests, extraClients }))
    const detail = await openClient()
    const directory = screen.getByRole('list', { name: 'Directorio de clientes' })
    expect(within(directory).getAllByRole('button')).toHaveLength(25)
    expect(directory).toHaveClass('client-directory-list')
    expect(screen.queryByRole('button', { name: 'Cliente 60' })).not.toBeInTheDocument()

    const pagination = screen.getByRole('navigation', { name: 'Paginación del directorio' })
    fireEvent.click(within(pagination).getByRole('button', { name: 'Siguiente' }))
    expect(await screen.findByRole('button', { name: 'Cliente 25' })).toBeVisible()
    expect(pagination).toHaveTextContent('26–50 de 61 clientes · Página 2 de 3')
    expect(detail).toBeVisible()
    expect(requests.some((request) => request.url === '/api/clientes' && request.params?.pagina === 2 && request.params?.limite === 25)).toBe(true)

    fireEvent.change(screen.getByRole('textbox', { name: 'Buscar clientes' }), { target: { value: 'Cliente 60' } })
    expect(await screen.findByRole('button', { name: 'Cliente 60' })).toBeVisible()
    expect(pagination).toHaveTextContent('1–1 de 1 clientes · Página 1 de 1')
    expect(within(pagination).getByRole('button', { name: 'Siguiente' })).toBeDisabled()
    expect(requests.some((request) => request.url === '/api/clientes' && request.params?.buscar === 'Cliente 60' && request.params?.pagina === 1)).toBe(true)
  })

  it('shows the audit panel and purchase metrics to administrators', async () => {
    renderPage(<Clientes />, createAdapter())
    const detail = await openClient()

    expect(within(detail).getByText('Registrado originalmente en')).toBeVisible()
    expect(within(detail).getByText('Sucursal de origen')).toBeVisible()
    expect(within(detail).getByText('Registrado por')).toBeVisible()
    expect(within(detail).getByText('Administrador original')).toBeVisible()
    expect(within(detail).getByText('Fecha de alta')).toBeVisible()
    expect(within(detail).getByText('Última actualización')).toBeVisible()
    expect(within(detail).getByText('Total comprado')).toBeVisible()
    expect(within(detail).getByText('Ticket promedio')).toBeVisible()
    expect(within(detail).getByText('Última compra')).toBeVisible()
    expect(within(detail).getByRole('heading', { name: 'Compras' })).toBeVisible()
  })

  it('keeps employee contact editing and sales available without audit data, metrics or purchase requests', async () => {
    const requests = []
    renderPage(<Clientes />, createAdapter({ requests }), { role: 'empleado' })
    const detail = await openClient()

    for (const label of ['Registrado originalmente en', 'Registrado por', 'Fecha de alta', 'Última actualización', 'Total comprado', 'Ticket promedio', 'Última compra']) {
      expect(within(detail).queryByText(label)).not.toBeInTheDocument()
    }
    expect(within(detail).queryByRole('heading', { name: 'Compras' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Mejores compradores' })).not.toBeInTheDocument()
    expect(within(detail).queryByRole('button', { name: 'Eliminar cliente' })).not.toBeInTheDocument()
    expect(within(detail).getByRole('button', { name: /editar cliente/i })).toBeEnabled()
    fireEvent.click(within(detail).getByRole('button', { name: /registrar venta/i }))
    const saleForm = screen.getByRole('form', { name: /registrar venta/i })
    fireEvent.change(within(saleForm).getByLabelText('Folio del ticket'), { target: { value: 'T-120' } })
    fireEvent.change(within(saleForm).getByLabelText(/^total/i), { target: { value: '120' } })
    fireEvent.click(within(saleForm).getByRole('button', { name: /guardar y continuar/i }))
    await waitFor(() => expect(screen.getByLabelText('Total de la venta')).toHaveValue(null))

    expect(requests.some((request) => request.method === 'post' && request.url === `/api/clientes/${CLIENT_ID}/compras`)).toBe(true)
    expect(requests.some((request) => request.method === 'get' && request.url?.endsWith('/compras'))).toBe(false)
    expect(requests.some((request) => request.url === '/api/clientes/ranking')).toBe(false)
    expect(requests.some((request) => request.method === 'delete')).toBe(false)
  })

  it('fetches employee records afresh after an administrator used the same persistent cache', async () => {
    const requests = []
    const adapter = createAdapter({ requests })
    const cache = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 60_000 } } })
    const administrator = renderPage(<Clientes />, adapter, { cache })
    await openClient()
    administrator.unmount()
    const beforeEmployee = requests.length

    renderPage(<Clientes />, adapter, { role: 'empleado', cache })
    const detail = await openClient()
    const employeeRequests = requests.slice(beforeEmployee)

    expect(employeeRequests.some((request) => request.url === '/api/clientes')).toBe(true)
    expect(employeeRequests.some((request) => request.url === `/api/clientes/${CLIENT_ID}`)).toBe(true)
    expect(employeeRequests.some((request) => request.url?.endsWith('/compras'))).toBe(false)
    expect(within(detail).queryByText('Administrador original')).not.toBeInTheDocument()
    expect(within(detail).queryByText('Total comprado')).not.toBeInTheDocument()
  })

  it('loads best buyers only when opened, paginates their full ranking and opens their customer record', async () => {
    const requests = []
    const secondClient = {
      id: SECOND_CLIENT_ID,
      nombre: 'Beatriz Ruiz',
      telefono: '555-0200',
      activo: true,
      estadisticas: { totalCompras: 4, totalGastado: 4200, ticketPromedio: 1050, ultimaCompra: '2026-08-15T12:00:00.000Z' },
    }
    const rankingClients = [secondClient, ...Array.from({ length: 29 }, (_, index) => ({
      id: `comprador-${index + 1}`,
      nombre: `Comprador ${String(index + 1).padStart(2, '0')}`,
      activo: true,
      estadisticas: { totalCompras: 2, totalGastado: 4000 - index * 100, ticketPromedio: 2000 - index * 50, ultimaCompra: '2026-08-15T12:00:00.000Z' },
    }))]
    renderPage(<Clientes />, createAdapter({ requests, extraClients: [secondClient], rankingClients }))
    await screen.findByRole('button', { name: 'Ana López' })
    expect(requests.some((request) => request.url === '/api/clientes/ranking')).toBe(false)

    fireEvent.click(screen.getByRole('button', { name: 'Mejores compradores' }))
    const ranking = await screen.findByRole('list', { name: 'Clientes con mayor compra' })
    const firstBuyer = within(ranking).getByRole('button', { name: 'Beatriz Ruiz' })
    expect(within(firstBuyer).getByText('$4,200.00')).toBeVisible()
    expect(within(firstBuyer).getByText(/Promedio.*1,050/)).toBeVisible()
    expect(within(firstBuyer).getByText(/4 compras/)).toBeVisible()
    expect(within(ranking).getAllByRole('button')[0]).toBe(firstBuyer)
    const pagination = screen.getByRole('navigation', { name: 'Paginación de mejores compradores' })
    fireEvent.click(within(pagination).getByRole('button', { name: 'Siguiente' }))
    expect(await screen.findByRole('button', { name: 'Comprador 25' })).toBeVisible()
    expect(pagination).toHaveTextContent('26–30 de 30 clientes')
    expect(pagination).toHaveTextContent('Página 2 de 2')
    expect(requests.some((request) => request.url === '/api/clientes/ranking' && request.params?.pagina === 2 && request.params?.limite === 25)).toBe(true)

    fireEvent.change(screen.getByRole('textbox', { name: 'Buscar mejores compradores' }), { target: { value: 'Beatriz' } })
    expect(await screen.findByRole('button', { name: 'Beatriz Ruiz' })).toBeVisible()
    await waitFor(() => expect(pagination).toHaveTextContent('1–1 de 1 clientes'))
    expect(pagination).toHaveTextContent('Página 1 de 1')
    expect(requests.some((request) => request.url === '/api/clientes/ranking' && request.params?.buscar === 'Beatriz' && request.params?.pagina === 1)).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Beatriz Ruiz' }))
    const detail = await screen.findByRole('region', { name: 'Ficha de Beatriz Ruiz' })
    expect(within(detail).getByRole('heading', { name: 'Beatriz Ruiz' })).toHaveFocus()
    expect(screen.getByRole('dialog', { name: 'Mejores compradores' })).toContainElement(detail)
  })

  it('reports an unavailable ranking and lets an administrator retry it', async () => {
    renderPage(<Clientes />, createAdapter({ rankingError: true }))
    await screen.findByRole('button', { name: 'Ana López' })
    fireEvent.click(screen.getByRole('button', { name: 'Mejores compradores' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('Ranking local no disponible')
    expect(screen.getByRole('button', { name: 'Reintentar mejores compradores' })).toBeEnabled()
    expect(screen.queryByText('No se encontraron clientes con compras.')).not.toBeInTheDocument()
  })
})

describe('Client duplicate deletion and correction', () => {
  it('removes a confirmed duplicate from directory and ranking and clears its selection and all scoped record caches', async () => {
    const requests = []
    const cache = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
    const rankingClients = [{
      id: CLIENT_ID,
      nombre: 'Ana López',
      activo: true,
      estadisticas: { totalCompras: 1, totalGastado: 120, ticketPromedio: 120, ultimaCompra: '2026-08-15T12:00:00.000Z' },
    }]
    renderPage(<Clientes />, createAdapter({ requests, rankingClients }), { cache })
    const detail = await openClient()
    fireEvent.click(screen.getByRole('button', { name: 'Mejores compradores' }))
    await screen.findByRole('list', { name: 'Clientes con mayor compra' })
    fireEvent.keyDown(screen.getByRole('dialog', { name: 'Mejores compradores' }), { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Mejores compradores' })).not.toBeInTheDocument())
    fireEvent.click(within(detail).getByRole('button', { name: 'Editar cliente' }))
    expect(screen.getByRole('form', { name: 'Editar cliente' })).toBeVisible()
    fireEvent.keyDown(screen.getByRole('dialog', { name: 'Editar cliente' }), { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Editar cliente' })).not.toBeInTheDocument())
    cache.setQueryData(['cliente', CLIENT_ID, 'otro:admin'], { id: CLIENT_ID, nombre: 'Ana López' })
    cache.setQueryData(['cliente-compras', CLIENT_ID, 'otro:admin'], [{ id: 'retained-purchase' }])

    fireEvent.click(within(detail).getByRole('button', { name: 'Eliminar cliente' }))

    expect(window.confirm).toHaveBeenCalledWith('¿Eliminar a Ana López? Dejará de aparecer en el directorio y en Mejores compradores. Sus compras se conservarán.')
    expect(await screen.findByText('Busca un cliente para comenzar')).toBeVisible()
    expect(screen.queryByRole('form', { name: 'Editar cliente' })).not.toBeInTheDocument()
    await waitFor(() => {
      expect(cache.getQueriesData({ queryKey: ['cliente', CLIENT_ID] })).toHaveLength(0)
      expect(cache.getQueriesData({ queryKey: ['cliente-compras', CLIENT_ID] })).toHaveLength(0)
    })
    expect(await screen.findByText('No se encontraron clientes.')).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: 'Mejores compradores' }))
    expect(await screen.findByText('No hay clientes con compras en este periodo.')).toBeVisible()
    expect(requests.filter((request) => request.method === 'delete' && request.url === `/api/clientes/${CLIENT_ID}`)).toHaveLength(1)
  })

  it('keeps a client selected and sends no deletion when confirmation is cancelled', async () => {
    const requests = []
    window.confirm.mockReturnValue(false)
    renderPage(<Clientes />, createAdapter({ requests }))
    const detail = await openClient()

    fireEvent.click(within(detail).getByRole('button', { name: 'Eliminar cliente' }))

    expect(detail).toBeVisible()
    expect(screen.getByRole('button', { name: 'Ana López' })).toBeVisible()
    expect(requests.some((request) => request.method === 'delete')).toBe(false)
  })

  it('aborts older detail and history requests so late responses cannot restore a deleted record', async () => {
    let finishRequests
    const gate = new Promise((resolve) => { finishRequests = resolve })
    const cache = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
    const adapter = createAdapter()
    let detailRequests = 0
    let detailSignal
    let historySignal
    const delayedAdapter = async (config) => {
      if (config.url === `/api/clientes/${CLIENT_ID}` && config.method === 'get') {
        detailRequests += 1
        if (detailRequests > 1) {
          detailSignal = config.signal
          await gate
        }
      }
      if (config.url === `/api/clientes/${CLIENT_ID}/compras` && config.method === 'get') {
        historySignal = config.signal
        await gate
      }
      return adapter(config)
    }
    renderPage(<Clientes />, delayedAdapter, { cache })
    const detail = await openClient()
    const backgroundDetail = cache.refetchQueries({ queryKey: ['cliente', CLIENT_ID] })
    await waitFor(() => expect(detailSignal).toBeDefined())
    fireEvent.click(within(detail).getByRole('button', { name: 'Eliminar cliente' }))

    await screen.findByText('Busca un cliente para comenzar')
    await waitFor(() => {
      expect(detailSignal.aborted).toBe(true)
      expect(historySignal.aborted).toBe(true)
    })
    finishRequests()
    await backgroundDetail
    await waitFor(() => {
      expect(cache.getQueriesData({ queryKey: ['cliente', CLIENT_ID] })).toHaveLength(0)
      expect(cache.getQueriesData({ queryKey: ['cliente-compras', CLIENT_ID] })).toHaveLength(0)
      expect(screen.queryByRole('region', { name: 'Ficha de Ana López' })).not.toBeInTheDocument()
    })
  })

  it('preserves the record and selection on a deletion error and offers the action again', async () => {
    renderPage(<Clientes />, createAdapter({ deleteError: true }))
    const detail = await openClient()

    fireEvent.click(within(detail).getByRole('button', { name: 'Eliminar cliente' }))

    expect(await within(detail).findByRole('alert')).toHaveTextContent('No se pudo eliminar el cliente duplicado')
    expect(detail).toBeVisible()
    expect(screen.getByRole('button', { name: 'Ana López' })).toBeVisible()
    expect(within(detail).getByRole('button', { name: 'Eliminar cliente' })).toBeEnabled()
  })

  it('disables conflicting actions during deletion and keeps a different selection and edit form after it finishes', async () => {
    let finishDeletion
    const gate = new Promise((resolve) => { finishDeletion = resolve })
    renderPage(<Clientes />, createAdapter({
      beforeDelete: () => gate,
      extraClients: [{ id: SECOND_CLIENT_ID, nombre: 'Beatriz Ruiz', telefono: '555-0200', correo: null, notas: null, activo: true, version: 1 }],
    }))
    const detail = await openClient()
    fireEvent.click(within(detail).getByRole('button', { name: 'Eliminar cliente' }))
    expect(await within(detail).findByRole('button', { name: 'Eliminando cliente…' })).toBeDisabled()
    expect(within(detail).getByRole('button', { name: 'Editar cliente' })).toBeDisabled()
    expect(within(detail).getByRole('button', { name: 'Registrar venta' })).toBeDisabled()
    expect(within(detail).getByRole('button', { name: 'Desactivar cliente' })).toBeDisabled()

    fireEvent.click(screen.getByRole('button', { name: 'Beatriz Ruiz' }))
    const otherDetail = await screen.findByRole('region', { name: 'Ficha de Beatriz Ruiz' })
    await openManagement(otherDetail)
    fireEvent.click(within(otherDetail).getByRole('button', { name: 'Editar cliente' }))
    finishDeletion()

    await waitFor(() => expect(screen.queryByRole('button', { name: 'Ana López' })).not.toBeInTheDocument())
    expect(otherDetail).toBeVisible()
    expect(screen.getByRole('form', { name: 'Editar cliente' })).toBeVisible()
    expect(screen.getByRole('textbox', { name: 'Nombre' })).toHaveValue('Beatriz Ruiz')
  })

  it('corrects inactive client details while preserving inactive status and allowing administrators to delete it', async () => {
    const requests = []
    renderPage(<Clientes />, createAdapter({ requests, clientOverrides: { activo: false } }))
    const detail = await openClient()
    expect(within(detail).getByRole('button', { name: 'Eliminar cliente' })).toBeEnabled()
    expect(within(detail).getByRole('button', { name: 'Registrar venta' })).toBeDisabled()
    fireEvent.click(within(detail).getByRole('button', { name: 'Editar cliente' }))
    const form = screen.getByRole('form', { name: 'Editar cliente' })
    expect(within(form).getByLabelText('Nombre')).toHaveValue('Ana López')
    expect(within(form).getByLabelText('Teléfono')).toHaveValue('555-0100')
    expect(within(form).getByLabelText('Correo')).toHaveValue('ana@example.com')
    expect(within(form).getByLabelText('Notas')).toHaveValue('Prefiere factura impresa')
    fireEvent.change(within(form).getByLabelText('Nombre'), { target: { value: 'Ana López corregida' } })
    fireEvent.change(within(form).getByLabelText('Teléfono'), { target: { value: '555-0199' } })
    fireEvent.change(within(form).getByLabelText('Correo'), { target: { value: 'ana.correcta@example.com' } })
    fireEvent.change(within(form).getByLabelText('Notas'), { target: { value: 'Datos corregidos' } })
    fireEvent.click(within(form).getByRole('button', { name: 'Guardar cambios' }))

    const corrected = await screen.findByRole('region', { name: 'Ficha de Ana López corregida' })
    expect(within(corrected).getByText('Cliente inactivo')).toBeVisible()
    expect(within(corrected).getByRole('button', { name: 'Registrar venta' })).toBeDisabled()
    expect(bodyOf(requests.find((request) => request.url === `/api/clientes/${CLIENT_ID}` && request.method === 'put'))).toEqual({
      nombre: 'Ana López corregida', telefono: '555-0199', correo: 'ana.correcta@example.com', notas: 'Datos corregidos',
    })
  })
})

describe('Clientes keyboard workflow and modal focus', () => {
  it('focuses directory search only on module entry and keeps the users focus during a refresh', async () => {
    const cache = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    renderPage(<Clientes />, createAdapter(), { cache })
    const search = screen.getByRole('textbox', { name: 'Buscar clientes' })
    expect(search).toHaveFocus()
    await screen.findByRole('button', { name: 'Ana López' })
    const create = screen.getByRole('button', { name: 'Nuevo cliente' })
    create.focus()
    await cache.invalidateQueries({ queryKey: ['clientes'] })
    expect(create).toHaveFocus()

    fireEvent.keyDown(create, { key: 'k', ctrlKey: true })
    expect(search).toHaveFocus()
    create.focus()
    fireEvent.keyDown(create, { key: '/' })
    expect(search).toHaveFocus()
    expect(fireEvent.keyDown(search, { key: '/' })).toBe(true)
    expect(fireEvent.keyDown(search, { key: 'm' })).toBe(true)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('debounces rapid searches, disables old matches and clears with Escape or the clear button', async () => {
    const requests = []
    renderPage(<Clientes />, createAdapter({ requests, extraClients: [{ id: SECOND_CLIENT_ID, nombre: 'Beatriz Ruiz', activo: true }] }))
    const oldClient = await screen.findByRole('button', { name: 'Ana López' })
    const search = screen.getByRole('textbox', { name: 'Buscar clientes' })
    fireEvent.change(search, { target: { value: 'B' } })
    fireEvent.change(search, { target: { value: 'Beat' } })
    fireEvent.change(search, { target: { value: 'Beatriz' } })
    expect(screen.getByRole('textbox', { name: 'Buscar clientes' })).toBe(search)
    expect(oldClient).toBeDisabled()
    expect(screen.getByRole('status', { name: 'Resultados del directorio' })).toHaveTextContent('Buscando clientes…')
    expect(requests.some((request) => request.params?.buscar)).toBe(false)
    fireEvent.click(oldClient)
    fireEvent.keyDown(search, { key: 'ArrowDown' })
    expect(search).toHaveFocus()
    expect(screen.queryByRole('region', { name: 'Ficha de Ana López' })).not.toBeInTheDocument()
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Ana López' })).not.toBeInTheDocument())
    await waitFor(() => expect(screen.getByRole('button', { name: 'Beatriz Ruiz' })).toBeEnabled())
    expect(requests.filter((request) => request.url === '/api/clientes' && request.params?.buscar).map((request) => request.params.buscar)).toEqual(['Beatriz'])
    expect(requests.find((request) => request.params?.buscar === 'Beatriz').signal).toBeInstanceOf(AbortSignal)

    fireEvent.keyDown(search, { key: 'Escape' })
    expect(search).toHaveValue('')
    expect(search).toHaveFocus()
    await screen.findByRole('button', { name: 'Ana López' })
    fireEvent.change(search, { target: { value: 'Ana' } })
    fireEvent.click(screen.getByRole('button', { name: 'Limpiar búsqueda de clientes' }))
    expect(search).toHaveValue('')
    expect(search).toHaveFocus()
  })

  it('uses one directory Tab stop, arrows to navigate and Enter to focus a loaded customer record', async () => {
    renderPage(<Clientes />, createAdapter({ extraClients: [{ id: SECOND_CLIENT_ID, nombre: 'Beatriz Ruiz', activo: true }] }))
    const first = await screen.findByRole('button', { name: 'Ana López' })
    const second = screen.getByRole('button', { name: 'Beatriz Ruiz' })
    const search = screen.getByRole('textbox', { name: 'Buscar clientes' })
    expect(first).toHaveAttribute('tabindex', '0')
    expect(second).toHaveAttribute('tabindex', '-1')
    fireEvent.keyDown(search, { key: 'ArrowDown' })
    expect(first).toHaveFocus()
    fireEvent.keyDown(first, { key: 'ArrowDown' })
    expect(second).toHaveFocus()
    expect(first).toHaveAttribute('tabindex', '-1')
    expect(second).toHaveAttribute('tabindex', '0')
    fireEvent.keyDown(second, { key: 'Home' })
    expect(first).toHaveFocus()
    fireEvent.keyDown(first, { key: 'End' })
    expect(second).toHaveFocus()
    fireEvent.keyDown(second, { key: 'Enter' })
    const detail = await screen.findByRole('region', { name: 'Ficha de Beatriz Ruiz' })
    expect(within(detail).getByLabelText('Folio del ticket')).toHaveFocus()
    fireEvent.keyDown(detail, { key: 'k', metaKey: true })
    expect(search).toHaveFocus()
  })

  it('opens the matching customer with Enter directly from search after debounce and blocks stale matches while waiting', async () => {
    renderPage(<Clientes />, createAdapter({ extraClients: [{ id: SECOND_CLIENT_ID, nombre: 'Beatriz Ruiz', activo: true }] }))
    await screen.findByRole('button', { name: 'Ana López' })
    const search = screen.getByRole('textbox', { name: 'Buscar clientes' })
    fireEvent.change(search, { target: { value: 'Beatriz' } })
    fireEvent.keyDown(search, { key: 'Enter' })
    expect(screen.queryByRole('region', { name: 'Ficha de Ana López' })).not.toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Ficha de Beatriz Ruiz' })).not.toBeInTheDocument()
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Ana López' })).not.toBeInTheDocument())
    await waitFor(() => expect(screen.getByRole('button', { name: 'Beatriz Ruiz' })).toBeEnabled())
    fireEvent.keyDown(search, { key: 'Enter' })
    const detail = await screen.findByRole('region', { name: 'Ficha de Beatriz Ruiz' })
    expect(within(detail).getByLabelText('Folio del ticket')).toHaveFocus()
  })

  it('returns keyboard focus to search when a selected record is no longer available', async () => {
    const adapter = createAdapter()
    renderPage(<Clientes />, async (config) => {
      if (config.url === `/api/clientes/${CLIENT_ID}` && config.method === 'get') {
        const error = new Error('Este cliente ya fue eliminado')
        error.response = { status: 404, data: { error: error.message } }
        throw error
      }
      return adapter(config)
    })
    await screen.findByRole('button', { name: 'Ana López' })
    const search = screen.getByRole('textbox', { name: 'Buscar clientes' })
    fireEvent.keyDown(search, { key: 'ArrowDown' })
    fireEvent.keyDown(screen.getByRole('button', { name: 'Ana López' }), { key: 'Enter' })
    expect(await screen.findByText('Este cliente ya fue eliminado')).toBeVisible()
    expect(search).toHaveFocus()
  })

  it('opens a focused form with Alt N, protects it from page shortcuts and restores the trigger with Escape', async () => {
    renderPage(<Clientes />, createAdapter())
    await screen.findByRole('button', { name: 'Ana López' })
    const search = screen.getByRole('textbox', { name: 'Buscar clientes' })
    fireEvent.keyDown(search, { key: 'n', altKey: true })
    const dialog = screen.getByRole('dialog', { name: 'Nuevo cliente' })
    const name = within(dialog).getByRole('textbox', { name: 'Nombre' })
    expect(name).toHaveFocus()
    fireEvent.keyDown(name, { key: 'k', ctrlKey: true })
    fireEvent.keyDown(name, { key: 'm', altKey: true })
    expect(name).toHaveFocus()
    expect(screen.queryByRole('dialog', { name: 'Mejores compradores' })).not.toBeInTheDocument()
    expect(fireEvent.keyDown(name, { key: '/' })).toBe(true)
    fireEvent.keyDown(name, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Nuevo cliente' })).not.toBeInTheDocument())
    expect(search).toHaveFocus()

    const create = screen.getByRole('button', { name: 'Nuevo cliente' })
    create.focus()
    fireEvent.click(create)
    fireEvent.keyDown(screen.getByRole('dialog', { name: 'Nuevo cliente' }), { key: 'Escape' })
    await waitFor(() => expect(create).toHaveFocus())
  })

  it('submits valid forms with Ctrl Enter and keeps regular text entry separate from page shortcuts', async () => {
    const requests = []
    renderPage(<Clientes />, createAdapter({ requests }))
    await screen.findByRole('button', { name: 'Ana López' })
    fireEvent.click(screen.getByRole('button', { name: 'Nuevo cliente' }))
    const form = screen.getByRole('form', { name: 'Nuevo cliente' })
    const name = within(form).getByLabelText('Nombre')
    fireEvent.keyDown(name, { key: 'Enter', ctrlKey: true })
    expect(requests.some((request) => request.method === 'post' && request.url === '/api/clientes')).toBe(false)
    fireEvent.change(name, { target: { value: 'Beatriz Ruiz' } })
    const notes = within(form).getByLabelText('Notas')
    expect(fireEvent.keyDown(notes, { key: 'Enter' })).toBe(true)
    expect(requests.some((request) => request.method === 'post' && request.url === '/api/clientes')).toBe(false)
    fireEvent.keyDown(notes, { key: 'Enter', ctrlKey: true })
    expect(await screen.findByRole('region', { name: 'Ficha de Beatriz Ruiz' })).toBeVisible()
    expect(screen.queryByRole('dialog', { name: 'Nuevo cliente' })).not.toBeInTheDocument()
    expect(requests.filter((request) => request.method === 'post' && request.url === '/api/clientes')).toHaveLength(1)
  })

  it('does not navigate back to a saved customer after its pending form was closed and another customer selected', async () => {
    let finishSave
    const gate = new Promise((resolve) => { finishSave = resolve })
    const adapter = createAdapter({ extraClients: [{ id: SECOND_CLIENT_ID, nombre: 'Beatriz Ruiz', activo: true }] })
    renderPage(<Clientes />, async (config) => {
      if (config.url === `/api/clientes/${CLIENT_ID}` && config.method === 'put') await gate
      return adapter(config)
    })
    const detail = await openClient()
    fireEvent.click(within(detail).getByRole('button', { name: 'Editar cliente' }))
    const form = screen.getByRole('form', { name: 'Editar cliente' })
    fireEvent.change(within(form).getByLabelText('Nombre'), { target: { value: 'Ana corregida' } })
    fireEvent.keyDown(form, { key: 'Enter', ctrlKey: true })
    expect(await within(form).findByRole('button', { name: 'Guardando…' })).toBeDisabled()
    fireEvent.keyDown(form, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Editar cliente' })).not.toBeInTheDocument())
    fireEvent.click(screen.getByRole('button', { name: 'Beatriz Ruiz' }))
    const otherDetail = await screen.findByRole('region', { name: 'Ficha de Beatriz Ruiz' })
    finishSave()
    await screen.findByRole('button', { name: 'Ana corregida' })
    expect(otherDetail).toBeVisible()
    expect(screen.queryByRole('region', { name: 'Ficha de Ana corregida' })).not.toBeInTheDocument()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('opens the admin ranking with Alt M and keeps Ctrl K inside it until Escape restores its trigger', async () => {
    renderPage(<Clientes />, createAdapter())
    await screen.findByRole('button', { name: 'Ana López' })
    const search = screen.getByRole('textbox', { name: 'Buscar clientes' })
    fireEvent.keyDown(search, { key: 'm', altKey: true })
    const dialog = screen.getByRole('dialog', { name: 'Mejores compradores' })
    const rankingSearch = within(dialog).getByRole('textbox', { name: 'Buscar mejores compradores' })
    expect(rankingSearch).toHaveFocus()
    fireEvent.keyDown(rankingSearch, { key: 'k', ctrlKey: true })
    expect(rankingSearch).toHaveFocus()
    fireEvent.keyDown(rankingSearch, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(screen.getByRole('button', { name: 'Mejores compradores' })).toHaveFocus()
  })

  it('keeps employee keyboard creation available while Alt M has no admin action', async () => {
    const requests = []
    renderPage(<Clientes />, createAdapter({ requests }), { role: 'empleado' })
    await screen.findByRole('button', { name: 'Ana López' })
    const search = screen.getByRole('textbox', { name: 'Buscar clientes' })
    fireEvent.keyDown(search, { key: 'm', altKey: true })
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(requests.some((request) => request.url === '/api/clientes/ranking')).toBe(false)
    fireEvent.keyDown(search, { key: 'n', altKey: true })
    expect(screen.getByRole('dialog', { name: 'Nuevo cliente' })).toBeVisible()
    expect(screen.getByRole('textbox', { name: 'Nombre' })).toHaveFocus()
  })

  it('focuses the ticket folio first, validates Ctrl Enter and prevents a repeated submit while saving', async () => {
    let finishSale
    const gate = new Promise((resolve) => { finishSale = resolve })
    const posts = []
    const adapter = createAdapter()
    renderPage(<Clientes />, async (config) => {
      if (config.url === `/api/clientes/${CLIENT_ID}/compras` && config.method === 'post') {
        posts.push(config)
        await gate
      }
      return adapter(config)
    }, { role: 'empleado' })
    const detail = await openClient()
    const trigger = within(detail).getByRole('button', { name: 'Registrar venta' })
    fireEvent.click(trigger)
    const form = screen.getByRole('form', { name: 'Registrar venta' })
    const total = within(form).getByLabelText('Total de la venta')
    expect(within(form).getByLabelText('Folio del ticket')).toHaveFocus()
    fireEvent.keyDown(total, { key: 'Enter', ctrlKey: true })
    expect(posts).toHaveLength(0)
    fireEvent.change(total, { target: { value: '75' } })
    fireEvent.keyDown(total, { key: 'Enter', metaKey: true })
    expect(posts).toHaveLength(0)
    const folio = within(form).getByLabelText('Folio del ticket')
    fireEvent.change(folio, { target: { value: 'T-75' } })
    fireEvent.keyDown(folio, { key: 'Enter' })
    expect(total).toHaveFocus()
    fireEvent.keyDown(total, { key: 'Enter', metaKey: true })
    expect(await within(form).findByRole('button', { name: 'Guardando…' })).toBeDisabled()
    fireEvent.keyDown(total, { key: 'Enter', ctrlKey: true })
    expect(posts).toHaveLength(1)
    expect(bodyOf(posts[0])).toEqual({ folio_ticket: 'T-75', total: 75 })
    finishSale()
    await waitFor(() => expect(total).toHaveValue(null))
    expect(folio).toHaveFocus()
  })

  it('clears capture without closing it and keeps another clients focus when a pending sale finishes', async () => {
    let finishSale
    const gate = new Promise((resolve) => { finishSale = resolve })
    const cache = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const adapter = createAdapter({ extraClients: [{ id: SECOND_CLIENT_ID, nombre: 'Beatriz Ruiz', activo: true }] })
    renderPage(<Clientes />, async (config) => {
      if (config.url === `/api/clientes/${CLIENT_ID}/compras` && config.method === 'post') await gate
      return adapter(config)
    }, { cache })
    const detail = await openClient()
    const trigger = within(detail).getByRole('button', { name: 'Registrar venta' })
    fireEvent.click(trigger)
    fireEvent.click(within(screen.getByRole('form', { name: 'Registrar venta' })).getByRole('button', { name: 'Limpiar captura' }))
    expect(screen.getByLabelText('Folio del ticket')).toHaveFocus()
    fireEvent.click(trigger)
    const form = screen.getByRole('form', { name: 'Registrar venta' })
    fireEvent.change(within(form).getByLabelText('Folio del ticket'), { target: { value: 'T-25' } })
    fireEvent.change(within(form).getByLabelText('Total de la venta'), { target: { value: '25' } })
    fireEvent.keyDown(form, { key: 'Enter', ctrlKey: true })
    await within(form).findByRole('button', { name: 'Guardando…' })
    fireEvent.click(screen.getByRole('button', { name: 'Beatriz Ruiz' }))
    const otherDetail = await screen.findByRole('region', { name: 'Ficha de Beatriz Ruiz' })
    await openManagement(otherDetail)
    const edit = within(otherDetail).getByRole('button', { name: 'Editar cliente' })
    edit.focus()
    finishSale()
    await waitFor(() => expect(cache.getMutationCache().getAll().some((mutation) => mutation.state.status === 'success')).toBe(true))
    expect(trigger.isConnected).toBe(false)
    expect(edit).toHaveFocus()
    expect(screen.getByRole('form', { name: 'Registrar venta' })).toBeVisible()
    expect(screen.getByLabelText('Total de la venta')).toHaveValue(null)
  })
})

describe('Configuración LAN de clientes', () => {
  it('initializes a fresh installation with an explicit role and visible name', async () => {
    const requests = []
    renderPage(<ClientesConfiguracion />, createAdapter({ statusError: true, requests }))

    await screen.findByRole('alert')
    const name = screen.getByLabelText(/^nombre visible$/i)
    fireEvent.click(screen.getByRole('button', { name: /esta será la central/i }))
    fireEvent.change(name, { target: { value: 'Matriz' } })
    fireEvent.click(screen.getByRole('button', { name: /guardar instalación/i }))

    await screen.findByDisplayValue('Matriz')
    const configuration = requests.find((request) => request.url === '/api/clientes-sync/configuracion')
    expect(bodyOf(configuration)).toEqual({ rol_nodo: 'central', nombre: 'Matriz' })
  })

  it('connects to the selected central through the same-origin local API without asking for a manual IP', async () => {
    const requests = []
    renderPage(<ClientesConfiguracion />, createAdapter({
      requests,
      status: syncStatus({
        centralVinculada: false,
        centralFingerprint: null,
        estado: 'sin-vincular',
        centralesDetectadas: [{
          name: 'Central Matriz',
          fingerprint: 'a'.repeat(64),
          seenAt: '2026-08-18T12:00:00.000Z',
        }],
      }),
    }))

    expect(await screen.findByRole('heading', { name: /configuración de clientes/i })).toBeVisible()
    await screen.findByDisplayValue('Sucursal Norte')
    expect(screen.getByLabelText(/rol de esta instalación/i)).toHaveValue('sucursal')
    expect(screen.getByLabelText(/rol de esta instalación/i)).toBeDisabled()
    expect(screen.getByLabelText(/nombre visible/i)).toHaveValue('Sucursal Norte')
    expect(screen.getByLabelText(/nombre visible/i)).not.toHaveAttribute('readonly')
    expect(screen.queryByLabelText(/identificador de sucursal/i)).not.toBeInTheDocument()
    expect(screen.queryByLabelText(/dirección ip|hostname|servidor manual/i)).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('radio', { name: /Central Matriz.*disponible en tu red local/i }))
    fireEvent.change(screen.getByLabelText(/2\. código de vínculo de la central/i), { target: { value: 'codigo-firmado' } })
    fireEvent.click(screen.getByRole('button', { name: /conectar con la central seleccionada/i }))

    await waitFor(() => expect(requests.some((request) => request.url === '/api/clientes-sync/emparejar')).toBe(true))
    const pairing = requests.find((request) => request.url === '/api/clientes-sync/emparejar')
    expect(bodyOf(pairing)).toEqual({
      nombre_sucursal: 'Sucursal Norte',
      central_fingerprint: 'a'.repeat(64),
      codigo_vinculo: 'codigo-firmado',
    })
    expect(requests.every((request) => request.url.startsWith('/api/'))).toBe(true)
  })
})
