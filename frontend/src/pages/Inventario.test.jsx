import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import '@testing-library/jest-dom/vitest'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, expect, it, vi } from 'vitest'
import api from '@/lib/api'
import { clearSession, saveSession } from '@/auth/session'
import Inventario from './Inventario'

const originalAdapter = api.defaults.adapter
const clients = []
const user = { id: 7, nombre: 'María', usuario: 'maria', rol: 'empleado', permisos: ['inventario'] }
const jornada = { id: 1, nombre: 'Inventario octubre', estado: 'abierto', total: 1, contados: 0 }
const letra = { letra: 'C', total: 1, contados: 0, asignacion_id: 2, usuario_id: 7, empleado: 'María', estado: 'pendiente' }
const partida = { id: 3, clave_sicar: 'C-1', codigo_barras: '750123', descripcion: 'Cuaderno profesional', existencia: 8, diferencia: null, cantidad: null, observacion: '', version: 0, reconteo_pendiente: 0, reconteo_nota: null }
function response(config, data) { return { config, data: { success: true, data }, status: 200, statusText: 'OK', headers: {} } }
function setup(adapter, currentUser = user, path = '/inventario') {
  saveSession({ token: 'test', user: currentUser })
  api.defaults.adapter = adapter
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  clients.push(client)
  render(<QueryClientProvider client={client}><MemoryRouter initialEntries={[path]}><Routes><Route path="/inventario/:section?" element={<Inventario />} /></Routes></MemoryRouter></QueryClientProvider>)
}
function apiFor(requests, options = {}) {
  let item = { ...partida, ...options.item }
  let failures = options.failures || 0
  return async (config) => {
    requests.push(config)
    if (config.method === 'put') {
      if (failures-- > 0) throw { response: { status: 503, data: { error: 'No hay conexión. Intenta de nuevo.' } } }
      const input = JSON.parse(config.data)
      if (options.save) { const result = await options.save(config, input); item = { ...item, ...result.data.data }; return result }
      item = { ...item, ...input, cantidad: Number(input.cantidad), version: Number(item.version) + 1, reconteo_pendiente: 0, reconteo_nota: null }
      return response(config, { ...item, movimientoId: 9 })
    }
    if (config.url === '/api/inventario/movimientos/9/deshacer') { item = { ...partida, version: 2 }; return response(config, item) }
    if (config.url === '/api/inventario/partidas/3/validar') { item = { ...item, validado: true }; return response(config, { id: item.id, version: item.version, validado: true }) }
    if (config.url.endsWith('/exportar')) return { config, data: new Blob(['excel'], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), status: 200, headers: {} }
    if (config.url === '/api/inventario') return response(config, [{ ...jornada, estado: options.closed ? 'cerrado' : 'abierto' }])
    if (config.url.endsWith('/resumen')) return response(config, { inventario: { ...jornada, estado: options.closed ? 'cerrado' : 'abierto' }, letras: [{ ...letra, estado: options.estado || 'pendiente', contados: item.cantidad === null ? 0 : 1 }], empleados: [{ id: 7, nombre: 'María', usuario: 'maria' }] })
    if (config.url.endsWith('/productos')) { item = { ...item, ...options.current }; return response(config, { asignacion: { ...letra, estado: options.estado || 'pendiente', id: 2, inventario_id: 1, inventario_nombre: jornada.nombre, inventario_estado: options.closed ? 'cerrado' : 'abierto', contados: item.cantidad === null ? 0 : 1 }, productos: [item], total: 1 }) }
    return response(config, {})
  }
}
async function openCard(admin = false) {
  if (admin) {
    fireEvent.click(await screen.findByRole('button', { name: 'Revisión' }))
    fireEvent.click(screen.getByText('Asignaciones de la jornada'))
    fireEvent.click(screen.getByRole('button', { name: 'Abrir letra C' }))
  }
  return screen.findByRole('article', { name: 'Cuaderno profesional' })
}
function productCard() { return within(screen.getByRole('article', { name: 'Cuaderno profesional' })) }
afterEach(() => {
  cleanup(); clients.splice(0).forEach((client) => client.clear()); clearSession(); sessionStorage.clear(); localStorage.clear()
  api.defaults.adapter = originalAdapter; vi.restoreAllMocks()
})

