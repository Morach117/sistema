import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import '@testing-library/jest-dom/vitest'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, expect, it, vi } from 'vitest'
import api from '@/lib/api'
import InventoryReview from './InventoryReview'
import InventoryZeroProducts from './InventoryZeroProducts'

const adapter = api.defaults.adapter
const clients = []

afterEach(() => {
  cleanup()
  clients.splice(0).forEach((client) => client.clear())
  localStorage.clear()
  api.defaults.adapter = adapter
})

function setup(component, handleRequest) {
  api.defaults.adapter = async (config) => ({ config, data: { data: await handleRequest(config) }, status: 200, headers: {} })
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  clients.push(client)
  render(<QueryClientProvider client={client}><MemoryRouter>{component}</MemoryRouter></QueryClientProvider>)
}

it('groups products by the person who counted them and keeps initial quantities visible when requesting recounts', async () => {
  const onAction = vi.fn()
  const first = { id: 3, descripcion: 'Cuaderno', cantidad: 3, cantidad_actual: 3, contado_por: 10, cantidad_inicial: 1, existencia: 7, diferencia: -4, asignacion_id: 8, version: 3 }
  const second = { id: 7, descripcion: 'Lápiz', cantidad: 5, cantidad_actual: null, cantidad_inicial: 5, existencia: 9, diferencia: null, reconteo_pendiente: 1, reconteo_nota: 'Revisa la caja' }
  setup(<InventoryReview inventoryId={1} summary={{ inventario: { estado: 'abierto' } }} onAction={onAction} />, () => ({
    usuarios: [
      { id: 10, nombre: 'María', total: 1, productos: [first] },
      { id: 11, nombre: 'Mauricio', total: 1, productos: [second] },
    ],
  }))
  const initial = await screen.findByText('Cuaderno')
  const group = initial.closest('details')
  expect(within(group).getByText('María')).toBeVisible()
  expect(within(group).getByText('1 producto contado')).toBeVisible()
  expect(within(group).getByText('Primer conteo')).toBeVisible()
  expect(within(group).getByText('Con diferencia')).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: 'Pedir otro conteo de Cuaderno' }))
  expect(onAction).toHaveBeenCalledWith(expect.objectContaining({ url: '/api/inventario/partidas/3/reconteo', payload: { version: 3 } }))
  expect(onAction.mock.calls[0][0]).not.toHaveProperty('field')

  fireEvent.click(screen.getByText('Mauricio'))
  expect(await screen.findByText('Lápiz')).toBeVisible()
  expect(screen.getByText('Por volver a contar')).toBeVisible()
  expect(screen.getByText('Revisa la caja')).toBeVisible()
})

it('validates only the active counter’s product and refreshes the version after a conflict', async () => {
  const requests = []
  let version = 3
  let validado = false
  setup(<InventoryReview inventoryId={1} summary={{ inventario: { estado: 'abierto' } }} />, ({ url, method, data }) => {
    if (method === 'post') {
      requests.push({ url, payload: JSON.parse(data) })
      if (version === 3) {
        version = 4
        throw { response: { status: 409, data: { error: 'La cantidad cambió.' } } }
      }
      validado = true
      return { id: 3, version, validado }
    }
    const product = { id: 3, descripcion: 'Cuaderno', cantidad: 3, cantidad_actual: 3, contado_por: 11, cantidad_inicial: 3, existencia: 7, diferencia: -4, asignacion_id: 8, version, validado }
    return { usuarios: [
      { id: 10, nombre: 'María', total: 1, productos: [product] },
      { id: 11, nombre: 'Mauricio', total: 1, productos: [product] },
    ] }
  })
  const earlier = (await screen.findByText('Cuaderno')).closest('details')
  expect(within(earlier).getByText('Contó esta persona')).toBeVisible()
  expect(within(earlier).queryByRole('button', { name: 'Validar conteo de Cuaderno' })).toBeNull()
  fireEvent.click(screen.getByText('Mauricio'))
  const validate = await screen.findByRole('button', { name: 'Validar conteo de Cuaderno' })
  fireEvent.click(validate)
  expect(await screen.findByRole('alert')).toHaveTextContent('La cantidad cambió.')
  fireEvent.click(validate)
  expect(await screen.findByText('Conteo validado')).toBeVisible()
  expect(screen.queryByRole('button', { name: 'Validar conteo de Cuaderno' })).toBeNull()
  expect(requests).toEqual([
    { url: '/api/inventario/partidas/3/validar', payload: { version: 3 } },
    { url: '/api/inventario/partidas/3/validar', payload: { version: 4 } },
  ])
})

