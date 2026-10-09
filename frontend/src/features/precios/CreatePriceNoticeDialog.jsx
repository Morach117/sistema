import { useRef, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Loader2, TrendingUp } from 'lucide-react'
import { toast } from 'sonner'
import api from '@/lib/api'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { newNoticeKey, noticeError, priceIncreaseError } from './priceNoticeUtils'

const fieldClass = 'mt-1 min-h-11 w-full rounded-lg border border-input bg-background px-3 py-2 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60'

export default function CreatePriceNoticeDialog({ item, onClose }) {
  const queryClient = useQueryClient()
  const knownPrice = item.precio_venta_sistema ?? item.precioVenta
  const hasKnownPrice = Number.isFinite(Number(knownPrice)) && Number(knownPrice) > 0
  const [previous, setPrevious] = useState(hasKnownPrice ? String(knownPrice) : '')
  const [next, setNext] = useState('')
  const [note, setNote] = useState('')
  const [validation, setValidation] = useState('')
  const [idempotencyKey] = useState(newNoticeKey)
  const submitting = useRef(false)
  const create = useMutation({
    retry: false,
    mutationFn: async (body) => (await api.post('/api/avisos-precios', body)).data.data,
    onSuccess: (notice) => {
      queryClient.invalidateQueries({ queryKey: ['avisos-precios'] })
      toast.success(notice?.sincronizacionPendiente ? 'Aviso guardado. Se compartirá al sincronizar con la Central.' : 'Aviso creado para las sucursales.')
      onClose()
    },
    onSettled: () => { submitting.current = false },
  })
  const submit = (event) => {
    event.preventDefault()
    if (submitting.current) return
    const message = priceIncreaseError(previous, next)
    setValidation(message)
    if (message) return
    submitting.current = true
    create.mutate({ itemId: item.id, precioAnterior: Number(previous), precioNuevo: Number(next), nota: note.trim(), idempotencyKey })
  }
  const close = () => { if (!submitting.current) onClose() }

  return (
    <Dialog open onOpenChange={(open) => { if (!open) close() }}>
      <DialogContent showCloseButton={false} className="bg-card p-6">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><TrendingUp aria-hidden="true" className="h-5 w-5 text-primary" />Avisar aumento de precio</DialogTitle>
          <DialogDescription>Cada sucursal recibirá el aviso para cambiar el precio de venta en SICAR y confirmar cuando termine.</DialogDescription>
        </DialogHeader>
        <p className="break-words text-sm font-semibold">{item.desc || item.descripcion}</p>
        <p className="text-xs text-muted-foreground">SICAR: {item.clave_final || item.clave_sicar || 'Sin clave'}</p>
        <form className="grid gap-4" onSubmit={submit}>
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="text-sm font-medium">Precio de venta anterior
              <input type="number" inputMode="decimal" min="0.01" step="0.01" value={previous} onChange={(event) => setPrevious(event.target.value)} disabled={create.isPending} className={fieldClass} required />
            </label>
            <label className="text-sm font-medium">Nuevo precio de venta
              <input type="number" inputMode="decimal" min="0.01" step="0.01" value={next} onChange={(event) => setNext(event.target.value)} disabled={create.isPending} className={fieldClass} required autoFocus />
            </label>
          </div>
          {!hasKnownPrice && <p className="text-xs text-muted-foreground">No hay un precio de venta de referencia. Consulta el precio actual en SICAR y escríbelo aquí.</p>}
          <label className="text-sm font-medium">Nota para las sucursales (opcional)
            <textarea value={note} onChange={(event) => setNote(event.target.value)} disabled={create.isPending} maxLength={1000} rows={3} className={fieldClass} />
          </label>
          {(validation || create.error) && <p role="alert" className="text-sm text-destructive">{validation || noticeError(create.error, 'No se pudo enviar el aviso. Intenta de nuevo.')}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={close} disabled={create.isPending}>Cancelar</Button>
            <Button type="submit" disabled={create.isPending} className="gap-2">{create.isPending && <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" />}{create.isPending ? 'Enviando aviso…' : 'Enviar aviso'}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
