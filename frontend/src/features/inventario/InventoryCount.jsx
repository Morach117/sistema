import { useEffect, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useDebounce } from 'use-debounce'
import { ArrowLeft, CheckCheck, RefreshCw, RotateCcw, Search, Send, Undo2 } from 'lucide-react'
import api from '@/lib/api'
import { Button } from '@/components/ui/button'
import InventoryProductCard from './InventoryProductCard'
import useInventoryAutosave from './useInventoryAutosave'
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
  const client = useQueryClient()
  function applySaved(result) {
    client.setQueriesData({ queryKey: ['inventario', 'productos', assignmentId] }, (data) => {
      if (!data) return data
      const previous = data.productos.find((product) => Number(product.id) === Number(result.id))
      const delta = previous ? (result.cantidad === null ? 0 : 1) - (previous.cantidad === null ? 0 : 1) : 0
      return {
        ...data,
        asignacion: { ...data.asignacion, contados: Number(data.asignacion.contados) + delta, estado: isAdmin && data.asignacion.estado === 'aprobada' ? 'en_revision' : data.asignacion.estado },
        productos: data.productos.map((product) => Number(product.id) === Number(result.id) ? { ...product, ...result, ...(isAdmin ? { diferencia: result.cantidad === null ? null : Number((Number(result.cantidad) - Number(product.existencia)).toFixed(2)) } : {}) } : product),
      }
    })
  }
  const autosave = useInventoryAutosave({
    save: async (product, input) => {
      await client.cancelQueries({ queryKey: ['inventario', 'productos', assignmentId] })
      const result = (await api.put(`/api/inventario/partidas/${product.id}`, input)).data.data
      applySaved(result); setLastSaved({ ...result, descripcion: product.descripcion }); setMessage(''); setUndoError(null)
      return result
    },
    onConflict: () => query.refetch(),
  })
  const busy = autosave.pending || undoing
  const query = useQuery({
    queryKey: ['inventario', 'productos', assignmentId, appliedSearch, status, page],
    queryFn: async ({ signal }) => (await api.get(`/api/inventario/asignaciones/${assignmentId}/productos`, { signal, params: { search: appliedSearch.trim(), estado: status, limit: PAGE_SIZE, offset: page * PAGE_SIZE } })).data.data,
    retry: false, refetchInterval: busy || focusedProduct !== null ? false : 20_000, refetchOnWindowFocus: !busy && focusedProduct === null,
  })
  const assignment = query.data?.asignacion
  const products = query.data?.productos || []
  const total = Number(query.data?.total || 0)
  const closed = assignment?.inventario_estado === 'cerrado'
  const editable = !closed && (isAdmin || assignment?.estado === 'pendiente')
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
    if (busy || !lastSaved) return
    setUndoing(true); setUndoError(null)
    try {
      const result = (await api.post(`/api/inventario/movimientos/${lastSaved.movimientoId}/deshacer`, {})).data.data
      applySaved(result); setLastSaved(null); setMessage('Se deshizo el último guardado.')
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
    onAction({ title: 'Mandar producto a reconteo', description: `El empleado volverá a contar «${product.descripcion}». La cantidad actual quedará en el historial.`, url: `/api/inventario/partidas/${product.id}/reconteo`, payload: { version: product.version }, field: { name: 'nota', label: 'Motivo del reconteo' }, submitLabel: 'Confirmar reconteo' })
  }
  return (
    <section className={`inventory-count-view grid min-w-0 gap-5 ${!isAdmin ? 'inventory-employee-count' : ''}`}>
      <div className="flex flex-wrap items-center justify-between gap-3"><Button type="button" variant="outline" className="gap-2" onClick={onBack} disabled={busy}><ArrowLeft aria-hidden="true" className="h-4 w-4" />{isAdmin ? 'Volver a revisión' : 'Volver a mis letras'}</Button><Button type="button" variant="ghost" className="gap-2" disabled={busy || query.isFetching} onClick={() => query.refetch()}><RefreshCw aria-hidden="true" className={`h-4 w-4 ${query.isFetching ? 'animate-spin' : ''}`} />Actualizar</Button></div>
      {assignment && <>
        <div className="inventory-count-heading"><span className="inventory-initial">{assignment.letra}</span><div className="min-w-0 flex-1"><h2 className="text-xl font-semibold">{isAdmin ? 'Revisar letra' : 'Contar letra'} {assignment.letra}</h2><p className="mt-1 break-words text-sm text-muted-foreground">{assignment.empleado} · {assignment.contados} de {assignment.total} productos</p><span className={`inventory-status inventory-status-${assignment.estado} mt-2`}>{inventoryStates[assignment.estado] || assignment.estado}</span></div></div>
        <progress aria-label="Avance de esta letra" className="inventory-progress" value={Number(assignment.contados)} max={Number(assignment.total) || 1} />
        {assignment.nota_revision && <p className="inventory-note break-words text-sm">{assignment.nota_revision}</p>}
        {!isAdmin && !editable && <p role="status" className="inventory-note text-sm">{closed ? 'La jornada está cerrada. Puedes consultar tus conteos.' : assignment.estado === 'aprobada' ? 'El administrador aprobó esta letra.' : 'Conteo enviado a revisión. El administrador debe devolverlo para que puedas corregirlo.'}</p>}
        {isAdmin && !closed && <div className="flex flex-wrap gap-3">{assignment.estado === 'en_revision' && <Button type="button" className="gap-2" disabled={busy} onClick={() => review('aprobar')}><CheckCheck aria-hidden="true" className="h-4 w-4" />Aprobar letra</Button>}<Button type="button" variant="outline" className="gap-2" disabled={busy} onClick={() => review('reconteo')}><RotateCcw aria-hidden="true" className="h-4 w-4" />Mandar letra a reconteo</Button></div>}
        {editable && <p className="text-sm text-muted-foreground">{busy ? 'Espera a que se guarde tu cantidad antes de continuar.' : 'Escribe la cantidad. Se guarda sola.'}</p>}
      </>}
      {(message || (lastSaved?.movimientoId && editable)) && <div role="status" className="inventory-feedback">{message && <p className="min-w-0 break-words text-sm">{message}</p>}{lastSaved?.movimientoId && editable && <Button type="button" variant="outline" className="gap-2" disabled={busy} onClick={undo}><Undo2 aria-hidden="true" className="h-4 w-4" />{undoing ? 'Deshaciendo…' : 'Deshacer último guardado'}</Button>}</div>}
      {undoError && <p role="alert" className="text-sm text-destructive">{inventoryError(undoError)}</p>}
      {autosave.navigationBlocked && autosave.pending && <p role="status" className="inventory-note text-sm">Antes de salir, espera a que se guarde o descarta el cambio pendiente.</p>}
      <div className="inventory-filters"><label className="relative min-w-0 flex-1"><span className="sr-only">Buscar productos del inventario</span><Search aria-hidden="true" className="pointer-events-none absolute left-3 top-3.5 h-4 w-4 text-muted-foreground" /><input type="search" placeholder="Buscar producto o código" value={search} onChange={(event) => { setSearch(event.target.value); setPage(0) }} className={`${inventoryField} w-full`} disabled={busy} /></label><label className="flex min-w-0 items-center gap-2 text-sm font-semibold">Mostrar<select value={status} onChange={(event) => { setStatus(event.target.value); setPage(0) }} className={`${inventoryField} min-w-0 flex-1`} disabled={busy}><option value="todos">Todos</option><option value="pendientes">Sin contar</option><option value="reconteo">Volver a contar</option><option value="contados">Contados</option>{isAdmin && <option value="diferencias">Con diferencia</option>}</select></label></div>
      {query.isLoading && <p role="status" className="inventory-empty text-sm text-muted-foreground">Cargando productos…</p>}
      {query.error && <div role="alert" className="inventory-empty text-sm text-destructive"><p>{inventoryError(query.error)}</p><Button type="button" variant="outline" className="mt-3" disabled={busy} onClick={() => query.refetch()}>Reintentar productos</Button></div>}
      {!query.isLoading && <>
        <div className="grid gap-4">{products.map((product) => <InventoryProductCard key={product.id} product={product} isAdmin={isAdmin} editable={editable} entry={autosave.entries[product.id]} locked={undoing || (autosave.pending && !autosave.entries[product.id])} onUpdate={autosave.update} onFlush={autosave.flush} onDiscard={autosave.discard} onRebase={autosave.rebase} onRecount={recount} onFocusChange={setFocusedProduct} />)}</div>
        {!isAdmin && editable && <Button type="button" className="gap-2 sm:justify-self-end" disabled={busy || Number(assignment.total) === 0 || Number(assignment.contados) < Number(assignment.total)} onClick={() => onAction({ title: `Enviar letra ${assignment.letra} a revisión`, description: 'Confirma que ya contaste todos los productos. Después podrás consultar el resultado.', url: `/api/inventario/asignaciones/${assignmentId}/enviar`, payload: {}, submitLabel: 'Enviar a revisión' })}><Send aria-hidden="true" className="h-4 w-4" />Enviar a revisión</Button>}
        {!products.length && !query.error && <div className="inventory-empty"><h3 className="font-semibold">Sin productos para este filtro</h3><p className="mt-2 text-sm text-muted-foreground">Prueba otra búsqueda o elige Todos.</p></div>}
        <nav aria-label="Paginación de productos de inventario" className="flex flex-wrap items-center justify-between gap-3"><p className="text-xs text-muted-foreground">{total ? `${page * PAGE_SIZE + 1}–${Math.min((page + 1) * PAGE_SIZE, total)} de ${total} productos` : '0 productos'}</p><div className="flex gap-2"><Button type="button" variant="outline" disabled={page === 0 || busy || query.isFetching} onClick={() => setPage((value) => value - 1)}>Anterior</Button><Button type="button" variant="outline" disabled={(page + 1) * PAGE_SIZE >= total || busy || query.isFetching} onClick={() => setPage((value) => value + 1)}>Siguiente</Button></div></nav>
      </>}
    </section>
  )
}
