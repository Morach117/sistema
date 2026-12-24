import { useEffect, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Navigate, useNavigate, useParams } from 'react-router-dom'
import { Camera, ClipboardCheck, Download, LayoutDashboard, PackageX, Plus, RefreshCw, UsersRound } from 'lucide-react'
import api from '@/lib/api'
import { readSession } from '@/auth/session'
import { Button } from '@/components/ui/button'
import InventoryLetters from '@/features/inventario/InventoryLetters'
import InventoryCount from '@/features/inventario/InventoryCount'
import InventoryEmployeeCount from '@/features/inventario/InventoryEmployeeCount'
import InventoryOverview from '@/features/inventario/InventoryOverview'
import InventoryReview from '@/features/inventario/InventoryReview'
import InventoryZeroProducts from '@/features/inventario/InventoryZeroProducts'
import InventoryPhotos from '@/features/inventario/InventoryPhotos'
import InventoryDownloads from '@/features/inventario/InventoryDownloads'
import InventoryActionDialog from '@/features/inventario/InventoryActionDialog'
import { clearLegacyInventoryPhotos, loadInventoryCache } from '@/features/inventario/inventoryOffline'
import { prepareInventoryOffline } from '@/features/inventario/prepareInventoryOffline'
import useInventoryBackgroundSync from '@/features/inventario/useInventoryBackgroundSync'
import { clearLegacyInventoryDrafts } from '@/features/inventario/useInventoryAutosave'
import { inventoryError, inventoryField } from '@/features/inventario/inventoryUtils'
import '@/styles/operations.css'
import '@/styles/inventario.css'

const zeroView = 'productos-en-cero'
const views = [
  ['resumen', 'Resumen', LayoutDashboard], ['asignar', 'Asignar letras', UsersRound],
  ['revision', 'Revisión', ClipboardCheck], [zeroView, 'Productos en cero', PackageX],
  ['fotografias', 'Fotografías', Camera], ['descargas', 'Descargas', Download],
]

export default function Inventario() {
  const user = readSession()?.user || {}
  const { section } = useParams()
  if (section && (section !== zeroView || user.rol !== 'admin')) return <Navigate to="/inventario" replace />
  return <InventoryWorkspace user={user} zeroPage={section === zeroView} />
}

