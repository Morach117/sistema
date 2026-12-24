import { useEffect, useRef, useState } from 'react'
import { Camera, Check, Clock, Loader2, MessageSquarePlus, Pencil, RotateCcw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { formatInventoryDateTime, inventoryError, inventoryField, quantity } from './inventoryUtils'

export default function InventoryProductCard({ product, isAdmin, hideAmounts = false, editable, entry, locked, onUpdate, onFlush, onDiscard, onRebase, onRecount, onValidate, validating, validationError, onFocusChange, onSubmit, photo, number, compact = false }) {
  const [noteOpen, setNoteOpen] = useState(!!product.observacion)
  const [editing, setEditing] = useState(false)
  const [captureFocused, setCaptureFocused] = useState(false)
  const [photoOpen, setPhotoOpen] = useState(false)
  const amountInput = useRef(null)
  const amount = entry?.cantidad ?? (product.cantidad === null ? '' : String(product.cantidad))
  const note = entry?.observacion ?? product.observacion ?? ''
  const saving = !!entry?.saving
  const counted = product.cantidad !== null && product.cantidad !== undefined
  const recount = Number(product.reconteo_pendiente) === 1
  const validated = Boolean(Number(product.validado))
  const masked = isAdmin && hideAmounts
  const difference = isAdmin && counted && !recount && Number(product.diferencia) !== 0
  const match = isAdmin && masked && counted && !recount && Number(product.diferencia) === 0
  const countedAt = isAdmin ? formatInventoryDateTime(product.contado_en) : null
  const verifiedAt = isAdmin ? formatInventoryDateTime(product.verificado_en) : null
  const showCapture = editable && (!compact || !counted || editing || captureFocused || !!entry)
  useEffect(() => { if (editing) amountInput.current?.focus() }, [editing])
  function captureFocus(focused) {
    setCaptureFocused(focused)
    if (compact && !focused) setEditing(false)
    onFocusChange(focused ? product.id : null)
  }
  function save(event) {
    event.preventDefault()
    onFlush(product.id)
    if (compact) { captureFocus(false); onSubmit?.() }
  }
  return (
    <article aria-label={product.descripcion} className={`inventory-product workspace-panel ${entry ? 'has-capture' : ''} ${recount ? 'needs-recount' : ''} ${difference ? 'has-difference' : match ? 'is-match' : ''} ${compact ? 'inventory-product-compact' : ''}`}>
      <header className="inventory-product-header">{number && <span aria-hidden="true" className="inventory-product-number">{number}</span>}<div className="min-w-0"><h3 tabIndex={isAdmin ? -1 : undefined} className="break-words text-base font-semibold">{product.descripcion || 'Producto sin descripción'}</h3><p className="mt-1.5 break-all text-xs text-muted-foreground">Código {product.codigo_barras || product.clave_sicar}</p>{isAdmin && (counted || validated) && <div className="inventory-export-timestamps mt-1.5"><span><Clock aria-hidden="true" className="h-3.5 w-3.5" /><strong>Contado:</strong> {countedAt || 'Sin registro'}</span><span><Check aria-hidden="true" className="h-3.5 w-3.5" /><strong>Verificado:</strong> {validated ? (verifiedAt || 'Sin registro de hora') : 'Pendiente'}{validated && product.verificado_por ? ` (${product.verificado_por})` : ''}</span></div>}</div></header>
      {recount && <div className="inventory-recount-note"><p className="flex items-center gap-2 font-semibold"><RotateCcw aria-hidden="true" className="h-4 w-4" />Volver a contar</p><p className="mt-1 break-words text-sm">{product.reconteo_nota || 'El administrador pidió revisar esta cantidad.'}</p></div>}
      {isAdmin && <dl className="inventory-quantities"><div><dt>Existencia de referencia</dt><dd className={masked ? (match ? 'text-success' : difference ? 'text-destructive' : 'text-muted-foreground') : undefined}>{masked ? '•••' : quantity(product.existencia)}</dd></div><div><dt>Diferencia</dt><dd className={masked ? (match ? 'text-success' : difference ? 'text-destructive' : 'text-muted-foreground') : (Number(product.diferencia) !== 0 && counted ? 'text-warning' : '')}>{masked ? (counted ? (match ? 'Cuadra' : 'Con diferencia') : '•••') : counted ? `${Number(product.diferencia) > 0 ? '+' : ''}${quantity(product.diferencia)}` : '—'}</dd></div></dl>}
      {showCapture ? <form className="inventory-capture" onFocus={() => captureFocus(true)} onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) captureFocus(false) }} onSubmit={save}>
        <label className="inventory-quantity-label">Cantidad real<input ref={amountInput} type="text" inputMode="decimal" autoComplete="off" enterKeyHint="done" maxLength={12} placeholder={compact ? undefined : '0'} value={amount} onChange={(event) => onUpdate(product, { cantidad: event.target.value })} onBlur={() => onFlush(product.id)} onKeyDown={(event) => { if (compact && event.key === 'Enter' && !event.nativeEvent.isComposing) save(event) }} className={`${inventoryField} inventory-amount`} disabled={locked} /></label>
        <div className="inventory-capture-status" aria-live="polite">{entry?.conflict ? <span className="text-warning">Revisa esta cantidad</span> : entry?.queued && entry.localSaved ? <><Check aria-hidden="true" className="h-4 w-4" /><span>Guardado en este dispositivo · Por enviar</span></> : saving ? <><Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" /><span>Guardando…</span></> : entry?.error ? <span className="text-destructive">No se pudo guardar</span> : entry ? <span>{entry.localSaved ? 'Guardado en este dispositivo · Enviando…' : 'Guardando en este dispositivo…'}</span> : counted ? <><Check aria-hidden="true" className="h-4 w-4" /><span>Guardado</span></> : !compact ? <span>Si no hay, escribe 0.</span> : null}</div>
        <Button type="button" variant="ghost" className="inventory-note-toggle justify-start gap-2" aria-expanded={noteOpen} onClick={() => setNoteOpen((value) => !value)} disabled={locked}><MessageSquarePlus aria-hidden="true" className="h-4 w-4" />{noteOpen ? 'Ocultar nota' : note ? 'Ver nota' : 'Agregar nota'}</Button>
        {noteOpen && <label className="grid gap-2 text-sm font-semibold">Nota <span className="sr-only">del producto {product.descripcion}</span><input type="text" maxLength={1000} placeholder="Opcional" value={note} onChange={(event) => onUpdate(product, { observacion: event.target.value })} onBlur={() => onFlush(product.id)} className={inventoryField} disabled={locked} /></label>}
        {entry?.conflict && <div role="alert" className="inventory-note text-sm"><p>La cantidad cambió desde otro teléfono o pestaña. Ahora hay {quantity(product.cantidad)} guardado. Revisa antes de reemplazarlo.</p><Button type="button" variant="outline" className="mt-3 whitespace-normal text-left" onClick={() => onRebase(product)}>Ya revisé; guardar mi cantidad</Button></div>}
        {entry?.error && !entry.conflict && <p role="alert" className={`break-words text-sm ${entry.queued && entry.localSaved ? 'text-muted-foreground' : 'text-destructive'}`}>{inventoryError(entry.error)} {entry.localSaved ? 'Tu captura está guardada en este dispositivo y sigue pendiente de envío.' : 'Tu captura sigue en esta pantalla. No salgas hasta guardarla.'}</p>}
        {entry && !saving && <div className="flex flex-wrap gap-2">{entry.error && !entry.conflict && <Button type="button" onClick={() => onFlush(product.id)}>Reintentar guardado</Button>}<Button type="button" variant="outline" onClick={() => onDiscard(product.id)}>Descartar cambio</Button></div>}
      </form> : <div className={compact ? 'inventory-saved-summary' : 'mt-5'}><div><p className="text-xs font-semibold text-muted-foreground">{compact && counted ? 'Guardado' : 'Cantidad real'}</p><p className="inventory-read-amount">{quantity(product.cantidad)}</p>{product.observacion && <p className="mt-2 break-words text-sm text-muted-foreground">{product.observacion}</p>}</div>{compact && editable && <Button type="button" variant="outline" className="gap-2" disabled={locked} onClick={() => setEditing(true)}><Pencil aria-hidden="true" className="h-4 w-4" />Modificar cantidad</Button>}</div>}
      {!editable && entry && <div role="alert" className="inventory-note mt-4 grid gap-3 text-sm"><p className="break-words font-semibold">Tu captura pendiente: {entry.cantidad || 'sin cantidad'}</p>{entry.observacion && <p className="break-words">Nota: {entry.observacion}</p>}<p>La letra ya no permite cambios. Esta captura no se guardó. Descártala para continuar.</p>{entry.error && <p>{inventoryError(entry.error)}</p>}<Button type="button" variant="outline" disabled={saving} onClick={() => onDiscard(product.id)}>Descartar cambio</Button></div>}
      {isAdmin && (editable || validated) && <div className="mt-4 flex flex-wrap items-center gap-2">
        {validated && <span className="inline-flex items-center gap-2 text-sm font-semibold text-success"><Check aria-hidden="true" className="h-4 w-4" />Conteo validado</span>}
        {editable && counted && !recount && !validated && onValidate && <Button type="button" className="gap-2" disabled={locked || !!entry || validating} onClick={(event) => onValidate(product, event.currentTarget)}><Check aria-hidden="true" className="h-4 w-4" />{validating ? 'Validando…' : 'Validar conteo'}</Button>}
        {editable && <Button type="button" variant="outline" className="gap-2" disabled={locked || !!entry || validating} onClick={() => onRecount(product)}><RotateCcw aria-hidden="true" className="h-4 w-4" />Mandar a reconteo</Button>}
      </div>}
      {isAdmin && validationError && <p role="alert" className="mt-2 text-sm text-destructive">{inventoryError(validationError)}</p>}
      {compact && photo ? <div className="inventory-compact-photo"><Button type="button" variant="ghost" className="gap-2" aria-expanded={photoOpen} onClick={() => setPhotoOpen((value) => !value)}><Camera aria-hidden="true" className="h-4 w-4" />{photoOpen ? 'Ocultar foto' : product.foto ? 'Fotografía · Guardada' : 'Fotografía'}</Button>{photoOpen && photo}</div> : photo}
    </article>
  )
}
