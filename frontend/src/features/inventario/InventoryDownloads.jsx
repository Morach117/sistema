import { useEffect, useState } from 'react'
import { Check, Download, Eye, EyeOff, Files, PackageCheck, Pencil, RotateCcw, Search, X } from 'lucide-react'
import api from '@/lib/api'
import { Button } from '@/components/ui/button'
import { inventoryError, inventoryField, quantity } from './inventoryUtils'

const VISIBLE_ROWS = 30
const ORIGIN_LABELS = {
  validado: 'Validado',
  cero_completado: 'Cero completado',
  letra_aprobada: 'Letra aprobada',
}

export default function InventoryDownloads({ summary, onDownload, downloading, disabled, onAction, onChanged }) {
  const exports = summary.exportacion || { nuevos: 0, total: 0 }
  const inventoryId = summary?.inventario?.id
  const closed = summary?.inventario?.estado === 'cerrado'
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
  const query = search.trim().toLocaleLowerCase('es-MX')
  const filteredItems = allItems.filter((item) => {
    if (originFilter === 'diferencias' && Number(item.diferencia) === 0) return false
    if (originFilter !== 'todos' && originFilter !== 'diferencias' && item.origen !== originFilter) return false
    if (!query) return true
    return [item.descripcion, item.codigo_barras, item.clave_sicar, item.letra, item.empleado]
      .some((value) => String(value ?? '').toLocaleLowerCase('es-MX').includes(query))
  })
  const breakdown = previewData?.resumen || { total: 0, validados: 0, ceros: 0, letras_aprobadas: 0 }
  const originChoices = [
    ['todos', `Todos (${breakdown.total})`],
    ...(diffCount ? [['diferencias', `Con diferencia (${diffCount})`]] : []),
    ...(breakdown.validados ? [['validado', `Validados (${breakdown.validados})`]] : []),
    ...(breakdown.ceros ? [['cero_completado', `Cero completado (${breakdown.ceros})`]] : []),
    ...(breakdown.letras_aprobadas ? [['letra_aprobada', `Letra aprobada (${breakdown.letras_aprobadas})`]] : []),
  ]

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
    <div><h2 className="text-lg font-semibold">Descarga tus resultados</h2><p className="mt-1 text-sm text-muted-foreground">Cada producto que valides o apruebes en cero se suma automáticamente a tu lote nuevo y al inventario acumulado.</p></div>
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
            return <li key={item.id} className="inventory-export-preview-item">
              <div className="inventory-export-preview-name">
                <h4>{item.descripcion}</h4>
                <p>{item.codigo_barras || item.clave_sicar} · Letra {item.letra}{item.empleado ? ` · ${item.empleado}` : ''}</p>
                <div className="inventory-export-preview-badges">
                  <span className="inventory-status">{ORIGIN_LABELS[item.origen] || item.origen}</span>
                  {previewType === 'total' && <span className={`inventory-status ${item.descargado ? '' : 'inventory-status-aprobada'}`}>{item.descargado ? 'Ya descargado' : 'En lote nuevo'}</span>}
                </div>
              </div>
              <dl className="inventory-export-preview-quantities">
                <div><dt>Contado</dt><dd>{quantity(item.cantidad)}</dd></div>
                <div><dt>Sistema</dt><dd>{quantity(item.existencia)}</dd></div>
                <div><dt>Diferencia</dt><dd className={Number(item.diferencia) !== 0 ? 'text-warning' : ''}>{`${Number(item.diferencia) > 0 ? '+' : ''}${quantity(item.diferencia)}`}</dd></div>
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
    <p className="text-sm text-muted-foreground">Los códigos conservan sus ceros iniciales. La hoja Detalle incluye responsable, cantidad contada y diferencias.</p>
  </section>
}
