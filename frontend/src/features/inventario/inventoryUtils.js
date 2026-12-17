export const inventoryField = 'inventory-field'
export const inventoryStates = { pendiente: 'En conteo', en_revision: 'En revisión', aprobada: 'Aprobada' }
export function inventoryError(error) {
  return error?.response?.data?.error || 'No se pudo conectar con el servidor. Intenta de nuevo.'
}
export function quantity(value) {
  return value === null || value === undefined ? 'Sin contar' : Number(value).toLocaleString('es-MX', { maximumFractionDigits: 2 })
}
const inventoryDateTimeFormatter = new Intl.DateTimeFormat('es-MX', {
  day: '2-digit',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
  hour12: true,
})
export function formatInventoryDateTime(value) {
  if (!value) return null
  const normalized = value instanceof Date ? value : new Date(String(value).includes('T') ? value : String(value).replace(' ', 'T'))
  if (Number.isNaN(normalized.getTime())) return null
  return inventoryDateTimeFormatter.format(normalized)
}
