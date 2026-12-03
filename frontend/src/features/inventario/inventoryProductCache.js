import { assertInventoryAssignmentAccess, clearInventoryAssignmentDenied, getInventoryAssignmentAccessGeneration, loadInventoryCache, markInventoryAssignmentDenied, readInventoryCache, writeInventoryCache } from './inventoryOffline'

const loading = new Map()
const recent = new Map()
const updating = new Map()
const keyFor = (assignmentId) => `productos-completos:${assignmentId}`
const confirmedKey = (userId, assignmentId) => `inventario-confirmado:v1:${userId}:${assignmentId}`
const fold = (value) => String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('es-MX')
async function restoreConfirmed(userId, assignmentId) {
  const scope = `${userId}:${assignmentId}`
  let entries
  try { entries = JSON.parse(localStorage.getItem(confirmedKey(userId, assignmentId)) || '[]') } catch { /* IndexedDB also stores confirmed changes. */ }
  if (!entries?.length) { try { entries = await readInventoryCache(userId, `productos-confirmados:${assignmentId}`) } catch { /* Network data remains usable without local storage. */ } }
  const saved = new Map()
  for (const entry of Array.isArray(entries) ? entries : []) if (entry?.id && Number(entry.version ?? 0) >= Number(saved.get(Number(entry.id))?.version ?? 0)) saved.set(Number(entry.id), entry)
  recent.set(scope, saved)
}
function mergeProducts(userId, assignmentId, data, full = true) {
  const changes = recent.get(`${userId}:${assignmentId}`)
  if (!changes) return data
  const productos = data.productos.map((product) => {
    const saved = changes.get(Number(product.id))
    const merged = saved && (saved.version === undefined || Number(saved.version) >= Number(product.version)) ? { ...product, ...saved } : product
    return saved?.foto && Number(saved.foto.id) > Number(merged.foto?.id || 0) ? { ...merged, foto: saved.foto } : merged
  })
  return { ...data, productos, ...(full ? { asignacion: { ...data.asignacion, contados: productos.filter((product) => product.cantidad !== null && product.cantidad !== undefined).length, reconteos: productos.filter((product) => Number(product.reconteo_pendiente) === 1).length } } : {}) }
}

export async function preloadInventoryProducts(userId, assignmentId, loader, onProgress, onStorageError) {
  const scope = `${userId}:${assignmentId}`
  if (loading.has(scope)) return loading.get(scope)
  const generation = getInventoryAssignmentAccessGeneration(userId, assignmentId)
  const task = (async () => {
    const productos = []
    let data
    do {
      data = await loader({ search: '', estado: 'todos', orden: 'id', limit: 100, offset: productos.length })
      if (data.total > productos.length && !data.productos.length) throw new Error('No se pudo completar la lista sin conexión. Actualiza la letra e intenta de nuevo.')
      productos.push(...data.productos)
      onProgress?.(productos.length, Number(data.total))
    } while (productos.length < Number(data.total))
    if (new Set(productos.map((product) => Number(product.id))).size !== Number(data.total)) throw new Error('La lista cambió mientras se preparaba. Actualiza la letra antes de desconectarte.')
    await restoreConfirmed(userId, assignmentId)
    const complete = mergeProducts(userId, assignmentId, { ...data, productos })
    if (await clearInventoryAssignmentDenied(userId, assignmentId, generation) === false) await assertInventoryAssignmentAccess(userId, assignmentId)
    try { await writeInventoryCache(userId, keyFor(assignmentId), complete) }
    catch (error) {
      if (!onStorageError) throw error
      onStorageError(error)
    }
    return complete
  })()
  loading.set(scope, task)
  try { return await task }
  catch (error) { if ([403, 404].includes(error.response?.status)) { try { await markInventoryAssignmentDenied(userId, assignmentId) } catch { /* Preserve the authorization failure even if storage is unavailable. */ } } throw error }
  finally { loading.delete(scope) }
}

export async function loadCompleteInventoryProducts(userId, assignmentId, loader, onStorageError) {
  try { return await preloadInventoryProducts(userId, assignmentId, loader, undefined, onStorageError) }
  catch (error) {
    if (error.response && error.response.status < 500) throw error
    await assertInventoryAssignmentAccess(userId, assignmentId)
    let cached
    try { cached = await readInventoryCache(userId, keyFor(assignmentId)) }
    catch (storageError) { onStorageError?.(storageError) }
    if (!cached) throw error
    await restoreConfirmed(userId, assignmentId)
    return { ...mergeProducts(userId, assignmentId, cached), _offline: true }
  }
}

