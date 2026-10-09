import { useEffect, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useDebounce } from 'use-debounce'
import { Link } from 'react-router-dom'
import { ArrowLeft, Loader2, RefreshCw, Search, TrendingUp } from 'lucide-react'
import api from '@/lib/api'
import { readSession } from '@/auth/session'
import { Button } from '@/components/ui/button'
import PriceNoticeCard from '@/features/precios/PriceNoticeCard'
import ConfirmPriceNoticeDialog from '@/features/precios/ConfirmPriceNoticeDialog'
import { noticeError } from '@/features/precios/priceNoticeUtils'
import '@/styles/operations.css'

const PAGE_SIZE = 25
const fieldClass = 'min-h-11 rounded-lg border border-input bg-background px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'

export default function AvisosPrecios() {
  const isAdmin = readSession()?.user?.rol === 'admin'
  const [search, setSearch] = useState('')
  const [debouncedSearch] = useDebounce(search, 350)
  const [status, setStatus] = useState('todos')
  const [page, setPage] = useState(0)
  const [confirmation, setConfirmation] = useState(null)
  const query = useQuery({
    queryKey: ['avisos-precios', 'lista', debouncedSearch, status, page],
    queryFn: async ({ signal }) => (await api.get('/api/avisos-precios', { signal, params: { search: debouncedSearch.trim(), status, limit: PAGE_SIZE, offset: page * PAGE_SIZE } })).data.data,
    retry: false,
    refetchInterval: 15_000,
    refetchOnWindowFocus: true,
  })
  const data = query.data
  const notices = Array.isArray(data?.avisos) ? data.avisos : []
  const total = Number(data?.total || 0)
  const branch = data?.sucursal
  useEffect(() => {
    if (data) setPage((current) => Math.min(current, Math.max(0, Math.ceil(total / PAGE_SIZE) - 1)))
  }, [data, total])

  return (
    <div className="page-workspace mx-auto grid max-w-7xl gap-6 pb-10">
      <header className="workspace-header"><div><p className="workspace-eyebrow">Recepciones · Sucursales</p><h1 className="workspace-title">Avisos de precios</h1><p className="workspace-description">Cambia el precio de venta en SICAR y confirma el avance de tu sucursal.</p></div><Button asChild variant="outline" className="min-h-11 gap-2"><Link to="/recepciones"><ArrowLeft aria-hidden="true" className="h-4 w-4" />Ir a Recepciones</Link></Button></header>
      <section className="workspace-hero flex flex-wrap items-start justify-between gap-4 p-5"><div className="flex items-start gap-3"><span className="operation-icon"><TrendingUp aria-hidden="true" className="h-5 w-5" /></span><div><h2 className="font-semibold">{branch?.nombre || 'Seguimiento entre sucursales'}</h2><p className="mt-1 text-sm text-muted-foreground">Cada confirmación registra el responsable y la fecha. Revisa el estado de todas las sucursales en cada aviso.</p>{isAdmin && <p className="mt-2 text-xs text-muted-foreground">Para crear un aviso, abre una factura en Recepciones y elige «Avisar aumento de precio» en el artículo.</p>}</div></div><Button type="button" variant="outline" disabled={query.isFetching} onClick={() => query.refetch()} className="gap-2"><RefreshCw aria-hidden="true" className={`h-4 w-4 ${query.isFetching ? 'animate-spin' : ''}`} />Actualizar</Button></section>
      {data?.configuracionRequerida && <div role="alert" className="space-y-2 rounded-xl border border-warning/30 bg-warning/10 p-4 text-sm text-warning"><p>Configura esta instalación y vincula las sucursales con la Central para compartir los avisos.</p>{isAdmin ? <Link className="underline underline-offset-4" to="/clientes-configuracion">Configurar vinculación de sucursales</Link> : <p>Solicita la vinculación al administrador.</p>}</div>}
      {!data?.configuracionRequerida && branch?.rol === 'sucursal' && !data?.centralVinculada && <p role="status" className="rounded-xl border border-warning/30 bg-warning/10 p-4 text-sm text-warning">Esta sucursal aún no está vinculada con la Central. Solicita la vinculación para recibir y compartir los avisos.</p>}
      <div className="flex flex-wrap items-center gap-3"><label className="relative min-w-0 flex-1 basis-full sm:basis-0"><span className="sr-only">Buscar avisos de precios</span><Search aria-hidden="true" className="pointer-events-none absolute left-3 top-3.5 h-4 w-4 text-muted-foreground" /><input type="search" placeholder="Producto, código o folio" value={search} onChange={(event) => { setSearch(event.target.value); setPage(0) }} className={`${fieldClass} w-full pl-10`} /></label><label className="flex min-w-0 w-full items-center gap-2 text-sm font-medium sm:w-auto">Estado<select value={status} onChange={(event) => { setStatus(event.target.value); setPage(0) }} className={`${fieldClass} min-w-0 flex-1 sm:flex-none`}><option value="todos">Todos</option><option value="pendientes">Con sucursales pendientes</option><option value="confirmados">Confirmados en todas</option></select></label></div>
      {query.isLoading && <p role="status" className="flex min-h-32 items-center justify-center gap-2 text-muted-foreground"><Loader2 aria-hidden="true" className="h-5 w-5 animate-spin" />Cargando avisos…</p>}
      {query.error && <div role="alert" className="rounded-xl border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive"><p>{noticeError(query.error, 'No se pudieron cargar los avisos de precios.')}</p><Button type="button" variant="outline" onClick={() => query.refetch()} disabled={query.isFetching} className="mt-3">Reintentar</Button></div>}
      {!query.isLoading && !query.error && <>
        {notices.length ? <div className="grid gap-4">{notices.map((notice) => <PriceNoticeCard key={notice.id} notice={notice} localBranchId={branch?.id} onConfirm={setConfirmation} />)}</div> : <div className="workspace-panel rounded-xl p-8 text-center"><TrendingUp aria-hidden="true" className="mx-auto mb-3 h-7 w-7 text-muted-foreground" /><h2 className="font-semibold">Sin avisos para mostrar</h2><p className="mt-2 text-sm text-muted-foreground">{search || status !== 'todos' ? 'Prueba otra búsqueda o cambia el filtro de estado.' : 'Los aumentos enviados desde Recepciones aparecerán aquí.'}</p></div>}
        <nav aria-label="Paginación de avisos" className="flex flex-wrap items-center justify-between gap-3"><p className="text-xs text-muted-foreground">{total ? `${page * PAGE_SIZE + 1}–${Math.min((page + 1) * PAGE_SIZE, total)} de ${total} avisos` : '0 avisos'}</p><div className="flex gap-2"><Button type="button" variant="outline" disabled={page === 0 || query.isFetching} onClick={() => setPage((current) => current - 1)}>Anterior</Button><Button type="button" variant="outline" disabled={(page + 1) * PAGE_SIZE >= total || query.isFetching} onClick={() => setPage((current) => current + 1)}>Siguiente</Button></div></nav>
      </>}
      {confirmation && <ConfirmPriceNoticeDialog key={confirmation.id} notice={confirmation} branchName={branch?.nombre} onClose={() => setConfirmation(null)} />}
    </div>
  )
}
