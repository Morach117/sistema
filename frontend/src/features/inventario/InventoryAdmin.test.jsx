import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import '@testing-library/jest-dom/vitest'
import { afterEach, expect, it, vi } from 'vitest'
import api from '@/lib/api'
import InventoryOverview from './InventoryOverview'
import InventoryPhotos from './InventoryPhotos'
import InventoryDownloads from './InventoryDownloads'

const originalAdapter = api.defaults.adapter
afterEach(() => { cleanup(); api.defaults.adapter = originalAdapter; vi.restoreAllMocks() })
const summary = {
  inventario: { id: 1, nombre: 'Noviembre', estado: 'abierto' },
  letras: [
    { letra: 'C', total: 4, contados: 3, usuario_id: 7, empleado: 'María', estado: 'pendiente', reconteos: 1 },
    { letra: 'P', total: 2, contados: 2, usuario_id: 7, empleado: 'María', estado: 'en_revision', reconteos: 0 },
    { letra: 'L', total: 4, contados: 0, usuario_id: null, estado: null },
  ], exportacion: { nuevos: 2, total: 6 },
}

it('shows actual global and employee progress, unassigned products, recounts, and syncs new catalog products', async () => {
  const synced = vi.fn()
  const posts = []
  api.defaults.adapter = async (config) => {
    posts.push({ method: config.method, url: config.url })
    return { config, status: 200, headers: {}, data: { success: true, data: { id: 1, agregados: 3 } } }
  }
  render(<InventoryOverview summary={summary} onNavigate={vi.fn()} onSynced={synced} />)
  expect(screen.getByText('50%')).toBeVisible()
  expect(screen.getByText('83%')).toBeVisible()
  expect(screen.getByText('María')).toBeVisible()
  expect(screen.getByText('C, P')).toBeVisible()
  expect(screen.getByText('4 productos sin responsable')).toBeVisible()
  expect(screen.getByText('1 producto para reconteo')).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: 'Sincronizar catálogo' }))
  expect(await screen.findByRole('status')).toHaveTextContent('Se agregaron 3 productos nuevos del catálogo a esta jornada.')
  expect(posts).toEqual([{ method: 'post', url: '/api/inventario/1/sincronizar-catalogo' }])
  expect(synced).toHaveBeenCalledOnce()
})

it('explains separate new and accumulated exports and prevents empty new download', () => {
  api.defaults.adapter = async (config) => ({ config, status: 200, headers: {}, data: { success: true, data: { inventario: summary.inventario, lotes: [] } } })
  const download = vi.fn()
  render(<InventoryDownloads summary={{ ...summary, exportacion: { nuevos: 0, total: 6 } }} onDownload={download} />)
  expect(screen.getByRole('button', { name: 'Descargar lote nuevo' })).toBeDisabled()
  fireEvent.click(screen.getByRole('button', { name: 'Descargar todo lo aprobado' }))
  expect(download).toHaveBeenCalledWith('total')
})

