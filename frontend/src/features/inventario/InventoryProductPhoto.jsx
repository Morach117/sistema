import { useCallback, useEffect, useRef, useState } from 'react'
import { Camera, ImageOff, Upload, X } from 'lucide-react'
import api from '@/lib/api'
import { Button } from '@/components/ui/button'
import { inventoryOperationId } from './inventoryOffline'
import { inventoryError } from './inventoryUtils'

const ALLOWED_TYPES = ['image/jpeg', 'image/png', 'image/webp']
const MAX_BYTES = 5 * 1024 * 1024
const MAX_DIMENSION = 1600

function cameraErrorMessage(failure) {
  const name = failure?.name || ''
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
    return 'Permiso de cámara denegado. Habilita la cámara en tu navegador para tomar la fotografía.'
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return 'No se encontró una cámara disponible en este dispositivo.'
  }
  if (name === 'NotReadableError' || name === 'TrackStartError') {
    return 'La cámara está ocupada por otra aplicación. Ciérrala e intenta de nuevo.'
  }
  return 'No se pudo abrir la cámara. Verifica los permisos del dispositivo.'
}

function renderToJpegFile(source, sourceWidth, sourceHeight) {
  return new Promise((resolve, reject) => {
    if (!sourceWidth || !sourceHeight) {
      reject(new Error('La cámara aún no está lista. Intenta tomar la foto de nuevo.'))
      return
    }
    const scale = Math.min(1, MAX_DIMENSION / Math.max(sourceWidth, sourceHeight))
    const width = Math.max(1, Math.round(sourceWidth * scale))
    const height = Math.max(1, Math.round(sourceHeight * scale))
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const context = canvas.getContext('2d')
    if (!context) {
      reject(new Error('No se pudo procesar la fotografía en este navegador.'))
      return
    }
    context.drawImage(source, 0, 0, width, height)
    const encode = (quality) => {
      canvas.toBlob((blob) => {
        if (!blob) { reject(new Error('No se pudo generar la fotografía. Intenta de nuevo.')); return }
        if (blob.size > MAX_BYTES && quality > 0.65) { encode(0.65); return }
        if (blob.size > MAX_BYTES) { reject(new Error('La fotografía supera 5 MB. Intenta acercarte o tomarla de nuevo.')); return }
        resolve(new File([blob], 'producto.jpg', { type: 'image/jpeg' }))
      }, 'image/jpeg', quality)
    }
    encode(0.85)
  })
}

async function normalizeCapturedFile(file) {
  if (ALLOWED_TYPES.includes(file.type) && file.size <= MAX_BYTES) return file
  if (!file.type.startsWith('image/') || file.type === 'image/svg+xml') {
    throw new Error('Solo se permiten fotografías JPG, PNG o WebP.')
  }
  const objectUrl = URL.createObjectURL(file)
  try {
    const image = await new Promise((resolve, reject) => {
      const element = new Image()
      element.onload = () => resolve(element)
      element.onerror = () => reject(new Error('No se pudo procesar la fotografía tomada.'))
      element.src = objectUrl
    })
    return await renderToJpegFile(image, image.naturalWidth, image.naturalHeight)
  } finally {
    URL.revokeObjectURL(objectUrl)
  }
}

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