function InventoryWorkspace({ user, zeroPage }) {
  const isAdmin = user.rol === 'admin'
  const client = useQueryClient()
  const navigateTo = useNavigate()
  const [inventoryId, setInventoryId] = useState('')
  const [adminView, setAdminView] = useState('resumen')
  const view = zeroPage ? zeroView : isAdmin ? adminView : 'conteo'
  const [assignmentId, setAssignmentId] = useState(null)
  const [action, setAction] = useState(null)
  const [capturePending, setCapturePending] = useState(false)
  const [downloading, setDownloading] = useState(null)
  const [downloadError, setDownloadError] = useState(null)
  const [cacheError, setCacheError] = useState('')
  const backgroundSync = useInventoryBackgroundSync(user.id)
  useEffect(() => { clearLegacyInventoryDrafts(); clearLegacyInventoryPhotos(); prepareInventoryOffline() }, [])
  const inventories = useQuery({
    queryKey: ['inventario', 'jornadas', user.id],
    queryFn: ({ signal }) => loadInventoryCache(user.id, 'jornadas', async () => (await api.get('/api/inventario', { signal })).data.data, setCacheError),
    retry: false, networkMode: 'always',
  })
  const sessions = Array.isArray(inventories.data) ? inventories.data : []
  const selectedId = sessions.find((session) => Number(session.id) === Number(inventoryId))?.id ?? sessions[0]?.id
  const summary = useQuery({
    queryKey: ['inventario', 'resumen', selectedId, user.id],
    queryFn: ({ signal }) => loadInventoryCache(user.id, `resumen:${selectedId}`, async () => (await api.get(`/api/inventario/${selectedId}/resumen`, { signal })).data.data, setCacheError),
    enabled: !!selectedId && !zeroPage, retry: false, refetchInterval: 15_000, networkMode: 'always',
  })
  const closed = summary.data?.inventario.estado === 'cerrado'
  const openAssignments = new Set((isAdmin ? [assignmentId] : (summary.data?.letras || []).map((letter) => letter.asignacion_id)).filter(Boolean).map(String))
  const inactiveCounts = Object.entries(backgroundSync.pendingAssignments).reduce((total, [id, count]) => total + (openAssignments.has(id) ? 0 : count), 0)
  function navigate(nextView) {
    setAssignmentId(null)
    if (nextView === zeroView) {
      if (!zeroPage) navigateTo(`/inventario/${zeroView}`)
      return
    }
    setAdminView(nextView)
    if (zeroPage) navigateTo('/inventario')
  }
  function refreshSession() {
    inventories.refetch()
    summary.refetch()
    if (view === 'revision' && !assignmentId) client.invalidateQueries({ queryKey: ['inventario', 'revision', selectedId] })
  }
  function create() {
    setAction({ title: 'Nueva jornada de inventario', description: 'Se tomarán los productos y existencias actuales del catálogo como referencia. Los conteos se guardarán por separado.', url: '/api/inventario', payload: {}, field: { name: 'nombre', label: 'Nombre de la jornada', maxLength: 120 }, submitLabel: 'Crear jornada', created: true })
  }
  async function download(type = 'total') {
    if (downloading || capturePending) return
    setDownloading(type); setDownloadError(null)
    try {
      const result = await api.get(`/api/inventario/${selectedId}/exportar`, { responseType: 'blob', params: { tipo: type } })
      const url = URL.createObjectURL(result.data)
      const anchor = document.createElement('a')
      anchor.href = url; anchor.download = `inventario-${selectedId}-${type}.xlsx`
      document.body.appendChild(anchor); anchor.click(); anchor.remove()
      setTimeout(() => URL.revokeObjectURL(url), 1000)
      client.invalidateQueries({ queryKey: ['inventario'] })
    } catch (error) {
      let message = inventoryError(error)
      if (error.response?.data instanceof Blob) {
        try { message = JSON.parse(await error.response.data.text()).error || message } catch { /* Preserve the readable fallback. */ }
      }
      setDownloadError(message)
    } finally { setDownloading(null) }
  }
  return (
    <div className={`page-workspace inventory-workspace mx-auto grid max-w-6xl gap-4 pb-10 sm:gap-5 ${!isAdmin ? 'inventory-employee-workspace' : ''}`}>
      <header className="workspace-header inventory-shell-header">
        <h1 className="workspace-title">{zeroPage ? 'Productos en cero' : 'Inventario físico'}</h1>
        {isAdmin && !zeroPage && <div className="inventory-header-actions"><Button type="button" variant="outline" onClick={() => download()} disabled={!selectedId || capturePending || !!downloading} className="gap-2"><Download aria-hidden="true" className="h-4 w-4" />{downloading === 'total' ? 'Descargando…' : 'Descargar Excel'}</Button><Button type="button" onClick={create} disabled={capturePending || !!downloading} className="gap-2"><Plus aria-hidden="true" className="h-4 w-4" />Nueva jornada</Button></div>}
      </header>
      {cacheError && <p role="status" className="inventory-note text-sm">No se pudo preparar la copia local. Mantén esta página abierta y revisa que tus conteos indiquen Guardado antes de salir.</p>}
      {summary.data?._offline && !openAssignments.size && !zeroPage && <p role="status" className="inventory-note text-sm">Sin conexión. Estás viendo la última copia guardada en este dispositivo. Los avances se actualizarán al conectar.</p>}
      {!assignmentId && !zeroPage && inactiveCounts > 0 && <div role="status" className="inventory-sync-banner is-offline"><div><p className="font-semibold">{inactiveCounts} conteos guardados aquí</p><p className="mt-1 text-xs text-muted-foreground">Se enviarán al recuperar la conexión. Usa esta misma cuenta y dispositivo hasta terminar.</p>{backgroundSync.error && <p className="mt-1 text-xs">{inventoryError(backgroundSync.error)}</p>}</div><Button type="button" variant="outline" disabled={backgroundSync.syncing} onClick={backgroundSync.sync}>{backgroundSync.syncing ? 'Enviando…' : 'Sincronizar pendientes'}</Button></div>}
      {inventories.isLoading && <p role="status" className="inventory-empty text-sm text-muted-foreground">Cargando jornadas de inventario…</p>}
      {inventories.error && <div role="alert" className="inventory-empty text-sm text-destructive"><p>{inventoryError(inventories.error)}</p><Button type="button" variant="outline" className="mt-3" onClick={() => inventories.refetch()}>Reintentar jornadas</Button></div>}
      {!inventories.isLoading && !inventories.error && !sessions.length && <div className="inventory-empty"><ClipboardCheck aria-hidden="true" className="mx-auto mb-3 h-8 w-8 text-muted-foreground" /><h2 className="font-semibold">{isAdmin ? 'Prepara tu primer inventario' : 'Aún no tienes productos asignados'}</h2><p className="mt-2 text-sm text-muted-foreground">{isAdmin ? 'Crea una jornada para distribuir los productos del catálogo entre los empleados.' : 'Tus productos aparecerán aquí cuando el administrador te los asigne.'}</p>{isAdmin && <Button type="button" onClick={create} className="mt-5">Crear primera jornada</Button>}</div>}
      {sessions.length > 0 && <>
        {isAdmin && <nav aria-label="Vistas del inventario" className="inventory-view-tabs">{views.map(([id, label, Icon]) => <Button key={id} type="button" variant={view === id ? 'default' : 'ghost'} disabled={capturePending || !!downloading} aria-pressed={view === id} onClick={() => navigate(id)}><Icon aria-hidden="true" className="h-4 w-4" />{label}</Button>)}</nav>}
        {isAdmin || sessions.length > 1 ? <div className="inventory-session-bar"><label className="grid min-w-0 flex-1 gap-1.5 text-sm font-semibold">Jornada de inventario<select value={selectedId} disabled={capturePending || !!downloading} onChange={(event) => { setInventoryId(event.target.value); setAssignmentId(null); setDownloadError(null) }} className={inventoryField}>{sessions.map((session) => <option key={session.id} value={session.id}>{session.nombre}{session.estado === 'cerrado' ? ' · Cerrada' : ''}</option>)}</select></label>{isAdmin && !zeroPage && <Button type="button" variant="outline" className="gap-2" disabled={summary.isFetching || capturePending || !!downloading} onClick={refreshSession}><RefreshCw aria-hidden="true" className={`h-4 w-4 ${summary.isFetching ? 'animate-spin' : ''}`} />Actualizar jornada</Button>}</div> : <p className="inventory-session-name">{sessions[0].nombre}</p>}
        {closed && !zeroPage && <p role="status" className="inventory-note text-sm">Jornada cerrada. Los resultados están disponibles para consulta.</p>}
        {downloadError && !zeroPage && <p role="alert" className="inventory-note text-sm text-destructive">{downloadError}</p>}
        {zeroPage ? <InventoryZeroProducts key={selectedId} inventoryId={selectedId} onAction={setAction} /> : assignmentId ? <InventoryCount key={`${user.id}:${assignmentId}`} assignmentId={assignmentId} user={user} onBack={() => setAssignmentId(null)} onAction={setAction} onPendingChange={setCapturePending} /> : <>
          {summary.isLoading && <p role="status" className="inventory-empty text-sm text-muted-foreground">Cargando inventario…</p>}
          {summary.error && <div role="alert" className="inventory-empty text-sm text-destructive"><p>{inventoryError(summary.error)}</p><Button type="button" variant="outline" className="mt-3" onClick={() => summary.refetch()}>Reintentar inventario</Button></div>}
          {summary.data && (!summary.error || (!isAdmin && ![403, 404].includes(summary.error?.response?.status))) && <>
            {view === 'conteo' && <InventoryEmployeeCount key={`${user.id}:${selectedId}`} summary={summary.data} user={user} onAction={setAction} onPendingChange={setCapturePending} />}
            {view === 'resumen' && <InventoryOverview summary={summary.data} onNavigate={navigate} onSynced={() => client.invalidateQueries({ queryKey: ['inventario'] })} />}
            {view === 'asignar' && <InventoryLetters key={selectedId} summary={summary.data} />}
            {view === 'revision' && <InventoryReview key={selectedId} inventoryId={selectedId} summary={summary.data} onAction={setAction} onOpenAssignment={setAssignmentId} />}
            {view === 'fotografias' && <InventoryPhotos />}
            {view === 'descargas' && <InventoryDownloads summary={summary.data} onDownload={download} downloading={downloading} disabled={capturePending} onAction={setAction} onChanged={() => client.invalidateQueries({ queryKey: ['inventario'] })} />}
          </>}
        </>}
        {isAdmin && summary.data && !zeroPage && <footer className="inventory-admin-footer"><Button type="button" variant="ghost" disabled={capturePending || !!downloading} onClick={() => setAction(closed ? { title: 'Reabrir jornada', description: 'Podrás corregir cantidades o pedir reconteos. Las cantidades que cambies deberán validarse de nuevo.', url: `/api/inventario/${selectedId}/reabrir`, payload: {}, submitLabel: 'Reabrir jornada' } : { title: 'Cerrar jornada de inventario', description: 'Todos los productos deben estar asignados y validados. Podrás consultar y descargar los resultados.', url: `/api/inventario/${selectedId}/cerrar`, payload: {}, submitLabel: 'Cerrar jornada' })}>{closed ? 'Reabrir jornada' : 'Cerrar jornada'}</Button></footer>}
      </>}
      {action && <InventoryActionDialog key={action.url + action.title} action={action} onClose={() => setAction(null)} onSuccess={(result) => { action.onSuccess?.(result); if (action.created) { setInventoryId(result.id); navigate('asignar') } }} />}
    </div>
  )
}
