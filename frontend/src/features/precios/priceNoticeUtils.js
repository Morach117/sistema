export function formatPrice(value) {
  if (value === null || value === undefined || value === '') return 'Sin referencia'
  const amount = Number(value)
  return Number.isFinite(amount)
    ? amount.toLocaleString('es-MX', { style: 'currency', currency: 'MXN' })
    : 'Sin referencia'
}

export function noticeDate(value) {
  if (!value) return ''
  const date = new Date(String(value).replace(' ', 'T'))
  return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString('es-MX')
}

export function noticeError(error, fallback) {
  return error?.response?.data?.error || error?.message || fallback
}

export function newNoticeKey() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID()
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16))
  bytes[6] = (bytes[6] & 15) | 64
  bytes[8] = (bytes[8] & 63) | 128
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

export function priceIncreaseError(previous, next) {
  const oldPrice = Number(previous)
  const newPrice = Number(next)
  if (String(previous).trim() === '' || !Number.isFinite(oldPrice) || oldPrice <= 0) {
    return 'Escribe un precio de venta anterior mayor que cero.'
  }
  if (String(next).trim() === '' || !Number.isFinite(newPrice) || newPrice <= oldPrice) {
    return 'El nuevo precio de venta debe ser mayor que el anterior.'
  }
  if (oldPrice > 9999999999.99 || newPrice > 9999999999.99) return 'El precio excede el máximo permitido.'
  if ([oldPrice, newPrice].some((price) => Math.abs(price * 100 - Math.round(price * 100)) > 0.000001)) {
    return 'Usa hasta dos decimales para los precios de venta.'
  }
  return ''
}
