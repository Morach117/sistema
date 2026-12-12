import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import api from '@/lib/api'
import { clearSession, saveSession } from '@/auth/session'
import useInventoryPhotos from './useInventoryPhotos'

vi.mock('./inventoryProductCache', () => ({ updateInventoryProductCache: async () => {} }))

const online = Object.getOwnPropertyDescriptor(navigator, 'onLine')
const user = { id: 7, nombre: 'María', usuario: 'maria', rol: 'empleado', permisos: ['inventario'] }

beforeEach(() => {
  saveSession({ token: 'test', user })
  Object.defineProperty(navigator, 'onLine', { configurable: true, value: true })
})

afterEach(() => {
  cleanup()
  clearSession()
  vi.restoreAllMocks()
  if (online) Object.defineProperty(navigator, 'onLine', online)
  else delete navigator.onLine
})

it('uploads a captured photo directly to the server without saving anything locally', async () => {
  const uploaded = vi.fn()
  const post = vi.spyOn(api, 'post').mockResolvedValue({ data: { data: { id: 3, foto: { id: 9 } } } })
  const { result } = renderHook(() => useInventoryPhotos({ userId: 7, assignmentId: 2, onUploaded: uploaded }))

  await act(async () => {
    await result.current.upload({ id: 3, descripcion: 'Cuaderno' }, new File(['image'], 'producto.jpg', { type: 'image/jpeg' }), '11111111-1111-4111-8111-111111111111')
  })

  expect(post).toHaveBeenCalledTimes(1)
  expect(post.mock.calls[0][0]).toBe('/api/inventario/partidas/3/fotografia')
  expect(post.mock.calls[0][1].get('fotografia').name).toBe('producto.jpg')
  expect(post.mock.calls[0][1].get('operacionId')).toBe('11111111-1111-4111-8111-111111111111')
  expect(uploaded).toHaveBeenCalledWith({ id: 3, foto: { id: 9 } })
})

it('refuses to store photos on the device when offline', async () => {
  Object.defineProperty(navigator, 'onLine', { configurable: true, value: false })
  const post = vi.spyOn(api, 'post')
  const { result } = renderHook(() => useInventoryPhotos({ userId: 7, assignmentId: 2 }))

  await expect(result.current.upload({ id: 3 }, new File(['image'], 'producto.jpg', { type: 'image/jpeg' }))).rejects.toThrow(/No se guardó ninguna imagen en este dispositivo/)
  expect(post).not.toHaveBeenCalled()
})

it('refuses to upload a photo under a changed account session', async () => {
  const post = vi.spyOn(api, 'post')
  const { result } = renderHook(() => useInventoryPhotos({ userId: 7, assignmentId: 2 }))
  saveSession({ token: 'another', user: { ...user, id: 9 } })

  await expect(result.current.upload({ id: 3 }, new File(['image'], 'producto.jpg', { type: 'image/jpeg' }))).rejects.toMatchObject({ response: { status: 403 } })
  expect(post).not.toHaveBeenCalled()
})

it('throws an explicit error instead of silently dropping a photo when another upload is in flight', async () => {
  let resolveFirst
  vi.spyOn(api, 'post').mockImplementation(() => new Promise((resolve) => { resolveFirst = resolve }))
  const { result } = renderHook(() => useInventoryPhotos({ userId: 7, assignmentId: 2 }))

  const first = result.current.upload({ id: 3 }, new File(['first'], 'a.jpg', { type: 'image/jpeg' }))
  await expect(result.current.upload({ id: 4 }, new File(['second'], 'b.jpg', { type: 'image/jpeg' }))).rejects.toThrow(/subiendo otra fotografía/i)

  await act(async () => {
    resolveFirst({ data: { data: { id: 3, foto: { id: 21 } } } })
    await first
  })
})

it('rejects when the server response does not confirm a saved photo id', async () => {
  const uploaded = vi.fn()
  vi.spyOn(api, 'post').mockResolvedValue({ data: { data: { id: 3, foto: null } } })
  const { result } = renderHook(() => useInventoryPhotos({ userId: 7, assignmentId: 2, onUploaded: uploaded }))

  await expect(result.current.upload({ id: 3 }, new File(['image'], 'producto.jpg', { type: 'image/jpeg' }))).rejects.toThrow(/no confirmó el guardado/i)
  expect(uploaded).not.toHaveBeenCalled()
})
