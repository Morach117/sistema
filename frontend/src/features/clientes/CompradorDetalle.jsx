import { useEffect, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, Edit3 } from 'lucide-react'
import api from '@/lib/api'
import { Button } from '@/components/ui/button'
import CapturaVenta from './CapturaVenta'
import { EvolucionCompras, ResumenCompras } from './EstadisticasClientes'
import { money, monthLabel } from './clientesFormat'

export default function CompradorDetalle({ clientId, month, sessionScope, onBack, onMonthChange }) {
  const cache = useQueryClient()
  const titleRef = useRef(null)
  const captureRef = useRef(null)
  const initialFocus = useRef(true)
  const knownClient = useRef(null)
  const [editing, setEditing] = useState(false)
  const [savePending, setSavePending] = useState(false)
  const [values, setValues] = useState({})
  const [page, setPage] = useState(1)
  const detail = useQuery({ queryKey: ['cliente', clientId, sessionScope, month], queryFn: async ({ signal }) => (await api.get(`/api/clientes/${clientId}`, { signal, params: { mes: month } })).data.data })
  const purchases = useQuery({ queryKey: ['cliente-compras', clientId, sessionScope, month, page], queryFn: async ({ signal }) => (await api.get(`/api/clientes/${clientId}/compras`, { signal, params: { mes: month, pagina: page, limite: 25 } })).data })
  const analytics = useQuery({ queryKey: ['clientes-analisis', sessionScope, clientId], queryFn: async ({ signal }) => (await api.get('/api/clientes/analisis', { signal, params: { clienteId: clientId } })).data.data })
  const save = useMutation({
    mutationFn: async () => (await api.put(`/api/clientes/${clientId}`, values)).data.data,
    onSuccess: () => { setEditing(false); cache.invalidateQueries({ queryKey: ['cliente', clientId] }); cache.invalidateQueries({ queryKey: ['clientes'] }); cache.invalidateQueries({ queryKey: ['clientes-ranking'] }); titleRef.current?.focus() },
  })
  useEffect(() => { setPage(1) }, [month])
  useEffect(() => { if (initialFocus.current && (detail.data || detail.error)) { titleRef.current?.focus(); initialFocus.current = false } }, [detail.data, detail.error])
  if (detail.data) knownClient.current = detail.data
  const client = detail.data || knownClient.current
  const rows = purchases.data?.data || []
  const pages = Math.max(1, purchases.data?.paginacion?.totalPaginas || 1)
  return <section aria-label={client ? `Ficha de ${client.nombre}` : 'Ficha del comprador'} className="min-w-0 space-y-4" onKeyDown={(event) => {
    if (event.altKey && event.key.toLowerCase() === 'v') { event.preventDefault(); captureRef.current?.focusTotal() }
  }}>
    <Button type="button" variant="ghost" size="sm" onClick={onBack}><ArrowLeft aria-hidden="true" className="mr-2 h-4 w-4" />Volver a compradores</Button>
    <div className="client-profile-header rounded-xl border border-border p-4"><p className="workspace-eyebrow">Ficha del cliente</p><h3 ref={titleRef} tabIndex={-1} className="mt-2 break-words text-2xl font-semibold tracking-tight outline-none focus-visible:ring-2 focus-visible:ring-ring">{client?.nombre || 'Ficha del comprador'}</h3></div>
    {detail.isPending && !client ? <p role="status">Cargando ficha…</p> : detail.error && !client ? <p role="alert" className="text-sm text-destructive">{detail.error?.response?.data?.error || 'No se pudo abrir esta ficha. Vuelve a compradores para intentarlo de nuevo.'}</p> : client && <>
      {detail.error && <div role="alert" className="text-sm text-destructive">No se pudieron cargar las estadísticas del periodo. <Button type="button" variant="outline" size="sm" onClick={() => detail.refetch()}>Reintentar ficha</Button></div>}
      <div className="flex flex-wrap items-start justify-between gap-3"><p className="min-w-0 break-words text-sm text-muted-foreground [overflow-wrap:anywhere]">{[client.telefono, client.correo].filter(Boolean).join(' · ') || 'Sin contacto'}<span className="mt-1 block text-xs">{client.activo ? 'Cliente activo' : 'Cliente inactivo'}</span></p><Button type="button" variant="outline" size="sm" disabled={savePending || detail.isError} onClick={() => { setValues({ nombre: client.nombre, telefono: client.telefono || '', correo: client.correo || '', notas: client.notas || '' }); save.reset(); setEditing(true) }}><Edit3 aria-hidden="true" className="mr-2 h-4 w-4" />Editar datos</Button></div>
      {editing && <form aria-label="Editar datos del comprador" className="grid gap-3 rounded-xl border border-border p-4" onSubmit={(event) => { event.preventDefault(); if (!save.isPending) save.mutate() }} onKeyDown={(event) => { if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') { event.preventDefault(); event.currentTarget.requestSubmit() } }}>
        {['nombre', 'telefono', 'correo', 'notas'].map((field) => <label key={field} className="grid gap-1 text-xs font-semibold">{{nombre:'Nombre',telefono:'Teléfono',correo:'Correo',notas:'Notas'}[field]}<input className="min-h-10 min-w-0 rounded-lg border border-input bg-background px-3 outline-none focus-visible:ring-2 focus-visible:ring-ring" autoFocus={field === 'nombre'} required={field === 'nombre'} type={field === 'correo' ? 'email' : 'text'} value={values[field]} disabled={save.isPending} onChange={(event) => setValues((current) => ({ ...current, [field]: event.target.value }))} /></label>)}
        {save.error && <p role="alert" className="text-destructive">{save.error?.response?.data?.error || 'No se pudieron guardar los datos.'}</p>}<div className="flex justify-end gap-2"><Button type="button" variant="outline" disabled={save.isPending} onClick={() => setEditing(false)}>Cancelar edición</Button><Button type="submit" disabled={save.isPending}>{save.isPending ? 'Guardando…' : 'Guardar datos'}</Button></div>
      </form>}
      {client.activo && <CapturaVenta ref={captureRef} clienteId={clientId} disabled={save.isPending || editing || detail.isError} onPendingChange={setSavePending} />}
      <div className="rounded-xl border border-border p-4"><p className="mb-3 text-xs font-semibold capitalize text-muted-foreground">{monthLabel(month)}</p><ResumenCompras stats={detail.isPending || detail.isError ? undefined : detail.data?.estadisticas} /></div>
      <details className="rounded-xl border border-border p-4"><summary className="cursor-pointer rounded text-sm font-semibold focus-visible:ring-2 focus-visible:ring-ring">Ver evolución mensual del cliente</summary><div className="mt-4">{analytics.isPending ? <p role="status" className="text-xs text-muted-foreground">Cargando estadísticas mensuales…</p> : analytics.error ? <p role="alert" className="text-xs text-destructive">No se pudo cargar la evolución mensual.</p> : <EvolucionCompras data={analytics.data?.evolucion} selectedMonth={month} onSelectMonth={onMonthChange} />}</div></details>
      <div className="rounded-xl border border-border p-4"><div className="mb-3 flex flex-wrap justify-between gap-2"><h4 className="text-sm font-semibold">Compras del cliente</h4><span className="text-xs capitalize text-muted-foreground">{monthLabel(month)}</span></div>
        {purchases.isPending ? <p role="status" className="text-sm">Cargando compras…</p> : purchases.error ? <p role="alert" className="text-sm text-destructive">No se pudo cargar el historial.</p> : rows.length ? <ul className="divide-y divide-border">{rows.map((entry) => <li key={entry.id} className="flex justify-between gap-3 py-3 text-sm"><div className="min-w-0"><p className="font-semibold">{entry.folio_ticket || 'Sin folio'}</p><p className="mt-1 text-xs text-muted-foreground">{new Date(entry.fecha_compra).toLocaleString('es-MX')} · {entry.sucursal_nombre || 'Sucursal no disponible'}</p></div><span className="shrink-0 font-semibold tabular-nums">{money(entry.total)}</span></li>)}</ul> : <p className="text-sm text-muted-foreground">No hay compras de este cliente en el periodo seleccionado.</p>}
        <nav aria-label="Paginación de compras del cliente" className="mt-3 flex flex-wrap justify-between gap-2 border-t border-border pt-3"><span className="text-xs text-muted-foreground">{purchases.data?.paginacion?.total || 0} compras · Página {page} de {pages}</span><div className="flex gap-2"><Button type="button" size="sm" variant="outline" disabled={page <= 1 || purchases.isFetching || purchases.isError} onClick={() => setPage(page - 1)}>Anterior</Button><Button type="button" size="sm" variant="outline" disabled={page >= pages || purchases.isFetching || purchases.isError} onClick={() => setPage(page + 1)}>Siguiente</Button></div></nav>
      </div>
      <details className="text-xs text-muted-foreground"><summary className="cursor-pointer rounded py-2 font-semibold focus-visible:ring-2 focus-visible:ring-ring">Datos de registro</summary><dl className="mt-3 grid gap-3 sm:grid-cols-2">{[['Registrado originalmente en',client.origen_sucursal_nombre],['Registrado por',client.registrado_por_nombre || client.registrado_por_usuario],['Fecha de alta',(client.registrado_en || client.creado_en) && new Date(client.registrado_en || client.creado_en).toLocaleString('es-MX')],['Última actualización',client.actualizado_en && new Date(client.actualizado_en).toLocaleString('es-MX')]].map(([label,value]) => <div key={label}><dt>{label}</dt><dd className="mt-1 break-words font-medium text-foreground">{value || 'No disponible'}</dd></div>)}</dl></details>
    </>}
  </section>
}
