import { money, monthLabel } from './clientesFormat'
export function ResumenCompras({ stats, buyers = false }) {
  const values = buyers ? [['Clientes con compras', stats?.clientesConCompras], ['Compras registradas', stats?.totalCompras], ['Total comprado', money(stats?.totalGastado)], ['Ticket promedio', money(stats?.ticketPromedio)]] : [['Compras del periodo', stats?.totalCompras], ['Total del periodo', money(stats?.totalGastado)], ['Ticket promedio', money(stats?.ticketPromedio)]]
  return <dl aria-label={buyers ? 'Resumen de compradores' : 'Estadísticas del cliente'} className={`client-summary grid gap-3 ${buyers ? 'grid-cols-2 sm:grid-cols-4' : 'grid-cols-1 sm:grid-cols-3'}`}>{values.map(([label, value]) => <div key={label} className="min-w-0"><dt className="text-xs text-muted-foreground">{label}</dt><dd className="mt-1 break-words text-lg font-semibold tabular-nums [overflow-wrap:anywhere] sm:text-2xl">{value ?? '—'}</dd></div>)}</dl>
}
export function EvolucionCompras({ data, selectedMonth, onSelectMonth }) {
  const ordered = [...(data || [])].sort((a, b) => a.mes.localeCompare(b.mes))
  const window = selectedMonth ? ordered.filter((entry) => entry.mes <= selectedMonth) : ordered
  const values = window.slice(-12)
  const maximum = Math.max(1, ...values.map((entry) => Number(entry.totalGastado)))
  return <section aria-label="Evolución mensual de compras" className="min-w-0 rounded-xl border border-border bg-muted/20 p-4">
    <div className="mb-3 flex flex-wrap justify-between gap-2"><h3 className="text-xs font-semibold">Compras por mes</h3><span className="text-xs text-muted-foreground">{values.length === 12 ? 'Últimos 12 meses de este periodo' : 'Selecciona una barra para consultar ese mes'}</span></div>
    {values.length ? <div className="flex min-w-0 gap-2 overflow-x-auto pb-1">{values.map((entry) => <button key={entry.mes} type="button" onClick={() => onSelectMonth?.(entry.mes)} aria-label={`${monthLabel(entry.mes)}: ${money(entry.totalGastado)}, ${entry.totalCompras} compras`} aria-pressed={selectedMonth === entry.mes} className={`min-w-16 flex-1 rounded-lg p-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring ${selectedMonth === entry.mes ? 'bg-primary/10' : 'hover:bg-muted'}`}>
      <span className="block text-xs font-semibold tabular-nums">{money(entry.totalGastado)}</span><span aria-hidden="true" className="mt-3 flex h-24 items-end"><span className="block w-full rounded-t-lg bg-primary/70" style={{ height: `${Number(entry.totalGastado) === 0 ? 0 : Math.max(3, Number(entry.totalGastado) / maximum * 100)}%` }} /></span><span className="mt-2 block text-xs capitalize text-muted-foreground">{monthLabel(entry.mes)}</span><span className="block text-xs text-muted-foreground">{entry.totalCompras} compras</span>
    </button>)}</div> : <p className="text-xs text-muted-foreground">No hay compras registradas para mostrar una evolución.</p>}
  </section>
}
