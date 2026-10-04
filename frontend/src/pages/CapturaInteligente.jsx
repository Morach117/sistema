import { useState, useRef, useEffect } from 'react'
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
import CaptureDetails from '@/features/captura/CaptureDetails'
import { BoxSelect, RotateCcw, Link2, ArrowRight, Trash2, X, Settings, ScanBarcode, CheckCircle2 } from 'lucide-react'
import Swal from 'sweetalert2'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import '@/styles/operations.css'

export default function CapturaInteligente() {
  const queryClient = useQueryClient()
  const inputRef = useRef(null)
  const inputVinculoRef = useRef(null)
  const inputFactorRef = useRef(null)
  const inputBultosRef = useRef(null)
  const inputExistenciaRef = useRef(null)
  const dialogReturnFocusRef = useRef(null)
  
  // ESPERA, BUSCANDO, CAPTURANDO
  const [estado, setEstado] = useState('ESPERA') 
  const [codigo, setCodigo] = useState('')
  const [datosProd, setDatosProd] = useState(null)
  
  const [codigoSuelto, setCodigoSuelto] = useState('')
  const [mostrarVinculo, setMostrarVinculo] = useState(false)
  const [modalRevincular, setModalRevincular] = useState(false)
  const [revinculoCodigo, setRevinculoCodigo] = useState('')
  const [revinculoFactor, setRevinculoFactor] = useState(1)
  const [revinculoProducto, setRevinculoProducto] = useState(null)
  
  // Selección de Múltiples Productos
  const [modalMultiples, setModalMultiples] = useState(false)
  const [opcionesMultiples, setOpcionesMultiples] = useState([])

  // Factores Conocidos (Botones rápidos)
  const [factoresConocidos, setFactoresConocidos] = useState([])

  // Cantidades (Factor -> Bultos -> Sueltos)
  const [factor, setFactor] = useState(1)
  const [bultos, setBultos] = useState(0)
  const [existencia, setExistencia] = useState(0)
  const [isConsumo, setIsConsumo] = useState(false)
  
  // Modal para gestionar variantes (CRUD)
  const [modalGestionVariantes, setModalGestionVariantes] = useState(false)
  const [variantesLista, setVariantesLista] = useState([])
  const [nuevaVariante, setNuevaVariante] = useState({ nombre: '', factor: '' })

  const { data: historial, isLoading: loadingHistorial } = useQuery({
    queryKey: ['captura_historial'],
    queryFn: async () => {
      const res = await axios.get('/api/captura/historial')
      return res.data.data
    }
  })

  // Enfocar input principal al resetear y listener de tecla Escape
  useEffect(() => {
    if (estado === 'ESPERA') {
      setTimeout(() => inputRef.current?.focus(), 100)
    }

    const handleGlobalKeyDown = (e) => {
      if (e.key === 'Escape' && !modalRevincular && !modalGestionVariantes && !modalMultiples) {
        resetear()
      }
    }
    window.addEventListener('keydown', handleGlobalKeyDown)
    return () => window.removeEventListener('keydown', handleGlobalKeyDown)
  }, [estado, modalRevincular, modalGestionVariantes, modalMultiples])

  // Paso 1 & 2: Verificar código
  const verificarCodigo = async (e) => {
    if (e.key === 'Enter' && codigo.trim() !== '') {
      e.preventDefault()
      if (estado === 'BUSCANDO') return
      setEstado('BUSCANDO')
      
      try {
        const { data } = await axios.post('/api/captura/verificar', { codigo: codigo.trim() })
        
        if (data.multiple && data.matches && data.matches.length > 1) {
            dialogReturnFocusRef.current = inputRef.current
            setOpcionesMultiples(data.matches)
            setModalMultiples(true)
            return
        }

        let match = data.match || (data.matches && data.matches[0])
        
        if (!match) {
          match = {
            clave_sicar: codigo.trim(),
            descripcion_caja: 'PRODUCTO NUEVO (SIN REGISTRO)',
            factor: 1,
            tipo: 'NUEVO_DESCONOCIDO',
            modo_preferido: 'VENTA'
          }
        }
        
        iniciarProcesoSecuencial(match, codigo.trim())
      } catch (err) {
        console.error(err)
        const msg = err.response?.data?.error || err.message || 'Error al consultar código'
        Swal.fire('Error', msg, 'error')
        resetear()
      }
    }
  }

  // Paso 2: Iniciar proceso para TODOS los códigos
  const iniciarProcesoSecuencial = (match, codLeido) => {
    setDatosProd({ ...match, codigo_leido: codLeido })
    setEstado('CAPTURANDO')
    
    const esUso = match.modo_preferido === 'CONSUMO' || isConsumo
    setIsConsumo(esUso)

    // Si ya está vinculado en memoria como caja
    if (match.tipo === 'EMPAQUE' || (match.factor && match.factor > 1)) {
      setMostrarVinculo(false)
      setFactor(match.factor || 1)
      setBultos(0)
      setExistencia(0)

      setTimeout(() => {
        if (esUso) {
          inputExistenciaRef.current?.focus()
          inputExistenciaRef.current?.select()
        } else {
          inputBultosRef.current?.focus()
          inputBultosRef.current?.select()
        }
      }, 100)
    } else {
      // Si NO está vinculado como caja -> Pedir vincular pieza suelta primero
      if (!esUso) {
        setMostrarVinculo(true)
        setFactor(1)
        setBultos(0)
        setExistencia(0)
        setTimeout(() => inputVinculoRef.current?.focus(), 100)
      } else {
        setMostrarVinculo(false)
        setFactor(1)
        setBultos(0)
        setExistencia(0)
        setTimeout(() => {
          inputExistenciaRef.current?.focus()
          inputExistenciaRef.current?.select()
        }, 100)
      }
    }
  }

  // Paso 3: Buscar y vincular pieza suelta
  const buscarVinculo = async (e) => {
    if (e.key === 'Enter' && codigoSuelto.trim() !== '') {
      e.preventDefault()
      try {
        const { data } = await axios.post('/api/captura/verificar', { codigo: codigoSuelto.trim() })
        let suelto = data.match || (data.matches && data.matches[0])
        
        if (suelto && suelto.tipo !== 'NUEVO_DESCONOCIDO') {
          setMostrarVinculo(false)
          
          let nombreCaja = datosProd.descripcion_caja
          if (!nombreCaja || nombreCaja === 'PRODUCTO NUEVO (SIN REGISTRO)') {
            nombreCaja = 'Caja de Proveedor'
          }
          let nombrePieza = suelto.descripcion_caja
          
          setDatosProd({
            ...datosProd,
            clave_sicar_final: suelto.clave_sicar,
            nombre_suelto: `CAJA: ${nombreCaja} ➔ PIEZA: ${nombrePieza}`
          })
          
          // Buscar factores conocidos para este producto
          try {
            const { data: dataFactores } = await axios.get(`/api/captura/factores/${suelto.clave_sicar}`)
            if (dataFactores.success && dataFactores.data.length > 0) {
               setFactoresConocidos(dataFactores.data)
            } else {
               setFactoresConocidos([])
            }
          } catch(e) { console.error('Error obteniendo factores', e); }

          // Modal de cantidad de piezas (se usa el campo secuencial)
          setTimeout(() => {
            inputFactorRef.current?.focus()
            inputFactorRef.current?.select()
          }, 100)
        } else {
          Swal.fire('Atención', 'La pieza suelta escaneada no existe en el catálogo', 'warning')
          setCodigoSuelto('')
        }
      } catch (err) {
        Swal.fire('Error', err.response?.data?.error || 'Error al buscar vinculo', 'error')
        setCodigoSuelto('')
      }
    }
  }

  // Omitir vinculación (es pieza individual)
  const omitirVinculo = () => {
    setMostrarVinculo(false)
    setDatosProd({ ...datosProd, nombre_suelto: datosProd.descripcion_caja || "Pieza Individual" })
    setFactor(1)
    setTimeout(() => {
      inputFactorRef.current?.focus()
      inputFactorRef.current?.select()
    }, 100)
  }

  // Cálculo total
  const calcularTotal = () => {
    const b = parseFloat(bultos) || 0
    const f = parseFloat(factor) || 0
    const e = parseFloat(existencia) || 0
    return (b * f) + e
  }

  // Resetear todo
  const resetear = () => {
    setEstado('ESPERA')
    setCodigo('')
    setDatosProd(null)
    setCodigoSuelto('')
    setMostrarVinculo(false)
    setFactor(1)
    setBultos(0)
    setExistencia(0)
    setIsConsumo(false)
    setFactoresConocidos([])
    setModalGestionVariantes(false)
    setModalMultiples(false)
  }

  // Guardar en backend
  const guardarMutation = useMutation({
    mutationFn: (payload) => axios.post('/api/captura/guardar', payload),
    onSuccess: () => {
      Swal.fire({ 
        toast: true, 
        position: 'top-end', 
        icon: 'success', 
        title: isConsumo ? 'Uso Registrado' : 'Inventario Capturado', 
        showConfirmButton: false, 
        timer: 1500 
      })
      queryClient.invalidateQueries(['captura_historial'])
      resetear()
    },
    onError: (err) => Swal.fire('Error', err.response?.data?.error || 'Error al guardar captura', 'error')
  })

  // Función para Revincular
  const [historialSeleccionado, setHistorialSeleccionado] = useState(null)

  const abrirModalRevincular = (h, trigger = inputRef.current) => {
    dialogReturnFocusRef.current = trigger
    setHistorialSeleccionado(h)
    setRevinculoCodigo('')
    setRevinculoFactor(h.factor || 1)
    setRevinculoProducto(null)
    setModalRevincular(true)
  }

  const eliminarHistorial = (id) => {
    Swal.fire({
      title: '¿Eliminar registro?',
      text: 'Se descartará esta captura.',
      icon: 'warning',
      showCancelButton: true,
      confirmButtonColor: 'hsl(var(--primary))',
      confirmButtonText: 'Eliminar'
    }).then(async (res) => {
      if (res.isConfirmed) {
        try {
          await axios.post('/api/captura/eliminar', { id })
          Swal.fire({ toast: true, position: 'top-end', icon: 'success', title: 'Registro eliminado', showConfirmButton: false, timer: 1500 })
          queryClient.invalidateQueries(['captura_historial'])
        } catch(err) {
          Swal.fire('Error', err.response?.data?.error || 'Error al eliminar', 'error')
        }
      }
    })
  }

  const handleRevincular = async (e) => {
    e.preventDefault()
    if (!revinculoCodigo.trim()) return

    try {
      // 1. Verificar si el código nuevo existe
      const { data } = await axios.post('/api/captura/verificar', { codigo: revinculoCodigo.trim() })
      let suelto = data.match || (data.matches && data.matches[0])
      
      if (suelto && suelto.tipo !== 'NUEVO_DESCONOCIDO') {
        setRevinculoProducto(suelto)
      } else {
        Swal.fire('Atención', 'La pieza suelta escaneada no existe en el catálogo', 'warning')
      }
    } catch (err) {
      Swal.fire('Error', err.response?.data?.error || 'Error al buscar el código', 'error')
    }
  }

  const confirmarRevincular = async () => {
    try {
      if (historialSeleccionado) {
        // Corregir desde el historial
        await axios.post('/api/captura/corregir_captura', {
          id_historial: historialSeleccionado.id,
          codigo_barras: historialSeleccionado.codigo,
          nueva_clave_sicar: revinculoProducto.clave_sicar,
          nuevo_factor: revinculoFactor
        })
        queryClient.invalidateQueries(['captura_historial'])
      } else {
        // Corregir la caja que se está escaneando actualmente
        await axios.post('/api/captura/revincular', {
          codigo_caja: datosProd.codigo_leido,
          nueva_clave_sicar: revinculoProducto.clave_sicar,
          nuevo_factor: revinculoFactor
        })
      }
      Swal.fire({ toast: true, position: 'top-end', icon: 'success', title: 'Vinculación actualizada', showConfirmButton: false, timer: 1500 })
      setModalRevincular(false)
      setHistorialSeleccionado(null)
      if (!historialSeleccionado) resetear()
    } catch (err) {
      Swal.fire('Error', err.response?.data?.error || 'Error al revincular', 'error')
    }
  }

  const confirmarGuardar = async () => {
    const total = calcularTotal()
    if (total <= 0) return

    let claveParaGuardar = datosProd?.clave_sicar_final || datosProd?.clave_sicar || codigo
    let nombreFinal = datosProd?.nombre_suelto || datosProd?.descripcion_caja
    if (!nombreFinal || nombreFinal === '---') nombreFinal = "Producto Manual"

    const factorFinal = isConsumo ? 1 : (parseFloat(factor) || 1);

    guardarMutation.mutate({
      codigo: datosProd?.codigo_leido || codigo.trim(),
      existencia: parseFloat(existencia) || 0,
      bultos: isConsumo ? 0 : (parseFloat(bultos) || 0),
      factor: factorFinal,
      clave_sicar: claveParaGuardar,
      descripcion_actual: nombreFinal,
      tipo_uso: isConsumo ? 'CONSUMO' : 'VENTA',
      registrar_nuevo: !!datosProd?.clave_sicar_final
    })
  }

  // Cargar variantes para gestionar
  const cargarVariantes = async () => {
    try {
        const claveSicar = datosProd.clave_sicar_final || datosProd.clave_sicar || codigo.trim();
        const { data } = await axios.get(`/api/captura/variantes/${claveSicar}`);
        setVariantesLista(data.data || []);
    } catch(e) { console.error('Error cargando variantes', e) }
  }

  // Guardar nueva variante (dentro de gestion)
  const guardarNuevaVariante = async () => {
    if (!nuevaVariante.nombre.trim() || !nuevaVariante.factor) return;
    try {
        await axios.post('/api/captura/agregar_variante', {
            clave_sicar: datosProd.clave_sicar_final || datosProd.clave_sicar || codigo.trim(),
            descripcion: nuevaVariante.nombre,
            factor: nuevaVariante.factor
        });
        Swal.fire({ toast: true, position: 'top-end', icon: 'success', title: 'Variante guardada', showConfirmButton: false, timer: 1500 });
        setNuevaVariante({ nombre: '', factor: '' });
        cargarVariantes(); // Recargar lista
      } catch (e) {
        Swal.fire('Error', e.response?.data?.error || 'Error al guardar variante', 'error');
    }
  }

  // Eliminar variante
  const eliminarVariante = async (id) => {
    try {
        await axios.delete(`/api/captura/variante/${id}`);
        Swal.fire({ toast: true, position: 'top-end', icon: 'success', title: 'Variante eliminada', showConfirmButton: false, timer: 1500 });
        cargarVariantes();
    } catch (e) {
        Swal.fire('Error', e.response?.data?.error || 'Error al eliminar', 'error');
    }
  }
  
  // Refrescar al cerrar modal de gestion
  const cerrarModalGestion = async () => {
      setModalGestionVariantes(false);
      
      const cod = datosProd?.codigo_leido || codigo?.trim();
      if (!cod) return;

      // Volver a cargar el código para ver los cambios reflejados
      try {
          const { data } = await axios.post('/api/captura/verificar', { codigo: cod });
          if (data.multiple) {
              setOpcionesMultiples(data.matches);
              setModalMultiples(true);
          } else if (data.match) {
              iniciarProcesoSecuencial(data.match, cod);
          }
      } catch {}
  }

  // Navegación Enter secuencial entre inputs
  const handleKeyDownStep = (e, currentStep) => {
    if (e.key === 'Enter') {
      e.preventDefault()
      if (currentStep === 'factor') {
        inputBultosRef.current?.focus()
        inputBultosRef.current?.select()
      } else if (currentStep === 'bultos') {
        inputExistenciaRef.current?.focus()
        inputExistenciaRef.current?.select()
      } else if (currentStep === 'existencia') {
        if (calcularTotal() > 0) {
          confirmarGuardar()
        }
      }
    }
  }

  // Cambio de modo Consumo
  const handleToggleConsumo = (checked) => {
    setIsConsumo(checked)
    if (checked) {
      setMostrarVinculo(false)
      setFactor(1)
      setBultos(0)
      setTimeout(() => {
        inputExistenciaRef.current?.focus()
        inputExistenciaRef.current?.select()
      }, 100)
    } else {
      setTimeout(() => {
        inputFactorRef.current?.focus()
        inputFactorRef.current?.select()
      }, 100)
    }
  }

  return (
    <div className="page-workspace capture-workspace flex flex-col gap-6 pb-10 max-w-screen-2xl mx-auto w-full">
      
      {/* Encabezado */}
      <header className="workspace-header">
          <div className="flex items-center gap-4">
            <div className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-lg ${isConsumo ? 'bg-warning/10 text-warning' : 'bg-primary/10 text-primary'}`}>
              <BoxSelect className="w-6 h-6" />
            </div>
            <div>
              <p className="workspace-eyebrow">Inventario · {isConsumo ? 'Uso interno' : 'Cajas y piezas'}</p>
              <h1 className="workspace-title">Captura de Inventario</h1>
              <p className="workspace-description">Escanea, cuenta y confirma. Enter te lleva al siguiente campo.</p>
            </div>
          </div>
          <Button variant="outline" className="gap-2 font-medium bg-card border-border text-foreground hover:bg-accent hover:text-foreground" onClick={() => queryClient.invalidateQueries(['captura_historial'])}>
            <RotateCcw className="w-4 h-4" /> Actualizar Historial
          </Button>
      </header>

      <nav className="capture-flow" aria-label="Progreso de captura">
        <span aria-current={estado !== 'CAPTURANDO' ? 'step' : undefined}><ScanBarcode aria-hidden="true" className="h-3.5 w-3.5" />Escanear código</span>
        <span aria-current={estado === 'CAPTURANDO' && calcularTotal() <= 0 ? 'step' : undefined}><BoxSelect aria-hidden="true" className="h-3.5 w-3.5" />Capturar cantidades</span>
        <span aria-current={estado === 'CAPTURANDO' && calcularTotal() > 0 ? 'step' : undefined}><CheckCircle2 aria-hidden="true" className="h-3.5 w-3.5" />Confirmar registro</span>
      </nav>

      <div className="flex flex-col gap-6 shrink-0">
        
        {/* Paso 1: Código de Barras Principal */}
        <div className="flex flex-col md:flex-row gap-6">
          <div className="capture-scanner w-full md:w-1/3">
            <label htmlFor="capture-barcode" className="block text-xs font-semibold text-muted-foreground mb-2 ml-1">
              Código de barras
            </label>
            <input 
              id="capture-barcode"
              ref={inputRef}
              type="text" 
              className="w-full h-16 px-4 text-2xl font-mono font-semibold text-foreground bg-background border border-input focus:border-ring focus:ring-2 focus:ring-ring rounded-lg transition-colors outline-none placeholder:text-muted-foreground"
              placeholder="Escanear código..." 
              value={codigo}
              onChange={(e) => setCodigo(e.target.value)}
              onKeyDown={verificarCodigo}
              disabled={estado !== 'ESPERA'}
              autoComplete="off"
            />
            <p className="capture-scanner-hint"><kbd>Enter</kbd> Buscar código <span aria-hidden="true">·</span><kbd>Esc</kbd> Reiniciar</p>
          </div>

          {/* Tarjeta de Información e Identificación del Producto */}
          <div className={`capture-product-summary flex-1 border rounded-xl p-6 flex flex-col justify-center relative overflow-hidden transition-colors ${
            estado === 'ESPERA' ? 'bg-card border-border' :
            estado === 'BUSCANDO' ? 'bg-primary/10 border-primary/40' :
            isConsumo ? 'bg-warning/10 border-warning/40' : 'bg-primary/10 border-primary/40'
          }`}>
            <span className={`text-xs font-semibold   mb-1  ${
              estado === 'ESPERA' ? 'text-muted-foreground' :
              estado === 'BUSCANDO' ? 'text-primary' :
              isConsumo ? 'text-warning' : 'text-primary'
            }`}>
              {estado === 'ESPERA' ? 'ESPERANDO LECTURA DE CÓDIGO...' : 
               estado === 'BUSCANDO' ? 'CONSULTANDO CATÁLOGO...' :
               datosProd?.nombre_suelto ? 'PRODUCTO VINCULADO CORRECTAMENTE' :
               (datosProd?.factor > 1 ? 'CAJA IDENTIFICADA EN SISTEMA' : 'PIEZA / EMPAQUE DETECTADO')}
            </span>
            
            <div className="text-2xl font-semibold text-foreground leading-tight flex items-center flex-wrap gap-3">
              <div className="truncate">
                {estado === 'ESPERA' ? 'Listo para escanear' : estado === 'BUSCANDO' ? 'Buscando tu producto…' :
                 datosProd?.nombre_suelto ? (
                   <CaptureDetails name={datosProd.nombre_suelto} />
                 ) : datosProd?.descripcion_caja}
              </div>
              
              {estado === 'CAPTURANDO' && datosProd?.factor > 1 && !isConsumo && (
                <Button variant="ghost" size="sm" onClick={(event) => {
                  dialogReturnFocusRef.current = event.currentTarget
                  setModalRevincular(true)
                }} className="ml-auto bg-secondary hover:bg-accent text-foreground border border-border font-medium text-xs">
                  <RotateCcw className="w-3 h-3 mr-2" /> Corregir
                </Button>
              )}
            </div>

            {/* Franja Emergente de Vinculación de Pieza Suelta */}
            {mostrarVinculo && (
              <div className="capture-linking mt-4 bg-background p-4 border border-warning/40 rounded-xl">
                <div className="flex-1 flex items-center gap-4">
                    <div className="bg-warning/20 p-2.5 rounded-xl text-warning"><Link2 className="w-6 h-6" /></div>
                    <div className="flex-1">
                        <label htmlFor="capture-loose-barcode" className="text-warning font-semibold text-xs block mb-1">
                          Vincular pieza suelta (opcional)
                        </label>
                        <input id="capture-loose-barcode" type="text"
                            ref={inputVinculoRef}
                            value={codigoSuelto}
                            onChange={(e) => setCodigoSuelto(e.target.value)}
                            onKeyDown={buscarVinculo}
                            className="w-full h-11 px-4 font-mono font-medium border border-warning/50 focus:border-ring focus:ring-2 focus:ring-ring bg-card rounded-xl outline-none text-foreground placeholder:text-muted-foreground transition-all text-sm"
                            placeholder="Escanea la pieza aquí..."
                        />
                    </div>
                </div>
                <Button variant="ghost" onClick={omitirVinculo} className="ml-4 text-xs font-medium text-warning hover:text-warning hover:bg-warning/10 px-4 py-2 rounded-xl border border-warning/30">
                    Es pieza individual
                </Button>
              </div>
            )}
          </div>
        </div>

        {/* Zona Secuencial de Captura de Cantidades */}
        {estado === 'CAPTURANDO' && (
          <div className="capture-quantities workspace-panel grid grid-cols-1 gap-5 rounded-xl border border-border bg-card p-5 md:grid-cols-3">
             
             {/* 1. PZ x Bulto (Factor) */}
             <div className="relative min-w-0">
                <label htmlFor="capture-factor" className="block text-xs font-semibold text-muted-foreground mb-2 text-center">
                  1. PZ x BULTO (FACTOR)
                </label>
                <input 
                  id="capture-factor"
                  type="number" 
                  ref={inputFactorRef}
                  className="w-full h-16 text-center text-3xl font-semibold text-foreground border border-input focus:border-ring focus:ring-2 focus:ring-ring bg-background rounded-lg transition-all outline-none disabled:opacity-50 disabled:bg-background"
                  value={factor}
                  onChange={e => setFactor(e.target.value)}
                  disabled={isConsumo}
                  onFocus={e => e.target.select()}
                  onKeyDown={e => handleKeyDownStep(e, 'factor')}
                />
                
                {/* Botones rápidos de factores conocidos */}
                {!isConsumo && factoresConocidos.length > 0 && (
                  <div className="mt-3 flex flex-wrap gap-2 justify-center animate-in fade-in">
                     <span className="w-full text-xs text-muted-foreground font-medium text-center mb-1">
                       Opciones Conocidas:
                     </span>
                     {factoresConocidos.map((f, idx) => (
                         <button
                           type="button"
                          key={idx}
                          onClick={() => {
                             setFactor(f)
                             setTimeout(() => {
                               inputBultosRef.current?.focus()
                               inputBultosRef.current?.select()
                             }, 100)
                          }}
                          className="px-3 py-1.5 bg-accent hover:bg-muted text-accent-foreground font-semibold text-sm rounded-lg border border-border transition-colors"
                        >
                          {f} pz
                        </button>
                     ))}
                  </div>
                )}
                
                {/* Botón para crear/gestionar variante (si es empaque o se está vinculando) */}
                {(datosProd?.tipo === 'EMPAQUE' || datosProd?.clave_sicar_final) && !isConsumo && (
                  <div className="mt-4 flex items-center justify-center">
                    <button 
                      type="button"
                      onClick={(event) => {
                        dialogReturnFocusRef.current = event.currentTarget
                        setModalGestionVariantes(true);
                        cargarVariantes();
                      }}
                      className="text-xs font-medium text-foreground hover:text-foreground cursor-pointer select-none border border-border hover:bg-accent px-3 py-1.5 rounded-lg transition-all flex items-center gap-2"
                    >
                      <Settings className="w-3.5 h-3.5 text-primary" /> Gestionar presentaciones
                    </button>
                  </div>
                )}
             </div>

             {/* 2. Bultos / Cajas */}
             <div className="relative min-w-0">
                <div className="absolute -left-3 top-1/2 -translate-y-1/2 text-muted-foreground font-semibold text-2xl hidden md:block">×</div>
                <label htmlFor="capture-boxes" className="block text-xs font-semibold text-primary mb-2 text-center">
                  2. BULTOS / CAJAS
                </label>
                <input 
                  id="capture-boxes"
                  type="number" 
                  ref={inputBultosRef}
                  className="w-full h-16 text-center text-3xl font-semibold text-foreground border border-input bg-background rounded-lg focus:border-ring focus:ring-2 focus:ring-ring outline-none transition-all disabled:opacity-50 disabled:cursor-not-allowed"
                  value={bultos}
                  onChange={e => setBultos(e.target.value)}
                  disabled={isConsumo}
                  onFocus={e => e.target.select()}
                  onKeyDown={e => handleKeyDownStep(e, 'bultos')}
                />
             </div>

             {/* 3. Piezas Sueltas */}
             <div className="relative min-w-0">
                <div className="absolute -left-3 top-1/2 -translate-y-1/2 text-muted-foreground font-semibold text-2xl hidden md:block">+</div>
                <label htmlFor="capture-loose-count" className="block text-xs font-semibold text-muted-foreground mb-2 text-center">
                  3. SUELTOS (PZ)
                </label>
                <input 
                  id="capture-loose-count"
                  type="number" 
                  ref={inputExistenciaRef}
                  className={`w-full h-16 text-center text-3xl font-semibold bg-background border rounded-lg outline-none transition-all ${isConsumo ? 'border-warning/50 text-warning focus:border-ring focus:ring-2 focus:ring-ring' : 'border-input text-foreground focus:border-ring focus:ring-2 focus:ring-ring'}`}
                  value={existencia}
                  onChange={e => setExistencia(e.target.value)}
                  onFocus={e => e.target.select()}
                  onKeyDown={e => handleKeyDownStep(e, 'existencia')}
                />
             </div>

             {/* Botón de Confirmación y Switch de Uso Interno */}
             <div className="flex min-w-0 flex-col gap-4 border-t border-border pt-4 md:col-span-3 md:flex-row md:items-center md:justify-between">
                <div className="flex items-center">
                   <label htmlFor="capture-internal-use" className="flex min-h-11 items-center cursor-pointer select-none">
                      <span className="text-xs font-semibold text-muted-foreground hover:text-warning mr-3 transition-colors">
                        ¿ES PARA USO INTERNO?
                      </span>
                      <input 
                        id="capture-internal-use"
                        type="checkbox" 
                        className="h-5 w-5 shrink-0 cursor-pointer accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                        checked={isConsumo} 
                        onChange={e => handleToggleConsumo(e.target.checked)} 
                      />
                   </label>
                </div>
                
                <div className="flex min-w-0 gap-2">
                  <Button variant="outline" aria-label="Reiniciar captura" className="h-14 w-14 shrink-0 rounded-lg" onClick={resetear}>
                    <RotateCcw className="w-6 h-6" />
                  </Button>
                  <Button 
                    className={`min-h-14 min-w-0 flex-1 gap-4 rounded-lg px-4 py-2 text-sm font-semibold transition-colors sm:min-w-60 ${
                      calcularTotal() > 0 
                      ? 'bg-primary text-primary-foreground hover:bg-primary/90'
                      : 'bg-secondary text-muted-foreground cursor-not-allowed shadow-none'
                    }`}
                    disabled={calcularTotal() <= 0 || guardarMutation.isPending}
                    onClick={confirmarGuardar}
                  >
                    {guardarMutation.isPending ? <LoadingState compact label="Guardando…" className="py-0 text-primary-foreground" /> : isConsumo ? 'REGISTRAR USO' : 'CONFIRMAR (Enter)'}
                    <div className="ml-auto flex shrink-0 flex-col items-center leading-none text-inherit">
                      <span className="text-xs font-semibold opacity-80 mb-0.5">TOTAL</span>
                      <span className="font-mono text-2xl">{calcularTotal()}</span>
                    </div>
                  </Button>
                </div>
             </div>

          </div>
        )}
      </div>

      {/* Historial del día */}
      <Card className="workspace-panel border border-border bg-card flex-1 min-h-0 flex flex-col overflow-hidden">
        <div className="capture-history-heading shrink-0">
           <div><h2>Capturas de hoy</h2><p>Revisa los registros y corrige una vinculación si hace falta.</p></div>
           <span className="bg-primary/10 text-primary px-3 py-1 rounded-lg text-xs font-mono font-semibold border border-primary/20">
             {historial?.length || 0} registros
           </span>
        </div>
        <div className="flex-1 overflow-auto p-2">
           <table className="w-full text-left border-collapse">
              <thead className="bg-card sticky top-0 z-10 text-muted-foreground text-xs font-semibold">
                  <tr>
                    <th className="p-4 border-b border-border w-36">CÓDIGO</th>
                    <th className="p-4 border-b border-border">DESCRIPCIÓN</th>
                    <th className="p-4 border-b border-border text-center w-36">USUARIO</th>
                    <th className="p-4 border-b border-border text-center w-28">TIPO USO</th>
                    <th className="p-4 border-b border-border text-center w-28">CANTIDAD TOTAL</th>
                    <th className="p-4 border-b border-border text-right w-24">ACCIONES</th>
                 </tr>
              </thead>
              <tbody className="divide-y divide-border">
                 {loadingHistorial ? (
                   <tr><td colSpan="6"><LoadingState compact label="Cargando historial…" className="py-12" /></td></tr>
                 ) : historial?.length === 0 ? (
                   <tr><td colSpan="6" className="text-center py-12 text-muted-foreground font-medium text-xs">Sin registros hoy</td></tr>
                 ) : (
                   historial?.map((h) => {
                     const isExportado = Number(h.exportado) === 1
                     return (
                     <tr key={h.id} className={`transition-colors ${isExportado ? 'bg-background text-muted-foreground opacity-75' : 'hover:bg-accent'}`}>
                       <td className={`p-4 font-mono font-semibold text-xs ${isExportado ? 'text-muted-foreground' : 'text-foreground'}`}>{h.codigo}</td>
                       <td className={`p-4 font-semibold text-sm ${isExportado ? 'text-muted-foreground' : 'text-foreground'}`}>
                         {h.descripcion_cache || h.descripcion_actual}
                       </td>
                       <td className="p-4 text-center text-xs font-medium text-primary">
                         {h.capturista || 'Sistema'}
                       </td>
                       <td className="p-4 text-center">
                         <span className={`px-2 py-0.5 rounded-md text-xs   font-semibold border ${h.tipo_uso === 'CONSUMO' ? 'bg-warning/10 text-warning border-warning/20' : 'bg-primary/10 text-primary border-primary/20'}`}>
                           {h.tipo_uso}
                         </span>
                       </td>
                       <td className={`p-4 text-center font-semibold text-lg ${isExportado ? 'text-muted-foreground' : 'text-foreground'}`}>
                         {h.total_unidades !== undefined ? h.total_unidades : ((parseFloat(h.cantidad_bultos) * parseFloat(h.factor)) + parseFloat(h.existencia))}
                       </td>
                       <td className="p-4 text-right space-x-1">
                          <Button variant="ghost" size="icon" className="h-8 w-8 text-warning hover:text-warning hover:bg-warning/20" title="Corregir Vínculo" onClick={(event) => abrirModalRevincular(h, event.currentTarget)}>
                           <Link2 className="w-4 h-4" />
                         </Button>
                         <Button variant="ghost" size="icon" className="h-8 w-8 text-destructive hover:text-destructive hover:bg-destructive/20" title="Eliminar Registro" onClick={() => eliminarHistorial(h.id)}>
                           <Trash2 className="w-4 h-4" />
                         </Button>
                       </td>
                     </tr>
                   )})
                 )}
              </tbody>
           </table>
        </div>
      </Card>

      {/* Modal Revincular */}
      <Dialog open={modalRevincular} onOpenChange={(open) => {
        setModalRevincular(open)
        if (!open) {
          setHistorialSeleccionado(null)
          setRevinculoProducto(null)
        }
      }}>
        <DialogContent
          className="max-w-md overflow-hidden border-border bg-card p-0"
          onCloseAutoFocus={(event) => {
            event.preventDefault()
            dialogReturnFocusRef.current?.focus()
          }}
          showCloseButton={false}
        >
            <div className="p-6 border-b border-border bg-secondary flex justify-between items-start">
              <DialogHeader>
              <DialogTitle className="font-semibold text-xl text-foreground flex items-center gap-2">
                <RotateCcw className="w-5 h-5 text-warning" /> Corregir Vinculación
              </DialogTitle>
              <DialogDescription className="sr-only">Escanea la pieza correcta y confirma su factor.</DialogDescription>
              </DialogHeader>
              <button type="button" aria-label="Cerrar corrección de vinculación" onClick={() => { setModalRevincular(false); setHistorialSeleccionado(null); setRevinculoProducto(null); }} className="text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                <X className="w-5 h-5" />
              </button>
            </div>
            
            <div className="p-6 space-y-6">
              {!revinculoProducto ? (
                <form onSubmit={handleRevincular}>
                  <label htmlFor="relink-barcode" className="block text-xs font-semibold text-muted-foreground mb-2">
                    Escanear pieza correcta
                  </label>
                  <input id="relink-barcode" type="text" autoFocus value={revinculoCodigo} onChange={e => setRevinculoCodigo(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Escape') {
                        e.stopPropagation()
                        setModalRevincular(false)
                        setHistorialSeleccionado(null)
                        setRevinculoProducto(null)
                      }
                    }}
                    className="w-full px-4 py-3 bg-background border border-border rounded-xl text-foreground font-mono focus:border-ring outline-none focus:ring-1 focus:ring-ring"
                    placeholder="Código de la pieza suelta..." />
                  <div className="flex gap-3 mt-4">
                    <Button type="button" variant="outline" className="flex-1 rounded-xl bg-secondary border-border text-foreground hover:bg-accent font-medium" onClick={() => { setModalRevincular(false); setHistorialSeleccionado(null); setRevinculoProducto(null); }}>Cancelar</Button>
                    <Button type="submit" className="flex-1 bg-warning/10 hover:bg-warning/10 text-foreground font-medium rounded-xl">Verificar</Button>
                  </div>
                </form>
              ) : (
                <div className="space-y-6 animate-in slide-in-from-right-4">
                  <div className="bg-success/10 border border-success/20 p-4 rounded-xl">
                    <p className="text-xs text-success font-medium mb-1">Producto detectado</p>
                    <p className="font-semibold text-foreground">{revinculoProducto.descripcion_caja}</p>
                  </div>
                  <div>
                    <label htmlFor="relink-factor" className="block text-xs font-semibold text-muted-foreground mb-2">
                      ¿Cuántas piezas trae la caja? (Factor)
                    </label>
                    <input id="relink-factor" type="number" autoFocus value={revinculoFactor} onChange={e => setRevinculoFactor(e.target.value)}
                      className="w-full px-4 py-3 bg-background border border-border rounded-xl text-foreground font-semibold text-xl text-center focus:border-ring outline-none"
                      min="1" />
                  </div>

                  <div className="flex gap-3 mt-4">
                    <Button variant="outline" className="flex-1 rounded-xl bg-secondary border-border" onClick={() => setRevinculoProducto(null)}>Atrás</Button>
                    <Button className="flex-1 rounded-xl bg-warning/10 hover:bg-warning/10 text-foreground font-medium" onClick={confirmarRevincular}>Confirmar</Button>
                  </div>
                </div>
              )}
            </div>
        </DialogContent>
      </Dialog>

      {/* Modal Múltiples Opciones */}
      <Dialog open={modalMultiples} onOpenChange={(open) => {
        setModalMultiples(open)
        if (!open) resetear()
      }}>
        <DialogContent
          className="max-w-2xl overflow-hidden border-border bg-card p-0"
          onCloseAutoFocus={(event) => {
            event.preventDefault()
            dialogReturnFocusRef.current?.focus()
          }}
          showCloseButton={false}
        >
            <div className="p-6 border-b border-border bg-secondary flex justify-between items-start">
              <DialogHeader>
                  <DialogTitle className="font-semibold text-xl text-foreground flex items-center gap-2">
                    <BoxSelect className="w-5 h-5 text-primary" /> Múltiples Presentaciones Encontradas
                  </DialogTitle>
                  <DialogDescription className="text-xs text-muted-foreground mt-1">
                      El código escaneado pertenece a {opcionesMultiples.length} presentaciones diferentes. Selecciona la correcta:
                  </DialogDescription>
              </DialogHeader>
              <button type="button" aria-label="Cerrar selección de presentación" onClick={() => {
                  setModalMultiples(false)
                  resetear()
              }} className="text-muted-foreground hover:text-foreground">
                <X className="w-5 h-5" />
              </button>
            </div>
            
            <div className="p-6 max-h-[60vh] overflow-y-auto">
               <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {opcionesMultiples.map((opcion, idx) => (
                      <button
                          type="button"
                          key={idx} 
                          onClick={() => {
                              setModalMultiples(false)
                              iniciarProcesoSecuencial(opcion, codigo.trim())
                          }}
                          className="border border-border bg-secondary hover:bg-primary/30 hover:border-primary/50 p-4 rounded-xl text-left transition-all flex flex-col justify-between focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                          <div>
                              <span className={`text-xs font-semibold   px-2 py-0.5 rounded-md mb-2 inline-block ${
                                  opcion.tipo === 'EMPAQUE' ? 'bg-success/10 text-success border border-success/20' : 'bg-secondary text-foreground'
                              }`}>
                                  {opcion.tipo}
                              </span>
                              <h4 className="font-semibold text-foreground text-sm leading-snug mb-1">{opcion.nombre_corto || opcion.descripcion_caja}</h4>
                              <p className="font-mono text-xs text-muted-foreground">SICAR: {opcion.clave_sicar}</p>
                          </div>
                          <div className="mt-3 flex justify-between items-end">
                              <div>
                                  <span className="text-xs font-medium text-muted-foreground block">Factor</span>
                                  <span className="font-semibold text-lg text-primary">{opcion.factor} pz</span>
                              </div>
                              <ArrowRight className="w-5 h-5 text-muted-foreground" />
                          </div>
                      </button>
                  ))}
               </div>
            </div>
        </DialogContent>
      </Dialog>

      {/* Modal Gestionar Variantes (CRUD) */}
      <Dialog open={modalGestionVariantes} onOpenChange={(open) => {
        if (open) setModalGestionVariantes(true)
        else void cerrarModalGestion()
      }}>
        <DialogContent
          className="max-w-lg overflow-hidden border-border bg-card p-0"
          onCloseAutoFocus={(event) => {
            event.preventDefault()
            dialogReturnFocusRef.current?.focus()
          }}
          showCloseButton={false}
        >
            <div className="p-6 border-b border-border bg-secondary flex justify-between items-start">
              <DialogHeader>
              <DialogTitle className="font-semibold text-xl text-foreground flex items-center gap-2">
                <Settings className="w-5 h-5 text-primary" /> Gestionar Variantes
              </DialogTitle>
              <DialogDescription className="sr-only">Selecciona, elimina o agrega variantes de presentación.</DialogDescription>
              </DialogHeader>
              <button type="button" aria-label="Cerrar gestión de variantes" onClick={cerrarModalGestion} className="text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                <X className="w-5 h-5" />
              </button>
            </div>
            
            <div className="p-6">
               <h4 className="text-xs font-semibold text-muted-foreground mb-3">TUS VARIANTES ACTUALES</h4>
               {variantesLista.length === 0 ? (
                  <EmptyState title="Sin variantes" description="No has creado variantes para este código." className="min-h-24 py-4" />
               ) : (
                  <div className="space-y-2 mb-6 max-h-[30vh] overflow-y-auto">
                     {variantesLista.map(v => (
                        <div key={v.id} className="flex justify-between items-center bg-background p-3 rounded-xl border border-border">
                           <button type="button" className="flex-1 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" onClick={() => {
                               // Si le dan click al texto, que actue como seleccionar
                               const fakeMatch = {
                                   clave_sicar: datosProd.clave_sicar_final || datosProd.clave_sicar || codigo.trim(),
                                   clave_sicar_final: datosProd.clave_sicar_final,
                                   descripcion_caja: `CAJA: ${datosProd.descripcion_caja || ''} ➔ Variante: ${v.nombre}`,
                                   factor: v.factor,
                                   tipo: 'EMPAQUE',
                                   modo_preferido: datosProd.modo_preferido || 'VENTA'
                               };
                               iniciarProcesoSecuencial(fakeMatch, datosProd.codigo_leido || codigo.trim());
                               setModalGestionVariantes(false);
                           }}>
                              <span className="text-sm font-medium text-foreground hover:text-primary transition-colors">{v.nombre || 'Sin nombre'}</span>
                              <span className="ml-2 text-xs text-muted-foreground">({v.factor} pz)</span>
                           </button>
                           <div className="flex gap-2">
                               <button type="button" onClick={() => {
                                   // Boton seleccionar explicito
                                   const fakeMatch = {
                                       clave_sicar: datosProd.clave_sicar_final || datosProd.clave_sicar || codigo.trim(),
                                       clave_sicar_final: datosProd.clave_sicar_final,
                                       descripcion_caja: `CAJA: ${datosProd.descripcion_caja || ''} ➔ Variante: ${v.nombre}`,
                                       factor: v.factor,
                                       tipo: 'EMPAQUE',
                                       modo_preferido: datosProd.modo_preferido || 'VENTA'
                                   };
                                   iniciarProcesoSecuencial(fakeMatch, datosProd.codigo_leido || codigo.trim());
                                   setModalGestionVariantes(false);
                               }} className="text-primary hover:text-primary bg-primary/10 hover:bg-primary/20 px-2 py-1 rounded-md text-xs font-medium transition-colors">
                                  Seleccionar
                               </button>
                               <button type="button" onClick={() => eliminarVariante(v.id)} className="text-destructive hover:text-destructive bg-destructive/10 hover:bg-destructive/20 px-2 py-1 rounded-md text-xs font-medium transition-colors">
                                  Eliminar
                               </button>
                           </div>
                        </div>
                     ))}
                  </div>
               )}

               <div className="border-t border-border pt-6">
                  <h4 className="text-xs font-semibold text-primary mb-3">+ AÑADIR NUEVA VARIANTE</h4>
                  <div className="flex gap-3 items-end">
                     <div className="flex-1">
                         <label htmlFor="variant-name" className="block text-xs font-semibold text-muted-foreground mb-1">
                           Nombre (ej. Delgado 50)
                        </label>
                         <input id="variant-name" type="text"
                           value={nuevaVariante.nombre} onChange={e => setNuevaVariante({...nuevaVariante, nombre: e.target.value})}
                           className="w-full px-3 py-2 bg-background border border-border rounded-lg text-sm text-foreground focus:border-ring outline-none"
                           placeholder="Nombre..."
                        />
                     </div>
                     <div className="w-24">
                         <label htmlFor="variant-factor" className="block text-xs font-semibold text-muted-foreground mb-1">
                           Factor
                        </label>
                         <input id="variant-factor" type="number"
                           value={nuevaVariante.factor} onChange={e => setNuevaVariante({...nuevaVariante, factor: e.target.value})}
                           className="w-full px-3 py-2 bg-background border border-border rounded-lg text-sm text-center text-foreground focus:border-ring outline-none"
                           min="1"
                        />
                     </div>
                     <Button className="bg-primary hover:bg-primary/90 text-primary-foreground rounded-lg h-9 font-medium px-4" onClick={guardarNuevaVariante}>
                        Guardar
                     </Button>
                  </div>
               </div>
            </div>
        </DialogContent>
      </Dialog>

    </div>
  )
}