it('autosaves zero after typing and allows undo without revealing stock to the employee', async () => {
  const requests = []
  setup(apiFor(requests))
  const card = await openCard()
  expect(screen.queryByText('Existencia de referencia')).not.toBeInTheDocument()
  expect(within(card).queryByRole('button', { name: 'Guardar cantidad' })).not.toBeInTheDocument()
  fireEvent.change(within(card).getByLabelText('Cantidad real'), { target: { value: '0' } })
  await waitFor(() => expect(requests.filter((config) => config.method === 'put')).toHaveLength(1), { timeout: 2500 })
  await waitFor(() => expect(productCard().getByText('Guardado')).toBeVisible())
  expect(productCard().getByRole('button', { name: 'Modificar cantidad' })).toBeVisible()
  expect(JSON.parse(requests.find((config) => config.method === 'put').data)).toEqual({ cantidad: '0', observacion: '', version: 0, operacionId: expect.any(String) })
  fireEvent.click(screen.getByRole('button', { name: 'Deshacer último guardado' }))
  await screen.findByText('Se deshizo el último guardado.')
  expect(productCard().getByLabelText('Cantidad real')).toHaveValue('')
})

it('keeps new typing while a request is in flight and sends it with the returned version', async () => {
  const requests = []
  let resolveFirst
  let saves = 0
  setup(apiFor(requests, { save: (config, input) => {
    saves += 1
    if (saves === 1) return new Promise((resolve) => { resolveFirst = () => resolve(response(config, { ...partida, cantidad: 2, version: 1, movimientoId: 8 })) })
    return response(config, { ...partida, cantidad: Number(input.cantidad), version: 2, movimientoId: 9 })
  } }))
  const card = await openCard()
  const field = within(card).getByLabelText('Cantidad real')
  fireEvent.change(field, { target: { value: '2' } }); fireEvent.blur(field)
  await waitFor(() => expect(saves).toBe(1))
  expect(field).toBeEnabled()
  fireEvent.change(field, { target: { value: '23' } }); fireEvent.blur(field)
  resolveFirst()
  await waitFor(() => expect(saves).toBe(2), { timeout: 2500 })
  expect(JSON.parse(requests.filter((config) => config.method === 'put')[1].data)).toEqual({ cantidad: '23', observacion: '', version: 1, operacionId: expect.any(String) })
  await waitFor(() => expect(productCard().getByText('Guardado')).toBeVisible())
  fireEvent.click(productCard().getByRole('button', { name: 'Modificar cantidad' }))
  expect(productCard().getByLabelText('Cantidad real')).toHaveValue('23')
})

it('preserves failed counts on the device while allowing continued work and manual retry', async () => {
  sessionStorage.setItem('inventario-borrador:7:2', JSON.stringify({ 3: { cantidad: '99', observacion: '', version: 0 } }))
  setup(apiFor([], { failures: 1 }))
  const writes = vi.spyOn(Storage.prototype, 'setItem')
  const card = await openCard()
  expect(sessionStorage.getItem('inventario-borrador:7:2')).toBeNull()
  const field = within(card).getByLabelText('Cantidad real')
  expect(field).toHaveValue('')
  fireEvent.change(field, { target: { value: '12.5' } }); fireEvent.blur(field)
  expect(await within(card).findByRole('alert')).toHaveTextContent('No hay conexión')
  expect(field).toHaveValue('12.5')
  expect(within(card).getByText(/Guardado en este dispositivo/)).toBeVisible()
  expect(JSON.parse(localStorage.getItem('inventario-pendiente:v1:7:2'))[0].cantidad).toBe('12.5')
  fireEvent.click(within(card).getByRole('button', { name: 'Reintentar guardado' }))
  await waitFor(() => expect(productCard().getByText('Guardado')).toBeVisible())
  expect(writes).toHaveBeenCalled()
  expect(localStorage.getItem('inventario-pendiente:v1:7:2')).toBeNull()
})

it('rejects invalid precision and clears unsent memory with discard', async () => {
  const requests = []
  setup(apiFor(requests))
  const card = await openCard()
  const field = within(card).getByLabelText('Cantidad real')
  fireEvent.change(field, { target: { value: '1.123' } }); fireEvent.blur(field)
  expect(await screen.findByRole('alert')).toHaveTextContent('dos decimales')
  expect(requests.filter((config) => config.method === 'put')).toHaveLength(0)
  fireEvent.click(within(card).getByRole('button', { name: 'Descartar cambio' }))
  expect(field).toHaveValue('')
})

