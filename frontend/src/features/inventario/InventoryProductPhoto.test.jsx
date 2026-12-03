import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import '@testing-library/jest-dom/vitest'
import { afterEach, expect, it, vi } from 'vitest'
import api from '@/lib/api'
import InventoryProductPhoto, { InventoryPhotoPreview } from './InventoryProductPhoto'

const product = { id: 3, descripcion: 'Cuaderno profesional', foto: null }
afterEach(() => { cleanup(); vi.restoreAllMocks() })

it('only offers photo upload to an allowed user', () => {
  const { rerender } = render(<InventoryProductPhoto product={product} canUpload={false} />)
  expect(screen.queryByLabelText(/Subir fotografía/)).not.toBeInTheDocument()
  rerender(<InventoryProductPhoto product={product} canUpload onQueue={vi.fn()} />)
  expect(screen.getByLabelText(/Subir fotografía/)).toBeEnabled()
})

it('keeps an offline photo visible and reports that it still needs synchronizing', () => {
  Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: vi.fn(() => 'blob:pending') })
  Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: vi.fn() })
  const file = new File(['image'], 'cuaderno.jpg', { type: 'image/jpeg' })
  render(<InventoryProductPhoto product={product} canUpload job={{ file }} onQueue={vi.fn()} onRetry={vi.fn()} onRemove={vi.fn()} />)
  expect(screen.getByRole('img', { name: /Cuaderno profesional/ })).toHaveAttribute('src', 'blob:pending')
  expect(screen.getByText(/Fotografía guardada en este dispositivo/)).toBeVisible()
  expect(screen.getByRole('button', { name: 'Quitar foto pendiente' })).toBeEnabled()
})

it('rejects oversized or unsupported files before queuing them', async () => {
  const queue = vi.fn()
  render(<InventoryProductPhoto product={product} canUpload onQueue={queue} />)
  fireEvent.change(screen.getByLabelText(/Subir fotografía/), { target: { files: [new File(['bad'], 'script.svg', { type: 'image/svg+xml' })] } })
  expect(await screen.findByRole('alert')).toHaveTextContent('JPG, PNG o WebP')
  expect(queue).not.toHaveBeenCalled()
})

it('allows removing a pending photo after upload permission is revoked', () => {
  Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: vi.fn(() => 'blob:pending') })
  Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: vi.fn() })
  const remove = vi.fn()
  render(<InventoryProductPhoto product={product} canUpload={false} job={{ id: 'pending', file: new File(['image'], 'foto.jpg', { type: 'image/jpeg' }) }} onRemove={remove} />)
  fireEvent.click(screen.getByRole('button', { name: 'Quitar foto pendiente' }))
  expect(remove).toHaveBeenCalledWith('pending')
  expect(screen.queryByRole('button', { name: 'Enviar foto' })).not.toBeInTheDocument()
})

it('loads stored photos through the authenticated API instead of an unprotected image URL', async () => {
  Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: vi.fn(() => 'blob:protected') })
  Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: vi.fn() })
  const request = vi.spyOn(api, 'get').mockResolvedValue({ data: new Blob(['photo'], { type: 'image/jpeg' }) })
  render(<InventoryPhotoPreview foto={{ id: 9, url: '/api/inventario/fotografias/9/archivo' }} description="Cuaderno profesional" />)
  await waitFor(() => expect(screen.getByRole('img')).toHaveAttribute('src', 'blob:protected'))
  expect(request).toHaveBeenCalledWith('/api/inventario/fotografias/9/archivo', expect.objectContaining({ responseType: 'blob' }))
})
