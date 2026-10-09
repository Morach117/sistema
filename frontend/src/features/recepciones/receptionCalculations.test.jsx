import { describe, expect, it } from 'vitest'

import {
  buildReceptionSummary,
  calculateCost,
  calculatePresentation,
  calculatePresentationCost,
  capturedPieceCost,
  priceComparison,
  validateReceptionItems,
} from './receptionCalculations.js'

describe('reception calculations', () => {
  it('calculates box cost from the net piece cost without compounding when the box changes', () => {
    expect(calculatePresentationCost({ es_paquete: 1, piezas_por_paquete: 12 }, 10)).toEqual({ costoPorPieza: 10, costoPresentacion: 120, unidad: 'caja' })
    expect(calculatePresentationCost({ es_paquete: 1, piezas_por_paquete: 6 }, 10).costoPresentacion).toBe(60)
    expect(calculatePresentationCost({ es_paquete: 0, piezas_por_paquete: 12 }, 10)).toEqual({ costoPorPieza: 10, costoPresentacion: 10, unidad: 'pieza' })
  })

  it('applies tax and discount once before calculating the box cost', () => {
    const item = { es_paquete: 1, piezas_por_paquete: 12, costo_unitario: 10, costo_incluye_iva: 1, iva_tasa: 0.16, aplica_descuento: 1 }
    const cost = calculateCost(item, { proveedor: 'TONY' })
    expect(calculatePresentationCost(item, cost.costoFinal).costoPresentacion).toBe(114)
    expect(item.costo_unitario).toBe(10)
    expect(() => calculatePresentationCost({ es_paquete: 1, piezas_por_paquete: 0 }, 10)).toThrow(/caja/)
  })

  it('totals piece quantities and box quantities using the same piece cost', () => {
    const base = { clave_sicar: 'A', proveedor: 'SINDESC', costo_unitario: 10, costo_es_por_pieza: 1 }
    expect(buildReceptionSummary([{ ...base, cantidad: 24, es_paquete: 1, piezas_por_paquete: 12 }])).toMatchObject({ cajas: 2, costoTotal: 240 })
    expect(buildReceptionSummary([{ ...base, cantidad: 3, es_paquete: 0 }])).toMatchObject({ piezas: 3, costoTotal: 30 })
    expect(buildReceptionSummary([{ ...base, costo_unitario: 120, costo_es_por_pieza: null, cantidad: 24, es_paquete: 1, piezas_por_paquete: 12 }])).toMatchObject({ cajas: 2, costoTotal: 240 })
  })

  it('converts legacy box costs for display while keeping new piece costs intact', () => {
    expect(capturedPieceCost({ costo_unitario: 120, es_paquete: 1, piezas_por_paquete: 12 })).toBe(10)
    expect(capturedPieceCost({ costo_unitario: 10, es_paquete: 1, piezas_por_paquete: 12, costo_es_por_pieza: 1 })).toBe(10)
    expect(capturedPieceCost({ costo_unitario: 10, es_paquete: 0, piezas_por_paquete: 12 })).toBe(10)
  })
  it('keeps missing SICAR and blank physical count as non-blocking review', () => {
    const issues = validateReceptionItems([{ id: 1, cantidad: 10, costo_unitario: 5, existencia_lapiz: 0 }])

    expect(issues.map(({ code, severity }) => ({ code, severity }))).toEqual([
      { code: 'missing-sicar', severity: 'review' },
      { code: 'missing-physical-count', severity: 'review' },
    ])
  })

  it('returns purchase, 20%, 30%, sale and real profit without changing sale', () => {
    expect(priceComparison({ precio_venta: 24 }, 19.49)).toEqual({
      compra: 19.49,
      sugerido20: 23.39,
      sugerido30: 25.34,
      ventaActual: 24,
      gananciaActual: 4.51,
      margenActual: 23.1,
    })
  })

  it('keeps invoice box math as quantity divided by pieces per box', () => {
    expect(calculatePresentation({ cantidad: 10, esPaquete: true, piezasPorPaquete: 4 })).toMatchObject({
      cantidadFacturada: 10,
      cantidadPresentacion: 2.5,
      piezasPorPaquete: 4,
      unidad: 'cajas',
    })
  })

  it('keeps invalid package configuration and zero cost as blocking errors', () => {
    const issues = validateReceptionItems([
      { id: 1, cantidad: 10, es_paquete: true, piezas_por_paquete: 0, costo_unitario: 0, clave_sicar: 'A' },
    ])

    expect(issues.map(({ code, severity }) => ({ code, severity }))).toEqual([
      { code: 'zero-cost', severity: 'error' },
      { code: 'missing-physical-count', severity: 'review' },
      { code: 'invalid-package-config', severity: 'error' },
    ])
  })

  it.each([
    {},
    { aplica_iva: 1 },
    { aplica_iva: 1, iva_tasa: 0.16, costo_incluye_iva: 1 },
    { source: { tipo: 'xml', costoIncluyeIva: true, ivaDetectado: 0.16 } },
  ])('applies MANUAL 5% directly to captured cost and reports no IVA with %j', (flags) => {
    expect(calculateCost({ costo_unitario: 100, ...flags }, { proveedor: 'MANUAL' })).toEqual({
      costoBase: 100,
      costoConIva: 100,
      costoFinal: 95,
      iva: { detectado: false, porcentaje: 0, aplicado: false, yaIncluido: false },
      descuento: { aplica: true, porcentaje: 5, origen: 'proveedor' },
    })
  })

  it('applies a manual discount override without IVA for an XML provider', () => {
    const result = calculateCost({ costo_unitario: 100, aplica_iva: 1, iva_tasa: 0.16, costo_incluye_iva: 1, aplica_descuento_manual: 1 }, { proveedor: 'TONY', porcentaje: 5 })
    expect(result.costoBase).toBe(100)
    expect(result.costoConIva).toBe(100)
    expect(result.costoFinal).toBe(95)
    expect(result.iva).toEqual({ detectado: false, porcentaje: 0, aplicado: false, yaIncluido: false })
    expect(result.descuento.origen).toBe('manual')
  })

  it('keeps manual deactivation precedence and regular XML tax behavior', () => {
    expect(calculateCost({ costo_unitario: 100, aplica_iva: 1, aplica_descuento_manual: 0 }, { proveedor: 'MANUAL' }).costoFinal).toBe(100)
    expect(calculateCost({ costo_unitario: 100, aplica_iva: 1, aplica_descuento_manual: 0 }, { proveedor: 'TONY' }).costoFinal).toBe(116)
  })

  it.each(['OPTIVOSA', 'MEGAMER', 'SINDESC'])('preserves ordinary IVA and no discount for %s', (proveedor) => {
    const cost = calculateCost({ costo_unitario: 100, aplica_iva: 1 }, { proveedor })
    expect(cost.costoFinal).toBe(116)
    expect(cost.descuento.aplica).toBe(false)
  })

  it('preserves Tony XML IVA-included costs and concept discounts', () => {
    const cost = calculateCost({ costo_unitario: 116, costo_incluye_iva: 1, iva_tasa: 0.16, aplica_descuento: 1 }, { proveedor: 'TONY' })
    expect(cost.costoFinal).toBe(110.2)
    expect(cost.iva).toEqual({ detectado: true, porcentaje: 0.16, aplicado: false, yaIncluido: true })
  })

  it('summarizes the same manual and persisted XML costs as the backend', () => {
    expect(buildReceptionSummary([
      { clave_sicar: 'A', cantidad: 1, costo_unitario: 100, proveedor: 'MANUAL', aplica_iva: 1 },
      { clave_sicar: 'B', cantidad: 1, costo_unitario: 116, proveedor: 'TONY', iva_tasa: 0.16, costo_incluye_iva: 1, aplica_descuento: 1 },
    ]).costoTotal).toBe(205.2)
  })
})