it('shows a searchable preview of new batch and accumulated products with timestamps and allows editing or recounting exported items', async () => {
  const requests = []
  const puts = []
  const onAction = vi.fn()
  const onChanged = vi.fn()
  api.defaults.adapter = async (config) => {
    if (config.method === 'put') {
      puts.push({ url: config.url, payload: JSON.parse(config.data) })
      return { config, status: 200, headers: {}, data: { success: true, data: { id: 4, cantidad: 12, version: 3, validado: true } } }
    }
    if (config.url.endsWith('/exportar/historial')) {
      return { config, status: 200, headers: {}, data: { success: true, data: { inventario: summary.inventario, lotes: [] } } }
    }
    requests.push({ url: config.url, params: config.params })
    return {
      config,
      status: 200,
      headers: {},
      data: {
        success: true,
        data: {
          inventario: summary.inventario,
          tipo: config.params.tipo,
          resumen: { total: 2, validados: 1, ceros: 1, letras_aprobadas: 0 },
          productos: [
            { id: 4, version: 2, letra: 'B', clave_sicar: 'B-1', codigo_barras: '7501', descripcion: 'Bolígrafo', existencia: 10, cantidad: 10, diferencia: 0, empleado: 'María', observacion: 'Caja', origen: 'validado', descargado: false, contado_en: '2026-12-16T15:10:00.000Z', verificado_en: '2026-12-16T16:25:00.000Z', verificado_por: 'Admin' },
            { id: 5, version: 3, letra: 'B', clave_sicar: 'B-2', codigo_barras: '7502', descripcion: 'Abaco Barrilito', existencia: 13, cantidad: 0, diferencia: -13, empleado: 'María', observacion: '', origen: 'cero_completado', descargado: true, contado_en: '2026-12-16T15:15:00.000Z', verificado_en: null, verificado_por: 'Admin' },
          ],
        },
      },
    }
  }
  render(<InventoryDownloads summary={{ ...summary, exportacion: { nuevos: 2, total: 2 } }} onDownload={vi.fn()} onAction={onAction} onChanged={onChanged} />)
  fireEvent.click(screen.getByRole('button', { name: 'Ver productos de lote nuevo' }))
  expect(await screen.findByText('Vista previa: Lote nuevo')).toBeVisible()
  expect(screen.getByText(/2 productos · 1 validado · 1 en cero completados/)).toBeVisible()
  expect(screen.getByText('Bolígrafo')).toBeVisible()
  expect(screen.getByText('Abaco Barrilito')).toBeVisible()
  expect(screen.getAllByText('Contado:').length).toBeGreaterThanOrEqual(2)
  expect(screen.getAllByText('Verificado:').length).toBeGreaterThanOrEqual(2)
  expect(screen.getByText(/Sin registro de hora/)).toBeVisible()

  fireEvent.click(screen.getByRole('button', { name: 'Modificar cantidad de Bolígrafo' }))
  fireEvent.change(screen.getByLabelText(/Nueva cantidad/), { target: { value: '12' } })
  fireEvent.click(screen.getByRole('button', { name: 'Guardar cantidad' }))
  await waitFor(() => expect(puts).toEqual([{ url: '/api/inventario/partidas/4', payload: { cantidad: '12', observacion: 'Caja', version: 2 } }]))
  expect(onChanged).toHaveBeenCalledOnce()

  fireEvent.click(screen.getByRole('button', { name: 'Con diferencia (1)' }))
  expect(screen.queryByText('Bolígrafo')).toBeNull()
  expect(screen.getByText('Abaco Barrilito')).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: 'Ver productos de inventario acumulado' }))
  expect(await screen.findByText('Vista previa: Inventario acumulado')).toBeVisible()
  expect(screen.getByText('En lote nuevo')).toBeVisible()
  expect(screen.getByText('Ya descargado')).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: 'Pedir otro conteo de Abaco Barrilito' }))
  expect(onAction).toHaveBeenCalledWith(expect.objectContaining({
    url: '/api/inventario/partidas/5/reconteo',
    payload: { version: 3 },
  }))
  expect(requests).toEqual([
    { url: '/api/inventario/1/exportar/previa', params: { tipo: 'nuevo' } },
    { url: '/api/inventario/1/exportar/previa', params: { tipo: 'nuevo' } },
    { url: '/api/inventario/1/exportar/previa', params: { tipo: 'total' } },
  ])
})