it('completes current zeros with a single button and updates their review status', async () => {
  const requests = []
  let completed = false
  setup(<InventoryReview inventoryId={1} summary={{ inventario: { estado: 'abierto' } }} />, ({ url, method }) => {
    if (method === 'post') {
      requests.push(url)
      completed = true
      return { completados: 1 }
    }
    return { usuarios: [{ id: 10, nombre: 'María', total: 1, productos: [{ id: 3, descripcion: 'Cuaderno', cantidad: 0, cantidad_actual: 0, contado_por: 10, cantidad_inicial: 0, existencia: 4, diferencia: -4, cero_completado: completed }] }] }
  })
  fireEvent.click(await screen.findByRole('button', { name: 'Completar productos en cero (1)' }))
  expect(await screen.findByText('Cero completado')).toBeVisible()
  expect(await screen.findByRole('status')).toHaveTextContent('1 producto quedó completado.')
  expect(screen.getByRole('button', { name: 'Completar productos en cero' })).toBeDisabled()
  expect(requests).toEqual(['/api/inventario/1/completar-ceros'])
})

it('requires confirming removal of an eligible product, explains why other rows cannot be removed, and allows requesting a recount', async () => {
  const deleted = []
  const onAction = vi.fn()
  setup(<InventoryZeroProducts inventoryId={2} onAction={onAction} />, ({ url, method }) => {
    if (method === 'delete') {
      deleted.push(url)
      return { id: 7 }
    }
    return {
      inventario: { id: 2, estado: 'abierto' },
      productos: [
        ...(!deleted.length ? [{ id: 7, version: 1, descripcion: 'Lápiz', cantidad: 0, existencia: 0, completo: true, puede_eliminar: true }] : []),
        { id: 8, version: 2, descripcion: 'Cinta', cantidad: 0, existencia: 2, completo: true, puede_eliminar: false, motivo: 'El catálogo marca existencia' },
      ],
    }
  })
  const button = await screen.findByRole('button', { name: 'Eliminar Lápiz' })
  expect(screen.queryByRole('button', { name: 'Eliminar Cinta' })).toBeNull()
  expect(screen.getByText('El catálogo marca existencia')).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: 'Pedir otro conteo de Cinta' }))
  expect(onAction).toHaveBeenCalledWith(expect.objectContaining({
    url: '/api/inventario/partidas/8/reconteo',
    payload: { version: 2 },
  }))
  fireEvent.click(button)
  expect(deleted).toEqual([])
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancelar' }))
  expect(screen.queryByRole('dialog')).toBeNull()
  fireEvent.click(button)
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Confirmar eliminación' }))
  expect(await screen.findByRole('status')).toHaveTextContent('«Lápiz» se eliminó del catálogo.')
  expect(screen.queryByRole('button', { name: 'Eliminar Lápiz' })).toBeNull()
  expect(deleted).toEqual(['/api/inventario/2/productos-en-cero/7'])
})

