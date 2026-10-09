import { useState } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import '@testing-library/jest-dom/vitest'
import { afterEach, describe, expect, it, vi } from 'vitest'
import api from '@/lib/api'
import { toast } from 'sonner'
import CreatePriceNoticeDialog from './CreatePriceNoticeDialog'

const originalAdapter = api.defaults.adapter
const clients = []
const item = { id: 9, desc: 'Cuaderno', clave_final: 'SICAR-9', precio_venta_sistema: 20, costo_unitario: 8 }

function response(config, data = {}) {
  return { config, data, status: 200, statusText: 'OK', headers: {} }
}

function renderDialog(adapter, product = item) {
  api.defaults.adapter = adapter
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  clients.push(client)
  function Harness() {
    const [open, setOpen] = useState(true)
    return open ? <CreatePriceNoticeDialog item={product} onClose={() => setOpen(false)} /> : <p>Aviso enviado</p>
  }
  render(<QueryClientProvider client={client}><Harness /></QueryClientProvider>)
  return client
}

afterEach(() => {
  cleanup()
  clients.splice(0).forEach((client) => client.clear())
  api.defaults.adapter = originalAdapter
  vi.restoreAllMocks()
})

describe('Price notice creation', () => {
  it('uses the sale price and rejects a non-increasing price before posting', async () => {
    const adapter = vi.fn()
    renderDialog(adapter)
    expect(screen.getByLabelText('Precio de venta anterior')).toHaveValue(20)
    fireEvent.change(screen.getByLabelText('Nuevo precio de venta'), { target: { value: '19' } })
    fireEvent.click(screen.getByRole('button', { name: 'Enviar aviso' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(/debe ser mayor/i)
    expect(adapter).not.toHaveBeenCalled()
  })

  it.each([null, 0])('requires the prior sale price when its reference is %s and never copies the purchase cost', (precio_venta_sistema) => {
    renderDialog(vi.fn(), { ...item, precio_venta_sistema, costo_unitario: 123 })
    expect(screen.getByLabelText('Precio de venta anterior')).toHaveValue(null)
    expect(screen.getByText(/consulta el precio actual en SICAR/i)).toBeVisible()
  })

  it('reports an offline notice as saved pending synchronization', async () => {
    const message = vi.spyOn(toast, 'success')
    renderDialog(async (config) => response(config, { success: true, data: { id: 'notice-offline', sincronizacionPendiente: true } }))
    fireEvent.change(screen.getByLabelText('Nuevo precio de venta'), { target: { value: '25' } })
    fireEvent.click(screen.getByRole('button', { name: 'Enviar aviso' }))
    await screen.findByText('Aviso enviado')
    expect(message).toHaveBeenCalledWith('Aviso guardado. Se compartirá al sincronizar con la Central.')
  })

  it('prevents duplicate submissions, retains its key after an error, and refreshes notice queries on success', async () => {
    const requests = []
    let rejectFirst
    const first = new Promise((_resolve, reject) => { rejectFirst = reject })
    const client = renderDialog(async (config) => {
      requests.push(config)
      if (requests.length === 1) return first
      return response(config, { success: true, data: { id: 'notice-1' } })
    })
    const invalidation = vi.spyOn(client, 'invalidateQueries')
    fireEvent.change(screen.getByLabelText('Nuevo precio de venta'), { target: { value: '25.50' } })
    fireEvent.change(screen.getByLabelText('Nota para las sucursales (opcional)'), { target: { value: '  Cambiar etiqueta  ' } })
    const form = screen.getByRole('button', { name: 'Enviar aviso' }).closest('form')
    fireEvent.submit(form)
    fireEvent.submit(form)
    await waitFor(() => expect(requests).toHaveLength(1))
    expect(screen.getByRole('button', { name: /enviando aviso/i })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Cancelar' })).toBeDisabled()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.getByRole('dialog')).toBeVisible()
    await act(async () => rejectFirst({ response: { status: 503, data: { error: 'Sin conexión temporal' } } }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Sin conexión temporal')
    fireEvent.click(screen.getByRole('button', { name: 'Enviar aviso' }))
    expect(await screen.findByText('Aviso enviado')).toBeVisible()
    expect(requests).toHaveLength(2)
    const bodies = requests.map((request) => JSON.parse(request.data))
    expect(bodies[0]).toEqual({ itemId: 9, precioAnterior: 20, precioNuevo: 25.5, nota: 'Cambiar etiqueta', idempotencyKey: expect.any(String) })
    expect(bodies[1]).toEqual(bodies[0])
    expect(bodies[0].idempotencyKey).toMatch(/^[0-9a-f-]{36}$/)
    expect(invalidation).toHaveBeenCalledWith({ queryKey: ['avisos-precios'] })
  })
})
