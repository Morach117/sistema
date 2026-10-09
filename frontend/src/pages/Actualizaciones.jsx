import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowRight, ArrowUpToLine, Check, CheckCircle2, ChevronDown, Circle, Clock3, Download, ExternalLink, History, Loader2, RefreshCw, Server, ShieldCheck, TriangleAlert } from 'lucide-react'
import api from '@/lib/api'
import ManagementHeader from '@/components/management/ManagementHeader'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'

const statusKey = ['actualizaciones']
const resumeKey = 'papeleria-update-in-progress'
const terminalStates = new Set(['completed', 'failed', 'rolled-back', 'cancelled'])
const automaticPendingStates = new Set(['checking'])
const installStages = [
  { id: 'downloading', label: 'Descargar' },
  { id: 'preparing', label: 'Preparar' },
  { id: 'backing-up', label: 'Respaldar' },
  { id: 'installing', label: 'Instalar' },
  { id: 'restarting', label: 'Reiniciar' },
  { id: 'verifying', label: 'Verificar' },
]

function isActive(job) {
  return Boolean(job && !terminalStates.has(job.state))
}

function readResume() {
  try {
    const value = JSON.parse(window.sessionStorage.getItem(resumeKey))
    return value?.targetCommit ? value : null
  } catch {
    return null
  }
}

function messageFor(error, fallback) {
  const message = typeof error === 'string' ? error : error?.response?.data?.error || error?.message
  return typeof message === 'string' && message.trim() ? message : fallback
}

function dateTime(value, fallback = 'Sin fecha registrada') {
  if (!value) return fallback
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? fallback : date.toLocaleString('es-MX', { dateStyle: 'medium', timeStyle: 'short' })
}

function versionLabel(release) {
  return release?.shortCommit || release?.commit?.slice(0, 7) || 'Sin identificar'
}

function jobTitle(job) {
  if (job.state === 'completed') return 'Actualización instalada'
  if (job.state === 'rolled-back') return 'Se restauró la versión anterior'
  if (job.state === 'failed') return 'No se pudo completar la actualización'
  if (job.stage === 'rolling-back') return 'Recuperando la versión anterior'
  return 'Actualizando esta instalación'
}

function AutomaticUpdates({ automatic }) {
  const pending = automaticPendingStates.has(automatic.lastRun?.state)
  const Icon = pending ? Loader2 : automatic.enabled ? ShieldCheck : Clock3

  return (
    <Card>
      <CardHeader>
        <div className="flex items-start gap-3"><Icon aria-hidden="true" className={`mt-0.5 h-5 w-5 shrink-0 text-primary ${pending ? 'animate-spin' : ''}`} /><div><CardTitle>Actualizaciones automáticas al iniciar</CardTitle><CardDescription className="mt-1">{automatic.enabled ? 'Cada vez que arranca el servidor, busca una versión nueva y, si puede instalarla, la prepara en segundo plano.' : 'La actualización automática está desactivada. Puedes buscar e instalar actualizaciones manualmente desde aquí.'}</CardDescription></div></div>
      </CardHeader>
      {automatic.enabled && <CardContent className="grid gap-2 pt-0"><p role="status" aria-live="polite" className="text-sm">{automatic.lastRun?.message || 'La revisión de este arranque comenzará en segundo plano.'}</p>{automatic.lastRun?.checkedAt && <p className="text-xs text-muted-foreground">Revisión del arranque: {dateTime(automatic.lastRun.checkedAt)}</p>}</CardContent>}
    </Card>
  )
}

