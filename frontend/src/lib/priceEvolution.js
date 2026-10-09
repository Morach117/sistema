import { calculateCost } from '../features/recepciones/receptionCalculations.js'

const enabled = (value) => value === true || value === 1 || value === '1'

export function buildPriceEvolution(raw) {
  if (!Array.isArray(raw) || raw.length === 0) return null

  // API rows arrive newest first. Calculate every purchase once so the chart,
  // provider ranking and history all use the reception's tax/discount rules.
  const purchases = raw.map((item) => {
    const provider = String(item.proveedor || 'MANUAL').trim().toUpperCase()
    const cost = calculateCost(item, { proveedor: provider })
    const pieces = Number.parseFloat(item.piezas_por_paquete) || 1
    const packaged = enabled(item.es_paquete)
    const costIsPerPiece = enabled(item.costo_es_por_pieza)
    return {
      item,
      provider,
      cost,
      pieces,
      packaged,
      date: String(item.fecha_carga || '').split(' ')[0],
      unitCost: packaged && pieces > 1 && !costIsPerPiece ? cost.costoFinal / pieces : cost.costoFinal,
    }
  })

  const providers = new Map()
  let bestPrice = Infinity
  let bestProvider = ''
  for (const purchase of purchases) {
    const { provider, date, cost, packaged, pieces, unitCost } = purchase
    if (!providers.has(provider)) {
      providers.set(provider, {
        nombre: provider,
        fecha: date,
        costoBase: cost.costoBase,
        iva: cost.iva.detectado,
        desc: cost.descuento.aplica,
        esPaq: packaged,
        pzas: pieces,
        costoPiezaNeto: unitCost,
      })
    }
    if (unitCost > 0 && unitCost < bestPrice) {
      bestPrice = unitCost
      bestProvider = provider
    }
  }

  const chart = [...purchases].reverse().map(({ date, unitCost, provider }) => ({
    fecha: date,
    costo: unitCost,
    proveedor: provider,
  }))
  let variation = { tipo: 'estable', val: 0, text: 'Mismo precio que la compra anterior' }
  if (chart.length > 1) {
    const currentPrice = chart[chart.length - 1].costo
    const previousPrice = chart[chart.length - 2].costo
    if (currentPrice > previousPrice) variation = { tipo: 'subio', val: currentPrice - previousPrice, text: 'Subió respecto a compra anterior' }
    else if (currentPrice < previousPrice) variation = { tipo: 'bajo', val: previousPrice - currentPrice, text: 'Bajó respecto a compra anterior' }
  } else {
    variation = { tipo: 'estable', val: 0, text: 'Requiere 2 compras para comparar' }
  }

  return {
    header: { sicar: raw[0].sicar, desc: raw[0].desc_final || raw[0].descripcion_original },
    mejor: { precio: bestPrice, prov: bestProvider },
    ultimo: { precio: chart[chart.length - 1]?.costo || 0, fecha: chart[chart.length - 1]?.fecha || '' },
    variacion: variation,
    provMap: [...providers.values()].sort((a, b) => a.costoPiezaNeto - b.costoPiezaNeto),
    grafica: chart,
    historial: purchases.map(({ item, provider, date, packaged, unitCost }) => ({
      fecha: date,
      factura: item.numero_remision,
      prov: provider,
      cantidad: item.cantidad,
      esPaq: packaged,
      pzas: item.piezas_por_paquete,
      costoFinal: unitCost,
    })),
  }
}
