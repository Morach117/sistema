import { useEffect, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { ClipboardCheck, Download, Plus, RefreshCw } from 'lucide-react'
import api from '@/lib/api'
import { readSession } from '@/auth/session'
import { Button } from '@/components/ui/button'
import InventoryLetters from '@/features/inventario/InventoryLetters'
import InventoryCount from '@/features/inventario/InventoryCount'
import InventoryActionDialog from '@/features/inventario/InventoryActionDialog'
import { clearLegacyInventoryDrafts } from '@/features/inventario/useInventoryAutosave'
import { inventoryError, inventoryField } from '@/features/inventario/inventoryUtils'
import '@/styles/operations.css'
import '@/styles/inventario.css'

export default function Inventario() {
  const user = readSession()?.user || {}
  const isAdmin = user.rol === 'admin'
  const [inventoryId, setInventoryId] = useState('')
  const [view, setView] = useState(isAdmin ? 'asignar' : 'conteo')
  const [assignmentId, setAssignmentId] = useState(null)
  const [action, setAction] = useState(null)
  const [capturePending, setCapturePending] = useState(false)
  const [downloading, setDownloading] = useState(false)
  const [downloadError, setDownloadError] = useState(null)
  useEffect(() => { clearLegacyInventoryDrafts() }, [])
  const inventories = useQuery({
    queryKey: ['inventario', 'jornadas'], queryFn: async ({ signal }) => (await api.get('/api/inventario', { signal })).data.data, retry: false,
  })
  const sessions = Array.isArray(inventories.data) ? inventories.data : []
  const selectedId = inventoryId || sessions[0]?.id
  const summary = useQuery({
    queryKey: ['inventario', 'resumen', selectedId],
    queryFn: async ({ signal }) => (await api.get(`/api/inventario/${selectedId}/resumen`, { signal })).data.data,
    enabled: !!selectedId, retry: false, refetchInterval: 15_000,
  })
  const closed = summary.data?.inventario.estado === 'cerrado'
  function create() {
    setAction({ title: 'Nueva jornada de inventario', description: 'Se tomarán los productos y existencias actuales del catálogo como referencia. Los conteos se guardarán por separado.', url: '/api/inventario', payload: {}, field: { name: 'nombre', label: 'Nombre de la jornada', maxLength: 120 }, submitLabel: 'Crear jornada', created: true })
  }
  async function download() {
    if (downloading || capturePending) return
    setDownloading(true); setDownloadError(null)
    try {
      const result = await api.get(`/api/inventario/${selectedId}/exportar`, { responseType: 'blob' })
      const url = URL.createObjectURL(result.data)
      const anchor = document.createElement('a')
      anchor.href = url; anchor.download = `inventario-${selectedId}.xlsx`
      document.body.appendChild(anchor); anchor.click(); anchor.remove()
      setTimeout(() => URL.revokeObjectURL(url), 0)
    } catch (error) {
      let message = inventoryError(error)
      if (error.response?.data instanceof Blob) {
        try { message = JSON.parse(await error.response.data.text()).error || message } catch { /* Preserve the readable fallback. */ }
      }
      setDownloadError(message)
    } finally { setDownloading(false) }
  }
  return (
    <div className="page-workspace inventory-workspace mx-auto grid max-w-6xl gap-6 pb-10">
      <header className={`workspace-header ${assignmentId && !isAdmin ? 'inventory-count-page-header' : ''}`}><div><p className="workspace-eyebrow">{isAdmin ? 'Control de inventario' : 'Conteo de productos'}</p><h1 className="workspace-title">Inventario físico</h1>{!assignmentId && <p className="workspace-description">{isAdmin ? 'Reparte el trabajo, revisa los conteos y descarga el resultado.' : 'Elige tu letra para comenzar.'}</p>}</div>{isAdmin && <Button type="button" onClick={create} disabled={capturePending || downloading} className="gap-2"><Plus aria-hidden="true" className="h-4 w-4" />Nueva jornada</Button>}</header>
      {inventories.isLoading && <p role="status" className="inventory-empty text-sm text-muted-foreground">Cargando jornadas de inventario…</p>}
      {inventories.error && <div role="alert" className="inventory-empty text-sm text-destructive"><p>{inventoryError(inventories.error)}</p><Button type="button" variant="outline" className="mt-3" onClick={() => inventories.refetch()}>Reintentar jornadas</Button></div>}
      {!inventories.isLoading && !inventories.error && !sessions.length && <div className="inventory-empty"><ClipboardCheck aria-hidden="true" className="mx-auto mb-3 h-8 w-8 text-muted-foreground" /><h2 className="font-semibold">{isAdmin ? 'Prepara tu primer inventario' : 'Aún no tienes inventarios asignados'}</h2><p className="mt-2 text-sm text-muted-foreground">{isAdmin ? 'Crea una jornada para distribuir los productos del catálogo entre los empleados.' : 'El administrador te asignará una letra para comenzar el conteo desde tu teléfono.'}</p>{isAdmin && <Button type="button" onClick={create} className="mt-5">Crear primera jornada</Button>}</div>}
      {sessions.length > 0 && <>
        {(!assignmentId || isAdmin) && <div className="inventory-session-bar"><label className="grid min-w-0 flex-1 gap-2 text-sm font-semibold">Jornada de inventario<select value={selectedId} disabled={capturePending || downloading} onChange={(event) => { setInventoryId(event.target.value); setAssignmentId(null); setDownloadError(null) }} className={inventoryField}>{sessions.map((session) => <option key={session.id} value={session.id}>{session.nombre}{session.estado === 'cerrado' ? ' · Cerrada' : ''}</option>)}</select></label><Button type="button" variant="outline" className="gap-2" disabled={summary.isFetching || capturePending || downloading} onClick={() => { inventories.refetch(); summary.refetch() }}><RefreshCw aria-hidden="true" className={`h-4 w-4 ${summary.isFetching ? 'animate-spin' : ''}`} />Actualizar jornada</Button></div>}
        {closed && <p role="status" className="inventory-note text-sm">Jornada cerrada. Los resultados están disponibles para consulta.</p>}
        {isAdmin && <><nav aria-label="Vistas del inventario" className="inventory-view-tabs"><Button type="button" variant={view === 'asignar' ? 'default' : 'ghost'} disabled={capturePending || downloading} aria-pressed={view === 'asignar'} onClick={() => { setView('asignar'); setAssignmentId(null) }}>Asignar letras</Button><Button type="button" variant={view === 'revision' ? 'default' : 'ghost'} disabled={capturePending || downloading} aria-pressed={view === 'revision'} onClick={() => { setView('revision'); setAssignmentId(null) }}>Revisión</Button><Button type="button" variant="outline" disabled={capturePending || downloading} className="gap-2 sm:ml-auto" onClick={download}><Download aria-hidden="true" className="h-4 w-4" />{downloading ? 'Descargando…' : 'Descargar Excel'}</Button>{summary.data && <Button type="button" variant="outline" disabled={capturePending || downloading} onClick={() => setAction(closed ? { title: 'Reabrir jornada', description: 'Podrás corregir cantidades o pedir reconteos. Las letras que corrijas deberán revisarse de nuevo.', url: `/api/inventario/${selectedId}/reabrir`, payload: {}, submitLabel: 'Reabrir jornada' } : { title: 'Cerrar jornada de inventario', description: 'Todas las letras deben estar aprobadas. Podrás consultar y descargar los resultados.', url: `/api/inventario/${selectedId}/cerrar`, payload: {}, submitLabel: 'Cerrar jornada' })}>{closed ? 'Reabrir jornada' : 'Cerrar jornada'}</Button>}</nav>{downloadError && <p role="alert" className="text-sm text-destructive">{downloadError}</p>}</>}
        {assignmentId ? <InventoryCount key={`${user.id}:${assignmentId}`} assignmentId={assignmentId} user={user} onBack={() => setAssignmentId(null)} onAction={setAction} onPendingChange={setCapturePending} /> : <>
          {summary.isLoading && <p role="status" className="inventory-empty text-sm text-muted-foreground">Cargando letras…</p>}
          {summary.error && <div role="alert" className="inventory-empty text-sm text-destructive"><p>{inventoryError(summary.error)}</p><Button type="button" variant="outline" className="mt-3" onClick={() => summary.refetch()}>Reintentar letras</Button></div>}
          {summary.data && !summary.error && <InventoryLetters key={`${selectedId}:${view}`} summary={summary.data} isAdmin={isAdmin} assigning={isAdmin && view === 'asignar'} onOpen={setAssignmentId} />}
        </>}
      </>}
      {action && <InventoryActionDialog key={action.url + action.title} action={action} onClose={() => setAction(null)} onSuccess={(result) => { if (action.created) { setInventoryId(result.id); setAssignmentId(null); setView('asignar') } }} />}
    </div>
  )
}
