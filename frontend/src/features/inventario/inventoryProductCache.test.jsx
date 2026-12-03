import { beforeEach, expect, it, vi } from 'vitest'
import { loadInventoryProducts, preloadInventoryProducts, updateInventoryProductCache } from './inventoryProductCache'
import { markInventoryAssignmentDenied } from './inventoryOffline'

const memory = vi.hoisted(() => new Map())
vi.mock('./inventoryOffline', () => ({
  getInventoryAssignmentAccessGeneration: (userId, assignmentId) => memory.get(`denied:${userId}:${assignmentId}`) || null,
  markInventoryAssignmentDenied: async (userId, assignmentId) => { memory.set(`denied:${userId}:${assignmentId}`, true) },
  clearInventoryAssignmentDenied: async (userId, assignmentId, generation) => { if ((memory.get(`denied:${userId}:${assignmentId}`) || null) !== generation) return false; memory.delete(`denied:${userId}:${assignmentId}`); return true },
  assertInventoryAssignmentAccess: async (userId, assignmentId) => { if (memory.get(`denied:${userId}:${assignmentId}`)) throw { response: { status: 403 } } },
  readInventoryCache: async (userId, key) => memory.get(`${userId}:${key}`) || null,
  writeInventoryCache: async (userId, key, data) => { memory.set(`${userId}:${key}`, data); return data },
  loadInventoryCache: async (userId, key, loader) => {
    try { const data = await loader(); memory.set(`${userId}:${key}`, data); return data }
    catch (error) { const data = memory.get(`${userId}:${key}`); if (data && (!error.response || error.response.status >= 500)) return { ...data, _offline: true }; throw error }
  },
}))
beforeEach(() => { memory.clear(); localStorage.clear() })
const data = { asignacion: { id: 2, total: 3, contados: 1 }, puede_subir_fotos: true, total: 3, productos: [
  { id: 1, descripcion: 'Cuaderno azul', cantidad: null, version: 0, reconteo_pendiente: 0 },
  { id: 2, descripcion: 'Crayón rojo', cantidad: 0, version: 0, reconteo_pendiente: 0 },
  { id: 3, descripcion: 'Cuaderno verde', cantidad: null, version: 0, reconteo_pendiente: 1 },
] }

it('preloads every page, then searches and paginates unseen products without network', async () => {
  const loader = vi.fn(async ({ offset }) => ({ ...data, productos: data.productos.slice(offset, offset + 2) }))
  await preloadInventoryProducts(7, 2, loader)
  expect(loader).toHaveBeenCalledTimes(2)
  const result = await loadInventoryProducts(7, 2, { search: 'crayon', estado: 'contados', page: 0, pageSize: 25 }, async () => { throw new Error('Network Error') })
  expect(result._offline).toBe(true)
  expect(result.total).toBe(1)
  expect(result.productos[0].id).toBe(2)
  expect(result.puede_subir_fotos).toBe(true)
})

it('never uses cached assigned products after a permission denial', async () => {
  memory.set('7:productos-completos:2', data)
  await expect(loadInventoryProducts(7, 2, { page: 0, pageSize: 25 }, async () => { throw { response: { status: 403 } } })).rejects.toMatchObject({ response: { status: 403 } })
})

it('updates the whole-letter offline copy after a confirmed count', async () => {
  memory.set('7:productos-completos:2', data)
  await updateInventoryProductCache(7, 2, { id: 1, cantidad: 12, version: 1 })
  expect(memory.get('7:productos-completos:2').asignacion.contados).toBe(2)
  expect(memory.get('7:productos-completos:2').productos[0].cantidad).toBe(12)
})

it('restores confirmed counts over an older cached page after reopening the module', async () => {
  localStorage.setItem('inventario-confirmado:v1:7:2', JSON.stringify([{ id: 1, cantidad: 14, version: 2 }]))
  memory.set('7:productos:2::todos:0', { ...data, productos: [data.productos[0]] })
  const result = await loadInventoryProducts(7, 2, { page: 0, pageSize: 25 }, async () => { throw new Error('Network Error') })
  expect(result.productos[0].cantidad).toBe(14)
  const fresh = await loadInventoryProducts(7, 2, { page: 0, pageSize: 25 }, async () => ({ ...data, productos: [{ ...data.productos[0], cantidad: null, version: 3, reconteo_pendiente: 1 }] }))
  expect(fresh.productos[0].cantidad).toBeNull()
})

it('keeps a newer photo while respecting a newer server recount version', async () => {
  localStorage.setItem('inventario-confirmado:v1:7:2', JSON.stringify([{ id: 1, cantidad: 14, version: 2, foto: { id: 9 } }]))
  const result = await loadInventoryProducts(7, 2, {}, async () => ({ ...data, productos: [{ ...data.productos[0], cantidad: null, version: 3, reconteo_pendiente: 1, foto: { id: 8 } }] }))
  expect(result.productos[0].cantidad).toBeNull()
  expect(result.productos[0].foto.id).toBe(9)
})

it('does not claim a complete offline list when changing page order duplicates a product', async () => {
  await expect(preloadInventoryProducts(7, 5, async ({ offset }) => ({ ...data, productos: offset ? [data.productos[0]] : data.productos.slice(0, 2) }))).rejects.toThrow('lista cambió')
  expect(memory.has('7:productos-completos:5')).toBe(false)
})

it('does not regress a confirmed cache when the server replays an older operation', async () => {
  memory.set('7:productos-completos:2', { ...data, productos: [{ ...data.productos[0], cantidad: 22, version: 2 }] })
  await updateInventoryProductCache(7, 2, { id: 1, cantidad: 5, version: 1 })
  expect(memory.get('7:productos-completos:2').productos[0].cantidad).toBe(22)
  expect(localStorage.getItem('inventario-confirmado:v1:7:2')).toBeNull()
})

it('keeps a denied assignment unavailable offline until a successful authorized reload', async () => {
  memory.set('7:productos-completos:2', data)
  await expect(loadInventoryProducts(7, 2, {}, async () => { throw { response: { status: 403 } } })).rejects.toMatchObject({ response: { status: 403 } })
  await expect(loadInventoryProducts(7, 2, {}, async () => { throw new Error('Network Error') })).rejects.toMatchObject({ response: { status: 403 } })
  const fresh = await loadInventoryProducts(7, 2, {}, async () => data)
  expect(fresh.productos).toHaveLength(3)
})

it('does not regress a newer photograph when replaying a previous upload', async () => {
  memory.set('7:productos-completos:2', { ...data, productos: [{ ...data.productos[0], foto: { id: 20 } }] })
  await updateInventoryProductCache(7, 2, { id: 1, foto: { id: 10 } })
  expect(memory.get('7:productos-completos:2').productos[0].foto.id).toBe(20)
})

it('retains independently confirmed products when their requests settle together', async () => {
  await Promise.all([updateInventoryProductCache(7, 2, { id: 1, cantidad: 2, version: 1 }), updateInventoryProductCache(7, 2, { id: 2, cantidad: 3, version: 1 })])
  const stored = JSON.parse(localStorage.getItem('inventario-confirmado:v1:7:2'))
  expect(stored.map((item) => item.id).sort()).toEqual([1, 2])
})

it('rejects a preloaded list whose authorized request predates a newer access denial', async () => {
  let finish
  const preload = preloadInventoryProducts(7, 9, () => new Promise((resolve) => { finish = resolve }))
  await markInventoryAssignmentDenied(7, 9)
  finish(data)
  await expect(preload).rejects.toMatchObject({ response: { status: 403 } })
  expect(memory.has('7:productos-completos:9')).toBe(false)
})
