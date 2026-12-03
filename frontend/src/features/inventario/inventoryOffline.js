const DATABASE = 'inventario-local-v1'

export function inventoryOperationId() {
  if (crypto.randomUUID) return crypto.randomUUID()
  // Phones on the HTTP local network have getRandomValues, but not randomUUID.
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  bytes[6] = (bytes[6] & 15) | 64
  bytes[8] = (bytes[8] & 63) | 128
  const hex = [...bytes].map((value) => value.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

function openDatabase() {
  return new Promise((resolve, reject) => {
    if (!globalThis.indexedDB) { reject(new Error('Este navegador no permite guardar el inventario en el dispositivo.')); return }
    const request = indexedDB.open(DATABASE, 1)
    request.onupgradeneeded = () => {
      const database = request.result
      if (!database.objectStoreNames.contains('cache')) database.createObjectStore('cache', { keyPath: 'key' })
      if (!database.objectStoreNames.contains('photos')) database.createObjectStore('photos', { keyPath: 'id' })
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
    request.onblocked = () => reject(new Error('Cierra otras pestañas del inventario para habilitar el respaldo local.'))
  })
}

async function stored(store, mode, action) {
  const database = await openDatabase()
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(store, mode)
    let result
    transaction.oncomplete = () => { database.close(); resolve(result) }
    transaction.onerror = transaction.onabort = () => { database.close(); reject(transaction.error || new Error('No se pudo guardar el respaldo local.')) }
    const request = action(transaction.objectStore(store))
    request.onsuccess = () => { result = request.result }
  })
}

const scope = (userId, key) => `${String(userId)}:${key}`
export async function readInventoryCache(userId, key) {
  const entry = await stored('cache', 'readonly', (store) => store.get(scope(userId, key)))
  return entry?.data ?? null
}
export async function writeInventoryCache(userId, key, data) {
  await stored('cache', 'readwrite', (store) => store.put({ key: scope(userId, key), data, savedAt: Date.now() }))
  return data
}

const deniedKey = (userId, assignmentId) => `inventario-acceso-denegado:v1:${userId}:${assignmentId}`
const deniedAssignments = new Map()
const denialWrites = new Map()
export function getInventoryAssignmentAccessGeneration(userId, assignmentId) {
  const state = deniedAssignments.get(deniedKey(userId, assignmentId))
  if (state) return state.generation
  try { return localStorage.getItem(deniedKey(userId, assignmentId)) } catch { return null }
}
function queueDenialWrite(key, action) {
  const task = (denialWrites.get(key) || Promise.resolve()).catch(() => {}).then(action)
  denialWrites.set(key, task)
  return task.finally(() => { if (denialWrites.get(key) === task) denialWrites.delete(key) })
}
async function storeAssignmentDenial(userId, assignmentId, denied, generation) {
  let saved = false
  try {
    if (denied) localStorage.setItem(deniedKey(userId, assignmentId), generation)
    else localStorage.removeItem(deniedKey(userId, assignmentId))
    saved = true
  } catch { /* IndexedDB also keeps revoked assignments unavailable offline. */ }
  try { await writeInventoryCache(userId, `acceso-denegado:${assignmentId}`, denied ? { denied: true, generation } : false) }
  catch (error) { if (!saved) throw error }
}
export function markInventoryAssignmentDenied(userId, assignmentId) {
  const key = deniedKey(userId, assignmentId)
  const generation = inventoryOperationId()
  deniedAssignments.set(key, { denied: true, generation })
  return queueDenialWrite(key, () => storeAssignmentDenial(userId, assignmentId, true, generation))
}
export function clearInventoryAssignmentDenied(userId, assignmentId, expectedGeneration = getInventoryAssignmentAccessGeneration(userId, assignmentId)) {
  const key = deniedKey(userId, assignmentId)
  return queueDenialWrite(key, async () => {
    if (getInventoryAssignmentAccessGeneration(userId, assignmentId) !== expectedGeneration) return false
    deniedAssignments.set(key, { denied: false, generation: expectedGeneration })
    await storeAssignmentDenial(userId, assignmentId, false)
    return getInventoryAssignmentAccessGeneration(userId, assignmentId) === expectedGeneration
  })
}
export async function assertInventoryAssignmentAccess(userId, assignmentId) {
  let denied = deniedAssignments.get(deniedKey(userId, assignmentId))?.denied === true
  let localReadable = false
  try { denied ||= localStorage.getItem(deniedKey(userId, assignmentId)) !== null; localReadable = true } catch { /* Read the durable IndexedDB denial instead. */ }
  if (!denied) {
    try { const cached = await readInventoryCache(userId, `acceso-denegado:${assignmentId}`); denied = cached === true || cached?.denied === true }
    catch (error) { if (!localReadable) throw error }
  }
  if (denied) {
    const message = 'Esta letra ya no está disponible en tu cuenta. Conéctate para actualizar tus asignaciones.'
    const error = new Error(message)
    error.response = { status: 403, data: { error: message } }
    throw error
  }
}

export async function loadInventoryCache(userId, key, loader, onStorageError) {
  let data
  try { data = await loader() }
  catch (error) {
    if (error.response && error.response.status < 500) throw error
    let cached
    try { cached = await readInventoryCache(userId, key) } catch (failure) { onStorageError?.(failure) }
    if (cached === null || cached === undefined) throw error
    return cached && Object.getPrototypeOf(cached) === Object.prototype ? { ...cached, _offline: true } : cached
  }
  try { await writeInventoryCache(userId, key, data) } catch (error) { onStorageError?.(error) }
  return data
}

export async function queueInventoryPhoto(userId, assignmentId, product, file) {
  const id = inventoryOperationId()
  const job = { id, userId: String(userId), assignmentId: String(assignmentId), productId: product.id, productName: product.descripcion, file, operacionId: id, createdAt: Date.now() }
  await stored('photos', 'readwrite', (store) => store.put(job))
  window.dispatchEvent(new CustomEvent('inventario:journal'))
  return job
}
export async function listInventoryPhotos(userId, assignmentId) {
  const jobs = await stored('photos', 'readonly', (store) => store.getAll())
  return jobs.filter((job) => job.userId === String(userId) && (assignmentId === undefined || job.assignmentId === String(assignmentId))).sort((a, b) => a.createdAt - b.createdAt)
}
export async function deleteInventoryPhoto(id) {
  await stored('photos', 'readwrite', (store) => store.delete(id))
  window.dispatchEvent(new CustomEvent('inventario:journal'))
}

const activeUploads = new Map()
export async function syncInventoryPhotos(userId, assignmentId, upload) {
  const key = scope(userId, assignmentId)
  if (activeUploads.has(key)) return activeUploads.get(key)
  const task = (async () => {
    const uploaded = []
    let error = null
    for (const job of await listInventoryPhotos(userId, assignmentId)) {
      try {
        const result = await upload(job)
        await deleteInventoryPhoto(job.id)
        uploaded.push({ job, result })
      } catch (failure) { error = failure; break }
    }
    return { uploaded, pending: await listInventoryPhotos(userId, assignmentId), error }
  })()
  activeUploads.set(key, task)
  try { return await task } finally { activeUploads.delete(key) }
}
