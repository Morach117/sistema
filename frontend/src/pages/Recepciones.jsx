import { useEffect, useMemo, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useDebounce } from 'use-debounce'
import { Link } from 'react-router-dom'
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ClipboardCheck,
  Copy,
  FileSearch,
  FileSpreadsheet,
  Loader2,
  PackageOpen,
  Save,
  Search,
  Trash2,
  TrendingUp,
  Upload,
  Waypoints,
  X,
} from 'lucide-react'
import Swal from 'sweetalert2'
import api from '@/lib/api'
import { readSession } from '@/auth/session'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import EmptyState from '@/components/ui/EmptyState'
import LoadingState from '@/components/ui/LoadingState'
import {
  calculateCost,
  calculatePresentation,
  calculatePresentationCost,
  capturedPieceCost,
  displayNumber,
  invoicePhysicalDifference,
  priceComparison,
  validateReceptionItems,
} from '@/features/recepciones/receptionCalculations'
import { useReceptionEditor } from '@/features/recepciones/useReceptionEditor'
import CreatePriceNoticeDialog from '@/features/precios/CreatePriceNoticeDialog'
import '@/styles/recepciones.css'

const PROVIDERS = [
  { value: 'custom', label: 'Manual' },
  { value: 'paola', label: 'Paola / Operadora' },
  { value: 'tony', label: 'Tony' },
  { value: 'optivosa', label: 'Optivosa' },
  { value: 'sindesc', label: 'Sin descuentos' },
]

const DISCOUNT_PERCENT = 5

function automaticDiscountAnnouncement(provider) {
  if (provider === 'paola') return `Descuento automático: Paola aplica ${DISCOUNT_PERCENT}% a todos los artículos.`
  if (provider === 'tony') return 'Descuento automático: Tony se detecta artículo por artículo desde el XML.'
  if (provider === 'optivosa' || provider === 'sindesc') return 'Descuento automático: este proveedor no aplica descuento.'
  return `Descuento automático: ${DISCOUNT_PERCENT}% de descuento · Sin IVA`
}

const formatMoney = (value) => Number(value || 0).toLocaleString('es-MX', {
  style: 'currency',
  currency: 'MXN',
  minimumFractionDigits: 2,
})

const formatDate = (value) => {
  if (!value) return 'Sin fecha'
  const parsed = new Date(String(value).replace(' ', 'T'))
  return Number.isNaN(parsed.getTime()) ? String(value) : parsed.toLocaleDateString('es-MX')
}

const normalizedProductName = (value) => String(value || '')
  .normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '')
  .toUpperCase()
  .replace(/[^A-Z0-9]+/g, ' ')
  .trim()

function catalogDescriptionMatches(receiptDescription, catalogDescription) {
  const normalizedReceiptDescription = normalizedProductName(receiptDescription)
  const catalogName = normalizedProductName(catalogDescription)
  return Boolean(normalizedReceiptDescription && catalogName && normalizedReceiptDescription === catalogName)
}

function downloadResponse(response, fallbackName) {
  const disposition = response.headers?.['content-disposition'] || ''
  const filenameMatch = disposition.match(/filename="?([^";]+)"?/i)
  const blobUrl = URL.createObjectURL(response.data)
  const link = document.createElement('a')
  link.href = blobUrl
  link.download = filenameMatch?.[1] || fallbackName
  document.body.appendChild(link)
  link.click()
  link.remove()
  URL.revokeObjectURL(blobUrl)
}

async function copyCode(code) {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(code)
    return
  }
  const input = document.createElement('textarea')
  input.value = code
  input.setAttribute('readonly', '')
  input.style.position = 'fixed'
  input.style.opacity = '0'
  document.body.appendChild(input)
  input.select()
  const copied = document.execCommand('copy')
  input.remove()
  if (!copied) throw new Error('No se pudo copiar el código.')
}

function BranchCatalogLookup({ code, supplierCode, name, itemId, isReceptionAdmin, onSelectCode, disabled }) {
  const [search, setSearch] = useState('')
  const [debouncedSearch] = useDebounce(search.trim(), 450)
  const normalizedCode = ['FALTANTE', 'DEVOLUCION'].includes(String(code || '').trim().toUpperCase()) ? '' : String(code || '').trim()
  const automaticLookup = useMemo(() => ({ code: normalizedCode, supplierCode: String(supplierCode || '').trim(), name: String(name || '').trim() }), [normalizedCode, supplierCode, name])
  const [debouncedAutomaticLookup] = useDebounce(automaticLookup, 450)
  const lookup = debouncedSearch
    ? { code: debouncedSearch, supplierCode: debouncedSearch, name: debouncedSearch }
    : debouncedAutomaticLookup
  const canQuery = Boolean(lookup.code || lookup.supplierCode || lookup.name.length >= 3)
  const [copyMessage, setCopyMessage] = useState('')
  const branchCatalog = useQuery({
    queryKey: ['catalogo-sucursales-recepcion', lookup],
    enabled: canQuery,
    staleTime: 60_000,
    retry: false,
    queryFn: async () => {
      const response = await api.get('/api/catalogo-sucursales/recepcion', { params: lookup })
      return Array.isArray(response.data?.data?.entries) ? response.data.data.entries : []
    },
  })
  const entries = branchCatalog.data || []
  const queryMessage = !canQuery
    ? 'Escribe un código o al menos tres caracteres del nombre.'
    : branchCatalog.isError
      ? (branchCatalog.error?.response?.data?.error || 'No se pudo consultar las sucursales conectadas.')
      : branchCatalog.isSuccess && entries.length === 0
        ? 'No hay coincidencias en las sucursales conectadas.'
        : ''

  const copyBarcode = async (entry) => {
    onSelectCode?.(entry.codigoBarras)
    try {
      await copyCode(entry.codigoBarras)
      setCopyMessage(`Código de ${entry.sucursal} copiado y colocado en SICAR.`)
    } catch {
      setCopyMessage(`Código de ${entry.sucursal} colocado en SICAR; no se pudo copiar al portapapeles.`)
    }
  }

  return (
    <section aria-label="Códigos en sucursales conectadas">
      <details className="reception-secondary-details" open={entries.length > 0 || branchCatalog.isError}>
        <summary className="flex min-h-10 cursor-pointer items-center gap-2 text-sm text-muted-foreground">
          <Waypoints aria-hidden="true" className="h-4 w-4" /> Sucursales conectadas
          <ChevronDown aria-hidden="true" className="ml-auto h-4 w-4" />
        </summary>
      <label htmlFor={`branch-search-${itemId}`} className="mt-2 block text-xs font-semibold text-muted-foreground">Buscar en sucursales</label>
      <input
        id={`branch-search-${itemId}`}
        type="search"
        value={search}
        maxLength={120}
        onChange={(event) => { setSearch(event.target.value); setCopyMessage('') }}
        placeholder="Código de proveedor, barras o nombre"
        className="mt-1 min-h-10 w-full rounded-lg border border-input bg-background px-2 text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      />
      <p className="mt-1 text-xs text-muted-foreground">{search ? 'Elige la coincidencia que corresponda al artículo.' : 'Consulta automática por clave, código de proveedor y nombre.'}</p>
      <div className="flex items-center justify-end gap-2">
        {branchCatalog.isFetching
          ? <Loader2 aria-label="Consultando sucursales" className="h-4 w-4 animate-spin text-muted-foreground" />
          : canQuery && <Button type="button" size="sm" variant="outline" onClick={() => branchCatalog.refetch()} className="h-8 px-2 text-xs font-semibold">Actualizar</Button>}
      </div>
      {entries.length > 0 && (
        <div className="mt-2 space-y-1.5">
          {entries.map((entry) => (
            <div key={`${entry.sucursalId}-${entry.claveSicar || ''}-${entry.codigoBarras}`} className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border/70 px-2 py-1.5">
              <div className="min-w-0">
                <span className="text-xs font-medium text-muted-foreground">{entry.sucursal}</span>
                {entry.descripcion && <p className="text-xs text-foreground">{entry.descripcion}</p>}
              </div>
              <div className="flex items-center gap-1.5">
                {isReceptionAdmin && Number.isFinite(Number(entry.precioVenta)) && <span className="text-xs font-semibold text-success dark:text-success">{formatMoney(entry.precioVenta)}</span>}
                <Button type="button" size="sm" variant="secondary" disabled={disabled} onClick={() => copyBarcode(entry)} className="h-8 gap-1.5 px-2 font-mono text-xs font-semibold" aria-label={`Copiar y usar código ${entry.codigoBarras} de ${entry.sucursal}`}>
                  <Copy aria-hidden="true" className="h-3.5 w-3.5" /> {entry.codigoBarras}
                </Button>
              </div>
            </div>
          ))}
        </div>
      )}
      {queryMessage && <p role="status" className={`mt-2 text-xs font-medium ${branchCatalog.isError ? 'text-destructive' : 'text-muted-foreground'}`}>{queryMessage}</p>}
      {copyMessage && <p role="status" className="mt-2 text-xs font-medium text-muted-foreground">{copyMessage}</p>}
      </details>
    </section>
  )
}