it('lets the administrator modify a counted quantity directly in review while preserving notes and handling conflicts', async () => {
  const puts = []
  let cantidad = 3
  let version = 3
  setup(<InventoryReview inventoryId={1} summary={{ inventario: { estado: 'abierto' } }} />, ({ url, method, data }) => {
    if (method === 'put') {
      const payload = JSON.parse(data)
      puts.push({ url, payload })
      if (version === 3) {
        version = 4
        throw { response: { status: 409, data: { error: 'Este producto cambió desde otra pantalla.' } } }
      }
      cantidad = Number(payload.cantidad)
      version += 1
      return { id: 3, cantidad, observacion: payload.observacion, version }
    }
    return {
      usuarios: [{
        id: 10, nombre: 'María', total: 1,
        productos: [{ id: 3, descripcion: 'Cuaderno', cantidad: 3, cantidad_actual: cantidad, contado_por: 10, cantidad_inicial: 3, existencia: 7, diferencia: cantidad - 7, observacion: 'Caja abierta', asignacion_id: 8, version }],
      }],
    }
  })

  fireEvent.click(await screen.findByRole('button', { name: 'Modificar cantidad de Cuaderno' }))
  const input = screen.getByLabelText(/Nueva cantidad/)
  expect(input).toHaveValue('3')

  fireEvent.change(input, { target: { value: '-2' } })
  fireEvent.click(screen.getByRole('button', { name: 'Guardar cantidad' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('máximo dos decimales')
  expect(puts).toHaveLength(0)

  fireEvent.change(input, { target: { value: '5.5' } })
  fireEvent.click(screen.getByRole('button', { name: 'Guardar cantidad' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('Este producto cambió desde otra pantalla.')

  fireEvent.click(screen.getByRole('button', { name: 'Guardar cantidad' }))
  expect(await screen.findByText('5.5')).toBeVisible()
  expect(screen.queryByLabelText(/Nueva cantidad/)).toBeNull()
  expect(puts).toEqual([
    { url: '/api/inventario/partidas/3', payload: { cantidad: '5.5', observacion: 'Caja abierta', version: 3 } },
    { url: '/api/inventario/partidas/3', payload: { cantidad: '5.5', observacion: 'Caja abierta', version: 4 } },
  ])
})

it('hides validated products inside a bottom collapsible section while validating and still lets the admin re-edit them', async () => {
  const validatedIds = new Set()
  const puts = []
  let borradorCantidad = 5
  setup(<InventoryReview inventoryId={1} summary={{ inventario: { estado: 'abierto' } }} />, ({ url, method, data }) => {
    if (method === 'post' && url.endsWith('/validar')) {
      validatedIds.add(Number(url.split('/').at(-2)))
      return { id: 3, version: 1, validado: true }
    }
    if (method === 'put') {
      const payload = JSON.parse(data)
      puts.push({ url, payload })
      borradorCantidad = Number(payload.cantidad)
      return { id: 4, cantidad: borradorCantidad, version: 2, validado: true }
    }
    return {
      usuarios: [{
        id: 10, nombre: 'María', total: 3,
        productos: [
          { id: 3, descripcion: 'Abatelengua', cantidad: 2, cantidad_actual: 2, contado_por: 10, cantidad_inicial: 2, existencia: 2, diferencia: 0, asignacion_id: 8, version: 1, validado: validatedIds.has(3) },
          { id: 4, descripcion: 'Borrador', cantidad: 5, cantidad_actual: borradorCantidad, contado_por: 10, cantidad_inicial: 5, existencia: 5, diferencia: borradorCantidad - 5, asignacion_id: 8, version: 1, validado: true },
          { id: 5, descripcion: 'Cuaderno', cantidad: 8, cantidad_actual: 8, contado_por: 10, cantidad_inicial: 8, existencia: 8, diferencia: 0, asignacion_id: 8, version: 1, validado: validatedIds.has(5) },
        ],
      }],
    }
  })

  await screen.findByText('Abatelengua')
  const visibleHeadings = () => screen.getAllByRole('heading', { level: 3 }).map((node) => node.textContent)
  expect(visibleHeadings()).toEqual(['Abatelengua', 'Cuaderno'])
  expect(screen.getByText('Ya validados y atendidos (1)')).toBeVisible()

  fireEvent.click(screen.getByRole('button', { name: 'Validar conteo de Abatelengua' }))
  await vi.waitFor(() => expect(visibleHeadings()).toEqual(['Cuaderno']))
  expect(screen.getByText('Ya validados y atendidos (2)')).toBeVisible()

  fireEvent.click(screen.getByText('Ya validados y atendidos (2)'))
  expect(await screen.findByText('Borrador')).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: 'Modificar cantidad de Borrador' }))
  fireEvent.change(screen.getByLabelText(/Nueva cantidad/), { target: { value: '7' } })
  fireEvent.click(screen.getByRole('button', { name: 'Guardar cantidad' }))
  await vi.waitFor(() => expect(puts).toEqual([{ url: '/api/inventario/partidas/4', payload: { cantidad: '7', observacion: '', version: 1 } }]))
})

it('sorts review products alphabetically and lets the admin filter by letter buttons', async () => {
  setup(<InventoryReview inventoryId={1} summary={{ inventario: { estado: 'abierto' } }} />, () => ({
    usuarios: [
      {
        id: 10, nombre: 'María', total: 5,
        productos: [
          { id: 30, letra: 'Z', descripcion: 'Zacate', cantidad: 4, cantidad_actual: 4, contado_por: 10, cantidad_inicial: 4, existencia: 4, diferencia: 0, asignacion_id: 9, version: 1, validado: false },
          { id: 10, letra: 'C', descripcion: 'Cuaderno profesional', cantidad: 3, cantidad_actual: 3, contado_por: 10, cantidad_inicial: 3, existencia: 5, diferencia: -2, asignacion_id: 8, version: 1, validado: false },
          { id: 25, letra: 'A', descripcion: 'Abatelengua', cantidad: 2, cantidad_actual: 2, contado_por: 10, cantidad_inicial: 2, existencia: 2, diferencia: 0, asignacion_id: 7, version: 1, validado: false, contado_en: '2026-12-16T15:10:00.000Z', verificado_en: null, verificado_por: null },
          { id: 28, letra: 'A', descripcion: 'Ábaco chico', cantidad: 2, cantidad_actual: 2, contado_por: 10, cantidad_inicial: 2, existencia: 2, diferencia: 0, asignacion_id: 7, version: 1, validado: false, contado_en: '2026-12-16T15:15:00.000Z', verificado_en: null, verificado_por: null },
          { id: 12, letra: 'A', descripcion: 'Acuarela escolar', cantidad: 1, cantidad_actual: 1, contado_por: 10, cantidad_inicial: 1, existencia: 1, diferencia: 0, asignacion_id: 7, version: 1, validado: true, contado_en: '2026-12-16T15:00:00.000Z', verificado_en: '2026-12-16T16:20:00.000Z', verificado_por: 'Admin' },
        ],
      },
      {
        id: 11, nombre: 'Mauricio', total: 1,
        productos: [
          { id: 40, letra: 'C', descripcion: 'Cinta adhesiva', cantidad: 6, cantidad_actual: 6, contado_por: 11, cantidad_inicial: 6, existencia: 6, diferencia: 0, asignacion_id: 8, version: 1, validado: false },
        ],
      },
    ],
  }))

  await screen.findByText('Abatelengua')
  const letterNav = screen.getByRole('navigation', { name: 'Filtrar revisión por letra' })
  const letterButtons = within(letterNav).getAllByRole('button')
  expect(letterButtons.map((button) => button.textContent)).toEqual([
    'Todas1/6',
    'Letra A1/3',
    'Letra C0/2',
    'Letra Z0/1',
  ])

  const visibleHeadings = () => screen.getAllByRole('heading', { level: 3 }).map((node) => node.textContent)
  expect(visibleHeadings()).toEqual(['Ábaco chico', 'Abatelengua', 'Cuaderno profesional', 'Zacate'])

  fireEvent.click(within(letterNav).getByRole('button', { name: /Letra C/ }))
  expect(visibleHeadings()).toEqual(['Cuaderno profesional', 'Cinta adhesiva'])

  fireEvent.click(within(letterNav).getByRole('button', { name: /Letra A/ }))
  expect(visibleHeadings()).toEqual(['Ábaco chico', 'Abatelengua'])
  expect(screen.getAllByText('Contado:').length).toBeGreaterThanOrEqual(2)
  expect(screen.getAllByText(/Pendiente/).length).toBeGreaterThanOrEqual(2)
  fireEvent.click(screen.getByText('Ya validados y atendidos (1)'))
  expect(await screen.findByText('Acuarela escolar')).toBeVisible()
  expect(screen.getByText(/\(Admin\)/)).toBeVisible()
  expect(visibleHeadings()).toEqual(['Ábaco chico', 'Abatelengua', 'Acuarela escolar'])

  fireEvent.click(within(letterNav).getByRole('button', { name: /Todas/ }))
  expect(visibleHeadings()).toEqual(['Ábaco chico', 'Abatelengua', 'Cuaderno profesional', 'Zacate'])
})

it('ranks exact barcode matches first ahead of partial matches and records verification timestamp immediately on Validate', async () => {
  let validated = false
  let verifiedAt = null
  setup(<InventoryReview inventoryId={1} summary={{ inventario: { estado: 'abierto' } }} />, ({ method }) => {
    if (method === 'post') {
      validated = true
      verifiedAt = '2026-12-21T18:30:00.000Z'
      return { id: 99, version: 1, validado: true, verificado_en: verifiedAt, verificado_por: 'Administrador' }
    }
    return {
      usuarios: [
        {
          id: 10, nombre: 'María', total: 2,
          productos: [
            { id: 1, letra: 'A', clave_sicar: '750123999', codigo_barras: '750123999', descripcion: 'Abatelengua referencia 750123', cantidad: 3, cantidad_actual: 3, contado_por: 10, cantidad_inicial: 3, existencia: 3, diferencia: 0, asignacion_id: 7, version: 1, validado: false, contado_en: '2026-12-21T15:00:00.000Z' },
            { id: 2, letra: 'Z', clave_sicar: '750123', codigo_barras: '0750123', descripcion: 'Zacate código exacto', cantidad: 5, cantidad_actual: 5, contado_por: 10, cantidad_inicial: 5, existencia: 5, diferencia: 0, asignacion_id: 9, version: 1, validado: true, contado_en: '2026-12-21T15:05:00.000Z', verificado_en: '2026-12-21T16:00:00.000Z', verificado_por: 'Admin' },
          ],
        },
        {
          id: 11, nombre: 'Mauricio', total: 1,
          productos: [
            { id: 99, letra: 'B', clave_sicar: '998877', codigo_barras: '998877', descripcion: 'Bolígrafo exacto Mauricio', cantidad: 4, cantidad_actual: 4, contado_por: 11, cantidad_inicial: 4, existencia: 4, diferencia: 0, asignacion_id: 8, version: 1, validado: validated, contado_en: '2026-12-21T15:10:00.000Z', verificado_en: verifiedAt, verificado_por: validated ? 'Administrador' : null },
          ],
        },
      ],
    }
  })

  await screen.findByText('Abatelengua referencia 750123')
  const searchInput = screen.getByLabelText('Buscar empleado o producto')
  const visibleHeadings = () => screen.getAllByRole('heading', { level: 3 }).map((node) => node.textContent)

  // Exact barcode (even with leading zero and already validated) must rank #1 ahead of partial matches
  fireEvent.change(searchInput, { target: { value: '750123' } })
  expect(visibleHeadings()).toEqual(['Zacate código exacto', 'Abatelengua referencia 750123'])

  // Searching Mauricio's exact barcode opens Mauricio and allows validating with immediate timestamp display
  fireEvent.change(searchInput, { target: { value: '998877' } })
  expect(visibleHeadings()).toEqual(['Bolígrafo exacto Mauricio'])
  expect(screen.getByText(/Pendiente/)).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: 'Validar conteo de Bolígrafo exacto Mauricio' }))
  expect(await screen.findByText(/\(Administrador\)/)).toBeVisible()
  expect(screen.queryByText(/Pendiente/)).toBeNull()
})

