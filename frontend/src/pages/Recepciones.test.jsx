import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import '@testing-library/jest-dom/vitest'
import { MemoryRouter } from 'react-router-dom'
import Swal from 'sweetalert2'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { clearSession, saveSession } from '@/auth/session'
import api from '@/lib/api'
import Recepciones from './Recepciones'

const originalAdapter = api.defaults.adapter
const originalInnerWidth = window.innerWidth
const originalResizeObserver = globalThis.ResizeObserver

function responseFor(config, data = {}, headers = {}) {
  return { data, status: 200, statusText: 'OK', headers, config, request: {} }
}

function user(permisos = ['recepciones']) {
  return { id: 1, usuario: 'admin', nombre: 'Administrador', rol: 'admin', permisos }
}

function employee(permisos = ['recepciones']) {
  return { id: 2, usuario: 'capturista', nombre: 'Capturista', rol: 'empleado', permisos }
}

function item(overrides = {}) {
  return {
    id: 11,
    cod_prov: 'PROV-11',
    desc: 'Cuaderno caja',
    cant: 100,
    costo: 100,
    costo_bruto: 100,
    costo_unitario: 100,
    costo_es_por_pieza: 1,
    costo_incluye_iva: 1,
    aplica_iva: 1,
    iva_tasa: 0.16,
    aplica_descuento: 0,
    aplica_descuento_manual: null,
    clave_final: 'SICAR-11',
    clave_sicar: 'SICAR-11',
    es_paquete: 1,
    piezas_por_paquete: 10,
    existencia_lapiz: 8,
    revision_pendiente: 0,
    ...overrides,
  }
}

function createAdapter({ detailsItems = [item()], requests = [], preview, uploadResponse, failFieldSave = false, catalogResult, branchEntries } = {}) {
  return async (config) => {
    requests.push(config)
    if (config.url === '/api/recepciones' && config.method === 'get') {
      return responseFor(config, {
        data: [{ id: 7, numero_remision: 'REM-7', proveedor: 'PAOLA', estado: 'PENDIENTE', fecha_carga: '2026-08-15', items: detailsItems.length }],
      })
    }
    if (config.url === '/api/recepciones/7' && config.method === 'get') {
      return responseFor(config, {
        success: true,
        proveedor: 'PAOLA',
        estado: 'PENDIENTE',
        datos: { 'REM-7': detailsItems },
      })
    }
    if (config.url === '/api/recepciones/preview-upload') {
      return responseFor(config, preview || {
        success: true,
        puedeGuardar: true,
        preview: [{
          folio: 'REM-NUEVA',
          proveedor: 'TONY',
          clasificacion: 'nuevo',
          estadoActual: null,
          puedeGuardar: true,
          resumen: { productos: 1, cajas: 0, piezas: 4, costoTotal: 110.2, articulosRevision: 0, errores: 0 },
          issues: [],
          items: [],
        }],
      })
    }
    if (config.url === '/api/recepciones/upload') {
      return responseFor(config, uploadResponse || { success: true, mensaje: 'Archivos procesados' })
    }
    if (config.url === '/api/recepciones/catalogo-exacto') {
      return responseFor(config, { data: catalogResult || null })
    }
    if (config.url === '/api/catalogo-sucursales/recepcion') {
      return responseFor(config, { success: true, data: { entries: branchEntries || [] } })
    }
    const fieldPayload = config.url === '/api/recepciones/actualizar_campo' ? JSON.parse(config.data) : null
    if (config.url === '/api/recepciones/actualizar_campo' && (typeof failFieldSave === 'function' ? failFieldSave(fieldPayload) : failFieldSave)) {
      const error = new Error('No se pudo guardar')
      error.response = { data: { error: 'No se pudo guardar' } }
      throw error
    }
    if (config.url === '/api/recepciones/generar_excel') {
      return responseFor(config, new Blob(['excel']), { 'content-disposition': 'attachment; filename="Carga.xls"' })
    }
    if (config.url === '/api/evolucion-precios') {
      return responseFor(config, {
        success: true,
        data: [{ id: 50, numero_remision: 'ANT-1', fecha_carga: '2026-07-10 10:00:00', proveedor: 'TONY', costo_unitario: 88 }],
      })
    }
    return responseFor(config, { success: true })
  }
}