function SicarInput({ item, editor, disabled }) {
  const value = editor.getDraftField(item.id, 'clave_final', item.clave_final || item.clave_sicar || '')
  const sicarInput = useMemo(() => ({ value }), [value])
  const [debouncedSicarInput] = useDebounce(sicarInput, 600)
  const debouncedValue = debouncedSicarInput.value
  const normalizedSicar = String(debouncedValue || '').trim()
  const [description, setDescription] = useState('')
  const [validating, setValidating] = useState(false)
  const [sicarStatus, setSicarStatus] = useState('pending')

  useEffect(() => {
    if (!normalizedSicar || normalizedSicar === 'FALTANTE' || normalizedSicar === 'DEVOLUCION') {
      setDescription('')
      setSicarStatus('pending')
      setValidating(false)
      return undefined
    }
    let alive = true
    setValidating(true)
    api.get('/api/recepciones/catalogo-exacto', { params: { code: normalizedSicar } })
      .then((response) => {
        if (!alive) return
        const result = response.data?.data
        const codeMatches = result && [result.clave_sicar, result.codigo_barras]
          .some((code) => String(code || '').toUpperCase() === normalizedSicar.toUpperCase())
        const matches = codeMatches && catalogDescriptionMatches(item.desc || item.descripcion_original, result?.descripcion)
        if (matches) {
          setSicarStatus('confirmed')
          setDescription(result.descripcion)
        } else if (result?.descripcion) {
          setSicarStatus('belongs')
          setDescription(`El código ${normalizedSicar} pertenece a: ${result.descripcion}`)
        } else {
          setSicarStatus('not-found')
          setDescription('No encontramos este código en el catálogo')
        }
      })
      .catch(() => {
        if (!alive) return
        setSicarStatus('unavailable')
        setDescription('Código guardado; vuelve a verificar cuando el catálogo esté disponible')
      })
      .finally(() => { if (alive) setValidating(false) })
    return () => { alive = false }
  }, [debouncedSicarInput, item.desc, item.descripcion_original, normalizedSicar])

  return (
    <div className="space-y-1">
      <div className="flex min-h-10 items-center overflow-hidden rounded-lg border border-border bg-background">
        <label htmlFor={`sicar-${item.id}`} className="sr-only">SICAR de artículo {item.desc}</label>
        <input
          id={`sicar-${item.id}`}
          type="text"
          value={value}
          disabled={disabled}
          placeholder="Clave SICAR"
          onChange={(event) => {
            setSicarStatus('pending')
            setDescription('')
            editor.setDraftField(item.id, 'clave_final', event.target.value)
            editor.saveField(item.id, 'clave_final', event.target.value)
          }}
          onBlur={(event) => editor.saveField(item.id, 'clave_final', event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault()
              editor.saveField(item.id, 'clave_final', event.currentTarget.value)
            }
          }}
          className="min-w-0 flex-1 bg-transparent px-3 py-2 font-mono text-xs font-medium outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-60"
        />
        {validating && <Loader2 aria-hidden="true" className="mr-3 h-4 w-4 animate-spin text-muted-foreground" />}
        {value && !validating && !disabled && (
          <button
            type="button"
            aria-label="Limpiar clave SICAR"
            onClick={() => {
              editor.setDraftField(item.id, 'clave_final', '')
              editor.saveField(item.id, 'clave_final', '')
            }}
            className="mr-1 inline-flex min-h-9 min-w-9 items-center justify-center rounded-md text-muted-foreground hover:bg-destructive/10 hover:text-destructive focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <X aria-hidden="true" className="h-4 w-4" />
          </button>
        )}
      </div>
      <p aria-live="polite" className={`text-xs font-medium ${sicarStatus === 'confirmed' ? 'text-success dark:text-success' : sicarStatus === 'belongs' ? 'text-warning dark:text-warning' : 'text-muted-foreground'}`}>
        {sicarStatus === 'confirmed'
          ? `SICAR confirmado${description ? ` · ${description}` : ''}`
          : sicarStatus === 'belongs'
            ? description
            : sicarStatus === 'unavailable'
              ? `Validación SICAR pendiente${description ? ` · ${description}` : ''}`
              : `SICAR pendiente${description ? ` · ${description}` : ''}`}
      </p>
    </div>
  )
}

function captureLayout(width) {
  if (width >= 560) return { name: 'matrix', count: 2 }
  return { name: 'stack', count: 1 }
}

function CaptureZoneGrid({ description, zones = 4, children }) {
  const gridRef = useRef(null)
  const [layout, setLayout] = useState(() => captureLayout(0, zones))

  useEffect(() => {
    const grid = gridRef.current
    if (!grid) return undefined
    const updateWidth = (width) => setLayout(captureLayout(width, zones))
    updateWidth(grid.getBoundingClientRect().width)
    if (typeof ResizeObserver !== 'function') return undefined
    const observer = new ResizeObserver((entries) => {
      const entry = entries.find((candidate) => candidate.target === grid)
      if (entry) updateWidth(entry.contentRect.width)
    })
    observer.observe(grid)
    return () => observer.disconnect()
  }, [zones])

  return (
    <div
      ref={gridRef}
      role="group"
      aria-label={`${zones === 4 ? 'Cuatro' : 'Tres'} zonas de captura de ${description}`}
      data-capture-layout={layout.name}
      className="reception-capture-grid grid gap-5 p-4 sm:p-5"
      style={{ gridTemplateColumns: `repeat(${layout.count}, minmax(0, 1fr))` }}
    >
      {children}
    </div>
  )
}

