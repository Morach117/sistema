import { useState } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import '@testing-library/jest-dom/vitest'
import { afterEach, describe, expect, it, vi } from 'vitest'
import api from '@/lib/api'
import { clearSession, saveSession } from '@/auth/session'
import MejoresCompradoresDialog from './MejoresCompradoresDialog'

const originalAdapter = api.defaults.adapter
const evolution = { mesesDisponibles: ['2026-10', '2026-09', '2025-06'], evolucion: [{mes: '2025-06', totalCompras: 2, totalGastado: 300, ticketPromedio: 150}, {mes: '2026-09', totalCompras: 12, totalGastado: 18000, ticketPromedio: 1500}, {mes: '2026-10', totalCompras: 0, totalGastado: 0, ticketPromedio: 0}] }
const buyers = [
  { id: 'one', nombre: 'Papelería La Estrella y Distribuciones del Centro', telefono: '5551234567', correo: 'ventas@estrella.test', activo: true, estadisticas: { totalCompras: 8, totalGastado: 12000, ticketPromedio: 1500, ultimaCompra: '2026-10-01T10:00:00Z' } },
  { id: 'two', nombre: 'Ana López', activo: false, estadisticas: { totalCompras: 4, totalGastado: 6000, ticketPromedio: 1500, ultimaCompra: '2026-09-30T10:00:00Z' } },
]

function response(config, data) {
  return { config, data, status: 200, statusText: 'OK', headers: {} }
}

function result(rows = buyers, overrides = {}) {
  return {
    success: true,
    data: rows,
    paginacion: { pagina: 1, limite: 25, total: 40, totalPaginas: 2 },
    resumen: { clientesConCompras: 40, totalCompras: 160, totalGastado: 240000, ticketPromedio: 1500 },
    ...overrides,
  }
}

function Harness({ onSelectClient, initialOpen = true }) {
  const [open, setOpen] = useState(initialOpen)
  return <><button data-client-ranking-trigger onClick={() => setOpen(true)}>Mejores compradores</button><MejoresCompradoresDialog open={open} onOpenChange={setOpen} onSelectClient={onSelectClient} sessionScope="1:admin" /></>
}

function renderModal(adapter, props = {}) {
  saveSession({ token: 'signed-token', user: { id: 1, usuario: 'admin', nombre: 'Administrador', rol: 'admin', permisos: ['clientes'] } })
  api.defaults.adapter = (config) => {
    if (config.url === '/api/clientes/analisis') return Promise.resolve(response(config, {success:true, data:evolution}))
    if (config.url.startsWith('/api/clientes/') && !config.url.endsWith('/ranking')) {
      const buyer = buyers.find((item) => config.url.includes(item.id))
      if (config.url.endsWith('/compras')) return Promise.resolve(response(config, {success:true,data:[{id:'purchase',folio_ticket:'SEPT-1',total:1500,fecha_compra:'2026-09-10T18:00:00Z'}],paginacion:{pagina:1,total:1,totalPaginas:1}}))
      return Promise.resolve(response(config, {success:true,data:buyer}))
    }
    return adapter(config)
  }
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(<QueryClientProvider client={queryClient}><Harness onSelectClient={vi.fn()} {...props} /></QueryClientProvider>)
}

afterEach(() => {
  cleanup()
  clearSession()
  api.defaults.adapter = originalAdapter
  vi.restoreAllMocks()
})

