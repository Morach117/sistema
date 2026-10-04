import { useEffect, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { BarChart3, CalendarDays, ChevronRight, Search, Trophy } from 'lucide-react'
import api from '@/lib/api'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import CompradorDetalle from './CompradorDetalle'
import { EvolucionCompras, ResumenCompras } from './EstadisticasClientes'
import { currentMonth, money, monthLabel } from './clientesFormat'

export default function MejoresCompradoresDialog({ open, onOpenChange, sessionScope }) {
  const [search, setSearch] = useState('')
  const [debounced, setDebounced] = useState('')
  const [month, setMonth] = useState('')
  const [page, setPage] = useState(1)
  const [selectedId, setSelectedId] = useState(null)
  const [active, setActive] = useState(0)
  const [showEvolution, setShowEvolution] = useState(false)
  const searchRef = useRef(null)
  const rowsRef = useRef([])
  const listRef = useRef(null)
  const waitingSearch = search.trim() !== debounced
  const ranking = useQuery({ queryKey: ['clientes-ranking', sessionScope, month, page, debounced], queryFn: async ({ signal }) => (await api.get('/api/clientes/ranking', { signal, params: { mes: month, pagina: page, limite: 25, buscar: debounced, activo: 'todos' } })).data, enabled: open && !waitingSearch })
  const analytics = useQuery({ queryKey: ['clientes-analisis', sessionScope, 'general', debounced], queryFn: async ({ signal }) => (await api.get('/api/clientes/analisis', { signal, params: { buscar: debounced } })).data.data, enabled: open && !waitingSearch })
  const rows = ranking.data?.data || []
  const largestPurchase = Math.max(1, ...rows.map((client) => Number(client.estadisticas?.totalGastado) || 0))
  const busy = waitingSearch || ranking.isFetching || ranking.isPending
  const ready = !busy && ranking.isSuccess
  const stats = !waitingSearch ? ranking.data?.resumen : undefined
  const pagination = ranking.data?.paginacion
  const pages = Math.max(1, pagination?.totalPaginas || 1)
  const months = [...new Set([currentMonth(), month, ...(analytics.data?.mesesDisponibles || [])].filter(Boolean))].sort().reverse()
  useEffect(() => { const timer = setTimeout(() => setDebounced(search.trim()), 225); return () => clearTimeout(timer) }, [search])
  useEffect(() => { setSearch(''); setDebounced(''); setSelectedId(null); setPage(1); setMonth(''); setActive(0); setShowEvolution(false) }, [sessionScope])
  useEffect(() => { if (ready) { if (page > pages) setPage(pages); setActive((index) => Math.min(index, Math.max(0, rows.length - 1))); listRef.current?.scrollTo?.({ top: 0 }) } }, [ready, page, pages, ranking.data, rows.length])
  const changeMonth = (value) => { setMonth(value); setPage(1); setActive(0) }
  const focusSearch = () => { searchRef.current?.focus(); searchRef.current?.select() }
  const back = () => { setSelectedId(null); window.setTimeout(focusSearch, 0) }
  const focusRow = (index) => { if (!ready || !rows.length) return; const next = Math.min(rows.length - 1, Math.max(0, index)); setActive(next); rowsRef.current[next]?.focus({ preventScroll: true }); rowsRef.current[next]?.scrollIntoView?.({ block: 'nearest' }) }
  const select = (row) => { if (ready && row) setSelectedId(row.id) }
  return <Dialog open={open} onOpenChange={onOpenChange}>
    <DialogContent className="client-ranking-dialog flex h-[min(52rem,calc(100dvh-2rem))] max-h-[calc(100dvh-1rem)] w-[calc(100%-1rem)] max-w-[76rem] flex-col gap-0 overflow-hidden rounded-xl sm:w-[calc(100%-2rem)] [@media(max-height:620px)]:overflow-y-auto"
      onOpenAutoFocus={(event) => { event.preventDefault(); if (selectedId) document.querySelector('[role="dialog"] section[aria-label^="Ficha"] h3')?.focus(); else focusSearch() }}
      onCloseAutoFocus={(event) => { event.preventDefault(); document.querySelector('[data-client-ranking-trigger]')?.focus() }}
      onEscapeKeyDown={(event) => { if (document.activeElement === searchRef.current && search) { event.preventDefault(); setSearch(''); setPage(1) } else if (selectedId) { event.preventDefault(); back() } }}
      onKeyDown={(event) => {
        const editable = event.target instanceof Element && !!event.target.closest('input, textarea, select, [contenteditable="true"]')
        if (((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') || (event.key === '/' && !editable)) { event.preventDefault(); if (selectedId && !window.matchMedia?.('(min-width: 1024px)').matches) back(); else focusSearch() }
      }}>
      <DialogHeader className="client-profile-header shrink-0 border-b border-border p-4 pr-16 sm:px-6">
        <p className="workspace-eyebrow">Clientes · Compras registradas</p>
        <DialogTitle className="flex items-center gap-3 text-xl font-semibold"><span className="flex size-8 items-center justify-center rounded-lg bg-primary/10"><Trophy aria-hidden="true" className="h-5 w-5 text-primary" /></span>Mejores compradores</DialogTitle>
        <DialogDescription className="mt-1 text-sm">Elige un cliente para consultar sus compras o registrar un ticket.</DialogDescription>
      </DialogHeader>
      <div className="shrink-0 space-y-4 border-b border-border px-4 py-5 sm:px-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
          <label className="relative shrink-0 text-xs font-semibold"><span className="sr-only">Mes de compras</span><CalendarDays aria-hidden="true" className="pointer-events-none absolute left-3 top-3.5 h-4 w-4 text-muted-foreground" /><select value={month} onChange={(event) => changeMonth(event.target.value)} className="min-h-11 w-full min-w-0 rounded-lg border border-input bg-background pl-9 pr-3 text-sm capitalize outline-none focus-visible:ring-2 focus-visible:ring-ring"><option value="">Histórico completo</option>{months.map((value) => <option key={value} value={value}>{monthLabel(value)}</option>)}</select></label>
          <div className={`${selectedId ? 'hidden lg:block' : ''} min-w-0 flex-1`}>
            <label htmlFor="ranking-search" className="sr-only">Buscar mejores compradores</label>
            <div className="relative"><Search aria-hidden="true" className="pointer-events-none absolute left-3 top-3.5 h-4 w-4 text-muted-foreground" /><input id="ranking-search" ref={searchRef} value={search} onChange={(event) => { setSearch(event.target.value); setPage(1); setActive(0) }} onKeyDown={(event) => { if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); focusRow(event.key === 'ArrowDown' ? 0 : rows.length - 1) } else if (event.key === 'Enter') { event.preventDefault(); select(rows[active]) } }} className="min-h-11 w-full rounded-lg border border-input bg-background pl-10 pr-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring" placeholder="Nombre, teléfono o correo" aria-describedby="ranking-key-help" /></div>
          </div>
          {!selectedId && <Button type="button" variant="outline" className="min-h-11 shrink-0" aria-expanded={showEvolution} aria-controls="ranking-evolution" onClick={() => setShowEvolution((value) => !value)}><BarChart3 aria-hidden="true" className="mr-2 h-4 w-4" />{showEvolution ? 'Ocultar evolución' : 'Ver evolución mensual'}</Button>}
        </div>
        {!selectedId && <div className="[&>dl]:gap-3 [&>dl>div]:rounded-xl [&>dl>div]:bg-muted/30 [&>dl>div]:px-3 [&>dl>div]:py-2 [&_dd]:text-xl"><ResumenCompras stats={stats} buyers /></div>}
      </div>
      <div className={`grid min-h-0 flex-1 ${selectedId ? 'lg:grid-cols-[minmax(0,0.7fr)_minmax(0,1.3fr)]' : 'grid-cols-1'} [@media(max-height:620px)]:min-h-80 [@media(max-height:620px)]:flex-none`}>
        <div className={`${selectedId ? 'hidden lg:flex lg:border-r lg:border-border' : 'flex'} min-h-0 min-w-0 flex-col`}>
          <div ref={listRef} className="client-ranking-dialog-list custom-scrollbar min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4 sm:px-6">
            {!selectedId && showEvolution && <div id="ranking-evolution" className="mb-5">{analytics.isPending ? <p role="status" className="text-sm">Cargando estadísticas…</p> : analytics.error ? <p role="alert" className="text-sm text-destructive">No se pudieron consultar las estadísticas mensuales.</p> : <EvolucionCompras data={analytics.data?.evolucion} selectedMonth={month} onSelectMonth={changeMonth} />}</div>}
            <div className="mb-3 flex items-center justify-between gap-3"><h3 className="text-sm font-semibold">{selectedId ? 'Compradores' : 'Clientes con mayor compra'}</h3><span className="text-xs capitalize text-muted-foreground">{monthLabel(month)}</span></div>
            {ranking.isError ? <div role="alert" className="space-y-3 rounded-xl border border-destructive/30 p-4 text-sm"><p>{ranking.error?.response?.data?.error || 'No se pudieron cargar los compradores.'}</p><Button type="button" variant="outline" disabled={ranking.isFetching} onClick={() => ranking.refetch()}>Reintentar mejores compradores</Button></div> : ranking.isPending ? <p role="status" className="p-4 text-sm">Consultando compras…</p> : rows.length ? <ul aria-label="Clientes con mayor compra" aria-busy={busy} className="space-y-2">{rows.map((client, index) => <li key={client.id}>
              <button type="button" ref={(node) => { rowsRef.current[index] = node }} aria-label={client.nombre} aria-pressed={selectedId === client.id} disabled={!ready} tabIndex={index === active && ready ? 0 : -1} onFocus={() => setActive(index)} onClick={() => select(client)} onKeyDown={(event) => { const next = { ArrowDown: index + 1, ArrowUp: index - 1, Home: 0, End: rows.length - 1 }[event.key]; if (next !== undefined) { event.preventDefault(); focusRow(next) } }} className={`client-ranking-row grid w-full min-w-0 grid-cols-[2rem_minmax(0,1fr)_auto] ${selectedId ? '' : 'sm:grid-cols-[2rem_minmax(0,1fr)_auto_1rem]'} items-center gap-x-3 gap-y-2 rounded-xl border p-4 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 ${selectedId === client.id ? 'border-primary/50 bg-primary/10' : 'border-border bg-muted/10 hover:border-primary/40 hover:bg-muted/40'}`}>
                <span className={`flex size-8 items-center justify-center rounded-lg text-sm font-semibold tabular-nums ${page === 1 && index < 3 ? 'bg-primary/10 text-primary' : 'bg-muted text-muted-foreground'}`}>{(page - 1) * 25 + index + 1}</span>
                <span className="min-w-0"><span className="block break-words text-sm font-semibold [overflow-wrap:anywhere]">{client.nombre}</span><span className="mt-1 block break-words text-xs text-muted-foreground [overflow-wrap:anywhere]">{client.telefono || client.correo || 'Sin contacto'}{!client.activo && ' · Inactivo'}</span></span>
                <ChevronRight aria-hidden="true" className={`size-4 text-muted-foreground ${selectedId ? '' : 'sm:order-4'}`} />
                <span className={`col-start-2 col-end-4 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 ${selectedId ? '' : 'sm:order-3 sm:col-auto sm:flex-col sm:items-end'}`}><span className="text-lg font-semibold tabular-nums">{money(client.estadisticas?.totalGastado)}</span><span aria-hidden="true" className="client-rank-spend"><span style={{ width: `${Math.max(0, Number(client.estadisticas?.totalGastado) || 0) / largestPurchase * 100}%` }} /></span><span className="text-xs text-muted-foreground">{client.estadisticas?.totalCompras || 0} compras <span className="ml-2 hidden sm:inline">Promedio {money(client.estadisticas?.ticketPromedio)}</span></span></span>
              </button>
            </li>)}</ul> : !waitingSearch && <div className="rounded-xl border border-dashed border-border p-6 text-sm text-muted-foreground"><p>{debounced ? 'No hay compradores que coincidan con esta búsqueda.' : 'No hay clientes con compras en este periodo.'}</p><Button type="button" size="sm" variant="outline" className="mt-3" onClick={() => { setSearch(''); changeMonth('') }}>Ver histórico completo</Button></div>}
          </div>
          <nav aria-label="Paginación de mejores compradores" className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-t border-border px-4 py-3 sm:px-6"><span aria-live="polite" className="text-xs text-muted-foreground">{busy ? 'Actualizando…' : `${rows.length ? (page - 1) * 25 + 1 : 0}–${Math.min(page * 25, pagination?.total || 0)} de ${pagination?.total || 0} clientes · Página ${page} de ${pages}`}</span><div className="flex gap-2"><Button type="button" size="sm" variant="outline" disabled={page <= 1 || !ready} onClick={() => { setPage(page - 1); setActive(0) }}>Anterior</Button><Button type="button" size="sm" variant="outline" disabled={page >= pages || !ready} onClick={() => { setPage(page + 1); setActive(0) }}>Siguiente</Button></div></nav>
          <p id="ranking-key-help" className="sr-only">↑ ↓ recorrer · Enter consultar · Ctrl+K buscar · Esc volver o cerrar</p>
        </div>
        {selectedId && <div className="custom-scrollbar min-h-0 min-w-0 overflow-y-auto overscroll-contain bg-muted/10 p-4 sm:p-6"><CompradorDetalle key={`${selectedId}:${sessionScope}`} clientId={selectedId} month={month} sessionScope={sessionScope} onBack={back} onMonthChange={changeMonth} /></div>}
      </div>
    </DialogContent>
  </Dialog>
}
