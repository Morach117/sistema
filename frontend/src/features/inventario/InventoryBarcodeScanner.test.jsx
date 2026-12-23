import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import '@testing-library/jest-dom/vitest'
import { afterEach, expect, it, vi } from 'vitest'
import * as decoder from './barcodeDecoder'
import InventoryBarcodeScanner from './InventoryBarcodeScanner'

const originalMediaDevices = Object.getOwnPropertyDescriptor(navigator, 'mediaDevices')

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  if (originalMediaDevices) Object.defineProperty(navigator, 'mediaDevices', originalMediaDevices)
  else delete navigator.mediaDevices
})

it('opens live rear camera on Samsung HTTPS, scans continuously, stops tracks, and reports the detected barcode', async () => {
  const stop = vi.fn()
  const applyConstraints = vi.fn().mockResolvedValue(undefined)
  const track = { stop, getCapabilities: () => ({ torch: true, focusMode: ['continuous'] }), applyConstraints }
  const stream = { getTracks: () => [track], getVideoTracks: () => [track] }
  const getUserMedia = vi.fn().mockResolvedValue(stream)
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia } })
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined)
  vi.spyOn(decoder, 'decodeBarcodeFromVideo').mockResolvedValue('7501030682332')

  const onDetected = vi.fn()
  render(<InventoryBarcodeScanner onDetected={onDetected} />)

  fireEvent.click(screen.getByRole('button', { name: 'Escanear código de barras' }))
  await screen.findByRole('dialog', { name: /Lector de código de barras/ })
  expect(getUserMedia).toHaveBeenCalledWith(expect.objectContaining({
    video: expect.objectContaining({ facingMode: { ideal: 'environment' } }),
    audio: false,
  }))

  await waitFor(() => expect(onDetected).toHaveBeenCalledWith('7501030682332'))
  expect(stop).toHaveBeenCalled()
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
})

it('uses direct rear camera capture on Samsung Android over LAN HTTP and alerts clearly when no barcode is found', async () => {
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: undefined })
  const decodeFile = vi.spyOn(decoder, 'decodeBarcodeFromFile')
    .mockResolvedValueOnce(null)
    .mockResolvedValueOnce('071641204331')
  const onDetected = vi.fn()

  render(<InventoryBarcodeScanner onDetected={onDetected} />)
  const input = screen.getByLabelText('Escanear código de barras con cámara')
  expect(input).toHaveAttribute('capture', 'environment')
  expect(input).toHaveAttribute('accept', 'image/*')
  const label = screen.getByText('Escanear').closest('label')
  expect(label).toHaveAttribute('for', input.id)

  const photo = new File([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], 'barcode.jpg', { type: 'image/jpeg' })
  fireEvent.change(input, { target: { files: [photo] } })
  expect(await screen.findByRole('alert')).toHaveTextContent(/No se detectó ningún código de barras/)
  expect(onDetected).not.toHaveBeenCalled()

  fireEvent.change(input, { target: { files: [photo] } })
  await waitFor(() => expect(onDetected).toHaveBeenCalledWith('071641204331'))
  expect(decodeFile).toHaveBeenCalledTimes(2)
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
})
