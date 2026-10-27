import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { ClipboardCheck, Plus, RefreshCw } from 'lucide-react'
import api from '@/lib/api'
import { readSession } from '@/auth/session'
import { Button } from '@/components/ui/button'
import InventoryLetters from '@/features/inventario/InventoryLetters'
import InventoryCount from '@/features/inventario/InventoryCount'
import InventoryActionDialog from '@/features/inventario/InventoryActionDialog'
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
  return (
    <div className="page-workspace inventory-workspace mx-auto grid max-w-6xl gap-6 pb-10">
      <header className="workspace-header"><div><p className="workspace-eyebrow">Operación · Conteo físico</p><h1 className="workspace-title">Inventario físico</h1><p className="workspace-description">{isAdmin ? 'Asigna letras a tu equipo y revisa las cantidades reales de cada producto.' : 'Cuenta los productos de tus letras y envía el resultado a revisión.'}</p></div>{isAdmin && <Button type="button" onClick={create} className="gap-2"><Plus aria-hidden="true" className="h-4 w-4" />Nueva jornada</Button>}</header>
      {inventories.isLoading && <p role="status" className="inventory-empty text-sm text-muted-foreground">Cargando jornadas de inventario…</p>}
      {inventories.error && <div role="alert" className="inventory-empty text-sm text-destructive"><p>{inventoryError(inventories.error)}</p><Button type="button" variant="outline" className="mt-3" onClick={() => inventories.refetch()}>Reintentar jornadas</Button></div>}
      {!inventories.isLoading && !inventories.error && !sessions.length && <div className="inventory-empty"><ClipboardCheck aria-hidden="true" className="mx-auto mb-3 h-8 w-8 text-muted-foreground" /><h2 className="font-semibold">{isAdmin ? 'Prepara tu primer inventario' : 'Aún no tienes inventarios asignados'}</h2><p className="mt-2 text-sm text-muted-foreground">{isAdmin ? 'Crea una jornada para distribuir los productos del catálogo entre los empleados.' : 'El administrador te asignará una letra para comenzar el conteo desde tu teléfono.'}</p>{isAdmin && <Button type="button" onClick={create} className="mt-5">Crear primera jornada</Button>}</div>}
      {sessions.length > 0 && <>
        <div className="inventory-session-bar"><label className="grid min-w-0 flex-1 gap-2 text-sm font-semibold">Jornada de inventario<select value={selectedId} onChange={(event) => { setInventoryId(event.target.value); setAssignmentId(null) }} className={inventoryField}>{sessions.map((session) => <option key={session.id} value={session.id}>{session.nombre}{session.estado === 'cerrado' ? ' · Cerrada' : ''}</option>)}</select></label><Button type="button" variant="outline" className="gap-2" disabled={summary.isFetching} onClick={() => { inventories.refetch(); summary.refetch() }}><RefreshCw aria-hidden="true" className={`h-4 w-4 ${summary.isFetching ? 'animate-spin' : ''}`} />Actualizar jornada</Button></div>
        {closed && <p role="status" className="inventory-note text-sm">Jornada cerrada. Los resultados están disponibles para consulta.</p>}
        {isAdmin && <nav aria-label="Vistas del inventario" className="inventory-view-tabs"><Button type="button" variant={view === 'asignar' ? 'default' : 'ghost'} aria-pressed={view === 'asignar'} onClick={() => { setView('asignar'); setAssignmentId(null) }}>Asignar letras</Button><Button type="button" variant={view === 'revision' ? 'default' : 'ghost'} aria-pressed={view === 'revision'} onClick={() => { setView('revision'); setAssignmentId(null) }}>Revisión</Button>{!closed && summary.data && <Button type="button" variant="outline" className="sm:ml-auto" onClick={() => setAction({ title: 'Cerrar jornada de inventario', description: 'La jornada quedará disponible sólo para consulta. Todas las letras deben estar asignadas y aprobadas para cerrar.', url: `/api/inventario/${selectedId}/cerrar`, payload: {}, submitLabel: 'Cerrar jornada' })}>Cerrar jornada</Button>}</nav>}
        {assignmentId ? <InventoryCount key={`${user.id}:${assignmentId}`} assignmentId={assignmentId} user={user} onBack={() => setAssignmentId(null)} onAction={setAction} /> : <>
          {summary.isLoading && <p role="status" className="inventory-empty text-sm text-muted-foreground">Cargando letras…</p>}
          {summary.error && <div role="alert" className="inventory-empty text-sm text-destructive"><p>{inventoryError(summary.error)}</p><Button type="button" variant="outline" className="mt-3" onClick={() => summary.refetch()}>Reintentar letras</Button></div>}
          {summary.data && !summary.error && <InventoryLetters key={`${selectedId}:${view}`} summary={summary.data} isAdmin={isAdmin} assigning={isAdmin && view === 'asignar'} onOpen={setAssignmentId} />}
        </>}
      </>}
      {action && <InventoryActionDialog key={action.url + action.title} action={action} onClose={() => setAction(null)} onSuccess={(result) => { if (action.created) { setInventoryId(result.id); setAssignmentId(null); setView('asignar') } }} />}
    </div>
  )
}
