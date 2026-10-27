import { useEffect, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useDebounce } from 'use-debounce'
import { ArrowLeft, CheckCheck, RefreshCw, Search, Send, Undo2 } from 'lucide-react'
import api from '@/lib/api'
import { Button } from '@/components/ui/button'
import InventoryProductCard from './InventoryProductCard'
import useInventoryDrafts from './useInventoryDrafts'
import { inventoryError, inventoryField, inventoryStates } from './inventoryUtils'

const PAGE_SIZE = 25
export default function InventoryCount({ assignmentId, user, onBack, onAction }) {
  const isAdmin = user.rol === 'admin'
  const [search, setSearch] = useState('')
  const [debouncedSearch] = useDebounce(search, 300)
  const [status, setStatus] = useState('todos')
  const [page, setPage] = useState(0)
  const [lastSaved, setLastSaved] = useState(null)
  const [message, setMessage] = useState('')
  const [undoError, setUndoError] = useState(null)
  const [undoing, setUndoing] = useState(false)
  const [busyCount, setBusyCount] = useState(0)
  const client = useQueryClient()
  const { drafts, setDraft, clearDraft, storageError } = useInventoryDrafts(assignmentId, user.id)
  const draftCount = Object.keys(drafts).length
  const query = useQuery({
    queryKey: ['inventario', 'productos', assignmentId, debouncedSearch, status, page],
    queryFn: async ({ signal }) => (await api.get(`/api/inventario/asignaciones/${assignmentId}/productos`, { signal, params: { search: debouncedSearch.trim(), estado: status, limit: PAGE_SIZE, offset: page * PAGE_SIZE } })).data.data,
    retry: false,
    refetchInterval: 20_000,
  })
  const assignment = query.data?.asignacion
  const products = query.data?.productos || []
  const total = Number(query.data?.total || 0)
  const closed = assignment?.inventario_estado === 'cerrado'
  const editable = !isAdmin && !closed && assignment?.estado === 'pendiente'
  const busy = busyCount > 0 || undoing
  useEffect(() => {
    if (query.data) setPage((value) => Math.min(value, Math.max(0, Math.ceil(total / PAGE_SIZE) - 1)))
  }, [query.data, total])
  function applySaved(result) {
    client.setQueriesData({ queryKey: ['inventario', 'productos', assignmentId] }, (data) => !data ? data : { ...data, productos: data.productos.map((product) => product.id === result.id ? { ...product, ...result } : product) })
    client.invalidateQueries({ queryKey: ['inventario'] })
  }
  async function save(product, input) {
    try {
      const result = (await api.put(`/api/inventario/partidas/${product.id}`, input)).data.data
      applySaved(result); clearDraft(product.id)
      setLastSaved({ ...result, descripcion: product.descripcion })
      setMessage(`Conteo guardado: ${product.descripcion}`); setUndoError(null)
    } catch (error) {
      if (error.response?.status === 409) await query.refetch()
      throw error
    }
  }
  async function undo() {
    if (busy || !lastSaved || draftCount) return
    setUndoing(true); setUndoError(null)
    try {
      const result = (await api.post(`/api/inventario/movimientos/${lastSaved.movimientoId}/deshacer`, {})).data.data
      applySaved(result); setLastSaved(null); setMessage('Se deshizo el último guardado.')
    } catch (error) { setUndoError(error); query.refetch() }
    finally { setUndoing(false) }
  }
  function review(accion) {
    onAction({
      title: accion === 'aprobar' ? `Aprobar letra ${assignment.letra}` : `Devolver letra ${assignment.letra}`,
      description: accion === 'aprobar' ? 'Confirma que revisaste todas las cantidades y diferencias de esta letra. El catálogo conservará sus existencias.' : 'Indica qué debe corregir el empleado. Se conservarán las cantidades y podrá editarlas antes de enviar de nuevo.',
      url: `/api/inventario/asignaciones/${assignmentId}/revisar`, payload: { accion },
      ...(accion === 'devolver' ? { field: { name: 'nota', label: 'Motivo de la devolución' } } : {}), submitLabel: accion === 'aprobar' ? 'Aprobar conteo' : 'Devolver a conteo',
    })
  }
  return (
    <section className="grid min-w-0 gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3"><Button type="button" variant="outline" className="gap-2" onClick={onBack} disabled={busy}><ArrowLeft aria-hidden="true" className="h-4 w-4" />{isAdmin ? 'Volver a revisión' : 'Volver a mis letras'}</Button><Button type="button" variant="ghost" className="gap-2" disabled={busy || query.isFetching} onClick={() => query.refetch()}><RefreshCw aria-hidden="true" className={`h-4 w-4 ${query.isFetching ? 'animate-spin' : ''}`} />Actualizar</Button></div>
      {assignment && <>
        <div className="inventory-count-heading"><span className="inventory-initial">{assignment.letra}</span><div className="min-w-0 flex-1"><h2 className="text-xl font-semibold">{isAdmin ? 'Revisión de letra' : 'Conteo de letra'} {assignment.letra}</h2><p className="mt-1 break-words text-sm text-muted-foreground">{assignment.empleado} · {assignment.contados} / {assignment.total} productos contados</p><span className={`inventory-status inventory-status-${assignment.estado} mt-2`}>{inventoryStates[assignment.estado] || assignment.estado}</span></div></div>
        {assignment.nota_revision && <div className="inventory-note break-words"><p className="text-sm font-semibold">Indicaciones del administrador</p><p className="mt-1 text-sm">{assignment.nota_revision}</p></div>}
        {!isAdmin && !editable && <p role="status" className="inventory-note text-sm">{closed ? 'La jornada está cerrada. Puedes consultar tus conteos.' : assignment.estado === 'aprobada' ? 'El administrador aprobó esta letra.' : 'Conteo enviado a revisión. El administrador debe devolverlo para que puedas corregirlo.'}</p>}
        {draftCount > 0 && <p role="status" className="inventory-note text-sm">{draftCount} cambio{draftCount === 1 ? '' : 's'} sin guardar. {storageError ? 'Este navegador no permite conservar borradores. Guarda antes de salir.' : 'Conservamos el borrador en este teléfono; vuelve a guardar con conexión.'}</p>}
        {isAdmin && !closed && <div className="flex flex-wrap gap-3">{assignment.estado === 'en_revision' && <Button type="button" className="gap-2" onClick={() => review('aprobar')}><CheckCheck aria-hidden="true" className="h-4 w-4" />Aprobar letra</Button>}{['en_revision', 'aprobada'].includes(assignment.estado) && <Button type="button" variant="outline" onClick={() => review('devolver')}>Devolver para corregir</Button>}{assignment.estado === 'pendiente' && <p className="text-sm text-muted-foreground">El empleado aún está contando. Podrás aprobar cuando envíe la letra completa.</p>}</div>}
        {editable && <div className="flex flex-wrap items-center justify-between gap-3"><p className="text-sm text-muted-foreground">Escribe la cantidad física y pulsa Guardar en cada producto.</p><Button type="button" className="gap-2" disabled={busy || draftCount > 0 || Number(assignment.total) === 0 || Number(assignment.contados) < Number(assignment.total)} onClick={() => onAction({ title: `Enviar letra ${assignment.letra} a revisión`, description: 'Verifica las cantidades antes de enviar. Después de enviarlas sólo podrás consultarlas hasta que el administrador solicite una corrección.', url: `/api/inventario/asignaciones/${assignmentId}/enviar`, payload: {}, submitLabel: 'Enviar a revisión' })}><Send aria-hidden="true" className="h-4 w-4" />Enviar a revisión</Button></div>}
      </>}
      {message && <div role="status" className="inventory-feedback"><p className="min-w-0 break-words text-sm">{message}</p>{lastSaved?.movimientoId && editable && <Button type="button" variant="outline" className="gap-2" disabled={busy || draftCount > 0} onClick={undo}><Undo2 aria-hidden="true" className="h-4 w-4" />{undoing ? 'Deshaciendo…' : 'Deshacer último guardado'}</Button>}</div>}
      {undoError && <p role="alert" className="text-sm text-destructive">{inventoryError(undoError)}</p>}
      <div className="inventory-filters"><label className="relative min-w-0 flex-1"><span className="sr-only">Buscar productos del inventario</span><Search aria-hidden="true" className="pointer-events-none absolute left-3 top-3.5 h-4 w-4 text-muted-foreground" /><input type="search" placeholder="Descripción, clave o código" value={search} onChange={(event) => { setSearch(event.target.value); setPage(0) }} className={`${inventoryField} w-full pl-10`} disabled={busy} /></label><label className="flex min-w-0 items-center gap-2 text-sm font-semibold">Mostrar<select value={status} onChange={(event) => { setStatus(event.target.value); setPage(0) }} className={`${inventoryField} min-w-0 flex-1`} disabled={busy}><option value="todos">Todos</option><option value="pendientes">Sin contar</option><option value="contados">Contados</option>{isAdmin && <option value="diferencias">Con diferencia</option>}</select></label></div>
      {query.isLoading && <p role="status" className="inventory-empty text-sm text-muted-foreground">Cargando productos…</p>}
      {query.error && <div role="alert" className="inventory-empty text-sm text-destructive"><p>{inventoryError(query.error)}</p><Button type="button" variant="outline" className="mt-3" onClick={() => query.refetch()}>Reintentar productos</Button></div>}
      {!query.isLoading && !query.error && <>
        <div className="grid gap-4">{products.map((product) => <InventoryProductCard key={product.id} product={product} isAdmin={isAdmin} editable={editable} draft={drafts[product.id]} onDraft={setDraft} onDiscard={clearDraft} onSave={save} onBusy={(value) => setBusyCount((count) => Math.max(0, count + (value ? 1 : -1)))} />)}</div>
        {!products.length && <div className="inventory-empty"><h3 className="font-semibold">Sin productos para este filtro</h3><p className="mt-2 text-sm text-muted-foreground">Prueba otra búsqueda o elige Todos.</p></div>}
        <nav aria-label="Paginación de productos de inventario" className="flex flex-wrap items-center justify-between gap-3"><p className="text-xs text-muted-foreground">{total ? `${page * PAGE_SIZE + 1}–${Math.min((page + 1) * PAGE_SIZE, total)} de ${total} productos` : '0 productos'}</p><div className="flex gap-2"><Button type="button" variant="outline" disabled={page === 0 || busy || query.isFetching} onClick={() => setPage((value) => value - 1)}>Anterior</Button><Button type="button" variant="outline" disabled={(page + 1) * PAGE_SIZE >= total || busy || query.isFetching} onClick={() => setPage((value) => value + 1)}>Siguiente</Button></div></nav>
      </>}
    </section>
  )
}
