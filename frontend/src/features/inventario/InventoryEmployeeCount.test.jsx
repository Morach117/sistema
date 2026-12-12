import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import '@testing-library/jest-dom/vitest'
import { afterEach, expect, it, vi } from 'vitest'
import api from '@/lib/api'
import { clearSession, saveSession } from '@/auth/session'
import InventoryEmployeeCount from './InventoryEmployeeCount'

const user = { id: 7, nombre: 'María', usuario: 'maria', rol: 'empleado', permisos: ['inventario'] }
const summary = { inventario: { id: 1, estado: 'abierto' }, letras: [
  { asignacion_id: 2, letra: 'A', estado: 'pendiente', contados: 1, total: 2, reconteos: 0 },
  { asignacion_id: 3, letra: 'Z', estado: 'pendiente', contados: 0, total: 2, reconteos: 1 },
] }
let client
afterEach(() => { cleanup(); client?.clear(); clearSession(); localStorage.clear(); vi.restoreAllMocks() })

it('loads one letter at a time, prioritizes recounts, allows switching letters, and keeps blind autosave/edit flow', async () => {
  saveSession({ token: 'test', user })
  const products = {
    2: [
      { id: 9, descripcion: 'Acuarela', clave_sicar: 'A-9', cantidad: null, version: 0 },
      { id: 11, descripcion: 'Ábaco', clave_sicar: 'A-11', cantidad: 3, version: 1, contado_en: '2026-11-01T12:00:00Z' },
    ],
    3: [
      { id: 8, descripcion: 'Zebra', clave_sicar: 'Z-8', cantidad: null, version: 2, reconteo_pendiente: 1, reconteo_nota: 'Revisa el estante superior.' },
      { id: 1, descripcion: 'Zacate', clave_sicar: 'Z-1', cantidad: null, version: 0 },
    ],
  }
  const get = vi.spyOn(api, 'get').mockImplementation(async (url) => {
    const id = Number(url.split('/').at(-2))
    return { data: { data: { asignacion: summary.letras.find((letter) => letter.asignacion_id === id), total: products[id].length, productos: products[id] } } }
  })
  let finishSave
  const put = vi.spyOn(api, 'put').mockImplementation(() => new Promise((resolve) => { finishSave = resolve }))
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(<QueryClientProvider client={client}><InventoryEmployeeCount summary={summary} user={user} /></QueryClientProvider>)

  const list = () => screen.getAllByRole('article').map((card) => card.getAttribute('aria-label'))
  const zacate = await screen.findByRole('article', { name: 'Zacate' })
  expect(list()).toEqual(['Zebra', 'Zacate'])
  expect(screen.getByRole('article', { name: 'Zebra' })).toHaveClass('needs-recount')
  expect(screen.getByText('Revisa el estante superior.')).toBeVisible()
  expect(screen.getByText('25%')).toBeVisible()
  expect(get).toHaveBeenCalledWith('/api/inventario/asignaciones/3/productos', expect.objectContaining({
    params: expect.objectContaining({ estado: 'todos', limit: 25, offset: 0 }),
  }))
  expect(get.mock.calls[0][1].params.orden).toBeUndefined()

  const field = within(zacate).getByLabelText('Cantidad real')
  expect(within(zacate).queryByRole('button', { name: 'Guardar cantidad' })).not.toBeInTheDocument()
  act(() => field.focus())
  fireEvent.change(field, { target: { value: '0' } })
  await waitFor(() => expect(put).toHaveBeenCalledTimes(1))
  expect(list()).toEqual(['Zebra', 'Zacate'])
  await act(async () => { finishSave({ data: { data: { id: 1, cantidad: 0, version: 1, movimientoId: 30 } } }) })

  expect(field).toHaveFocus()
  expect(list()).toEqual(['Zebra', 'Zacate'])
  expect(screen.getByText('50%')).toBeVisible()
  act(() => field.blur())
  expect(list()).toEqual(['Zebra', 'Zacate'])
  expect(zacate).not.toHaveClass('has-difference')
  expect(within(zacate).queryByText('Cantidad distinta al sistema')).not.toBeInTheDocument()
  expect(within(zacate).getByText('Guardado')).toBeVisible()

  fireEvent.click(screen.getByRole('button', { name: /Letra A/ }))
  const abaco = await screen.findByRole('article', { name: 'Ábaco' })
  expect(list()).toEqual(['Acuarela', 'Ábaco'])
  fireEvent.click(within(abaco).getByRole('button', { name: 'Modificar cantidad' }))
  const edit = within(abaco).getByLabelText('Cantidad real')
  expect(edit).toHaveFocus()
  expect(edit).toHaveValue('3')
  expect(within(abaco).queryByRole('button', { name: 'Listo' })).not.toBeInTheDocument()
  fireEvent.change(edit, { target: { value: '31' } })
  await waitFor(() => expect(put).toHaveBeenCalledTimes(2))
  await act(async () => { finishSave({ data: { data: { id: 11, cantidad: 31, version: 2, movimientoId: 31 } } }) })
  expect(edit).toHaveFocus()
  act(() => edit.blur())
  expect(within(abaco).getByRole('button', { name: 'Modificar cantidad' })).toBeVisible()
  expect(within(abaco).getByText('31')).toBeVisible()
})