export default function InventoryProductPhoto({ product, canUpload, onUpload, disabled }) {
  const [error, setError] = useState(null)
  const [startingCamera, setStartingCamera] = useState(false)
  const [cameraOpen, setCameraOpen] = useState(false)
  const [captured, setCaptured] = useState(null)
  const [uploading, setUploading] = useState(false)
  const mounted = useRef(true)
  const videoRef = useRef(null)
  const streamRef = useRef(null)
  const inputRef = useRef(null)

  const stopCamera = useCallback(() => {
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) track.stop()
      streamRef.current = null
    }
    if (videoRef.current) videoRef.current.srcObject = null
    setCameraOpen(false)
  }, [])

  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false; stopCamera() }
  }, [stopCamera])

  useEffect(() => {
    if (!canUpload) { stopCamera(); setCaptured(null) }
  }, [canUpload, stopCamera])

  useEffect(() => {
    if (!cameraOpen || !videoRef.current || !streamRef.current) return
    const video = videoRef.current
    video.srcObject = streamRef.current
    const playPromise = video.play?.()
    if (playPromise && typeof playPromise.catch === 'function') playPromise.catch(() => {})
  }, [cameraOpen])

  async function openCamera() {
    setError(null)
    setCaptured(null)
    stopCamera()
    const mediaDevices = navigator.mediaDevices
    if (!mediaDevices?.getUserMedia) {
      inputRef.current?.click()
      return
    }
    setStartingCamera(true)
    try {
      let stream
      try {
        stream = await mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false })
      } catch (failure) {
        if (failure?.name === 'OverconstrainedError') {
          stream = await mediaDevices.getUserMedia({ video: true, audio: false })
        } else {
          throw failure
        }
      }
      if (!mounted.current) {
        for (const track of stream.getTracks()) track.stop()
        return
      }
      streamRef.current = stream
      setCameraOpen(true)
    } catch (failure) {
      if (mounted.current) setError(cameraErrorMessage(failure))
    } finally {
      if (mounted.current) setStartingCamera(false)
    }
  }

  async function captureFrame() {
    const video = videoRef.current
    if (!video) return
    setError(null)
    try {
      const file = await renderToJpegFile(video, video.videoWidth, video.videoHeight)
      stopCamera()
      setCaptured({ file, operacionId: inventoryOperationId() })
    } catch (failure) {
      setError(failure.message || 'No se pudo tomar la fotografía.')
    }
  }

  async function handleNativeCapture(event) {
    const rawFile = event.target.files?.[0]
    event.target.value = ''
    if (!rawFile) return
    setError(null)
    try {
      const file = await normalizeCapturedFile(rawFile)
      setCaptured({ file, operacionId: inventoryOperationId() })
    } catch (failure) {
      setError(failure.message || 'Solo se permiten fotografías JPG, PNG o WebP de hasta 5 MB.')
    }
  }

  async function uploadCaptured() {
    if (!captured || uploading) return
    setError(null)
    setUploading(true)
    try {
      await onUpload(product, captured.file, captured.operacionId)
      if (mounted.current) setCaptured(null)
    } catch (failure) {
      if (mounted.current) setError(failure?.response?.data?.error || failure?.message || inventoryError(failure))
    } finally {
      if (mounted.current) setUploading(false)
    }
  }

  function cancelCapture() {
    setError(null)
    stopCamera()
    setCaptured(null)
  }

  if (!canUpload && !product.foto) return null

  const busy = disabled || uploading || startingCamera

  return <div className="inventory-product-photo mt-4 grid gap-3">
    {!cameraOpen && <InventoryPhotoPreview foto={captured ? null : product.foto} description={product.descripcion} file={captured?.file} />}
    {cameraOpen && <div className="inventory-camera-viewfinder">
      <video ref={videoRef} autoPlay playsInline muted aria-label={`Cámara para ${product.descripcion}`} />
      <div className="inventory-photo-actions flex flex-wrap gap-2">
        <Button type="button" className="gap-2" disabled={busy} onClick={captureFrame}><Camera aria-hidden="true" className="h-4 w-4" />Tomar foto</Button>
        <Button type="button" variant="outline" className="gap-2" disabled={busy} onClick={cancelCapture}><X aria-hidden="true" className="h-4 w-4" />Cancelar</Button>
      </div>
    </div>}
    {captured && !cameraOpen && <>
      <p role="status" className="text-sm text-muted-foreground">Foto lista para subir al servidor. No se guarda en este dispositivo.</p>
      <div className="inventory-photo-actions flex flex-wrap gap-2">
        <Button type="button" className="gap-2" disabled={busy} onClick={uploadCaptured}><Upload aria-hidden="true" className="h-4 w-4" />{uploading ? 'Subiendo fotografía…' : 'Subir fotografía'}</Button>
        <Button type="button" variant="outline" className="gap-2" disabled={busy} onClick={openCamera}><Camera aria-hidden="true" className="h-4 w-4" />Tomar otra</Button>
        <Button type="button" variant="ghost" className="gap-2" disabled={busy} onClick={cancelCapture}><X aria-hidden="true" className="h-4 w-4" />Cancelar</Button>
      </div>
    </>}
    {canUpload && !cameraOpen && !captured && <div className="inventory-photo-actions flex flex-wrap gap-2">
      <input ref={inputRef} type="file" accept="image/*" capture="environment" aria-label={`Tomar fotografía de ${product.descripcion}`} className="sr-only" tabIndex={-1} disabled={busy} onChange={handleNativeCapture} />
      <Button type="button" variant="outline" className="gap-2" disabled={busy} onClick={openCamera}><Camera aria-hidden="true" className="h-4 w-4" />{startingCamera ? 'Abriendo cámara…' : product.foto ? 'Cambiar fotografía' : 'Tomar fotografía'}</Button>
    </div>}
    {error && <p role="alert" className="break-words text-sm text-destructive">{error}</p>}
  </div>
}
