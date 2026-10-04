import ManagementHeader from '@/components/management/ManagementHeader'
import { useState, useRef, useEffect } from 'react'
import axios from '@/lib/api'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import EmptyState from '@/components/ui/EmptyState'
import LoadingState from '@/components/ui/LoadingState'
import { Trash2, Box, Save, Barcode, FileSpreadsheet, Search, Database, X, Clock } from 'lucide-react'
import { toast } from 'sonner'
import * as XLSX from 'xlsx'
import { useQuery, useQueryClient } from '@tanstack/react-query'

export default function Bodega() {
  const [capturedItems, setCapturedItems] = useState([])
  const [scanInput, setScanInput] = useState('')
  const [isSaving, setIsSaving] = useState(false)
  const [activeTab, setActiveTab] = useState('captura') // 'captura' or 'inventario'
  const [searchTerm, setSearchTerm] = useState('')
  const [selectedItems, setSelectedItems] = useState(new Map())
  const [historialProducto, setHistorialProducto] = useState(null)
  
  // Modo Salida States
  const [salidaItems, setSalidaItems] = useState([])
  const [scanSalidaInput, setScanSalidaInput] = useState('')
  const salidaInputRef = useRef(null)
  const dialogReturnFocusRef = useRef(null)
  
  // Bajar Modal States
  const [showBajarModal, setShowBajarModal] = useState(false)
  const [bajarItems, setBajarItems] = useState([])
  const [isBajarSaving, setIsBajarSaving] = useState(false)

  // Scanner Quantity Modal State
  const [scannedItemPendingQuantity, setScannedItemPendingQuantity] = useState(null)

  const inputRef = useRef(null)
  const queryClient = useQueryClient()

  const { data: inventarioGlobal, isLoading: isLoadingInv } = useQuery({
    queryKey: ['bodega_inventario', searchTerm],
    queryFn: async () => {
      const res = await axios.get(`/api/bodega?q=${encodeURIComponent(searchTerm)}`)
      return res.data
    },
    enabled: activeTab === 'inventario'
  })

  const { data: historialData, isLoading: isLoadingHistorial } = useQuery({
    queryKey: ['bodega_historial', historialProducto?.clave_sicar],
    queryFn: async () => {
      const res = await axios.get(`/api/bodega/${encodeURIComponent(historialProducto.clave_sicar)}/historial`)
      return res.data.data
    },
    enabled: !!historialProducto
  })

  useEffect(() => {
    if (activeTab === 'captura') inputRef.current?.focus()
    if (activeTab === 'salida') salidaInputRef.current?.focus()
  }, [activeTab])

  const handleScan = async (e) => {
    e.preventDefault()
    if (!scanInput.trim()) return
    dialogReturnFocusRef.current = inputRef.current

    const clave = scanInput.trim()
    setScanInput('') 

    const existingIndex = capturedItems.findIndex(item => item.clave_sicar === clave)
    if (existingIndex >= 0) {
      setScannedItemPendingQuantity({
         product: capturedItems[existingIndex],
         mode: 'captura',
         isNew: false
      })
      return
    }

    try {
      const res = await axios.get(`/api/bodega/buscar/${clave}`)
      const product = res.data
      
      setScannedItemPendingQuantity({
         product,
         mode: 'captura',
         isNew: true
      })
    } catch {
      toast.error('Producto no encontrado en el Catálogo Maestro', {
        description: `Clave: ${clave}`
      })
    }
  }

  const handleSalidaScan = async (e) => {
    e.preventDefault()
    if (!scanSalidaInput.trim()) return
    dialogReturnFocusRef.current = salidaInputRef.current

    const clave = scanSalidaInput.trim()
    setScanSalidaInput('') 

    const existingIndex = salidaItems.findIndex(item => item.clave_sicar === clave)
    if (existingIndex >= 0) {
      setScannedItemPendingQuantity({
         product: salidaItems[existingIndex],
         mode: 'salida',
         isNew: false
      })
      return
    }

    try {
      const res = await axios.get(`/api/bodega/buscar/${clave}`)
      const product = res.data
      
      if (product.existencia <= 0) {
         toast.error('Este producto no tiene existencia en bodega')
         return
      }
      
      setScannedItemPendingQuantity({
         product,
         mode: 'salida',
         isNew: true
      })
    } catch {
      toast.error('Producto no encontrado en Bodega', {
        description: `Clave: ${clave}`
      })
    }
  }

  const handleQuantityChange = (clave, newQuantity) => {
    setCapturedItems(prev => prev.map(item => 
      item.clave_sicar === clave ? { ...item, cantidad: newQuantity } : item
    ))
  }

  const handleUbicacionChange = (clave, newUbicacion) => {
    setCapturedItems(prev => prev.map(item => 
      item.clave_sicar === clave ? { ...item, ubicacion: newUbicacion } : item
    ))
  }

  const removeItem = (clave) => {
    setCapturedItems(prev => prev.filter(item => item.clave_sicar !== clave))
  }

  const handleSave = async () => {
    if (capturedItems.length === 0) return

    setIsSaving(true)
    try {
      await axios.post('/api/bodega/guardar-lote', { movimientos: capturedItems })
      toast.success('Inventario guardado con éxito')
      setCapturedItems([])
    } catch (error) {
      toast.error('Error al guardar inventario', {
        description: error.response?.data?.error || error.message
      })
    } finally {
      setIsSaving(false)
      inputRef.current?.focus()
    }
  }

  const handleExportExcel = () => {
    if (capturedItems.length === 0) {
      toast.error('No hay datos para exportar')
      return
    }

    // SICAR exact format: Clave, Existencia
    const exportData = capturedItems.map(item => ({
      'Clave': item.clave_sicar,
      'Existencia': Number(item.cantidad) || 0
    }))

    const ws = XLSX.utils.json_to_sheet(exportData)
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, ws, "InventarioBodega")
    
    // Generate filename with current date
    const dateStr = new Date().toISOString().slice(0,10)
    XLSX.writeFile(wb, `Inventario_Bodega_${dateStr}.xlsx`)
    toast.success('Excel generado correctamente')
  }

  const handleExportExcelGlobal = () => {
    if (!inventarioGlobal || inventarioGlobal.length === 0) {
      toast.error('No hay datos para exportar')
      return
    }

    let itemsToExport = inventarioGlobal
    if (selectedItems.size > 0) {
      itemsToExport = Array.from(selectedItems.values())
    }

    const exportData = itemsToExport.map(item => ({
      'Clave': item.clave_sicar,
      'Existencia': Number(item.existencia) || 0
    }))

    const ws = XLSX.utils.json_to_sheet(exportData)
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, ws, "InventarioCompleto")
    
    const dateStr = new Date().toISOString().slice(0,10)
    XLSX.writeFile(wb, `Inventario_Bodega_${dateStr}.xlsx`)
    toast.success(selectedItems.size > 0 ? 'Datos seleccionados exportados' : 'Todos los datos exportados')
  }

  const toggleSelection = (item) => {
    setSelectedItems(prev => {
      const newMap = new Map(prev)
      if (newMap.has(item.clave_sicar)) newMap.delete(item.clave_sicar)
      else newMap.set(item.clave_sicar, item)
      return newMap
    })
  }

  const toggleAllSelection = () => {
    if (selectedItems.size === inventarioGlobal?.length && inventarioGlobal?.length > 0) {
      setSelectedItems(new Map())
    } else {
      const newMap = new Map()
      inventarioGlobal?.forEach(i => newMap.set(i.clave_sicar, i))
      setSelectedItems(newMap)
    }
  }

  const handleDeleteBodega = async (clave) => {
    try {
      await axios.post('/api/bodega/eliminar', { clave_sicar: clave })
      toast.success('Producto eliminado de la bodega')
      // Refetch
      queryClient.invalidateQueries({ queryKey: ['bodega_inventario'] })
    } catch (error) {
      toast.error('Error al eliminar', {
        description: error.response?.data?.error || error.message
      })
    }
  }

  const handleOpenBajarModal = (event) => {
    if (selectedItems.size === 0) return
    dialogReturnFocusRef.current = event.currentTarget
    const items = Array.from(selectedItems.values()).map(item => ({
        ...item,
        cantidad_bajar: 1, // Default 1
        notas: ''
      }))
    setBajarItems(items)
    setShowBajarModal(true)
  }

  const handleExportBajarExcel = (items) => {
    if (!items || items.length === 0) return

    // SICAR exact format: Clave, Existencia (Calculated as current - subtracted)
    const exportData = items.map(item => ({
      'Clave': item.clave_sicar,
      'Existencia': Number(item.existencia) - Number(item.cantidad_bajar)
    }))

    const ws = XLSX.utils.json_to_sheet(exportData)
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, ws, "SalidaBodega")
    
    const dateStr = new Date().toISOString().slice(0,10)
    XLSX.writeFile(wb, `Salida_Bodega_${dateStr}.xlsx`)
  }

  const handleBajarSubmit = async () => {
    // Validate quantities
    const invalidItems = bajarItems.filter(item => Number(item.cantidad_bajar) > Number(item.existencia) || Number(item.cantidad_bajar) <= 0)
    if (invalidItems.length > 0) {
      toast.error('Cantidades inválidas. Verifique que no superen la existencia física.')
      return
    }

    setIsBajarSaving(true)
    try {
      await axios.post('/api/bodega/bajar-lote', { movimientos: bajarItems })
      toast.success('Inventario reducido correctamente')
      
      // Generar Excel con las cantidades seleccionadas
      handleExportBajarExcel(bajarItems)
      
      setShowBajarModal(false)
      setSelectedItems(new Map())
      queryClient.invalidateQueries({ queryKey: ['bodega_inventario'] })
    } catch (error) {
      toast.error('Error al bajar inventario', {
        description: error.response?.data?.error || error.message
      })
    } finally {
      setIsBajarSaving(false)
    }
  }

  const updateBajarItem = (clave, field, value) => {
    setBajarItems(prev => prev.map(item => 
      item.clave_sicar === clave ? { ...item, [field]: value } : item
    ))
  }

  return (
    <div className="page-workspace space-y-6">
      <div className="grid gap-4">
        <ManagementHeader icon={Box} eyebrow="Almacén · Existencias" title="Bodega / Inventario" description="Captura existencias, registra salidas y consulta tu almacén en un solo lugar." />
        <div className="management-mode-switch flex">
          <button
            type="button"
            aria-pressed={activeTab === 'captura'}
            onClick={() => setActiveTab('captura')}
            className={`px-4 py-2 rounded-lg text-sm font-semibold transition-all ${
              activeTab === 'captura' ? 'bg-primary text-primary-foreground ' : 'text-muted-foreground hover:text-foreground'
            }`}
          >
            Modo Captura
          </button>
          <button
            type="button"
            aria-pressed={activeTab === 'salida'}
            onClick={() => setActiveTab('salida')}
            className={`px-4 py-2 rounded-lg text-sm font-semibold transition-all ${
              activeTab === 'salida' ? 'bg-destructive/10 text-destructive ' : 'text-muted-foreground hover:text-foreground'
            }`}
          >
            Modo Salida (Bajar)
          </button>
          <button
            type="button"
            aria-pressed={activeTab === 'inventario'}
            onClick={() => setActiveTab('inventario')}
            className={`px-4 py-2 rounded-lg text-sm font-semibold transition-all flex items-center gap-2 ${
              activeTab === 'inventario' ? 'bg-primary text-primary-foreground ' : 'text-muted-foreground hover:text-foreground'
            }`}
          >
            <Database className="w-4 h-4" /> Consultar Bodega
          </button>
        </div>
      </div>

      <div className="management-context" role="status" aria-live="polite">
        <p>{activeTab === 'captura' ? 'Captura las cantidades físicas y confirma el movimiento al terminar.' : activeTab === 'salida' ? 'Escanea los productos que salen de bodega y revisa las cantidades antes de confirmar.' : 'Busca productos, selecciona los que necesitas y consulta sus movimientos.'}</p>
        {activeTab === 'captura' && <span className="font-semibold text-foreground">{capturedItems.length} productos en captura</span>}
        {activeTab === 'salida' && <span className="font-semibold text-foreground">{salidaItems.length} productos en salida</span>}
      </div>

      {activeTab === 'captura' ? (
        <>
          <div className="flex flex-wrap justify-end gap-3">
            <Button 
              onClick={handleExportExcel} 
              disabled={capturedItems.length === 0}
              variant="outline"
              className="gap-2 bg-success/10 hover:bg-success/20 text-success border-success/20 transition-all font-medium px-4"
            >
              <FileSpreadsheet className="w-4 h-4" />
              Generar Excel
            </Button>
            <Button 
              onClick={handleSave} 
              disabled={capturedItems.length === 0 || isSaving}
              className="gap-2 bg-primary hover:bg-primary/90 text-primary-foreground rounded-xl transition-all font-medium px-6"
            >
              <Save className="w-4 h-4" />
              {isSaving ? 'Guardando...' : 'Confirmar Movimiento'}
            </Button>
          </div>

          <Card className="management-scanner">
        <CardContent className="p-6">
          <form onSubmit={handleScan} className="flex flex-col gap-3 sm:flex-row">
            <div className="relative min-w-0 flex-1">
              <input
                ref={inputRef}
                aria-label="Escanear producto para capturar existencias"
                autoFocus
                type="text"
                className="w-full pl-12 pr-4 py-4 text-lg font-mono border border-border bg-background text-foreground placeholder:text-muted-foreground rounded-xl focus:ring-2 focus:ring-ring focus:border-ring outline-none transition-all"
                placeholder="Código de barras o clave SICAR"
                value={scanInput}
                onChange={(e) => setScanInput(e.target.value)}
              />
              <Barcode className="absolute left-4 top-4 w-6 h-6 text-muted-foreground" />
            </div>
            <Button type="submit" size="lg" className="h-[60px] px-8 rounded-xl font-semibold tracking-wide bg-primary/10 text-primary border border-primary/20 hover:bg-primary/20 transition-colors">
              Agregar
            </Button>
          </form>
        </CardContent>
      </Card>

      <Card className="border border-border bg-card overflow-hidden">
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-card border-b border-border text-muted-foreground text-xs font-semibold">
                <tr>
                  <th className="px-6 py-4">Clave SICAR</th>
                  <th className="px-6 py-4">Descripción</th>
                  <th className="px-6 py-4 text-center">Cant. Anterior</th>
                  <th className="px-6 py-4 text-center">Nueva Cantidad</th>
                  <th className="px-6 py-4">Ubicación</th>
                  <th className="px-6 py-4 text-right">Acciones</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {capturedItems.length > 0 ? (
                  capturedItems.map((item) => (
                    <tr key={item.clave_sicar} className="hover:bg-accent transition-colors">
                      <td className="px-6 py-4 font-semibold text-foreground">{item.clave_sicar}</td>
                      <td className="px-6 py-4 font-medium text-muted-foreground">{item.descripcion || 'N/A'}</td>
                      <td className="px-6 py-4 text-center font-medium text-muted-foreground">{item.existencia}</td>
                      <td className="px-6 py-4 text-center">
                        <input
                          type="number"
                          className="w-24 px-2 py-1.5 text-center font-medium border border-border rounded-lg bg-background text-foreground focus:ring-2 focus:ring-ring focus:border-ring outline-none transition-all"
                          value={item.cantidad}
                          onChange={(e) => handleQuantityChange(item.clave_sicar, e.target.value)}
                        />
                      </td>
                      <td className="px-6 py-4">
                         <input
                          type="text"
                          className="w-full px-3 py-1.5 font-medium border border-border rounded-lg bg-background text-foreground focus:ring-2 focus:ring-ring focus:border-ring outline-none transition-all text-sm"
                          value={item.ubicacion}
                          onChange={(e) => handleUbicacionChange(item.clave_sicar, e.target.value)}
                        />
                      </td>
                      <td className="px-6 py-4 text-right">
                        <Button 
                          variant="ghost" 
                          size="icon" 
                          className="text-destructive hover:text-destructive hover:bg-destructive/10 rounded-xl"
                          onClick={() => removeItem(item.clave_sicar)}
                        >
                          <Trash2 className="w-4 h-4" />
                        </Button>
                      </td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td colSpan="6" className="py-24 text-muted-foreground">
                      <div className="flex flex-col items-center justify-center">
                        <div className="w-16 h-16 rounded-xl bg-secondary flex items-center justify-center mb-4 border border-border">
                          <Box className="w-8 h-8 text-muted-foreground" />
                        </div>
                        <p className="text-lg font-semibold text-foreground tracking-tight">No hay productos capturados</p>
                        <p className="text-xs font-medium mt-2">Comience a escanear para agregar productos a la lista</p>
                      </div>
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>
      </>
      ) : activeTab === 'salida' ? (
        <>
          <div className="flex justify-end gap-3">
            <Button 
              onClick={() => handleExportBajarExcel(salidaItems)} 
              disabled={salidaItems.length === 0}
              variant="outline"
              className="gap-2 bg-success/10 hover:bg-success/20 text-success border-success/20 transition-all font-medium px-4"
            >
              <FileSpreadsheet className="w-4 h-4" />
              Solo Generar Excel
            </Button>
            <Button 
              onClick={async () => {
                 setIsBajarSaving(true)
                 try {
                   await axios.post('/api/bodega/bajar-lote', { movimientos: salidaItems })
                   toast.success('Inventario reducido correctamente')
                   handleExportBajarExcel(salidaItems)
                   setSalidaItems([])
                   queryClient.invalidateQueries({ queryKey: ['bodega_inventario'] })
                 } catch (error) {
                   toast.error('Error al bajar inventario', {
                     description: error.response?.data?.error || error.message
                   })
                 } finally {
                   setIsBajarSaving(false)
                   salidaInputRef.current?.focus()
                 }
              }} 
              disabled={salidaItems.length === 0 || isBajarSaving}
              className="gap-2 bg-destructive/10 hover:bg-destructive/10 text-foreground rounded-xl transition-all font-medium px-6"
            >
              <Save className="w-4 h-4" />
              {isBajarSaving ? 'Procesando...' : 'Confirmar Salida y Generar Excel'}
            </Button>
          </div>

          <Card className="management-scanner">
        <CardContent className="p-6">
          <form onSubmit={handleSalidaScan} className="flex flex-col gap-3 sm:flex-row">
            <div className="relative min-w-0 flex-1">
              <input
                ref={salidaInputRef}
                autoFocus
                type="text"
                className="w-full pl-12 pr-4 py-4 text-lg font-mono border border-border bg-background text-foreground placeholder:text-muted-foreground rounded-xl focus:ring-2 focus:ring-ring focus:border-ring outline-none transition-all"
                placeholder="Escanee código de barras para BAJAR de bodega..."
                value={scanSalidaInput}
                onChange={(e) => setScanSalidaInput(e.target.value)}
              />
              <Barcode className="absolute left-4 top-4 w-6 h-6 text-muted-foreground" />
            </div>
            <Button type="submit" size="lg" className="h-[60px] px-8 rounded-xl font-semibold tracking-wide bg-destructive/10 text-destructive border border-destructive/20 hover:bg-destructive/20 transition-colors">
              Bajar Producto
            </Button>
          </form>
        </CardContent>
      </Card>

      <Card className="border border-border bg-card overflow-hidden">
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-card border-b border-border text-muted-foreground text-xs font-semibold">
                <tr>
                  <th className="px-6 py-4">Clave SICAR</th>
                  <th className="px-6 py-4">Descripción</th>
                  <th className="px-6 py-4 text-center">Existencia</th>
                  <th className="px-6 py-4 text-center">Cant. a Bajar</th>
                  <th className="px-6 py-4">Notas (Opcional)</th>
                  <th className="px-6 py-4 text-right">Acciones</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {salidaItems.length > 0 ? (
                  salidaItems.map((item) => (
                    <tr key={item.clave_sicar} className="hover:bg-accent transition-colors">
                      <td className="px-6 py-4 font-semibold text-foreground">{item.clave_sicar}</td>
                      <td className="px-6 py-4 font-medium text-muted-foreground">{item.descripcion || 'N/A'}</td>
                      <td className="px-6 py-4 text-center font-medium text-muted-foreground">{item.existencia}</td>
                      <td className="px-6 py-4 text-center">
                        <input
                          type="number"
                          min="1"
                          max={item.existencia}
                          className="w-24 px-2 py-1.5 text-center font-medium border border-border rounded-lg bg-background text-foreground focus:ring-2 focus:ring-ring focus:border-ring outline-none transition-all"
                          value={item.cantidad_bajar}
                          onChange={(e) => {
                            const val = e.target.value
                            setSalidaItems(prev => prev.map(i => i.clave_sicar === item.clave_sicar ? {...i, cantidad_bajar: val} : i))
                          }}
                        />
                      </td>
                      <td className="px-6 py-4">
                         <input
                          type="text"
                          placeholder="Ej. Traspaso..."
                          className="w-full px-3 py-1.5 font-medium border border-border rounded-lg bg-background text-foreground focus:ring-2 focus:ring-ring focus:border-ring outline-none transition-all text-sm"
                          value={item.notas}
                          onChange={(e) => {
                            const val = e.target.value
                            setSalidaItems(prev => prev.map(i => i.clave_sicar === item.clave_sicar ? {...i, notas: val} : i))
                          }}
                        />
                      </td>
                      <td className="px-6 py-4 text-right">
                        <Button 
                          variant="ghost" 
                          size="icon" 
                          className="text-destructive hover:text-destructive hover:bg-destructive/10 rounded-xl"
                          onClick={() => setSalidaItems(prev => prev.filter(i => i.clave_sicar !== item.clave_sicar))}
                        >
                          <Trash2 className="w-4 h-4" />
                        </Button>
                      </td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td colSpan="6" className="py-24 text-muted-foreground">
                      <div className="flex flex-col items-center justify-center">
                        <div className="w-16 h-16 rounded-xl bg-secondary flex items-center justify-center mb-4 border border-border">
                          <Box className="w-8 h-8 text-destructive" />
                        </div>
                        <p className="text-lg font-semibold text-foreground tracking-tight">No hay productos en la lista de salida</p>
                        <p className="text-xs font-medium mt-2">Comience a escanear para bajarlos de bodega</p>
                      </div>
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>
      </>
      ) : activeTab === 'inventario' ? (
      <Card className="border border-border bg-card overflow-hidden flex flex-col">
        <div className="p-4 border-b border-border bg-card flex justify-between items-center">
          <div className="relative w-full max-w-md">
            <input 
              type="text"
              placeholder="Buscar por descripción o código..."
              className="w-full bg-background border border-border rounded-lg pl-10 pr-4 py-2 text-sm font-medium text-foreground focus:outline-none focus:border-ring focus:ring-1 focus:ring-ring"
              value={searchTerm}
              onChange={e => setSearchTerm(e.target.value)}
            />
            <Search className="w-4 h-4 text-muted-foreground absolute left-3 top-2.5" />
          </div>
          <div className="flex gap-4 items-center">
            {selectedItems.size > 0 && (
              <Button 
                onClick={handleOpenBajarModal} 
                variant="outline"
                className="gap-2 bg-destructive/10 hover:bg-destructive/20 text-destructive border-destructive/20 transition-all font-medium text-xs h-9 px-3"
              >
                <Box className="w-4 h-4" /> Bajar de Bodega ({selectedItems.size})
              </Button>
            )}
            <Button 
              onClick={handleExportExcelGlobal} 
              disabled={!inventarioGlobal || inventarioGlobal.length === 0}
              variant="outline"
              className="gap-2 bg-success/10 hover:bg-success/20 text-success border-success/20 transition-all font-medium text-xs h-9 px-3"
            >
              <FileSpreadsheet className="w-4 h-4" /> {selectedItems.size > 0 ? `Exportar (${selectedItems.size})` : 'Exportar Todos'}
            </Button>
            <span className="text-xs font-semibold text-muted-foreground bg-secondary px-2 py-1 rounded border border-border">
              {inventarioGlobal?.length || 0} Registros
            </span>
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-card border-b border-border text-muted-foreground text-xs font-semibold">
              <tr>
                <th className="px-6 py-4 w-12">
                  <input type="checkbox" 
                    className="checkbox checkbox-sm checkbox-indigo"
                    checked={inventarioGlobal?.length > 0 && selectedItems.size >= inventarioGlobal?.length}
                    onChange={toggleAllSelection}
                  />
                </th>
                <th className="px-6 py-4">Clave SICAR</th>
                <th className="px-6 py-4">Descripción</th>
                <th className="px-6 py-4 text-center text-success bg-success/5">Existencia Físico</th>
                <th className="px-6 py-4">Ubicación</th>
                <th className="px-6 py-4">Última Modificación</th>
                <th className="px-6 py-4 text-right">Acciones</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {isLoadingInv ? (
                <tr><td colSpan="6"><LoadingState label="Cargando inventario…" /></td></tr>
              ) : inventarioGlobal?.length > 0 ? (
                inventarioGlobal.map((item) => (
                  <tr key={item.clave_sicar} className="hover:bg-accent transition-colors">
                    <td className="px-6 py-4">
                      <input type="checkbox" 
                        className="checkbox checkbox-sm checkbox-indigo"
                        checked={selectedItems.has(item.clave_sicar)}
                        onChange={() => toggleSelection(item)}
                      />
                    </td>
                    <td className="px-6 py-4 font-semibold text-foreground">{item.clave_sicar}</td>
                    <td className="px-6 py-4 font-medium text-muted-foreground text-xs">{item.descripcion || 'N/A'}</td>
                    <td className="px-6 py-4 text-center font-semibold text-success text-lg bg-success/5">{item.existencia}</td>
                    <td className="px-6 py-4 font-medium text-muted-foreground text-xs">{item.ubicacion}</td>
                    <td className="px-6 py-4 font-medium text-muted-foreground text-xs">{new Date(item.fecha_actualizacion).toLocaleString()}</td>
                    <td className="px-6 py-4 text-right flex gap-2 justify-end">
                      <Button 
                        variant="ghost" size="icon" 
                        title="Ver Historial"
                        className="text-primary hover:text-primary hover:bg-primary/10 rounded-xl w-8 h-8"
                        onClick={(event) => {
                          dialogReturnFocusRef.current = event.currentTarget
                          setHistorialProducto(item)
                        }}
                      >
                        <Clock className="w-4 h-4" />
                      </Button>
                      <Button 
                        variant="ghost" size="icon" 
                        title="Eliminar Registro"
                        className="text-destructive hover:text-destructive hover:bg-destructive/10 rounded-xl w-8 h-8"
                        onClick={() => {
                           if (window.confirm('¿Está seguro de eliminar este producto del inventario de bodega?')) {
                             handleDeleteBodega(item.clave_sicar)
                           }
                        }}
                      >
                        <Trash2 className="w-4 h-4" />
                      </Button>
                    </td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td colSpan="7"><EmptyState title="No se encontraron productos en bodega" /></td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </Card>
      ) : null}

      {/* MODAL HISTORIAL */}
      <Dialog open={Boolean(historialProducto)} onOpenChange={(open) => { if (!open) setHistorialProducto(null) }}>
        <DialogContent
          className="max-h-[80dvh] max-w-3xl overflow-hidden border-border bg-background p-0"
          onCloseAutoFocus={(event) => {
            event.preventDefault()
            dialogReturnFocusRef.current?.focus()
          }}
          showCloseButton={false}
        >
            <div className="p-6 border-b border-border bg-card flex justify-between items-start">
              <DialogHeader>
                <DialogTitle className="font-semibold text-xl text-foreground flex items-center gap-3">
                  <Clock className="w-5 h-5 text-primary" /> Historial de Movimientos
                </DialogTitle>
                <DialogDescription className="text-sm font-medium text-muted-foreground mt-1">{historialProducto?.clave_sicar} - {historialProducto?.descripcion}</DialogDescription>
              </DialogHeader>
              <button type="button" aria-label="Cerrar historial de movimientos" onClick={() => setHistorialProducto(null)} className="text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-0 overflow-y-auto custom-scrollbar flex-1">
              <table className="w-full text-left border-collapse">
                <thead className="bg-secondary text-muted-foreground text-xs font-semibold sticky top-0">
                  <tr>
                    <th className="p-4 pl-6">Fecha</th>
                    <th className="p-4">Tipo</th>
                    <th className="p-4 text-right">Cantidad</th>
                    <th className="p-4">Usuario</th>
                    <th className="p-4 pr-6">Notas</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border text-sm">
                  {isLoadingHistorial ? (
                    <tr><td colSpan="5"><LoadingState compact label="Cargando historial…" className="py-10" /></td></tr>
                  ) : historialData?.length > 0 ? (
                    historialData.map((m) => (
                      <tr key={m.id} className="hover:bg-accent">
                        <td className="p-4 pl-6 text-xs text-muted-foreground font-mono">{new Date(m.fecha).toLocaleString()}</td>
                        <td className={`p-4 text-xs font-medium ${m.tipo === 'ENTRADA' ? 'text-success' : (m.tipo === 'SALIDA' ? 'text-destructive' : 'text-muted-foreground')}`}>{m.tipo}</td>
                        <td className="p-4 text-right font-semibold text-foreground">{m.cantidad}</td>
                        <td className="p-4 text-xs font-medium text-primary">{m.usuario || 'Sistema'}</td>
                        <td className="p-4 pr-6 text-xs text-muted-foreground">{m.notas || ''}</td>
                      </tr>
                    ))
                  ) : (
                    <tr><td colSpan="5" className="text-center py-10 text-muted-foreground font-medium text-xs">No hay movimientos</td></tr>
                  )}
                </tbody>
              </table>
            </div>
            <DialogFooter className="p-4 bg-card border-t border-border">
              <Button onClick={() => setHistorialProducto(null)} variant="outline" className="border-border bg-secondary text-foreground hover:bg-accent">Cerrar</Button>
            </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* MODAL BAJAR INVENTARIO */}
      <Dialog open={showBajarModal} onOpenChange={setShowBajarModal}>
        <DialogContent
          className="max-h-[80dvh] max-w-4xl overflow-hidden border-border bg-background p-0"
          onCloseAutoFocus={(event) => {
            event.preventDefault()
            dialogReturnFocusRef.current?.focus()
          }}
          showCloseButton={false}
        >
            <div className="p-6 border-b border-border bg-card flex justify-between items-start">
              <DialogHeader>
                <DialogTitle className="font-semibold text-xl text-foreground flex items-center gap-3">
                  <Box className="w-6 h-6 text-destructive" /> Bajar Productos de Bodega
                </DialogTitle>
                <DialogDescription className="text-sm font-medium text-muted-foreground mt-1">Especifique la cantidad a restar del inventario físico</DialogDescription>
              </DialogHeader>
              <button type="button" aria-label="Cerrar baja de inventario" onClick={() => setShowBajarModal(false)} className="text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                <X className="w-5 h-5" />
              </button>
            </div>
            
            <div className="p-0 overflow-y-auto custom-scrollbar flex-1">
              <table className="w-full text-left text-sm">
                <thead className="bg-card border-b border-border text-muted-foreground text-xs font-semibold sticky top-0">
                  <tr>
                    <th className="px-6 py-4">Clave</th>
                    <th className="px-6 py-4">Descripción</th>
                    <th className="px-6 py-4 text-center">Existencia</th>
                    <th className="px-6 py-4 text-center">Cant. a Bajar</th>
                    <th className="px-6 py-4">Notas (Opcional)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {bajarItems.map(item => (
                    <tr key={item.clave_sicar} className="hover:bg-accent">
                      <td className="px-6 py-4 font-semibold text-foreground">{item.clave_sicar}</td>
                      <td className="px-6 py-4 font-medium text-muted-foreground text-xs">{item.descripcion}</td>
                      <td className="px-6 py-4 text-center font-medium text-muted-foreground">{item.existencia}</td>
                      <td className="px-6 py-4 text-center">
                        <input
                          aria-label={`Cantidad a bajar de ${item.clave_sicar}`}
                          type="number"
                          min="1"
                          max={item.existencia}
                          className="w-24 px-2 py-1.5 text-center font-medium border border-border rounded-lg bg-background text-foreground focus:ring-2 focus:ring-ring focus:border-ring outline-none transition-all"
                          value={item.cantidad_bajar}
                          onChange={(e) => updateBajarItem(item.clave_sicar, 'cantidad_bajar', e.target.value)}
                        />
                      </td>
                      <td className="px-6 py-4">
                        <input
                          aria-label={`Notas para ${item.clave_sicar}`}
                          type="text"
                          placeholder="Ej. Traspaso a tienda"
                          className="w-full px-3 py-1.5 font-medium border border-border rounded-lg bg-background text-foreground focus:ring-2 focus:ring-ring focus:border-ring outline-none transition-all text-xs"
                          value={item.notas}
                          onChange={(e) => updateBajarItem(item.clave_sicar, 'notas', e.target.value)}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            
            <DialogFooter className="p-4 bg-card border-t border-border">
              <Button onClick={() => setShowBajarModal(false)} variant="outline" className="border-border bg-secondary text-foreground hover:bg-accent font-medium">
                Cancelar
              </Button>
              <Button 
                onClick={handleBajarSubmit} 
                disabled={isBajarSaving}
                className="bg-destructive/10 hover:bg-destructive/10 text-foreground font-medium"
              >
                {isBajarSaving ? 'Procesando...' : 'Confirmar y Generar Excel'}
              </Button>
            </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* MODAL CANTIDAD ESCÁNER */}
      <Dialog open={Boolean(scannedItemPendingQuantity)} onOpenChange={(open) => {
        if (!open) setScannedItemPendingQuantity(null)
      }}>
        <DialogContent
          className="max-w-sm overflow-hidden border-border bg-background p-0"
          onCloseAutoFocus={(event) => {
            event.preventDefault()
            dialogReturnFocusRef.current?.focus()
          }}
          showCloseButton={false}
        >
          <form
             onSubmit={(e) => {
               e.preventDefault()
               const fd = new FormData(e.target)
               const cantidad = Number(fd.get('cantidad')) || 1
               const { mode, isNew, product } = scannedItemPendingQuantity
               
               if (mode === 'captura') {
                  if (isNew) {
                     setCapturedItems(prev => [{ ...product, cantidad: Number(product.existencia) + cantidad }, ...prev])
                  } else {
                     setCapturedItems(prev => prev.map(item => item.clave_sicar === product.clave_sicar ? { ...item, cantidad: Number(item.cantidad) + cantidad } : item))
                  }
               } else {
                  const currentQty = isNew ? 0 : Number(salidaItems.find(i => i.clave_sicar === product.clave_sicar)?.cantidad_bajar || 0)
                  if (currentQty + cantidad > Number(product.existencia)) {
                     toast.error(`Error: Intentas bajar ${currentQty + cantidad}, pero solo hay ${product.existencia} en existencia.`)
                     return
                  }
                  
                  if (isNew) {
                     setSalidaItems(prev => [{ ...product, cantidad_bajar: cantidad, notas: '' }, ...prev])
                  } else {
                     setSalidaItems(prev => prev.map(item => item.clave_sicar === product.clave_sicar ? { ...item, cantidad_bajar: Number(item.cantidad_bajar) + cantidad } : item))
                  }
               }
               
               toast.success(`+${cantidad} a ${product.clave_sicar}`)
               setScannedItemPendingQuantity(null)
             }}
          >
            <div className="p-6 border-b border-border bg-card flex justify-between items-start">
              <DialogHeader>
                <DialogTitle className="font-semibold text-xl text-foreground">Cantidad a procesar</DialogTitle>
                <DialogDescription className="text-xs font-medium text-muted-foreground mt-1">{scannedItemPendingQuantity?.product.descripcion}</DialogDescription>
              </DialogHeader>
               <button type="button" aria-label="Cerrar captura de cantidad" onClick={() => {
                  setScannedItemPendingQuantity(null)
               }} className="text-muted-foreground hover:text-foreground">
                <X className="w-5 h-5" />
              </button>
            </div>
            
            <div className="p-6">
              <input
                id="scanner-quantity"
                aria-label="Cantidad a procesar"
                autoFocus
                name="cantidad"
                type="number"
                min="1"
                defaultValue={1}
                className="w-full text-center text-4xl py-6 font-semibold border border-border rounded-xl bg-card text-primary focus:ring-2 focus:ring-ring focus:border-ring outline-none transition-all"
              />
            </div>
            
            <div className="p-4 bg-card border-t border-border flex justify-end gap-3">
              <Button type="submit" className="w-full h-12 bg-primary hover:bg-primary/90 text-primary-foreground font-semibold text-lg">
                Confirmar (Enter)
              </Button>
            </div>
           </form>
        </DialogContent>
      </Dialog>

    </div>
  )
}
