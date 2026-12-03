import { useEffect, useRef, useState } from 'react'
import { Camera, ImageOff, RefreshCw, Trash2 } from 'lucide-react'
import api from '@/lib/api'
import { Button } from '@/components/ui/button'
import { inventoryError } from './inventoryUtils'

export function InventoryPhotoPreview({ foto, description, file }) {
  const [src, setSrc] = useState(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let active = true
    let objectUrl
    const controller = new AbortController()
    setSrc(null); setFailed(false)
    if (!file && !foto?.url) return undefined
    async function load() {
      try {
        const blob = file || (await api.get(foto.url, { responseType: 'blob', signal: controller.signal })).data
        if (!active) return
        objectUrl = URL.createObjectURL(blob); setSrc(objectUrl)
      } catch { if (active) setFailed(true) }
    }
    load()
    return () => { active = false; controller.abort(); if (objectUrl) URL.revokeObjectURL(objectUrl) }
  }, [foto?.url, file])
  if (!file && !foto) return null
  return <div className="inventory-photo-preview">{src ? <img src={src} alt={`Fotografía de ${description}`} loading="lazy" /> : <span className="flex items-center gap-2 text-sm text-muted-foreground"><ImageOff aria-hidden="true" className="h-5 w-5" />{failed ? 'No se pudo cargar la foto' : 'Cargando foto…'}</span>}</div>
}

export default function InventoryProductPhoto({ product, canUpload, job, onQueue, onRetry, onRemove, disabled }) {
  const [error, setError] = useState(null)
  const [saving, setSaving] = useState(false)
  const input = useRef(null)
  async function select(event) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) { setError('Elige una fotografía JPG, PNG o WebP.'); return }
    if (file.size > 5 * 1024 * 1024) { setError('La foto pesa más de 5 MB. Elige una más pequeña.'); return }
    setError(null); setSaving(true)
    try { await onQueue(product, file) }
    catch (failure) { setError(failure.message || inventoryError(failure)) }
    finally { setSaving(false) }
  }
  if (!canUpload && !product.foto && !job) return null
  return <div className="inventory-product-photo mt-4 grid gap-3">
    <InventoryPhotoPreview foto={product.foto} description={product.descripcion} file={job?.file} />
    {job && <p role="status" className="text-sm text-muted-foreground">Fotografía guardada en este dispositivo. {job.error ? 'Revisa el aviso para enviarla.' : 'Se enviará cuando haya conexión.'}</p>}
    {canUpload && <div className="inventory-photo-actions flex flex-wrap gap-2">
      <input ref={input} type="file" accept="image/jpeg,image/png,image/webp" aria-label={`Subir fotografía de ${product.descripcion}`} className="sr-only" tabIndex={-1} disabled={disabled || saving} onChange={select} />
      <Button type="button" variant="outline" className="gap-2" disabled={disabled || saving} onClick={() => input.current?.click()}><Camera aria-hidden="true" className="h-4 w-4" />{saving ? 'Guardando foto…' : job || product.foto ? 'Cambiar fotografía' : 'Subir fotografía'}</Button>
      {job && <Button type="button" variant="ghost" className="gap-2" disabled={disabled || saving} onClick={onRetry}><RefreshCw aria-hidden="true" className="h-4 w-4" />Enviar foto</Button>}
    </div>}
    {job && <Button type="button" variant="ghost" className="gap-2 justify-self-start" disabled={disabled || saving} onClick={() => onRemove(job.id)}><Trash2 aria-hidden="true" className="h-4 w-4" />Quitar foto pendiente</Button>}
    {(error || job?.error) && <p role="alert" className="break-words text-sm text-destructive">{error || inventoryError(job.error)}</p>}
  </div>
}