it('paginates large letters on the server (25 per page) and filters pending products without loading all 1,000 rows', async () => {
  saveSession({ token: 'test', user })
  const largeSummary = {
    inventario: { id: 1, estado: 'abierto' },
    letras: [{ asignacion_id: 5, letra: 'C', estado: 'pendiente', contados: 600, total: 1000, reconteos: 0 }],
  }
  const makePage = (offset, prefix = 'Cuaderno') => Array.from({ length: 25 }, (_, index) => ({
    id: offset + index + 1,
    descripcion: `${prefix} ${offset + index + 1}`,
    clave_sicar: `C-${offset + index + 1}`,
    cantidad: null,
    version: 0,
  }))
  const get = vi.spyOn(api, 'get').mockImplementation(async (_url, { params }) => {
    if (params.search === 'cinta') {
      return {
        data: {
          data: {
            asignacion: largeSummary.letras[0],
            total: 1,
            productos: [{ id: 901, descripcion: 'Cinta adhesiva', clave_sicar: 'C-901', cantidad: null, version: 0 }],
          },
        },
      }
    }
    const total = params.estado === 'pendientes' ? 400 : 1000
    return {
      data: {
        data: {
          asignacion: largeSummary.letras[0],
          total,
          productos: makePage(params.offset, params.estado === 'pendientes' ? 'Pendiente C' : 'Cuaderno'),
        },
      },
    }
  })
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(<QueryClientProvider client={client}><InventoryEmployeeCount summary={largeSummary} user={user} /></QueryClientProvider>)

  await screen.findByRole('article', { name: 'Cuaderno 1' })
  expect(screen.getAllByRole('article')).toHaveLength(25)
  expect(screen.getByText(/Página 1 de 40/)).toBeVisible()
  expect(get).toHaveBeenCalledWith('/api/inventario/asignaciones/5/productos', expect.objectContaining({
    params: { search: '', estado: 'todos', limit: 25, offset: 0 },
  }))

  fireEvent.click(screen.getByRole('button', { name: 'Siguiente' }))
  await screen.findByRole('article', { name: 'Cuaderno 26' })
  expect(get).toHaveBeenCalledWith('/api/inventario/asignaciones/5/productos', expect.objectContaining({
    params: { search: '', estado: 'todos', limit: 25, offset: 25 },
  }))

  fireEvent.click(screen.getByRole('button', { name: 'Por contar' }))
  await screen.findByRole('article', { name: 'Pendiente C 1' })
  expect(get).toHaveBeenCalledWith('/api/inventario/asignaciones/5/productos', expect.objectContaining({
    params: { search: '', estado: 'pendientes', limit: 25, offset: 0 },
  }))

  fireEvent.change(screen.getByLabelText('Buscar productos del inventario'), { target: { value: 'cinta' } })
  await screen.findByRole('article', { name: 'Cinta adhesiva' })
  expect(get).toHaveBeenCalledWith('/api/inventario/asignaciones/5/productos', expect.objectContaining({
    params: { search: 'cinta', estado: 'pendientes', limit: 25, offset: 0 },
  }))
})