function renderPage(adapter, permissions = ['recepciones'], sessionUser = user(permissions)) {
  saveSession({ token: 'signed-token', user: sessionUser })
  api.defaults.adapter = adapter
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter><Recepciones /></MemoryRouter>
    </QueryClientProvider>,
  )
}

async function openReception() {
  fireEvent.click(await screen.findByRole('button', { name: /REM-7/i }))
  return screen.findByRole('heading', { name: /Orden #REM-7/i })
}

beforeEach(() => {
  vi.spyOn(Swal, 'fire').mockResolvedValue({ isConfirmed: true })
  Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: vi.fn(() => 'blob:test') })
  Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: vi.fn() })
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
})

afterEach(() => {
  cleanup()
  clearSession()
  api.defaults.adapter = originalAdapter
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: originalInnerWidth })
  if (originalResizeObserver === undefined) delete globalThis.ResizeObserver
  else Object.defineProperty(globalThis, 'ResizeObserver', { configurable: true, value: originalResizeObserver })
  vi.restoreAllMocks()
})

describe('Recepciones presentation and cost review', () => {
  it('keeps employee capture limited to product, quantity, physical count, and box configuration', async () => {
    const requests = []
    renderPage(createAdapter({ requests }), ['recepciones'], employee())
    await openReception()

    expect(screen.getByLabelText('FACTURA Cuaderno caja')).toBeVisible()
    expect(screen.getByLabelText('FÍSICO Cuaderno caja')).toBeVisible()
    expect(screen.getByLabelText('Piezas por caja Cuaderno caja')).toBeVisible()
    expect(screen.queryByRole('group', { name: /decisión y precios/i })).not.toBeInTheDocument()
    expect(screen.queryByText(/precio compra|ganancia real|sugerido 20/i)).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /mandar a contar|finalizar|excel|eliminar|subir XML/i })).not.toBeInTheDocument()

    const quantity = screen.getByLabelText('FACTURA Cuaderno caja')
    fireEvent.change(quantity, { target: { value: '92' } })
    fireEvent.blur(quantity)
    await waitFor(() => {
      const save = requests.find((entry) => entry.url === '/api/recepciones/actualizar_campo')
      expect(JSON.parse(save.data)).toEqual({ id_item: 11, campo: 'cantidad', valor: '92' })
    })
  })

  it('lets an employee use a connected branch barcode without rendering its sale price', async () => {
    const requests = []
    renderPage(createAdapter({
      requests,
      branchEntries: [{
        sucursalId: '11111111-1111-4111-8111-111111111111',
        sucursal: 'Sucursal Centro',
        codigoBarras: '7500000000001',
        precioVenta: 24.5,
      }],
    }), ['recepciones'], employee())
    await openReception()

    const codeButton = await screen.findByRole('button', { name: /copiar y usar código 7500000000001 de Sucursal Centro/i })
    expect(codeButton).toBeVisible()
    expect(screen.queryByText('$24.50')).not.toBeInTheDocument()
    fireEvent.click(codeButton)
    expect(screen.getByLabelText('SICAR de artículo Cuaderno caja')).toHaveValue('7500000000001')
    await waitFor(() => {
      const save = requests.find((entry) => entry.url === '/api/recepciones/actualizar_campo')
      expect(JSON.parse(save.data)).toEqual({ id_item: 11, campo: 'clave_final', valor: '7500000000001' })
    })
  })

  it('states which catalog product belongs to a SICAR code without calling it a mismatch', async () => {
    renderPage(createAdapter({ detailsItems: [item({ clave_final: '106', clave_sicar: '106' })], catalogResult: {
      clave_sicar: '106',
      codigo_barras: '106',
      descripcion: 'Folder Flashfile T/C Colores',
    } }))
    await openReception()

    await waitFor(() => expect(screen.getByText('El código 106 pertenece a: Folder Flashfile T/C Colores')).toBeVisible())
    expect(screen.queryByText(/SICAR no coincide/i)).not.toBeInTheDocument()
  })

  it('searches connected branches automatically by supplier code and name without assigning a candidate', async () => {
    const requests = []
    renderPage(createAdapter({
      requests,
      detailsItems: [item({ clave_final: '', clave_sicar: '' })],
      branchEntries: [
        { sucursalId: 'branch', sucursal: 'Sucursal Centro', claveSicar: 'C1', codigoBarras: '7501', descripcion: 'Cuaderno rojo', precioVenta: 24.5 },
        { sucursalId: 'branch', sucursal: 'Sucursal Centro', claveSicar: 'C2', codigoBarras: '7502', descripcion: 'Cuaderno azul', precioVenta: 25 },
      ],
    }))
    await openReception()
    expect(await screen.findByText('Cuaderno rojo')).toBeVisible()
    expect(screen.getByText('Cuaderno azul')).toBeVisible()
    expect(screen.getByText('$24.50')).toBeVisible()
    expect(screen.getByLabelText('SICAR de artículo Cuaderno caja')).toHaveValue('')
    expect(requests.find((entry) => entry.url === '/api/catalogo-sucursales/recepcion').params)
      .toEqual({ code: 'PROV-11', supplierCode: 'PROV-11', name: 'Cuaderno caja' })
    expect(requests.some((entry) => entry.url === '/api/recepciones/actualizar_campo')).toBe(false)

    fireEvent.click(screen.getByRole('button', { name: /copiar y usar código 7502 de Sucursal Centro/i }))
    expect(screen.getByLabelText('SICAR de artículo Cuaderno caja')).toHaveValue('7502')
  })

  it('lets the user search connected branches by another supplier code or product name', async () => {
    const requests = []
    renderPage(createAdapter({ requests, branchEntries: [{ sucursalId: 'branch', sucursal: 'Centro', codigoBarras: '7501' }] }))
    await openReception()
    const search = await screen.findByLabelText('Buscar en sucursales')
    fireEvent.change(search, { target: { value: 'Lápiz rojo' } })
    await waitFor(() => {
      expect(requests.filter((entry) => entry.url === '/api/catalogo-sucursales/recepcion').at(-1).params)
        .toEqual({ code: 'Lápiz rojo', supplierCode: 'Lápiz rojo', name: 'Lápiz rojo' })
    })
    fireEvent.change(search, { target: { value: 'PROV-99' } })
    await waitFor(() => {
      expect(requests.filter((entry) => entry.url === '/api/catalogo-sucursales/recepcion').at(-1).params)
        .toEqual({ code: 'PROV-99', supplierCode: 'PROV-99', name: 'PROV-99' })
    })
    expect(screen.getByLabelText('SICAR de artículo Cuaderno caja')).toHaveValue('SICAR-11')
  })

  it('shows the four direct-capture zones with read-only price references and automatic-only gain', async () => {
    renderPage(createAdapter({
      detailsItems: [item({
        costo: 19.49,
        costo_bruto: 19.49,
        costo_unitario: 19.49,
        precio_venta_sistema: 24,
        es_paquete: 0,
        piezas_por_paquete: 1,
        aplica_descuento_manual: 0,
      })],
    }))
    await openReception()

    expect(screen.getByRole('group', { name: /factura de Cuaderno caja/i })).toBeVisible()
    expect(screen.getByRole('group', { name: /producto y SICAR de Cuaderno caja/i })).toBeVisible()
    expect(screen.getByRole('group', { name: /físico y caja de Cuaderno caja/i })).toBeVisible()
    const prices = screen.getByRole('group', { name: /decisión y precios de Cuaderno caja/i })
    fireEvent.click(within(prices).getByText('Ver precios de referencia'))
    expect(within(prices).getByText(/precio compra/i)).toBeVisible()
    expect(within(prices).getByText(/sugerido 20%/i)).toBeVisible()
    expect(within(prices).getByText(/sugerido 30%/i)).toBeVisible()
    expect(within(prices).getByText(/precio venta actual/i)).toBeVisible()
    expect(within(prices).getByText(/descuento automático 5%: según proveedor/i)).toBeVisible()
    expect(within(prices).getByText(/costo neto por pieza \$18\.52/i)).toBeVisible()
    expect(within(prices).getByText(/ganancia real \$5\.48 · 29\.6%/i)).toBeVisible()
    expect(within(prices).queryByText(/excepción manual/i)).not.toBeInTheDocument()
    expect(within(prices).queryByRole('spinbutton', { name: /sugerido|venta actual/i })).not.toBeInTheDocument()
  })

  it('recalculates the box cost from the captured piece cost without changing that input', async () => {
    renderPage(createAdapter({ detailsItems: [item({ costo: 10, costo_unitario: 10, piezas_por_paquete: 12, costo_es_por_pieza: 1 })] }))
    await openReception()

    const costInput = screen.getByRole('spinbutton', { name: /COSTO FINAL Cuaderno caja/i })
    const boxInput = screen.getByRole('spinbutton', { name: /Piezas por caja Cuaderno caja/i })
    expect(costInput).toHaveValue(10)
    expect(screen.getByText('Capturado: $10.00 × 12 piezas = $120.00 por caja')).toBeVisible()
    expect(screen.getByText('Costo neto por caja $114.00')).toBeVisible()

    fireEvent.change(boxInput, { target: { value: '6' } })
    expect(screen.getByText('Capturado: $10.00 × 6 piezas = $60.00 por caja')).toBeVisible()
    expect(screen.getByText('Costo neto por caja $57.00')).toBeVisible()
    expect(costInput).toHaveValue(10)

    fireEvent.click(screen.getByRole('checkbox', { name: /Es caja Cuaderno caja/i }))
    expect(screen.getByText('Costo neto por pieza $9.50')).toBeVisible()
    expect(costInput).toHaveValue(10)
    await waitFor(() => expect(screen.getByRole('button', { name: /finalizar recepción/i })).toBeEnabled())
  })

  it('preserves a historical box cost and changes the box size without a separate cost write', async () => {
    const requests = []
    renderPage(createAdapter({ requests, detailsItems: [item({ costo: 120, costo_unitario: 120, piezas_por_paquete: 12, costo_es_por_pieza: null })] }))
    await openReception()

    const costInput = screen.getByRole('spinbutton', { name: /COSTO FINAL Cuaderno caja/i })
    const boxInput = screen.getByRole('spinbutton', { name: /Piezas por caja Cuaderno caja/i })
    expect(costInput).toHaveValue(10)
    expect(screen.getByText('Capturado: $10.00 × 12 piezas = $120.00 por caja')).toBeVisible()
    expect(requests.filter((entry) => entry.url === '/api/recepciones/actualizar_campo')).toHaveLength(0)

    fireEvent.change(boxInput, { target: { value: '6' } })
    fireEvent.blur(boxInput)
    expect(screen.getByText('Capturado: $10.00 × 6 piezas = $60.00 por caja')).toBeVisible()
    await waitFor(() => {
      const updates = requests.filter((entry) => entry.url === '/api/recepciones/actualizar_campo').map((entry) => JSON.parse(entry.data))
      expect(updates).toEqual([{ id_item: 11, campo: 'piezas_por_paquete', valor: '6' }])
    })
    expect(costInput).toHaveValue(10)
  })

  it('keeps each capture card focused on direct fields with icon-only accessible deletion', async () => {
    renderPage(createAdapter())
    await openReception()

    expect(screen.queryAllByRole('checkbox', { name: /seleccionar todo|seleccionar Cuaderno caja/i })).toHaveLength(0)
    expect(screen.queryByText(/seleccionados/i)).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /más opciones de Cuaderno caja/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /compras previas/i })).not.toBeInTheDocument()
    expect(screen.getByTitle('Cuaderno caja')).toHaveClass('line-clamp-2')

    const deleteButton = screen.getByRole('button', { name: 'Eliminar Cuaderno caja' })
    expect(deleteButton).toBeVisible()
    expect(within(deleteButton).queryByText(/eliminar artículo/i)).not.toBeInTheDocument()
  })

  it('removes the six summary cards and sends an article to the rectification queue', async () => {
    const requests = []
    renderPage(createAdapter({ requests }))
    await openReception()

    expect(screen.queryByRole('region', { name: /resumen de recepción/i })).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /mandar a contar Cuaderno caja/i }))

    await waitFor(() => {
      const request = requests.find((entry) => entry.url === '/api/recepciones/enviar-a-rectificar')
      expect(request).toBeTruthy()
      expect(JSON.parse(request.data)).toEqual({ id_item: 11 })
    })
  })

  it('uses a readable four-zone matrix in the 690px capture area left at a 1366px viewport', async () => {
    let resizeCallback
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1366 })
    Object.defineProperty(globalThis, 'ResizeObserver', {
      configurable: true,
      value: class ResizeObserver {
        constructor(callback) { resizeCallback = callback }
        observe() {}
        disconnect() {}
      },
    })
    renderPage(createAdapter())
    await openReception()

    const captureGrid = screen.getByRole('group', { name: /cuatro zonas de captura de Cuaderno caja/i })
    act(() => resizeCallback([{ target: captureGrid, contentRect: { width: 690 } }]))

    expect(window.innerWidth).toBe(1366)
    expect(captureGrid).toHaveAttribute('data-capture-layout', 'matrix')
    expect(captureGrid).toHaveStyle({ gridTemplateColumns: 'repeat(2, minmax(0, 1fr))' })
    expect(captureGrid.querySelectorAll(':scope > section[role="group"]')).toHaveLength(4)
  })

  it('keeps an earlier failed field save visible after another field saves successfully', async () => {
    renderPage(createAdapter({
      failFieldSave: ({ campo }) => campo === 'costo_unitario',
    }))
    await openReception()

    const cost = screen.getByLabelText('COSTO FINAL Cuaderno caja')
    const physical = screen.getByLabelText('FÍSICO Cuaderno caja')
    fireEvent.change(cost, { target: { value: '99' } })
    fireEvent.blur(cost)
    fireEvent.change(physical, { target: { value: '9' } })
    fireEvent.blur(physical)

    await waitFor(() => expect(screen.getByRole('status', { name: 'Estado de guardado' })).toHaveTextContent(/no se pudieron guardar los cambios/i))
  })

  it('keeps invoice notes available behind their own accessible disclosure', async () => {
    renderPage(createAdapter())
    await openReception()

    const invoiceOptions = screen.getByRole('button', { name: /más opciones de factura/i })
    expect(invoiceOptions).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByLabelText(/^Nota$/i)).not.toBeInTheDocument()

    fireEvent.click(invoiceOptions)

    expect(invoiceOptions).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByLabelText(/^Nota$/i)).toBeVisible()
  })

  it('shows exact box math, invoice/physical difference, and automatic discounts despite legacy overrides', async () => {
    const detailsItems = [
      item(),
      item({
        id: 12,
        cod_prov: 'PROV-12',
        desc: 'Pluma individual',
        cant: 5,
        costo: 50,
        costo_bruto: 50,
        costo_unitario: 50,
        clave_final: 'SICAR-12',
        clave_sicar: 'SICAR-12',
        es_paquete: 0,
        piezas_por_paquete: 1,
        existencia_lapiz: 7,
        aplica_descuento: 1,
        aplica_descuento_manual: 0,
      }),
    ]
    renderPage(createAdapter({ detailsItems }))
    await openReception()

    expect(screen.getByText('100 piezas ÷ 10 = 10 cajas')).toBeVisible()
    expect(screen.getByText('Factura 10 cajas · Físico 8 · Diferencia -2 cajas')).toBeVisible()
    expect(screen.getAllByText('Descuento automático 5%: según proveedor')).toHaveLength(2)
    expect(screen.getByText('Costo neto por caja $950.00')).toBeVisible()
    expect(screen.getByText('Factura 5 piezas · Físico 7 · Diferencia +2 piezas')).toBeVisible()
    expect(screen.getByText('Costo neto por pieza $47.50')).toBeVisible()
    expect(screen.queryByText(/excepción manual/i)).not.toBeInTheDocument()

    expect(screen.queryByRole('region', { name: /resumen de recepción/i })).not.toBeInTheDocument()
    expect(screen.getByText(/paola aplica 5% a todos los artículos/i)).toBeVisible()
    expect(screen.queryByRole('spinbutton', { name: /dto/i })).not.toBeInTheDocument()
  })

  it('lists only blocking errors before finalization and keeps optional review out of the action list', async () => {
    renderPage(createAdapter({ detailsItems: [item({ clave_final: '', clave_sicar: '', costo: 0, costo_unitario: 0, piezas_por_paquete: 0 })] }))
    await openReception()

    const review = screen.getByRole('region', { name: /revisión antes de finalizar/i })
    expect(within(review).queryByText(/falta clave SICAR/i)).not.toBeInTheDocument()
    expect(within(review).getByText(/costo debe ser mayor que cero/i)).toBeVisible()
    expect(within(review).getByText(/configuración de caja no es válida/i)).toBeVisible()
    expect(screen.getByRole('button', { name: /finalizar/i })).toBeDisabled()
  })

  it('explains the automatic discount rule for the selected supplier instead of showing a fixed discount', async () => {
    renderPage(createAdapter())
    await openReception()

    expect(screen.getByText(/paola aplica 5% a todos los artículos/i)).toBeVisible()
    fireEvent.change(screen.getByLabelText(/^proveedor$/i), { target: { value: 'custom' } })
    expect(screen.getByText(/5% de descuento · Sin IVA/i)).toBeVisible()
    await waitFor(() => expect(screen.getByLabelText(/^proveedor$/i)).toBeEnabled())
    fireEvent.change(screen.getByLabelText(/^proveedor$/i), { target: { value: 'paola' } })
    expect(screen.getByText(/paola aplica 5% a todos los artículos/i)).toBeVisible()
    await waitFor(() => expect(screen.getByLabelText(/^proveedor$/i)).toBeEnabled())
  })

  it('keeps a long validation list compact until the user expands it', async () => {
    renderPage(createAdapter({
      detailsItems: [
        item({ id: 11, clave_final: '', clave_sicar: '', costo: 0, costo_unitario: 0, piezas_por_paquete: 0 }),
        item({ id: 12, desc: 'Segundo artículo sin revisar', clave_final: '', clave_sicar: '', costo: 0, costo_unitario: 0, piezas_por_paquete: 0 }),
        item({ id: 13, desc: 'Tercer artículo sin revisar', clave_final: '', clave_sicar: '', costo: 0, costo_unitario: 0, piezas_por_paquete: 0 }),
      ],
    }))
    await openReception()

    const review = screen.getByRole('region', { name: /revisión antes de finalizar/i })
    expect(within(review).getByRole('button', { name: /ver los \d+ problemas/i })).toBeVisible()
    expect(within(review).queryByText(/Tercer artículo sin revisar/i)).not.toBeInTheDocument()
    fireEvent.click(within(review).getByRole('button', { name: /ver los \d+ problemas/i }))
    expect(within(review).getAllByText(/Tercer artículo sin revisar/i)).toHaveLength(2)
  })

  it('keeps missing physical count optional while rejected items remain blocking', async () => {
    renderPage(createAdapter({
      detailsItems: [item({ existencia_lapiz: 0, revision_pendiente: 2 })],
    }))
    await openReception()

    const review = screen.getByRole('region', { name: /revisión antes de finalizar/i })
    expect(within(review).queryByText(/conteo físico debe ser mayor que cero/i)).not.toBeInTheDocument()
    expect(within(review).getByText(/artículo rechazado/i)).toBeVisible()
    expect(screen.getByRole('button', { name: /finalizar/i })).toBeDisabled()
    expect(screen.queryByRole('button', { name: /restaurar Cuaderno caja/i })).not.toBeInTheDocument()
  })

  it('exports with physical count disabled by default', async () => {
    const requests = []
    renderPage(createAdapter({ requests }))
    await openReception()

    const physicalExport = screen.getByRole('checkbox', { name: /incluir conteo físico/i })
    expect(physicalExport).not.toBeChecked()
    fireEvent.click(screen.getByRole('button', { name: /excel/i }))

    await waitFor(() => {
      const request = requests.find((entry) => entry.url === '/api/recepciones/generar_excel')
      expect(JSON.parse(request.data)).toEqual({ remision_id: 'REM-7', incluir_fisico: false })
    })
  })
})

