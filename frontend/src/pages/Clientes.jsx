import { useCallback, useEffect, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, BadgeDollarSign, CalendarClock, CheckCircle2, CircleOff, Edit3, Plus, Search, Store, Trash2, Trophy, UserRound, UserRoundCheck, UserRoundX, UsersRound, WifiOff, X } from 'lucide-react'
import api from '@/lib/api'
import { readSession } from '@/auth/session'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import ManagementHeader from '@/components/management/ManagementHeader'
import MejoresCompradoresDialog from '@/features/clientes/MejoresCompradoresDialog'
import CapturaVenta from '@/features/clientes/CapturaVenta'

const fieldClass = 'min-h-11 w-full rounded-xl border border-input bg-background px-3 py-2 text-sm text-foreground outline-none transition focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-60'
const labelClass = 'grid gap-1.5 text-sm font-medium text-foreground'
const PAGE_SIZE = 25
const shortcutClass = 'rounded border border-border bg-background px-1.5 py-0.5 font-mono text-xs font-semibold text-foreground'

function errorMessage(error, fallback) {
  return error?.response?.data?.error || error?.message || fallback
}

function money(value) {
  return new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' }).format(Number(value || 0))
}

function dateTime(value) {
  if (!value) return 'Fecha local'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString('es-MX')
}

function purchaseDetail(value) {
  if (!value) return null
  if (typeof value === 'string') return value
  if (Array.isArray(value)) return value.map((entry) => entry?.nombre || entry?.sku || entry?.descripcion).filter(Boolean).join(', ') || 'Detalle registrado'
  return value.nota || value.descripcion || value.productos || 'Detalle registrado'
}

function Stat({ label, value }) {
  return <div className="min-w-0 rounded-xl border border-border bg-muted/40 p-3"><p className="text-xs font-medium text-muted-foreground">{label}</p><p className="mt-1 break-words text-base font-semibold tabular-nums [overflow-wrap:anywhere]">{value}</p></div>
}

function Pagination({ pagination, page, onPageChange, pending, label }) {
  const total = pagination?.total || 0
  const totalPages = Math.max(1, pagination?.totalPaginas || 0)
  const start = total ? (page - 1) * PAGE_SIZE + 1 : 0
  const end = Math.min(page * PAGE_SIZE, total)

  return (
    <nav aria-label={label} className="flex flex-wrap items-center justify-between gap-3 border-t border-border px-5 py-4">
      <p aria-live="polite" className="text-xs text-muted-foreground">{start}–{end} de {total} clientes · Página {page} de {totalPages}</p>
      <div className="flex gap-2">
        <Button type="button" variant="outline" size="sm" disabled={page <= 1 || pending} onClick={() => onPageChange(page - 1)}>Anterior</Button>
        <Button type="button" variant="outline" size="sm" disabled={page >= totalPages || pending} onClick={() => onPageChange(page + 1)}>Siguiente</Button>
      </div>
    </nav>
  )
}

function StatusBanner({ status, isLoading, error }) {
  if (isLoading) {
    return <div role="status" aria-label="Estado de sincronización" className="rounded-xl border border-border bg-muted/40 px-4 py-3 text-sm text-muted-foreground">Consultando sincronización local…</div>
  }
  if (error || !status) {
    return <div role="status" aria-label="Estado de sincronización" className="rounded-xl border border-warning/30 bg-warning/10 px-4 py-3 text-sm font-medium text-warning dark:text-warning">El estado de sincronización no está disponible. Los clientes siguen guardándose localmente.</div>
  }

  if (status.configuracionRequerida) {
    return (
      <div role="status" aria-label="Estado de sincronización" className="flex flex-col gap-3 rounded-xl border border-primary/30 bg-primary/10 px-4 py-4 sm:flex-row sm:items-center sm:justify-between">
        <div><p className="font-semibold">Primero configura esta PC</p><p className="mt-1 text-sm text-muted-foreground">Indica si será la Central o una Sucursal antes de registrar clientes y vincular equipos.</p></div>
        <a href="/clientes-configuracion" className="inline-flex min-h-11 items-center justify-center rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">Configurar esta PC</a>
      </div>
    )
  }

  const offline = status.estado === 'offline'
  const title = {
    conectado: 'Sincronización activa',
    central: 'Central activa',
    offline: 'Sin conexión a central',
    'sin-vincular': 'Sucursal sin vincular',
  }[status.estado] || 'Estado local'
  const Icon = offline ? WifiOff : status.conflictos > 0 ? AlertTriangle : CheckCircle2

  return (
    <div role="status" aria-label="Estado de sincronización" className={`flex flex-col gap-2 rounded-xl border px-4 py-2 sm:flex-row sm:items-center sm:justify-between ${offline ? 'border-warning/30 bg-warning/10' : status.conflictos > 0 ? 'border-destructive/30 bg-destructive/10' : 'border-border bg-card'}`}>
      <div className="flex min-w-0 items-start gap-2">
        <Icon aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-1">
          <p className="text-sm font-semibold">{title}</p>
          <p className="text-xs text-muted-foreground">{offline ? 'Puedes seguir trabajando; los cambios se enviarán cuando vuelva la central.' : `Sucursal: ${status.sucursal?.nombre || 'Sin nombre'}`}</p>
        </div>
      </div>
      <div className="flex flex-wrap gap-2 text-xs font-semibold">
        <span className="rounded-full border border-current/20 bg-background/70 px-2.5 py-1">{status.pendientes} {status.pendientes === 1 ? 'cambio pendiente' : 'cambios pendientes'}</span>
        <span className="rounded-full border border-current/20 bg-background/70 px-2.5 py-1">{status.conflictos} {status.conflictos === 1 ? 'conflicto' : 'conflictos'}</span>
      </div>
    </div>
  )
}

