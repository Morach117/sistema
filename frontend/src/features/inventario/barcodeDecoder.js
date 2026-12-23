const NATIVE_FORMATS = [
  'ean_13',
  'ean_8',
  'upc_a',
  'upc_e',
  'code_128',
  'code_39',
  'code_93',
  'itf',
  'codabar',
  'qr_code',
]

let nativeDetectorPromise = null
let zxingReaderPromise = null

async function getNativeDetector() {
  if (typeof window === 'undefined' || typeof window.BarcodeDetector !== 'function') return null
  if (!nativeDetectorPromise) {
    nativeDetectorPromise = (async () => {
      try {
        if (typeof window.BarcodeDetector.getSupportedFormats === 'function') {
          const supported = await window.BarcodeDetector.getSupportedFormats()
          const formats = NATIVE_FORMATS.filter((format) => supported.includes(format))
          if (!formats.length) return null
          return new window.BarcodeDetector({ formats })
        }
        return new window.BarcodeDetector({ formats: NATIVE_FORMATS })
      } catch {
        return null
      }
    })()
  }
  return nativeDetectorPromise
}

async function getZxingModule() {
  if (!zxingReaderPromise) {
    zxingReaderPromise = import('@zxing/library').then((mod) => {
      const { BarcodeFormat, BinaryBitmap, DecodeHintType, GlobalHistogramBinarizer, HybridBinarizer, MultiFormatReader, RGBLuminanceSource } = mod
      const hints = new Map()
      hints.set(DecodeHintType.TRY_HARDER, true)
      hints.set(DecodeHintType.POSSIBLE_FORMATS, [
        BarcodeFormat.EAN_13,
        BarcodeFormat.EAN_8,
        BarcodeFormat.UPC_A,
        BarcodeFormat.UPC_E,
        BarcodeFormat.CODE_128,
        BarcodeFormat.CODE_39,
        BarcodeFormat.CODE_93,
        BarcodeFormat.ITF,
        BarcodeFormat.CODABAR,
        BarcodeFormat.QR_CODE,
      ])
      const reader = new MultiFormatReader()
      reader.setHints(hints)
      return { reader, BinaryBitmap, GlobalHistogramBinarizer, HybridBinarizer, RGBLuminanceSource }
    })
  }
  return zxingReaderPromise
}

function cleanBarcodeValue(raw) {
  const value = String(raw ?? '').replace(/[\r\n\t]+/g, '').trim()
  return value || null
}

function decodeWithZxingCanvas(canvas, zxing) {
  const context = canvas.getContext('2d', { willReadFrequently: true })
  if (!context || !canvas.width || !canvas.height) return null
  const { data, width, height } = context.getImageData(0, 0, canvas.width, canvas.height)
  const luminances = new Uint8ClampedArray(width * height)
  for (let pixel = 0, offset = 0; pixel < luminances.length; pixel += 1, offset += 4) {
    luminances[pixel] = (data[offset] + (data[offset + 1] << 1) + data[offset + 2]) >> 2
  }
  const source = new zxing.RGBLuminanceSource(luminances, width, height)
  for (const Binarizer of [zxing.HybridBinarizer, zxing.GlobalHistogramBinarizer]) {
    try {
      const bitmap = new zxing.BinaryBitmap(new Binarizer(source))
      const result = zxing.reader.decodeWithState(bitmap)
      const text = cleanBarcodeValue(result?.getText?.())
      if (text) return text
    } catch {
      // Not found with this binarizer; continue to next pass.
    } finally {
      zxing.reader.reset?.()
    }
  }
  return null
}

function createCroppedCanvas(sourceCanvas, cropRatioX, cropRatioY) {
  const sx = Math.round(sourceCanvas.width * (1 - cropRatioX) / 2)
  const sy = Math.round(sourceCanvas.height * (1 - cropRatioY) / 2)
  const sw = Math.max(1, Math.round(sourceCanvas.width * cropRatioX))
  const sh = Math.max(1, Math.round(sourceCanvas.height * cropRatioY))
  const canvas = document.createElement('canvas')
  canvas.width = sw
  canvas.height = sh
  const context = canvas.getContext('2d', { willReadFrequently: true })
  if (!context) return null
  context.drawImage(sourceCanvas, sx, sy, sw, sh, 0, 0, sw, sh)
  return canvas
}

function createRotatedCanvas(sourceCanvas) {
  const canvas = document.createElement('canvas')
  canvas.width = sourceCanvas.height
  canvas.height = sourceCanvas.width
  const context = canvas.getContext('2d', { willReadFrequently: true })
  if (!context) return null
  context.translate(canvas.width / 2, canvas.height / 2)
  context.rotate(Math.PI / 2)
  context.drawImage(sourceCanvas, -sourceCanvas.width / 2, -sourceCanvas.height / 2)
  return canvas
}

