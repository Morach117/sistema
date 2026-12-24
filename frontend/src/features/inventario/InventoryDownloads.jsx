import { useEffect, useState } from 'react'
import { Check, Clock, Download, Eye, EyeOff, Files, History, PackageCheck, Pencil, RotateCcw, Search, X } from 'lucide-react'
import api from '@/lib/api'
import { Button } from '@/components/ui/button'
import { formatInventoryDateTime, inventoryError, inventoryField, inventoryProductMatchRank, normalizeSearchText, quantity } from './inventoryUtils'
import useInventoryPrivacy from './useInventoryPrivacy'

const VISIBLE_ROWS = 30
const ORIGIN_LABELS = {
  validado: 'Validado',
  cero_completado: 'Cero completado',
  letra_aprobada: 'Letra aprobada',
}

function ProductTimestamps({ item }) {
  const countedAt = formatInventoryDateTime(item.contado_en)
  const verifiedAt = formatInventoryDateTime(item.verificado_en)
  return (
    <div className="inventory-export-timestamps">
      <span>
        <Clock aria-hidden="true" className="h-3.5 w-3.5" />
        <strong>Contado:</strong> {countedAt || 'Sin registro'}{item.empleado ? ` (${item.empleado})` : ''}
      </span>
      <span>
        <Check aria-hidden="true" className="h-3.5 w-3.5" />
        <strong>Verificado:</strong> {verifiedAt || 'Sin registro de hora'}{item.verificado_por ? ` (${item.verificado_por})` : ''}
      </span>
    </div>
  )
}

