import { useRef } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import api from '@/lib/api'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { formatPrice, noticeError } from './priceNoticeUtils'

export default function ConfirmPriceNoticeDialog({ notice, branchName, onClose }) {
  const queryClient = useQueryClient()
  const submitting = useRef(false)
  const confirm = useMutation({
    retry: false,
    mutationFn: async () => (await api.post(`/api/avisos-precios/${encodeURIComponent(notice.id)}/confirmar`, {})).data.data,
    onSuccess: (result) => {
      queryClient.invalidateQueries({ queryKey: ['avisos-precios'] })
      toast.success(result?.sincronizacionPendiente ? 'Confirmación guardada. Se compartirá al sincronizar con la Central.' : 'Cambio de precio confirmado en esta sucursal.')
      onClose()
    },
    onSettled: () => { submitting.current = false },
  })
  const close = () => { if (!submitting.current) onClose() }
  const submit = () => {
    if (submitting.current || !notice.puedeConfirmar) return
    submitting.current = true
    confirm.mutate()
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open) close() }}>
      <DialogContent showCloseButton={false} className="bg-card p-6">
        <DialogHeader>
          <DialogTitle>Confirmar cambio de precio</DialogTitle>
          <DialogDescription>Confirma después de cambiar el precio en SICAR y las etiquetas de tu sucursal.</DialogDescription>
        </DialogHeader>
        <div className="space-y-2 rounded-lg bg-primary/5 p-4"><p className="break-words font-semibold">{notice.descripcion}</p><p className="text-sm">Nuevo precio de venta: <span className="font-semibold text-primary">{formatPrice(notice.precioNuevo)}</span></p><p className="text-sm text-muted-foreground">Sucursal: {branchName || 'Esta sucursal'}</p></div>
        <p className="text-sm text-muted-foreground">Se registrarán tu nombre y la fecha de confirmación para que las demás sucursales vean el avance.</p>
        {confirm.error && <p role="alert" className="text-sm text-destructive">{noticeError(confirm.error, 'No se pudo guardar la confirmación. Intenta de nuevo.')}</p>}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={close} disabled={confirm.isPending}>Cancelar</Button>
          <Button type="button" onClick={submit} disabled={confirm.isPending || !notice.puedeConfirmar} className="gap-2">{confirm.isPending && <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" />}{confirm.isPending ? 'Confirmando…' : 'Ya cambié el precio'}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
