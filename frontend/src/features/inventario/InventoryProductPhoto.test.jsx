import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import '@testing-library/jest-dom/vitest'
import { afterEach, expect, it, vi } from 'vitest'
import api from '@/lib/api'
import InventoryProductPhoto, { InventoryPhotoPreview } from './InventoryProductPhoto'

const product = { id: 3, descripcion: 'Cuaderno profesional', foto: null }
const originalMediaDevices = Object.getOwnPropertyDescriptor(navigator, 'mediaDevices')

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  if (originalMediaDevices) Object.defineProperty(navigator, 'mediaDevices', originalMediaDevices)
  else delete navigator.mediaDevices
})

it('only offers camera capture to an allowed user and configures direct rear camera capture', () => {
  const { rerender } = render(<InventoryProductPhoto product={product} canUpload={false} />)
  expect(screen.queryByRole('button', { name: /Tomar fotografía/ })).not.toBeInTheDocument()
  rerender(<InventoryProductPhoto product={product} canUpload onUpload={vi.fn()} />)
  expect(screen.getByRole('button', { name: 'Tomar fotografía' })).toBeEnabled()
  const input = screen.getByLabelText(/Tomar fotografía de Cuaderno profesional/)
  expect(input).toHaveAttribute('capture', 'environment')
  expect(input).toHaveAttribute('accept', 'image/*')
})

it('opens the camera directly, captures in memory, stops tracks, and uploads straight to the server', async () => {
  const stop = vi.fn()
  const stream = { getTracks: () => [{ stop }] }
  const getUserMedia = vi.fn().mockResolvedValue(stream)
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia } })
  Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: vi.fn(() => 'blob:captured') })
  Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: vi.fn() })
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined)
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage: vi.fn() })
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((callback) => {
    callback(new Blob(['jpeg-bytes'], { type: 'image/jpeg' }))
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
})

it('shows a clear camera error when permission is denied instead of opening a gallery', async () => {
  const denied = Object.assign(new Error('Permission denied'), { name: 'NotAllowedError' })
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: vi.fn().mockRejectedValue(denied) } })
  render(<InventoryProductPhoto product={product} canUpload onUpload={vi.fn()} />)
  fireEvent.click(screen.getByRole('button', { name: 'Tomar fotografía' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('Permiso de cámara denegado')
})

it('falls back to native camera capture when getUserMedia is unavailable and rejects non-photo files', async () => {
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: undefined })
  Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: vi.fn(() => 'blob:native') })
  Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: vi.fn() })
  const upload = vi.fn().mockResolvedValue({ id: 3, foto: { id: 11 } })

  render(<InventoryProductPhoto product={product} canUpload onUpload={upload} />)
  const input = screen.getByLabelText(/Tomar fotografía de Cuaderno profesional/)

  fireEvent.change(input, { target: { files: [new File(['bad'], 'script.svg', { type: 'image/svg+xml' })] } })
  expect(await screen.findByRole('alert')).toHaveTextContent('JPG, PNG o WebP')
  expect(upload).not.toHaveBeenCalled()

  fireEvent.change(input, { target: { files: [new File(['photo'], 'camara.jpg', { type: 'image/jpeg' })] } })
  await waitFor(() => expect(screen.getByRole('button', { name: 'Subir fotografía' })).toBeEnabled())
  fireEvent.click(screen.getByRole('button', { name: 'Subir fotografía' }))
  await waitFor(() => expect(upload).toHaveBeenCalledTimes(1))
})

it('loads stored photos through the authenticated API instead of an unprotected image URL', async () => {
  Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: vi.fn(() => 'blob:protected') })
  Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: vi.fn() })
  const request = vi.spyOn(api, 'get').mockResolvedValue({ data: new Blob(['photo'], { type: 'image/jpeg' }) })
  render(<InventoryPhotoPreview foto={{ id: 9, url: '/api/inventario/fotografias/9/archivo' }} description="Cuaderno profesional" />)
  await waitFor(() => expect(screen.getByRole('img')).toHaveAttribute('src', 'blob:protected'))
  expect(request).toHaveBeenCalledWith('/api/inventario/fotografias/9/archivo', expect.objectContaining({ responseType: 'blob' }))
})
