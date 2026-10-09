const test = require('node:test');
const assert = require('node:assert/strict');

const {
  buildReceptionSummary,
  calculateCost,
  calculatePresentation,
  providerFrom,
  resolveDiscount,
  validateReceptionItems
} = require('../../services/reception-rules');

test('providerFrom identifies Tony by RFC and the known providers by name', () => {
  assert.equal(providerFrom({ $: { Rfc: 'TTI961202IM1', Nombre: 'Distribuidora cualquiera' } }), 'TONY');
  assert.equal(providerFrom({ $: { Rfc: 'XAXX010101000', Nombre: 'Paola Papeleria' } }), 'PAOLA');
  assert.equal(providerFrom({ $: { Rfc: 'XAXX010101000', Nombre: 'Operadora de Papelerias' } }), 'PAOLA');
  assert.equal(providerFrom({ $: { Rfc: 'OTV801119HU2', Nombre: 'Optivosa' } }), 'OPTIVOSA');
  assert.equal(providerFrom({ $: { Rfc: 'XAXX010101000', Nombre: 'Megamer mayoreo' } }), 'MEGAMER');
  assert.equal(providerFrom({ $: { Rfc: 'XAXX010101000', Nombre: 'Proveedor libre' } }), 'MANUAL');
});

test('resolveDiscount applies Tony XML discounts, Paola global discounts, and manual precedence', () => {
  assert.deepEqual(
    resolveDiscount({ proveedor: 'TONY', aplica_descuento: 1, aplica_descuento_manual: null }),
    { aplica: true, porcentaje: 0.05, origen: 'xml' }
  );
  assert.deepEqual(
    resolveDiscount({ proveedor: 'PAOLA', aplica_descuento: 0, aplica_descuento_manual: null }),
    { aplica: true, porcentaje: 0.05, origen: 'proveedor' }
  );
  assert.deepEqual(
    resolveDiscount({ proveedor: 'PAOLA', aplica_descuento: 1, aplica_descuento_manual: 0 }),
    { aplica: false, porcentaje: 0, origen: 'manual' }
  );
  assert.deepEqual(
    resolveDiscount({ proveedor: 'MANUAL', aplica_descuento: 0, aplica_descuento_manual: 1 }),
    { aplica: true, porcentaje: 0.05, origen: 'manual' }
  );
  assert.deepEqual(
    resolveDiscount({ proveedor: 'MANUAL', aplica_descuento: 0 }),
    { aplica: true, porcentaje: 0.05, origen: 'proveedor' }
  );
});

test('calculatePresentation converts sealed package quantities into exact cajas', () => {
  assert.deepEqual(
    calculatePresentation({ cantidad: 100, esPaquete: true, piezasPorPaquete: 10 }),
    {
      cantidadFacturada: 100,
      unidades: 100,
      esPaquete: true,
      piezasPorPaquete: 10,
      cantidadPresentacion: 10,
      presentacion: 'CAJAS'
    }
  );
});

test('calculatePresentation rejects invalid package configuration', () => {
  assert.throws(
    () => calculatePresentation({ cantidad: 12, esPaquete: true, piezasPorPaquete: 0 }),
    /caja|paquete/i
  );
});

test('calculateCost keeps XML IVA-included cost from being taxed twice', () => {
  assert.deepEqual(
    calculateCost({
      costoUnitario: 116,
      proveedor: 'TONY',
      aplicaIva: 1,
      aplicaDescuento: 1,
      aplicaDescuentoManual: null,
      source: { tipo: 'xml', costoIncluyeIva: true, ivaDetectado: 0.16 }
    }),
    {
      costoBase: 116,
      costoConIva: 116,
      costoFinal: 110.2,
      costoPorPieza: 110.2,
      iva: { detectado: true, porcentaje: 0.16, aplicado: false, yaIncluido: true },
      descuento: { aplica: true, porcentaje: 0.05, origen: 'xml' }
    }
  );
});

test('calculateCost trusts the persisted costoIncluyeIva flag after reload', () => {
  assert.deepEqual(
    calculateCost({
      costoUnitario: 29,
      proveedor: 'TONY',
      aplica_iva: 0,
      iva_tasa: 0.16,
      costoIncluyeIva: 1,
      aplica_descuento: 0
    }),
    {
      costoBase: 29,
      costoConIva: 29,
      costoFinal: 29,
      costoPorPieza: 29,
      iva: { detectado: true, porcentaje: 0.16, aplicado: false, yaIncluido: true },
      descuento: { aplica: false, porcentaje: 0, origen: 'xml' }
    }
  );
});

test('calculateCost preserves ambiguous discounted Tony legacy rows as historical taxable behavior', () => {
  assert.deepEqual(
    calculateCost({
      costoUnitario: 29,
      proveedor: 'TONY',
      aplica_iva: 1,
      aplica_descuento: 1
    }),
    {
      costoBase: 29,
      costoConIva: 33.64,
      costoFinal: 31.958,
      costoPorPieza: 31.958,
      iva: { detectado: true, porcentaje: 0.16, aplicado: true, yaIncluido: false },
      descuento: { aplica: true, porcentaje: 0.05, origen: 'xml' }
    }
  );
});

test('calculateCost applies manual supplier 5% directly to captured cost and reports no IVA', () => {
  for (const flags of [
    {},
    { aplica_iva: 1 },
    { aplica_iva: 1, iva_tasa: 0.16, costo_incluye_iva: 1 },
    { source: { tipo: 'xml', costoIncluyeIva: true, ivaDetectado: 0.16 } }
  ]) {
    assert.deepEqual(
      calculateCost({ costoUnitario: 100, proveedor: 'MANUAL', aplica_descuento: 0, ...flags }),
      {
        costoBase: 100,
        costoConIva: 100,
        costoFinal: 95,
        costoPorPieza: 95,
        iva: { detectado: false, porcentaje: 0, aplicado: false, yaIncluido: false },
        descuento: { aplica: true, porcentaje: 0.05, origen: 'proveedor' }
      }
    );
  }
});