export async function decodeBarcodeFromCanvas(canvas, { thorough = false } = {}) {
  const detector = await getNativeDetector()
  if (detector) {
    try {
      const hits = await detector.detect(canvas)
      const hit = hits?.find((entry) => cleanBarcodeValue(entry?.rawValue))
      if (hit) return cleanBarcodeValue(hit.rawValue)
    } catch {
      // Fall through to ZXing decoder.
    }
  }

  const zxing = await getZxingModule()
  const direct = decodeWithZxingCanvas(canvas, zxing)
  if (direct) return direct

  if (thorough) {
    const cropped = createCroppedCanvas(canvas, 0.8, 0.55)
    if (cropped) {
      const croppedHit = decodeWithZxingCanvas(cropped, zxing)
      if (croppedHit) return croppedHit
    }
    const rotated = createRotatedCanvas(canvas)
    if (rotated) {
      const rotatedHit = decodeWithZxingCanvas(rotated, zxing)
      if (rotatedHit) return rotatedHit
      const rotatedCrop = createCroppedCanvas(rotated, 0.8, 0.55)
      if (rotatedCrop) {
        const rotatedCropHit = decodeWithZxingCanvas(rotatedCrop, zxing)
        if (rotatedCropHit) return rotatedCropHit
      }
    }
  }
  return null
}

export async function decodeBarcodeFromVideo(video, reusableCanvas) {
  if (!video || !video.videoWidth || !video.videoHeight) return null
  const detector = await getNativeDetector()
  if (detector) {
    try {
      const hits = await detector.detect(video)
      const hit = hits?.find((entry) => cleanBarcodeValue(entry?.rawValue))
      if (hit) return cleanBarcodeValue(hit.rawValue)
    } catch {
      // Fall through to canvas decoding.
    }
  }
  const scale = Math.min(1, 1024 / Math.max(video.videoWidth, video.videoHeight))
  const width = Math.max(1, Math.round(video.videoWidth * scale))
  const height = Math.max(1, Math.round(video.videoHeight * scale))
  const canvas = reusableCanvas || document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d', { willReadFrequently: true })
  if (!context) return null
  context.drawImage(video, 0, 0, width, height)
  return decodeBarcodeFromCanvas(canvas, { thorough: false })
}

async function readFileBytes(file) {
  if (typeof file.arrayBuffer === 'function') return new Uint8Array(await file.arrayBuffer())
  if (typeof FileReader !== 'undefined') {
    return new Promise((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(new Uint8Array(reader.result))
      reader.onerror = () => reject(new Error('No se pudo leer la imagen de la cámara.'))
      reader.readAsArrayBuffer(file)
    })
  }
  return new Uint8Array(await new Response(file).arrayBuffer())
}

function drawSourceToCanvas(source, sourceWidth, sourceHeight, maxDimension = 1600) {
  const scale = Math.min(1, maxDimension / Math.max(sourceWidth, sourceHeight))
  const width = Math.max(1, Math.round(sourceWidth * scale))
  const height = Math.max(1, Math.round(sourceHeight * scale))
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d', { willReadFrequently: true })
  if (!context) throw new Error('No se pudo procesar la imagen en este navegador.')
  context.drawImage(source, 0, 0, width, height)
  return canvas
}

export async function decodeBarcodeFromFile(file) {
  const bytes = await readFileBytes(file)
  if (!bytes.length) throw new Error('La captura está vacía. Intenta enfocar el código de barras de nuevo.')
  const blob = new Blob([bytes], { type: file.type || 'image/jpeg' })
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(blob)
      try {
        const canvas = drawSourceToCanvas(bitmap, bitmap.width, bitmap.height)
        return await decodeBarcodeFromCanvas(canvas, { thorough: true })
      } finally {
        bitmap.close?.()
      }
    } catch {
      // Fall back to HTMLImageElement if createImageBitmap fails on this Android OEM image.
    }
  }
  const objectUrl = URL.createObjectURL(blob)
  try {
    const image = await new Promise((resolve, reject) => {
      const element = new Image()
      element.onload = () => resolve(element)
      element.onerror = () => reject(new Error('No se pudo abrir la imagen capturada.'))
      element.src = objectUrl
    })
    const canvas = drawSourceToCanvas(image, image.naturalWidth, image.naturalHeight)
    return await decodeBarcodeFromCanvas(canvas, { thorough: true })
  } finally {
    URL.revokeObjectURL(objectUrl)
  }
}

export function resetBarcodeDecoderCache() {
  nativeDetectorPromise = null
  zxingReaderPromise = null
}
