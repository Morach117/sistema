import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useDebounce } from 'use-debounce'
import { Check, ChevronLeft, ChevronRight, RefreshCw, RotateCcw, Search, Send, Undo2, WifiOff } from 'lucide-react'
import api from '@/lib/api'
import { readSession } from '@/auth/session'
import { Button } from '@/components/ui/button'
import InventoryProductCard from './InventoryProductCard'
import InventoryProductPhoto from './InventoryProductPhoto'
import useInventoryAutosave from './useInventoryAutosave'
import useInventoryPhotos from './useInventoryPhotos'
import { writeInventoryCache } from './inventoryOffline'
import { loadInventoryProducts, updateInventoryProductCache } from './inventoryProductCache'
import { inventoryError, inventoryField, inventoryProductMatchRank, normalizeSearchText } from './inventoryUtils'
import '@/styles/inventario-employee.css'

const PAGE_SIZE = 25
const STATUS_FILTERS = [
  ['todos', 'Todos'],
  ['pendientes', 'Por contar'],
  ['reconteo', 'Volver a contar'],
  ['contados', 'Guardados'],
]
const bucket = (product) => Number(product.reconteo_pendiente) === 1 ? 'recount' : product.cantidad == null ? 'pending' : 'saved'
const countedTime = (product) => Date.parse(product.contado_en) || 0
const pageKeyPrefix = (userId, assignmentId) => ['inventario', 'productos-empleado', userId, assignmentId]

function defaultAssignmentId(letters) {
  const withRecounts = letters.find((letter) => letter.estado === 'pendiente' && Number(letter.reconteos || 0) > 0)
  if (withRecounts) return withRecounts.asignacion_id
  const withPending = letters.find((letter) => letter.estado === 'pendiente' && Number(letter.contados || 0) < Number(letter.total || 0))
  return (withPending || letters[0])?.asignacion_id ?? null
}

