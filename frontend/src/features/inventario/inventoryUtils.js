export const inventoryField = 'inventory-field'
export const inventoryStates = { pendiente: 'En conteo', en_revision: 'En revisión', aprobada: 'Aprobada' }
export function inventoryError(error) {
  return error?.response?.data?.error || 'No se pudo conectar con el servidor. Conservamos los datos; intenta de nuevo.'
}
export function quantity(value) {
  return value === null || value === undefined ? 'Sin contar' : Number(value).toLocaleString('es-MX', { maximumFractionDigits: 2 })
}
