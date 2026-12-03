import { useRef, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import api from '@/lib/api'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { inventoryError, inventoryField } from './inventoryUtils'

export default function InventoryActionDialog({ action, onClose, onSuccess }) {
  const [value, setValue] = useState('')
  const busy = useRef(false)
  const nextRequest = useRef(0)
  const client = useQueryClient()
  const mutation = useMutation({
    mutationFn: async () => {
      const urls = action.urls || [action.url]
      const payload = { ...action.payload, ...(action.field ? { [action.field.name]: value.trim() } : {}) }
      let result
      for (let index = nextRequest.current; index < urls.length; index += 1) {
        result = (await api.post(urls[index], payload)).data.data
        nextRequest.current = index + 1
      }
      return result
    },
    onSuccess: async (result) => {
      await client.invalidateQueries({ queryKey: ['inventario'] })
      onSuccess?.(result)
      onClose()
    },
    onError: () => {
      if (action.urls && nextRequest.current > 0) return client.invalidateQueries({ queryKey: ['inventario'] })
    },
    onSettled: () => { busy.current = false },
  })
  const close = () => { if (!busy.current) onClose() }
  return (
    <Dialog open onOpenChange={(open) => { if (!open) close() }}>
      <DialogContent showCloseButton={false} className="bg-card p-5 sm:p-6" onCloseAutoFocus={action.returnFocus}>
        <form className="grid gap-5" onSubmit={(event) => { event.preventDefault(); if (busy.current) return; busy.current = true; mutation.mutate() }}>
          <DialogHeader><DialogTitle>{action.title}</DialogTitle><DialogDescription>{action.description}</DialogDescription></DialogHeader>
          {action.field && <label className="grid gap-2 text-sm font-semibold">{action.field.label}<input autoFocus required maxLength={action.field.maxLength || 1000} value={value} onChange={(event) => setValue(event.target.value)} className={inventoryField} /></label>}
          {mutation.error && <p role="alert" className="text-sm text-destructive">{inventoryError(mutation.error)}</p>}
          <DialogFooter><Button type="button" variant="outline" disabled={mutation.isPending} onClick={close}>Cancelar</Button><Button type="submit" disabled={mutation.isPending || (action.field && !value.trim())}>{mutation.isPending ? 'Guardando…' : action.submitLabel}</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