function DirectoryError({ error, onRetry, retrying, label = 'Reintentar clientes' }) {
  return (
    <div role="alert" className="mx-6 mb-6 flex flex-col gap-3 rounded-xl border border-destructive/30 bg-destructive/10 p-4 text-sm font-medium text-destructive sm:flex-row sm:items-center sm:justify-between">
      <p>{errorMessage(error, 'No se pudo cargar el directorio local.')}</p>
      <Button type="button" variant="outline" onClick={onRetry} disabled={retrying}>{label}</Button>
    </div>
  )
}

function ClienteForm({ client, branchName, onCancel, onSubmit, pending, error, nameRef }) {
  const editing = Boolean(client)
  const [values, setValues] = useState({ nombre: '', telefono: '', correo: '', notas: '' })

  useEffect(() => {
    setValues({ nombre: client?.nombre || '', telefono: client?.telefono || '', correo: client?.correo || '', notas: client?.notas || '' })
  }, [client])

  const update = (field) => (event) => setValues((current) => ({ ...current, [field]: event.target.value }))
  const submit = (event) => {
    event.preventDefault()
    if (pending) return
    onSubmit(Object.fromEntries(Object.entries(values).map(([key, value]) => [key, value.trim()])))
  }
  const handleKeyDown = (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
      event.preventDefault()
      if (!pending) event.currentTarget.requestSubmit()
    }
  }

  return (
        <form aria-label={editing ? 'Editar cliente' : 'Nuevo cliente'} onSubmit={submit} onKeyDown={handleKeyDown} className="grid gap-4 px-6 pb-6">
          <p className="text-xs text-muted-foreground">Registro en {branchName || 'esta sucursal'}</p>
          <label className={labelClass}>Nombre<input ref={nameRef} className={fieldClass} value={values.nombre} onChange={update('nombre')} maxLength="180" required /></label>
          <div className="grid gap-4 sm:grid-cols-2">
            <label className={labelClass}>Teléfono<input className={fieldClass} value={values.telefono} onChange={update('telefono')} maxLength="40" inputMode="tel" /></label>
            <label className={labelClass}>Correo<input className={fieldClass} value={values.correo} onChange={update('correo')} maxLength="254" type="email" /></label>
          </div>
          <label className={labelClass}>Notas<textarea className={`${fieldClass} min-h-24 resize-y`} value={values.notas} onChange={update('notas')} /></label>
          {error && <p role="alert" className="text-sm font-medium text-destructive">{errorMessage(error, 'No se pudo guardar el cliente.')}</p>}
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
            <p className="text-xs text-muted-foreground"><kbd className={shortcutClass}>Ctrl / ⌘ Enter</kbd> Guardar</p>
            <div className="flex gap-2">
            <Button type="button" variant="outline" onClick={onCancel}>Cancelar</Button>
            <Button type="submit" disabled={pending}>{pending ? 'Guardando…' : editing ? 'Guardar cambios' : 'Guardar cliente'}</Button>
            </div>
          </div>
        </form>
  )
}

