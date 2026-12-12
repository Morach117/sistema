import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import '@testing-library/jest-dom/vitest'
import { afterEach, expect, it, vi } from 'vitest'
import api from '@/lib/api'
import { clearSession, saveSession } from '@/auth/session'
import InventoryEmployeeCount from './InventoryEmployeeCount'

const user = { id: 7, nombre: 'María', usuario: 'maria', rol: 'empleado', permisos: ['inventario'] }
const summary = { inventario: { id: 1, estado: 'abierto' }, letras: [
  { asignacion_id: 2, letra: 'A', estado: 'pendiente', contados: 1, total: 2 },
  { asignacion_id: 3, letra: 'Z', estado: 'pendiente', contados: 0, total: 2 },
] }
let client
afterEach(() => { cleanup(); client?.clear(); clearSession(); localStorage.clear(); vi.restoreAllMocks() })

it('puts all assignments in one list, marks recounts, and moves a confirmed count to the end with an edit action', async () => {
  saveSession({ token: 'test', user })
  const products = {
    2: [
      { id: 9, descripcion: 'Acuarela', clave_sicar: 'A-9', cantidad: null, version: 0 },
      { id: 11, descripcion: 'Ábaco', clave_sicar: 'A-11', cantidad: 3, version: 1, contado_en: '2026-11-01T12:00:00Z' },
    ],
    3: [
      { id: 1, descripcion: 'Zacate', clave_sicar: 'Z-1', cantidad: null, version: 0 },
      { id: 8, descripcion: 'Zebra', clave_sicar: 'Z-8', cantidad: null, version: 2, reconteo_pendiente: 1, reconteo_nota: 'Revisa el estante superior.' },
    ],
  }
  const get = vi.spyOn(api, 'get').mockImplementation(async (url) => {
    const id = Number(url.split('/').at(-2))
    return { data: { data: { asignacion: summary.letras.find((letter) => letter.asignacion_id === id), total: 2, productos: products[id] } } }
  })
  let finishSave
  const put = vi.spyOn(api, 'put').mockImplementation(() => new Promise((resolve) => { finishSave = resolve }))
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(<QueryClientProvider client={client}><InventoryEmployeeCount summary={summary} user={user} /></QueryClientProvider>)

  const list = () => screen.getAllByRole('article').map((card) => card.getAttribute('aria-label'))
  const zacate = await screen.findByRole('article', { name: 'Zacate' })
  expect(list()).toEqual(['Zebra', 'Zacate', 'Acuarela', 'Ábaco'])
  expect(screen.getByRole('article', { name: 'Zebra' })).toHaveClass('needs-recount')
  expect(screen.getByText('Revisa el estante superior.')).toBeVisible()
  expect(screen.getByText('25%')).toBeVisible()
  expect(get).toHaveBeenCalledWith('/api/inventario/asignaciones/3/productos', expect.objectContaining({ params: expect.objectContaining({ orden: 'id' }) }))

  const field = within(zacate).getByLabelText('Cantidad real')
  expect(within(zacate).queryByRole('button', { name: 'Guardar cantidad' })).not.toBeInTheDocument()
  act(() => field.focus())
  fireEvent.change(field, { target: { value: '0' } })
  await waitFor(() => expect(put).toHaveBeenCalledTimes(1))
  expect(list()).toEqual(['Zebra', 'Zacate', 'Acuarela', 'Ábaco'])
  await act(async () => { finishSave({ data: { data: { id: 1, cantidad: 0, version: 1, movimientoId: 30 } } }) })

  expect(field).toHaveFocus()
  expect(list()).toEqual(['Zebra', 'Zacate', 'Acuarela', 'Ábaco'])
  expect(screen.getByText('50%')).toBeVisible()
  act(() => field.blur())
  expect(list()).toEqual(['Zebra', 'Acuarela', 'Ábaco', 'Zacate'])
  expect(zacate).not.toHaveClass('has-difference')
  expect(within(zacate).queryByText('Cantidad distinta al sistema')).not.toBeInTheDocument()
  expect(within(zacate).getByText('Guardado')).toBeVisible()

  const abaco = screen.getByRole('article', { name: 'Ábaco' })
  fireEvent.click(within(abaco).getByRole('button', { name: 'Modificar cantidad' }))
  const edit = within(abaco).getByLabelText('Cantidad real')
  expect(edit).toHaveFocus()
  expect(edit).toHaveValue('3')
  expect(within(abaco).queryByRole('button', { name: 'Listo' })).not.toBeInTheDocument()
  fireEvent.change(edit, { target: { value: '31' } })
  await waitFor(() => expect(put).toHaveBeenCalledTimes(2))
  await act(async () => { finishSave({ data: { data: { id: 11, cantidad: 31, version: 2, movimientoId: 31 } } }) })
  expect(edit).toHaveFocus()
  expect(list()).toEqual(['Zebra', 'Acuarela', 'Ábaco', 'Zacate'])
  act(() => edit.blur())
  expect(list()).toEqual(['Zebra', 'Acuarela', 'Zacate', 'Ábaco'])
  expect(within(abaco).getByRole('button', { name: 'Modificar cantidad' })).toBeVisible()
  expect(within(abaco).getByText('31')).toBeVisible()
})

it('windows large letters so phones render 40 cards at a time while searching all products', async () => {
  saveSession({ token: 'test', user })
  const largeSummary = {
    inventario: { id: 1, estado: 'abierto' },
    letras: [{ asignacion_id: 5, letra: 'L', estado: 'pendiente', contados: 0, total: 55 }],
  }
  const items = Array.from({ length: 55 }, (_, index) => ({
    id: index + 1,
    descripcion: `Lapiz modelo ${index + 1}`,
    clave_sicar: `L-${index + 1}`,
    cantidad: null,
    version: 0,
  }))
  vi.spyOn(api, 'get').mockResolvedValue({
    data: { data: { asignacion: largeSummary.letras[0], total: 55, productos: items } },
  })
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(<QueryClientProvider client={client}><InventoryEmployeeCount summary={largeSummary} user={user} /></QueryClientProvider>)

  await screen.findByRole('article', { name: 'Lapiz modelo 1' })
  expect(screen.getAllByRole('article')).toHaveLength(40)
  expect(screen.getByRole('button', { name: 'Ver más en por contar (15 restantes)' })).toBeVisible()

  fireEvent.change(screen.getByLabelText('Buscar productos del inventario'), { target: { value: 'modelo 55' } })
  expect(screen.getByRole('article', { name: 'Lapiz modelo 55' })).toBeVisible()
  expect(screen.getAllByRole('article')).toHaveLength(1)

  fireEvent.change(screen.getByLabelText('Buscar productos del inventario'), { target: { value: '' } })
  fireEvent.click(screen.getByRole('button', { name: 'Ver más en por contar (15 restantes)' }))
  expect(screen.getAllByRole('article')).toHaveLength(55)
})
