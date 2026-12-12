import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import '@testing-library/jest-dom/vitest'
import { afterEach, expect, it, vi } from 'vitest'
import api from '@/lib/api'
import InventoryProductPhoto, { InventoryPhotoPreview } from './InventoryProductPhoto'

const product = { id: 3, descripcion: 'Cuaderno profesional', foto: null }
const originalMediaDevices = Object.getOwnPropertyDescriptor(navigator, 'mediaDevices')
const originalUserAgent = Object.getOwnPropertyDescriptor(navigator, 'userAgent')
const validJpegBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0xff, 0xd9])

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  if (originalMediaDevices) Object.defineProperty(navigator, 'mediaDevices', originalMediaDevices)
  else delete navigator.mediaDevices
  if (originalUserAgent) Object.defineProperty(navigator, 'userAgent', originalUserAgent)
})

it('only offers camera capture to an allowed user and configures direct rear camera capture', () => {
  const { rerender } = render(<InventoryProductPhoto product={product} canUpload={false} />)
  expect(screen.queryByText(/Tomar fotografía/)).not.toBeInTheDocument()
  rerender(<InventoryProductPhoto product={product} canUpload onUpload={vi.fn()} />)
  const input = screen.getByLabelText(/Tomar fotografía de Cuaderno profesional/)
  expect(input).toBeEnabled()
  expect(input).toHaveAttribute('capture', 'environment')
  expect(input).toHaveAttribute('accept', 'image/*')
})

it('opens the live camera on desktop, captures in memory, stops tracks, and uploads straight to the server', async () => {
  const stop = vi.fn()
  const stream = { getTracks: () => [{ stop }] }
  const getUserMedia = vi.fn().mockResolvedValue(stream)
  Object.defineProperty(navigator, 'userAgent', { configurable: true, value: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/130.0.0.0' })
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia } })
  Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: vi.fn(() => 'blob:captured') })
  Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: vi.fn() })
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined)
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage: vi.fn() })
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((callback) => {
    callback(new Blob([validJpegBytes], { type: 'image/jpeg' }))
  })
  const upload = vi.fn().mockResolvedValue({ id: 3, foto: { id: 10 } })

  render(<InventoryProductPhoto product={product} canUpload onUpload={upload} />)
  fireEvent.click(screen.getByRole('button', { name: 'Tomar fotografía' }))

  const video = await screen.findByLabelText(/Cámara para Cuaderno profesional/)
  expect(getUserMedia).toHaveBeenCalledWith({ video: { facingMode: { ideal: 'environment' } }, audio: false })
  Object.defineProperty(video, 'videoWidth', { configurable: true, value: 1280 })
  Object.defineProperty(video, 'videoHeight', { configurable: true, value: 720 })

  fireEvent.click(screen.getByRole('button', { name: 'Tomar foto' }))
  await waitFor(() => expect(screen.getByRole('img', { name: /Cuaderno profesional/ })).toHaveAttribute('src', 'blob:captured'))
  expect(stop).toHaveBeenCalledOnce()
  expect(screen.getByText(/No se guarda en este dispositivo/)).toBeVisible()
  expect(upload).not.toHaveBeenCalled()

  fireEvent.click(screen.getByRole('button', { name: 'Subir fotografía' }))
  await waitFor(() => expect(upload).toHaveBeenCalledTimes(1))
  expect(upload.mock.calls[0][0]).toEqual(product)
  expect(upload.mock.calls[0][1]).toBeInstanceOf(File)
  expect(upload.mock.calls[0][1].type).toBe('image/jpeg')
  expect(upload.mock.calls[0][2]).toEqual(expect.any(String))
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Subir fotografía' })).not.toBeInTheDocument())
  expect(screen.getByText('Fotografía guardada en el servidor.')).toBeVisible()
})

it('uses native camera label on Android Chrome (Xiaomi/Honor/Samsung), handles empty MIME type, and auto-uploads immediately', async () => {
  Object.defineProperty(navigator, 'userAgent', { configurable: true, value: 'Mozilla/5.0 (Linux; Android 14; 2312DRA50G) AppleWebKit/537.36 Chrome/130.0.0.0 Mobile Safari/537.36' })
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: vi.fn() } })
  Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: vi.fn(() => 'blob:android') })
  Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: vi.fn() })
  const upload = vi.fn().mockResolvedValue({ id: 3, foto: { id: 12 } })

  render(<InventoryProductPhoto product={product} canUpload onUpload={upload} />)
  const input = screen.getByLabelText(/Tomar fotografía de Cuaderno profesional/)
  const trigger = screen.getByText('Tomar fotografía').closest('label')
  expect(trigger).toHaveAttribute('for', input.id)
  expect(input).toHaveAttribute('capture', 'environment')
  expect(input).toHaveAttribute('accept', 'image/*')

  // Xiaomi/Honor/Samsung cameras can return JPEG bytes with an empty File.type.
  const androidPhoto = new File([validJpegBytes], 'IMG_20261207.jpg', { type: '' })
  fireEvent.change(input, { target: { files: [androidPhoto] } })

  await waitFor(() => expect(upload).toHaveBeenCalledTimes(1))
  expect(upload.mock.calls[0][1].type).toBe('image/jpeg')
  expect(await screen.findByText('Fotografía guardada en el servidor.')).toBeVisible()
})

