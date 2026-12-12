import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useQueries, useQueryClient } from '@tanstack/react-query'
import { Check, RefreshCw, RotateCcw, Search, Send, Undo2, WifiOff } from 'lucide-react'
import api from '@/lib/api'
import { readSession } from '@/auth/session'
import { Button } from '@/components/ui/button'
import InventoryProductCard from './InventoryProductCard'
import InventoryProductPhoto from './InventoryProductPhoto'
import useInventoryAutosave from './useInventoryAutosave'
import useInventoryPhotos from './useInventoryPhotos'
import { loadCompleteInventoryProducts, updateInventoryProductCache } from './inventoryProductCache'
import { inventoryError, inventoryField } from './inventoryUtils'
import '@/styles/inventario-employee.css'

const completeKey = (userId, assignmentId) => ['inventario', 'productos-completos', userId, assignmentId]
const VISIBLE_STEP = 40
const INITIAL_VISIBLE = { recount: VISIBLE_STEP, pending: VISIBLE_STEP, saved: VISIBLE_STEP }
const bucket = (product) => Number(product.reconteo_pendiente) === 1 ? 'recount' : product.cantidad == null ? 'pending' : 'saved'
const fold = (value) => String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
const countedTime = (product) => Date.parse(product.contado_en) || 0
const denied = (error) => [401, 403, 404].includes(error?.response?.status)

const EmployeeAssignment = memo(function EmployeeAssignment({ userId, assignmentId, onSave, onState }) {
  const client = useQueryClient()
  const key = completeKey(userId, assignmentId)
  const autosave = useInventoryAutosave({
    storageKey: `${userId}:${assignmentId}`,
    save: (product, payload) => onSave(assignmentId, product, payload),
    onConflict: () => client.invalidateQueries({ queryKey: key }),
  })
  const photos = useInventoryPhotos({ userId, assignmentId, onUploaded: (result) => {
    client.setQueryData(key, (data) => data && { ...data, productos: data.productos.map((product) =>
      Number(product.id) === Number(result.id) && Number(result.foto?.id || 0) >= Number(product.foto?.id || 0) ? { ...product, foto: result.foto } : product),
    })
    client.invalidateQueries({ queryKey: ['inventario', 'resumen'] })
  } })
  const current = useRef(null)
  current.current = { autosave, photos }

  // Each assignment keeps its original durable count journal while photos upload directly to the server.
  useEffect(() => { onState(assignmentId, current.current) }, [assignmentId, onState,
    autosave.entries, autosave.blocking, autosave.offline, autosave.navigationBlocked, autosave.storageError,
    photos.uploading])
  useEffect(() => () => onState(assignmentId, null), [assignmentId, onState])
  return null
})

