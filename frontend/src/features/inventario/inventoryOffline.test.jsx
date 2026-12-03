import { afterEach, expect, it, vi } from 'vitest'
import { inventoryOperationId, loadInventoryCache, queueInventoryPhoto, listInventoryPhotos, syncInventoryPhotos, writeInventoryCache, readInventoryCache, markInventoryAssignmentDenied, assertInventoryAssignmentAccess, clearInventoryAssignmentDenied, getInventoryAssignmentAccessGeneration } from './inventoryOffline'

// Exercise the async IndexedDB contract without replacing the application storage functions.
function memoryIndexedDB() {
  const stores = new Map()
  const copy = (value) => {
    if (value instanceof Blob || value === null || typeof value !== 'object') return value
    if (Array.isArray(value)) return value.map(copy)
    return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, copy(entry)]))
  }
  return { open() {
    const request = {}
    queueMicrotask(() => {
      request.result = {
        objectStoreNames: { contains: (name) => stores.has(name) },
        createObjectStore: (name) => stores.set(name, new Map()), close() {},
        transaction(name) {
          const transaction = { objectStore() {
            const map = stores.get(name)
            function operation(fn) {
              const result = {}
              queueMicrotask(() => { try { result.result = fn(); result.onsuccess?.(); queueMicrotask(() => transaction.oncomplete?.()) } catch (error) { result.error = error; result.onerror?.(); transaction.error = error; transaction.onerror?.() } })
              return result
            }
            return { get: (key) => operation(() => copy(map.get(key))), getAll: () => operation(() => [...map.values()].map(copy)), put: (row) => operation(() => map.set(row.key || row.id, copy(row))), delete: (key) => operation(() => map.delete(key)) }
          } }
          return transaction
        },
      }
      request.onupgradeneeded?.(); request.onsuccess?.()
    })
    return request
  } }
}
afterEach(() => { vi.unstubAllGlobals(); localStorage.clear() })

it('creates operation identifiers on the HTTP local network without secure-context randomUUID', () => {
  const random = crypto.getRandomValues.bind(crypto)
  vi.stubGlobal('crypto', { getRandomValues: random })
  expect(inventoryOperationId()).toMatch(/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/)
})

it('uses the last employee-specific cache after network failure, without falling back on permission denial', async () => {
  vi.stubGlobal('indexedDB', memoryIndexedDB())
  const data = { productos: [{ id: 3, descripcion: 'Cuaderno' }] }
  await loadInventoryCache(7, 'productos:2', async () => data)
  expect(await loadInventoryCache(7, 'productos:2', async () => { throw new Error('Network Error') })).toEqual({ ...data, _offline: true })
  await expect(loadInventoryCache(8, 'productos:2', async () => { throw new Error('Network Error') })).rejects.toThrow('Network Error')
  await expect(loadInventoryCache(7, 'productos:2', async () => { throw { response: { status: 403 } } })).rejects.toMatchObject({ response: { status: 403 } })
})

it('keeps online data available while making cache write failure explicit', async () => {
  vi.stubGlobal('indexedDB', undefined)
  const onStorageError = vi.fn()
  expect(await loadInventoryCache(7, 'jornadas', async () => [1], onStorageError)).toEqual([1])
  expect(onStorageError).toHaveBeenCalledOnce()
})

it('keeps offline photos across reload, isolates employees and retries with a stable operation id', async () => {
  vi.stubGlobal('indexedDB', memoryIndexedDB())
  const file = new Blob(['photo'], { type: 'image/jpeg' })
  const job = await queueInventoryPhoto(7, 2, { id: 3, descripcion: 'Cuaderno' }, file)
  expect((await listInventoryPhotos(7, 2))[0].operacionId).toBe(job.operacionId)
  expect(await listInventoryPhotos(8, 2)).toEqual([])
  const failed = await syncInventoryPhotos(7, 2, async () => { throw new Error('Network Error') })
  expect(failed.pending).toHaveLength(1)
  const upload = vi.fn(async (entry) => ({ foto: { id: entry.productId } }))
  const complete = await syncInventoryPhotos(7, 2, upload)
  expect(complete.uploaded[0].result).toEqual({ foto: { id: 3 } })
  expect(upload.mock.calls[0][0].operacionId).toBe(job.operacionId)
  expect(await listInventoryPhotos(7, 2)).toEqual([])
})

it('retains cached photo blobs separately from response metadata', async () => {
  vi.stubGlobal('indexedDB', memoryIndexedDB())
  const photo = new Blob(['bytes'], { type: 'image/png' })
  await writeInventoryCache(7, 'foto:6', photo)
  expect((await readInventoryCache(7, 'foto:6')).type).toBe('image/png')
  expect(await readInventoryCache(8, 'foto:6')).toBeNull()
})

it('lists every pending letter for background photo synchronization and retains jobs until durable confirmation', async () => {
  vi.stubGlobal('indexedDB', memoryIndexedDB())
  const file = new Blob(['photo'], { type: 'image/jpeg' })
  await queueInventoryPhoto(7, 2, { id: 3 }, file)
  await queueInventoryPhoto(7, 5, { id: 9 }, file)
  await queueInventoryPhoto(8, 2, { id: 3 }, file)
  expect((await listInventoryPhotos(7)).map((job) => job.assignmentId)).toEqual(['2', '5'])
  const operationId = (await listInventoryPhotos(7, 2))[0].operacionId
  const result = await syncInventoryPhotos(7, 2, async () => { throw new DOMException('Unable to save confirmation', 'QuotaExceededError') })
  expect(result.pending).toHaveLength(1)
  expect(result.pending[0].operacionId).toBe(operationId)
  expect(result.error.name).toBe('QuotaExceededError')
})

it('blocks revoked assignment cache after reload until a successful authorized online load clears the denial', async () => {
  vi.stubGlobal('indexedDB', memoryIndexedDB())
  await markInventoryAssignmentDenied(7, 2)
  await expect(assertInventoryAssignmentAccess(7, 2)).rejects.toMatchObject({ response: { status: 403 } })
  await expect(assertInventoryAssignmentAccess(8, 2)).resolves.toBeUndefined()
  await clearInventoryAssignmentDenied(7, 2)
  await expect(assertInventoryAssignmentAccess(7, 2)).resolves.toBeUndefined()
})

it('retains a denial in memory when both durable stores fail', async () => {
  vi.stubGlobal('indexedDB', undefined)
  const storage = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('Storage unavailable') })
  try {
    await expect(markInventoryAssignmentDenied(91, 92)).rejects.toThrow()
    await expect(assertInventoryAssignmentAccess(91, 92)).rejects.toMatchObject({ response: { status: 403 } })
  } finally { storage.mockRestore() }
})

it('refuses to clear a newer denial using the generation from an older authorized request', async () => {
  vi.stubGlobal('indexedDB', memoryIndexedDB())
  const started = getInventoryAssignmentAccessGeneration(93, 94)
  await markInventoryAssignmentDenied(93, 94)
  expect(await clearInventoryAssignmentDenied(93, 94, started)).toBe(false)
  await expect(assertInventoryAssignmentAccess(93, 94)).rejects.toMatchObject({ response: { status: 403 } })
  expect(await clearInventoryAssignmentDenied(93, 94, getInventoryAssignmentAccessGeneration(93, 94))).toBe(true)
})
