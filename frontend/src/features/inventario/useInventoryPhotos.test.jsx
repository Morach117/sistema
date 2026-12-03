import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import api from '@/lib/api'
import { clearSession, saveSession } from '@/auth/session'
import useInventoryPhotos from './useInventoryPhotos'

const store = vi.hoisted(() => ({ jobs: [] }))
vi.mock('./inventoryProductCache', () => ({ updateInventoryProductCache: async () => {} }))
vi.mock('./inventoryOffline', () => ({
  listInventoryPhotos: async (userId, assignmentId) => store.jobs.filter((job) => job.userId === userId && job.assignmentId === assignmentId),
  queueInventoryPhoto: async (userId, assignmentId, product, file) => {
    const job = { id: crypto.randomUUID(), userId, assignmentId, productId: product.id, file, operacionId: crypto.randomUUID() }
    store.jobs.push(job); return job
  },
  deleteInventoryPhoto: async (id) => { store.jobs = store.jobs.filter((job) => job.id !== id) },
  syncInventoryPhotos: async (userId, assignmentId, upload) => {
    const uploaded = []
    let error = null
    for (const job of [...store.jobs]) {
      try { const result = await upload(job); uploaded.push({ job, result }); store.jobs = store.jobs.filter((entry) => entry.id !== job.id) }
      catch (failure) { error = failure; break }
    }
    return { uploaded, pending: [...store.jobs], error }
  },
}))
const online = Object.getOwnPropertyDescriptor(navigator, 'onLine')
const user = { id: 7, nombre: 'María', usuario: 'maria', rol: 'empleado', permisos: ['inventario'] }
beforeEach(() => { store.jobs = []; saveSession({ token: 'test', user }); Object.defineProperty(navigator, 'onLine', { configurable: true, value: false }) })
afterEach(() => { cleanup(); clearSession(); vi.restoreAllMocks(); if (online) Object.defineProperty(navigator, 'onLine', online); else delete navigator.onLine })

it('retains a queued Blob offline and uploads it once connectivity returns', async () => {
  const uploaded = vi.fn()
  const post = vi.spyOn(api, 'post').mockResolvedValue({ data: { data: { id: 3, foto: { id: 9 } } } })
  const { result } = renderHook(() => useInventoryPhotos({ userId: 7, assignmentId: 2, onUploaded: uploaded }))
  await act(async () => { await result.current.queue({ id: 3, descripcion: 'Cuaderno' }, new File(['image'], 'foto.jpg', { type: 'image/jpeg' })) })
  expect(result.current.jobs).toHaveLength(1)
  expect(post).not.toHaveBeenCalled()
  Object.defineProperty(navigator, 'onLine', { configurable: true, value: true })
  act(() => { window.dispatchEvent(new Event('online')) })
  await waitFor(() => expect(result.current.jobs).toHaveLength(0))
  expect(post).toHaveBeenCalledTimes(1)
  expect(post.mock.calls[0][1].get('fotografia').name).toBe('foto.jpg')
  expect(uploaded).toHaveBeenCalledWith({ id: 3, foto: { id: 9 } })
})

it('keeps only the newly selected pending photo for a product', async () => {
  const { result } = renderHook(() => useInventoryPhotos({ userId: 7, assignmentId: 2 }))
  await act(async () => { await result.current.queue({ id: 3 }, new File(['old'], 'old.jpg', { type: 'image/jpeg' })) })
  await act(async () => { await result.current.queue({ id: 3 }, new File(['new'], 'new.jpg', { type: 'image/jpeg' })) })
  expect(store.jobs).toHaveLength(1)
  expect(result.current.jobs[0].file.name).toBe('new.jpg')
})

it('preserves the previous employee photo instead of sending it under a changed account', async () => {
  const post = vi.spyOn(api, 'post')
  const { result } = renderHook(() => useInventoryPhotos({ userId: 7, assignmentId: 2 }))
  await act(async () => { await result.current.queue({ id: 3 }, new File(['image'], 'foto.jpg', { type: 'image/jpeg' })) })
  saveSession({ token: 'another', user: { ...user, id: 9 } })
  Object.defineProperty(navigator, 'onLine', { configurable: true, value: true })
  await act(async () => { await result.current.sync() })
  expect(post).not.toHaveBeenCalled()
  expect(result.current.jobs).toHaveLength(1)
  expect(result.current.error.response.status).toBe(403)
})