it('shows an error and keeps the photo in memory with retry if mobile auto-upload fails', async () => {
  Object.defineProperty(navigator, 'userAgent', { configurable: true, value: 'Mozilla/5.0 (Linux; Android 14; 2312DRA50G) AppleWebKit/537.36 Chrome/130.0.0.0 Mobile Safari/537.36' })
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: vi.fn() } })
  Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: vi.fn(() => 'blob:retry') })
  Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: vi.fn() })
  const upload = vi.fn()
    .mockRejectedValueOnce(new Error('Sin conexión temporal con el servidor.'))
    .mockResolvedValueOnce({ id: 3, foto: { id: 15 } })

  render(<InventoryProductPhoto product={product} canUpload onUpload={upload} />)
  const input = screen.getByLabelText(/Tomar fotografía de Cuaderno profesional/)
  fireEvent.change(input, { target: { files: [new File([validJpegBytes], 'IMG_RETRY.jpg', { type: 'image/jpeg' })] } })

  expect(await screen.findByRole('alert')).toHaveTextContent('Sin conexión temporal con el servidor.')
  const retryButton = screen.getByRole('button', { name: 'Reintentar subida' })
  expect(retryButton).toBeEnabled()
  const retake = screen.getByText('Tomar otra').closest('label')
  expect(retake).toHaveAttribute('for', input.id)
  expect(document.getElementById(input.id)).toBe(input)

  fireEvent.click(retryButton)
  await waitFor(() => expect(upload).toHaveBeenCalledTimes(2))
  expect(upload.mock.calls[1][2]).toBe(upload.mock.calls[0][2])
  expect(await screen.findByText('Fotografía guardada en el servidor.')).toBeVisible()
})

it('shows a clear camera error on desktop when permission is denied instead of opening a gallery', async () => {
  const denied = Object.assign(new Error('Permission denied'), { name: 'NotAllowedError' })
  Object.defineProperty(navigator, 'userAgent', { configurable: true, value: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/130.0.0.0' })
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: vi.fn().mockRejectedValue(denied) } })
  render(<InventoryProductPhoto product={product} canUpload onUpload={vi.fn()} />)
  fireEvent.click(screen.getByRole('button', { name: 'Tomar fotografía' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('Permiso de cámara denegado')
})

it('falls back to native camera capture when getUserMedia is unavailable, rejects non-photo files, and auto-uploads valid photos', async () => {
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: undefined })
  Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: vi.fn(() => 'blob:native') })
  Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: vi.fn() })
  const upload = vi.fn().mockResolvedValue({ id: 3, foto: { id: 11 } })

  render(<InventoryProductPhoto product={product} canUpload onUpload={upload} />)
  const input = screen.getByLabelText(/Tomar fotografía de Cuaderno profesional/)

  fireEvent.change(input, { target: { files: [new File(['<svg></svg>'], 'script.svg', { type: 'image/svg+xml' })] } })
  expect(await screen.findByRole('alert')).toHaveTextContent('JPG, PNG o WebP')
  expect(upload).not.toHaveBeenCalled()

  fireEvent.change(input, { target: { files: [new File([validJpegBytes], 'camara.jpg', { type: 'image/jpeg' })] } })
  await waitFor(() => expect(upload).toHaveBeenCalledTimes(1))
  expect(await screen.findByText('Fotografía guardada en el servidor.')).toBeVisible()
})

it('loads stored photos through the authenticated API instead of an unprotected image URL', async () => {
  Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: vi.fn(() => 'blob:protected') })
  Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: vi.fn() })
  const request = vi.spyOn(api, 'get').mockResolvedValue({ data: new Blob([validJpegBytes], { type: 'image/jpeg' }) })
  render(<InventoryPhotoPreview foto={{ id: 9, url: '/api/inventario/fotografias/9/archivo' }} description="Cuaderno profesional" />)
  await waitFor(() => expect(screen.getByRole('img')).toHaveAttribute('src', 'blob:protected'))
  expect(request).toHaveBeenCalledWith('/api/inventario/fotografias/9/archivo', expect.objectContaining({ responseType: 'blob' }))
})
