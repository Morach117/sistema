import ManagementHeader from '@/components/management/ManagementHeader'
import { useState, useEffect } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import axios from '@/lib/api'
import { Card } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { CheckCircle2, ArrowRightLeft, Search, Clock, FileSpreadsheet, Loader2 } from 'lucide-react'
import Swal from 'sweetalert2'
import { downloadTransferWorkbook } from '@/features/traspasos/sicarExport'

export default function AdminTraspasos() {
  const queryClient = useQueryClient()
  const [selectedId, setSelectedId] = useState(null)
  const [detallesFisicos, setDetallesFisicos] = useState({}) // { detalle_id: cantidad_recibida }

  const { data: traspasos, isLoading: loadingList } = useQuery({
    queryKey: ['admin_traspasos'],
    queryFn: async () => {
      const res = await axios.get('/api/traspasos/admin_list')
      return res.data.data
    },
    refetchInterval: 10000
  })

  const { data: detalles, isLoading: loadingDetails } = useQuery({
    queryKey: ['admin_traspasos_detalles', selectedId],
    queryFn: async () => {
      const res = await axios.get(`/api/traspasos/${selectedId}`)
      return res.data.data
    },
    enabled: !!selectedId
  })

  // Set default received amounts to sent amounts when details load
  useEffect(() => {
    if (detalles && selectedTraspaso?.estado === 'PENDIENTE') {
      const initial = {}
      detalles.forEach(d => {
        initial[d.detalle_id] = parseFloat(d.cantidad) || 0
      })
      setDetallesFisicos(initial)
    } else if (detalles && selectedTraspaso?.estado === 'COMPLETADO') {
       const initial = {}
      detalles.forEach(d => {
        initial[d.detalle_id] = parseFloat(d.cantidad) || 0
      })
      setDetallesFisicos(initial)
    }
  }, [detalles])

  const selectedTraspaso = traspasos?.find(t => t.id === selectedId)

  const completarMutation = useMutation({
    mutationFn: (payload) => axios.post('/api/traspasos/completar', payload),
    onSuccess: () => {
      Swal.fire({ toast: true, position: 'top-end', icon: 'success', title: 'Traspaso Completado', showConfirmButton: false, timer: 2000 })
      queryClient.invalidateQueries(['admin_traspasos'])
      queryClient.invalidateQueries(['admin_traspasos_detalles', selectedId])
    },
    onError: (err) => Swal.fire('Error', err.response?.data?.error || 'Error al completar', 'error')
  })

  const handleCompletar = () => {
    const payloadDetalles = detalles.map(d => ({
      detalle_id: d.detalle_id,
      cantidad_recibida: detallesFisicos[d.detalle_id]
    }))

    Swal.fire({
      title: '¿Autorizar Traspaso?',
      text: "Se registrarán las cantidades físicas validadas.",
      icon: 'warning',
      showCancelButton: true,
      confirmButtonColor: 'hsl(var(--primary))',
      confirmButtonText: 'Sí, Completar'
    }).then((result) => {
      if (result.isConfirmed) {
        completarMutation.mutate({ id_traspaso: selectedId, detalles: payloadDetalles })
      }
    })
  }

  const exportarLibroSicar = () => {
    if (!detalles || detalles.length === 0) return

    downloadTransferWorkbook({
      transferId: selectedId,
      details: detalles.map((detail) => ({
        ...detail,
        cantidad: detallesFisicos[detail.detalle_id] ?? detail.cantidad,
      })),
    })
  }

  return (
    <div className="page-workspace flex flex-col min-h-full gap-6 pb-10 w-full">
      <ManagementHeader icon={ArrowRightLeft} eyebrow="Mercancía · Validación" title="Auditoría de Traspasos" description="Elige una orden y compara las cantidades recibidas antes de autorizarla." />

      <div className="flex flex-col lg:flex-row gap-6 flex-1 min-h-0">
        
        {/* Lado Izquierdo: Lista de traspasos */}
        <div className="flex w-full flex-col gap-4 lg:w-72 lg:shrink-0">
          <Card className="border border-border bg-card flex-1 flex flex-col min-h-0">
             <div className="px-5 py-4 border-b border-border bg-background shrink-0 flex justify-between items-center">
                <span className="font-semibold text-foreground text-sm">Órdenes Activas</span>
                <span className="text-xs bg-secondary text-muted-foreground font-medium px-2 py-0.5 rounded border border-border">{traspasos?.length || 0}</span>
             </div>
             <div className="flex-1 overflow-y-auto p-2 custom-scrollbar space-y-2">
                {loadingList ? (
                   [...Array(4)].map((_, i) => <div key={i} className="h-20 bg-secondary rounded-xl"></div>)
                ) : traspasos?.length === 0 ? (
                   <div className="text-center py-10 text-muted-foreground text-sm font-medium">No hay traspasos registrados.</div>
                ) : (
                   traspasos?.map(t => (
                     <button
                        type="button"
                        key={t.id} 
                        aria-pressed={selectedId === t.id}
                        onClick={() => setSelectedId(t.id)}
                        className={`w-full rounded-lg border p-4 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                          selectedId === t.id 
                            ? 'bg-primary/10 border-primary/30   '
                            : 'bg-background border-border hover:bg-accent'
                        }`}
                     >
                        <div className="flex justify-between items-start mb-2">
                          <span className="font-semibold text-foreground text-lg leading-none">#{t.id}</span>
                          <span className={`px-2 py-0.5 rounded text-xs font-semibold   flex items-center gap-1 ${
                            t.estado === 'COMPLETADO' ? 'bg-success/10 text-success border border-success/20' : 'bg-warning/10 text-warning border border-warning/20'
                          }`}>
                            {t.estado === 'PENDIENTE' ? <Clock className="w-3 h-3" /> : <CheckCircle2 className="w-3 h-3" />}
                            {t.estado}
                          </span>
                        </div>
                        <div className="text-xs text-muted-foreground font-medium flex justify-between items-center mt-2">
                          <span>{new Date(t.fecha).toLocaleDateString()}</span>
                          <span>{t.origen || 'Sistema'}</span>
                        </div>
                        <div className="mt-2 text-xs font-semibold text-muted-foreground flex gap-3">
                          <span>{t.total_piezas} PZ</span>
                          <span>{t.total_codigos} SKUs</span>
                        </div>
                     </button>
                   ))
                )}
             </div>
          </Card>
        </div>

        {/* Lado Derecho: Detalles */}
        <div className="flex min-w-0 flex-1 flex-col">
          <Card className="workspace-panel flex-1 flex flex-col min-h-80 relative overflow-hidden">
            {!selectedId ? (
               <div className="flex flex-col items-center justify-center h-full text-muted-foreground">
                 <Search className="w-20 h-20 mb-6 opacity-30" />
                 <p className="text-xl font-semibold tracking-tight text-muted-foreground">Selecciona un traspaso para validarlo</p>
               </div>
            ) : loadingDetails ? (
               <div className="flex flex-col items-center justify-center h-full">
                 <Loader2 className="w-10 h-10 animate-spin text-primary" />
               </div>
            ) : (
               <>
                 {/* Toolbar */}
                 <div className="workspace-toolbar px-6 py-4 border-b border-border flex flex-wrap gap-3 justify-between items-center shrink-0 relative z-10">
                    <div>
                      <h2 className="font-semibold text-xl text-foreground">Orden de Recepción #{selectedTraspaso?.id}</h2>
                      <span className="text-xs font-medium text-muted-foreground">Verifique las cantidades recibidas físicamente</span>
                    </div>
                    
                    {selectedTraspaso?.estado === 'COMPLETADO' ? (
                       <Button onClick={exportarLibroSicar} className="bg-success/10 hover:bg-success/10 text-foreground font-semibold gap-2">
                         <FileSpreadsheet className="w-4 h-4" /> Descargar Excel SICAR
                       </Button>
                    ) : (
                       <Button 
                         onClick={handleCompletar} 
                         disabled={completarMutation.isPending}
                         className="bg-primary hover:bg-primary/90 text-primary-foreground font-semibold gap-2"
                       >
                         {completarMutation.isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />}
                         Completar y Autorizar
                       </Button>
                    )}
                 </div>

                 {/* Table */}
                 <div className="flex-1 overflow-x-auto p-2">
                    <table className="w-full text-left border-collapse">
                      <thead className="bg-background sticky top-0 z-10 text-muted-foreground text-xs font-semibold">
                        <tr>
                          <th className="p-4 border-b border-border">Producto</th>
                          <th className="p-4 border-b border-border text-center">Cant. Enviada</th>
                          <th className="p-4 border-b border-border text-center bg-primary/5 text-primary">Cant. Recibida (Física)</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border">
                         {detalles?.map(d => {
                           const isCompleted = selectedTraspaso?.estado === 'COMPLETADO'
                           const dif = (detallesFisicos[d.detalle_id] || 0) - d.cantidad
                           
                           return (
                           <tr key={d.detalle_id} className={`hover:bg-accent transition-colors ${isCompleted ? 'bg-success/5' : ''}`}>
                             <td className="p-4 align-middle">
                               <div className="font-semibold text-foreground text-sm leading-snug mb-1">{d.descripcion}</div>
                               <span className="bg-background text-muted-foreground border border-border px-2 py-0.5 rounded text-xs font-mono font-medium">
                                 SICAR: {d.clave_sicar}
                               </span>
                             </td>
                             <td className="p-4 align-middle text-center">
                               <span className="font-mono text-lg font-medium text-muted-foreground">{d.cantidad}</span>
                             </td>
                             <td className="p-4 align-middle bg-primary/5 w-48">
                               {isCompleted ? (
                                  <div className="flex flex-col items-center">
                                    <span className="font-mono text-2xl font-semibold text-success">{d.cantidad}</span>
                                    <span className="text-xs text-success font-medium mt-1">Autorizado</span>
                                  </div>
                               ) : (
                                  <div className="flex flex-col items-center gap-1">
                                    <input 
                                      type="number"
                                      className="w-24 h-12 text-center text-xl font-semibold text-primary bg-background border border-primary/30 rounded-xl focus:border-ring focus:ring-2 focus:ring-ring outline-none transition-all"
                                      value={detallesFisicos[d.detalle_id] ?? d.cantidad}
                                      onChange={(e) => setDetallesFisicos({...detallesFisicos, [d.detalle_id]: parseFloat(e.target.value) || 0})}
                                      onFocus={e => e.target.select()}
                                    />
                                    {dif !== 0 && (
                                      <span className={`text-xs font-semibold   ${dif > 0 ? 'text-success' : 'text-destructive'}`}>
                                        {dif > 0 ? `+${dif} Sobrante` : `${dif} Faltante`}
                                      </span>
                                    )}
                                  </div>
                               )}
                             </td>
                           </tr>
                         )})}
                      </tbody>
                    </table>
                 </div>
               </>
            )}
          </Card>
        </div>

      </div>
    </div>
  )
}