function EmployeeLetterView({ assignmentId, summaryLetter, summary, letters, selectedId, onSelectLetter, user, onAction, onPendingChange }) {
  const client = useQueryClient()
  const [search, setSearch] = useState('')
  const [debouncedSearch] = useDebounce(search, 300)
  const [appliedSearch, setAppliedSearch] = useState('')
  const [status, setStatus] = useState('todos')
  const [page, setPage] = useState(0)
  const [focused, setFocused] = useState(null)
  const [lastSaved, setLastSaved] = useState(null)
  const [undoing, setUndoing] = useState(false)
  const [message, setMessage] = useState('')
  const [undoError, setUndoError] = useState(null)
  const [cacheError, setCacheError] = useState(null)
  const [accessDenied, setAccessDenied] = useState(false)
  const nextCountHeading = useRef(null)
  const progressHeading = useRef(null)
  const closed = summary.inventario.estado === 'cerrado'
  const queryPrefix = pageKeyPrefix(user.id, assignmentId)

  const applySaved = useCallback(async (result, isCount = false) => {
    const queries = client.getQueriesData({ queryKey: queryPrefix })
    const previous = queries
      .flatMap(([, data]) => data?.productos || [])
      .filter((product) => Number(product.id) === Number(result.id))
      .sort((left, right) => Number(right.version) - Number(left.version))[0]
    if (previous && Number(result.version) < Number(previous.version)) {
      await updateInventoryProductCache(user.id, assignmentId, previous).catch(setCacheError)
      return false
    }
    const updated = isCount ? { ...result, contado_en: result.contado_en || new Date().toISOString() } : result
    const delta = previous ? (updated.cantidad === null ? 0 : 1) - (previous.cantidad === null ? 0 : 1) : 0
    client.setQueriesData({ queryKey: queryPrefix }, (data) => {
      if (!data) return data
      return {
        ...data,
        asignacion: { ...data.asignacion, contados: Math.max(0, Number(data.asignacion.contados) + delta) },
        productos: data.productos.map((product) => Number(product.id) === Number(updated.id) ? { ...product, ...updated } : product),
      }
    })
    await Promise.all(client.getQueriesData({ queryKey: queryPrefix }).map(async ([key, data]) => {
      if (!data) return
      try { await writeInventoryCache(user.id, `productos:${assignmentId}:${String(key[4] || '').trim()}:${key[5]}:${key[6]}`, data) }
      catch (error) { setCacheError(error) }
    }))
    await updateInventoryProductCache(user.id, assignmentId, updated).catch(setCacheError)
    client.invalidateQueries({ queryKey: ['inventario', 'resumen'] })
    return true
  }, [assignmentId, client, queryPrefix, user.id])

  const autosave = useInventoryAutosave({
    storageKey: `${user.id}:${assignmentId}`,
    save: async (product, payload) => {
      if (Number(readSession()?.user.id) !== Number(user.id)) throw { response: { status: 403, data: { error: 'La sesión cambió. Vuelve a entrar con tu usuario para enviar estos conteos.' } } }
      await client.cancelQueries({ queryKey: queryPrefix })
      const result = (await api.put(`/api/inventario/partidas/${product.id}`, payload, { timeout: 15_000 })).data.data
      const current = await applySaved(result, true)
      setLastSaved(current ? { assignmentId, ...result } : null)
      setMessage(current ? '' : 'La cantidad cambió en otra sesión. Se conserva el conteo más reciente.')
      setUndoError(null)
      return result
    },
    onConflict: () => query.refetch(),
  })

  const photos = useInventoryPhotos({
    userId: user.id,
    assignmentId,
    onUploaded: (result) => {
      client.setQueriesData({ queryKey: queryPrefix }, (data) => data ? {
        ...data,
        productos: data.productos.map((product) => Number(product.id) === Number(result.id) && Number(result.foto?.id || 0) >= Number(product.foto?.id || 0)
          ? { ...product, foto: result.foto }
          : product),
      } : data)
      client.invalidateQueries({ queryKey: ['inventario', 'resumen'] })
      updateInventoryProductCache(user.id, assignmentId, result).catch(setCacheError)
    },
  })

  const busy = undoing || autosave.blocking || photos.uploading
  const pending = autosave.pendingCount || 0

  const query = useQuery({
    queryKey: [...queryPrefix, appliedSearch, status, page],
    queryFn: async ({ signal }) => loadInventoryProducts(
      user.id,
      assignmentId,
      { search: appliedSearch, estado: status, page, pageSize: PAGE_SIZE },
      async () => {
        if (Number(readSession()?.user.id) !== Number(user.id)) throw { response: { status: 403 } }
        return (await api.get(`/api/inventario/asignaciones/${assignmentId}/productos`, {
          signal,
          params: { search: appliedSearch.trim(), estado: status, limit: PAGE_SIZE, offset: page * PAGE_SIZE },
          timeout: 20_000,
        })).data.data
      },
      setCacheError,
    ),
    retry: false,
    networkMode: 'always',
    staleTime: 30_000,
    refetchOnWindowFocus: !focused && !autosave.pending,
    refetchInterval: focused || autosave.pending ? false : 60_000,
  })

  const denied = accessDenied || [403, 404].includes(query.error?.response?.status)
  const assignment = denied ? null : (query.data?.asignacion || summaryLetter)
  const pageProducts = useMemo(() => (denied ? [] : (query.data?.productos || [])), [denied, query.data?.productos])
  const pageTotal = denied ? 0 : Number(query.data?.total || 0)
  const editable = !!assignment && !closed && assignment.estado === 'pendiente'
  const offline = Boolean(summary._offline) || Boolean(query.data?._offline) || autosave.offline

  useEffect(() => {
    if ([403, 404].includes(query.error?.response?.status)) setAccessDenied(true)
    else if (query.isSuccess && !query.data?._offline) setAccessDenied(false)
  }, [query.error, query.isSuccess, query.data])

  useEffect(() => {
    if (!busy && focused === null) setAppliedSearch(debouncedSearch)
  }, [busy, focused, debouncedSearch])

  useEffect(() => {
    if (!editable) setFocused(null)
  }, [editable])

  useEffect(() => {
    if (query.data && !busy) {
      setPage((value) => Math.min(value, Math.max(0, Math.ceil(pageTotal / PAGE_SIZE) - 1)))
    }
  }, [query.data, pageTotal, busy])

  useEffect(() => { onPendingChange?.(busy) }, [busy, onPendingChange])
  useEffect(() => () => onPendingChange?.(false), [onPendingChange])

  const wasPending = useRef(false)
  const needsRefresh = useRef(false)
  useEffect(() => {
    if (wasPending.current && !autosave.pending) needsRefresh.current = true
    wasPending.current = autosave.pending
    if (needsRefresh.current && !busy && focused === null) {
      needsRefresh.current = false
      client.invalidateQueries({ queryKey: ['inventario'] })
    }
  }, [autosave.pending, busy, focused, client])

  const total = letters.reduce((sum, letter) => sum + Number(
    Number(letter.asignacion_id) === Number(assignmentId) && assignment ? assignment.total : letter.total,
  ), 0)
  const counted = letters.reduce((sum, letter) => sum + Number(
    Number(letter.asignacion_id) === Number(assignmentId) && assignment ? assignment.contados : letter.contados,
  ), 0)
  const percent = total ? Math.min(counted < total ? 99 : 100, Math.round(counted / total * 100)) : 0

  const readyToSend = letters.filter((letter) => {
    const active = Number(letter.asignacion_id) === Number(assignmentId) && assignment ? assignment : letter
    return !closed && active.estado === 'pendiente' && Number(active.total) > 0 && Number(active.contados) >= Number(active.total) && Number(active.reconteos || 0) === 0
  })
  const submittedCount = letters.filter((letter) => {
    const active = Number(letter.asignacion_id) === Number(assignmentId) && assignment ? assignment : letter
    return active.estado && active.estado !== 'pendiente'
  }).length
  const canUndo = Boolean(lastSaved?.movimientoId && editable)

  const searchTerm = normalizeSearchText(search)
  const { visibleRows, groups, rankedMatches } = useMemo(() => {
    const filtered = pageProducts.filter((product) => !searchTerm || focused?.id === product.id || autosave.entries[product.id] ||
      inventoryProductMatchRank(product, search) < Infinity)
    if (searchTerm) {
      const ranked = [...filtered].sort((left, right) => {
        const rankDiff = inventoryProductMatchRank(left, search) - inventoryProductMatchRank(right, search)
        if (rankDiff !== 0) return rankDiff
        return left.id - right.id
      })
      return { visibleRows: ranked, groups: { recount: [], pending: [], saved: [] }, rankedMatches: ranked }
    }
    const grouped = { recount: [], pending: [], saved: [] }
    for (const product of filtered) {
      const group = focused?.id === product.id && focused.bucket !== 'saved' ? focused.bucket : bucket(product)
      grouped[group].push(product)
    }
    grouped.recount.sort((a, b) => a.id - b.id)
    grouped.pending.sort((a, b) => a.id - b.id)
    const savedTime = (product) => focused?.id === product.id ? focused.time : countedTime(product)
    grouped.saved.sort((a, b) => savedTime(a) - savedTime(b) || a.id - b.id)
    return { visibleRows: filtered, groups: grouped, rankedMatches: [] }
  }, [autosave.entries, focused, pageProducts, search, searchTerm])

  function refresh() {
    client.invalidateQueries({ queryKey: ['inventario', 'resumen'] })
    query.refetch()
  }

  function sync() {
    autosave.syncAll()
    query.refetch()
  }

  async function undo() {
    if (!canUndo || pending || undoing) return
    setUndoing(true)
    setUndoError(null)
    try {
      const result = (await api.post(`/api/inventario/movimientos/${lastSaved.movimientoId}/deshacer`, {})).data.data
      const current = await applySaved(result)
      setLastSaved(null)
      setMessage(current ? 'Se deshizo el último guardado.' : 'La cantidad cambió en otra sesión. Se conserva el conteo más reciente.')
    } catch (error) { setUndoError(error); refresh() }
    finally { setUndoing(false) }
  }

  function submit() {
    const urls = readyToSend.map((letter) => `/api/inventario/asignaciones/${letter.asignacion_id}/enviar`)
    onAction({ title: 'Enviar conteos a revisión', description: 'El administrador revisará los grupos de productos que ya terminaste.', url: urls[0], urls, payload: {}, submitLabel: 'Enviar a revisión' })
  }

  const canUpload = editable && !!query.data?.puede_subir_fotos
  function productCard(product) {
    return <InventoryProductCard key={product.id} product={product} editable={editable} compact
      entry={autosave.entries[product.id]} locked={busy && !autosave.entries[product.id]}
      onUpdate={autosave.update} onFlush={autosave.flush} onDiscard={autosave.discard} onRebase={autosave.rebase}
      onFocusChange={(id) => setFocused((previous) => id == null ? (previous?.id === product.id ? null : previous) : previous?.id === id ? previous : { id, bucket: bucket(product), time: countedTime(product) })}
      onSubmit={() => (nextCountHeading.current || progressHeading.current)?.focus({ preventScroll: true })}
      photo={(canUpload || product.foto) && <InventoryProductPhoto product={product} canUpload={canUpload} onUpload={photos.upload} disabled={photos.uploading} />} />
  }

  const sections = [
    { id: 'recount', title: 'Volver a contar', products: groups.recount, icon: RotateCcw },
    { id: 'pending', title: 'Por contar', products: groups.pending },
    { id: 'saved', title: 'Guardados', products: groups.saved, icon: Check },
  ]
  const totalPages = Math.max(1, Math.ceil(pageTotal / PAGE_SIZE))
  const rangeStart = pageTotal ? page * PAGE_SIZE + 1 : 0
  const rangeEnd = Math.min((page + 1) * PAGE_SIZE, pageTotal)

  function goToPage(nextPage) {
    setPage(nextPage)
    progressHeading.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' })
  }

  return <section className="inventory-employee-count" aria-label="Mis productos del inventario">
    <div className="inventory-employee-progress workspace-panel">
      <div><h2 ref={progressHeading} tabIndex={-1}>Mi avance</h2><p>{counted} de {total} productos contados</p></div>
      <strong>{percent}%</strong>
      <progress className="inventory-progress" aria-label="Avance de todos mis productos" value={counted} max={total || 1} />
    </div>
    {letters.length > 1 && <nav aria-label="Mis letras asignadas" className="inventory-employee-letters">
      {[...letters].sort((left, right) => {
        const liveLeft = Number(left.asignacion_id) === Number(selectedId) && assignment ? assignment : left
        const liveRight = Number(right.asignacion_id) === Number(selectedId) && assignment ? assignment : right
        const completeLeft = liveLeft.estado !== 'pendiente' || (Number(liveLeft.total) > 0 && Number(liveLeft.contados) >= Number(liveLeft.total) && Number(liveLeft.reconteos || 0) === 0)
        const completeRight = liveRight.estado !== 'pendiente' || (Number(liveRight.total) > 0 && Number(liveRight.contados) >= Number(liveRight.total) && Number(liveRight.reconteos || 0) === 0)
        return Number(completeLeft) - Number(completeRight) || String(left.letra).localeCompare(String(right.letra), 'es-MX')
      }).map((letter) => {
        const active = Number(letter.asignacion_id) === Number(selectedId)
        const live = active && assignment ? assignment : letter
        const recountCount = Number(live.reconteos || 0)
        const complete = live.estado !== 'pendiente' || (Number(live.total) > 0 && Number(live.contados) >= Number(live.total) && recountCount === 0)
        return <Button key={letter.asignacion_id} type="button" variant={active ? 'default' : 'outline'} size="sm"
          aria-pressed={active} disabled={busy} title={complete ? `Letra ${letter.letra} completa` : undefined}
          className={`inventory-employee-letter-tab${complete ? ' is-complete' : ''}`}
          onClick={() => onSelectLetter(letter.asignacion_id)}>
          <span>Letra {letter.letra}</span>
          <small>{Number(live.contados || 0)}/{Number(live.total || 0)}</small>
          {recountCount > 0 && <span className="inventory-employee-letter-recount" aria-label={`${recountCount} por volver a contar`}>{recountCount}</span>}
          {complete && <Check aria-hidden="true" className="h-3.5 w-3.5" />}
        </Button>
      })}
    </nav>}
    <div className="inventory-employee-tools">
      <label><span className="sr-only">Buscar productos del inventario</span><Search aria-hidden="true" className="h-4 w-4" /><input type="search" className={inventoryField} placeholder="Buscar producto o código" value={search} onChange={(event) => { setSearch(event.target.value); setPage(0) }} disabled={busy} /></label>
      <Button type="button" variant="outline" className="gap-2" onClick={refresh} disabled={busy || query.isFetching}><RefreshCw aria-hidden="true" className={`h-4 w-4 ${query.isFetching ? 'animate-spin' : ''}`} />Actualizar</Button>
    </div>
    <div className="inventory-employee-filters" role="group" aria-label="Filtrar productos">
      {STATUS_FILTERS.map(([id, label]) => <Button key={id} type="button" size="sm" variant={status === id ? 'default' : 'outline'} aria-pressed={status === id} disabled={busy} onClick={() => { setStatus(id); setPage(0) }}>{label}</Button>)}
    </div>
    {!closed && <p className="inventory-employee-help">La cantidad se guarda automáticamente. Si no hay piezas, escribe 0.</p>}
    {query.isLoading && <p role="status" className="text-sm text-muted-foreground">Cargando productos…</p>}
    {query.error && <div role="alert" className="inventory-note text-sm">{inventoryError(query.error)}</div>}
    {(pending > 0 || offline) && <div role="status" className={`inventory-sync-banner ${offline ? 'is-offline' : ''}`}>
      {offline && <WifiOff aria-hidden="true" className="h-5 w-5" />}
      <p>{offline ? 'Sin conexión. Puedes seguir contando.' : `${pending} cambios pendientes de enviar.`}</p>
      {pending > 0 && <Button type="button" variant="outline" disabled={offline || busy} onClick={sync}>Sincronizar</Button>}
    </div>}
    {cacheError && <p role="status" className="text-sm text-muted-foreground">No se pudo preparar una copia de la lista en este dispositivo.</p>}
    {autosave.storageError && <p role="alert" className="inventory-note text-sm">Mantén esta página abierta hasta que tus cantidades se guarden en el servidor.</p>}
    {autosave.navigationBlocked && <p role="status" className="inventory-note text-sm">Antes de salir, espera a que se guarde o descarta el cambio pendiente.</p>}
    {submittedCount > 0 && <p role="status" className="text-sm text-muted-foreground">Conteo enviado a revisión. Puedes consultar las cantidades guardadas.</p>}
    {readyToSend.length > 0 && <Button type="button" className="inventory-send-count gap-2" disabled={busy || pending > 0 || offline} onClick={submit}><Send aria-hidden="true" className="h-4 w-4" />Enviar a revisión</Button>}
    {(message || canUndo) && <div role="status" className="inventory-employee-feedback">
      {message && <p>{message}</p>}
      {canUndo && <Button type="button" variant="ghost" className="gap-2" disabled={pending > 0 || busy || offline} onClick={undo}><Undo2 aria-hidden="true" className="h-4 w-4" />Deshacer último guardado</Button>}
    </div>}
    {undoError && <p role="alert" className="text-sm text-destructive">{inventoryError(undoError)}</p>}
    {pageTotal > PAGE_SIZE && <div className="inventory-employee-page-bar">
      <p className="text-xs text-muted-foreground">Mostrando {rangeStart}–{rangeEnd} de {pageTotal.toLocaleString('es-MX')} productos · Página {page + 1} de {totalPages}</p>
    </div>}
    <div className="inventory-employee-products">{searchTerm
      ? rankedMatches.map(productCard)
      : sections.flatMap(({ id, title, products, icon: Icon }) => products.length > 0 ? [
        <h3 className={`inventory-employee-section inventory-employee-section-${id}`} key={id} ref={id === 'pending' || (id === 'recount' && !groups.pending.length) ? nextCountHeading : null} tabIndex={-1}>{Icon && <Icon aria-hidden="true" className="h-5 w-5" />}{title} <small>{products.length}</small></h3>,
        ...products.map(productCard),
      ] : [])}</div>
    {!query.isLoading && !visibleRows.length && !query.error && <p className="inventory-empty text-sm text-muted-foreground">{searchTerm ? 'No encontramos productos con esa búsqueda.' : 'No hay productos para mostrar.'}</p>}
    {pageTotal > PAGE_SIZE && <nav aria-label="Paginación de productos de inventario" className="inventory-employee-pagination">
      <p className="text-xs text-muted-foreground">{rangeStart}–{rangeEnd} de {pageTotal.toLocaleString('es-MX')} productos</p>
      <div className="flex gap-2">
        <Button type="button" variant="outline" className="gap-1.5" disabled={page === 0 || busy || query.isFetching} onClick={() => goToPage(Math.max(0, page - 1))}><ChevronLeft aria-hidden="true" className="h-4 w-4" />Anterior</Button>
        <Button type="button" variant="outline" className="gap-1.5" disabled={(page + 1) * PAGE_SIZE >= pageTotal || busy || query.isFetching} onClick={() => goToPage(page + 1)}>Siguiente<ChevronRight aria-hidden="true" className="h-4 w-4" /></Button>
      </div>
    </nav>}
  </section>
}

