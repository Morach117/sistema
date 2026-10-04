import ManagementHeader from '@/components/management/ManagementHeader'
import { useMemo, useRef, useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import axios from '@/lib/api'
import { Card } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import EmptyState from '@/components/ui/EmptyState'
import LoadingState from '@/components/ui/LoadingState'
import { FileSpreadsheet, Calendar, ScanBarcode, Box, CheckCircle2, ShieldAlert, Trash2, History, Download, X, ScrollText } from 'lucide-react'
import Swal from 'sweetalert2'

const getLocalToday = () => {
  const d = new Date()
  const offset = d.getTimezoneOffset()
  const localDate = new Date(d.getTime() - (offset * 60 * 1000))
  return localDate.toISOString().slice(0, 10)
}

export default function AuditoriaCaptura() {
  const queryClient = useQueryClient()
  const historyDialogTriggerRef = useRef(null)
  const logsDialogTriggerRef = useRef(null)
  const [fecha, setFecha] = useState(getLocalToday())
  const [swIncluirFisico, setSwIncluirFisico] = useState(false)
  const [filtroEstatus, setFiltroEstatus] = useState('todos') // 'todos', 'pendientes', 'exportados'
  const [modalHistorial, setModalHistorial] = useState(false)
  const [modalLogsSistema, setModalLogsSistema] = useState(false)

  const { data: registros, isLoading } = useQuery({
    queryKey: ['admin_captura', fecha],
    queryFn: async () => {
      const res = await axios.get(`/api/captura/admin_list?fecha=${fecha}`)
      return res.data.data
    }
  })

  const { data: historialDescargas, isLoading: loadingDescargas } = useQuery({
    queryKey: ['historial_descargas'],
    queryFn: async () => {
      const res = await axios.get('/api/captura/historial_descargas')
      return res.data.data
    },
    enabled: modalHistorial
  })

  const { data: logsSistema, isLoading: loadingLogs } = useQuery({
    queryKey: ['logs_sistema'],
    queryFn: async () => {
      const res = await axios.get('/api/captura/logs_sistema')
      return res.data.data
    },
    enabled: modalLogsSistema
  })

  const exportMutation = useMutation({
    mutationFn: (ids) => axios.post('/api/captura/marcar_exportados', { ids }),
    onSuccess: () => {
      queryClient.invalidateQueries(['admin_captura', fecha])
    }
  })

  const descartarMutation = useMutation({
    mutationFn: (id) => axios.post('/api/captura/eliminar', { id }),
    onSuccess: () => {
      queryClient.invalidateQueries(['admin_captura', fecha])
      Swal.fire({ toast: true, position: 'top-end', icon: 'success', title: 'Registro descartado', showConfirmButton: false, timer: 1500 })
    },
    onError: (err) => Swal.fire('Error', err.response?.data?.error || 'Error al descartar', 'error')
  })

  const handleDescartar = (id) => {
    Swal.fire({
      title: '¿Descartar captura?',
      text: 'Esta captura no será tomada en cuenta para la exportación ni el inventario.',
      icon: 'warning',
      showCancelButton: true,
      confirmButtonColor: 'hsl(var(--primary))',
      cancelButtonColor: 'hsl(var(--secondary))',
      confirmButtonText: 'Sí, descartar',
      cancelButtonText: 'Cancelar'
    }).then((result) => {
      if (result.isConfirmed) {
        descartarMutation.mutate(id)
      }
    })
  }

  // Computed
  const registrosProcesados = useMemo(() => {
    if (!registros) return []
    return registros.map(r => {
      const bultos = parseFloat(r.cantidad_bultos) || 0
      const factor = parseFloat(r.factor) || 1
      const fisico = parseFloat(r.existencia) || 0
      
      const cajasTotal = bultos * factor
      const total = swIncluirFisico ? (cajasTotal + fisico) : cajasTotal

      return {
        ...r,
        cajasTotal,
        fisico,
        totalCalculado: total
      }
    })
  }, [registros, swIncluirFisico])

  const registrosFiltrados = useMemo(() => {
    if (filtroEstatus === 'pendientes') return registrosProcesados.filter(r => r.exportado === 0)
    if (filtroEstatus === 'exportados') return registrosProcesados.filter(r => r.exportado === 1)
    return registrosProcesados
  }, [registrosProcesados, filtroEstatus])

  const exportarAExcel = async (lista, titulo, marcar = false) => {
    if (!lista || lista.length === 0) {
      Swal.fire('Atención', 'No hay datos para exportar.', 'info')
      return
    }

    const fileName = `${titulo}_${fecha}.xls`

    // Agrupar y desdoblar con la misma lógica de SICAR
    const listaFinal = {}
    
    lista.forEach(r => {
        const codigoCaja = r.codigo ? r.codigo.trim() : ''
        const codigoPieza = r.clave_sicar ? r.clave_sicar.trim() : ''
        const bultos = parseFloat(r.cantidad_bultos) || 0
        const factor = parseFloat(r.factor) || 1
        const existenciaFisica = parseFloat(r.existencia) || 0
        const tipoUso = r.tipo_uso

        if (tipoUso === 'CONSUMO') {
            const totalConsumido = (bultos * factor) + existenciaFisica
            if (totalConsumido > 0) {
                listaFinal[codigoPieza] = (listaFinal[codigoPieza] || 0) - totalConsumido
            }
        } else {
            // A. Manejo de Cajas (Desdoble)
            if (factor > 1 && bultos > 0) {
                listaFinal[codigoCaja] = (listaFinal[codigoCaja] || 0) - bultos
                listaFinal[codigoPieza] = (listaFinal[codigoPieza] || 0) + (bultos * factor)
            } 
            // B. Manejo de bultos directos (si no es caja compuesta)
            else if (factor <= 1 && bultos > 0) {
                listaFinal[codigoPieza] = (listaFinal[codigoPieza] || 0) + bultos
            }

            // C. Manejo de Sueltos (Fisico)
            if (swIncluirFisico && existenciaFisica > 0) {
                listaFinal[codigoPieza] = (listaFinal[codigoPieza] || 0) + existenciaFisica
            }
        }
    })

    let xml = `<?xml version="1.0"?><?mso-application progid="Excel.Sheet"?>\n`
    xml += `<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet" xmlns:html="http://www.w3.org/TR/REC-html40">\n`
    xml += `    <Styles>\n`
    xml += `        <Style ss:ID="sHeader"><Font ss:Bold="1" ss:Color="#FFFFFF" /><Interior ss:Color="#4f46e5" ss:Pattern="Solid" /><Alignment ss:Horizontal="Center" /></Style>\n`
    xml += `        <Style ss:ID="sTexto"><NumberFormat ss:Format="@" /></Style>\n`
    xml += `    </Styles>\n`
    xml += `    <Worksheet ss:Name="Ajuste">\n`
    xml += `        <Table>\n`
    xml += `            <Row>\n`
    xml += `                <Cell ss:StyleID="sHeader"><Data ss:Type="String">Clave</Data></Cell>\n`
    xml += `                <Cell ss:StyleID="sHeader"><Data ss:Type="String">Cantidad</Data></Cell>\n`
    xml += `            </Row>\n`

    for (const [clave, cant] of Object.entries(listaFinal)) {
        if (cant === 0) continue;
        const safeClave = String(clave).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
        xml += `            <Row>\n`
        xml += `                <Cell ss:StyleID="sTexto"><Data ss:Type="String">${safeClave}</Data></Cell>\n`
        xml += `                <Cell><Data ss:Type="Number">${cant}</Data></Cell>\n`
        xml += `            </Row>\n`
    }
    
    xml += `        </Table>\n`
    xml += `    </Worksheet>\n`
    xml += `</Workbook>`

    const blob = new Blob([xml], { type: 'application/vnd.ms-excel;charset=utf-8' })
    const url = window.URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = fileName
    document.body.appendChild(a)
    a.click()
    window.URL.revokeObjectURL(url)

    // Registrar en el historial de BD
    try {
      await axios.post('/api/captura/registrar_descarga', {
        fecha_captura: fecha,
        tipo_exportacion: marcar ? 'PENDIENTES_SICAR' : 'RESPALDO_COMPLETO',
        total_registros: lista.length,
        nombre_archivo: fileName
      })
      queryClient.invalidateQueries(['historial_descargas'])
    } catch (e) {
      console.error('Error registrando log de descarga:', e)
    }

    if (marcar) {
      const ids = lista.map(p => p.id)
      exportMutation.mutate(ids)
      Swal.fire({ toast: true, position: 'top-end', icon: 'success', title: 'Excel generado y marcados como exportados', showConfirmButton: false, timer: 2000 })
    } else {
      Swal.fire({ toast: true, position: 'top-end', icon: 'success', title: 'Excel de respaldo generado (SICAR)', showConfirmButton: false, timer: 2000 })
    }
  }

  const handleExportarPendientes = () => {
    const pendientes = registrosProcesados.filter(r => r.exportado === 0)
    exportarAExcel(pendientes, `Auditoria_Pendientes_Dia_${fecha}_SICAR`, true)
  }

  const handleExportarTodosLosPendientes = async () => {
    try {
      const res = await axios.get('/api/captura/admin_list?todos_pendientes=1')
      const todosPendientes = res.data.data || []
      if (todosPendientes.length === 0) {
        Swal.fire({ toast: true, position: 'top-end', icon: 'info', title: 'No hay registros pendientes acumulados de ninguna fecha', showConfirmButton: false, timer: 2500 })
        return
      }
      exportarAExcel(todosPendientes, `Auditoria_TODOS_Los_Pendientes_Acumulados_SICAR`, true)
    } catch (e) {
      Swal.fire('Error', e.response?.data?.error || 'Error al obtener pendientes acumulados', 'error')
    }
  }

  const handleReexportarTodo = () => {
    exportarAExcel(registrosProcesados, `Auditoria_Historial_Dia_${fecha}`, false)
  }

  return (
    <div className="page-workspace space-y-6 pb-10">
      <div className="grid gap-4">
        <ManagementHeader icon={ShieldAlert} eyebrow="Inventario · Control" title="Auditoría de Captura" description="Revisa los conteos del día, corrige capturas y prepara la exportación a SICAR." />
        
        <div className="workspace-toolbar flex flex-wrap items-center gap-3 rounded-xl border border-border p-4">
          <Button
            ref={logsDialogTriggerRef}
            onClick={() => setModalLogsSistema(true)}
            variant="outline"
            className="border-border bg-secondary hover:bg-accent text-foreground font-medium gap-2 text-xs h-9 px-3"
          >
            <ScrollText aria-hidden="true" className="h-4 w-4 text-primary" /> Ver Logs del Sistema
          </Button>

          <Button
            ref={historyDialogTriggerRef}
            onClick={() => setModalHistorial(true)}
            variant="outline"
            className="border-primary/30 bg-primary/10 hover:bg-primary/20 text-primary font-medium gap-2 text-xs h-9 px-3"
          >
            <History className="w-4 h-4 text-primary" /> Historial de Descargas
          </Button>

          <div className="flex items-center px-3 gap-2 border-l border-border">
            <Calendar className="w-4 h-4 text-muted-foreground" />
            <label htmlFor="audit-date" className="sr-only">Fecha de auditoría</label>
            <input 
              id="audit-date"
              type="date" 
              className="min-h-11 rounded-lg border border-input bg-background px-3 text-sm font-medium text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
              value={fecha}
              onChange={e => setFecha(e.target.value)}
            />
          </div>
          
          <label htmlFor="include-physical-stock" className="flex items-center cursor-pointer select-none px-3 gap-2 border-l border-border">
            <span className={`text-xs font-semibold   transition-colors ${swIncluirFisico ? 'text-primary' : 'text-muted-foreground'}`}>
              Incluir estante físico
            </span>
            <input 
              id="include-physical-stock"
              type="checkbox" 
              className="h-5 w-5 accent-primary"
              checked={swIncluirFisico} 
              onChange={e => setSwIncluirFisico(e.target.checked)} 
            />
          </label>
        </div>
      </div>

      <Card className="border border-border bg-card flex flex-col min-h-[500px]">
        <div className="px-6 py-4 border-b border-border bg-background flex flex-col md:flex-row justify-between items-start md:items-center gap-4 shrink-0">
          <div className="flex flex-wrap items-center gap-3">
            <h3 className="text-sm font-semibold text-foreground">Registros del Día</h3>
            <span className="bg-secondary text-muted-foreground px-2 py-0.5 rounded-md text-xs font-semibold border border-border">
              {registrosFiltrados?.length || 0} Movimientos
            </span>

            {/* Filtros de estatus */}
            <div className="flex bg-card p-1 rounded-lg border border-border text-xs font-semibold ml-2">
              <button 
                type="button"
                onClick={() => setFiltroEstatus('todos')} 
                className={`px-2.5 py-1 rounded transition-colors ${filtroEstatus === 'todos' ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground'}`}
              >
                Todos ({registrosProcesados?.length || 0})
              </button>
              <button 
                type="button"
                onClick={() => setFiltroEstatus('pendientes')} 
                className={`px-2.5 py-1 rounded transition-colors ${filtroEstatus === 'pendientes' ? 'bg-warning/10 text-warning' : 'text-muted-foreground hover:text-foreground'}`}
              >
                Pendientes ({registrosProcesados?.filter(r=>r.exportado===0).length || 0})
              </button>
              <button 
                type="button"
                onClick={() => setFiltroEstatus('exportados')} 
                className={`px-2.5 py-1 rounded transition-colors ${filtroEstatus === 'exportados' ? 'bg-success/10 text-success' : 'text-muted-foreground hover:text-foreground'}`}
              >
                Exportados ({registrosProcesados?.filter(r=>r.exportado===1).length || 0})
              </button>
            </div>
          </div>
          
          <div className="flex flex-wrap gap-2">
            <Button 
              onClick={handleReexportarTodo}
              disabled={!registrosProcesados || registrosProcesados.length === 0}
              variant="outline"
              className="border-border text-foreground hover:bg-accent font-medium gap-2 text-xs"
              title="Descargar historial completo de este día como respaldo"
            >
              <FileSpreadsheet className="w-4 h-4 text-primary" />
              Re-descargar Día (Respaldo)
            </Button>
            <Button 
              onClick={handleExportarPendientes} 
              disabled={!registrosProcesados || registrosProcesados.filter(r=>r.exportado===0).length === 0}
              className="bg-success/10 hover:bg-success/10 text-foreground font-medium gap-2 text-xs"
              title="Exportar únicamente los pendientes del día seleccionado"
            >
              <FileSpreadsheet className="w-4 h-4" />
              Exportar Pendientes del Día
            </Button>
            <Button 
              onClick={handleExportarTodosLosPendientes} 
              className="bg-primary hover:bg-primary/90 text-primary-foreground font-medium gap-2 text-xs"
              title="Exportar todos los pendientes acumulados de cualquier fecha (Histórico)"
            >
              <FileSpreadsheet className="w-4 h-4" />
              Exportar TODOS los Pendientes (Histórico)
            </Button>
          </div>
        </div>
        
        <div className="flex-1 overflow-x-auto p-2">
          <table className="w-full text-left text-sm border-collapse min-w-[800px]">
            <thead className="bg-background sticky top-0 z-10 text-muted-foreground text-xs font-semibold">
              <tr>
                <th className="p-4 border-b border-border">Estatus</th>
                <th className="p-4 border-b border-border">Hora / Usuario</th>
                <th className="p-4 border-b border-border w-1/3">Producto</th>
                <th className="p-4 border-b border-border text-center">Desglose</th>
                <th className="p-4 border-b border-border text-center bg-primary/5 text-primary">Total SICAR</th>
                <th className="p-4 border-b border-border text-right">Acciones</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {isLoading ? (
                <tr><td colSpan="6"><LoadingState label="Cargando auditoría…" /></td></tr>
              ) : registrosFiltrados?.length === 0 ? (
                <tr>
                  <td colSpan="6" className="text-center py-20">
                    <Box className="w-12 h-12 text-muted-foreground mx-auto mb-3" />
                    <p className="text-muted-foreground font-medium text-xs">No hay capturas para los filtros seleccionados.</p>
                  </td>
                </tr>
              ) : (
                registrosFiltrados.map((r) => {
                  const esConsumo = r.tipo_uso === 'CONSUMO'
                  const esExportado = r.exportado === 1
                  return (
                    <tr key={r.id} className={`hover:bg-accent transition-colors ${esExportado ? 'opacity-50 grayscale' : ''}`}>
                      <td className="p-4 align-middle">
                        {esExportado ? (
                          <span className="flex items-center gap-1 text-xs font-semibold text-success bg-success/10 px-2 py-1 rounded-md border border-success/20 w-fit">
                            <CheckCircle2 className="w-3 h-3" /> Exportado
                          </span>
                        ) : esConsumo ? (
                          <span className="text-xs font-semibold text-warning bg-warning/10 px-2 py-1 rounded-md border border-warning/20 w-fit">
                            Consumo Interno
                          </span>
                        ) : (
                          <span className="text-xs font-semibold text-muted-foreground bg-secondary px-2 py-1 rounded-md border border-border w-fit">
                            Pendiente
                          </span>
                        )}
                      </td>
                      <td className="p-4 align-middle">
                        <div className="font-medium text-foreground text-xs">{new Date(r.fecha).toLocaleTimeString()}</div>
                        <div className="text-xs font-semibold text-muted-foreground">👤 {r.capturista || 'Sistema'}</div>
                      </td>
                      <td className="p-4 align-middle">
                        <div className="font-semibold text-foreground text-sm leading-snug tracking-tight mb-1">{r.descripcion_cache || r.descripcion_actual || 'Producto Manual'}</div>
                        <div className="flex gap-2">
                          <span className="bg-background text-muted-foreground border border-border px-1.5 py-0.5 rounded text-xs font-mono font-medium flex items-center gap-1 w-fit">
                            <ScanBarcode className="w-3 h-3" /> {r.codigo}
                          </span>
                          <span className="text-xs text-muted-foreground font-medium border border-border px-1.5 py-0.5 rounded">SICAR: {r.clave_sicar}</span>
                        </div>
                      </td>
                      <td className="p-4 align-middle">
                        <div className="flex items-center justify-center gap-3 text-xs">
                          <div className="text-center" title="Bultos x Factor">
                            <div className="font-mono text-primary font-medium">{r.cajasTotal}</div>
                            <div className="text-xs text-muted-foreground">Cajas</div>
                          </div>
                          <span className="text-muted-foreground font-semibold">+</span>
                          <div className={`text-center transition-all ${swIncluirFisico ? '' : 'opacity-30'}`} title="Existencia en Estante">
                            <div className={`font-mono font-medium ${swIncluirFisico ? 'text-success' : 'text-muted-foreground'}`}>{r.fisico}</div>
                            <div className="text-xs text-muted-foreground">Repisa</div>
                          </div>
                        </div>
                      </td>
                      <td className="p-4 align-middle text-center bg-primary/5">
                        <div className="font-semibold text-2xl text-primary">
                          {r.totalCalculado}
                        </div>
                      </td>
                      <td className="p-4 align-middle text-right">
                        <Button 
                          variant="ghost" 
                          size="icon" 
                          className="text-destructive hover:text-destructive hover:bg-destructive/10 rounded-xl w-8 h-8"
                          onClick={() => handleDescartar(r.id)}
                          title="Descartar captura"
                        >
                          <Trash2 className="w-4 h-4" />
                        </Button>
                      </td>
                    </tr>
                  )
                })
              )}
            </tbody>
          </table>
        </div>
      </Card>

      {/* Modal Historial de Descargas */}
      <Dialog open={modalHistorial} onOpenChange={setModalHistorial}>
        <DialogContent
          className="border border-border bg-card max-h-[85dvh] max-w-4xl overflow-hidden border-primary/30 bg-background p-0"
          onCloseAutoFocus={(event) => {
            event.preventDefault()
            historyDialogTriggerRef.current?.focus()
          }}
          showCloseButton={false}
        >
            <div className="p-5 border-b border-border bg-card flex justify-between items-center shrink-0">
              <div className="flex items-center gap-3">
                <div className="bg-primary/20 p-2 rounded-xl text-primary">
                  <History className="w-6 h-6" />
                </div>
                <DialogHeader>
                  <DialogTitle className="text-lg font-semibold text-foreground tracking-tight">Historial de Descargas (Logs)</DialogTitle>
                  <DialogDescription className="text-xs font-medium text-muted-foreground">Registro de archivos exportados e imprevistos</DialogDescription>
                </DialogHeader>
              </div>
              <Button 
                variant="ghost" 
                size="icon" 
                aria-label="Cerrar historial de descargas"
                onClick={() => setModalHistorial(false)}
                className="text-muted-foreground hover:text-foreground rounded-xl"
              >
                <X className="w-5 h-5" />
              </Button>
            </div>

            <div className="p-6 overflow-y-auto flex-1">
              <table className="w-full text-left text-sm border-collapse">
                <thead className="bg-card sticky top-0 z-10 text-muted-foreground text-xs font-semibold">
                  <tr>
                    <th className="p-3 border-b border-border">Fecha Descarga</th>
                    <th className="p-3 border-b border-border">Fecha Captura</th>
                    <th className="p-3 border-b border-border">Usuario</th>
                    <th className="p-3 border-b border-border">Tipo</th>
                    <th className="p-3 border-b border-border text-center">Registros</th>
                    <th className="p-3 border-b border-border text-right">Acción</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {loadingDescargas ? (
                    <tr><td colSpan="6"><LoadingState compact label="Cargando descargas…" className="py-12" /></td></tr>
                  ) : !historialDescargas || historialDescargas.length === 0 ? (
                    <tr><td colSpan="6"><EmptyState title="Sin registros de descargas previas" className="min-h-32" /></td></tr>
                  ) : (
                    historialDescargas.map(log => (
                      <tr key={log.id} className="hover:bg-accent transition-colors">
                        <td className="p-3 font-mono font-medium text-xs text-foreground">
                          {new Date(log.fecha_descarga).toLocaleString()}
                        </td>
                        <td className="p-3 font-mono text-xs text-primary font-medium">
                          {log.fecha_captura}
                        </td>
                        <td className="p-3 text-xs text-foreground font-medium">
                          👤 {log.capturista || 'Admin'}
                        </td>
                        <td className="p-3 text-xs">
                          <span className={`px-2 py-0.5 rounded text-xs font-semibold   border ${
                            log.tipo_exportacion === 'PENDIENTES_SICAR' 
                            ? 'bg-success/10 text-success border-success/20'
                            : 'bg-primary/10 text-primary border-primary/20'
                          }`}>
                            {log.tipo_exportacion}
                          </span>
                        </td>
                        <td className="p-3 text-center font-mono font-semibold text-foreground text-base">
                          {log.total_registros}
                        </td>
                        <td className="p-3 text-right">
                          <Button 
                            size="sm"
                            variant="outline"
                            className="bg-card border-border hover:bg-primary/90 hover:text-primary-foreground text-primary text-xs font-medium gap-1 rounded-xl"
                            onClick={() => {
                              setFecha(log.fecha_captura)
                              setModalHistorial(false)
                              setTimeout(() => handleReexportarTodo(), 300)
                            }}
                          >
                            <Download className="w-3.5 h-3.5" /> Re-descargar
                          </Button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
        </DialogContent>
      </Dialog>

      {/* Modal Logs del Sistema */}
      <Dialog open={modalLogsSistema} onOpenChange={setModalLogsSistema}>
        <DialogContent
          className="border border-border bg-card max-h-[85dvh] max-w-5xl overflow-hidden border-primary/30 bg-background p-0"
          onCloseAutoFocus={(event) => {
            event.preventDefault()
            logsDialogTriggerRef.current?.focus()
          }}
          showCloseButton={false}
        >
            <div className="p-5 border-b border-border bg-card flex justify-between items-center shrink-0">
              <div className="flex items-center gap-3">
                <div className="bg-primary/20 p-2 rounded-xl text-primary">
                  <ScrollText aria-hidden="true" className="h-6 w-6" />
                </div>
                <DialogHeader>
                  <DialogTitle className="text-lg font-semibold text-foreground tracking-tight">Logs del Sistema</DialogTitle>
                  <DialogDescription className="text-xs font-medium text-muted-foreground">Historial completo de acciones</DialogDescription>
                </DialogHeader>
              </div>
              <Button 
                variant="ghost" size="icon" 
                aria-label="Cerrar logs del sistema"
                onClick={() => setModalLogsSistema(false)}
                className="text-muted-foreground hover:text-foreground rounded-xl"
              >
                <X className="w-5 h-5" />
              </Button>
            </div>

            <div className="p-0 overflow-y-auto flex-1 custom-scrollbar">
              <table className="w-full text-left text-sm border-collapse">
                <thead className="bg-card sticky top-0 z-10 text-muted-foreground text-xs font-semibold">
                  <tr>
                    <th className="p-4 pl-6 border-b border-border">Fecha / Hora</th>
                    <th className="p-4 border-b border-border">Usuario</th>
                    <th className="p-4 border-b border-border text-center">Módulo</th>
                    <th className="p-4 border-b border-border text-center">Acción</th>
                    <th className="p-4 pr-6 border-b border-border">Detalles</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {loadingLogs ? (
                    <tr><td colSpan="5"><LoadingState compact label="Cargando logs…" className="py-12" /></td></tr>
                  ) : !logsSistema || logsSistema.length === 0 ? (
                    <tr><td colSpan="5"><EmptyState title="Sin logs registrados" className="min-h-32" /></td></tr>
                  ) : (
                    logsSistema.map(log => {
                      let colorAccion = 'text-muted-foreground'
                      if(log.accion === 'LOGIN') colorAccion = 'text-primary'
                      if(log.accion === 'VINCULAR') colorAccion = 'text-success'
                      if(log.accion === 'REVINCULAR') colorAccion = 'text-warning'
                      if(log.accion === 'DESCARGAR') colorAccion = 'text-primary'

                      return (
                        <tr key={log.id} className="hover:bg-accent transition-colors">
                          <td className="p-4 pl-6 font-mono font-medium text-xs text-muted-foreground">
                            {new Date(log.fecha).toLocaleString()}
                          </td>
                          <td className="p-4 text-xs text-primary font-medium">
                            {log.usuario || 'Sistema'}
                          </td>
                          <td className="p-4 text-center">
                            <span className="text-xs font-semibold text-muted-foreground bg-secondary px-2 py-0.5 rounded border border-border">
                              {log.modulo}
                            </span>
                          </td>
                          <td className="p-4 text-center">
                            <span className={`text-xs font-semibold   ${colorAccion}`}>
                              {log.accion}
                            </span>
                          </td>
                          <td className="p-4 pr-6 text-xs text-foreground">
                            {log.detalles}
                          </td>
                        </tr>
                      )
                    })
                  )}
                </tbody>
              </table>
            </div>
        </DialogContent>
      </Dialog>

    </div>
  )
}