test('calculateCost applies a manual discount override without IVA for an XML provider', () => {
  assert.deepEqual(
    calculateCost({
      costoUnitario: 100,
      proveedor: 'TONY',
      aplica_iva: 1,
      iva_tasa: 0.16,
      costo_incluye_iva: 1,
      aplica_descuento_manual: 1,
      esPaquete: true,
      piezasPorPaquete: 4
    }),
    {
      costoBase: 100,
      costoConIva: 100,
      costoFinal: 95,
      costoPorPieza: 23.75,
      iva: { detectado: false, porcentaje: 0, aplicado: false, yaIncluido: false },
      descuento: { aplica: true, porcentaje: 0.05, origen: 'manual' }
    }
  );
});

test('manual discount deactivation keeps precedence and ordinary XML provider tax remains active', () => {
  const manual = calculateCost({ costoUnitario: 100, proveedor: 'MANUAL', aplica_iva: 1, aplica_descuento_manual: 0 });
  assert.equal(manual.costoFinal, 100);
  assert.equal(manual.iva.aplicado, false);
  const tony = calculateCost({ costoUnitario: 100, proveedor: 'TONY', aplica_iva: 1, aplica_descuento_manual: 0 });
  assert.equal(tony.costoFinal, 116);
  assert.equal(tony.iva.aplicado, true);
});

test('XML providers without discounts retain tax and never inherit the MANUAL discount', () => {
  for (const proveedor of ['OPTIVOSA', 'MEGAMER', 'SINDESC']) {
    const cost = calculateCost({ costoUnitario: 100, proveedor, aplica_iva: 1 });
    assert.equal(cost.costoFinal, 116);
    assert.equal(cost.descuento.aplica, false);
  }
});

test('buildReceptionSummary matches final costs for manual capture and persisted XML IVA', () => {
  const summary = buildReceptionSummary([
    { clave_sicar: 'A', cantidad: 1, costo_unitario: 100, proveedor: 'MANUAL', aplica_iva: 1 },
    { clave_sicar: 'B', cantidad: 1, costo_unitario: 116, proveedor: 'TONY', iva_tasa: 0.16, costo_incluye_iva: 1, aplica_descuento: 1 }
  ]);
  assert.equal(summary.costoTotal, 205.2);
});

test('validateReceptionItems and buildReceptionSummary surface blocking issues and totals', () => {
  const items = [
    {
      id: 1,
      clave_final: 'ABC123',
      cantidad: 100,
      costo_unitario: 58,
      proveedor: 'PAOLA',
      aplica_iva: 0,
      aplica_descuento: 0,
      aplica_descuento_manual: null,
      es_paquete: 1,
      piezas_por_paquete: 10,
      revision_pendiente: 0
    },
    {
      id: 2,
      clave_final: '',
      cantidad: 4,
      costo_unitario: 0,
      proveedor: 'MANUAL',
      aplica_iva: 0,
      aplica_descuento: 0,
      aplica_descuento_manual: null,
      es_paquete: 1,
      piezas_por_paquete: 0,
      revision_pendiente: 2
    }
  ];

  assert.deepEqual(validateReceptionItems(items), [
    { itemId: 2, code: 'missing-sicar', severity: 'warning' },
    { itemId: 2, code: 'zero-cost', severity: 'error' },
    { itemId: 2, code: 'review-pending', severity: 'warning' },
    { itemId: 2, code: 'invalid-package-config', severity: 'error' }
  ]);
  assert.deepEqual(buildReceptionSummary(items), {
    productos: 2,
    cajas: 10,
    piezas: 4,
    costoTotal: 551,
    articulosRevision: 1,
    errores: 2
  });
});

test('calculateCost keeps flagged piece costs intact and legacy box costs divided', () => {
  for (const flag of [true, 1, '1']) {
    const cost = calculateCost({ costoUnitario: 10, costo_es_por_pieza: flag, esPaquete: true, piezasPorPaquete: 12, proveedor: 'MANUAL', aplicaDescuentoManual: 0 });
    assert.equal(cost.costoFinal, 10);
    assert.equal(cost.costoPorPieza, 10);
  }
  const camelCase = calculateCost({ costoUnitario: 10, costoEsPorPieza: 1, esPaquete: true, piezasPorPaquete: 12, proveedor: 'MANUAL', aplicaDescuentoManual: 0 });
  assert.equal(camelCase.costoPorPieza, 10);
  for (const flag of [undefined, null, 0]) {
    const legacy = calculateCost({ costoUnitario: 120, costo_es_por_pieza: flag, esPaquete: true, piezasPorPaquete: 12, proveedor: 'MANUAL', aplicaDescuentoManual: 0 });
    assert.equal(legacy.costoFinal, 120);
    assert.equal(legacy.costoPorPieza, 10);
  }
});

test('reception summary multiplies piece quantities consistently across new piece and legacy box costs', () => {
  for (const [costo_unitario, costo_es_por_pieza] of [[10, 1], [120, null]]) {
    const summary = buildReceptionSummary([{ clave_sicar: 'BOX-12', cantidad: 24, costo_unitario, costo_es_por_pieza, es_paquete: 1, piezas_por_paquete: 12, proveedor: 'MANUAL', aplica_descuento_manual: 0 }]);
    assert.equal(summary.costoTotal, 240);
    assert.equal(summary.cajas, 2);
    assert.equal(summary.piezas, 0);
  }
});
