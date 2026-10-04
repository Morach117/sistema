import ManagementHeader from '@/components/management/ManagementHeader'
import { useState, useRef, useEffect } from 'react'
import axios from '@/lib/api'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { ScanBarcode, Trash2, CheckCircle2, ArrowRightLeft, Loader2 } from 'lucide-react'
import Swal from 'sweetalert2'
import { downloadTransferWorkbook } from '@/features/traspasos/sicarExport'

export default function Traspasos() {
  const [listaProductos, setListaProductos] = useState([])
  const [search, setSearch] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [isSearching, setIsSearching] = useState(false)
  const inputRef = useRef(null)

  // Autofocus the scanner input on load
  useEffect(() => {
    if (inputRef.current) {
      inputRef.current.focus()
    }
  }, [])

  const buscarProducto = async (e) => {
    e.preventDefault()
    if (!search.trim()) return

    setIsSearching(true)
    try {
      const { data } = await axios.get(`/api/traspasos/buscar?q=${encodeURIComponent(search.trim())}`)
      
      if (data.exacto) {
        agregarProducto(data.data)
        setSearch('')
      } else {
        Swal.fire({
          icon: 'info',
          title: 'Múltiples Resultados',
          text: `Se encontraron ${data.data.length} productos con un nombre similar. Usa el código de barras exacto.`,
          confirmButtonColor: 'hsl(var(--primary))'
        })
      }
    } catch (err) {
      Swal.fire({ 
        toast: true, 
        position: 'top-end', 
        icon: 'error', 
        title: err.response?.data?.error || 'Producto no encontrado', 
        showConfirmButton: false, 
        timer: 1500 
      })
    } finally {
      setIsSearching(false)
      if (inputRef.current) inputRef.current.focus()
    }
  }

  const agregarProducto = (prod) => {
    setListaProductos(prev => {
      const index = prev.findIndex(p => p.id === prod.id)
      if (index > -1) {
        const newLista = [...prev]
        newLista[index].cantidad += 1
        return newLista
      }
      return [{ id: prod.id, codigo: prod.codigo, descripcion: prod.descripcion, cantidad: 1 }, ...prev]
    })
    
    Swal.fire({ toast: true, position: 'bottom-end', icon: 'success', title: 'Agregado', showConfirmButton: false, timer: 800 })
  }

  const actualizarCantidad = (id, valor) => {
    let val = parseFloat(valor)
    if (isNaN(val) || val <= 0) val = 1
    
    setListaProductos(prev => prev.map(p => p.id === id ? { ...p, cantidad: val } : p))
  }

  const eliminarProducto = (id) => {
    setListaProductos(prev => prev.filter(p => p.id !== id))
  }

  const limpiarLista = () => {
    if (listaProductos.length === 0) return
    Swal.fire({
      title: '¿Limpiar lista?',
      icon: 'warning',
      showCancelButton: true,
      confirmButtonColor: 'hsl(var(--primary))',
      confirmButtonText: 'Sí, borrar todo',
      cancelButtonText: 'Cancelar'
    }).then((result) => {
      if (result.isConfirmed) {
        setListaProductos([])
        if (inputRef.current) inputRef.current.focus()
      }
    })
  }

  const enviarTraspaso = async () => {
    if (listaProductos.length === 0) return
    
    setIsSubmitting(true)
    try {
      const payload = listaProductos.map(p => ({ id: p.id, cantidad: p.cantidad }))
      const { data } = await axios.post('/api/traspasos/guardar', { productos: payload })
      
      if (data.success) {
        downloadTransferWorkbook({ transferId: data.traspasoId, details: listaProductos })
        Swal.fire({ icon: 'success', title: '¡Traspaso Exitoso!', text: data.message, timer: 2000, showConfirmButton: false })
        setListaProductos([])
      }
    } catch (err) {
      Swal.fire('Error', err.response?.data?.error || 'Fallo de conexión', 'error')
    } finally {
      setIsSubmitting(false)
      if (inputRef.current) inputRef.current.focus()
    }
  }

  const totalPiezas = listaProductos.reduce((sum, p) => sum + p.cantidad, 0)

  return (
    <div className="page-workspace space-y-6 pb-10">
      <ManagementHeader icon={ArrowRightLeft} eyebrow="Mercancía · Salida" title="Generar Traspaso" description="Escanea productos, ajusta sus cantidades y confirma la orden para recepción.">
        <Button variant="outline" className="gap-2 text-destructive hover:text-destructive" onClick={limpiarLista} disabled={listaProductos.length === 0}>
          <Trash2 aria-hidden="true" className="w-4 h-4" /> Limpiar lista
        </Button>
      </ManagementHeader>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 lg:gap-8">
        
        <div className="lg:col-span-2 flex flex-col gap-6">
          {/* Scanner Area */}
          <Card className="management-scanner overflow-hidden relative">

            <CardContent className="p-6 lg:p-8">
              <h2 className="text-xs font-semibold text-muted-foreground mb-4">Agregar productos al traspaso</h2>
              <form onSubmit={buscarProducto} className="relative group">
                <div className="absolute inset-y-0 left-0 pl-6 flex items-center pointer-events-none">
                  {isSearching ? <Loader2 aria-label="Buscando producto" className="h-6 w-6 animate-spin text-primary" /> : <ScanBarcode aria-hidden="true" className="w-6 h-6 text-muted-foreground group-focus-within:text-primary transition-colors" />}
                </div>
                <input
                  ref={inputRef}
                  aria-label="Código o descripción para agregar al traspaso"
                  type="text"
                  className="w-full h-16 pl-16 pr-4 bg-background border border-border rounded-xl text-xl font-medium text-foreground focus:outline-none focus:border-ring focus:ring-2 focus:ring-ring transition-all placeholder:text-muted-foreground"
                  placeholder="Ej. 880, 750... o Descripción"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  disabled={isSearching}
                />
              </form>
            </CardContent>
          </Card>

          {/* List Area */}
          <Card className="border border-border bg-card flex flex-col overflow-hidden">
            <div className="px-6 py-4 border-b border-border flex justify-between items-center bg-card">
              <h3 className="text-xs font-semibold text-foreground">Lista de Artículos</h3>
              <span className="bg-primary/10 text-primary px-3 py-1 rounded-lg text-xs font-semibold border border-primary/20">
                {listaProductos.length} Productos
              </span>
            </div>
            <div className="flex-1 overflow-x-auto p-2">
              <table className="w-full text-left border-collapse">
                <thead className="text-muted-foreground text-xs font-semibold">
                  <tr>
                    <th className="p-4 border-b border-border">Descripción / Código</th>
                    <th className="p-4 border-b border-border text-center w-40">Cantidad</th>
                    <th className="p-4 border-b border-border text-right w-16"></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {listaProductos.length === 0 ? (
                    <tr>
                      <td colSpan="3" className="p-16 text-center text-muted-foreground">
                        <div className="w-16 h-16 mx-auto mb-4 bg-secondary rounded-xl flex items-center justify-center border border-border">
                            <ScanBarcode className="w-8 h-8 opacity-50" />
                        </div>
                        <span className="font-medium text-lg tracking-tight block text-muted-foreground">Escanea un producto para agregarlo</span>
                      </td>
                    </tr>
                  ) : (
                    listaProductos.map((item) => (
                      <tr key={item.id} className="hover:bg-accent transition-colors group">
                        <td className="p-4 align-middle">
                          <div className="font-semibold text-foreground text-base leading-snug tracking-tight mb-1.5">{item.descripcion}</div>
                          <span className="bg-background text-muted-foreground border border-border px-2 py-0.5 rounded-md font-mono text-xs font-medium inline-flex items-center gap-1">
                            <ScanBarcode className="w-3 h-3" /> {item.codigo}
                          </span>
                        </td>
                        <td className="p-4 align-middle text-center">
                          <input 
                            type="number" 
                            step="any"
                            className="w-24 h-12 bg-background border border-primary/30 text-primary rounded-xl px-2 text-center focus:outline-none focus:border-ring focus:ring-2 focus:ring-ring text-xl font-semibold transition-all"
                            min="0.1"
                            value={item.cantidad}
                            onChange={(e) => actualizarCantidad(item.id, e.target.value)}
                            onFocus={(e) => e.target.select()}
                          />
                        </td>
                        <td className="p-4 align-middle text-right">
                          <button type="button" aria-label={`Quitar ${item.descripcion} del traspaso`} onClick={() => eliminarProducto(item.id)} className="text-muted-foreground hover:text-destructive hover:bg-destructive/10 w-10 h-10 rounded-xl flex items-center justify-center transition-all">
                            <Trash2 className="w-5 h-5" />
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </Card>
        </div>

        {/* Sidebar Summary */}
        <div className="flex flex-col gap-6 lg:sticky lg:top-8 self-start">
          <div className="workspace-hero rounded-xl border border-primary/20 p-6">
            <span className="mb-2 block text-sm text-muted-foreground">
              Total a Traspasar
            </span>
            <span className="block text-4xl font-semibold tabular-nums text-foreground">
              {totalPiezas}
            </span>
            <span className="mt-2 block text-sm text-muted-foreground">
              Piezas / Unidades
            </span>
          </div>

          <Button 
            className="w-full h-16 rounded-xl font-semibold transition-all bg-primary hover:bg-primary/90 text-primary-foreground text-lg gap-3 disabled:opacity-50"
            disabled={listaProductos.length === 0 || isSubmitting}
            onClick={enviarTraspaso}
          >
            {isSubmitting ? <Loader2 aria-hidden="true" className="h-6 w-6 animate-spin" /> : <CheckCircle2 aria-hidden="true" className="w-6 h-6" />}
            {isSubmitting ? 'Confirmando…' : 'Confirmar orden'}
          </Button>
        </div>

      </div>
    </div>
  )
}