it('allows admin correction of approved counts and requests a product recount with confirmation alone', async () => {
  const requests = []
  setup(apiFor(requests, { estado: 'aprobada', item: { cantidad: 8 } }), { ...user, rol: 'admin' })
  const card = await openCard(true)
  const field = within(card).getByLabelText('Cantidad real')
  fireEvent.change(field, { target: { value: '7' } }); fireEvent.blur(field)
  await waitFor(() => expect(within(card).getByText('Guardado')).toBeVisible())
  fireEvent.click(within(card).getByRole('button', { name: 'Mandar a reconteo' }))
  const dialog = screen.getByRole('dialog', { name: 'Mandar producto a reconteo' })
  expect(within(dialog).queryByLabelText('Motivo del reconteo')).not.toBeInTheDocument()
  fireEvent.click(within(dialog).getByRole('button', { name: 'Confirmar reconteo' }))
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  const request = requests.find((config) => config.url === '/api/inventario/partidas/3/reconteo')
  expect(JSON.parse(request.data)).toEqual({ version: 1 })
})

it('validates the current product from a letter that is still being counted', async () => {
  const requests = []
  setup(apiFor(requests, { item: { cantidad: 7, version: 2 } }), { ...user, rol: 'admin' })
  const card = within(await openCard(true))
  fireEvent.click(card.getByRole('button', { name: 'Validar conteo' }))
  expect(await card.findByText('Conteo validado')).toBeVisible()
  const request = requests.find((config) => config.url === '/api/inventario/partidas/3/validar')
  expect(JSON.parse(request.data)).toEqual({ version: 2 })
  expect(requests.some((config) => config.url.endsWith('/revisar'))).toBe(false)
})

it('shows recount instructions prominently to the employee', async () => {
  setup(apiFor([], { item: { reconteo_pendiente: 1, reconteo_nota: 'Cuenta los paquetes cerrados' } }))
  const card = await openCard()
  expect(within(card).getByText('Volver a contar')).toBeVisible()
  expect(within(card).getByText('Cuenta los paquetes cerrados')).toBeVisible()
  expect(screen.getByRole('heading', { name: /^Volver a contar/ })).toBeVisible()
})

it('exports Excel as a blob and exposes reopen for closed inventories', async () => {
  const requests = []
  const objectUrl = vi.fn(() => 'blob:test')
  Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: objectUrl })
  Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: vi.fn() })
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
  setup(apiFor(requests, { closed: true }), { ...user, rol: 'admin' })
  fireEvent.click(await screen.findByRole('button', { name: 'Descargar Excel' }))
  await waitFor(() => expect(objectUrl).toHaveBeenCalled())
  expect(requests.find((config) => config.url.endsWith('/exportar')).responseType).toBe('blob')
  expect(click).toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Reabrir jornada' }))
  const dialog = screen.getByRole('dialog', { name: 'Reabrir jornada' })
  fireEvent.click(within(dialog).getByRole('button', { name: 'Reabrir jornada' }))
  await waitFor(() => expect(requests.some((config) => config.url.endsWith('/reabrir'))).toBe(true))
})

it('keeps submitted employee counts read-only', async () => {
  setup(apiFor([], { estado: 'en_revision' }))
  await openCard()
  expect(screen.queryByLabelText('Cantidad real')).not.toBeInTheDocument()
  expect(screen.getByText(/Conteo enviado a revisión/)).toBeVisible()
})

it('blocks browser history changes when device storage cannot protect a pending capture', async () => {
  const originalState = history.state
  history.replaceState({ idx: 4 }, '', location.href)
  const go = vi.spyOn(history, 'go').mockImplementation(() => {})
  const listener = vi.fn()
  try {
    setup(apiFor([]))
    const card = await openCard()
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('Quota exceeded') })
    const field = within(card).getByLabelText('Cantidad real')
    fireEvent.change(field, { target: { value: '1.123' } }); fireEvent.blur(field)
    const shellNavigation = new CustomEvent('app:before-navigation', { cancelable: true })
    act(() => { window.dispatchEvent(shellNavigation) })
    expect(shellNavigation.defaultPrevented).toBe(true)
    window.addEventListener('popstate', listener)
    act(() => { window.dispatchEvent(new PopStateEvent('popstate', { state: { idx: 3 } })) })
    expect(go).toHaveBeenCalledWith(1)
    expect(listener).not.toHaveBeenCalled()
    expect(screen.getByText(/Antes de salir/)).toBeVisible()
    act(() => { window.dispatchEvent(new PopStateEvent('popstate', { state: { idx: 4 } })) })
    expect(listener).not.toHaveBeenCalled()
    fireEvent.click(within(card).getByRole('button', { name: 'Descartar cambio' }))
    const allowedShellNavigation = new CustomEvent('app:before-navigation', { cancelable: true })
    act(() => { window.dispatchEvent(allowedShellNavigation) })
    expect(allowedShellNavigation.defaultPrevented).toBe(false)
    act(() => { window.dispatchEvent(new PopStateEvent('popstate', { state: { idx: 3 } })) })
    expect(listener).toHaveBeenCalledOnce()
  } finally { window.removeEventListener('popstate', listener); history.replaceState(originalState, '', location.href) }
})

