import { useState } from 'react'
import { Check, Save } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { inventoryError, inventoryField, quantity } from './inventoryUtils'

export default function InventoryProductCard({ product, isAdmin, editable, draft, onDraft, onDiscard, onSave, onBusy }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const amount = draft?.cantidad ?? (product.cantidad === null ? '' : String(product.cantidad))
  const note = draft?.observacion ?? product.observacion ?? ''
  const changed = !!draft
  const conflicting = draft && Number(draft.version) !== Number(product.version)
  const save = async (event) => {
    event.preventDefault()
    if (busy || !editable || !changed || conflicting) return
    const normalized = String(amount).trim().replace(',', '.')
    if (!/^\d+(\.\d{1,2})?$/.test(normalized) || Number(normalized) > 99999999.99) { setError({ response: { data: { error: 'Escribe una cantidad de cero o más, con hasta dos decimales.' } } }); return }
    setBusy(true); onBusy(true); setError(null)
    try { await onSave(product, { cantidad: normalized, observacion: note.trim(), version: draft.version }) }
    catch (failure) { setError(failure) }
    finally { setBusy(false); onBusy(false) }
  }
  const update = (values) => { setError(null); onDraft(product.id, { cantidad: amount, observacion: note, version: draft?.version ?? product.version, ...values }) }
  return (
    <article aria-label={product.descripcion} className="inventory-product workspace-panel">
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-3"><div className="min-w-0 flex-1"><h3 className="break-words font-semibold">{product.descripcion || 'Producto sin descripción'}</h3><p className="mt-2 break-all text-xs text-muted-foreground">Clave: {product.clave_sicar}{product.codigo_barras ? ` · Código: ${product.codigo_barras}` : ''}</p></div>{product.cantidad !== null && <span className="inventory-status inventory-status-aprobada"><Check aria-hidden="true" className="mr-1 h-3 w-3" />Contado</span>}</div>
      {isAdmin && <dl className="inventory-quantities"><div><dt>Existencia de referencia</dt><dd>{quantity(product.existencia)}</dd></div><div><dt>Conteo físico</dt><dd>{quantity(product.cantidad)}</dd></div><div><dt>Diferencia</dt><dd className={Number(product.diferencia) !== 0 && product.cantidad !== null ? 'text-warning' : ''}>{product.cantidad === null ? '—' : `${Number(product.diferencia) > 0 ? '+' : ''}${quantity(product.diferencia)}`}</dd></div></dl>}
      {editable ? <form className="mt-4 grid gap-3" onSubmit={save}>
        <div className="inventory-capture-fields"><label className="grid gap-2 text-sm font-semibold">Cantidad real<input type="text" inputMode="decimal" autoComplete="off" enterKeyHint="done" required maxLength={12} value={amount} onChange={(event) => update({ cantidad: event.target.value })} className={`${inventoryField} inventory-amount`} disabled={busy} /></label><label className="grid min-w-0 gap-2 text-sm font-semibold">Observación <span className="sr-only">del producto {product.descripcion}</span><input type="text" maxLength={1000} placeholder="Opcional" value={note} onChange={(event) => update({ observacion: event.target.value })} className={inventoryField} disabled={busy} /></label></div>
        {conflicting && <div role="alert" className="inventory-note text-sm"><p>Este producto cambió desde otro teléfono o pestaña. Cantidad guardada actualmente: {quantity(product.cantidad)}. Tu captura sigue aquí.</p><Button type="button" variant="outline" className="mt-2 whitespace-normal text-left" onClick={() => update({ version: product.version })}>Ya revisé el cambio; conservar mi captura</Button></div>}
        {error && <p role="alert" className="break-words text-sm text-destructive">{inventoryError(error)}</p>}
        <div className="flex flex-wrap items-center justify-between gap-3"><span className="text-xs text-muted-foreground">{changed ? 'Cambio sin guardar' : product.cantidad === null ? 'Pendiente de conteo' : 'Guardado en el servidor'}</span><div className="flex flex-wrap gap-2">{changed && <Button type="button" variant="outline" disabled={busy} onClick={() => { setError(null); onDiscard(product.id) }}>Descartar cambio</Button>}<Button type="submit" disabled={busy || !changed || conflicting || !String(amount).trim()} className="gap-2"><Save aria-hidden="true" className="h-4 w-4" />{busy ? 'Guardando…' : 'Guardar conteo'}</Button></div></div>
      </form> : !isAdmin && <div className="mt-4 text-sm"><p>Cantidad real: <strong>{quantity(product.cantidad)}</strong></p>{product.observacion && <p className="mt-2 break-words text-muted-foreground">{product.observacion}</p>}</div>}
      {isAdmin && product.observacion && <p className="mt-3 break-words text-sm text-muted-foreground">Observación: {product.observacion}</p>}
    </article>
  )
}
