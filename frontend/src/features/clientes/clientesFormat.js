const moneyFormat = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' })
export const money = (value) => value == null ? '—' : moneyFormat.format(Number(value))
export const monthLabel = (month) => month ? new Date(`${month}-15T12:00:00Z`).toLocaleDateString('es-MX', { month: 'long', year: 'numeric', timeZone: 'UTC' }) : 'Histórico completo'
export const currentMonth = () => {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Mexico_City', year: 'numeric', month: '2-digit' }).formatToParts(new Date())
  return `${parts.find((part) => part.type === 'year').value}-${parts.find((part) => part.type === 'month').value}`
}
