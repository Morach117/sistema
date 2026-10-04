import ManagementHeader from '@/components/management/ManagementHeader'
import { useState } from 'react'
import axios from '@/lib/api'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { LineChart, Line, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid } from 'recharts'
import { TrendingUp, Search, Calendar, Award, ArrowUpRight, ArrowDownRight, Minus, Package, Tag, Loader2 } from 'lucide-react'
import Swal from 'sweetalert2'
import { buildPriceEvolution } from '@/lib/priceEvolution'

export default function EvolucionPrecios() {
  const [busqueda, setBusqueda] = useState('')
  const [datos, setDatos] = useState(null)
  const [loading, setLoading] = useState(false)

  const fmtMoney = (n) => parseFloat(n).toLocaleString('es-MX', { style: 'currency', currency: 'MXN' })

  const handleBuscar = async (e) => {
    e?.preventDefault()
    if (!busqueda.trim()) return
    setLoading(true)
    try {
      const res = await axios.get('/api/evolucion-precios', { params: { buscar_codigo: busqueda } })
      if (res.data.success && res.data.data.length > 0) {
        setDatos(buildPriceEvolution(res.data.data))
      } else {
        setDatos(null)
        Swal.fire({ toast: true, position: 'top', icon: 'info', title: 'Sin resultados', showConfirmButton: false, timer: 2000 })
      }
    } catch {
      Swal.fire('Error', 'Problema al buscar', 'error')
    }
    setLoading(false)
  }

  return (
    <div className="page-workspace space-y-6 pb-10">
      <ManagementHeader icon={TrendingUp} eyebrow="Compras · Análisis" title="Evolución de Precios" description="Compara el costo neto por proveedor y encuentra la mejor opción para tus compras." />

      <Card className="management-scanner overflow-hidden relative">
        <CardContent className="p-5">
          <h2 id="price-search-label" className="mb-3 text-base font-semibold">¿Qué producto deseas analizar?</h2>
          <form onSubmit={handleBuscar} className="flex flex-col gap-3 sm:flex-row">
            <div className="relative min-w-0 flex-1 group">
            <Search aria-hidden="true" className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground group-focus-within:text-primary" />
            <input 
              type="text" 
              aria-labelledby="price-search-label"
              className="min-h-11 w-full rounded-lg border border-input bg-background pl-10 pr-3 text-sm text-foreground outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring"
              placeholder="Ej. 880, 75023157..."
              value={busqueda}
              onChange={e => setBusqueda(e.target.value)}
            />
            </div>
            <Button type="submit" className="min-h-11 px-6" disabled={loading}>
              {loading && <Loader2 aria-hidden="true" className="mr-2 h-4 w-4 animate-spin" />}{loading ? 'Buscando…' : 'Buscar'}
            </Button>
          </form>
          <p className="mt-3 text-xs text-muted-foreground">
            Busca por Clave SICAR, Código o Descripción
          </p>
        </CardContent>
      </Card>

      {datos && (
        <div className="space-y-6 animate-in slide-in-from-bottom-4 duration-500">
          <div className="flex min-w-0 flex-wrap items-center gap-3">
            <div className="bg-primary/10 text-primary px-3 py-1 rounded-lg text-xs font-semibold border border-primary/20">
              SICAR: {datos.header.sicar}
            </div>
            <h3 className="min-w-0 break-words text-xl font-semibold text-foreground tracking-tight [overflow-wrap:anywhere]">
              {datos.header.desc}
            </h3>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            <Card className="border border-border bg-card border-success/20 overflow-hidden relative group">
              <CardContent className="p-6">
                <p className="text-xs font-semibold text-success mb-1">El Mejor Precio</p>
                <div className="text-4xl font-semibold tracking-tight text-foreground">{fmtMoney(datos.mejor.precio)}</div>
                <div className="mt-4 bg-success/10 border border-success/30 rounded-xl px-3 py-2 inline-block">
                  <p className="text-xs font-medium tracking-wide flex items-center gap-2 text-success">
                    <Package className="w-3 h-3" /> {datos.mejor.prov}
                  </p>
                </div>
              </CardContent>
            </Card>

            <Card className="border border-border bg-card group">
              <CardContent className="p-6 relative">
                <div className="w-10 h-10 bg-primary/10 border border-primary/20 text-primary rounded-xl flex items-center justify-center absolute right-6 top-6">
                  <Calendar className="w-5 h-5" />
                </div>
                <p className="text-xs font-semibold text-muted-foreground mb-1">Última Compra</p>
                <div className="text-3xl font-semibold tracking-tight text-foreground">{fmtMoney(datos.ultimo.precio)}</div>
                <div className="mt-4 text-xs font-semibold text-muted-foreground flex items-center gap-2">
                  <Calendar className="w-4 h-4" /> {datos.ultimo.fecha}
                </div>
              </CardContent>
            </Card>

            <Card className="border border-border bg-card group">
              <CardContent className="p-6 relative">
                <div className="w-10 h-10 bg-warning/10 border border-warning/20 text-warning rounded-xl flex items-center justify-center absolute right-6 top-6">
                  <TrendingUp className="w-5 h-5" />
                </div>
                <p className="text-xs font-semibold text-muted-foreground mb-1">Variación Precio</p>
                <div className="text-3xl font-semibold tracking-tight flex items-center gap-2">
                  {datos.variacion.tipo === 'subio' ? <span className="text-destructive flex items-center"><ArrowUpRight className="w-6 h-6 mr-1" />{fmtMoney(datos.variacion.val)}</span> :
                   datos.variacion.tipo === 'bajo' ? <span className="text-success flex items-center"><ArrowDownRight className="w-6 h-6 mr-1" />{fmtMoney(datos.variacion.val)}</span> :
                   <span className="text-muted-foreground flex items-center"><Minus className="w-6 h-6 mr-1" /> Estable</span>}
                </div>
                <div className="mt-4 text-xs font-semibold text-muted-foreground">{datos.variacion.text}</div>
              </CardContent>
            </Card>
          </div>

          {/* Gráfica */}
          <h4 className="text-lg font-semibold text-foreground mt-6 tracking-tight flex items-center gap-2">
            <TrendingUp className="text-primary w-5 h-5" /> Tendencia
          </h4>
          <Card className="border border-border bg-card">
            <CardContent className="p-6">
              <div className="h-[300px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={datos.grafica}>
                    <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                    <XAxis dataKey="fecha" stroke="hsl(var(--muted-foreground))" className="text-xs font-medium" tickLine={false} axisLine={false} />
                    <YAxis tickFormatter={v => `$${v}`} stroke="hsl(var(--muted-foreground))" className="text-xs font-medium" tickLine={false} axisLine={false} />
                    <Tooltip 
                      contentStyle={{ backgroundColor: 'hsl(var(--card))', borderColor: 'hsl(var(--border))', borderRadius: '0.5rem', fontWeight: 500, color: 'hsl(var(--foreground))' }}
                      formatter={(v, n, props) => [fmtMoney(v), `Prov: ${props.payload.proveedor}`]} 
                    />
                    <Line type="monotone" dataKey="costo" stroke="hsl(var(--primary))" strokeWidth={2} dot={{ r: 4, strokeWidth: 2, fill: 'hsl(var(--card))' }} activeDot={{ r: 6, stroke: 'hsl(var(--primary))', strokeWidth: 2, fill: 'hsl(var(--card))' }} />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </CardContent>
          </Card>

          {/* Proveedores */}
          <h4 className="text-lg font-semibold text-foreground mt-6 tracking-tight flex items-center gap-2">
            <Package className="text-primary w-5 h-5" /> Último Precio por Proveedor
          </h4>
          <Card className="border border-border bg-card overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-card border-b border-border text-muted-foreground text-xs font-semibold">
                  <tr>
                    <th className="px-6 py-4">Proveedor</th>
                    <th className="px-6 py-4 text-center">Última Fecha</th>
                    <th className="px-6 py-4 text-right">Costo Base</th>
                    <th className="px-6 py-4 text-center">Detalles</th>
                    <th className="px-6 py-4 text-right text-primary">Costo Neto Unitario</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {datos.provMap.map((p, i) => (
                    <tr key={i} className={`hover:bg-accent transition-colors ${p.costoPiezaNeto === datos.mejor.precio ? 'bg-success/5' : ''}`}>
                      <td className="px-6 py-4 font-semibold text-foreground flex items-center gap-2">
                        {p.nombre} 
                        {p.costoPiezaNeto === datos.mejor.precio && <Award className="w-4 h-4 text-success" />}
                      </td>
                      <td className="px-6 py-4 text-center font-medium text-muted-foreground">{p.fecha}</td>
                      <td className="px-6 py-4 text-right font-medium text-foreground">{fmtMoney(p.costoBase)}</td>
                      <td className="px-6 py-4 text-center">
                        <div className="flex gap-1 justify-center">
                          {p.iva && <span className="bg-primary/10 border border-primary/20 text-primary px-2 py-0.5 rounded text-xs font-semibold">IVA</span>}
                          {p.desc && <span className="bg-primary/10 border border-primary/20 text-primary px-2 py-0.5 rounded text-xs font-semibold">-5% DTO</span>}
                          {p.esPaq && <span className="bg-warning/10 border border-warning/20 text-warning px-2 py-0.5 rounded text-xs font-semibold">Caja {p.pzas}</span>}
                          {!p.iva && !p.desc && !p.esPaq && <span className="text-xs text-muted-foreground font-medium">Directo Neto</span>}
                        </div>
                      </td>
                      <td className="px-6 py-4 text-right font-semibold text-xl text-primary">
                        {fmtMoney(p.costoPiezaNeto)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>

          {/* Historial */}
          <h4 className="text-lg font-semibold text-foreground mt-6 tracking-tight flex items-center gap-2">
            <Tag className="text-primary w-5 h-5" /> Historial de Entradas
          </h4>
          <Card className="border border-border bg-card overflow-hidden mb-10">
            <div className="overflow-x-auto max-h-96 custom-scrollbar">
              <table className="w-full text-left text-sm relative">
                <thead className="bg-card border-b border-border text-muted-foreground text-xs font-semibold sticky top-0 z-10">
                  <tr>
                    <th className="px-6 py-4">Fecha</th>
                    <th className="px-6 py-4">Factura</th>
                    <th className="px-6 py-4">Proveedor</th>
                    <th className="px-6 py-4 text-center">Cant.</th>
                    <th className="px-6 py-4 text-right">Costo Neto Unitario</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {datos.historial.map((h, i) => (
                    <tr key={i} className="hover:bg-accent transition-colors">
                      <td className="px-6 py-4 font-medium text-muted-foreground">{h.fecha}</td>
                      <td className="px-6 py-4 font-mono text-xs"><span className="bg-background border border-border text-muted-foreground px-2 py-1 rounded">{h.factura}</span></td>
                      <td className="px-6 py-4 font-medium text-foreground">{h.prov}</td>
                      <td className="px-6 py-4 text-center font-semibold text-foreground">
                        {h.cantidad} {h.esPaq ? <span className="text-xs bg-primary/10 border border-primary/20 text-primary px-1 py-0.5 rounded ml-1">CAJA ({h.pzas})</span> : <span className="text-xs bg-secondary border border-border text-muted-foreground px-1 py-0.5 rounded ml-1">PIEZA</span>}
                      </td>
                      <td className="px-6 py-4 text-right font-semibold text-success">
                        {fmtMoney(h.costoFinal)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>

        </div>
      )}

    </div>
  )
}
