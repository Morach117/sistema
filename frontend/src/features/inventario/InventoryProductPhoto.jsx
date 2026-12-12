import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { Camera, Check, ImageOff, Upload, X } from 'lucide-react'
import api from '@/lib/api'
import { Button, buttonVariants } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { inventoryOperationId } from './inventoryOffline'
import { inventoryError } from './inventoryUtils'

const ALLOWED_TYPES = ['image/jpeg', 'image/png', 'image/webp']
const MAX_BYTES = 5 * 1024 * 1024
const MAX_DIMENSION = 1600
const REENCODE_THRESHOLD_BYTES = 400 * 1024

function shouldUseNativeCamera() {
  if (typeof navigator === 'undefined') return true
  if (!navigator.mediaDevices?.getUserMedia) return true
  return /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || '')
}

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

function asciiAt(bytes, start, end) {
  let out = ''
  for (let index = start; index < end && index < bytes.length; index += 1) {
    out += String.fromCharCode(bytes[index])
  }
  return out
}

function detectMimeFromBytes(bytes) {
  if (bytes.length >= 24 &&
    bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 &&
    bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a &&
    asciiAt(bytes, 12, 16) === 'IHDR') {
    return 'image/png'
  }
  if (bytes.length >= 12 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg'
  }
  if (bytes.length >= 20 &&
    asciiAt(bytes, 0, 4) === 'RIFF' && asciiAt(bytes, 8, 12) === 'WEBP' &&
    ['VP8 ', 'VP8L', 'VP8X'].includes(asciiAt(bytes, 12, 16))) {
    return 'image/webp'
  }
  return null
}

function looksLikeSvg(bytes, file) {
  if (file.type === 'image/svg+xml' || /\.svg$/i.test(file.name || '')) return true
  const head = asciiAt(bytes, 0, 128).trimStart().toLowerCase()
  return head.startsWith('<svg') || head.startsWith('<?xml')
}

function hasCleanJpegEnding(bytes) {
  return bytes.length >= 12 && bytes[bytes.length - 2] === 0xff && bytes[bytes.length - 1] === 0xd9
}

function extensionForMime(mime) {
  if (mime === 'image/png') return 'png'
  if (mime === 'image/webp') return 'webp'
  return 'jpg'
}

async function readFileBytes(file) {
  if (typeof file.arrayBuffer === 'function') return new Uint8Array(await file.arrayBuffer())
  if (typeof FileReader !== 'undefined') {
    return new Promise((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(new Uint8Array(reader.result))
      reader.onerror = () => reject(new Error('No se pudo leer la fotografía tomada.'))
      reader.readAsArrayBuffer(file)
    })
  }
  return new Uint8Array(await new Response(file).arrayBuffer())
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

async function decodeAndCompressToJpeg(blob) {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(blob)
      try {
        return await renderToJpegFile(bitmap, bitmap.width, bitmap.height)
      } finally {
        bitmap.close?.()
      }
    } catch {
      // Fall back to HTMLImageElement if createImageBitmap cannot decode this camera image.
    }
  }
  const objectUrl = URL.createObjectURL(blob)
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

