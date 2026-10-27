import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import '@testing-library/jest-dom/vitest'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, expect, it, vi } from 'vitest'
import api from '@/lib/api'
import { clearSession, saveSession } from '@/auth/session'
import Inventario from './Inventario'

const originalAdapter = api.defaults.adapter
const clients = []
const user = { id: 7, nombre: 'María', usuario: 'maria', rol: 'empleado', permisos: ['inventario'] }
const jornada = { id: 1, nombre: 'Inventario octubre', estado: 'abierto', total: 1, contados: 0 }
const letra = { letra: 'C', total: 1, contados: 0, asignacion_id: 2, usuario_id: 7, empleado: 'María', estado: 'pendiente' }
const partida = { id: 3, clave_sicar: 'C-1', codigo_barras: '750123', descripcion: 'Cuaderno profesional', cantidad: null, observacion: '', version: 0 }
function response(config, data) { return { config, data: { success: true, data }, status: 200, statusText: 'OK', headers: {} } }
function setup(adapter, currentUser = user) {
  saveSession({ token: 'test', user: currentUser })
  api.defaults.adapter = adapter
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  clients.push(client)
  render(<QueryClientProvider client={client}><MemoryRouter><Inventario /></MemoryRouter></QueryClientProvider>)
}
function apiFor(requests, options = {}) {
  let item = { ...partida }
  return async (config) => {
    requests.push(config)
    if (config.method === 'put') {
      if (options.fail) throw { response: { status: 503, data: { error: 'No hay conexión. Tu cantidad sigue pendiente.' } } }
      const input = JSON.parse(config.data)
      item = { ...item, ...input, version: 1 }
      return response(config, { ...item, movimientoId: 9 })
    }
    if (config.url === '/api/inventario/movimientos/9/deshacer') {
      item = { ...partida, version: 2 }
      return response(config, item)
    }
    if (config.url === '/api/inventario') return response(config, [jornada])
    if (config.url.endsWith('/resumen')) return response(config, { inventario: jornada, letras: [{ ...letra, estado: options.estado || 'pendiente', contados: item.cantidad === null ? 0 : 1 }], empleados: [{ id: 7, nombre: 'María', usuario: 'maria' }] })
    if (config.url.endsWith('/productos')) return response(config, { asignacion: { ...letra, estado: options.estado || 'pendiente', id: 2, inventario_id: 1, inventario_nombre: jornada.nombre, inventario_estado: 'abierto', contados: item.cantidad === null ? 0 : 1 }, productos: [item], total: 1 })
    return response(config, {})
  }
}
afterEach(() => {
  cleanup(); clients.splice(0).forEach((client) => client.clear()); clearSession(); sessionStorage.clear()
  api.defaults.adapter = originalAdapter; vi.restoreAllMocks()
})

it('lets an employee save zero and undo the confirmed change without showing expected stock or admin actions', async () => {
  const requests = []
  setup(apiFor(requests))
  fireEvent.click(await screen.findByRole('button', { name: /Contar letra C/i }))
  const card = await screen.findByRole('article', { name: 'Cuaderno profesional' })
  expect(within(card).getByLabelText('Cantidad real')).toHaveValue('')
  expect(screen.queryByText(/Existencia de referencia/)).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Asignar' })).not.toBeInTheDocument()
  fireEvent.change(within(card).getByLabelText('Cantidad real'), { target: { value: '0' } })
  fireEvent.click(within(card).getByRole('button', { name: 'Guardar conteo' }))
  await screen.findByText('Conteo guardado: Cuaderno profesional')
  const saved = requests.find((config) => config.method === 'put')
  expect(JSON.parse(saved.data)).toEqual({ cantidad: '0', observacion: '', version: 0 })
  fireEvent.click(screen.getByRole('button', { name: 'Deshacer último guardado' }))
  await screen.findByText('Se deshizo el último guardado.')
  await waitFor(() => expect(within(card).getByLabelText('Cantidad real')).toHaveValue(''))
})

