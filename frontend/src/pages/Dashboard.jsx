import { useQuery } from '@tanstack/react-query'
import axios from '@/lib/api'
import { readSession } from '@/auth/session'
import { canAccess } from '@/auth/permissions'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Box, TrendingUp, AlertOctagon, ScanBarcode, CheckCircle2, ArrowRight, Loader2, PackageOpen, Users, Clock3 } from 'lucide-react'
import { Link } from 'react-router-dom'
import PriceNoticesSummary from '@/features/precios/PriceNoticesSummary'
import '@/styles/operations.css'

const shortcuts = [
  { module: 'captura', label: 'Capturar inventario', description: 'Escanea cajas y piezas sueltas.', icon: ScanBarcode },
  { module: 'recepciones', label: 'Recibir mercancía', description: 'Revisa facturas y prepara tu carga.', icon: PackageOpen },
  { module: 'clientes', label: 'Registrar una venta', description: 'Busca al cliente y captura su ticket.', icon: Users },
  { module: 'bodega', label: 'Consultar bodega', description: 'Consulta registros y prepara tu exportación.', icon: Box },
]

export default function Dashboard() {
  const user = readSession()?.user || {}
  const isAdmin = user.rol === 'admin'
  const canViewReclamaciones = canAccess(user, 'reclamaciones')
  const availableShortcuts = shortcuts.filter((shortcut) => canAccess(user, shortcut.module))
  const { data, isLoading, error } = useQuery({
    queryKey: ['dashboard'], queryFn: async () => (await axios.get('/api/dashboard')).data, refetchInterval: 5000,
  })
  const { data: reclamaciones } = useQuery({
    queryKey: ['reclamaciones_list'], queryFn: async () => (await axios.get('/api/reclamaciones')).data.data,
    enabled: canViewReclamaciones, refetchInterval: canViewReclamaciones ? 10000 : false,
  })
  if (isLoading) return <div role="status" className="flex min-h-64 items-center justify-center gap-3 text-muted-foreground"><Loader2 aria-hidden="true" className="h-5 w-5 animate-spin" />Cargando resumen…</div>
  if (error) return <div role="alert" className="flex min-h-64 items-center justify-center text-destructive">No se pudo cargar el resumen. Intenta actualizar la página.</div>
  const kpis = data?.kpis || { pendientes: 0, finalizadas_hoy: 0, total_items: 0 }
  const summary = isAdmin
    ? [['Movimientos pendientes', kpis.pendientes], ['Finalizadas hoy', kpis.finalizadas_hoy], ['Piezas registradas', kpis.total_items]]
    : [['Registros de hoy', data?.capturas_hoy?.count || 0], ['Piezas capturadas hoy', data?.capturas_hoy?.total_piezas || 0]]

  return (
    <div className="page-workspace dashboard-workspace mx-auto grid max-w-7xl gap-6 pb-10">
      <header className="workspace-header"><div><p className="workspace-eyebrow">Tu mesa de trabajo</p><h1 className="workspace-title">Hola, {user.nombre || 'Usuario'}</h1><p className="workspace-description">Lo que necesitas para seguir con la operación de la papelería.</p></div><span className="operation-role">{isAdmin ? 'Administrador' : 'Empleado'}</span></header>
      <section className="workspace-hero dashboard-desk" aria-labelledby="dashboard-shortcuts">
        <div className="dashboard-desk-heading"><span className="operation-icon"><ScanBarcode aria-hidden="true" className="h-5 w-5" /></span><div><h2 id="dashboard-shortcuts">¿Con qué seguimos?</h2><p>Abre una tarea y continúa donde la necesitas.</p></div></div>
        {availableShortcuts.length ? <div className="dashboard-shortcuts">{availableShortcuts.map(({ module, label, description, icon: Icon }) => <Link key={module} to={`/${module}`} className="dashboard-shortcut"><span className="dashboard-shortcut-icon"><Icon aria-hidden="true" className="h-5 w-5" /></span><span className="min-w-0 flex-1"><span className="dashboard-shortcut-title">{label}</span><span className="dashboard-shortcut-description">{description}</span></span><ArrowRight aria-hidden="true" className="dashboard-shortcut-arrow h-4 w-4" /></Link>)}</div> : <p className="text-sm text-muted-foreground">Tus accesos aparecen aquí cuando se habilitan los permisos de un módulo.</p>}
      </section>
      <section className="dashboard-summary" aria-labelledby="dashboard-summary-heading">
        <div className="flex items-center gap-2 text-muted-foreground"><Clock3 aria-hidden="true" className="h-4 w-4" /><h2 id="dashboard-summary-heading" className="text-sm font-medium">{isAdmin ? 'La operación en números' : 'Tu captura de hoy'}</h2></div>
        <dl className={`dashboard-metrics ${isAdmin ? 'dashboard-metrics-admin' : ''}`}>{summary.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{Number(value).toLocaleString('es-MX')}</dd></div>)}</dl>
      </section>
      <div className={`grid items-start gap-6 ${isAdmin && canViewReclamaciones ? 'lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]' : ''}`}>
        {isAdmin && <Card className="workspace-panel overflow-hidden"><CardHeader className="operation-panel-heading"><CardTitle className="flex items-center gap-2 text-base"><TrendingUp aria-hidden="true" className="h-4 w-4 text-primary" />Actividad reciente</CardTitle><p className="text-xs text-muted-foreground">Las últimas facturas que se han trabajado.</p></CardHeader><CardContent className="p-0">{data?.activity?.length > 0 ? <ul className="divide-y divide-border">{data.activity.map((activity, index) => <li key={activity.id || index} className="dashboard-activity-row"><div className="flex min-w-0 items-center gap-3"><span className={`dashboard-activity-marker ${activity.estado === 'FINALIZADO' ? 'text-success' : 'text-primary'}`}><PackageOpen aria-hidden="true" className="h-4 w-4" /></span><div className="min-w-0"><p className="truncate font-medium">{activity.numero_remision}</p><p className="mt-1 text-xs text-muted-foreground">{new Date(activity.fecha_carga).toLocaleString('es-MX')}</p></div></div><div className="flex flex-wrap items-center gap-3"><span className="text-xs tabular-nums text-muted-foreground">{activity.items} artículos</span><span className={`operation-status ${activity.estado === 'FINALIZADO' ? 'bg-success/10 text-success' : 'bg-warning/10 text-warning'}`}>{activity.estado}</span></div></li>)}</ul> : <p className="p-5 text-sm text-muted-foreground">La actividad aparecerá cuando se trabaje una factura.</p>}</CardContent></Card>}
        {canViewReclamaciones && <Card className="workspace-panel overflow-hidden"><CardHeader className="operation-panel-heading"><div className="flex flex-wrap items-center justify-between gap-3"><CardTitle className="flex items-center gap-2 text-base"><AlertOctagon aria-hidden="true" className="h-4 w-4 text-warning" />Por revisar</CardTitle><Link to="/reclamaciones" className="operation-text-link">Ver reclamaciones <ArrowRight aria-hidden="true" className="h-3.5 w-3.5" /></Link></div><p className="text-xs text-muted-foreground">Folios con artículos pendientes de rectificar.</p></CardHeader><CardContent className="p-0">{reclamaciones?.length > 0 ? <ul className="max-h-80 divide-y divide-border overflow-y-auto">{reclamaciones.map((reclamacion) => <li key={reclamacion.id}><Link to="/reclamaciones" className="dashboard-claim-row"><span className="min-w-0 flex-1"><span className="block font-medium">{reclamacion.numero_remision}</span><span className="mt-1 block text-xs text-muted-foreground">{new Date(reclamacion.fecha_carga).toLocaleDateString('es-MX')}</span></span><span className="operation-status shrink-0 bg-warning/10 text-warning">{reclamacion.items_pendientes} pendientes</span><ArrowRight aria-hidden="true" className="h-4 w-4 shrink-0 text-muted-foreground" /></Link></li>)}</ul> : <div className="dashboard-all-clear"><span><CheckCircle2 aria-hidden="true" className="h-6 w-6 text-success" /></span><div><p className="font-medium">Todo revisado</p><p className="mt-1 text-sm text-muted-foreground">Sin incidencias pendientes por ahora.</p></div></div>}</CardContent></Card>}
        {!canViewReclamaciones && <p className="text-sm text-muted-foreground">Reclamaciones no disponibles con tus permisos.</p>}
      </div>
      <PriceNoticesSummary canOpenModule={canAccess(user, 'avisos-precios')} />
    </div>
  )
}
