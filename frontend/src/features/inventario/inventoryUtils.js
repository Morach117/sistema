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
export function normalizeSearchText(value) {
  return String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase()
}
function stripLeadingZeros(value) {
  return value.replace(/^0+(?=\d)/, '')
}
export function inventoryProductMatchRank(product, rawQuery, extraFields = []) {
  const query = normalizeSearchText(rawQuery)
  if (!query) return 0
  const queryNoZero = stripLeadingZeros(query)
  const codes = [product.codigo_barras, product.clave_sicar].map(normalizeSearchText).filter(Boolean)
  if (codes.some((code) => code === query)) return 0
  if (queryNoZero && codes.some((code) => stripLeadingZeros(code) === queryNoZero)) return 1
  if (codes.some((code) => code.startsWith(query))) return 2
  if (codes.some((code) => code.includes(query))) return 3
  const description = normalizeSearchText(product.descripcion)
  if (description === query) return 4
  if (description.startsWith(query)) return 5
  if (description.includes(query)) return 6
  const extras = extraFields.map(normalizeSearchText).filter(Boolean)
  if (extras.some((value) => value === query || value.includes(query))) return 7
  return Infinity
}