function InstallationProgress({ job, reconnecting, onRetry }) {
  const active = isActive(job)
  const success = job.state === 'completed'
  const failed = job.state === 'failed' || job.state === 'rolled-back'
  const stepIndex = installStages.findIndex((step) => step.id === job.stage)
  const progress = Math.min(100, Math.max(0, Number(job.progress) || 0))
  const Icon = active ? Loader2 : success ? CheckCircle2 : TriangleAlert

  return (
    <Card className={failed ? 'border-warning/35' : 'border-primary/25'}>
      <CardHeader>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex min-w-0 items-start gap-3">
            <span className={`mt-0.5 rounded-xl p-2 ${failed ? 'bg-warning/10 text-warning' : success ? 'bg-success/10 text-success' : 'bg-primary/10 text-primary'}`}><Icon aria-hidden="true" className={`h-5 w-5 ${active ? 'animate-spin' : ''}`} /></span>
            <div className="min-w-0"><CardTitle>{jobTitle(job)}</CardTitle><CardDescription className="mt-1">{active ? 'Puedes volver a este apartado para consultar el avance.' : dateTime(job.finishedAt)}</CardDescription></div>
          </div>
          {success && <Button onClick={() => window.location.reload()}><RefreshCw aria-hidden="true" className="h-4 w-4" />Abrir la versión nueva</Button>}
        </div>
      </CardHeader>
      <CardContent className="grid gap-5">
        <div role="status" aria-live="polite" className="text-sm text-foreground">
          {reconnecting ? 'El sistema se está reiniciando. Recuperando la conexión…' : messageFor(job.error, job.message || (success ? 'La instalación terminó. Recarga para usar la versión nueva.' : 'La instalación continúa en el servidor.'))}
        </div>
        {active && <>
          <div className="h-2 overflow-hidden rounded-full bg-muted" role="progressbar" aria-label="Avance de la actualización" aria-valuenow={progress} aria-valuemin={0} aria-valuemax={100}><div className="h-full rounded-full bg-primary transition-[width] duration-300" style={{ width: `${progress}%` }} /></div>
          <ol aria-label="Etapas de instalación" className="grid grid-cols-2 gap-3 text-xs sm:grid-cols-3 lg:grid-cols-6">
            {installStages.map((step, index) => {
              const done = stepIndex > index
              const current = stepIndex === index
              const StepIcon = done ? Check : current ? Loader2 : Circle
              return <li key={step.id} aria-current={current ? 'step' : undefined} className={`flex items-center gap-2 ${current ? 'font-semibold text-primary' : 'text-muted-foreground'}`}><StepIcon aria-hidden="true" className={`h-4 w-4 shrink-0 ${current ? 'animate-spin' : ''}`} />{step.label}</li>
            })}
          </ol>
        </>}
        {failed && <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-muted/35 p-4"><p className="max-w-xl text-sm text-muted-foreground">{job.state === 'rolled-back' ? 'El respaldo permitió recuperar la instalación anterior. Comprueba de nuevo antes de volver a instalar.' : 'Revisa el motivo indicado y comprueba de nuevo antes de volver a instalar.'}</p><Button variant="outline" onClick={onRetry}>Consultar estado</Button></div>}
      </CardContent>
    </Card>
  )
}

export default function Actualizaciones() {
  const queryClient = useQueryClient()
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [reviewRelease, setReviewRelease] = useState(null)
  const [resume, setResume] = useState(readResume)
  const [installError, setInstallError] = useState(null)
  const statusQuery = useQuery({
    queryKey: statusKey,
    queryFn: async () => (await api.get('/api/actualizaciones')).data.data,
    retry: false,
    refetchInterval: (query) => isActive(query.state.data?.job) || automaticPendingStates.has(query.state.data?.automatic?.lastRun?.state) || resume ? 2000 : query.state.error ? 5000 : query.state.data?.automatic?.enabled ? 10000 : false,
  })
  const check = useMutation({
    mutationFn: async () => (await api.post('/api/actualizaciones/comprobar')).data.data,
    onSuccess: (data) => queryClient.setQueryData(statusKey, data),
  })
  const install = useMutation({
    mutationFn: async ({ targetCommit }) => (await api.post('/api/actualizaciones/instalar', { targetCommit })).data.data,
    onMutate: async ({ targetCommit }) => {
      setConfirmOpen(false)
      setInstallError(null)
      setResume({ targetCommit, startedAt: Date.now() })
      await queryClient.cancelQueries({ queryKey: statusKey })
    },
    onSuccess: (data) => {
      queryClient.setQueryData(statusKey, (current) => ({ ...current, job: data.job }))
      queryClient.invalidateQueries({ queryKey: statusKey })
    },
    onError: (error) => {
      setInstallError(error)
      queryClient.invalidateQueries({ queryKey: statusKey })
    },
  })

  const status = statusQuery.data
  const job = status?.job
  const active = isActive(job)
  const busy = active || install.isPending || Boolean(resume)
  const available = status?.available
  const checkedAt = status?.check?.checkedAt
  const checkError = check.error || status?.check?.error
  const canInstall = Boolean(available?.commit && status?.capabilities?.canInstall && !busy && !statusQuery.error && !checkError && !check.isPending)
  const reconnecting = Boolean(statusQuery.error && (active || resume))
  const history = Array.isArray(status?.history) ? status.history : []

  useEffect(() => {
    try {
      if (resume) window.sessionStorage.setItem(resumeKey, JSON.stringify(resume))
      else window.sessionStorage.removeItem(resumeKey)
    } catch { /* A storage restriction must not interrupt a server-side installation. */ }
  }, [resume])

  useEffect(() => {
    if (!resume || install.isPending || statusQuery.error) return
    if (job?.targetCommit === resume.targetCommit && (isActive(job) || job.state === 'completed')) setInstallError(null)
    const terminal = job && terminalStates.has(job.state)
    const noJobAfterRequest = !job && statusQuery.dataUpdatedAt > resume.startedAt
    if (terminal || noJobAfterRequest) setResume(null)
  }, [resume, job, install.isPending, statusQuery.error, statusQuery.dataUpdatedAt])

  function confirmInstallation() {
    if (!canInstall || reviewRelease?.commit !== available?.commit) return
    install.mutate({ targetCommit: reviewRelease.commit })
  }

  return (
    <div className="page-workspace grid w-full gap-6">
      <ManagementHeader icon={ArrowUpToLine} eyebrow="Sistema · Mantenimiento" title="Actualizaciones" description="Consulta el estado de esta instalación y administra sus actualizaciones.">
        <Button variant="outline" disabled={busy || check.isPending || statusQuery.isLoading} onClick={() => { setInstallError(null); check.mutate() }}><RefreshCw aria-hidden="true" className={`h-4 w-4 ${check.isPending ? 'animate-spin' : ''}`} />{check.isPending ? 'Comprobando…' : 'Buscar actualizaciones'}</Button>
      </ManagementHeader>

      {statusQuery.isLoading && <Card><CardContent className="flex min-h-32 items-center gap-3 p-6 text-sm text-muted-foreground"><Loader2 aria-hidden="true" className="h-5 w-5 animate-spin" />Consultando esta instalación…</CardContent></Card>}

      {statusQuery.error && <div role={reconnecting ? 'status' : 'alert'} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-warning/35 bg-warning/10 p-4 text-sm"><p className="text-warning">{reconnecting ? 'El servidor está reiniciando. Esta página intentará conectarse de nuevo automáticamente.' : 'No se pudo consultar el servidor. Revisa la conexión; volveremos a intentarlo automáticamente.'}</p><Button variant="outline" disabled={statusQuery.isFetching} onClick={() => statusQuery.refetch()}>Reintentar conexión</Button></div>}

      {checkError && <div role="alert" className="flex items-start gap-3 rounded-xl border border-warning/35 bg-warning/10 p-4 text-sm text-warning"><TriangleAlert aria-hidden="true" className="mt-0.5 h-5 w-5 shrink-0" /><div><p className="font-semibold">No se pudo comprobar si hay una versión nueva</p><p className="mt-1 break-words">{messageFor(checkError, 'Revisa la conexión a internet y busca actualizaciones de nuevo.')}</p></div></div>}

      {installError && <div role="alert" className="rounded-xl border border-warning/35 bg-warning/10 p-4 text-sm text-warning">{installError.response ? messageFor(installError, 'No se pudo iniciar la instalación. Consulta el estado e inténtalo de nuevo.') : 'No se recibió la confirmación del servidor. Estamos consultando si la instalación comenzó; no hace falta pulsar de nuevo.'}</div>}

      {status?.automatic && <AutomaticUpdates automatic={status.automatic} />}
      {job && <InstallationProgress job={job} reconnecting={reconnecting} onRetry={() => statusQuery.refetch()} />}
      {resume && !job && <div role="status" className="flex items-center gap-3 rounded-xl border border-primary/25 bg-primary/10 p-4 text-sm"><Loader2 aria-hidden="true" className="h-5 w-5 animate-spin text-primary" /><p>Consultando el avance de la instalación solicitada…</p></div>}

      {status && <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1.7fr)_minmax(17rem,1fr)]">
        <Card className="overflow-hidden">
          <CardHeader className="border-b border-border bg-primary/5">
            <div className="flex items-start gap-3"><span className={`rounded-xl p-2.5 ${available ? 'bg-primary/10 text-primary' : 'bg-success/10 text-success'}`}>{available ? <Download aria-hidden="true" className="h-6 w-6" /> : <ShieldCheck aria-hidden="true" className="h-6 w-6" />}</span><div><CardTitle>{available ? 'Hay una actualización disponible' : checkedAt && !checkError ? 'El sistema está al día' : 'Comprueba la última versión'}</CardTitle><CardDescription className="mt-1">{available ? available.subject || 'Nueva versión del sistema' : checkedAt && !checkError ? 'Tienes la última versión comprobada.' : 'Busca actualizaciones para saber si hay novedades.'}</CardDescription></div></div>
          </CardHeader>
          <CardContent className="grid gap-6 p-6">
            <div className="grid items-center gap-3 sm:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]">
              <div className="rounded-xl border border-border bg-muted/30 p-4"><p className="text-xs font-medium text-muted-foreground">Instalada en esta PC</p><p className="mt-2 break-all font-mono text-xl font-semibold tracking-tight">{versionLabel(status.installed)}</p><p className="mt-1 text-xs text-muted-foreground">{status.installed?.version ? `Sistema ${status.installed.version}` : 'Versión actual'}</p></div>
              <ArrowRight aria-hidden="true" className="hidden h-5 w-5 text-muted-foreground sm:block" />
              <div className={`rounded-xl border p-4 ${available ? 'border-primary/25 bg-primary/5' : 'border-border bg-muted/30'}`}><p className="text-xs font-medium text-muted-foreground">{available ? 'Lista para instalar' : 'Última comprobación'}</p><p className={`mt-2 break-all ${available ? 'font-mono text-xl font-semibold tracking-tight text-primary' : 'text-sm font-medium'}`}>{available ? versionLabel(available) : dateTime(checkedAt, 'Aún no has buscado actualizaciones')}</p><p className="mt-1 text-xs text-muted-foreground">{available ? dateTime(available.date, 'Nueva versión disponible') : 'La búsqueda requiere conexión a internet'}</p></div>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="flex min-w-0 items-start gap-2 text-sm text-muted-foreground"><ShieldCheck aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-primary" /><p className="max-w-md">Antes de instalar se respaldan el sistema y los datos. El sistema se reinicia al terminar.</p></div>
              <Button disabled={!canInstall} onClick={() => { setReviewRelease(available); setConfirmOpen(true) }}><Download aria-hidden="true" className="h-4 w-4" />Instalar actualización</Button>
            </div>
            {!status.capabilities?.canInstall && status.capabilities?.reason && <p role="status" className="rounded-xl border border-warning/30 bg-warning/10 p-4 text-sm text-warning">{status.capabilities.reason}</p>}
            {available?.compareUrl && <a className="inline-flex min-h-11 w-fit items-center gap-2 rounded-lg text-sm font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" href={available.compareUrl} target="_blank" rel="noopener noreferrer">Ver cambios de esta versión<ExternalLink aria-hidden="true" className="h-4 w-4" /></a>}
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle className="flex items-center gap-2"><Server aria-hidden="true" className="h-5 w-5 text-primary" />Antes de actualizar</CardTitle><CardDescription>La actualización se aplica a este servidor.</CardDescription></CardHeader>
          <CardContent className="grid gap-4 text-sm">
            <div className="flex items-start gap-3"><Clock3 aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" /><p>La búsqueda y la preparación ocurren en segundo plano. Puedes buscar e instalar una versión manualmente desde este apartado.</p></div>
            <div className="flex items-start gap-3"><RefreshCw aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" /><p>El respaldo y el reinicio requieren una pausa breve en el uso del sistema. Esta página recuperará la conexión automáticamente.</p></div>
            <div className="flex items-start gap-3"><ShieldCheck aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" /><p>Si la versión nueva no arranca, se recupera la anterior automáticamente.</p></div>
            <details className="rounded-xl border border-border bg-muted/25 p-3"><summary className="flex min-h-8 cursor-pointer items-center justify-between gap-3 font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">Datos de la instalación<ChevronDown aria-hidden="true" className="h-4 w-4" /></summary><dl className="mt-3 grid gap-3 border-t border-border pt-3 text-xs"><div><dt className="text-muted-foreground">Origen de actualizaciones</dt><dd className="mt-1 break-all">{status.source?.repository || 'Sin configurar'}</dd></div><div><dt className="text-muted-foreground">Canal</dt><dd className="mt-1">{status.source?.branch || 'main'}</dd></div><div><dt className="text-muted-foreground">Identificador instalado</dt><dd className="mt-1 break-all font-mono">{status.installed?.commit || 'No disponible'}</dd></div></dl></details>
          </CardContent>
        </Card>
      </div>}

      {status && <Card>
        <CardHeader><CardTitle className="flex items-center gap-2"><History aria-hidden="true" className="h-5 w-5 text-primary" />Historial de esta instalación</CardTitle><CardDescription>Las actualizaciones automáticas y manuales que se han ejecutado en este servidor.</CardDescription></CardHeader>
        <CardContent>{history.length ? <ul className="divide-y divide-border" aria-label="Historial de actualizaciones">{history.map((entry, index) => <li key={entry.id || `${entry.targetCommit || entry.commit}-${index}`} className="grid gap-2 py-4 first:pt-0 last:pb-0 sm:grid-cols-[minmax(0,1fr)_auto]"><div className="min-w-0"><p className="font-medium">{entry.subject || entry.message || `Versión ${entry.shortCommit || (entry.targetCommit || entry.commit || '').slice(0, 7) || 'sin identificar'}`}</p><p className="mt-1 text-xs text-muted-foreground">{dateTime(entry.finishedAt || entry.installedAt || entry.startedAt)}</p></div><span className={`h-fit w-fit rounded-full px-3 py-1 text-xs font-medium ${entry.state === 'completed' ? 'bg-success/10 text-success' : 'bg-warning/10 text-warning'}`}>{entry.state === 'completed' ? 'Instalada' : entry.state === 'rolled-back' ? 'Versión anterior restaurada' : 'No completada'}</span></li>)}</ul> : <p className="rounded-xl border border-dashed border-border p-5 text-sm text-muted-foreground">Aún no se han instalado actualizaciones desde aquí.</p>}</CardContent>
      </Card>}

      <Dialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <DialogContent className="gap-6 p-6">
          <DialogHeader className="pr-10"><DialogTitle>Instalar la actualización</DialogTitle><DialogDescription>Comprueba la versión y el momento antes de continuar.</DialogDescription></DialogHeader>
          <div className="grid gap-4"><div className="rounded-xl border border-primary/25 bg-primary/5 p-4"><p className="text-xs font-medium text-muted-foreground">Versión que se instalará</p><p className="mt-1 font-mono text-lg font-semibold text-primary">{versionLabel(reviewRelease)}</p><p className="mt-2 text-sm">{reviewRelease?.subject || 'Nueva versión del sistema'}</p></div><p className="text-sm text-muted-foreground">Se creará un respaldo local y se reiniciará el sistema. Termina las capturas y recepciones en curso antes de instalar.</p>{reviewRelease?.commit !== available?.commit && <p role="alert" className="text-sm text-warning">La versión disponible cambió. Cierra esta ventana y revisa la nueva versión antes de instalar.</p>}</div>
          <DialogFooter><Button variant="outline" onClick={() => setConfirmOpen(false)}>Ahora no</Button><Button disabled={!canInstall || reviewRelease?.commit !== available?.commit} onClick={confirmInstallation}>Instalar y reiniciar</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