it('shows new batch download history with count/verify timestamps and allows re-downloading a past batch', async () => {
  const loteId = '11111111-1111-4111-8111-111111111111'
  const downloadedUrls = []
  Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: vi.fn(() => 'blob:lote') })
  Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: vi.fn() })
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
  api.defaults.adapter = async (config) => {
    if (config.url === `/api/inventario/1/exportar/historial/${loteId}`) {
      downloadedUrls.push({ url: config.url, responseType: config.responseType })
      return { config, status: 200, headers: {}, data: new Blob(['xlsx']) }
    }
    return {
      config,
      status: 200,
      headers: {},
      data: {
        success: true,
        data: {
          inventario: summary.inventario,
          lotes: [{
            lote_id: loteId,
            numero: 1,
            descargado_en: '2026-12-16T18:30:00.000Z',
            descargado_por: 'Administrador',
            total: 1,
            letras: ['C'],
            productos: [{
              id: 8, version: 2, letra: 'C', clave_sicar: 'C-1', codigo_barras: '7508',
              descripcion: 'Cuaderno profesional', existencia: 5, cantidad: 7, diferencia: 2,
              empleado: 'María', verificado_por: 'Administrador', origen: 'validado',
              contado_en: '2026-12-16T16:15:00.000Z', verificado_en: '2026-12-16T17:45:00.000Z',
            }],
          }],
        },
      },
    }
  }
  render(<InventoryDownloads summary={summary} onDownload={vi.fn()} />)
  expect(await screen.findByText(/Lote #1/)).toBeVisible()
  expect(screen.getByText(/Letras: C · Descargado por Administrador/)).toBeVisible()

  fireEvent.click(screen.getByRole('button', { name: 'Ver productos (1)' }))
  expect(await screen.findByText('Cuaderno profesional')).toBeVisible()
  expect(screen.getByText(/\(María\)/)).toBeVisible()
  expect(screen.getByText(/\(Administrador\)/)).toBeVisible()

  fireEvent.click(screen.getByRole('button', { name: 'Volver a descargar' }))
  await waitFor(() => expect(downloadedUrls).toEqual([{ url: `/api/inventario/1/exportar/historial/${loteId}`, responseType: 'blob' }]))
  expect(click).toHaveBeenCalledOnce()
})

it('updates individual photo permission through the server', async () => {
  const updates = []
  api.defaults.adapter = async (config) => {
    if (config.method === 'put') updates.push(JSON.parse(config.data))
    const data = config.url.includes('permisos-fotografias')
      ? (config.method === 'put' ? { permitido: true } : [{ id: 7, nombre: 'María', usuario: 'maria', puede_subir_fotos: updates.length > 0 }])
      : { productos: [], total: 0 }
    return { config, data: { success: true, data }, status: 200, headers: {} }
  }
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(<QueryClientProvider client={client}><InventoryPhotos /></QueryClientProvider>)
  fireEvent.click(await screen.findByRole('checkbox', { name: 'Permitir fotografías a María' }))
  await waitFor(() => expect(updates).toEqual([{ permitido: true }]))
  await waitFor(() => expect(screen.getByRole('checkbox', { name: 'Permitir fotografías a María' })).toBeChecked())
  client.clear()
})

it('shows a permission change immediately and restores it when the server rejects it', async () => {
  let rejectUpdate
  api.defaults.adapter = async (config) => {
    if (config.method === 'put') return new Promise((_resolve, reject) => { rejectUpdate = () => reject({ response: { status: 503, data: { error: 'Servidor no disponible' } } }) })
    return { config, data: { success: true, data: config.url.includes('permisos') ? [{ id: 7, nombre: 'María', usuario: 'maria', puede_subir_fotos: false }] : { productos: [], total: 0 } }, status: 200, headers: {} }
  }
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  render(<QueryClientProvider client={client}><InventoryPhotos /></QueryClientProvider>)
  const checkbox = await screen.findByRole('checkbox', { name: 'Permitir fotografías a María' })
  fireEvent.click(checkbox)
  expect(checkbox).toBeChecked()
  await waitFor(() => expect(rejectUpdate).toBeTypeOf('function'))
  rejectUpdate()
  await waitFor(() => expect(checkbox).not.toBeChecked())
  expect(await screen.findByRole('alert')).toHaveTextContent('Servidor no disponible')
  client.clear()
})