describe('Recepciones preview and context', () => {
  it('previews selected XML files before enabling the definitive import', async () => {
    const requests = []
    renderPage(createAdapter({ requests }))
    fireEvent.click(await screen.findByRole('button', { name: /subir XML/i }))
    const file = new File(['<xml/>'], 'factura.xml', { type: 'application/xml' })
    fireEvent.change(screen.getByLabelText(/archivos XML o CSV/i), { target: { files: [file] } })
    fireEvent.click(screen.getByRole('button', { name: /revisar archivos/i }))

    expect(await screen.findByText('REM-NUEVA')).toBeVisible()
    expect(screen.getByText(/nuevo/i)).toBeVisible()
    expect(screen.getByText(/1 artículo · 4 piezas · \$110\.20/i)).toBeVisible()
    expect(screen.getByRole('button', { name: /importar 1 archivo/i })).toBeEnabled()
    expect(requests.some((request) => request.url === '/api/recepciones/upload')).toBe(false)
  })

  it('blocks definitive import when an earlier field save failed', async () => {
    const requests = []
    renderPage(createAdapter({ requests, failFieldSave: true }))
    await openReception()

    const physicalInput = screen.getByLabelText('FÍSICO Cuaderno caja')
    fireEvent.change(physicalInput, { target: { value: '9' } })
    fireEvent.blur(physicalInput)
    await waitFor(() => expect(requests.some((entry) => entry.url === '/api/recepciones/actualizar_campo')).toBe(true))

    fireEvent.click(screen.getByRole('button', { name: /subir XML/i }))
    const file = new File(['<xml/>'], 'reimport.xml', { type: 'application/xml' })
    fireEvent.change(screen.getByLabelText(/archivos XML o CSV/i), { target: { files: [file] } })
    fireEvent.click(screen.getByRole('button', { name: /revisar archivos/i }))
    await screen.findByText('REM-NUEVA')
    fireEvent.click(screen.getByRole('button', { name: /importar 1 archivo/i }))

    await waitFor(() => expect(Swal.fire).toHaveBeenCalledWith(expect.objectContaining({ title: 'Cambios sin guardar' })))
    expect(requests.some((entry) => entry.url === '/api/recepciones/upload')).toBe(false)
  })

  it('refetches the open detail after reimporting the same reception', async () => {
    const requests = []
    renderPage(createAdapter({
      requests,
      uploadResponse: { success: true, mensaje: 'Actualizada', id_remision: 7 },
    }))
    await openReception()

    fireEvent.click(screen.getByRole('button', { name: /subir XML/i }))
    const file = new File(['<xml/>'], 'reimport.xml', { type: 'application/xml' })
    fireEvent.change(screen.getByLabelText(/archivos XML o CSV/i), { target: { files: [file] } })
    fireEvent.click(screen.getByRole('button', { name: /revisar archivos/i }))
    await screen.findByText('REM-NUEVA')
    fireEvent.click(screen.getByRole('button', { name: /importar 1 archivo/i }))

    await waitFor(() => {
      expect(requests.filter((entry) => entry.url === '/api/recepciones/7' && entry.method === 'get')).toHaveLength(2)
    })
  })

})