async function normalizeCapturedFile(rawFile) {
  // Read bytes immediately into RAM so Android Chrome cannot revoke the temporary content:// handle later.
  const bytes = await readFileBytes(rawFile)
  if (!bytes.length) throw new Error('La fotografía está vacía. Intenta tomarla de nuevo.')
  if (looksLikeSvg(bytes, rawFile)) throw new Error('Solo se permiten fotografías JPG, PNG o WebP.')

  const detectedMime = detectMimeFromBytes(bytes)
  const memoryBlob = new Blob([bytes], { type: detectedMime || rawFile.type || 'image/jpeg' })
  const needsReencode =
    !detectedMime ||
    bytes.byteLength > MAX_BYTES ||
    (detectedMime === 'image/jpeg' && (bytes.byteLength > REENCODE_THRESHOLD_BYTES || !hasCleanJpegEnding(bytes)))

  if (needsReencode) {
    try {
      return await decodeAndCompressToJpeg(memoryBlob)
    } catch (failure) {
      if (detectedMime && ALLOWED_TYPES.includes(detectedMime) && bytes.byteLength <= MAX_BYTES) {
        return new File([bytes], `producto.${extensionForMime(detectedMime)}`, { type: detectedMime })
      }
      if (!detectedMime && (!rawFile.type || !rawFile.type.startsWith('image/'))) {
        throw new Error('Solo se permiten fotografías JPG, PNG o WebP.')
      }
      throw failure
    }
  }

  return new File([bytes], `producto.${extensionForMime(detectedMime)}`, { type: detectedMime })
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
  const inputId = useId()
  const [error, setError] = useState(null)
  const [startingCamera, setStartingCamera] = useState(false)
  const [processingCapture, setProcessingCapture] = useState(false)
  const [cameraOpen, setCameraOpen] = useState(false)
  const [captured, setCaptured] = useState(null)
  const [uploading, setUploading] = useState(false)
  const [savedNotice, setSavedNotice] = useState(false)
  const mounted = useRef(true)
  const videoRef = useRef(null)
  const streamRef = useRef(null)
  const inputRef = useRef(null)
  const useNativeCamera = shouldUseNativeCamera()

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

  async function openLiveCamera() {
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

  async function sendPhoto(entry) {
    if (!entry || uploading) return false
    if (typeof onUpload !== 'function') {
      if (mounted.current) setError('No se pudo preparar el envío de la fotografía. Intenta de nuevo.')
      return false
    }
    setError(null)
    setSavedNotice(false)
    setUploading(true)
    try {
      const confirmed = await onUpload(product, entry.file, entry.operacionId)
      if (!confirmed?.foto?.id) {
        throw new Error('El servidor no confirmó el guardado de la fotografía. Intenta de nuevo.')
      }
      if (mounted.current) {
        setCaptured(null)
        setSavedNotice(true)
      }
      return true
    } catch (failure) {
      if (mounted.current) setError(failure?.response?.data?.error || failure?.message || inventoryError(failure))
      return false
    } finally {
      if (mounted.current) setUploading(false)
    }
  }

  async function handleNativeCapture(event) {
    const input = event.target
    const rawFile = input.files?.[0]
    if (!rawFile) return
    setError(null)
    setSavedNotice(false)
    setProcessingCapture(true)
    let entry = null
    try {
      const file = await normalizeCapturedFile(rawFile)
      entry = { file, operacionId: inventoryOperationId() }
      if (mounted.current) setCaptured(entry)
    } catch (failure) {
      if (mounted.current) setError(failure.message || 'Solo se permiten fotografías JPG, PNG o WebP de hasta 5 MB.')
    } finally {
      input.value = ''
      if (mounted.current) setProcessingCapture(false)
    }
    if (entry && mounted.current) {
      await sendPhoto(entry)
    }
  }

  async function uploadCaptured() {
    await sendPhoto(captured)
  }

  function cancelCapture() {
    setError(null)
    stopCamera()
    setCaptured(null)
  }

  if (!canUpload && !product.foto) return null

  const busy = disabled || uploading || startingCamera || processingCapture
  const triggerLabel = processingCapture
    ? 'Procesando foto…'
    : startingCamera
      ? 'Abriendo cámara…'
      : product.foto
        ? 'Cambiar fotografía'
        : 'Tomar fotografía'

  return <div className="inventory-product-photo mt-4 grid gap-3">
    {canUpload && <input id={inputId} ref={inputRef} type="file" accept="image/*" capture="environment" aria-label={`Tomar fotografía de ${product.descripcion}`} className="inventory-camera-input" disabled={busy} onChange={handleNativeCapture} />}
    {!cameraOpen && <InventoryPhotoPreview foto={captured ? null : product.foto} description={product.descripcion} file={captured?.file} />}
    {cameraOpen && <div className="inventory-camera-viewfinder">
      <video ref={videoRef} autoPlay playsInline muted aria-label={`Cámara para ${product.descripcion}`} />
      <div className="inventory-photo-actions flex flex-wrap gap-2">
        <Button type="button" className="gap-2" disabled={busy} onClick={captureFrame}><Camera aria-hidden="true" className="h-4 w-4" />Tomar foto</Button>
        <Button type="button" variant="outline" className="gap-2" disabled={busy} onClick={cancelCapture}><X aria-hidden="true" className="h-4 w-4" />Cancelar</Button>
      </div>
    </div>}
    {captured && !cameraOpen && <>
      <p role="status" className="text-sm text-muted-foreground">{uploading ? 'Subiendo fotografía al servidor…' : error ? 'La foto aún no llega al servidor. Reintenta o tómala de nuevo.' : 'Foto lista para subir al servidor. No se guarda en este dispositivo.'}</p>
      <div className="inventory-photo-actions flex flex-wrap gap-2">
        <Button type="button" className="gap-2" disabled={busy} onClick={uploadCaptured}><Upload aria-hidden="true" className="h-4 w-4" />{uploading ? 'Subiendo fotografía…' : error ? 'Reintentar subida' : 'Subir fotografía'}</Button>
        {useNativeCamera
          ? <label htmlFor={inputId} className={cn(buttonVariants({ variant: 'outline' }), 'inventory-camera-trigger gap-2', busy && 'pointer-events-none opacity-50')} aria-disabled={busy || undefined}><Camera aria-hidden="true" className="h-4 w-4" />Tomar otra</label>
          : <Button type="button" variant="outline" className="gap-2" disabled={busy} onClick={openLiveCamera}><Camera aria-hidden="true" className="h-4 w-4" />Tomar otra</Button>}
        <Button type="button" variant="ghost" className="gap-2" disabled={busy} onClick={cancelCapture}><X aria-hidden="true" className="h-4 w-4" />Cancelar</Button>
      </div>
    </>}
    {savedNotice && !captured && !cameraOpen && <p role="status" className="flex items-center gap-1.5 text-sm font-medium text-success"><Check aria-hidden="true" className="h-4 w-4" />Fotografía guardada en el servidor.</p>}
    {canUpload && !cameraOpen && !captured && <div className="inventory-photo-actions flex flex-wrap gap-2">
      {useNativeCamera
        ? <label htmlFor={inputId} className={cn(buttonVariants({ variant: 'outline' }), 'inventory-camera-trigger gap-2', busy && 'pointer-events-none opacity-50')} aria-disabled={busy || undefined}><Camera aria-hidden="true" className="h-4 w-4" />{triggerLabel}</label>
        : <Button type="button" variant="outline" className="gap-2" disabled={busy} onClick={openLiveCamera}><Camera aria-hidden="true" className="h-4 w-4" />{triggerLabel}</Button>}
    </div>}
    {error && <p role="alert" className="break-words text-sm text-destructive">{error}</p>}
  </div>
}
