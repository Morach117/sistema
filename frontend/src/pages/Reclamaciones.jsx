import { useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import api from '@/lib/api'
import { canAccess } from '@/auth/permissions'
import { readSession } from '@/auth/session'
import { Card } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { AlertOctagon, CheckCircle2, ShieldCheck, Check, Save, Search } from 'lucide-react'
import EmptyState from '@/components/ui/EmptyState'
import LoadingState from '@/components/ui/LoadingState'
import '@/styles/operations.css'
import Swal from 'sweetalert2'

export default function Reclamaciones() {
  const queryClient = useQueryClient()
  const [selectedIncidencia, setSelectedIncidencia] = useState(null)
  const [folioSearch, setFolioSearch] = useState('')
  
  const session = readSession()
  const isAdmin = canAccess(session?.user, 'reclamaciones') && session.user.rol === 'admin'

  // Fetch list of incidencias
  const { data: incidencias, isLoading: loadingList, error: listError } = useQuery({
    queryKey: ['reclamaciones_list'],
    queryFn: async () => {
      const res = await api.get('/api/reclamaciones')
      return res.data.data
    },
    refetchInterval: 10000 // Real-time
  })

  // Fetch details of selected incidencia
  const { data: items, isLoading: loadingDetails, error: detailError } = useQuery({
    queryKey: ['reclamaciones_detail', selectedIncidencia?.id],
    queryFn: async () => {
      if (!selectedIncidencia) return null
      const res = await api.get(`/api/reclamaciones/${selectedIncidencia.id}`)
      return res.data.items
    },
    enabled: !!selectedIncidencia
  })

  const guardarConteoMutation = useMutation({
    mutationFn: ({ id_item, nuevo_valor }) => api.post('/api/reclamaciones/recontar', { id_item, nuevo_valor }),
    onSuccess: () => {
      Swal.fire({ toast: true, position: 'top-end', icon: 'success', title: 'Guardado', showConfirmButton: false, timer: 1500 })
      queryClient.invalidateQueries(['reclamaciones_detail', selectedIncidencia?.id])
    },
    onError: (err) => Swal.fire('Error', err.response?.data?.error || 'Error al guardar', 'error')
  })

  const validarItemMutation = useMutation({
    mutationFn: (id_item) => api.post('/api/reclamaciones/validar', { id_item }),
    onSuccess: () => {
      queryClient.invalidateQueries(['reclamaciones_detail', selectedIncidencia?.id])
      queryClient.invalidateQueries(['reclamaciones_list'])
    },
    onError: (err) => Swal.fire('Error', err.response?.data?.error || 'Error al validar', 'error')
  })

  const handleGuardar = (id_item) => {
    const input = document.getElementById(`inp_verify_${id_item}`)
    const nuevo_valor = parseFloat(input?.value)
    if (isNaN(nuevo_valor)) {
      Swal.fire({toast:true, position:'top', icon:'warning', title:'Escribe la cantidad', showConfirmButton:false, timer:1000})
      return
    }
    guardarConteoMutation.mutate({ id_item, nuevo_valor })
  }

  const filteredIncidencias = (incidencias || []).filter((row) => String(row.numero_remision || '').toLocaleLowerCase('es-MX').includes(folioSearch.trim().toLocaleLowerCase('es-MX')))

  return (
    <div className="page-workspace mx-auto grid max-w-screen-2xl gap-6 pb-10">
      <header className="workspace-header"><div><p className="workspace-eyebrow">Control de mercancía</p><h1 className="workspace-title">Rectificación y re-conteo</h1><p className="workspace-description">Artículos por rectificar. Revisa el conteo físico y guarda la cantidad correcta.</p></div><span className="operation-role"><AlertOctagon aria-hidden="true" className="mr-2 h-3.5 w-3.5 text-warning" />{incidencias?.length || 0} folios pendientes</span></header>
      <div className="flex min-h-0 flex-col gap-6 xl:flex-row">
        <aside aria-label="Folios con incidencias" className="claim-folio-list w-full flex-none xl:w-72 xl:self-start">
          <h2 className="text-base font-semibold">Folios pendientes</h2><p className="text-xs text-muted-foreground">Elige la factura que vas a revisar.</p>
          <label className="claim-search"><Search aria-hidden="true" className="h-4 w-4 shrink-0" /><input type="search" aria-label="Buscar folio pendiente" placeholder="Buscar folio" value={folioSearch} onChange={(event) => setFolioSearch(event.target.value)} /></label>
          <div className="max-h-[55vh] overflow-y-auto space-y-3 custom-scrollbar">
            {loadingList ? <LoadingState compact label="Cargando folios…" /> : listError ? <p role="alert" className="text-sm text-destructive">No se pudieron cargar los folios. Intenta actualizar la página.</p> : !incidencias?.length ? <EmptyState icon={ShieldCheck} title="Sin incidencias" className="min-h-40" /> : !filteredIncidencias.length ? <p className="py-4 text-sm text-muted-foreground">No hay folios con esa búsqueda.</p> : filteredIncidencias.map((row) => <button type="button" key={row.id} aria-pressed={selectedIncidencia?.id === row.id} onClick={() => setSelectedIncidencia(row)} className={`w-full rounded-xl border p-4 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${selectedIncidencia?.id === row.id ? 'border-primary/40 bg-primary/10' : 'border-border bg-card hover:bg-accent'}`}><div className="mb-2 flex flex-wrap items-center justify-between gap-2"><h3 className="font-semibold text-foreground">{row.numero_remision}</h3><span className="operation-status bg-warning/10 text-warning">{row.items_pendientes} pendientes</span></div><p className="text-xs text-muted-foreground">{new Date(row.fecha_carga).toLocaleDateString('es-MX')}</p></button>)}
          </div>
        </aside>
        <section className="workspace-panel min-w-0 flex-1 overflow-hidden rounded-xl border border-border bg-card" aria-label="Artículos por rectificar">
          {!selectedIncidencia ? <div className="claim-selection"><span><AlertOctagon aria-hidden="true" className="h-7 w-7" /></span><h2>Selecciona un folio</h2><p>Abre una factura de la lista para revisar sus artículos y corregir las cantidades.</p></div> : loadingDetails ? <LoadingState label="Cargando artículos por rectificar…" className="min-h-64" /> : detailError ? <div role="alert" className="p-6 text-destructive">No se pudieron cargar los artículos. Selecciona el folio de nuevo o actualiza la página.</div> : !items?.length ? <div className="claim-selection"><span><CheckCircle2 aria-hidden="true" className="h-7 w-7 text-success" /></span><h2>Incidencias resueltas</h2><p>Este folio ya no tiene artículos por rectificar.</p></div> : <>
            <div className="flex flex-wrap items-start justify-between gap-4 border-b border-border px-5 py-5"><div><p className="workspace-eyebrow">Re-conteo físico</p><h2 className="mt-1 text-xl font-semibold tracking-tight">{selectedIncidencia.numero_remision}</h2><p className="mt-2 text-xs text-muted-foreground">{items.length} artículos por revisar · Enter guarda el conteo</p></div>{isAdmin && <span className="operation-status border border-border bg-secondary text-muted-foreground">Valida cada artículo al terminar</span>}</div>
            <div className="space-y-4 p-4 sm:p-5">{items.map((item) => <Card key={item.id} className="overflow-hidden border border-border bg-card"><div className="claim-item"><div className="min-w-0 flex-1"><p className="mb-1.5 text-xs font-medium text-muted-foreground">Artículo por verificar</p><h3 className="mb-2 text-base font-semibold leading-tight">{item.descripcion_original}</h3><span className="inline-block rounded-md border border-border bg-secondary px-2 py-1 font-mono text-xs text-muted-foreground">{item.codigo_proveedor}</span></div><div className="claim-item-actions"><div className="claim-count-field"><label htmlFor={`inp_verify_${item.id}`}>Conteo físico</label><input type="number" id={`inp_verify_${item.id}`} aria-label={`Conteo físico de ${item.descripcion_original}`} defaultValue={item.existencia_lapiz != null ? item.existencia_lapiz : ''} placeholder="Cantidad" onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); if (!guardarConteoMutation.isPending) handleGuardar(item.id) } }} /></div><Button variant="outline" aria-label={`Guardar conteo de ${item.descripcion_original}`} disabled={guardarConteoMutation.isPending} onClick={() => handleGuardar(item.id)} className="gap-2"><Save aria-hidden="true" className="h-4 w-4" />Guardar</Button>{isAdmin && <Button variant="secondary" aria-label={`Validar corrección de ${item.descripcion_original}`} disabled={validarItemMutation.isPending || guardarConteoMutation.isPending} onClick={() => validarItemMutation.mutate(item.id)} className="gap-2"><Check aria-hidden="true" className="h-4 w-4 text-success" />Validar</Button>}</div></div></Card>)}</div>
          </>}
        </section>
      </div>
    </div>
  )
}
