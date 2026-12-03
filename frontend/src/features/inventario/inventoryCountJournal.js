export const inventoryDraftPrefix = 'inventario-pendiente:v1:'
export const activeInventoryScopes = new Set()

export function journalEntry(entry) {
  const error = entry.error ? { message: entry.error.message, response: entry.error.response && { status: entry.error.response.status, data: { error: entry.error.response.data?.error } } } : null
  return { ...entry, saving: false, localSaved: undefined, error }
}
const signature = (entry) => JSON.stringify(journalEntry(entry))

export function readInventoryJournal(storageKey) {
  const stored = JSON.parse(localStorage.getItem(inventoryDraftPrefix + storageKey) || '[]')
  if (!Array.isArray(stored) || stored.some((entry) => !entry?.product?.id || !Number.isInteger(entry.version))) throw new Error('No se pudo leer el respaldo de tus cantidades.')
  return new Map(stored.map((entry) => [entry.product.id, { ...entry, saving: false, localSaved: true }]))
}

export function writeInventoryJournal(storageKey, changes, baseline) {
  const disk = readInventoryJournal(storageKey)
  for (const [id, entry] of changes) {
    const current = disk.get(id)
    const previous = baseline.get(id)
    if (current && signature(current) !== signature(entry) && (!previous || signature(current) !== signature(previous))) {
      throw new Error('Otra pantalla cambió el respaldo de este producto. Guarda la cantidad en el servidor antes de salir.')
    }
    disk.set(id, journalEntry(entry))
  }
  for (const [id, previous] of baseline) {
    if (!changes.has(id) && disk.has(id) && signature(disk.get(id)) === signature(previous)) disk.delete(id)
  }
  if (disk.size) localStorage.setItem(inventoryDraftPrefix + storageKey, JSON.stringify([...disk.values()]))
  else localStorage.removeItem(inventoryDraftPrefix + storageKey)
  baseline.clear()
  for (const [id, entry] of changes) baseline.set(id, journalEntry(entry))
  window.dispatchEvent(new CustomEvent('inventario:journal', { detail: { storageKey } }))
}

export function readInventoryPendingAssignments(userId) {
  const prefix = inventoryDraftPrefix + String(userId) + ':'
  const pending = {}
  for (let index = 0; index < localStorage.length; index += 1) {
    const key = localStorage.key(index)
    if (key?.startsWith(prefix)) {
      const assignmentId = key.slice(prefix.length)
      const entries = readInventoryJournal(`${userId}:${assignmentId}`)
      if (entries.size) pending[assignmentId] = entries.size
    }
  }
  return pending
}
