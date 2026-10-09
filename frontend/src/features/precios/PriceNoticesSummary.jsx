import { useQuery } from '@tanstack/react-query'
import { ArrowRight, Loader2, TrendingUp } from 'lucide-react'
import { Link } from 'react-router-dom'
import api from '@/lib/api'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import PriceNoticeCard from './PriceNoticeCard'
import { noticeError } from './priceNoticeUtils'

export default function PriceNoticesSummary({ canOpenModule = false }) {
  const query = useQuery({
    queryKey: ['avisos-precios', 'resumen'],
    queryFn: async ({ signal }) => (await api.get('/api/avisos-precios/resumen', { signal })).data.data,
    retry: false,
    refetchInterval: 15_000,
    refetchOnWindowFocus: true,
  })
  const data = query.data
  const recent = Array.isArray(data?.recientes) ? data.recientes : []

  return (
    <Card className="workspace-panel overflow-hidden">
      <CardHeader className="operation-panel-heading">
        <div className="flex flex-wrap items-center justify-between gap-3"><CardTitle className="flex items-center gap-2 text-base"><TrendingUp aria-hidden="true" className="h-4 w-4 text-primary" />Cambios de precios por sucursal</CardTitle>{canOpenModule && <Link to="/avisos-precios" className="operation-text-link">Ver avisos <ArrowRight aria-hidden="true" className="h-3.5 w-3.5" /></Link>}</div>
        <p className="text-xs text-muted-foreground">Consulta qué sucursales ya confirmaron el nuevo precio de venta.</p>
      </CardHeader>
      <CardContent className="space-y-4 p-5">
        {query.isLoading && <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" />Cargando avisos de precios…</p>}
        {query.error && <div role="alert" className="space-y-2 text-sm text-destructive"><p>{noticeError(query.error, 'No se pudo cargar el seguimiento de precios.')}</p><Button type="button" variant="outline" size="sm" onClick={() => query.refetch()} disabled={query.isFetching}>Reintentar avisos</Button></div>}
        {!query.isLoading && !query.error && <>
          <dl className="grid grid-cols-2 gap-4"><div><dt className="text-xs text-muted-foreground">Avisos con sucursales pendientes</dt><dd className="mt-1 text-2xl font-semibold tabular-nums text-warning">{Number(data?.pendientes || 0).toLocaleString('es-MX')}</dd></div><div><dt className="text-xs text-muted-foreground">Avisos confirmados por todas</dt><dd className="mt-1 text-2xl font-semibold tabular-nums text-success">{Number(data?.confirmados || 0).toLocaleString('es-MX')}</dd></div></dl>
          {recent.length ? <div className="grid gap-3">{recent.map((notice) => <PriceNoticeCard key={notice.id} notice={notice} />)}</div> : <p className="text-sm text-muted-foreground">Aún no hay avisos de precios. Aparecerán al enviar un aumento desde Recepciones.</p>}
        </>}
      </CardContent>
    </Card>
  )
}
