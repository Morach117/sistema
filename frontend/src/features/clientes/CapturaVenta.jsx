import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { ArrowRight, CheckCircle2, ReceiptText } from 'lucide-react'
import api from '@/lib/api'
import { readSession } from '@/auth/session'
import { Button } from '@/components/ui/button'

const inputClass = 'min-h-11 w-full rounded-lg border border-input bg-background px-3 py-2 outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60'

const CapturaVenta = forwardRef(function CapturaVenta({ clienteId, disabled = false, onPendingChange, onSaved }, ref) {
  const cache = useQueryClient()
  const totalRef = useRef(null)
  const folioRef = useRef(null)
  const pendingRef = useRef(false)
  const continueRef = useRef(false)
  const mountedRef = useRef(true)
  const [total, setTotal] = useState('')
  const [folio, setFolio] = useState('')
  const [nota, setNota] = useState('')
  const [extras, setExtras] = useState(false)
  const [confirmation, setConfirmation] = useState('')
  const user = readSession()?.user
  const scope = `${user?.id || ''}:${user?.rol || ''}`
  const scopeRef = useRef(scope)
  scopeRef.current = scope
  useImperativeHandle(ref, () => {
    const focusTicket = () => {
      folioRef.current?.focus({ preventScroll: true })
      folioRef.current?.scrollIntoView?.({ block: 'nearest' })
    }
    return { focusTicket, focusTotal: focusTicket }
  }, [])
  useEffect(() => { mountedRef.current = true; return () => { mountedRef.current = false } }, [])
  const mutation = useMutation({
    mutationFn: async ({ payload }) => (await api.post(`/api/clientes/${clienteId}/compras`, payload)).data.data,
    onSuccess: (_, variables) => {
      cache.invalidateQueries({ queryKey: ['cliente', clienteId] })
      cache.invalidateQueries({ queryKey: ['cliente-compras', clienteId] })
      cache.invalidateQueries({ queryKey: ['clientes-ranking'] })
      cache.invalidateQueries({ queryKey: ['clientes-analisis'] })
      cache.invalidateQueries({ queryKey: ['clientes-sync-estado'] })
      if (!mountedRef.current || variables.scope !== scopeRef.current) return
      setTotal(''); setFolio(''); setNota('')
      setConfirmation(`Ticket ${variables.payload.folio_ticket} · ${new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' }).format(variables.payload.total)} guardado.`)
      onSaved?.()
      // A background completion must not interrupt a new dialog or another record.
      const form = totalRef.current?.closest('form')
      const dialog = document.querySelector('[role="dialog"][data-state="open"]')
      continueRef.current = (!dialog || dialog.contains(form)) && (document.activeElement === document.body || form?.contains(document.activeElement))
    },
    onSettled: () => { pendingRef.current = false; if (mountedRef.current) onPendingChange?.(false) },
  })
  useEffect(() => {
    if (!mutation.isPending && confirmation && continueRef.current && !disabled) { continueRef.current = false; folioRef.current?.focus() }
  }, [mutation.isPending, confirmation, disabled])
  const submit = (event) => {
    event.preventDefault()
    if (pendingRef.current || disabled || total === '') return
    if (!folio.trim()) {
      folioRef.current?.setCustomValidity('Escribe el folio del ticket.')
      folioRef.current?.reportValidity()
      folioRef.current?.focus()
      return
    }
    if (!event.currentTarget.reportValidity()) return
    pendingRef.current = true
    onPendingChange?.(true)
    setConfirmation('')
    const payload = { folio_ticket: folio.trim(), total: Number(total) }
    if (nota.trim()) payload.detalle = { nota: nota.trim() }
    mutation.mutate({ payload, scope })
  }
  const blocked = disabled || mutation.isPending
  return (
    <form aria-label="Registrar venta" onSubmit={submit} onKeyDown={(event) => {
      if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') { event.preventDefault(); if (!blocked) event.currentTarget.requestSubmit() }
    }} className="sale-capture grid gap-4">
      <div className="sale-capture-heading">
        <div><p className="workspace-eyebrow">Registro de ticket</p><h3 className="mt-1 text-xl font-semibold tracking-tight">Captura rápida</h3>
        <p className="mt-1 text-xs text-muted-foreground">Registra el folio y el importe del ticket de hoy.</p></div>
        <span className="sale-capture-mark"><ReceiptText aria-hidden="true" size={22} strokeWidth={1.7} /></span>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="grid min-w-0 gap-2 text-sm font-medium">Folio del ticket
          <input ref={folioRef} className={`${inputClass} h-12 font-normal`} maxLength={100} required value={folio} onChange={(event) => { event.target.setCustomValidity(''); setFolio(event.target.value) }} onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.ctrlKey && !event.metaKey) { event.preventDefault(); totalRef.current?.focus() }
          }} placeholder="Ej. T-1048" autoComplete="off" disabled={blocked} />
        </label>
        <label className="grid min-w-0 gap-2 text-sm font-medium">Cantidad (importe)
          <div className="flex h-12 min-w-0 items-center rounded-lg border border-input bg-background focus-within:ring-2 focus-within:ring-ring"><span aria-hidden="true" className="pl-3 text-lg text-muted-foreground">$</span><input ref={totalRef} aria-label="Total de la venta" data-client-sale-total className="h-full min-w-0 w-full rounded-lg bg-transparent px-3 text-xl font-semibold tabular-nums outline-none disabled:opacity-60" type="number" inputMode="decimal" min="0" max="999999999999.99" step="0.01" required value={total} onChange={(event) => setTotal(event.target.value)} placeholder="0.00" disabled={blocked} /></div>
        </label>
      </div>
      <details open={extras} onToggle={(event) => setExtras(event.currentTarget.open)} className="text-xs text-muted-foreground">
        <summary className="w-fit cursor-pointer rounded py-1 font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">Añadir una nota (opcional)</summary>
        <div className="mt-3">
          <label className="grid gap-1.5">Productos o detalle (opcional)<textarea className={`${inputClass} resize-y`} rows={2} value={nota} onChange={(event) => setNota(event.target.value)} disabled={blocked} /></label>
        </div>
      </details>
      <Button type="submit" className="h-11 w-full" disabled={blocked}>{mutation.isPending ? 'Guardando…' : 'Guardar y continuar'}<ArrowRight aria-hidden="true" className="ml-2 h-4 w-4" /></Button>
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
        <button type="button" disabled={blocked} className="rounded underline-offset-4 hover:underline focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50" onClick={() => { setTotal(''); setFolio(''); setNota(''); setConfirmation(''); folioRef.current?.setCustomValidity(''); mutation.reset(); folioRef.current?.focus() }}>Limpiar captura</button>
        <span>Enter en el importe para guardar</span>
      </div>
      {confirmation && <p role="status" aria-live="polite" className="flex items-start gap-2 text-xs text-success dark:text-success"><CheckCircle2 aria-hidden="true" className="h-4 w-4 shrink-0" />{confirmation}</p>}
      {mutation.error && <p role="alert" className="text-sm text-destructive">{mutation.error?.response?.data?.error || 'No se pudo guardar. Conservamos los datos para que lo intentes de nuevo.'}</p>}
    </form>
  )
})
export default CapturaVenta