describe('Mejores compradores dialog', () => {
  it('loads only on open, shows complete filtered totals, and paginates with the actual rank', async () => {
    const requests = []
    renderModal(async (config) => {
      requests.push(config)
      return response(config, result(config.params.pagina === 2 ? [buyers[1]] : buyers, {
        paginacion: { pagina: config.params.pagina, limite: 25, total: 26, totalPaginas: 2 },
      }))
    }, { initialOpen: false })
    expect(requests).toHaveLength(0)

    fireEvent.click(screen.getByRole('button', { name: 'Mejores compradores' }))
    const input = await screen.findByRole('textbox', { name: 'Buscar mejores compradores' })
    expect(input).toHaveFocus()
    await waitFor(() => expect(screen.getByRole('button', { name: buyers[0].nombre })).toBeEnabled())
    expect(screen.getByRole('dialog', { name: 'Mejores compradores' })).toBeVisible()
    expect(screen.getByText('$240,000.00')).toBeVisible()
    expect(screen.getByText('160')).toBeVisible()
    expect(within(screen.getByRole('list', { name: 'Clientes con mayor compra' })).getAllByRole('button')).toHaveLength(2)
    fireEvent.click(screen.getByRole('button', { name: 'Siguiente' }))
    await waitFor(() => expect(screen.getByText(/26–26 de 26 clientes/)).toBeVisible())
    expect(within(screen.getByRole('button', { name: buyers[1].nombre })).getByText('26')).toBeVisible()
    expect(requests.at(-1).params).toEqual({ mes: '', pagina: 2, limite: 25, buscar: '', activo: 'todos' })
    expect(requests.at(-1).signal).toBeInstanceOf(AbortSignal)
  })

  it('supports row navigation and selection while preventing selection during a debounced search', async () => {
    const select = vi.fn()
    renderModal(async (config) => response(config, result(config.params.buscar ? [buyers[1]] : buyers)), { onSelectClient: select })
    const input = await screen.findByRole('textbox', { name: 'Buscar mejores compradores' })
    const first = await screen.findByRole('button', { name: buyers[0].nombre })
    await waitFor(() => expect(first).toBeEnabled())
    fireEvent.keyDown(input, { key: 'ArrowDown' })
    expect(first).toHaveFocus()
    const second = screen.getByRole('button', { name: buyers[1].nombre })
    fireEvent.keyDown(first, { key: 'ArrowDown' })
    expect(second).toHaveFocus()
    expect(second).toHaveAttribute('tabindex', '0')
    expect(first).toHaveAttribute('tabindex', '-1')
    fireEvent.keyDown(second, { key: 'k', ctrlKey: true })
    expect(input).toHaveFocus()
    fireEvent.keyDown(input, { key: 'Enter' })
    const dialog = screen.getByRole('dialog', {name: 'Mejores compradores'})
    const profile = await within(dialog).findByRole('region', {name:'Ficha de Ana López'})
    expect(profile).toBeVisible()
    expect(select).not.toHaveBeenCalled()
    fireEvent.click(within(profile).getByRole('button', {name:'Volver a compradores'}))
    await waitFor(() => expect(input).toHaveFocus())

    fireEvent.change(input, { target: { value: 'Ana' } })
    expect(second).toBeDisabled()
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(select).not.toHaveBeenCalled()
    await waitFor(() => expect(screen.queryByRole('button', { name: buyers[0].nombre })).not.toBeInTheDocument())
    await waitFor(() => expect(screen.getByRole('button', { name: buyers[1].nombre })).toBeEnabled())
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(await within(screen.getByRole('dialog')).findByRole('region', {name:'Ficha de Ana López'})).toBeVisible()
    expect(select).not.toHaveBeenCalled()
  })

  it('clears a searched input with Escape before closing and restores focus to the ranking trigger', async () => {
    renderModal(async (config) => response(config, result()))
    const input = await screen.findByRole('textbox', { name: 'Buscar mejores compradores' })
    fireEvent.change(input, { target: { value: 'Ana' } })
    fireEvent.keyDown(input, { key: 'Escape' })
    expect(input).toHaveValue('')
    expect(screen.getByRole('dialog', { name: 'Mejores compradores' })).toBeVisible()
    fireEvent.keyDown(input, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(screen.getByRole('button', { name: 'Mejores compradores' })).toHaveFocus()
  })

  it('aborts superseded requests and does not present missing totals as zero', async () => {
    let initialSignal
    renderModal((config) => {
      if (!config.params.buscar) {
        initialSignal = config.signal
        return new Promise((_resolve, reject) => config.signal.addEventListener('abort', () => reject(new Error('cancelled')), { once: true }))
      }
      return Promise.resolve(response(config, result([buyers[1]], { resumen: undefined })))
    })
    const input = await screen.findByRole('textbox', { name: 'Buscar mejores compradores' })
    await waitFor(() => expect(initialSignal).toBeDefined())
    fireEvent.change(input, { target: { value: 'Ana' } })
    await waitFor(() => expect(screen.getByRole('button', { name: buyers[1].nombre })).toBeEnabled())
    expect(initialSignal.aborted).toBe(true)
    const summary = screen.getByLabelText('Resumen de compradores')
    expect(summary).not.toHaveTextContent('$0.00')
    expect(screen.getAllByText('—')).toHaveLength(4)
  })

  it('shows a failed query with retry instead of claiming no buyers exist', async () => {
    let failed = true
    renderModal(async (config) => {
      if (failed) throw Object.assign(new Error('network error'), { response: { data: { error: 'Central no disponible' } } })
      return response(config, result())
    })
    expect(await screen.findByRole('alert')).toHaveTextContent('Central no disponible')
    expect(screen.queryByText(/Aún no hay clientes/)).not.toBeInTheDocument()
    failed = false
    fireEvent.click(screen.getByRole('button', { name: 'Reintentar mejores compradores' }))
    await waitFor(() => expect(screen.getByRole('button', { name: buyers[0].nombre })).toBeEnabled())
  })
  it('filters ranking, customer statistics and history by old months without leaving the dialog', async () => {
    const calls = []
    saveSession({token:'signed-token',user:{id:1,rol:'admin',permisos:['clientes']}})
    api.defaults.adapter = async (config) => {
      calls.push(config)
      if (config.url.endsWith('/analisis')) return response(config,{success:true,data:evolution})
      if (config.url.endsWith('/ranking')) return response(config,result([buyers[0]],{resumen:{clientesConCompras:1,totalCompras:2,totalGastado:300,ticketPromedio:150}}))
      if (config.url.endsWith('/compras')) return response(config,{success:true,data:[],paginacion:{pagina:1,total:0,totalPaginas:0}})
      return response(config,{success:true,data:{...buyers[0],estadisticas:{totalCompras:2,totalGastado:300,ticketPromedio:150}}})
    }
    const cache = new QueryClient({defaultOptions:{queries:{retry:false}}})
    render(<QueryClientProvider client={cache}><Harness /></QueryClientProvider>)
    const period = await screen.findByRole('combobox',{name:'Mes de compras'})
    await screen.findByRole('option',{name:'junio de 2025'})
    fireEvent.change(period,{target:{value:'2025-06'}})
    await waitFor(() => expect(calls.some(c=>c.url.endsWith('/ranking') && c.params.mes==='2025-06' && c.params.pagina===1)).toBe(true))
    const buyer = await screen.findByRole('button',{name:buyers[0].nombre})
    await waitFor(() => expect(buyer).toBeEnabled())
    fireEvent.click(buyer)
    const dialog = screen.getByRole('dialog',{name:'Mejores compradores'})
    const profile = await within(dialog).findByRole('region',{name:`Ficha de ${buyers[0].nombre}`})
    expect(within(profile).getByLabelText('Estadísticas del cliente')).toHaveTextContent('$300.00')
    await waitFor(() => expect(calls.some(c=>c.url.endsWith('/compras') && c.params.mes==='2025-06')).toBe(true))
    const draft = within(profile).getByLabelText('Total de la venta')
    fireEvent.change(draft,{target:{value:'42'}})
    fireEvent.change(period,{target:{value:'2026-09'}})
    await waitFor(() => expect(calls.some(c=>c.url==='/api/clientes/one' && c.params.mes==='2026-09')).toBe(true))
    expect(await within(dialog).findByRole('region',{name:`Ficha de ${buyers[0].nombre}`})).toBeVisible()
    expect(within(profile).getByLabelText('Total de la venta')).toHaveValue(42)
    fireEvent.keyDown(period,{key:'Escape'})
    await waitFor(() => expect(screen.queryByRole('region',{name:`Ficha de ${buyers[0].nombre}`})).not.toBeInTheDocument())
    expect(dialog).toBeVisible()
  })

})