it('moves completed letters to the end and automatically hides products validated on another device', async () => {
  let changeVersion = 'boot:1'
  let otherDeviceValidated = false
  setup(<InventoryReview inventoryId={1} summary={{ inventario: { estado: 'abierto' } }} />, ({ url }) => {
    if (url.endsWith('/revision/cambios')) return { inventario_id: 1, version: changeVersion }
    return {
      usuarios: [{
        id: 10, nombre: 'María', total: 3,
        productos: [
          { id: 1, letra: 'A', descripcion: 'Abatelengua', cantidad: 2, cantidad_actual: 2, contado_por: 10, cantidad_inicial: 2, existencia: 2, diferencia: 0, asignacion_id: 7, version: 1, validado: true, contado_en: '2026-12-23T15:00:00.000Z', verificado_en: '2026-12-23T15:10:00.000Z', verificado_por: 'Admin' },
          { id: 2, letra: 'B', descripcion: 'Bolígrafo', cantidad: 4, cantidad_actual: 4, contado_por: 10, cantidad_inicial: 4, existencia: 4, diferencia: 0, asignacion_id: 8, version: 1, validado: otherDeviceValidated, contado_en: '2026-12-23T15:05:00.000Z', verificado_en: otherDeviceValidated ? '2026-12-23T16:00:00.000Z' : null, verificado_por: otherDeviceValidated ? 'Admin 2' : null },
          { id: 3, letra: 'C', descripcion: 'Cuaderno', cantidad: 6, cantidad_actual: 6, contado_por: 10, cantidad_inicial: 6, existencia: 6, diferencia: 0, asignacion_id: 9, version: 1, validado: false, contado_en: '2026-12-23T15:08:00.000Z' },
        ],
      }],
    }
  })

  await screen.findByText('Bolígrafo')
  const letterNav = screen.getByRole('navigation', { name: 'Filtrar revisión por letra' })
  const letterOrder = () => within(letterNav).getAllByRole('button').map((button) => button.textContent)
  // Letter A is already complete (1/1), so it must appear at the END behind B and C
  expect(letterOrder()).toEqual(['Todas1/3', 'Letra B0/1', 'Letra C0/1', 'Letra A1/1'])
  expect(within(letterNav).getByRole('button', { name: /Letra A/ })).toHaveClass('is-complete')

  // Another device validates Bolígrafo (Letter B) -> changeVersion increments and triggers automatic refresh
  otherDeviceValidated = true
  changeVersion = 'boot:2'
  document.dispatchEvent(new Event('visibilitychange'))

  await vi.waitFor(() => expect(screen.queryByRole('button', { name: 'Validar conteo de Bolígrafo' })).toBeNull())
  expect(letterOrder()).toEqual(['Todas2/3', 'Letra C0/1', 'Letra A1/1', 'Letra B1/1'])
  expect(screen.getByText('Ya validados y atendidos (2)')).toBeVisible()
})