export default function InventoryDownloads({ summary, onDownload, downloading, disabled, onAction, onChanged }) {
  const exports = summary.exportacion || { nuevos: 0, total: 0 }
  const inventoryId = summary?.inventario?.id
  const closed = summary?.inventario?.estado === 'cerrado'
  const { hidden: hideAmounts, toggle: toggleHideAmounts } = useInventoryPrivacy()
  const [previewType, setPreviewType] = useState(null)
  const [previewData, setPreviewData] = useState(null)
  const [previewLoading, setPreviewLoading] = useState(false)
  const [previewError, setPreviewError] = useState(null)
  const [search, setSearch] = useState('')
  const [originFilter, setOriginFilter] = useState('todos')
  const [visible, setVisible] = useState(VISIBLE_ROWS)
  const [reloadTick, setReloadTick] = useState(0)
  const [editingItemId, setEditingItemId] = useState(null)
  const [draftQuantity, setDraftQuantity] = useState('')
  const [savingEdit, setSavingEdit] = useState(false)
  const [editError, setEditError] = useState(null)
  const [historyData, setHistoryData] = useState(null)
  const [historyLoading, setHistoryLoading] = useState(false)
  const [historyError, setHistoryError] = useState(null)
  const [expandedBatchId, setExpandedBatchId] = useState(null)
  const [batchSearch, setBatchSearch] = useState('')
  const [batchVisible, setBatchVisible] = useState(VISIBLE_ROWS)
  const [downloadingBatchId, setDownloadingBatchId] = useState(null)
  const [batchDownloadError, setBatchDownloadError] = useState(null)

  useEffect(() => {
    if (!inventoryId) {
      setHistoryData(null)
      setHistoryError(null)
      setHistoryLoading(false)
      return undefined
    }
    let active = true
    const controller = new AbortController()
    setHistoryLoading(true)
    setHistoryError(null)
    api.get(`/api/inventario/${inventoryId}/exportar/historial`, {
      signal: controller.signal,
    }).then((response) => {
      if (!active) return
      setHistoryData(response.data.data)
    }).catch((failure) => {
      if (!active || failure.code === 'ERR_CANCELED') return
      setHistoryError(failure)
    }).finally(() => {
      if (active) setHistoryLoading(false)
    })
    return () => { active = false; controller.abort() }
  }, [inventoryId, exports.nuevos, exports.total, downloading, reloadTick])

  useEffect(() => {
    if (!previewType || !inventoryId) {
      setPreviewData(null)
      setPreviewError(null)
      setPreviewLoading(false)
      return undefined
    }
    let active = true
    const controller = new AbortController()
    setPreviewLoading(true)
    setPreviewError(null)
    api.get(`/api/inventario/${inventoryId}/exportar/previa`, {
      params: { tipo: previewType },
      signal: controller.signal,
    }).then((response) => {
      if (!active) return
      setPreviewData(response.data.data)
    }).catch((failure) => {
      if (!active || failure.code === 'ERR_CANCELED') return
      setPreviewError(failure)
      setPreviewData(null)
    }).finally(() => {
      if (active) setPreviewLoading(false)
    })
    return () => { active = false; controller.abort() }
  }, [previewType, inventoryId, exports.nuevos, exports.total, reloadTick])

  function togglePreview(type) {
    setSearch('')
    setOriginFilter('todos')
    setVisible(VISIBLE_ROWS)
    setEditingItemId(null)
    setEditError(null)
    setPreviewType((current) => (current === type ? null : type))
  }

  function startEdit(item) {
    setEditingItemId(item.id)
    setDraftQuantity(item.cantidad == null ? '' : String(item.cantidad))
    setEditError(null)
  }

  function cancelEdit() {
    if (savingEdit) return
    setEditingItemId(null)
    setEditError(null)
  }

  async function saveEdit(event, item) {
    event.preventDefault()
    if (savingEdit) return
    const normalized = draftQuantity.trim().replace(',', '.')
    if (!/^\d+(\.\d{1,2})?$/.test(normalized) || Number(normalized) > 99999999.99) {
      setEditError('Ingresa una cantidad de 0 a 99999999.99, con máximo dos decimales.')
      return
    }
    setSavingEdit(true)
    setEditError(null)
    try {
      await api.put(`/api/inventario/partidas/${item.id}`, {
        cantidad: normalized,
        observacion: item.observacion ?? '',
        version: item.version,
      }, { timeout: 15_000 })
      setEditingItemId(null)
      setReloadTick((value) => value + 1)
      onChanged?.()
    } catch (failure) {
      setEditError(inventoryError(failure))
      if (failure.response?.status === 409) {
        setReloadTick((value) => value + 1)
        onChanged?.()
      }
    } finally {
      setSavingEdit(false)
    }
  }

  const allItems = previewData?.productos || []
  const diffCount = allItems.filter((item) => Number(item.diferencia) !== 0).length
  const query = normalizeSearchText(search)
  const filteredItems = allItems
    .map((item, index) => {
      if (originFilter === 'diferencias' && Number(item.diferencia) === 0) return null
      if (originFilter !== 'todos' && originFilter !== 'diferencias' && item.origen !== originFilter) return null
      const rank = query ? inventoryProductMatchRank(item, search, [item.letra, item.empleado, item.verificado_por]) : 0
      if (!Number.isFinite(rank)) return null
      return { item, rank, index }
    })
    .filter(Boolean)
    .sort((left, right) => left.rank - right.rank || left.index - right.index)
    .map(({ item }) => item)
  const breakdown = previewData?.resumen || { total: 0, validados: 0, ceros: 0, letras_aprobadas: 0 }
  const originChoices = [
    ['todos', `Todos (${breakdown.total})`],
    ...(diffCount ? [['diferencias', `Con diferencia (${diffCount})`]] : []),
    ...(breakdown.validados ? [['validado', `Validados (${breakdown.validados})`]] : []),
    ...(breakdown.ceros ? [['cero_completado', `Cero completado (${breakdown.ceros})`]] : []),
    ...(breakdown.letras_aprobadas ? [['letra_aprobada', `Letra aprobada (${breakdown.letras_aprobadas})`]] : []),
  ]

  function toggleBatch(loteId) {
    setBatchSearch('')
    setBatchVisible(VISIBLE_ROWS)
    setExpandedBatchId((current) => (current === loteId ? null : loteId))
  }

  async function redownloadBatch(batch) {
    if (downloadingBatchId || disabled || downloading || !inventoryId) return
    setDownloadingBatchId(batch.lote_id)
    setBatchDownloadError(null)
    try {
      const result = await api.get(`/api/inventario/${inventoryId}/exportar/historial/${batch.lote_id}`, { responseType: 'blob' })
      const url = URL.createObjectURL(result.data)
      const anchor = document.createElement('a')
      anchor.href = url
      anchor.download = `inventario-${inventoryId}-lote-${batch.numero}.xlsx`
      document.body.appendChild(anchor)
      anchor.click()
      anchor.remove()
      setTimeout(() => URL.revokeObjectURL(url), 1000)
    } catch (failure) {
      let message = inventoryError(failure)
      if (failure.response?.data instanceof Blob) {
        try { message = JSON.parse(await failure.response.data.text()).error || message } catch { /* Preserve fallback message. */ }
      }
      setBatchDownloadError(message)
    } finally {
      setDownloadingBatchId(null)
    }
  }

  const historyBatches = historyData?.lotes || []

  function requestRecount(item) {
    onAction?.({
      title: 'Pedir otro conteo',
      description: `El empleado volverá a contar «${item.descripcion}». Al validarlo de nuevo entrará en el siguiente lote nuevo.`,
      url: `/api/inventario/partidas/${item.id}/reconteo`,
      payload: { version: item.version },
      submitLabel: 'Pedir otro conteo',
      onSuccess: () => setReloadTick((value) => value + 1),
    })
  }

  return <section className="grid gap-5" aria-label="Centro de descargas">
    <div className="inventory-review-header">
      <div><h2 className="text-lg font-semibold">Descarga tus resultados</h2><p className="mt-1 text-sm text-muted-foreground">Cada producto que valides o apruebes en cero se suma automáticamente a tu lote nuevo y al inventario acumulado.</p></div>
      <Button type="button" variant={hideAmounts ? 'default' : 'outline'} aria-pressed={hideAmounts} onClick={toggleHideAmounts} className="gap-2">
        {hideAmounts ? <Eye aria-hidden="true" className="h-4 w-4" /> : <EyeOff aria-hidden="true" className="h-4 w-4" />}
        {hideAmounts ? 'Mostrar sistema' : 'Ocultar sistema'}
      </Button>
    </div>
    <div className="inventory-export-grid">{[
      { type: 'nuevo', title: 'Lote nuevo', icon: PackageCheck, amount: exports.nuevos, description: 'Productos validados y ceros aprobados que aún no has descargado.', note: 'Al descargarlo vuelve a 0 para tus siguientes validaciones. Si corriges un conteo, vuelve a validarlo para incluirlo.', label: 'Descargar lote nuevo' },
      { type: 'total', title: 'Inventario acumulado', icon: Files, amount: exports.total, description: 'Todo el inventario que has validado y aceptado en esta jornada, sin importar el día.', note: 'Puedes descargarlo de nuevo cuando necesites un respaldo completo.', label: 'Descargar todo lo aprobado' },
    ].map(({ type, title, icon: Icon, amount, description, note, label }) => {
      const open = previewType === type
      return <article key={type} className={`workspace-panel inventory-export-card ${type === 'nuevo' ? 'is-new' : ''}`}>
        <Icon aria-hidden="true" className="h-8 w-8" /><h3>{title}</h3><p>{description}</p><strong className="inventory-export-number">{Number(amount || 0).toLocaleString('es-MX')}</strong><span className="text-sm">productos listos</span><p className="inventory-export-note">{note}</p>
        <div className="inventory-export-actions">
          <Button type="button" variant={type === 'nuevo' ? 'default' : 'outline'} disabled={disabled || !!downloading || !Number(amount)} onClick={() => onDownload(type)}><Download aria-hidden="true" className="h-4 w-4" />{downloading === type ? 'Preparando archivo…' : label}</Button>
          {inventoryId && <Button type="button" variant="ghost" className="gap-2" disabled={!Number(amount) && !open} aria-expanded={open} onClick={() => togglePreview(type)}>{open ? <EyeOff aria-hidden="true" className="h-4 w-4" /> : <Eye aria-hidden="true" className="h-4 w-4" />}{open ? 'Ocultar vista previa' : `Ver productos de ${title.toLowerCase()}`}</Button>}
        </div>
      </article>
    })}</div>
    {previewType && <section className="workspace-panel inventory-export-preview" aria-label={previewType === 'nuevo' ? 'Vista previa de lote nuevo' : 'Vista previa de inventario acumulado'}>
      <div className="inventory-export-preview-header">
        <div>
          <h3>{previewType === 'nuevo' ? 'Vista previa: Lote nuevo' : 'Vista previa: Inventario acumulado'}</h3>
          {previewData && <p className="mt-1 text-sm text-muted-foreground">
            {breakdown.total} {breakdown.total === 1 ? 'producto' : 'productos'}
            {breakdown.validados > 0 ? ` · ${breakdown.validados} ${breakdown.validados === 1 ? 'validado' : 'validados'}` : ''}
            {breakdown.ceros > 0 ? ` · ${breakdown.ceros} en cero completados` : ''}
            {breakdown.letras_aprobadas > 0 ? ` · ${breakdown.letras_aprobadas} por letra aprobada` : ''}
          </p>}
        </div>
        <Button type="button" variant="outline" onClick={() => setPreviewType(null)}>Cerrar vista previa</Button>
      </div>
      {previewLoading && <p role="status" className="text-sm text-muted-foreground">Cargando vista previa…</p>}
      {previewError && <div role="alert" className="inventory-note text-sm"><p>{inventoryError(previewError)}</p><Button type="button" variant="outline" className="mt-2" onClick={() => setReloadTick((value) => value + 1)}>Reintentar vista previa</Button></div>}
      {!previewLoading && !previewError && previewData && <>
        {allItems.length > 0 && <div className="inventory-export-preview-tools">
          <label className="inventory-export-preview-search"><span className="sr-only">Buscar en vista previa de descarga</span><Search aria-hidden="true" className="h-4 w-4" /><input type="search" className={inventoryField} placeholder="Buscar producto, código, letra o responsable…" value={search} onChange={(event) => { setSearch(event.target.value); setVisible(VISIBLE_ROWS) }} /></label>
          {originChoices.length > 2 && <div className="inventory-export-origin-filters" role="group" aria-label="Filtrar por origen">{originChoices.map(([key, text]) => <Button key={key} type="button" size="sm" variant={originFilter === key ? 'default' : 'outline'} aria-pressed={originFilter === key} onClick={() => { setOriginFilter(key); setVisible(VISIBLE_ROWS) }}>{text}</Button>)}</div>}
        </div>}
        {!filteredItems.length && <p className="inventory-empty text-sm text-muted-foreground">{allItems.length ? 'No hay productos que coincidan con ese filtro.' : 'Todavía no hay productos en esta descarga.'}</p>}
        {filteredItems.length > 0 && <ul className="inventory-export-preview-list">
          {filteredItems.slice(0, visible).map((item) => {
            const isEditing = editingItemId === item.id
            const isMatch = hideAmounts && Number(item.diferencia) === 0
            const isDiff = hideAmounts && Number(item.diferencia) !== 0
            return <li key={item.id} className={`inventory-export-preview-item${isMatch ? ' is-match' : isDiff ? ' is-different' : ''}`}>
              <div className="inventory-export-preview-name">
                <h4>{item.descripcion}</h4>
                <p>{item.codigo_barras || item.clave_sicar} · Letra {item.letra}{item.empleado ? ` · ${item.empleado}` : ''}</p>
                <ProductTimestamps item={item} />
                <div className="inventory-export-preview-badges">
                  <span className="inventory-status">{ORIGIN_LABELS[item.origen] || item.origen}</span>
                  {previewType === 'total' && <span className={`inventory-status ${item.descargado ? '' : 'inventory-status-aprobada'}`}>{item.descargado ? 'Ya descargado' : 'En lote nuevo'}</span>}
                </div>
              </div>
              <dl className="inventory-export-preview-quantities">
                <div><dt>Contado</dt><dd>{quantity(item.cantidad)}</dd></div>
                <div><dt>Sistema</dt><dd className={isMatch ? 'text-success' : isDiff ? 'text-destructive' : undefined}>{hideAmounts ? '•••' : quantity(item.existencia)}</dd></div>
                <div><dt>Diferencia</dt><dd className={isMatch ? 'text-success' : isDiff ? 'text-destructive' : (Number(item.diferencia) !== 0 ? 'text-warning' : '')}>{hideAmounts ? (isMatch ? 'Cuadra' : 'Con diferencia') : `${Number(item.diferencia) > 0 ? '+' : ''}${quantity(item.diferencia)}`}</dd></div>
              </dl>
              {!closed && !isEditing && item.version != null && <div className="inventory-export-item-actions">
                <Button type="button" variant="outline" className="gap-2" disabled={disabled || !!downloading || savingEdit} aria-label={`Modificar cantidad de ${item.descripcion}`} onClick={() => startEdit(item)}>
                  <Pencil aria-hidden="true" className="h-4 w-4" />Modificar cantidad
                </Button>
                {onAction && <Button type="button" variant="outline" className="gap-2" disabled={disabled || !!downloading || savingEdit} aria-label={`Pedir otro conteo de ${item.descripcion}`} onClick={() => requestRecount(item)}>
                  <RotateCcw aria-hidden="true" className="h-4 w-4" />Pedir otro conteo
                </Button>}
              </div>}
              {isEditing && <form className="inventory-export-edit-form" onSubmit={(event) => saveEdit(event, item)} onKeyDown={(event) => { if (event.key === 'Escape') cancelEdit() }}>
                <label className="inventory-export-edit-field">
                  <span>Nueva cantidad <span className="sr-only">de {item.descripcion}</span></span>
                  <input autoFocus type="text" inputMode="decimal" autoComplete="off" maxLength={12} placeholder="0" className={inventoryField} value={draftQuantity} onChange={(event) => { setDraftQuantity(event.target.value); setEditError(null) }} disabled={savingEdit} />
                </label>
                <div className="inventory-export-item-actions">
                  <Button type="submit" className="gap-2" disabled={savingEdit}><Check aria-hidden="true" className="h-4 w-4" />{savingEdit ? 'Guardando…' : 'Guardar cantidad'}</Button>
                  <Button type="button" variant="outline" className="gap-2" disabled={savingEdit} onClick={cancelEdit}><X aria-hidden="true" className="h-4 w-4" />Cancelar</Button>
                </div>
                {editError && <p role="alert" className="w-full text-sm text-destructive">{editError}</p>}
              </form>}
            </li>
          })}
        </ul>}
        {visible < filteredItems.length && <Button type="button" variant="outline" className="justify-self-start" onClick={() => setVisible((count) => count + VISIBLE_ROWS)}>Ver más productos ({filteredItems.length - visible})</Button>}
      </>}
    </section>}
    {inventoryId && <section className="workspace-panel inventory-export-history" aria-label="Historial de descargas de lote nuevo">
      <div className="inventory-export-preview-header">
        <div>
          <h3 className="flex items-center gap-2"><History aria-hidden="true" className="h-5 w-5" />Historial de descargas de lote nuevo</h3>
          <p className="mt-1 text-sm text-muted-foreground">Consulta cada lote descargado, cuándo se contó cada producto y a qué hora se verificó.</p>
        </div>
        {historyBatches.length > 0 && <span className="inventory-status">{historyBatches.length} {historyBatches.length === 1 ? 'descarga' : 'descargas'}</span>}
      </div>
      {historyLoading && !historyData && <p role="status" className="text-sm text-muted-foreground">Cargando historial de descargas…</p>}
      {historyError && <div role="alert" className="inventory-note text-sm"><p>{inventoryError(historyError)}</p><Button type="button" variant="outline" className="mt-2" onClick={() => setReloadTick((value) => value + 1)}>Reintentar historial</Button></div>}
      {batchDownloadError && <p role="alert" className="inventory-note text-sm text-destructive">{batchDownloadError}</p>}
      {!historyLoading && !historyError && historyData && !historyBatches.length && (
        <p className="inventory-empty text-sm text-muted-foreground">Todavía no hay descargas de lote nuevo registradas en esta jornada. Cada vez que descargues un lote nuevo aparecerá aquí.</p>
      )}
      {historyBatches.length > 0 && <ul className="inventory-export-history-list">
        {historyBatches.map((batch) => {
          const open = expandedBatchId === batch.lote_id
          const batchQuery = normalizeSearchText(batchSearch)
          const batchProducts = open
            ? batch.productos
              .map((item, index) => {
                const rank = batchQuery ? inventoryProductMatchRank(item, batchSearch, [item.letra, item.empleado, item.verificado_por]) : 0
                return Number.isFinite(rank) ? { item, rank, index } : null
              })
              .filter(Boolean)
              .sort((left, right) => left.rank - right.rank || left.index - right.index)
              .map(({ item }) => item)
            : []
          return <li key={batch.lote_id} className="inventory-export-history-item">
            <div className="inventory-export-history-row">
              <div className="inventory-export-history-meta">
                <h4>Lote #{batch.numero} · {formatInventoryDateTime(batch.descargado_en) || 'Sin fecha'}</h4>
                <p>
                  {batch.total} {batch.total === 1 ? 'producto' : 'productos'}
                  {batch.letras?.length ? ` · Letras: ${batch.letras.join(', ')}` : ''}
                  {batch.descargado_por ? ` · Descargado por ${batch.descargado_por}` : ''}
                </p>
              </div>
              <div className="inventory-export-item-actions">
                <Button type="button" variant="outline" size="sm" className="gap-1.5" aria-expanded={open} onClick={() => toggleBatch(batch.lote_id)}>
                  {open ? <EyeOff aria-hidden="true" className="h-4 w-4" /> : <Eye aria-hidden="true" className="h-4 w-4" />}
                  {open ? 'Ocultar productos' : `Ver productos (${batch.total})`}
                </Button>
                <Button type="button" variant="outline" size="sm" className="gap-1.5" disabled={disabled || !!downloading || !!downloadingBatchId} onClick={() => redownloadBatch(batch)}>
                  <Download aria-hidden="true" className="h-4 w-4" />
                  {downloadingBatchId === batch.lote_id ? 'Descargando…' : 'Volver a descargar'}
                </Button>
              </div>
            </div>
            {open && <div className="inventory-export-history-detail">
              {batch.productos.length > 10 && (
                <label className="inventory-export-preview-search">
                  <span className="sr-only">Buscar en Lote #{batch.numero}</span>
                  <Search aria-hidden="true" className="h-4 w-4" />
                  <input type="search" className={inventoryField} placeholder="Buscar producto, código, letra o persona…" value={batchSearch} onChange={(event) => { setBatchSearch(event.target.value); setBatchVisible(VISIBLE_ROWS) }} />
                </label>
              )}
              {!batchProducts.length && <p className="text-sm text-muted-foreground">No encontramos productos con esa búsqueda en este lote.</p>}
              {batchProducts.length > 0 && <ul className="inventory-export-preview-list">
                {batchProducts.slice(0, batchVisible).map((item) => {
                  const isMatch = hideAmounts && Number(item.diferencia) === 0
                  const isDiff = hideAmounts && Number(item.diferencia) !== 0
                  return <li key={`${batch.lote_id}-${item.id}`} className={`inventory-export-preview-item${isMatch ? ' is-match' : isDiff ? ' is-different' : ''}`}>
                  <div className="inventory-export-preview-name">
                    <h4>{item.descripcion}</h4>
                    <p>{item.codigo_barras || item.clave_sicar} · Letra {item.letra}</p>
                    <ProductTimestamps item={item} />
                    <div className="inventory-export-preview-badges">
                      <span className="inventory-status">{ORIGIN_LABELS[item.origen] || item.origen}</span>
                    </div>
                  </div>
                  <dl className="inventory-export-preview-quantities">
                    <div><dt>Contado</dt><dd>{quantity(item.cantidad)}</dd></div>
                    <div><dt>Sistema</dt><dd className={isMatch ? 'text-success' : isDiff ? 'text-destructive' : undefined}>{hideAmounts ? '•••' : quantity(item.existencia)}</dd></div>
                    <div><dt>Diferencia</dt><dd className={isMatch ? 'text-success' : isDiff ? 'text-destructive' : (Number(item.diferencia) !== 0 ? 'text-warning' : '')}>{hideAmounts ? (isMatch ? 'Cuadra' : 'Con diferencia') : `${Number(item.diferencia) > 0 ? '+' : ''}${quantity(item.diferencia)}`}</dd></div>
                  </dl>
                </li>})}
              </ul>}
              {batchVisible < batchProducts.length && (
                <Button type="button" variant="outline" size="sm" className="justify-self-start" onClick={() => setBatchVisible((count) => count + VISIBLE_ROWS)}>
                  Ver más productos ({batchProducts.length - batchVisible})
                </Button>
              )}
            </div>}
          </li>
        })}
      </ul>}
    </section>}
    <p className="text-sm text-muted-foreground">Los códigos conservan sus ceros iniciales. La hoja Detalle incluye responsable, cantidad contada y diferencias.</p>
  </section>
}