it('keeps a failed count visible and restores its draft after leaving the letter', async () => {
  setup(apiFor([], { fail: true }))
  fireEvent.click(await screen.findByRole('button', { name: /Contar letra C/i }))
  const card = await screen.findByRole('article', { name: 'Cuaderno profesional' })
  fireEvent.change(within(card).getByLabelText('Cantidad real'), { target: { value: '12.5' } })
  fireEvent.click(within(card).getByRole('button', { name: 'Guardar conteo' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('No hay conexión')
  expect(within(card).getByLabelText('Cantidad real')).toHaveValue('12.5')
  fireEvent.click(screen.getByRole('button', { name: 'Volver a mis letras' }))
  fireEvent.click(await screen.findByRole('button', { name: /Contar letra C/i }))
  const restored = await screen.findByRole('article', { name: 'Cuaderno profesional' })
  expect(within(restored).getByLabelText('Cantidad real')).toHaveValue('12.5')
  expect(screen.getByText(/1 cambio sin guardar/)).toBeVisible()
})

it('shows admin assignment and review controls with the permission instruction', async () => {
  setup(apiFor([]), { ...user, rol: 'admin' })
  expect(await screen.findByRole('button', { name: 'Asignar letras' })).toBeVisible()
  expect(screen.getByRole('button', { name: 'Revisión' })).toBeVisible()
  expect(await screen.findByRole('link', { name: 'Gestión Usuarios' })).toBeVisible()
  expect(screen.getByLabelText('Empleado responsable')).toBeVisible()
})

it('rejects negative or overprecise quantities without calling save and blocks incomplete submission', async () => {
  const requests = []
  setup(apiFor(requests))
  fireEvent.click(await screen.findByRole('button', { name: /Contar letra C/i }))
  const card = await screen.findByRole('article', { name: 'Cuaderno profesional' })
  expect(screen.getByRole('button', { name: 'Enviar a revisión' })).toBeDisabled()
  for (const invalid of ['-1', '1.123']) {
    fireEvent.change(within(card).getByLabelText('Cantidad real'), { target: { value: invalid } })
    fireEvent.click(within(card).getByRole('button', { name: 'Guardar conteo' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('hasta dos decimales')
  }
  expect(requests.filter((config) => config.method === 'put')).toHaveLength(0)
})

it('requires an administrator note to return a submitted letter and sends the requested action', async () => {
  const requests = []
  setup(apiFor(requests, { estado: 'en_revision' }), { ...user, rol: 'admin' })
  fireEvent.click(await screen.findByRole('button', { name: 'Revisión' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Revisar letra C' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Devolver para corregir' }))
  const dialog = screen.getByRole('dialog', { name: 'Devolver letra C' })
  expect(within(dialog).getByRole('button', { name: 'Devolver a conteo' })).toBeDisabled()
  fireEvent.change(within(dialog).getByLabelText('Motivo de la devolución'), { target: { value: 'Verifica la caja cerrada' } })
  fireEvent.click(within(dialog).getByRole('button', { name: 'Devolver a conteo' }))
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  const request = requests.find((config) => config.url.endsWith('/revisar'))
  expect(JSON.parse(request.data)).toEqual({ accion: 'devolver', nota: 'Verifica la caja cerrada' })
})

it('makes submitted employee counts read-only', async () => {
  setup(apiFor([], { estado: 'en_revision' }))
  fireEvent.click(await screen.findByRole('button', { name: /Contar letra C/i }))
  await screen.findByRole('article', { name: 'Cuaderno profesional' })
  expect(screen.queryByLabelText('Cantidad real')).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Guardar conteo' })).not.toBeInTheDocument()
  expect(screen.getByText(/Conteo enviado a revisión/)).toBeVisible()
})

it('discards a draft back to its saved amount and enables submission and undo again', async () => {
  setup(apiFor([]))
  fireEvent.click(await screen.findByRole('button', { name: /Contar letra C/i }))
  const card = await screen.findByRole('article', { name: 'Cuaderno profesional' })
  fireEvent.change(within(card).getByLabelText('Cantidad real'), { target: { value: '0' } })
  fireEvent.click(within(card).getByRole('button', { name: 'Guardar conteo' }))
  await screen.findByText('Conteo guardado: Cuaderno profesional')
  await waitFor(() => expect(screen.getByRole('button', { name: 'Enviar a revisión' })).toBeEnabled())
  fireEvent.change(within(card).getByLabelText('Cantidad real'), { target: { value: '5' } })
  expect(screen.getByRole('button', { name: 'Enviar a revisión' })).toBeDisabled()
  expect(screen.getByRole('button', { name: 'Deshacer último guardado' })).toBeDisabled()
  fireEvent.click(within(card).getByRole('button', { name: 'Descartar cambio' }))
  expect(within(card).getByLabelText('Cantidad real')).toHaveValue('0')
  expect(screen.queryByText(/1 cambio sin guardar/)).not.toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Enviar a revisión' })).toBeEnabled()
  expect(screen.getByRole('button', { name: 'Deshacer último guardado' })).toBeEnabled()
})
