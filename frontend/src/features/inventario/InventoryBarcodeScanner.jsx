import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { Camera, Flashlight, FlashlightOff, Loader2, ScanBarcode, X } from 'lucide-react'
import { Button, buttonVariants } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { cn } from '@/lib/utils'
import { decodeBarcodeFromFile, decodeBarcodeFromVideo } from './barcodeDecoder'

const SCAN_INTERVAL_MS = 180

function canOpenLiveCamera() {
  return typeof navigator !== 'undefined' && typeof navigator.mediaDevices?.getUserMedia === 'function'
}

function cameraErrorMessage(failure) {
  const name = failure?.name || ''
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
    return 'Permiso de cámara denegado. Habilita la cámara en el navegador o usa «Tomar foto del código».'
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return 'No se encontró una cámara trasera disponible.'
  }
  if (name === 'NotReadableError' || name === 'TrackStartError') {
    return 'La cámara está ocupada por otra aplicación. Ciérrala e intenta de nuevo.'
  }
  return 'No se pudo iniciar la cámara en vivo. Puedes usar «Tomar foto del código».'
}

export default function InventoryBarcodeScanner({ onDetected, disabled = false }) {
  const inputId = useId()
  const [open, setOpen] = useState(false)
  const [starting, setStarting] = useState(false)
  const [decodingPhoto, setDecodingPhoto] = useState(false)
  const [error, setError] = useState(null)
  const [torchSupported, setTorchSupported] = useState(false)
  const [torchOn, setTorchOn] = useState(false)
  const videoRef = useRef(null)
  const streamRef = useRef(null)
  const canvasRef = useRef(null)
  const mounted = useRef(true)
  const liveAvailable = canOpenLiveCamera()

  const stopCamera = useCallback(() => {
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) track.stop()
      streamRef.current = null
    }
    if (videoRef.current) videoRef.current.srcObject = null
    setTorchSupported(false)
    setTorchOn(false)
  }, [])

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      stopCamera()
    }
  }, [stopCamera])

  const handleCode = useCallback((code) => {
    stopCamera()
    setOpen(false)
    setError(null)
    if (typeof navigator !== 'undefined') navigator.vibrate?.(60)
    onDetected?.(code)
  }, [onDetected, stopCamera])

  useEffect(() => {
    if (!open || !liveAvailable) return undefined
    let active = true
    let scanTimer = null
    let scanning = false

    async function start() {
      setStarting(true)
      setError(null)
      try {
        let stream
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
            audio: false,
          })
        } catch (firstFailure) {
          if (firstFailure?.name === 'OverconstrainedError') {
            try {
              stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false })
            } catch {
              stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false })
            }
          } else {
            throw firstFailure
          }
        }
        if (!active || !mounted.current) {
          for (const track of stream.getTracks()) track.stop()
          return
        }
        streamRef.current = stream
        const [track] = stream.getVideoTracks?.() || []
        const capabilities = track?.getCapabilities?.()
        if (capabilities?.torch) setTorchSupported(true)
        if (capabilities?.focusMode?.includes?.('continuous')) {
          track.applyConstraints?.({ advanced: [{ focusMode: 'continuous' }] }).catch(() => {})
        }
        const video = videoRef.current
        if (video) {
          video.srcObject = stream
          const playPromise = video.play?.()
          if (playPromise && typeof playPromise.catch === 'function') await playPromise.catch(() => {})
        }
        if (!canvasRef.current) canvasRef.current = document.createElement('canvas')
        scanTimer = setInterval(async () => {
          if (!active || scanning || !videoRef.current) return
          scanning = true
          try {
            const code = await decodeBarcodeFromVideo(videoRef.current, canvasRef.current)
            if (active && code) handleCode(code)
          } catch {
            // Keep scanning next frame.
          } finally {
            scanning = false
          }
        }, SCAN_INTERVAL_MS)
      } catch (failure) {
        if (active && mounted.current) setError(cameraErrorMessage(failure))
      } finally {
        if (active && mounted.current) setStarting(false)
      }
    }

    start()
    return () => {
      active = false
      if (scanTimer) clearInterval(scanTimer)
      stopCamera()
    }
  }, [handleCode, liveAvailable, open, stopCamera])

  async function toggleTorch() {
    const track = streamRef.current?.getVideoTracks?.()[0]
    if (!track || !torchSupported) return
    const next = !torchOn
    try {
      await track.applyConstraints({ advanced: [{ torch: next }] })
      setTorchOn(next)
    } catch {
      setTorchSupported(false)
    }
  }

  async function handlePhotoCapture(event) {
    const input = event.target
    const file = input.files?.[0]
    if (!file) return
    setError(null)
    setDecodingPhoto(true)
    try {
      const code = await decodeBarcodeFromFile(file)
      if (!mounted.current) return
      if (code) {
        handleCode(code)
      } else {
        setError('No se detectó ningún código de barras. Acércate al código con buena luz e intenta de nuevo.')
      }
    } catch (failure) {
      if (mounted.current) setError(failure?.message || 'No se pudo leer el código de barras de la fotografía.')
    } finally {
      input.value = ''
      if (mounted.current) setDecodingPhoto(false)
    }
  }

  const busy = disabled || decodingPhoto

  return (
    <div className="inventory-barcode-control">
      <input
        id={inputId}
        type="file"
        accept="image/*"
        capture="environment"
        aria-label="Escanear código de barras con cámara"
        className="inventory-camera-input"
        disabled={busy}
        onChange={handlePhotoCapture}
      />
      {liveAvailable ? (
        <Button
          type="button"
          variant="outline"
          className="inventory-barcode-trigger"
          disabled={busy}
          aria-label="Escanear código de barras"
          title="Escanear código de barras con la cámara"
          onClick={() => { setError(null); setOpen(true) }}
        >
          {decodingPhoto ? <Loader2 aria-hidden="true" className="h-5 w-5 animate-spin" /> : <ScanBarcode aria-hidden="true" className="h-5 w-5" />}
          <span className="inventory-barcode-trigger-label">{decodingPhoto ? 'Leyendo…' : 'Escanear'}</span>
        </Button>
      ) : (
        <label
          htmlFor={inputId}
          title="Escanear código de barras con la cámara"
          aria-disabled={busy || undefined}
          className={cn(buttonVariants({ variant: 'outline' }), 'inventory-barcode-trigger', busy && 'pointer-events-none opacity-50')}
        >
          {decodingPhoto ? <Loader2 aria-hidden="true" className="h-5 w-5 animate-spin" /> : <ScanBarcode aria-hidden="true" className="h-5 w-5" />}
          <span className="inventory-barcode-trigger-label">{decodingPhoto ? 'Leyendo…' : 'Escanear'}</span>
        </label>
      )}
      {!open && error && <p role="alert" className="inventory-barcode-inline-error text-xs text-destructive">{error}</p>}
      {open && (
        <Dialog open={open} onOpenChange={(nextOpen) => { if (!nextOpen) { stopCamera(); setOpen(false) } }}>
          <DialogContent showCloseButton={false} className="inventory-barcode-dialog bg-card p-4 sm:p-5">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <ScanBarcode aria-hidden="true" className="h-5 w-5" />
                Lector de código de barras
              </DialogTitle>
              <DialogDescription>
                Apunta la cámara trasera al código de barras del producto. Al detectarlo se buscará automáticamente.
              </DialogDescription>
            </DialogHeader>
            <div className="inventory-barcode-stage">
              <video ref={videoRef} autoPlay playsInline muted aria-label="Cámara del lector de código de barras" />
              <div className="inventory-barcode-guide" aria-hidden="true" />
              {starting && <p role="status" className="inventory-barcode-status">Abriendo cámara…</p>}
            </div>
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
            <div className="inventory-barcode-actions">
              {torchSupported && (
                <Button type="button" variant="outline" className="gap-2" onClick={toggleTorch}>
                  {torchOn ? <FlashlightOff aria-hidden="true" className="h-4 w-4" /> : <Flashlight aria-hidden="true" className="h-4 w-4" />}
                  {torchOn ? 'Apagar linterna' : 'Linterna'}
                </Button>
              )}
              <label
                htmlFor={inputId}
                aria-disabled={decodingPhoto || undefined}
                className={cn(buttonVariants({ variant: 'outline' }), 'inventory-camera-trigger gap-2', decodingPhoto && 'pointer-events-none opacity-50')}
              >
                <Camera aria-hidden="true" className="h-4 w-4" />
                {decodingPhoto ? 'Leyendo código…' : 'Tomar foto del código'}
              </label>
              <Button type="button" variant="ghost" className="ml-auto gap-2" onClick={() => { stopCamera(); setOpen(false) }}>
                <X aria-hidden="true" className="h-4 w-4" />Cerrar
              </Button>
            </div>
          </DialogContent>
        </Dialog>
      )}
    </div>
  )
}
