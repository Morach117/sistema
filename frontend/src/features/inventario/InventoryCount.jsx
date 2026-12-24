import { useEffect, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useDebounce } from 'use-debounce'
import { ArrowLeft, CheckCheck, CloudCheck, Eye, EyeOff, RefreshCw, RotateCcw, Search, Send, Undo2, WifiOff } from 'lucide-react'
import api from '@/lib/api'
import { readSession } from '@/auth/session'
import { Button } from '@/components/ui/button'
import InventoryProductCard from './InventoryProductCard'
import InventoryProductPhoto from './InventoryProductPhoto'
import useInventoryAutosave from './useInventoryAutosave'
import useInventoryLiveSync from './useInventoryLiveSync'
import useInventoryPhotos from './useInventoryPhotos'
import useInventoryPrivacy from './useInventoryPrivacy'
import useInventoryValidation from './useInventoryValidation'
import { writeInventoryCache } from './inventoryOffline'
import { loadInventoryProducts, preloadInventoryProducts, updateInventoryProductCache } from './inventoryProductCache'
import { inventoryError, inventoryField, inventoryStates } from './inventoryUtils'

const PAGE_SIZE = 25
export default function InventoryCount({ assignmentId, user, onBack, onAction, onPendingChange }) {
  const isAdmin = user.rol === 'admin'
  const [search, setSearch] = useState('')
  const [debouncedSearch] = useDebounce(search, 300)
  const [appliedSearch, setAppliedSearch] = useState('')
  const [focusedProduct, setFocusedProduct] = useState(null)
  const [status, setStatus] = useState('todos')
  const [page, setPage] = useState(0)
  const [lastSaved, setLastSaved] = useState(null)
  const [message, setMessage] = useState('')
  const [undoError, setUndoError] = useState(null)
  const [undoing, setUndoing] = useState(false)
  const [cacheError, setCacheError] = useState(null)
  const [prepared, setPrepared] = useState(false)
  const [preparing, setPreparing] = useState(false)
  const [accessDenied, setAccessDenied] = useState(false)
  const client = useQueryClient()
  const validation = useInventoryValidation()
  const { hidden: hideAmounts, toggle: toggleHideAmounts } = useInventoryPrivacy()
  async function applySaved(result) {
    const previous = client.getQueriesData({ queryKey: ['inventario', 'productos', assignmentId] }).flatMap(([, data]) => data?.productos || []).filter((product) => Number(product.id) === Number(result.id)).sort((left, right) => Number(right.version) - Number(left.version))[0]
    if (previous && Number(result.version) < Number(previous.version)) {
      try { await updateInventoryProductCache(user.id, assignmentId, previous) } catch (error) { setCacheError(error) }
      query.refetch(); return false
    }
    const delta = previous ? (result.cantidad === null ? 0 : 1) - (previous.cantidad === null ? 0 : 1) : 0
    client.setQueriesData({ queryKey: ['inventario', 'productos', assignmentId] }, (data) => {
      if (!data) return data
      return {
        ...data,
        asignacion: { ...data.asignacion, contados: Number(data.asignacion.contados) + delta, estado: isAdmin && data.asignacion.estado === 'aprobada' ? 'en_revision' : data.asignacion.estado },
        productos: data.productos.map((product) => Number(product.id) === Number(result.id) ? { ...product, ...result, ...(isAdmin ? { diferencia: result.cantidad === null ? null : Number((Number(result.cantidad) - Number(product.existencia)).toFixed(2)) } : {}) } : product),
      }
    })
    await Promise.all(client.getQueriesData({ queryKey: ['inventario', 'productos', assignmentId] }).map(async ([key, data]) => {
      if (!data) return
      try { await writeInventoryCache(user.id, `productos:${assignmentId}:${key[3].trim()}:${key[4]}:${key[5]}`, data) }
      catch (error) { setCacheError(error) }
    }))
    try { await updateInventoryProductCache(user.id, assignmentId, result) } catch (error) { setCacheError(error) }
    return true
  }
  const autosave = useInventoryAutosave({
    storageKey: `${user.id}:${assignmentId}`,
    save: async (product, input) => {
      if (Number(readSession()?.user.id) !== Number(user.id)) throw { response: { status: 403, data: { error: 'La sesión cambió. Vuelve a entrar con tu usuario para enviar estos conteos.' } } }
      await client.cancelQueries({ queryKey: ['inventario', 'productos', assignmentId] })
      const result = (await api.put(`/api/inventario/partidas/${product.id}`, input, { timeout: 15_000 })).data.data
      const current = await applySaved(result)
      setLastSaved(current ? { ...result, descripcion: product.descripcion } : null); setMessage(current ? '' : 'La cantidad cambió en otra sesión. Se conserva el conteo más reciente.'); setUndoError(null)
      return result
    },
    onConflict: () => query.refetch(),
  })
  const photos = useInventoryPhotos({ userId: user.id, assignmentId, onUploaded: (result) => {
    client.setQueriesData({ queryKey: ['inventario', 'productos', assignmentId] }, (data) => data ? { ...data, productos: data.productos.map((product) => Number(product.id) === Number(result.id) && Number(result.foto?.id || 0) >= Number(product.foto?.id || 0) ? { ...product, foto: result.foto } : product) } : data)
    client.invalidateQueries({ queryKey: ['inventario', 'resumen'] })
    updateInventoryProductCache(user.id, assignmentId, result).catch(setCacheError)
  } })
  const busy = autosave.blocking || undoing || photos.uploading || validation.isPending
  const pending = autosave.pending || undoing || validation.isPending
  const query = useQuery({
    queryKey: ['inventario', 'productos', assignmentId, appliedSearch, status, page],
    queryFn: async ({ signal }) => loadInventoryProducts(user.id, assignmentId, { search: appliedSearch, estado: status, page, pageSize: PAGE_SIZE }, async () => (await api.get(`/api/inventario/asignaciones/${assignmentId}/productos`, { signal, params: { search: appliedSearch.trim(), estado: status, limit: PAGE_SIZE, offset: page * PAGE_SIZE }, timeout: 15_000 })).data.data, setCacheError),
    networkMode: 'always', retry: false, refetchInterval: pending || focusedProduct !== null ? false : 20_000, refetchOnWindowFocus: !pending && focusedProduct === null,
  })
  const denied = accessDenied || [403, 404].includes(query.error?.response?.status)
  const assignment = denied ? null : query.data?.asignacion
  const products = denied ? [] : query.data?.productos || []
  const total = Number(query.data?.total || 0)
  const closed = assignment?.inventario_estado === 'cerrado'
  useInventoryLiveSync(assignment?.inventario_id, { enabled: isAdmin && !closed })
  const editable = !!assignment && !closed && (isAdmin || assignment.estado === 'pendiente')
  const percent = assignment ? Math.round(Number(assignment.contados) / (Number(assignment.total) || 1) * 100) : 0
  const offline = autosave.offline || query.data?._offline
  useEffect(() => {
    if ([403, 404].includes(query.error?.response?.status)) setAccessDenied(true)
    else if (query.isSuccess && !query.data?._offline) setAccessDenied(false)
  }, [query.error, query.isSuccess, query.data])
  useEffect(() => {
    let active = true
    const controller = new AbortController()
    async function prepare() {
      if (navigator.onLine === false) return
      setPreparing(true)
      try {
        await preloadInventoryProducts(user.id, assignmentId, async (params) => {
          if (Number(readSession()?.user.id) !== Number(user.id)) throw { response: { status: 403 } }
          return (await api.get(`/api/inventario/asignaciones/${assignmentId}/productos`, { params, signal: controller.signal, timeout: 15_000 })).data.data
        })
        if (active) { setPrepared(true); setCacheError(null) }
      } catch (error) { if (active && error.code !== 'ERR_CANCELED') setCacheError(error) }
      finally { if (active) setPreparing(false) }
    }
    prepare()
    window.addEventListener('online', prepare)
    return () => { active = false; controller.abort(); window.removeEventListener('online', prepare) }
  }, [user.id, assignmentId])
  useEffect(() => { if (!editable) setFocusedProduct(null) }, [editable])
  const wasPending = useRef(false)
  const needsRefresh = useRef(false)
  useEffect(() => {
    if (wasPending.current && !autosave.pending) needsRefresh.current = true
    wasPending.current = autosave.pending
    if (needsRefresh.current && !busy && focusedProduct === null) { needsRefresh.current = false; client.invalidateQueries({ queryKey: ['inventario'] }) }
  }, [autosave.pending, busy, focusedProduct, client])
  useEffect(() => { if (!busy && focusedProduct === null) setAppliedSearch(debouncedSearch) }, [busy, focusedProduct, debouncedSearch])
  useEffect(() => { onPendingChange?.(busy) }, [busy, onPendingChange])
  useEffect(() => () => onPendingChange?.(false), [onPendingChange])
  useEffect(() => {
    if (query.data && !busy) setPage((value) => Math.min(value, Math.max(0, Math.ceil(total / PAGE_SIZE) - 1)))
  }, [query.data, total, busy])
  async function undo() {
    if (pending || !lastSaved) return
    setUndoing(true); setUndoError(null)
    try {
      const result = (await api.post(`/api/inventario/movimientos/${lastSaved.movimientoId}/deshacer`, {})).data.data
      await applySaved(result); setLastSaved(null); setMessage('Se deshizo el último guardado.')
      await client.invalidateQueries({ queryKey: ['inventario'] })
    } catch (error) { setUndoError(error); query.refetch() }
    finally { setUndoing(false) }
  }
  function review(accion) {
    onAction({
      title: accion === 'aprobar' ? `Aprobar letra ${assignment.letra}` : `Mandar letra ${assignment.letra} a reconteo`,
      description: accion === 'aprobar' ? 'Confirma que revisaste las cantidades de esta letra.' : 'Se borrarán las cantidades de esta letra para contarlas de nuevo. El historial conservará las cantidades anteriores.',
      url: `/api/inventario/asignaciones/${assignmentId}/revisar`, payload: { accion },
      ...(accion === 'reconteo' ? { field: { name: 'nota', label: 'Motivo del reconteo' } } : {}), submitLabel: accion === 'aprobar' ? 'Aprobar conteo' : 'Confirmar reconteo',
    })
  }
  function recount(product) {
    onAction({ title: 'Mandar producto a reconteo', description: `El empleado volverá a contar «${product.descripcion}». La cantidad actual quedará en el historial.`, url: `/api/inventario/partidas/${product.id}/reconteo`, payload: { version: product.version }, submitLabel: 'Confirmar reconteo' })
  }
  function validate(product, trigger) {
    if (validation.isPending) return
    const heading = trigger.closest('article')?.querySelector('h3')
    validation.mutate({ id: product.id, version: product.version }, {
      onSuccess: () => heading?.focus({ preventScroll: true }),
    })
  }
  return (
    <section className={`inventory-count-view grid min-w-0 gap-5 ${!isAdmin ? 'inventory-employee-count' : ''}`}>
      <div className="flex flex-wrap items-center justify-between gap-3"><Button type="button" variant="outline" className="gap-2" onClick={onBack} disabled={busy}><ArrowLeft aria-hidden="true" className="h-4 w-4" />{isAdmin ? 'Volver a revisión' : 'Volver a mis letras'}</Button><div className="flex flex-wrap items-center gap-2">{isAdmin && <Button type="button" variant={hideAmounts ? 'default' : 'outline'} aria-pressed={hideAmounts} className="gap-2" onClick={toggleHideAmounts}>{hideAmounts ? <Eye aria-hidden="true" className="h-4 w-4" /> : <EyeOff aria-hidden="true" className="h-4 w-4" />}{hideAmounts ? 'Mostrar cantidades' : 'Ocultar cantidades'}</Button>}<Button type="button" variant="ghost" className="gap-2" disabled={busy || query.isFetching} onClick={() => query.refetch()}><RefreshCw aria-hidden="true" className={`h-4 w-4 ${query.isFetching ? 'animate-spin' : ''}`} />Actualizar</Button></div></div>
      {assignment && <>
        <div className="inventory-count-overview"><div className="inventory-count-heading"><span className="inventory-initial">{assignment.letra}</span><div className="min-w-0 flex-1"><p className="workspace-eyebrow">{isAdmin ? 'Revisión de productos' : 'Tu letra asignada'}</p><h2 className="text-xl font-semibold">{isAdmin ? 'Revisar letra' : 'Contar letra'} {assignment.letra}</h2><p className="mt-1 break-words text-sm text-muted-foreground">{assignment.empleado} · {assignment.contados} de {assignment.total} productos</p><span className={`inventory-status inventory-status-${assignment.estado} mt-2`}>{inventoryStates[assignment.estado] || assignment.estado}</span></div><div className="inventory-count-progress-number"><strong>{percent}%</strong><span>de avance</span></div></div>
        <progress aria-label="Avance de esta letra" className="inventory-progress mt-4" value={Number(assignment.contados)} max={Number(assignment.total) || 1} /><p className="mt-2 text-sm text-muted-foreground">{Math.max(0, Number(assignment.total) - Number(assignment.contados))} por contar{Number(assignment.reconteos) > 0 ? ` · ${assignment.reconteos} para volver a contar` : ''}</p></div>
        {assignment.nota_revision && <p className="inventory-note break-words text-sm">{assignment.nota_revision}</p>}
        {!isAdmin && !editable && <p role="status" className="inventory-note text-sm">{closed ? 'La jornada está cerrada. Puedes consultar tus conteos.' : assignment.estado === 'aprobada' ? 'El administrador aprobó esta letra.' : 'Conteo enviado a revisión. El administrador debe devolverlo para que puedas corregirlo.'}</p>}
        {isAdmin && !closed && <div className="flex flex-wrap gap-3">{assignment.estado === 'en_revision' && <Button type="button" className="gap-2" disabled={pending} onClick={() => review('aprobar')}><CheckCheck aria-hidden="true" className="h-4 w-4" />Aprobar letra</Button>}<Button type="button" variant="outline" className="gap-2" disabled={pending} onClick={() => review('reconteo')}><RotateCcw aria-hidden="true" className="h-4 w-4" />Mandar letra a reconteo</Button></div>}
        {editable && <div className="inventory-count-guide"><span><b>1.</b> Busca el producto</span><span><b>2.</b> Cuenta las piezas</span><span><b>3.</b> Escribe la cantidad; se guarda sola</span></div>}
      </>}
      {assignment && <div className={`inventory-sync-banner ${offline ? 'is-offline' : ''}`} role="status"><div className="flex items-start gap-2">{offline ? <WifiOff aria-hidden="true" className="mt-0.5 h-5 w-5 shrink-0" /> : <CloudCheck aria-hidden="true" className="mt-0.5 h-5 w-5 shrink-0" />}<div><p className="text-sm font-semibold">{offline ? 'Sin conexión. Puedes seguir contando.' : autosave.pendingCount ? 'Tus cambios están por enviarse' : 'Conectado. Tus conteos se guardan automáticamente.'}</p><p className="mt-1 text-xs text-muted-foreground">{autosave.pendingCount ? `${autosave.pendingCount} conteos pendientes de enviar. Conserva este dispositivo hasta sincronizar.` : 'El avance muestra los conteos recibidos por el servidor.'}</p></div></div>{autosave.pendingCount > 0 && <Button type="button" variant="outline" className="gap-2" disabled={autosave.offline || autosave.blocking} onClick={() => { autosave.syncAll(); query.refetch() }}><RefreshCw aria-hidden="true" className="h-4 w-4" />Sincronizar</Button>}</div>}
      {autosave.storageError && <p role="alert" className="inventory-note text-sm">No se pudo guardar una copia en este dispositivo. Mantén esta pantalla abierta hasta que el servidor confirme el guardado.</p>}
      {cacheError && <p role="status" className="text-xs text-muted-foreground">Este navegador no pudo preparar la lista para usarla sin conexión. Las cantidades pendientes se guardan por separado.</p>}
      {!cacheError && (preparing || prepared) && <p role="status" className="text-xs text-muted-foreground">{preparing ? 'Preparando todos los productos de esta letra para contar sin conexión…' : 'Lista completa preparada en este dispositivo para contar sin conexión.'}</p>}
      {(message || (lastSaved?.movimientoId && editable)) && <div role="status" className="inventory-feedback">{message && <p className="min-w-0 break-words text-sm">{message}</p>}{lastSaved?.movimientoId && editable && <Button type="button" variant="outline" className="gap-2" disabled={pending} onClick={undo}><Undo2 aria-hidden="true" className="h-4 w-4" />{undoing ? 'Deshaciendo…' : 'Deshacer último guardado'}</Button>}</div>}
      {undoError && <p role="alert" className="text-sm text-destructive">{inventoryError(undoError)}</p>}
      {autosave.navigationBlocked && autosave.pending && <p role="status" className="inventory-note text-sm">Antes de salir, espera a que se guarde o descarta el cambio pendiente.</p>}
      <div className="inventory-filters"><label className="relative min-w-0 flex-1"><span className="sr-only">Buscar productos del inventario</span><Search aria-hidden="true" className="pointer-events-none absolute left-3 top-3.5 h-4 w-4 text-muted-foreground" /><input type="search" placeholder="Buscar producto o código" value={search} onChange={(event) => { setSearch(event.target.value); setPage(0) }} className={`${inventoryField} w-full`} disabled={busy} /></label><label className="flex min-w-0 items-center gap-2 text-sm font-semibold">Mostrar<select value={status} onChange={(event) => { setStatus(event.target.value); setPage(0) }} className={`${inventoryField} min-w-0 flex-1`} disabled={busy}><option value="todos">Todos</option><option value="pendientes">Sin contar</option><option value="reconteo">Volver a contar</option><option value="contados">Contados</option>{isAdmin && <option value="diferencias">Con diferencia</option>}</select></label></div>
      {query.isLoading && <p role="status" className="inventory-empty text-sm text-muted-foreground">Cargando productos…</p>}
      {query.error && <div role="alert" className="inventory-empty text-sm text-destructive"><p>{inventoryError(query.error)}</p><Button type="button" variant="outline" className="mt-3" disabled={busy} onClick={() => query.refetch()}>Reintentar productos</Button></div>}
      {!query.isLoading && <>
        <div className="grid gap-4">{products.map((product, index) => {
          const validatingProduct = validation.variables?.id === product.id
          return <InventoryProductCard key={product.id} number={page * PAGE_SIZE + index + 1} product={product} isAdmin={isAdmin} hideAmounts={isAdmin && hideAmounts} editable={editable} entry={autosave.entries[product.id]} locked={undoing || validation.isPending || (autosave.blocking && !autosave.entries[product.id])} onUpdate={autosave.update} onFlush={autosave.flush} onDiscard={autosave.discard} onRebase={autosave.rebase} onRecount={recount} onValidate={validate} validating={validatingProduct && validation.isPending} validationError={validatingProduct ? validation.error : null} onFocusChange={setFocusedProduct} photo={<InventoryProductPhoto product={product} canUpload={editable && !!query.data?.puede_subir_fotos} onUpload={photos.upload} disabled={photos.uploading} />} />
        })}</div>
        {!isAdmin && editable && assignment && <Button type="button" className="gap-2 sm:justify-self-end" disabled={pending || busy || Number(assignment.total) === 0 || Number(assignment.contados) < Number(assignment.total)} onClick={() => onAction({ title: `Enviar letra ${assignment.letra} a revisión`, description: 'Confirma que ya contaste todos los productos. Después podrás consultar el resultado.', url: `/api/inventario/asignaciones/${assignmentId}/enviar`, payload: {}, submitLabel: 'Enviar a revisión' })}><Send aria-hidden="true" className="h-4 w-4" />Enviar a revisión</Button>}
        {!products.length && !query.error && <div className="inventory-empty"><h3 className="font-semibold">Sin productos para este filtro</h3><p className="mt-2 text-sm text-muted-foreground">Prueba otra búsqueda o elige Todos.</p></div>}
        <nav aria-label="Paginación de productos de inventario" className="flex flex-wrap items-center justify-between gap-3"><p className="text-xs text-muted-foreground">{total ? `${page * PAGE_SIZE + 1}–${Math.min((page + 1) * PAGE_SIZE, total)} de ${total} productos` : '0 productos'}</p><div className="flex gap-2"><Button type="button" variant="outline" disabled={page === 0 || busy || query.isFetching} onClick={() => setPage((value) => value - 1)}>Anterior</Button><Button type="button" variant="outline" disabled={(page + 1) * PAGE_SIZE >= total || busy || query.isFetching} onClick={() => setPage((value) => value + 1)}>Siguiente</Button></div></nav>
      </>}
    </section>
  )
}
