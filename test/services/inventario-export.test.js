const test = require('node:test');
const assert = require('node:assert/strict');
const XLSX = require('xlsx');
const { createInventoryWorkbook } = require('../../services/inventario-export');

const inventory = Object.freeze({ id: 12, nombre: '=Inventario 2026', estado: 'abierto' });
const products = Object.freeze([
  Object.freeze({ clave_sicar: 'L-1', codigo_barras: '  0000123 ', descripcion: '=HYPERLINK("https://example.test")', letra: 'L', existencia: '10.50', cantidad: '0.00', diferencia: '-10.50', empleado: '+Ana', observacion: '@revisar' }),
  Object.freeze({ clave_sicar: 'A-2', codigo_barras: '750456', descripcion: 'Acuarela', letra: 'A', existencia: '2.00', cantidad: '1.25', empleado: '-Beto', observacion: '=1+1' }),
  Object.freeze({ clave_sicar: '000SKU', codigo_barras: '  ', descripcion: 'Sin código', letra: 'S', existencia: '0.20', cantidad: '0.30', empleado: 'Ana', observacion: '' }),
  Object.freeze({ clave_sicar: '=SKU', codigo_barras: null, descripcion: 'Código parecido a fórmula', letra: 'C', existencia: '1.00', cantidad: 2.5, empleado: 'Ana', observacion: 'Texto' }),
]);

function read(buffer) {
  assert.ok(Buffer.isBuffer(buffer));
  assert.equal(buffer.subarray(0, 2).toString(), 'PK');
  return XLSX.read(buffer, { type: 'buffer', cellStyles: true, cellNF: true });
}

test('inventory XLSX preserves the old import sheets, leading zero codes, decimals and physical zero', () => {
  const snapshot = JSON.stringify({ inventory, products });
  const workbook = read(createInventoryWorkbook({ inventario: inventory, productos: products }));
  assert.deepEqual(workbook.SheetNames, ['Inventario Completo', 'Codigos con 0 Inicial', 'Detalle']);
  const complete = workbook.Sheets['Inventario Completo'];
  assert.deepEqual(XLSX.utils.sheet_to_json(complete, { header: 1 }), [
    ['Codigo', 'Existencia'], ['0000123', 0], ['750456', 1.25], ['000SKU', 0.3], ['=SKU', 2.5],
  ]);
  assert.equal(complete.A2.t, 's');
  assert.equal(complete.A2.z, '@');
  assert.equal(complete.B2.t, 'n');
  assert.equal(complete.B3.t, 'n');
  assert.deepEqual(XLSX.utils.sheet_to_json(workbook.Sheets['Codigos con 0 Inicial'], { header: 1 }), [
    ['Codigo', 'Existencia'], ['0000123', 0], ['000SKU', 0.3],
  ]);
  assert.equal(JSON.stringify({ inventory, products }), snapshot);
});

test('detail contains the same approved rows and numeric snapshot differences without interpreting text as formulas', () => {
  const workbook = read(createInventoryWorkbook({ inventario: inventory, productos: products }));
  const detail = workbook.Sheets.Detalle;
  assert.deepEqual(XLSX.utils.sheet_to_json(detail, { header: 1 }), [
    ['Clave SICAR', 'Codigo', 'Descripcion', 'Letra', 'Existencia de referencia', 'Conteo fisico', 'Diferencia', 'Empleado', 'Observacion'],
    ['L-1', '0000123', '=HYPERLINK("https://example.test")', 'L', 10.5, 0, -10.5, '+Ana', '@revisar'],
    ['A-2', '750456', 'Acuarela', 'A', 2, 1.25, -0.75, '-Beto', '=1+1'],
    ['000SKU', '000SKU', 'Sin código', 'S', 0.2, 0.3, 0.1, 'Ana', ''],
    ['=SKU', '=SKU', 'Código parecido a fórmula', 'C', 1, 2.5, 1.5, 'Ana', 'Texto'],
  ]);
  for (const sheet of Object.values(workbook.Sheets)) {
    for (const [address, cell] of Object.entries(sheet)) {
      if (address.startsWith('!')) continue;
      assert.equal(cell.f, undefined, `Unexpected formula at ${address}`);
    }
    assert.equal(sheet['!autofilter'].ref, sheet['!ref']);
    assert.ok(sheet['!cols'].every((column) => column.wch >= 10));
  }
  for (const address of ['A2', 'B2', 'C2', 'D2', 'H2', 'I2', 'I3']) assert.equal(detail[address].t, 's');
  for (const address of ['E2', 'F2', 'G2']) assert.equal(detail[address].t, 'n');
});

test('omits the leading-zero sheet when unnecessary and retains compatible headers for an empty export', () => {
  const ordinary = read(createInventoryWorkbook({ inventario: inventory, productos: [products[1]] }));
  assert.deepEqual(ordinary.SheetNames, ['Inventario Completo', 'Detalle']);
  const empty = read(createInventoryWorkbook({ inventario: inventory, productos: [] }));
  assert.deepEqual(empty.SheetNames, ['Inventario Completo', 'Detalle']);
  assert.deepEqual(XLSX.utils.sheet_to_json(empty.Sheets['Inventario Completo'], { header: 1 }), [['Codigo', 'Existencia']]);
});

test('does not silently convert an uncounted or invalid quantity into physical zero', () => {
  for (const cantidad of [null, undefined, '', true, Infinity, 'incorrecto']) {
    assert.throws(() => createInventoryWorkbook({ inventario: inventory, productos: [{ ...products[0], cantidad }] }), /cantidad/i);
  }
});
