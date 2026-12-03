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

it('shows actual global and employee progress, unassigned products and recounts', () => {
  render(<InventoryOverview summary={summary} onNavigate={vi.fn()} />)
  expect(screen.getByText('50%')).toBeVisible()
  expect(screen.getByText('83%')).toBeVisible()
  expect(screen.getByText('María')).toBeVisible()
  expect(screen.getByText('C, P')).toBeVisible()
  expect(screen.getByText('4 productos sin responsable')).toBeVisible()
  expect(screen.getByText('1 producto para reconteo')).toBeVisible()
})

it('explains separate new and accumulated exports and prevents empty new download', () => {
  const download = vi.fn()
  render(<InventoryDownloads summary={{ ...summary, exportacion: { nuevos: 0, total: 6 } }} onDownload={download} />)
  expect(screen.getByRole('button', { name: 'Descargar lote nuevo' })).toBeDisabled()
  fireEvent.click(screen.getByRole('button', { name: 'Descargar todo lo aprobado' }))
  expect(download).toHaveBeenCalledWith('total')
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