export default function InventoryEmployeeCount({ summary, user, onAction, onPendingChange }) {
  const letters = useMemo(() => (summary.letras || []).filter((letter) => letter.asignacion_id), [summary.letras])
  const [selectedId, setSelectedId] = useState(() => defaultAssignmentId(letters))
  const currentLetter = letters.find((letter) => Number(letter.asignacion_id) === Number(selectedId)) || letters[0] || null

  if (!currentLetter) {
    return <section className="inventory-employee-count" aria-label="Mis productos del inventario">
      <div className="inventory-employee-progress workspace-panel">
        <div><h2>Mi avance</h2><p>0 de 0 productos contados</p></div>
        <strong>0%</strong>
        <progress className="inventory-progress" aria-label="Avance de todos mis productos" value={0} max={1} />
      </div>
      <div className="inventory-empty"><h3 className="font-semibold">Aún no tienes productos asignados</h3><p className="mt-2 text-sm text-muted-foreground">Cuando el administrador te asigne productos, aparecerán aquí.</p></div>
    </section>
  }

  return <EmployeeLetterView
    key={`${user.id}:${currentLetter.asignacion_id}`}
    assignmentId={currentLetter.asignacion_id}
    summaryLetter={currentLetter}
    summary={summary}
    letters={letters}
    selectedId={currentLetter.asignacion_id}
    onSelectLetter={setSelectedId}
    user={user}
    onAction={onAction}
    onPendingChange={onPendingChange}
  />
}