function ClienteDetail({ clientId, onEdit, onDeleted, onDeletionPending, savePending, isAdmin, sessionScope, focusRequested, onFocused, onFocusFailed }) {
  const queryClient = useQueryClient()
  const detailRef = useRef(null)
  const captureRef = useRef(null)
  const [salePending, setSalePending] = useState(false)
  const [showManagement, setShowManagement] = useState(false)
  const [showInfo, setShowInfo] = useState(false)
  const detailQuery = useQuery({ queryKey: ['cliente', clientId, sessionScope], queryFn: async ({ signal }) => (await api.get(`/api/clientes/${clientId}`, { signal })).data.data, enabled: Boolean(clientId) })
  const purchasesQuery = useQuery({ queryKey: ['cliente-compras', clientId, sessionScope], queryFn: async ({ signal }) => (await api.get(`/api/clientes/${clientId}/compras`, { signal, params: { pagina: 1, limite: 25 } })).data.data || [], enabled: Boolean(clientId) && isAdmin && showInfo })
  const deactivate = useMutation({
    mutationFn: async () => (await api.post(`/api/clientes/${clientId}/desactivar`)).data.data,
    onSuccess: (updated) => {
      queryClient.setQueryData(['cliente', clientId, sessionScope], updated)
      queryClient.invalidateQueries({ queryKey: ['clientes'] })
      queryClient.invalidateQueries({ queryKey: ['clientes-ranking'] })
      queryClient.invalidateQueries({ queryKey: ['clientes-sync-estado'] })
    },
  })
  const deletion = useMutation({
    mutationFn: async () => (await api.delete(`/api/clientes/${clientId}`)).data.data,
    onMutate: () => onDeletionPending(clientId, true),
    onSuccess: async () => {
      onDeleted(clientId)
      await Promise.all([
        queryClient.cancelQueries({ queryKey: ['cliente', clientId] }),
        queryClient.cancelQueries({ queryKey: ['cliente-compras', clientId] }),
      ])
      queryClient.removeQueries({ queryKey: ['cliente', clientId] })
      queryClient.removeQueries({ queryKey: ['cliente-compras', clientId] })
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['clientes'] }),
        queryClient.invalidateQueries({ queryKey: ['clientes-ranking'] }),
        queryClient.invalidateQueries({ queryKey: ['clientes-sync-estado'] }),
      ])
    },
    onSettled: () => onDeletionPending(clientId, false),
  })

  useEffect(() => {
    if (focusRequested && detailQuery.error) {
      onFocusFailed()
      onFocused()
      return
    }
    if (focusRequested && detailQuery.data && detailRef.current) {
      if (detailQuery.data.activo && captureRef.current) captureRef.current.focusTotal()
      else { detailRef.current.focus(); detailRef.current.querySelector('h3')?.scrollIntoView?.({ block: 'nearest' }) }
      onFocused()
    }
  }, [focusRequested, detailQuery.data, detailQuery.error, onFocused, onFocusFailed])

  if (detailQuery.isLoading) return <Card><CardContent className="p-6 text-sm text-muted-foreground">Cargando ficha…</CardContent></Card>
  if (detailQuery.error) return <Card><CardContent className="p-6 text-sm font-medium text-destructive">{errorMessage(detailQuery.error, 'No se pudo abrir el cliente.')}</CardContent></Card>
  const client = detailQuery.data
  if (!client) return null
  const statistics = client.estadisticas || {}

  const confirmDeactivation = () => {
    if (window.confirm(`¿Desactivar a ${client.nombre}? Sus compras se conservarán.`)) deactivate.mutate()
  }
  const confirmDeletion = () => {
    if (window.confirm(`¿Eliminar a ${client.nombre}? Dejará de aparecer en el directorio y en Mejores compradores. Sus compras se conservarán.`)) {
      deletion.mutate()
    }
  }

  return (
    <section ref={detailRef} tabIndex={-1} aria-label={`Ficha de ${client.nombre}`} className="grid min-w-0 gap-4 outline-none focus-visible:rounded-xl focus-visible:ring-2 focus-visible:ring-ring">
      <Card className="overflow-hidden">
        <CardHeader className="client-profile-header gap-3 p-4 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0"><CardTitle className="break-words text-xl [overflow-wrap:anywhere]">{client.nombre}</CardTitle><CardDescription className="break-words [overflow-wrap:anywhere]">{client.telefono || 'Sin teléfono'} · {client.correo || 'Sin correo'}</CardDescription></div>
          <span className={`w-fit rounded-full px-3 py-1 text-xs font-semibold ${client.activo ? 'bg-success/10 text-success' : 'bg-muted text-muted-foreground'}`}>{client.activo ? 'Cliente activo' : 'Cliente inactivo'}</span>
        </CardHeader>
      </Card>

      {client.activo ? <CapturaVenta ref={captureRef} clienteId={clientId} disabled={deletion.isPending || deactivate.isPending || savePending} onPendingChange={setSalePending} /> : <p className="rounded-xl border border-border bg-muted/25 p-4 text-sm text-muted-foreground">Este cliente está inactivo. Puedes corregir sus datos; no se pueden registrar nuevas ventas.</p>}

      <details open={showManagement} onToggle={(event) => setShowManagement(event.currentTarget.open)} className="rounded-xl border border-border bg-card p-4">
        <summary className="cursor-pointer rounded py-1 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">Gestionar cliente</summary>
        <div className="mt-4 grid gap-4">
          {client.notas && <p className="break-words rounded-xl bg-muted/50 p-3 text-sm [overflow-wrap:anywhere]">{client.notas}</p>}
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" onClick={() => onEdit(client)} disabled={deletion.isPending || savePending || salePending}><Edit3 aria-hidden="true" className="mr-2 h-4 w-4" />Editar cliente</Button>
            <Button type="button" variant="outline" onClick={() => captureRef.current?.focusTotal()} disabled={!client.activo || deletion.isPending || savePending}><BadgeDollarSign aria-hidden="true" className="mr-2 h-4 w-4" />Registrar venta</Button>
            {client.activo && <Button type="button" variant="ghost" className="text-muted-foreground" onClick={confirmDeactivation} disabled={deactivate.isPending || deletion.isPending || savePending || salePending}><UserRoundX aria-hidden="true" className="mr-2 h-4 w-4" />Desactivar cliente</Button>}
            {isAdmin && <Button type="button" variant="outline" className="text-destructive hover:text-destructive" onClick={confirmDeletion} disabled={deletion.isPending || deactivate.isPending || salePending || savePending}><Trash2 aria-hidden="true" className="mr-2 h-4 w-4" />{deletion.isPending ? 'Eliminando cliente…' : 'Eliminar cliente'}</Button>}
          </div>
        </div>
      </details>
      {deactivate.error && <p role="alert" className="text-sm font-medium text-destructive">{errorMessage(deactivate.error, 'No se pudo desactivar.')}</p>}
      {deletion.error && <p role="alert" className="text-sm font-medium text-destructive">{errorMessage(deletion.error, 'No se pudo eliminar el cliente. Puedes intentarlo de nuevo.')}</p>}

      {isAdmin && <details open={showInfo} onToggle={(event) => setShowInfo(event.currentTarget.open)} className="rounded-xl border border-border bg-card p-4">
        <summary className="cursor-pointer rounded py-1 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">Información e historial</summary>
        <div className="mt-4 grid gap-4">          {isAdmin && <div className="grid gap-3 rounded-xl border border-border bg-muted/20 p-3 text-sm sm:grid-cols-2">
            <p className="flex min-w-0 items-center gap-2"><Store aria-hidden="true" className="h-4 w-4 shrink-0 text-primary" /><span className="min-w-0"><span className="block text-xs font-medium text-muted-foreground">Registrado originalmente en</span><span className="block truncate font-medium">{client.origen_sucursal_nombre || 'Sucursal de origen no disponible'}</span></span></p>
            <p className="flex min-w-0 items-center gap-2"><UserRoundCheck aria-hidden="true" className="h-4 w-4 shrink-0 text-primary" /><span className="min-w-0"><span className="block text-xs font-medium text-muted-foreground">Registrado por</span><span className="block truncate font-medium">{client.registrado_por_nombre || client.registrado_por_usuario || 'No disponible para registros anteriores'}</span></span></p>
            <p className="flex min-w-0 items-center gap-2"><CalendarClock aria-hidden="true" className="h-4 w-4 shrink-0 text-primary" /><span className="min-w-0 break-words"><span className="block text-xs font-medium text-muted-foreground">Fecha de alta</span><span className="font-medium">{dateTime(client.registrado_en || client.creado_en)}</span></span></p>
            <p className="flex min-w-0 items-center gap-2"><CalendarClock aria-hidden="true" className="h-4 w-4 shrink-0 text-primary" /><span className="min-w-0 break-words"><span className="block text-xs font-medium text-muted-foreground">Última actualización</span><span className="font-medium">{dateTime(client.actualizado_en)}</span></span></p>
          </div>}
          {isAdmin && <div className="grid grid-cols-2 gap-3 2xl:grid-cols-4">
            <Stat label="Compras" value={statistics.totalCompras || 0} />
            <Stat label="Total comprado" value={money(statistics.totalGastado)} />
            <Stat label="Ticket promedio" value={money(statistics.ticketPromedio)} />
            <Stat label="Última compra" value={statistics.ultimaCompra ? dateTime(statistics.ultimaCompra) : 'Sin compras'} />
          </div>}
<Card className="border-0 shadow-none">
        <CardHeader><CardTitle className="text-base">Compras</CardTitle><CardDescription>Historial consolidado de esta ficha.</CardDescription></CardHeader>
        <CardContent>
          {purchasesQuery.isLoading ? <p className="text-sm text-muted-foreground">Cargando compras…</p> : purchasesQuery.error ? (
            <p role="alert" className="text-sm font-medium text-destructive">{errorMessage(purchasesQuery.error, 'No se pudo cargar el historial de compras.')}</p>
          ) : purchasesQuery.data?.length ? (
            <ul className="client-purchase-history custom-scrollbar divide-y divide-border">
              {purchasesQuery.data.map((purchase) => (
                <li key={purchase.id} className="flex flex-col gap-1 py-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0 break-words [overflow-wrap:anywhere]"><p className="font-medium">{purchase.folio_ticket || 'Sin folio'}</p><p className="text-xs text-muted-foreground">{dateTime(purchase.fecha_compra)} · {purchase.sucursal_nombre || 'Sucursal no disponible'}</p>{purchaseDetail(purchase.detalle) && <p className="mt-1 text-xs text-muted-foreground">{purchaseDetail(purchase.detalle)}</p>}</div>
                  <p className="shrink-0 font-semibold tabular-nums">{money(purchase.total)}</p>
                </li>
              ))}
            </ul>
          ) : <p className="text-sm text-muted-foreground">Este cliente aún no tiene compras.</p>}
        </CardContent>
      </Card></div></details>}
    </section>
  )
}

