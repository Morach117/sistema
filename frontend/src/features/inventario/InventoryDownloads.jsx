import { Download, Files, PackageCheck } from 'lucide-react'
import { Button } from '@/components/ui/button'

export default function InventoryDownloads({ summary, onDownload, downloading, disabled }) {
  const exports = summary.exportacion || { nuevos: 0, total: 0 }
  return <section className="grid gap-5" aria-label="Centro de descargas">
    <div><h2 className="text-lg font-semibold">Descarga tus resultados</h2><p className="mt-1 text-sm text-muted-foreground">Al validar un conteo en Revisión, el producto queda listo para descargar en Excel.</p></div>
    <div className="inventory-export-grid">{[
      { type: 'nuevo', title: 'Lote nuevo', icon: PackageCheck, amount: exports.nuevos, description: 'Productos validados que aún están por descargar.', note: 'Si corriges un conteo, vuelve a validarlo para incluirlo en el siguiente lote.', label: 'Descargar lote nuevo' },
      { type: 'total', title: 'Inventario acumulado', icon: Files, amount: exports.total, description: 'Todos los productos aprobados de esta jornada, incluidos los lotes anteriores.', note: 'Puedes descargarlo de nuevo cuando necesites un respaldo completo.', label: 'Descargar todo lo aprobado' },
    ].map(({ type, title, icon: Icon, amount, description, note, label }) => <article key={type} className={`workspace-panel inventory-export-card ${type === 'nuevo' ? 'is-new' : ''}`}>
      <Icon aria-hidden="true" className="h-8 w-8" /><h3>{title}</h3><p>{description}</p><strong className="inventory-export-number">{Number(amount || 0).toLocaleString('es-MX')}</strong><span className="text-sm">productos listos</span><p className="inventory-export-note">{note}</p>
      <Button type="button" variant={type === 'nuevo' ? 'default' : 'outline'} disabled={disabled || !!downloading || !Number(amount)} onClick={() => onDownload(type)}><Download aria-hidden="true" className="h-4 w-4" />{downloading === type ? 'Preparando archivo…' : label}</Button>
    </article>)}</div>
    <p className="text-sm text-muted-foreground">Los códigos conservan sus ceros iniciales. La hoja Detalle incluye responsable, cantidad contada y diferencias.</p>
  </section>
}