export async function loadInventoryProducts(userId, assignmentId, { search = '', estado = 'todos', page = 0, pageSize = 25 }, loader, onStorageError) {
  const generation = getInventoryAssignmentAccessGeneration(userId, assignmentId)
  let cachedPage
  try {
    const data = await loadInventoryCache(userId, `productos:${assignmentId}:${search.trim()}:${estado}:${page}`, async () => {
      const fresh = await loader()
      if (await clearInventoryAssignmentDenied(userId, assignmentId, generation) === false) await assertInventoryAssignmentAccess(userId, assignmentId)
      return fresh
    }, onStorageError)
    await restoreConfirmed(userId, assignmentId)
    if (!data._offline) return mergeProducts(userId, assignmentId, data, false)
    cachedPage = data
  }
  catch (error) {
    if ([403, 404].includes(error.response?.status)) { try { await markInventoryAssignmentDenied(userId, assignmentId) } catch (failure) { onStorageError?.(failure) } }
    if (error.response && error.response.status < 500) throw error
    cachedPage = { error }
  }
  await assertInventoryAssignmentAccess(userId, assignmentId)
  let data
  try { data = await readInventoryCache(userId, keyFor(assignmentId)) } catch (failure) { onStorageError?.(failure) }
  await restoreConfirmed(userId, assignmentId)
  if (!data) { if (cachedPage.error) throw cachedPage.error; return mergeProducts(userId, assignmentId, cachedPage, false) }
  const term = fold(search.trim())
  const full = mergeProducts(userId, assignmentId, data)
  const filtered = full.productos.filter((product) => {
    if (term && ![product.descripcion, product.clave_sicar, product.codigo_barras].some((value) => fold(value).includes(term))) return false
    if (estado === 'pendientes') return product.cantidad === null
    if (estado === 'contados') return product.cantidad !== null
    if (estado === 'reconteo') return Number(product.reconteo_pendiente) === 1
    if (estado === 'diferencias') return product.cantidad !== null && Number(product.cantidad) !== Number(product.existencia)
    return true
  })
  return { ...full, _offline: true, total: filtered.length, productos: filtered.slice(page * pageSize, (page + 1) * pageSize) }
}

export async function updateInventoryProductCache(userId, assignmentId, result) {
  const scope = `${userId}:${assignmentId}`
  const task = (updating.get(scope) || Promise.resolve()).catch(() => {}).then(() => persistConfirmedProduct(userId, assignmentId, result))
  updating.set(scope, task)
  try { return await task } finally { if (updating.get(scope) === task) updating.delete(scope) }
}

async function persistConfirmedProduct(userId, assignmentId, result) {
  const scope = `${userId}:${assignmentId}`
  await restoreConfirmed(userId, assignmentId)
  let data
  try { data = await readInventoryCache(userId, keyFor(assignmentId)) } catch { /* The confirmed localStorage overlay also works without IndexedDB. */ }
  const previous = recent.get(scope).get(Number(result.id))
  const cached = data?.productos.find((product) => Number(product.id) === Number(result.id))
  if (result.foto && Number(result.foto.id) < Math.max(Number(previous?.foto?.id || 0), Number(cached?.foto?.id || 0))) { const { foto: _foto, ...current } = result; result = current }
  const version = Math.max(Number(previous?.version ?? 0), Number(cached?.version ?? 0))
  if (result.version !== undefined && Number(result.version) < version) {
    if (!result.foto) return
    result = { id: result.id, foto: result.foto }
  }
  recent.get(scope).set(Number(result.id), { ...recent.get(scope).get(Number(result.id)), ...result })
  const entries = [...recent.get(scope).values()]
  let localSaved = false
  try { localStorage.setItem(confirmedKey(userId, assignmentId), JSON.stringify(entries)); localSaved = true } catch { /* IndexedDB provides a second durable copy. */ }
  try {
    await writeInventoryCache(userId, `productos-confirmados:${assignmentId}`, entries)
    if (data) await writeInventoryCache(userId, keyFor(assignmentId), mergeProducts(userId, assignmentId, data))
  } catch (error) { if (!localSaved) throw error }
}
