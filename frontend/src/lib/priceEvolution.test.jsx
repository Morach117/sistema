import { describe, expect, it } from 'vitest'
import { buildPriceEvolution } from './priceEvolution.js'

const purchase = (fields = {}) => ({
  sicar: 'ABC',
  descripcion_original: 'Cuaderno',
  fecha_carga: '2026-10-02 11:00:00',
  numero_remision: 'M-1',
  cantidad: 1,
  costo_unitario: 100,
  proveedor: 'MANUAL',
  aplica_iva: 1,
  aplica_descuento_manual: null,
  ...fields,
})

describe('price evolution uses reception cost rules consistently', () => {
  it('applies MANUAL 5% without IVA throughout ranking, chart and history', () => {
    const data = buildPriceEvolution([purchase({ iva_tasa: 0.16, costo_incluye_iva: 1 })])
    expect(data.mejor).toEqual({ precio: 95, prov: 'MANUAL' })
    expect(data.ultimo.precio).toBe(95)
    expect(data.grafica[0].costo).toBe(95)
    expect(data.historial[0].costoFinal).toBe(95)
    expect(data.provMap[0]).toMatchObject({ costoPiezaNeto: 95, costoBase: 100, iva: false, desc: true })
  })

  it.each([
    ['PAOLA', 100, {}, 110.2],
    ['OPERADORA DE PAPELERIAS', 100, {}, 110.2],
    ['TONY', 100, { aplica_descuento: 1 }, 110.2],
    ['TONY', 116, { aplica_descuento: 1, iva_tasa: 0.16, costo_incluye_iva: 1 }, 110.2],
    ['TONY', 116, { aplica_descuento: 0, iva_tasa: 0.16, costo_incluye_iva: 1 }, 116],
    ['OPTIVOSA', 100, {}, 116],
    ['MEGAMER', 100, {}, 116],
    ['SINDESC', 100, {}, 116],
    ['TONY', 100, { aplica_descuento_manual: 1 }, 95],
    ['PAOLA', 100, { aplica_descuento_manual: 0 }, 116],
    ['MANUAL', 100, { aplica_descuento_manual: 0 }, 100],
  ])('preserves %s tax/discount/override rules in every price view', (proveedor, costo_unitario, flags, expected) => {
    const data = buildPriceEvolution([purchase({ proveedor, costo_unitario, ...flags })])
    expect(data.mejor.precio).toBe(expected)
    expect(data.ultimo.precio).toBe(expected)
    expect(data.provMap[0].costoPiezaNeto).toBe(expected)
    expect(data.grafica[0].costo).toBe(expected)
    expect(data.historial[0].costoFinal).toBe(expected)
  })

  it('divides packages per piece and keeps latest provider price, chronological chart and cheapest historical purchase', () => {
    const data = buildPriceEvolution([
      purchase({ fecha_carga: '2026-10-02 11:00:00', costo_unitario: 100, es_paquete: 1, piezas_por_paquete: 4, numero_remision: 'NEW' }),
      purchase({ fecha_carga: '2026-09-01 11:00:00', costo_unitario: 80, es_paquete: 1, piezas_por_paquete: 4, numero_remision: 'OLD' }),
    ])
    expect(data.mejor.precio).toBe(19)
    expect(data.ultimo).toEqual({ precio: 23.75, fecha: '2026-10-02' })
    expect(data.provMap).toHaveLength(1)
    expect(data.provMap[0]).toMatchObject({ costoPiezaNeto: 23.75, esPaq: true, pzas: 4 })
    expect(data.grafica.map((row) => row.costo)).toEqual([19, 23.75])
    expect(data.historial.map((row) => [row.factura, row.costoFinal])).toEqual([['NEW', 23.75], ['OLD', 19]])
    expect(data.variacion).toMatchObject({ tipo: 'subio', val: 4.75 })
  })

  it('returns no result for an empty response', () => {
    expect(buildPriceEvolution([])).toBeNull()
    expect(buildPriceEvolution(null)).toBeNull()
  })

  it.each([1, '1', true])('keeps new per-piece costs comparable to legacy box costs (flag %s)', (costo_es_por_pieza) => {
    const data = buildPriceEvolution([
      purchase({ fecha_carga: '2026-10-08 11:00:00', costo_unitario: 10, es_paquete: 1, piezas_por_paquete: 12, costo_es_por_pieza, aplica_descuento_manual: 0, numero_remision: 'NEW' }),
      purchase({ fecha_carga: '2026-09-01 11:00:00', costo_unitario: 120, es_paquete: 1, piezas_por_paquete: 12, costo_es_por_pieza: null, aplica_descuento_manual: 0, numero_remision: 'OLD' }),
    ])
    expect(data.grafica.map((row) => row.costo)).toEqual([10, 10])
    expect(data.historial.map((row) => row.costoFinal)).toEqual([10, 10])
    expect(data.mejor.precio).toBe(10)
    expect(data.ultimo.precio).toBe(10)
    expect(data.provMap[0].costoPiezaNeto).toBe(10)
    expect(data.variacion.tipo).toBe('estable')
  })
})
