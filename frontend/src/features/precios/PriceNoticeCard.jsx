import { CheckCircle2, Clock3, CloudUpload, TrendingUp } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { formatPrice, noticeDate } from './priceNoticeUtils'

export default function PriceNoticeCard({ notice, localBranchId, onConfirm }) {
  const branches = Array.isArray(notice.sucursales) ? notice.sucursales : []
  const confirmed = branches.filter((branch) => branch.estado === 'confirmado').length
  const origin = typeof notice.origenSucursal === 'object' ? notice.origenSucursal?.nombre : notice.origenSucursal

  return (
    <article aria-label={`Aviso de ${notice.descripcion}`} className="min-w-0 space-y-4 rounded-xl border border-border bg-card p-4 sm:p-5">
      <div className="flex flex-col items-start justify-between gap-3 sm:flex-row">
        <div className="min-w-0 w-full sm:w-auto sm:flex-1">
          <h3 className="break-words text-base font-semibold">{notice.descripcion}</h3>
          <p className="mt-1 break-words text-xs text-muted-foreground">SICAR: {notice.claveSicar}{notice.codigoBarras && ` · Código: ${notice.codigoBarras}`}{notice.folio && ` · Folio: ${notice.folio}`}</p>
          <p className="mt-1 text-xs text-muted-foreground">{origin && `${origin} · `}{noticeDate(notice.creadoEn)}</p>
        </div>
        <span className={`operation-status shrink-0 self-start ${branches.length && confirmed === branches.length ? 'bg-success/10 text-success' : 'bg-warning/10 text-warning'}`}>{confirmed} de {branches.length} sucursales confirmaron</span>
      </div>
      <div className="flex flex-wrap items-center gap-3 rounded-lg bg-primary/5 p-3">
        <TrendingUp aria-hidden="true" className="h-5 w-5 text-primary" />
        <span className="text-sm text-muted-foreground">Antes <span className="font-medium tabular-nums text-foreground">{formatPrice(notice.precioAnterior)}</span></span>
        <span className="text-sm font-semibold text-primary">Nuevo <span className="tabular-nums">{formatPrice(notice.precioNuevo)}</span></span>
      </div>
      {notice.nota && <p className="whitespace-pre-wrap break-words text-sm text-muted-foreground">{notice.nota}</p>}
      {notice.sincronizacionPendiente && <p role="status" className="flex items-center gap-2 text-xs font-medium text-warning"><CloudUpload aria-hidden="true" className="h-4 w-4 shrink-0" />Pendiente de sincronizar con la Central. Se enviará al recuperar la conexión.</p>}
      <ul aria-label={`Seguimiento por sucursal de ${notice.descripcion}`} className="grid gap-2 sm:grid-cols-2">
        {branches.map((branch) => {
          const done = branch.estado === 'confirmado'
          const local = String(localBranchId || '') === String(branch.id)
          return (
            <li key={branch.id} className={`rounded-lg border px-3 py-2 text-sm ${local ? 'border-primary/40 bg-primary/5' : 'border-border'}`}>
              <div className="flex flex-wrap items-center justify-between gap-2"><span className="font-medium">{branch.nombre}{local ? ' (esta sucursal)' : ''}</span><span className={`inline-flex items-center gap-1.5 text-xs font-medium ${done ? 'text-success' : 'text-warning'}`}>{done ? <CheckCircle2 aria-hidden="true" className="h-3.5 w-3.5" /> : <Clock3 aria-hidden="true" className="h-3.5 w-3.5" />}{done ? 'Confirmado' : 'Pendiente'}</span></div>
              {done && <p className="mt-1 text-xs text-muted-foreground">{typeof branch.confirmadoPor === 'object' ? branch.confirmadoPor?.nombre : branch.confirmadoPor || 'Responsable registrado'}{branch.confirmadoEn ? ` · ${noticeDate(branch.confirmadoEn)}` : ''}</p>}
            </li>
          )
        })}
      </ul>
      {!branches.length && <p className="text-xs text-muted-foreground">El seguimiento aparecerá al sincronizar las sucursales vinculadas.</p>}
      {onConfirm && notice.puedeConfirmar && <Button type="button" variant="outline" className="min-h-11 gap-2" onClick={() => onConfirm(notice)}><CheckCircle2 aria-hidden="true" className="h-4 w-4" />Confirmar cambio en mi sucursal</Button>}
    </article>
  )
}