it('hides only system stock while keeping counted quantities visible and highlights matches in green and differences in red', async () => {
  setup(<InventoryReview inventoryId={1} summary={{ inventario: { estado: 'abierto' } }} />, () => ({
    usuarios: [{
      id: 10, nombre: 'María', total: 2,
      productos: [
        {
          id: 3, letra: 'C', descripcion: 'Cuaderno profesional',
          cantidad: 14, cantidad_actual: 14, contado_por: 10, cantidad_inicial: 9,
          existencia: 27, diferencia: -13, asignacion_id: 8, version: 2,
        },
        {
          id: 4, letra: 'L', descripcion: 'Lápiz HB',
          cantidad: 12, cantidad_actual: 12, contado_por: 10, cantidad_inicial: 12,
          existencia: 12, diferencia: 0, asignacion_id: 9, version: 1,
        },
      ],
    }],
  }))

  await screen.findByText('Cuaderno profesional')
  expect(screen.getByText('27')).toBeVisible()
  expect(screen.getByText('14')).toBeVisible()

  fireEvent.click(screen.getByRole('button', { name: 'Ocultar sistema' }))
  expect(screen.getByRole('button', { name: 'Mostrar sistema' })).toHaveAttribute('aria-pressed', 'true')
  // System stock (27) is hidden, counted quantities (14 and 12) remain visible!
  expect(screen.queryByText('27')).toBeNull()
  expect(screen.getByText('14')).toBeVisible()
  expect(screen.getByText('12')).toBeVisible()
  expect(screen.getAllByText('•••')).toHaveLength(2)

  // Matching item gets green highlight + Cuadra badge; differing item stays red + Con diferencia
  const diffRow = screen.getByText('Cuaderno profesional').closest('li')
  const matchRow = screen.getByText('Lápiz HB').closest('li')
  expect(diffRow).toHaveClass('is-different')
  expect(within(diffRow).getByText('Con diferencia')).toBeVisible()
  expect(matchRow).toHaveClass('is-match')
  expect(within(matchRow).getByText('Cuadra')).toBeVisible()

  // Modifying quantity still pre-fills what the employee counted
  fireEvent.click(screen.getByRole('button', { name: 'Modificar cantidad de Cuaderno profesional' }))
  expect(screen.getByLabelText(/Nueva cantidad/)).toHaveValue('14')
  fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }))

  fireEvent.click(screen.getByRole('button', { name: 'Mostrar sistema' }))
  expect(screen.getByText('27')).toBeVisible()
  expect(matchRow).not.toHaveClass('is-match')
})

it('hides quantity modification when the inventory is closed', async () => {
  setup(<InventoryReview inventoryId={1} summary={{ inventario: { estado: 'cerrado' } }} />, () => ({
    usuarios: [{
      id: 10, nombre: 'María', total: 1,
      productos: [{ id: 3, descripcion: 'Cuaderno', cantidad: 3, cantidad_actual: 3, contado_por: 10, cantidad_inicial: 3, existencia: 7, diferencia: -4, asignacion_id: 8, version: 3 }],
    }],
  }))
  expect(await screen.findByText('Cuaderno')).toBeVisible()
  expect(screen.queryByRole('button', { name: 'Modificar cantidad de Cuaderno' })).toBeNull()
})