function PreviewSummary({ entry }) {
  const classification = {
    nuevo: 'Nuevo',
    'actualiza-pendiente': 'Actualiza pendiente',
    'folio-finalizado': 'Folio finalizado',
  }[entry.clasificacion] || entry.clasificacion
  const summary = entry.resumen || {}
  const amount = summary.cajas > 0
    ? `${displayNumber(summary.cajas)} cajas`
    : `${displayNumber(summary.piezas)} piezas`

  return (
    <li className={`rounded-xl border p-3 ${entry.puedeGuardar ? 'border-border bg-secondary/40' : 'border-destructive/40 bg-destructive/10'}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-mono text-sm font-semibold">{entry.folio}</span>
        <span className="rounded-full border border-border px-2 py-1 text-xs font-semibold">{classification}</span>
      </div>
      <p className="mt-2 text-xs font-medium text-muted-foreground">
        {summary.productos || 0} {summary.productos === 1 ? 'artículo' : 'artículos'} · {amount} · {formatMoney(summary.costoTotal)}
      </p>
      {entry.issues?.length > 0 && (
        <p className="mt-1 text-xs font-medium text-destructive">{entry.issues.length} incidencias detectadas</p>
      )}
    </li>
  )
}

export default function Recepciones() {
  const queryClient = useQueryClient()
  const sessionUser = readSession()?.user
  const isReceptionAdmin = sessionUser?.rol === 'admin'
  const canManageNotes = isReceptionAdmin
  const [selectedRemision, setSelectedRemision] = useState(null)
  const [selectedProvider, setSelectedProvider] = useState('custom')
  const [includePhysical, setIncludePhysical] = useState(false)
  const [invoiceOptionsExpanded, setInvoiceOptionsExpanded] = useState(false)
  const [showUploadModal, setShowUploadModal] = useState(false)
  const [uploadFiles, setUploadFiles] = useState([])
  const [uploadPreview, setUploadPreview] = useState(null)
  const [noteTarget, setNoteTarget] = useState('factura')
  const [noteText, setNoteText] = useState('')
  const [showAllIssues, setShowAllIssues] = useState(false)
  const [receptionSearch, setReceptionSearch] = useState('')
  const [articleSearch, setArticleSearch] = useState('')
  const [priceNoticeItem, setPriceNoticeItem] = useState(null)
  const editor = useReceptionEditor(selectedRemision)

  const { data: remisiones = [], isLoading: loadingList } = useQuery({
    queryKey: ['recepciones_list'],
    queryFn: async () => (await api.get('/api/recepciones')).data.data || [],
    refetchInterval: 10_000,
  })

  const { data: remisionDetails, isLoading: loadingDetails } = useQuery({
    queryKey: ['recepciones_detail', selectedRemision],
    queryFn: async () => (await api.get(`/api/recepciones/${selectedRemision}`)).data,
    enabled: Boolean(selectedRemision),
  })

  const { data: noteDetails } = useQuery({
    queryKey: ['active_reception_notes', selectedRemision],
    queryFn: async () => (await api.get(`/api/historial-recepciones/${selectedRemision}`)).data,
    enabled: Boolean(selectedRemision && canManageNotes),
  })

  useEffect(() => {
    const provider = String(remisionDetails?.proveedor || '').toUpperCase()
    if (!provider) return
    if (provider.includes('PAOLA') || provider.includes('OPERADORA')) setSelectedProvider('paola')
    else if (provider.includes('TONY')) setSelectedProvider('tony')
    else if (provider.includes('OPTIVOSA')) setSelectedProvider('optivosa')
    else if (provider.includes('SINDESC')) setSelectedProvider('sindesc')
    else setSelectedProvider('custom')
  }, [remisionDetails?.proveedor])

  useEffect(() => {
    setInvoiceOptionsExpanded(false)
    setIncludePhysical(false)
    setNoteTarget('factura')
    setNoteText('')
    setArticleSearch('')
    setShowAllIssues(false)
  }, [selectedRemision])

  const remisionCode = remisionDetails?.datos ? Object.keys(remisionDetails.datos)[0] : null
  const persistedItems = useMemo(
    () => (remisionCode ? remisionDetails?.datos?.[remisionCode] || [] : []),
    [remisionCode, remisionDetails?.datos],
  )
  const items = useMemo(() => persistedItems.map((item) => ({
    ...item,
    proveedor: remisionDetails?.proveedor,
    cantidad: editor.getDraftField(item.id, 'cantidad', item.cant ?? item.cantidad ?? 0),
    cant: editor.getDraftField(item.id, 'cantidad', item.cant ?? item.cantidad ?? 0),
    costo_unitario: editor.getDraftField(item.id, 'costo_unitario', capturedPieceCost(item)),
    clave_final: editor.getDraftField(item.id, 'clave_final', item.clave_final || item.clave_sicar || ''),
    existencia_lapiz: editor.getDraftField(item.id, 'existencia_lapiz', item.existencia_lapiz ?? 0),
    es_paquete: editor.getDraftField(item.id, 'es_paquete', item.es_paquete ?? 0),
    piezas_por_paquete: editor.getDraftField(item.id, 'piezas_por_paquete', item.piezas_por_paquete ?? 1),
    // Legacy manual overrides are intentionally ignored: this capture uses only provider/XML discount rules.
    aplica_descuento_manual: null,
    revision_pendiente: editor.getDraftField(item.id, 'revision_pendiente', item.revision_pendiente ?? 0),
  })), [editor, persistedItems, remisionDetails?.proveedor])
  const finalised = remisionDetails?.estado === 'FINALIZADO'
  const automaticDiscountLabel = automaticDiscountAnnouncement(selectedProvider)
  const issues = useMemo(() => validateReceptionItems(items), [items])
  const blockingIssues = issues.filter((issue) => issue.severity === 'error')
  const reviewIssues = issues.filter((issue) => issue.severity !== 'error')
  const visibleRemisiones = remisiones.filter((row) => normalizedProductName(`${row.numero_remision} ${row.proveedor || ''}`).includes(normalizedProductName(receptionSearch)))
  const visibleItems = items.filter((item) => normalizedProductName(`${item.desc} ${item.cod_prov || ''} ${item.clave_final || item.clave_sicar || ''}`).includes(normalizedProductName(articleSearch)))
  const validationBlocksFinalize = blockingIssues.length > 0
  const deleteMutation = useMutation({
    mutationFn: (id) => api.delete(`/api/recepciones/item/${id}`),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['recepciones_detail', selectedRemision] }),
    onError: (error) => Swal.fire('Error', error.response?.data?.error || 'Fallo al eliminar', 'error'),
  })
  const rectificationMutation = useMutation({
    mutationFn: (id) => api.post('/api/recepciones/enviar-a-rectificar', { id_item: id }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['recepciones_detail', selectedRemision] })
      queryClient.invalidateQueries({ queryKey: ['recepciones_list'] })
    },
    onError: (error) => Swal.fire('Error', error.response?.data?.error || 'No se pudo mandar el artículo a contar', 'error'),
  })
  const finalizeMutation = useMutation({
    mutationFn: (numeroRemision) => api.post('/api/recepciones/finalizar', { remision_id: numeroRemision }),
    onSuccess: () => {
      Swal.fire('Finalizado', 'La orden fue cerrada exitosamente.', 'success')
      setSelectedRemision(null)
      queryClient.invalidateQueries({ queryKey: ['recepciones_list'] })
    },
    onError: (error) => Swal.fire('Error', error.response?.data?.error || 'Fallo al finalizar', 'error'),
  })
  const previewMutation = useMutation({
    mutationFn: async () => {
      const formData = new FormData()
      uploadFiles.forEach((file) => formData.append('archivo_factura', file))
      return api.post('/api/recepciones/preview-upload', formData, { headers: { 'Content-Type': 'multipart/form-data' } })
    },
    onSuccess: (response) => setUploadPreview(response.data),
    onError: (error) => Swal.fire('Error', error.response?.data?.error || 'No se pudo generar la vista previa', 'error'),
  })
  const uploadMutation = useMutation({
    mutationFn: async () => {
      const formData = new FormData()
      uploadFiles.forEach((file) => formData.append('archivo_factura', file))
      return api.post('/api/recepciones/upload', formData, { headers: { 'Content-Type': 'multipart/form-data' } })
    },
    onSuccess: (response) => {
      Swal.fire('Procesado', response.data.mensaje || 'Archivos procesados', 'success')
      setShowUploadModal(false)
      setUploadFiles([])
      setUploadPreview(null)
      queryClient.invalidateQueries({ queryKey: ['recepciones_list'] })
      if (response.data.id_remision) {
        const importedRemision = String(response.data.id_remision) === String(selectedRemision)
          ? selectedRemision
          : response.data.id_remision
        queryClient.invalidateQueries({ queryKey: ['recepciones_detail', importedRemision] })
        queryClient.invalidateQueries({ queryKey: ['active_reception_notes', importedRemision] })
        setSelectedRemision(importedRemision)
      }
    },
    onError: (error) => Swal.fire('Error', error.response?.data?.error || 'Fallo al subir', 'error'),
  })
  const noteMutation = useMutation({
    mutationFn: () => api.post(`/api/historial-recepciones/${selectedRemision}/notas`, {
      nota: noteText,
      item_id: noteTarget === 'factura' ? null : Number(noteTarget),
    }),
    onSuccess: () => {
      setNoteText('')
      queryClient.invalidateQueries({ queryKey: ['active_reception_notes', selectedRemision] })
    },
    onError: (error) => Swal.fire('Error', error.response?.data?.error || 'No se pudo guardar la nota', 'error'),
  })

  const saveOnEnter = (event, itemId, field) => {
    if (event.key !== 'Enter') return
    event.preventDefault()
    editor.saveField(itemId, field, event.currentTarget.value)
  }

  const updateField = (itemId, field, value) => {
    editor.setDraftField(itemId, field, value)
    editor.saveField(itemId, field, value)
  }

  const waitForSavedEdits = async (actionLabel) => {
    try {
      await editor.flushAndWait()
      return true
    } catch {
      await Swal.fire({
        title: 'Cambios sin guardar',
        text: `No se puede ${actionLabel} porque una operación de la recepción no se completó. Reinténtala y vuelve a continuar.`,
        icon: 'error',
      })
      return false
    }
  }

  const handleDelete = async (id, description) => {
    const result = await Swal.fire({
      title: '¿Eliminar ítem?',
      text: `${description}\n\nSe borrará permanentemente de la BD.`,
      icon: 'warning',
      showCancelButton: true,
      confirmButtonText: 'Sí, eliminar',
      cancelButtonText: 'Cancelar',
    })
    if (!result.isConfirmed) return
    editor.runTrackedOperation(`delete:${id}`, () => deleteMutation.mutateAsync(id)).catch(() => undefined)
  }

  const handleSendToCount = async (id, description) => {
    const result = await Swal.fire({
      title: '¿Mandar a contar?',
      text: `${description}\n\nAparecerá en Rectificación y re-conteo hasta que se acepte su corrección.`,
      icon: 'question',
      showCancelButton: true,
      confirmButtonText: 'Sí, mandar a contar',
      cancelButtonText: 'Cancelar',
    })
    if (!result.isConfirmed) return
    editor.runTrackedOperation(`rectify:${id}`, () => rectificationMutation.mutateAsync(id)).catch(() => undefined)
  }

  const handleFinalize = async () => {
    if (validationBlocksFinalize) return
    const result = await Swal.fire({
      title: '¿Cerrar Inventario?',
      text: 'Una vez finalizado no se podrá editar.',
      icon: 'warning',
      showCancelButton: true,
      confirmButtonText: 'Sí, finalizar',
      cancelButtonText: 'Cancelar',
    })
    if (result.isConfirmed && await waitForSavedEdits('finalizar la recepción')) finalizeMutation.mutate(remisionCode)
  }

  const handleExport = async () => {
    if (!await waitForSavedEdits('generar el Excel')) return
    try {
      const response = await api.post('/api/recepciones/generar_excel', {
        remision_id: remisionCode,
        incluir_fisico: includePhysical,
      }, { responseType: 'blob' })
      downloadResponse(response, `Carga_Sicar_${remisionCode}.xls`)
    } catch (error) {
      Swal.fire('Error', error.response?.data?.error || 'No se pudo generar el archivo', 'error')
    }
  }

  const handleUpload = async () => {
    if (!await waitForSavedEdits('importar o reimportar archivos')) return
    uploadMutation.mutate()
  }

  const handleProviderChange = (provider) => {
    const previous = selectedProvider
    setSelectedProvider(provider)
    editor.runTrackedOperation('provider', () => api.post('/api/recepciones/asignar_proveedor', {
      id_remision: selectedRemision,
      proveedor: provider,
    }))
      .then(() => queryClient.invalidateQueries({ queryKey: ['recepciones_detail', selectedRemision] }))
      .catch((error) => {
        setSelectedProvider(previous)
        Swal.fire('Error', error.response?.data?.error || 'No se pudo cambiar el proveedor', 'error')
      })
  }

  return (
    <>
    <Dialog
      open={showUploadModal}
      onOpenChange={(open) => {
        setShowUploadModal(open)
        if (!open) {
          setUploadFiles([])
          setUploadPreview(null)
        }
      }}
    >
      <div className="page-workspace reception-page mx-auto min-h-full max-w-screen-2xl space-y-6 pb-10">
        <header className="workspace-header">
          <div>
            <p className="workspace-eyebrow">Mercancía que llega</p>
            <h1 className="workspace-title">Recepciones</h1>
            <p className="workspace-description">De la factura al inventario. Revisa lo que llegó y prepara la carga a SICAR.</p>
          </div>
          <div className="flex flex-wrap gap-2">
          <Button asChild variant="outline" className="min-h-11 gap-2"><Link to="/avisos-precios"><TrendingUp aria-hidden="true" className="h-4 w-4" />Ver avisos de precios</Link></Button>
          {isReceptionAdmin && (
            <DialogTrigger asChild>
              <Button className="min-h-11 gap-2 font-semibold">
                <Upload aria-hidden="true" className="h-4 w-4" /> Subir XML / CSV
              </Button>
            </DialogTrigger>
          )}
          </div>
        </header>

        <ol aria-label="Pasos de recepción" className="reception-steps">
          {[
            ['Elegir factura', 'Abre una factura o importa un archivo'],
            ['Revisar artículos', 'Confirma códigos, cantidades y costos'],
            ['Finalizar', 'Prepara la recepción para SICAR'],
          ].map(([step, description], index) => (
            <li key={step} className={(selectedRemision && index === 0) || (finalised && index === 1) ? 'reception-step-complete' : ''} aria-current={(finalised ? index === 2 : selectedRemision ? index === 1 : index === 0) ? 'step' : undefined}>
              <span aria-hidden="true">{(selectedRemision && index === 0) || (finalised && index === 1) ? <CheckCircle2 className="h-4 w-4" /> : index + 1}</span><div><strong>{step}</strong><small>{description}</small></div>
            </li>
          ))}
        </ol>

        <div className="flex min-w-0 flex-col gap-6 xl:flex-row">
        <aside aria-label="Facturas disponibles" className="reception-invoice-sidebar flex w-full shrink-0 flex-col gap-3 xl:w-64">
          <div className="flex items-center justify-between gap-3">
            <h2 className="font-semibold">Facturas</h2>
            <span className="text-sm tabular-nums text-muted-foreground">{remisiones.length}</span>
          </div>
          <label className="reception-search">
            <Search aria-hidden="true" className="h-4 w-4 shrink-0 text-muted-foreground" />
            <input type="search" aria-label="Buscar recepción" placeholder="Folio o proveedor" value={receptionSearch} onChange={(event) => setReceptionSearch(event.target.value)} />
          </label>

          <div className="reception-invoice-list custom-scrollbar flex gap-3 overflow-x-auto pb-2 xl:flex-1 xl:flex-col xl:overflow-y-auto">
            {loadingList ? (
              <LoadingState compact label="Cargando recepciones…" />
            ) : remisiones.length === 0 ? (
              <EmptyState icon={CheckCircle2} title="Todo al día" className="min-h-40" />
            ) : visibleRemisiones.length === 0 ? (
              <p className="py-5 text-sm text-muted-foreground">No hay facturas con esa búsqueda.</p>
            ) : visibleRemisiones.map((row) => (
              <button
                type="button"
                key={row.id}
                aria-pressed={selectedRemision === row.id}
                onClick={() => setSelectedRemision(row.id)}
                className={`reception-invoice-option min-w-60 rounded-xl border p-4 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring xl:min-w-0 ${
                  selectedRemision === row.id ? 'border-primary bg-primary/10' : 'border-border bg-card hover:bg-accent'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <h3 className="truncate font-semibold">{row.numero_remision}</h3>
                  {row.estado === 'FINALIZADO' && <CheckCircle2 aria-label="Finalizada" className="h-4 w-4 shrink-0 text-success dark:text-success" />}
                </div>
                <p className="mt-1 truncate text-sm text-muted-foreground">{row.proveedor || 'Proveedor manual'}</p>
                <p className="mt-3 text-xs text-muted-foreground">{formatDate(row.fecha_carga)} · {row.items} artículos</p>
              </button>
            ))}
          </div>
        </aside>

        <section className="min-w-0 flex-1">
          {!selectedRemision ? (
            <Card className="workspace-hero reception-start flex min-h-96 flex-col items-center justify-center px-6 text-center">
              <span className="reception-start-icon"><PackageOpen aria-hidden="true" className="h-8 w-8" /></span>
              <h2 className="text-xl font-semibold">Elige una factura para empezar</h2>
              <p className="mt-2 max-w-sm text-sm leading-relaxed text-muted-foreground">Abre una factura de la lista para revisar sus artículos.{isReceptionAdmin ? ' También puedes subir un XML o CSV.' : ''}</p>
              {visibleRemisiones.length > 0 && <Button type="button" variant="outline" className="mt-5" onClick={() => setSelectedRemision(visibleRemisiones[0].id)}>Abrir primera factura</Button>}
            </Card>
          ) : loadingDetails ? (
            <LoadingState label="Cargando detalle de recepción…" className="min-h-96" />
          ) : remisionDetails?.datos ? (
            <div className="space-y-4">
              <Card className="workspace-hero reception-order-card border-border bg-card p-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="workspace-eyebrow">Factura seleccionada</p>
                    <h2 className="mt-1 text-2xl font-semibold tracking-tight">Orden #{remisionCode}</h2>
                    <p className="mt-1 text-sm text-muted-foreground">{items.length} artículos · {finalised ? 'Recepción finalizada' : 'Los cambios se guardan automáticamente'}</p>
                  </div>
                  {finalised && <span className="inline-flex items-center gap-2 rounded-full bg-success/10 px-3 py-2 text-sm font-medium text-success dark:text-success"><CheckCircle2 aria-hidden="true" className="h-4 w-4" /> Finalizada</span>}
                </div>
                {isReceptionAdmin && <div className="mt-5 flex flex-wrap items-end gap-x-5 gap-y-3 border-t border-border pt-4">
                    <div className="min-w-44 flex-1">
                      <label htmlFor="reception-provider" className="mb-2 block text-sm font-medium text-muted-foreground">Proveedor</label>
                      <select
                        id="reception-provider"
                        value={selectedProvider}
                        disabled={finalised || editor.hasPending}
                        onChange={(event) => handleProviderChange(event.target.value)}
                        className="min-h-11 w-full rounded-lg border border-input bg-background px-3 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
                      >
                        {PROVIDERS.map((provider) => <option key={provider.value} value={provider.value}>{provider.label}</option>)}
                      </select>
                    </div>
                    <div aria-label={automaticDiscountLabel} className="min-w-44 flex-[2] py-2">
                      <span className="block text-xs font-medium text-muted-foreground">Regla de costo</span>
                      <span className="mt-1 block text-sm font-medium">{automaticDiscountLabel.replace('Descuento automático: ', '')}</span>
                    </div>
                  </div>}
                {editor.saveState !== 'idle' && (
                  <p role="status" aria-label="Estado de guardado" aria-live="polite" className={`mt-3 flex items-center gap-2 text-xs font-medium ${editor.saveState === 'error' ? 'text-destructive' : editor.saveState === 'saved' ? 'text-success dark:text-success' : 'text-muted-foreground'}`}>
                    {editor.saveState === 'saving' ? <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" /> : editor.saveState === 'saved' ? <CheckCircle2 aria-hidden="true" className="h-4 w-4" /> : <AlertCircle aria-hidden="true" className="h-4 w-4" />}
                    {editor.saveState === 'saving' ? 'Guardando cambios…' : editor.saveState === 'saved' ? 'Cambios guardados' : 'No se pudieron guardar los cambios'}
                  </p>
                )}
              </Card>

              {isReceptionAdmin && <section aria-label="Revisión antes de finalizar" className={`rounded-xl border px-5 py-4 ${blockingIssues.length ? 'border-destructive/40 bg-destructive/5' : 'border-border bg-card'}`}>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                  {blockingIssues.length ? <AlertCircle aria-hidden="true" className="h-5 w-5 text-destructive" /> : <CheckCircle2 aria-hidden="true" className="h-5 w-5 text-success" />}
                    <div>
                      <h2 className="font-semibold">{blockingIssues.length ? 'Corrige estos datos para finalizar' : 'Listo para finalizar'}</h2>
                      {blockingIssues.length > 0 && <p className="mt-1 text-sm text-muted-foreground">{blockingIssues.length} {blockingIssues.length === 1 ? 'dato necesita atención' : 'datos necesitan atención'}</p>}
                    </div>
                  </div>
                  {blockingIssues.length > 3 && (
                    <Button type="button" variant="outline" size="sm" className="min-h-9" onClick={() => setShowAllIssues((current) => !current)}>
                      {showAllIssues ? 'Ocultar detalles' : `Ver los ${blockingIssues.length} problemas`}
                    </Button>
                  )}
                </div>
                {blockingIssues.length === 0 ? (
                  <p className="mt-2 text-sm text-muted-foreground">{reviewIssues.length ? `${reviewIssues.length} detalles opcionales para revisar. Puedes finalizar la recepción.` : 'Todos los datos necesarios están completos.'}</p>
                ) : (
                  <ul className="mt-3 space-y-1.5 text-sm">
                    {(showAllIssues ? blockingIssues : blockingIssues.slice(0, 3)).map((issue) => <li key={`${issue.itemId}-${issue.code}`}>{issue.message}</li>)}
                  </ul>
                )}
              </section>}

              <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
                <h2 className="font-semibold">Artículos <span className="ml-2 text-sm font-normal tabular-nums text-muted-foreground">{articleSearch ? `${visibleItems.length} de ${items.length}` : items.length}</span></h2>
                <label className="reception-search w-full sm:max-w-xs">
                  <Search aria-hidden="true" className="h-4 w-4 shrink-0 text-muted-foreground" />
                  <input type="search" aria-label="Buscar artículo en recepción" placeholder="Producto o código" value={articleSearch} onChange={(event) => setArticleSearch(event.target.value)} />
                </label>
              </div>
              <div className="space-y-5">
                {visibleItems.length === 0 && <EmptyState icon={Search} title="No hay artículos con esa búsqueda" description="Busca por nombre, código del proveedor o clave SICAR." />}
                {visibleItems.map((item) => {
                  let presentation
                  let difference
                  try {
                    presentation = calculatePresentation({ cantidad: item.cantidad, esPaquete: item.es_paquete, piezasPorPaquete: item.piezas_por_paquete })
                    difference = invoicePhysicalDifference(item)
                  } catch {
                    presentation = null
                    difference = null
                  }
                  const cost = isReceptionAdmin ? calculateCost(item, { proveedor: remisionDetails.proveedor, porcentaje: DISCOUNT_PERCENT }) : null
                  const presentationCost = isReceptionAdmin && presentation ? calculatePresentationCost(item, cost.costoFinal) : null
                  const rejected = Number(item.revision_pendiente) === 2
                  const missing = String(item.clave_final || item.clave_sicar || '').trim().toUpperCase() === 'FALTANTE'
                  const discountLabel = isReceptionAdmin
                    ? (cost.descuento.aplica
                      ? `Descuento automático ${displayNumber(cost.descuento.porcentaje)}%: ${cost.descuento.origen === 'xml' ? 'según XML' : 'según proveedor'}`
                      : `Sin descuento automático: ${cost.descuento.origen === 'xml' ? 'XML sin descuento' : 'proveedor sin descuento'}`)
                    : ''
                  const ivaLabel = isReceptionAdmin
                    ? (cost.iva.yaIncluido
                      ? `IVA incluido ${displayNumber(cost.iva.porcentaje * 100)}%`
                      : cost.iva.aplicado
                        ? `IVA ${displayNumber(cost.iva.porcentaje * 100)}% agregado`
                        : 'Sin IVA')
                    : ''
                  const comparison = isReceptionAdmin ? priceComparison({
                    ...item,
                    precioVenta: item.precio_venta_sistema ?? item.precioVenta,
                  }, presentationCost?.costoPresentacion ?? cost.costoFinal) : null
                  const unit = presentation?.esPaquete ? 'cajas' : 'piezas'
                  const differenceSign = difference?.diferencia > 0 ? '+' : ''
                  return (
                    <article key={item.id} aria-label={`Captura de ${item.desc}`} className={`overflow-hidden rounded-xl border ${rejected ? 'border-destructive/40 bg-destructive/5' : missing ? 'border-warning/40 bg-warning/5' : 'border-border bg-card'}`}>
                      <div className="flex items-center justify-between gap-3 border-b border-border px-4 py-4 sm:px-5">
                        <div className="min-w-0">
                          <h3 className="line-clamp-2 text-base font-semibold leading-snug" title={item.desc}>{item.desc}</h3>
                          <p className="mt-1 text-xs text-muted-foreground">Código del proveedor: <span className="font-mono">{item.cod_prov || 'sin código'}</span></p>
                        </div>
                        <div className="flex shrink-0 items-center gap-2">
                          {rejected && <span className="rounded-full bg-destructive/10 px-3 py-1.5 text-xs font-semibold text-destructive">En rectificación</span>}
                          {missing && !rejected && <span className="rounded-full bg-warning/15 px-3 py-1.5 text-xs font-semibold text-warning dark:text-warning">Faltante</span>}
                          {isReceptionAdmin && !finalised && !rejected && <Button type="button" variant="outline" aria-label={`Mandar a contar ${item.desc}`} disabled={editor.hasPending || rectificationMutation.isPending} onClick={() => handleSendToCount(item.id, item.desc)} className="reception-count-action min-h-11 gap-2 font-medium"><ClipboardCheck aria-hidden="true" className="h-4 w-4 shrink-0" /><span>Mandar a contar</span></Button>}
                          {isReceptionAdmin && !finalised && <Button type="button" size="icon" variant="ghost" aria-label={`Eliminar ${item.desc}`} disabled={editor.hasPending} onClick={() => handleDelete(item.id, item.desc)} className="min-h-11 min-w-11 text-muted-foreground hover:text-destructive disabled:opacity-40"><Trash2 aria-hidden="true" className="h-4 w-4" /></Button>}
                        </div>
                      </div>
                      <CaptureZoneGrid description={item.desc} zones={isReceptionAdmin ? 4 : 3}>
                        <section role="group" aria-label={`Factura de ${item.desc}`} className="reception-invoice min-w-0 space-y-3">
                          <h4 className="text-sm font-semibold">En factura</h4>
                          <label className="block text-xs font-semibold text-muted-foreground">
                            Cantidad en piezas
                            <input
                              aria-label={`FACTURA ${item.desc}`}
                              type="number"
                              value={item.cantidad}
                              disabled={finalised}
                              onChange={(event) => editor.setDraftField(item.id, 'cantidad', event.target.value)}
                              onBlur={(event) => editor.saveField(item.id, 'cantidad', event.target.value)}
                              onKeyDown={(event) => saveOnEnter(event, item.id, 'cantidad')}
                              className="mt-1 min-h-11 w-full rounded-lg border border-input bg-background px-2 text-center text-xl font-semibold text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
                            />
                          </label>
                        </section>

                        <section role="group" aria-label={`Producto y SICAR de ${item.desc}`} className="reception-product min-w-0 space-y-3">
                          <div className="reception-product-columns">
                          <div className="min-w-0 space-y-2">
                            <h4 className="text-sm font-semibold">Clave SICAR</h4>
                            <SicarInput item={item} editor={editor} disabled={finalised} />
                          </div>
                          <BranchCatalogLookup
                            code={item.clave_final || item.clave_sicar || item.cod_prov}
                            supplierCode={item.cod_prov}
                            name={item.desc}
                            itemId={item.id}
                            isReceptionAdmin={isReceptionAdmin}
                            disabled={finalised}
                            onSelectCode={(selectedCode) => {
                              editor.setDraftField(item.id, 'clave_final', selectedCode)
                              editor.saveField(item.id, 'clave_final', selectedCode)
                            }}
                          />
                          </div>
                        </section>

                        <section role="group" aria-label={`Físico y caja de ${item.desc}`} className="reception-physical min-w-0 space-y-3">
                          <h4 className="text-sm font-semibold">Lo que llegó</h4>
                          <label className="block text-xs font-semibold text-muted-foreground">
                            Conteo físico en {unit}
                            <input
                              aria-label={`FÍSICO ${item.desc}`}
                              type="number"
                              value={item.existencia_lapiz}
                              disabled={finalised}
                              onChange={(event) => editor.setDraftField(item.id, 'existencia_lapiz', event.target.value)}
                              onBlur={(event) => editor.saveField(item.id, 'existencia_lapiz', event.target.value)}
                              onKeyDown={(event) => saveOnEnter(event, item.id, 'existencia_lapiz')}
                              className="mt-1 min-h-11 w-full rounded-lg border border-input bg-background px-2 text-center text-xl font-semibold text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
                            />
                          </label>
                          <div className="grid grid-cols-[auto_minmax(0,1fr)] items-end gap-4">
                          <label className="flex min-h-11 items-center gap-2 text-sm font-medium">
                            <input type="checkbox" aria-label={`Es caja ${item.desc}`} checked={Boolean(Number(item.es_paquete))} disabled={finalised} onChange={(event) => updateField(item.id, 'es_paquete', event.target.checked ? 1 : 0)} className="h-4 w-4 accent-primary" />
                            Es caja
                          </label>
                          {Boolean(Number(item.es_paquete)) && <label className="block text-xs font-semibold text-muted-foreground">
                            Piezas por caja
                            <input aria-label={`Piezas por caja ${item.desc}`} type="number" min="1" value={item.piezas_por_paquete} disabled={finalised || !Number(item.es_paquete)} onChange={(event) => editor.setDraftField(item.id, 'piezas_por_paquete', event.target.value)} onBlur={(event) => updateField(item.id, 'piezas_por_paquete', event.target.value)} className="mt-1 min-h-11 w-full rounded-lg border border-input bg-background px-2 text-center text-foreground disabled:opacity-50" />
                          </label>}
                          </div>
                          {presentation ? (
                            <div className={`rounded-lg px-3 py-2.5 ${difference.diferencia === 0 ? 'bg-success/5' : 'bg-warning/10'}`}>
                              {presentation.esPaquete && <p className="text-sm font-medium">{displayNumber(presentation.cantidadFacturada)} piezas ÷ {displayNumber(presentation.piezasPorPaquete)} = {displayNumber(presentation.cantidadPresentacion)} cajas</p>}
                              <p className="mt-1 text-xs leading-relaxed text-muted-foreground">Factura {displayNumber(presentation.cantidadPresentacion)} {unit} · Físico {displayNumber(difference.fisico)} · Diferencia {differenceSign}{displayNumber(difference.diferencia)} {unit}</p>
                            </div>
                          ) : <p className="text-xs font-medium text-destructive">La configuración de caja no es válida.</p>}
                        </section>

                        {isReceptionAdmin && <section role="group" aria-label={`Decisión y precios de ${item.desc}`} className="reception-prices min-w-0 space-y-3">
                          <Button type="button" variant="outline" disabled={editor.hasPending} onClick={() => setPriceNoticeItem(item)} aria-label={`Avisar aumento de precio de ${item.desc}`} className="min-h-11 w-full gap-2 text-sm"><TrendingUp aria-hidden="true" className="h-4 w-4 shrink-0" />Avisar aumento de precio</Button>
                          <div className="reception-costs grid grid-cols-2 items-end gap-3">
                            <label className="block text-xs font-semibold text-muted-foreground">
                              Costo capturado por pieza
                              <input
                                aria-label={`COSTO FINAL ${item.desc}`}
                                type="number"
                                step="0.01"
                                value={item.costo_unitario}
                                disabled={finalised}
                                onChange={(event) => editor.setDraftField(item.id, 'costo_unitario', event.target.value)}
                                onBlur={(event) => editor.saveField(item.id, 'costo_unitario', event.target.value)}
                                onKeyDown={(event) => saveOnEnter(event, item.id, 'costo_unitario')}
                                className="mt-1 min-h-11 w-full rounded-lg border border-input bg-background px-2 text-center text-base font-semibold text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
                              />
                            </label>
                            <div className="rounded-lg bg-primary/5 px-4 py-3">
                              <p className="text-base font-semibold tabular-nums text-primary">Costo neto por {presentationCost?.unidad || 'pieza'} {presentationCost ? formatMoney(presentationCost.costoPresentacion) : '—'}</p>
                              {presentation?.esPaquete && <p className="mt-1 text-xs leading-relaxed text-muted-foreground">Capturado: {formatMoney(cost.costoBase)} × {displayNumber(presentation.piezasPorPaquete)} piezas = {formatMoney(calculatePresentationCost(item, cost.costoBase).costoPresentacion)} por caja</p>}
                              <p className="mt-1 text-xs leading-relaxed text-muted-foreground"><span>{ivaLabel}</span>{cost.descuento.aplica ? ` · −${displayNumber(cost.descuento.porcentaje)}%` : ''}</p>
                            </div>
                          </div>
                          {presentation?.esPaquete && Number(item.costo_es_por_pieza) !== 1 && <p className="text-xs text-muted-foreground">El costo anterior de la caja se muestra convertido a costo por pieza. Verifícalo si la captura original ya era por pieza.</p>}
                          <details className="reception-secondary-details">
                            <summary className="flex min-h-10 cursor-pointer items-center justify-between gap-2 text-sm text-muted-foreground">Ver precios de referencia<ChevronDown aria-hidden="true" className="h-4 w-4" /></summary>
                            <p className="mb-3 text-xs text-muted-foreground">{discountLabel}</p>
                          <dl className="reception-price-references grid grid-cols-2 gap-x-5 gap-y-3 text-xs">
                            <div>
                              <dt className="font-semibold text-muted-foreground">Precio compra</dt>
                              <dd className="mt-1 text-sm font-semibold">{formatMoney(comparison.compra)}</dd>
                            </div>
                            <div>
                              <dt className="font-semibold text-primary dark:text-primary">Sugerido 20%</dt>
                              <dd className="mt-1 text-sm font-semibold text-primary dark:text-primary">{formatMoney(comparison.sugerido20)}</dd>
                            </div>
                            <div>
                              <dt className="font-semibold text-success dark:text-success">Sugerido 30%</dt>
                              <dd className="mt-1 text-sm font-semibold text-success dark:text-success">{formatMoney(comparison.sugerido30)}</dd>
                            </div>
                            <div>
                              <dt className="font-semibold text-warning dark:text-warning">Precio venta actual</dt>
                              <dd className="mt-1 text-sm font-semibold text-warning dark:text-warning">{formatMoney(comparison.ventaActual)}</dd>
                            </div>
                          </dl>
                          <p className={`mt-4 text-sm font-medium ${comparison.gananciaActual >= 0 ? 'text-success dark:text-success' : 'text-destructive'}`}>
                            Ganancia real {formatMoney(comparison.gananciaActual)} · {displayNumber(comparison.margenActual)}%
                          </p>
                          </details>
                        </section>}
                      </CaptureZoneGrid>
                    </article>
                  )
                })}
              </div>

              {isReceptionAdmin && !finalised && (
                <Card className="reception-actions flex flex-wrap items-center justify-between gap-4 border-border bg-card p-5 shadow-none">
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                    <Button variant="outline" className="min-h-11 gap-2 font-semibold" disabled={editor.hasPending} onClick={handleExport}>
                      <FileSpreadsheet aria-hidden="true" className="h-4 w-4" /> Exportar Excel
                    </Button>
                    <label className="flex min-h-11 items-center gap-2 text-sm text-muted-foreground">
                      <input type="checkbox" checked={includePhysical} onChange={(event) => setIncludePhysical(event.target.checked)} className="h-4 w-4 accent-primary" />
                      Incluir conteo físico
                    </label>
                  </div>
                  <Button className="min-h-11 gap-2 font-semibold" disabled={editor.hasPending || finalizeMutation.isPending || validationBlocksFinalize} onClick={handleFinalize}>
                    <CheckCircle2 aria-hidden="true" className="h-4 w-4" /> Finalizar recepción
                  </Button>
                </Card>
              )}

              {canManageNotes && (
                <Card className="border-border bg-card p-4">
                  <Button
                    type="button"
                    variant="ghost"
                    aria-expanded={invoiceOptionsExpanded}
                    aria-controls="invoice-note-options"
                    aria-label="Más opciones de factura"
                    className="min-h-11 w-full justify-start gap-2 font-semibold"
                    onClick={() => setInvoiceOptionsExpanded((current) => !current)}
                  >
                    <Save aria-hidden="true" className="h-5 w-5 text-primary" />
                    Más opciones de factura
                    {noteDetails?.notas?.length > 0 && <span className="ml-auto text-xs text-muted-foreground">{noteDetails.notas.length} notas</span>}
                  </Button>
                  {invoiceOptionsExpanded && (
                    <div id="invoice-note-options">
                      <div className="mt-3 grid gap-3 md:grid-cols-[12rem_1fr_auto] md:items-end">
                        <label className="text-xs font-semibold text-muted-foreground">
                          Nota para
                          <select value={noteTarget} onChange={(event) => setNoteTarget(event.target.value)} className="mt-1 min-h-11 w-full rounded-lg border border-input bg-background px-3 text-foreground">
                            <option value="factura">Factura completa</option>
                            {items.map((item) => <option key={item.id} value={item.id}>{item.desc}</option>)}
                          </select>
                        </label>
                        <label className="text-xs font-semibold text-muted-foreground">
                          Nota
                          <input value={noteText} onChange={(event) => setNoteText(event.target.value)} placeholder="Escribe una observación verificable" className="mt-1 min-h-11 w-full rounded-lg border border-input bg-background px-3 text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" />
                        </label>
                        <Button type="button" className="min-h-11 font-semibold" disabled={!noteText.trim() || noteMutation.isPending || editor.hasPending} onClick={() => noteMutation.mutate()}>
                          Guardar nota
                        </Button>
                      </div>
                      {noteDetails?.notas?.length > 0 && (
                        <ul className="mt-4 space-y-2">
                          {noteDetails.notas.slice(0, 5).map((note) => (
                            <li key={note.id} className="rounded-lg border border-border bg-secondary/30 p-3 text-xs font-medium">
                              {note.nota} <span className="text-muted-foreground">· {note.usuario}</span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}
                </Card>
              )}
            </div>
          ) : (
            <EmptyState icon={AlertCircle} title="No se pudo cargar la recepción" />
          )}
        </section>
        </div>
      </div>

      <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto bg-card p-6" showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>Cargar XML / CSV</DialogTitle>
          <DialogDescription>Primero revisa folios, clasificación, artículos, costo e incidencias; después confirma la importación.</DialogDescription>
        </DialogHeader>
        <form
          className="mt-5 space-y-5"
          onSubmit={(event) => {
            event.preventDefault()
            if (uploadFiles.length === 0) {
              Swal.fire({ icon: 'error', title: 'Selecciona al menos un archivo' })
              return
            }
            previewMutation.mutate()
          }}
        >
          <label htmlFor="reception-upload" className="block text-sm font-semibold">
            Archivos XML o CSV
          </label>
          <input
            id="reception-upload"
            type="file"
            multiple
            accept=".xml,.csv"
            onChange={(event) => {
              setUploadFiles(Array.from(event.target.files || []))
              setUploadPreview(null)
            }}
            className="w-full rounded-xl border border-dashed border-border bg-background px-4 py-6 text-sm font-medium file:mr-4 file:rounded-lg file:border-0 file:bg-primary file:px-4 file:py-2 file:font-medium file:text-primary-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />

          {uploadPreview?.preview?.length > 0 && (
            <section aria-label="Vista previa de archivos">
              <div className="mb-3 flex items-center gap-2">
                <FileSearch aria-hidden="true" className="h-5 w-5 text-primary" />
                <h3 className="font-semibold">Vista previa</h3>
              </div>
              <ul className="space-y-2">{uploadPreview.preview.map((entry) => <PreviewSummary key={`${entry.folio}-${entry.clasificacion}`} entry={entry} />)}</ul>
            </section>
          )}

          <DialogFooter className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <Button type="button" variant="outline" className="min-h-11" onClick={() => setShowUploadModal(false)}>Cancelar</Button>
            <Button type="submit" variant="secondary" className="min-h-11 gap-2 font-semibold" disabled={uploadFiles.length === 0 || previewMutation.isPending}>
              {previewMutation.isPending ? <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" /> : <FileSearch aria-hidden="true" className="h-4 w-4" />}
              Revisar archivos
            </Button>
            <Button type="button" className="min-h-11 gap-2 font-semibold" disabled={!uploadPreview?.puedeGuardar || uploadMutation.isPending || editor.hasPending} onClick={handleUpload}>
              {uploadMutation.isPending ? <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" /> : <Upload aria-hidden="true" className="h-4 w-4" />}
              Importar {uploadFiles.length} {uploadFiles.length === 1 ? 'archivo' : 'archivos'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
    {priceNoticeItem && <CreatePriceNoticeDialog key={priceNoticeItem.id} item={priceNoticeItem} onClose={() => setPriceNoticeItem(null)} />}
    </>
  )
}