export default function Clientes() {
  const queryClient = useQueryClient()
  const sessionUser = readSession()?.user
  const isAdmin = sessionUser?.rol === 'admin'
  const sessionScope = `${sessionUser?.id || ''}:${sessionUser?.rol || ''}`
  const searchRef = useRef(null)
  const nameRef = useRef(null)
  const formReturnFocusRef = useRef(null)
  const formTokenRef = useRef(0)
  const scopeRef = useRef(sessionScope)
  scopeRef.current = sessionScope
  const clientButtonsRef = useRef(new Map())
  const [rankingOpen, setRankingOpen] = useState(false)
  const [search, setSearch] = useState('')
  const [debouncedSearch, setDebouncedSearch] = useState('')
  const [page, setPage] = useState(1)
  const [rovingIndex, setRovingIndex] = useState(0)
  const [selectedId, setSelectedId] = useState(null)
  const [focusDetailId, setFocusDetailId] = useState(null)
  const [formClient, setFormClient] = useState(undefined)
  const [deletingId, setDeletingId] = useState(null)
  const statusQuery = useQuery({ queryKey: ['clientes-sync-estado'], queryFn: async () => (await api.get('/api/clientes-sync/estado')).data.data, refetchInterval: 30_000 })
  const clientsQuery = useQuery({
    queryKey: ['clientes', sessionScope, page, debouncedSearch],
    queryFn: async ({ signal }) => (await api.get('/api/clientes', { signal, params: { pagina: page, limite: PAGE_SIZE, buscar: debouncedSearch, activo: 'todos' } })).data,
    placeholderData: (previousData) => previousData,
  })

  useEffect(() => { searchRef.current?.focus() }, [])

  useEffect(() => {
    if (search.trim() === debouncedSearch) return
    const timer = window.setTimeout(() => {
      setDebouncedSearch(search.trim())
      setPage(1)
      setRovingIndex(0)
    }, 225)
    return () => window.clearTimeout(timer)
  }, [search, debouncedSearch])

  useEffect(() => {
    if (clientsQuery.data && !clientsQuery.isPlaceholderData) {
      setPage((current) => Math.min(current, Math.max(1, clientsQuery.data.paginacion?.totalPaginas || 0)))
    }
  }, [clientsQuery.data, clientsQuery.isPlaceholderData])

  const saveClient = useMutation({
    mutationFn: async ({ payload, clientId }) => clientId ? (await api.put(`/api/clientes/${clientId}`, payload)).data.data : (await api.post('/api/clientes', payload)).data.data,
    onSuccess: (saved, variables) => {
      queryClient.setQueryData(['cliente', saved.id, variables.scope], saved)
      queryClient.invalidateQueries({ queryKey: ['cliente', saved.id] })
      queryClient.invalidateQueries({ queryKey: ['clientes'] })
      queryClient.invalidateQueries({ queryKey: ['clientes-ranking'] })
      queryClient.invalidateQueries({ queryKey: ['clientes-sync-estado'] })
      if (variables.scope === scopeRef.current && variables.formToken === formTokenRef.current) {
        formTokenRef.current += 1
        setSelectedId(saved.id)
        setFormClient(undefined)
      }
    },
  })

  const resetClientMutation = saveClient.reset
  const openCreate = useCallback(() => { formTokenRef.current += 1; formReturnFocusRef.current = document.activeElement; resetClientMutation(); setFormClient(null) }, [resetClientMutation])
  const openEdit = (client) => { formTokenRef.current += 1; formReturnFocusRef.current = document.activeElement; saveClient.reset(); setFormClient(client) }
  const closeForm = () => { formTokenRef.current += 1; setFormClient(undefined) }
  const handleDeleted = (clientId) => {
    setSelectedId((current) => current === clientId ? null : current)
    setFormClient((current) => current?.id === clientId ? undefined : current)
  }
  const handleDeletionPending = (clientId, pending) => setDeletingId((current) => pending ? clientId : current === clientId ? null : current)
  const formDeleting = Boolean(deletingId && formClient?.id === deletingId)
  const results = clientsQuery.data?.data || []
  const staleResults = search.trim() !== debouncedSearch || clientsQuery.isPlaceholderData
  const directoryBusy = staleResults || clientsQuery.isFetching
  const canCreate = !clientsQuery.isLoading && !statusQuery.isLoading && !statusQuery.data?.configuracionRequerida && !saveClient.isPending
  const clearSearch = () => { setSearch(''); searchRef.current?.focus() }
  const focusClient = (index) => {
    if (staleResults || !results.length) return
    const next = Math.max(0, Math.min(index, results.length - 1))
    setRovingIndex(next)
    const button = clientButtonsRef.current.get(results[next].id)
    button?.focus()
    button?.scrollIntoView?.({ block: 'nearest' })
  }
  const searchKeyDown = (event) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      focusClient(event.key === 'ArrowDown' ? 0 : results.length - 1)
    } else if (event.key === 'Enter') {
      event.preventDefault()
      if (!directoryBusy && clientsQuery.isSuccess && results.length) {
        const client = results[Math.max(0, Math.min(rovingIndex, results.length - 1))]
        setSelectedId(client.id)
        setFocusDetailId(client.id)
      }
    } else if (event.key === 'Escape') {
      event.preventDefault()
      clearSearch()
    }
  }
  const clientKeyDown = (event, index, clientId) => {
    if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
      event.preventDefault()
      focusClient(event.key === 'Home' ? 0 : event.key === 'End' ? results.length - 1 : index + (event.key === 'ArrowDown' ? 1 : -1))
    } else if (event.key === 'Enter') {
      event.preventDefault()
      if (!staleResults) { setSelectedId(clientId); setFocusDetailId(clientId) }
    } else if (event.key === 'Escape') {
      event.preventDefault()
      clearSearch()
    }
  }

  useEffect(() => {
    const handleShortcut = (event) => {
      if (formClient !== undefined || rankingOpen || document.querySelector('[role="dialog"][data-state="open"]')) return
      const key = event.key.toLowerCase()
      const editable = event.target instanceof Element && Boolean(event.target.closest('input, textarea, select, [contenteditable="true"]'))
      if (((event.ctrlKey || event.metaKey) && key === 'k') || (key === '/' && !editable && !event.ctrlKey && !event.metaKey && !event.altKey)) {
        event.preventDefault()
        searchRef.current?.focus()
        searchRef.current?.select()
      } else if (event.altKey && !event.ctrlKey && !event.metaKey && key === 'n' && canCreate) {
        event.preventDefault()
        openCreate()
      } else if (event.altKey && key === 'v') {
        event.preventDefault(); document.querySelector('[data-client-sale-total]')?.focus()
      } else if (event.altKey && !event.ctrlKey && !event.metaKey && key === 'm' && isAdmin) {
        event.preventDefault()
        setRankingOpen(true)
      }
    }
    document.addEventListener('keydown', handleShortcut)
    return () => document.removeEventListener('keydown', handleShortcut)
  }, [formClient, rankingOpen, isAdmin, canCreate, openCreate])

  return (
    <div className="page-workspace grid min-w-0 w-full gap-5">
      <ManagementHeader icon={UsersRound} eyebrow="Clientes · Ventas" title="Clientes" description="Encuentra una ficha, registra su ticket y continúa con la siguiente venta.">
          {isAdmin && <Button data-client-ranking-trigger type="button" variant="outline" onClick={() => setRankingOpen(true)}><Trophy aria-hidden="true" className="mr-2 h-4 w-4" />Mejores compradores</Button>}
          <Button type="button" onClick={openCreate} disabled={!canCreate}><Plus aria-hidden="true" className="mr-2 h-4 w-4" />Nuevo cliente</Button>
      </ManagementHeader>

      <StatusBanner status={statusQuery.data} isLoading={statusQuery.isLoading} error={statusQuery.error} />

      <Dialog open={formClient !== undefined} onOpenChange={(open) => { if (!open) closeForm() }}>
        <DialogContent className="max-w-2xl" onOpenAutoFocus={(event) => { event.preventDefault(); nameRef.current?.focus() }} onCloseAutoFocus={(event) => {
          event.preventDefault()
          const trigger = formReturnFocusRef.current
          if (trigger?.isConnected && !trigger.disabled) trigger.focus()
          else searchRef.current?.focus()
        }}>
          <DialogHeader className="p-6 pr-16">
            <DialogTitle>{formClient ? 'Editar cliente' : 'Nuevo cliente'}</DialogTitle>
            <DialogDescription>Corrige los datos de contacto. <kbd className={shortcutClass}>Esc</kbd> cierra esta ventana.</DialogDescription>
          </DialogHeader>
          {formClient !== undefined && <ClienteForm client={formClient} branchName={statusQuery.data?.sucursal?.nombre} nameRef={nameRef} onCancel={closeForm} onSubmit={(payload) => { if (!formDeleting) saveClient.mutate({ payload, clientId: formClient?.id, scope: sessionScope, formToken: formTokenRef.current }) }} pending={saveClient.isPending || formDeleting} error={saveClient.error} />}
        </DialogContent>
      </Dialog>

      {isAdmin && <MejoresCompradoresDialog open={rankingOpen} onOpenChange={setRankingOpen} sessionScope={sessionScope} />}

      <div className="grid min-w-0 items-start gap-6 lg:grid-cols-[minmax(17rem,0.65fr)_minmax(0,1.5fr)]">
        <Card className="workspace-panel min-w-0 overflow-hidden">
          <CardHeader className="gap-3 p-5">
            <div className="flex flex-wrap items-center justify-between gap-2"><CardTitle className="flex items-center gap-2 text-base"><UsersRound aria-hidden="true" className="h-4 w-4 text-primary" />Directorio</CardTitle><p role="status" aria-label="Resultados del directorio" aria-live="polite" className="text-xs font-medium text-muted-foreground">{directoryBusy ? 'Buscando clientes…' : `${clientsQuery.data?.paginacion?.total || 0} clientes`}</p></div>
            <div className="relative"><label htmlFor="clientes-search" className="sr-only">Buscar clientes</label><Search aria-hidden="true" className="pointer-events-none absolute left-3 top-3.5 h-4 w-4 text-muted-foreground" /><input id="clientes-search" ref={searchRef} className={`${fieldClass} bg-muted/25 pl-10 pr-11`} value={search} onChange={(event) => setSearch(event.target.value)} onKeyDown={searchKeyDown} placeholder="Busca por nombre, teléfono o correo" />{search && <button type="button" aria-label="Limpiar búsqueda de clientes" onClick={clearSearch} className="absolute right-1.5 top-1.5 inline-flex h-8 w-8 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"><X aria-hidden="true" className="h-4 w-4" /></button>}</div>
            <details className="text-xs text-muted-foreground">
              <summary className="w-fit cursor-pointer rounded py-1 font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">Atajos de teclado</summary>
              <div aria-label="Atajos de clientes" className="mt-2 flex flex-wrap gap-x-3 gap-y-2">
              <span><kbd className={shortcutClass}>Ctrl / ⌘ K</kbd> o <kbd className={shortcutClass}>/</kbd> Buscar</span>
              <span><kbd className={shortcutClass}>↑ ↓</kbd> Recorrer</span>
              <span><kbd className={shortcutClass}>Enter</kbd> Ficha</span>
              <span><kbd className={shortcutClass}>Esc</kbd> Limpiar</span>
              <span><kbd className={shortcutClass}>Alt N</kbd> Nuevo</span>
              {isAdmin && <span><kbd className={shortcutClass}>Alt M</kbd> Compradores</span>}
              </div>
            </details>
          </CardHeader>
          <CardContent className="p-0">
            {clientsQuery.isError && <DirectoryError error={clientsQuery.error} onRetry={() => clientsQuery.refetch()} retrying={clientsQuery.isFetching} />}
            {clientsQuery.isLoading ? <p className="px-5 pb-5 text-sm text-muted-foreground">Cargando clientes…</p> : results.length ? (
              <ul aria-label="Directorio de clientes" aria-busy={directoryBusy} className="client-directory-list custom-scrollbar divide-y divide-border border-t border-border">
                {results.map((client, index) => (
                  <li key={client.id}>
                    <button ref={(node) => { if (node) clientButtonsRef.current.set(client.id, node); else clientButtonsRef.current.delete(client.id) }} type="button" aria-label={client.nombre} aria-pressed={selectedId === client.id} tabIndex={index === Math.min(rovingIndex, results.length - 1) ? 0 : -1} disabled={staleResults} onFocus={() => setRovingIndex(index)} onKeyDown={(event) => clientKeyDown(event, index, client.id)} onClick={() => { if (!staleResults) setSelectedId(client.id) }} className={`grid min-h-14 w-full min-w-0 gap-3 border-l-[3px] px-4 py-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:cursor-wait disabled:opacity-50 ${selectedId === client.id ? 'border-l-primary bg-primary/10' : 'border-l-transparent hover:bg-muted/60'}`}>
                      <span className="flex min-w-0 items-center gap-3">
                        <span aria-hidden="true" className="client-directory-avatar">{client.nombre.trim().split(/\s+/).slice(0, 2).map((part) => part[0]).join('').toUpperCase()}</span>
                        <span className="min-w-0 flex-1"><span className="block break-words font-medium leading-snug [overflow-wrap:anywhere]">{client.nombre}</span><span className="mt-1 block break-words text-xs leading-relaxed text-muted-foreground [overflow-wrap:anywhere]">{[client.telefono, client.correo].filter(Boolean).join(' · ') || 'Sin contacto'}</span></span>
                        {selectedId === client.id && <CheckCircle2 aria-label="Seleccionado" className="h-4 w-4 shrink-0 text-primary" />}
                        {!client.activo && <CircleOff aria-label="Inactivo" className="h-4 w-4 shrink-0 text-muted-foreground" />}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : !clientsQuery.isError && !directoryBusy && <p className="px-5 pb-5 text-sm text-muted-foreground">No se encontraron clientes.</p>}
            {!clientsQuery.isLoading && !clientsQuery.isError && <Pagination label="Paginación del directorio" pagination={clientsQuery.data?.paginacion} page={page} onPageChange={(next) => { setPage(next); setRovingIndex(0) }} pending={directoryBusy} />}
          </CardContent>
        </Card>

        {selectedId ? <ClienteDetail key={`${selectedId}:${sessionScope}`} clientId={selectedId} onEdit={openEdit} onDeleted={handleDeleted} onDeletionPending={handleDeletionPending} savePending={saveClient.isPending} isAdmin={isAdmin} sessionScope={sessionScope} focusRequested={focusDetailId === selectedId} onFocused={() => setFocusDetailId(null)} onFocusFailed={() => searchRef.current?.focus()} /> : <Card className="client-start-guide min-h-72"><CardContent className="mx-auto max-w-md p-0"><span className="management-icon"><UserRound aria-hidden="true" className="h-6 w-6" /></span><p className="mt-5 text-2xl font-semibold tracking-tight">Busca un cliente para comenzar</p><p className="mt-2 text-sm leading-relaxed text-muted-foreground">Su ficha y la captura del ticket aparecerán aquí. Usa el directorio para encontrarlo rápidamente.</p><ol aria-label="Pasos para registrar una venta"><li><span aria-hidden="true">1</span><span>Busca por nombre, teléfono o correo.</span></li><li><span aria-hidden="true">2</span><span>Abre su ficha y escribe el folio del ticket.</span></li><li><span aria-hidden="true">3</span><span>Captura el importe y pulsa Enter para guardar.</span></li></ol></CardContent></Card>}
      </div>
    </div>
  )
}
