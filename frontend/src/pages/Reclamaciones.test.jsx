import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import '@testing-library/jest-dom/vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, expect, it, vi } from 'vitest'
import { clearSession, saveSession } from '@/auth/session'
import api from '@/lib/api'
import Reclamaciones from './Reclamaciones'

vi.mock('@/lib/api', () => ({
  default: { get: vi.fn(), post: vi.fn() },
}))
vi.mock('sweetalert2', () => ({ default: { fire: vi.fn().mockResolvedValue({}) } }))

afterEach(() => {
  cleanup()
  clearSession()
  vi.clearAllMocks()
})

it('calls the incident workspace rectification and recount instead of rejected products', async () => {
  saveSession({
    token: 'signed-token',
    user: { id: 1, usuario: 'admin', nombre: 'Administrador', rol: 'admin', permisos: ['reclamaciones'] },
  })
  api.get.mockResolvedValue({ data: { data: [] } })
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })

  render(
    <QueryClientProvider client={queryClient}>
      <Reclamaciones />
    </QueryClientProvider>,
  )

  expect(screen.getByRole('heading', { name: /rectificación y re-conteo/i })).toBeVisible()
  expect(screen.getByText(/artículos por rectificar/i)).toBeVisible()
  expect(screen.queryByText(/productos rechazados/i)).not.toBeInTheDocument()
})

it('filters folios and saves the selected article count with the original API payload', async () => {
  saveSession({ token: 'signed-token', user: { id: 1, usuario: 'admin', nombre: 'Administrador', rol: 'admin', permisos: ['reclamaciones'] } })
  const rows = [
    { id: 7, numero_remision: 'REM-7', fecha_carga: '2026-10-01', items_pendientes: 1 },
    { id: 8, numero_remision: 'REM-8', fecha_carga: '2026-10-02', items_pendientes: 1 },
  ]
  api.get.mockImplementation(async (url) => url === '/api/reclamaciones'
    ? { data: { data: rows } }
    : { data: { items: [{ id: 71, descripcion_original: 'Cuaderno azul', codigo_proveedor: 'PROV-71', existencia_lapiz: 0 }] } })
  api.post.mockResolvedValue({ data: { success: true } })
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(<QueryClientProvider client={queryClient}><Reclamaciones /></QueryClientProvider>)
  await screen.findByRole('button', { name: /REM-8/i })
  fireEvent.change(screen.getByRole('searchbox', { name: /buscar folio pendiente/i }), { target: { value: 'rem-7' } })
  expect(screen.queryByRole('button', { name: /REM-8/i })).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: /REM-7/i }))
  const count = await screen.findByRole('spinbutton', { name: /conteo físico de cuaderno azul/i })
  expect(count).toHaveValue(0)
  fireEvent.change(count, { target: { value: '4' } })
  fireEvent.click(screen.getByRole('button', { name: /guardar conteo de cuaderno azul/i }))
  await waitFor(() => expect(api.post).toHaveBeenCalledWith('/api/reclamaciones/recontar', { id_item: 71, nuevo_valor: 4 }))
  await waitFor(() => expect(screen.getByRole('button', { name: /guardar conteo de cuaderno azul/i })).toBeEnabled())
})
