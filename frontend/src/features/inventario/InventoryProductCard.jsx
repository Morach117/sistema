import { useState } from 'react'
import { Check, Loader2, MessageSquarePlus, RotateCcw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { inventoryError, inventoryField, quantity } from './inventoryUtils'

export default function InventoryProductCard({ product, isAdmin, editable, entry, locked, onUpdate, onFlush, onDiscard, onRebase, onRecount, onFocusChange }) {
  const [noteOpen, setNoteOpen] = useState(!!product.observacion)
  const amount = entry?.cantidad ?? (product.cantidad === null ? '' : String(product.cantidad))
  const note = entry?.observacion ?? product.observacion ?? ''
  const saving = !!entry?.saving
  const counted = product.cantidad !== null && product.cantidad !== undefined
  const recount = Number(product.reconteo_pendiente) === 1
  return (
    <article aria-label={product.descripcion} className={`inventory-product workspace-panel ${entry ? 'has-capture' : ''} ${recount ? 'needs-recount' : ''}`}>
      <header><h3 className="break-words text-base font-semibold">{product.descripcion || 'Producto sin descripción'}</h3><p className="mt-1.5 break-all text-xs text-muted-foreground">{product.clave_sicar}{product.codigo_barras ? ` · ${product.codigo_barras}` : ''}</p></header>
      {recount && <div className="inventory-recount-note"><p className="flex items-center gap-2 font-semibold"><RotateCcw aria-hidden="true" className="h-4 w-4" />Volver a contar</p><p className="mt-1 break-words text-sm">{product.reconteo_nota || 'El administrador pidió revisar esta cantidad.'}</p></div>}
      {isAdmin && <dl className="inventory-quantities"><div><dt>Existencia de referencia</dt><dd>{quantity(product.existencia)}</dd></div><div><dt>Diferencia</dt><dd className={Number(product.diferencia) !== 0 && counted ? 'text-warning' : ''}>{counted ? `${Number(product.diferencia) > 0 ? '+' : ''}${quantity(product.diferencia)}` : '—'}</dd></div></dl>}
      {editable ? <form className="inventory-capture" onFocus={() => onFocusChange(product.id)} onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) onFocusChange(null) }} onSubmit={(event) => { event.preventDefault(); onFlush(product.id) }}>
        <label className="inventory-quantity-label">Cantidad real<input type="text" inputMode="decimal" autoComplete="off" enterKeyHint="done" maxLength={12} placeholder="0" value={amount} onChange={(event) => onUpdate(product, { cantidad: event.target.value })} onBlur={() => onFlush(product.id)} className={`${inventoryField} inventory-amount`} disabled={locked} /></label>
        <div className="inventory-capture-status" aria-live="polite">{saving ? <><Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" /><span>Guardando…</span></> : entry?.error ? <span className="text-destructive">No se pudo guardar</span> : entry ? <span>Esperando para guardar…</span> : counted ? <><Check aria-hidden="true" className="h-4 w-4" /><span>Guardado</span></> : <span>Si no hay, escribe 0.</span>}</div>
        <Button type="button" variant="ghost" className="inventory-note-toggle justify-start gap-2" aria-expanded={noteOpen} onClick={() => setNoteOpen((value) => !value)} disabled={locked}><MessageSquarePlus aria-hidden="true" className="h-4 w-4" />{noteOpen ? 'Ocultar nota' : note ? 'Ver nota' : 'Agregar nota'}</Button>
        {noteOpen && <label className="grid gap-2 text-sm font-semibold">Nota <span className="sr-only">del producto {product.descripcion}</span><input type="text" maxLength={1000} placeholder="Opcional" value={note} onChange={(event) => onUpdate(product, { observacion: event.target.value })} onBlur={() => onFlush(product.id)} className={inventoryField} disabled={locked} /></label>}
        {entry?.conflict && <div role="alert" className="inventory-note text-sm"><p>La cantidad cambió desde otro teléfono o pestaña. Ahora hay {quantity(product.cantidad)} guardado. Revisa antes de reemplazarlo.</p><Button type="button" variant="outline" className="mt-3 whitespace-normal text-left" onClick={() => onRebase(product)}>Ya revisé; guardar mi cantidad</Button></div>}
        {entry?.error && !entry.conflict && <p role="alert" className="break-words text-sm text-destructive">{inventoryError(entry.error)} Tu captura sigue en esta pantalla. No salgas hasta guardarla.</p>}
        {entry && !saving && <div className="flex flex-wrap gap-2">{entry.error && !entry.conflict && <Button type="button" onClick={() => onFlush(product.id)}>Reintentar guardado</Button>}<Button type="button" variant="outline" onClick={() => onDiscard(product.id)}>Descartar cambio</Button></div>}
      </form> : <div className="mt-5"><p className="text-xs font-semibold text-muted-foreground">Cantidad real</p><p className="inventory-read-amount">{quantity(product.cantidad)}</p>{product.observacion && <p className="mt-2 break-words text-sm text-muted-foreground">{product.observacion}</p>}</div>}
      {!editable && entry && <div role="alert" className="inventory-note mt-4 grid gap-3 text-sm"><p className="break-words font-semibold">Tu captura pendiente: {entry.cantidad || 'sin cantidad'}</p>{entry.observacion && <p className="break-words">Nota: {entry.observacion}</p>}<p>La letra ya no permite cambios. Esta captura no se guardó. Descártala para continuar.</p>{entry.error && <p>{inventoryError(entry.error)}</p>}<Button type="button" variant="outline" disabled={saving} onClick={() => onDiscard(product.id)}>Descartar cambio</Button></div>}
      {isAdmin && editable && <Button type="button" variant="outline" className="mt-4 gap-2" disabled={locked || !!entry} onClick={() => onRecount(product)}><RotateCcw aria-hidden="true" className="h-4 w-4" />Mandar a reconteo</Button>}
    </article>
  )
}