it('allows discarding a failed capture when another session makes the letter read-only', async () => {
  const requests = []
  const options = { save: async () => { options.estado = 'en_revision'; throw { response: { status: 409, data: { error: 'La letra fue enviada desde otra sesión.' } } } } }
  setup(apiFor(requests, options))
  const card = await openCard()
  const field = within(card).getByLabelText('Cantidad real')
  fireEvent.focus(field)
  fireEvent.change(field, { target: { value: '13' } }); fireEvent.keyDown(field, { key: 'Enter' }); fireEvent.submit(field.form)
  await screen.findByText(/Conteo enviado a revisión/)
  expect(within(card).getByText(/Tu captura pendiente: 13/)).toBeVisible()
  fireEvent.click(within(card).getByRole('button', { name: 'Descartar cambio' }))
  fireEvent.change(screen.getByLabelText('Buscar productos del inventario'), { target: { value: 'falso' } })
  expect(screen.queryByRole('article', { name: 'Cuaderno profesional' })).not.toBeInTheDocument()
})

it('preserves a newer server count when a delayed operation replays an older version', async () => {
  let finish
  const options = { save: (config) => new Promise((resolve) => { finish = () => resolve(response(config, { ...partida, cantidad: 5, version: 1, movimientoId: 9 })) }) }
  setup(apiFor([], options))
  const card = await openCard()
  const field = within(card).getByLabelText('Cantidad real')
  fireEvent.change(field, { target: { value: '5' } }); fireEvent.blur(field)
  await waitFor(() => expect(finish).toBeTypeOf('function'))
  options.current = { cantidad: 9, version: 2 }
  fireEvent.click(screen.getByRole('button', { name: 'Actualizar' }))
  await waitFor(() => expect(screen.getByText(/1 de 1 productos/)).toBeVisible())
  finish()
  await waitFor(() => expect(productCard().getByRole('button', { name: 'Modificar cantidad' })).toBeVisible())
  fireEvent.click(productCard().getByRole('button', { name: 'Modificar cantidad' }))
  expect(productCard().getByLabelText('Cantidad real')).toHaveValue('9')
  expect(screen.getByText(/Se conserva el conteo más reciente/)).toBeVisible()
  expect(screen.queryByRole('button', { name: 'Deshacer último guardado' })).not.toBeInTheDocument()
})

it('hides previously loaded products after assignment access is revoked', async () => {
  let denied = false
  const adapter = apiFor([])
  setup(async (config) => {
    if (denied && config.url.endsWith('/productos')) throw { response: { status: 403, data: { error: 'La letra fue reasignada.' } } }
    return adapter(config)
  })
  await openCard()
  denied = true
  fireEvent.click(screen.getByRole('button', { name: 'Actualizar' }))
  await screen.findByText('La letra fue reasignada.')
  expect(screen.queryByRole('article', { name: 'Cuaderno profesional' })).not.toBeInTheDocument()
  expect(screen.queryByLabelText('Cantidad real')).not.toBeInTheDocument()
})

it('opens the zero products page only for administrators', async () => {
  const requests = []
  setup(apiFor(requests), user, '/inventario/productos-en-cero')
  await screen.findByRole('heading', { name: 'Inventario físico' })
  expect(requests.some((request) => request.url.includes('/productos-en-cero'))).toBe(false)
  expect(screen.queryByRole('button', { name: 'Productos en cero' })).not.toBeInTheDocument()
})

it('loads products in zero on their own route for admins and returns to review', async () => {
  const requests = []
  setup(apiFor(requests), { ...user, rol: 'admin' }, '/inventario/productos-en-cero')
  expect(await screen.findByRole('heading', { level: 1, name: 'Productos en cero' })).toBeVisible()
  await waitFor(() => expect(requests.some((request) => request.url === '/api/inventario/1/productos-en-cero')).toBe(true))
  fireEvent.click(screen.getByRole('button', { name: 'Revisión' }))
  expect(await screen.findByRole('heading', { name: 'Revisar conteos' })).toBeVisible()
})