export default function InventoryEmployeeCount({ summary, user, onAction, onPendingChange }) {
  const client = useQueryClient()
  const [search, setSearch] = useState('')
  const [controls, setControls] = useState({})
  const [focused, setFocused] = useState(null)
  const [lastSaved, setLastSaved] = useState(null)
  const [undoing, setUndoing] = useState(false)
  const [message, setMessage] = useState('')
  const [undoError, setUndoError] = useState(null)
  const [cacheError, setCacheError] = useState(null)
  const [visibleBySection, setVisibleBySection] = useState(INITIAL_VISIBLE)
  const nextCountHeading = useRef(null)
  const progressHeading = useRef(null)
  const letters = (summary.letras || []).filter((letter) => letter.asignacion_id)
  const closed = summary.inventario.estado === 'cerrado'
  const queries = useQueries({ queries: letters.map(({ asignacion_id: assignmentId }) => ({
    queryKey: completeKey(user.id, assignmentId),
    queryFn: () => loadCompleteInventoryProducts(user.id, assignmentId, async (params) => {
      if (Number(readSession()?.user.id) !== Number(user.id)) throw { response: { status: 403 } }
      return (await api.get(`/api/inventario/asignaciones/${assignmentId}/productos`, { params, timeout: 30_000 })).data.data
    }, setCacheError),
    retry: false, networkMode: 'always', staleTime: 60_000, refetchOnWindowFocus: !focused,
    refetchInterval: focused ? false : 120_000,
  })) })

  const report = useCallback((id, next) => {
    setControls((current) => {
      const previous = current[id]
      if (!next) {
        if (!previous) return current
        const { [id]: _removed, ...remaining } = current
        return remaining
      }
      return { ...current, [id]: next }
    })
  }, [])
  const applySaved = useCallback(async (assignmentId, result, isCount = false) => {
    const key = completeKey(user.id, assignmentId)
    await client.cancelQueries({ queryKey: key })
    const previous = client.getQueryData(key)?.productos.find((product) => Number(product.id) === Number(result.id))
    if (previous && Number(result.version) < Number(previous.version)) {
      await updateInventoryProductCache(user.id, assignmentId, previous).catch(setCacheError)
      return false
    }
    const updated = isCount ? { ...result, contado_en: result.contado_en || new Date().toISOString() } : result
    client.setQueryData(key, (data) => {
      if (!data) return data
      const productos = data.productos.map((product) => Number(product.id) === Number(updated.id) ? { ...product, ...updated } : product)
      return { ...data, productos, asignacion: { ...data.asignacion, contados: productos.filter((product) => product.cantidad != null).length } }
    })
    await updateInventoryProductCache(user.id, assignmentId, updated).catch(setCacheError)
    client.invalidateQueries({ queryKey: ['inventario', 'resumen'] })
    return true
  }, [client, user.id])
  const saveCount = useCallback(async (assignmentId, product, payload) => {
    if (Number(readSession()?.user.id) !== Number(user.id)) throw { response: { status: 403, data: { error: 'La sesión cambió. Vuelve a entrar con tu usuario para enviar estos conteos.' } } }
    const result = (await api.put(`/api/inventario/partidas/${product.id}`, payload, { timeout: 15_000 })).data.data
    const current = await applySaved(assignmentId, result, true)
    setLastSaved(current ? { assignmentId, ...result } : null)
    setMessage(current ? '' : 'La cantidad cambió en otra sesión. Se conserva el conteo más reciente.')
    setUndoError(null)
    return result
  }, [applySaved, user.id])

  const active = letters.map((letter, index) => ({ letter, query: queries[index], controls: controls[letter.asignacion_id] }))
  const accessible = active.filter(({ query }) => !denied(query.error))
  const total = accessible.reduce((sum, { letter, query }) => sum + Number(query.data?.asignacion.total ?? letter.total), 0)
  const counted = accessible.reduce((sum, { letter, query }) => sum + Number(query.data?.asignacion.contados ?? letter.contados), 0)
  const pending = active.reduce((sum, { controls }) => sum + (controls?.autosave.pendingCount || 0), 0)
  const busy = undoing || active.some(({ controls }) => controls?.autosave.blocking || controls?.photos.uploading)
  const offline = Boolean(summary._offline) || active.some(({ query, controls }) => query.data?._offline || controls?.autosave.offline)
  const loading = queries.some((query) => query.isLoading)
  const fetching = queries.some((query) => query.isFetching)
  const errors = queries.filter((query) => query.error)
  const storageError = active.some(({ controls }) => controls?.autosave.storageError)
  const submission = accessible.filter(({ query }) => query.data?.asignacion.estado !== 'pendiente' && query.data?.asignacion.estado).length
  const readyToSend = accessible.filter(({ query }) => !closed && query.data?.asignacion.estado === 'pendiente' &&
    Number(query.data.asignacion.total) > 0 && Number(query.data.asignacion.contados) >= Number(query.data.asignacion.total))
  const canUndo = lastSaved?.movimientoId && !closed && accessible.some(({ letter, query }) =>
    letter.asignacion_id === lastSaved.assignmentId && query.data?.asignacion.estado === 'pendiente')
  const searchTerm = fold(search.trim())
  const { rows, groups } = useMemo(() => {
    const allRows = accessible.flatMap(({ query, controls: state }) => (query.data?.productos || []).map((product) => ({ product, query, controls: state })))
      .filter(({ product, controls: state }) => !searchTerm || focused?.id === product.id || state?.autosave.entries[product.id] ||
        [product.descripcion, product.codigo_barras, product.clave_sicar].some((value) => fold(value).includes(searchTerm)))
    const grouped = { recount: [], pending: [], saved: [] }
    for (const row of allRows) {
      const group = focused?.id === row.product.id && focused.bucket !== 'saved' ? focused.bucket : bucket(row.product)
      grouped[group].push(row)
    }
    grouped.recount.sort((a, b) => a.product.id - b.product.id)
    grouped.pending.sort((a, b) => a.product.id - b.product.id)
    const savedTime = (product) => focused?.id === product.id ? focused.time : countedTime(product)
    grouped.saved.sort((a, b) => savedTime(a.product) - savedTime(b.product) || a.product.id - b.product.id)
    return { rows: allRows, groups: grouped }
  }, [accessible, focused, searchTerm])

  useEffect(() => { onPendingChange?.(busy) }, [busy, onPendingChange])
  useEffect(() => () => onPendingChange?.(false), [onPendingChange])
  const focusedEditable = !focused || (!closed && rows.some(({ product, query }) => product.id === focused.id && query.data.asignacion.estado === 'pendiente'))
  useEffect(() => { if (!focusedEditable) setFocused(null) }, [focusedEditable])
  useEffect(() => {
    const refreshOnReconnect = () => client.invalidateQueries({ queryKey: ['inventario', 'productos-completos', user.id] })
    window.addEventListener('online', refreshOnReconnect)
    return () => window.removeEventListener('online', refreshOnReconnect)
  }, [client, user.id])

  function refresh() {
    client.invalidateQueries({ queryKey: ['inventario', 'resumen'] })
    for (const query of queries) query.refetch()
  }
  function sync() {
    for (const { controls } of active) {
      controls?.autosave.syncAll()
    }
  }
  async function undo() {
    if (!canUndo || pending || undoing) return
    setUndoing(true)
    setUndoError(null)
    try {
      const result = (await api.post(`/api/inventario/movimientos/${lastSaved.movimientoId}/deshacer`, {})).data.data
      const current = await applySaved(lastSaved.assignmentId, result)
      setLastSaved(null)
      setMessage(current ? 'Se deshizo el último guardado.' : 'La cantidad cambió en otra sesión. Se conserva el conteo más reciente.')
    } catch (error) { setUndoError(error); refresh() }
    finally { setUndoing(false) }
  }
  function submit() {
    const urls = readyToSend.map(({ letter }) => `/api/inventario/asignaciones/${letter.asignacion_id}/enviar`)
    onAction({ title: 'Enviar conteos a revisión', description: 'El administrador revisará los grupos de productos que ya terminaste.', url: urls[0], urls, payload: {}, submitLabel: 'Enviar a revisión' })
  }
  function productCard({ product, query, controls: state }) {
    const editable = !closed && query.data.asignacion.estado === 'pendiente' && !!state
    const { autosave, photos } = state || {}
    const canUpload = editable && !!query.data.puede_subir_fotos
    return <InventoryProductCard key={product.id} product={product} editable={editable} compact
      entry={autosave?.entries[product.id]} locked={busy && !autosave?.entries[product.id]}
      onUpdate={autosave?.update} onFlush={autosave?.flush} onDiscard={autosave?.discard} onRebase={autosave?.rebase}
      onFocusChange={(id) => setFocused((previous) => id == null ? (previous?.id === product.id ? null : previous) : previous?.id === id ? previous : { id, bucket: bucket(product), time: countedTime(product) })}
      onSubmit={() => (nextCountHeading.current || progressHeading.current)?.focus({ preventScroll: true })}
      photo={(canUpload || product.foto) && <InventoryProductPhoto product={product} canUpload={canUpload} onUpload={photos?.upload} disabled={photos?.uploading} />} />
  }
  const percent = total ? Math.min(counted < total ? 99 : 100, Math.round(counted / total * 100)) : 0
  const sections = [
    { id: 'recount', title: 'Volver a contar', products: groups.recount, icon: RotateCcw },
    { id: 'pending', title: 'Por contar', products: groups.pending },
    { id: 'saved', title: 'Guardados', products: groups.saved, icon: Check },
  ]
  return <section className="inventory-employee-count" aria-label="Mis productos del inventario">
    {letters.map(({ asignacion_id: id }) => <EmployeeAssignment key={id} userId={user.id} assignmentId={id} onState={report} onSave={saveCount} />)}
    <div className="inventory-employee-progress workspace-panel">
      <div><h2 ref={progressHeading} tabIndex={-1}>Mi avance</h2><p>{counted} de {total} productos contados</p></div>
      <strong>{percent}%</strong>
      <progress className="inventory-progress" aria-label="Avance de todos mis productos" value={counted} max={total || 1} />
    </div>
    {active.length === 0 && <div className="inventory-empty"><h3 className="font-semibold">Aún no tienes productos asignados</h3><p className="mt-2 text-sm text-muted-foreground">Cuando el administrador te asigne productos, aparecerán aquí.</p></div>}
    {active.length > 0 && <>
      <div className="inventory-employee-tools">
        <label><span className="sr-only">Buscar productos del inventario</span><Search aria-hidden="true" className="h-4 w-4" /><input type="search" className={inventoryField} placeholder="Buscar producto o código" value={search} onChange={(event) => { setSearch(event.target.value); setVisibleBySection(INITIAL_VISIBLE) }} /></label>
        <Button type="button" variant="outline" className="gap-2" onClick={refresh} disabled={busy || fetching}><RefreshCw aria-hidden="true" className={`h-4 w-4 ${fetching ? 'animate-spin' : ''}`} />Actualizar</Button>
      </div>
      {!closed && <p className="inventory-employee-help">La cantidad se guarda automáticamente. Si no hay piezas, escribe 0.</p>}
      {loading && <p role="status" className="text-sm text-muted-foreground">Cargando productos…</p>}
      {errors.length > 0 && <div role="alert" className="inventory-note text-sm">{inventoryError(errors[0].error)}</div>}
      {(pending > 0 || offline) && <div role="status" className={`inventory-sync-banner ${offline ? 'is-offline' : ''}`}>
        {offline && <WifiOff aria-hidden="true" className="h-5 w-5" />}
        <p>{offline ? 'Sin conexión. Puedes seguir contando.' : `${pending} cambios pendientes de enviar.`}</p>
        {pending > 0 && <Button type="button" variant="outline" disabled={offline || busy} onClick={sync}>Sincronizar</Button>}
      </div>}
      {cacheError && <p role="status" className="text-sm text-muted-foreground">No se pudo preparar una copia de la lista en este dispositivo.</p>}
      {storageError && <p role="alert" className="inventory-note text-sm">Mantén esta página abierta hasta que tus cantidades se guarden en el servidor.</p>}
      {active.some(({ controls }) => controls?.autosave.navigationBlocked) && <p role="status" className="inventory-note text-sm">Antes de salir, espera a que se guarde o descarta el cambio pendiente.</p>}
      {submission > 0 && <p role="status" className="text-sm text-muted-foreground">Conteo enviado a revisión. Puedes consultar las cantidades guardadas.</p>}
      {readyToSend.length > 0 && <Button type="button" className="inventory-send-count gap-2" disabled={busy || pending > 0 || offline} onClick={submit}><Send aria-hidden="true" className="h-4 w-4" />Enviar a revisión</Button>}
      {(message || canUndo) && <div role="status" className="inventory-employee-feedback">
        {message && <p>{message}</p>}
        {canUndo && <Button type="button" variant="ghost" className="gap-2" disabled={pending > 0 || busy || offline} onClick={undo}><Undo2 aria-hidden="true" className="h-4 w-4" />Deshacer último guardado</Button>}
      </div>}
      {undoError && <p role="alert" className="text-sm text-destructive">{inventoryError(undoError)}</p>}
      <div className="inventory-employee-products">{sections.flatMap(({ id, title, products, icon: Icon }) => {
        if (!products.length) return []
        const limit = visibleBySection[id] || VISIBLE_STEP
        const shown = products.slice(0, limit)
        const shownIds = new Set(shown.map(({ product }) => product.id))
        for (const row of products.slice(limit)) {
          if (focused?.id === row.product.id || row.controls?.autosave.entries[row.product.id]) {
            if (!shownIds.has(row.product.id)) { shown.push(row); shownIds.add(row.product.id) }
          }
        }
        const remaining = products.length - shown.length
        return [
          <h3 className={`inventory-employee-section inventory-employee-section-${id}`} key={id} ref={id === 'pending' || (id === 'recount' && !groups.pending.length) ? nextCountHeading : null} tabIndex={-1}>{Icon && <Icon aria-hidden="true" className="h-5 w-5" />}{title} <small>{products.length}</small></h3>,
          ...shown.map(productCard),
          ...(remaining > 0 ? [<Button key={`${id}-more`} type="button" variant="outline" className="inventory-employee-more" onClick={() => setVisibleBySection((current) => ({ ...current, [id]: (current[id] || VISIBLE_STEP) + VISIBLE_STEP }))}>Ver más en {title.toLowerCase()} ({remaining} restantes)</Button>] : []),
        ]
      })}</div>
      {!loading && !rows.length && !errors.length && <p className="inventory-empty text-sm text-muted-foreground">{searchTerm ? 'No encontramos productos con esa búsqueda.' : 'No hay productos para mostrar.'}</p>}
    </>}
  </section>
}
