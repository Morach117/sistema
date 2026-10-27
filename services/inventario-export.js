const XLSX = require('xlsx');

const textCell = (value) => ({ t: 's', v: String(value ?? '') });
const codeCell = (value) => ({ ...textCell(value), z: '@' });
const numberCell = (value) => ({ t: 'n', v: value, z: '0.##' });

function numeric(value, label) {
  if (!['number', 'string'].includes(typeof value) || String(value).trim() === '' || !Number.isFinite(Number(value))) {
    throw new TypeError(`${label} inválida para exportar el inventario.`);
  }
  return Number(value);
}

function appendSheet(workbook, name, headers, rows, widths) {
  const sheet = XLSX.utils.aoa_to_sheet([headers.map(textCell), ...rows]);
  sheet['!cols'] = widths.map((wch) => ({ wch }));
  sheet['!autofilter'] = { ref: sheet['!ref'] };
  XLSX.utils.book_append_sheet(workbook, sheet, name);
}

function createInventoryWorkbook({ inventario, productos }) {
  const rows = productos.map((product) => {
    const codigo = String(product.codigo_barras ?? '').trim() || String(product.clave_sicar ?? '').trim();
    const cantidad = numeric(product.cantidad, 'Cantidad');
    if (cantidad < 0) throw new TypeError('Cantidad inválida para exportar el inventario.');
    const existencia = numeric(product.existencia, 'Existencia');
    const diferencia = product.diferencia == null
      ? Math.round((cantidad - existencia) * 100) / 100
      : numeric(product.diferencia, 'Diferencia');
    return { product, codigo, cantidad, existencia, diferencia };
  });
  const workbook = XLSX.utils.book_new();
  workbook.Props = { Title: String(inventario?.nombre ?? 'Inventario físico') };
  const compatibilityRows = (items) => items.map((row) => [codeCell(row.codigo), numberCell(row.cantidad)]);
  appendSheet(workbook, 'Inventario Completo', ['Codigo', 'Existencia'], compatibilityRows(rows), [24, 16]);
  const leadingZeroRows = rows.filter((row) => row.codigo.startsWith('0'));
  if (leadingZeroRows.length) {
    appendSheet(workbook, 'Codigos con 0 Inicial', ['Codigo', 'Existencia'], compatibilityRows(leadingZeroRows), [24, 16]);
  }
  appendSheet(workbook, 'Detalle', [
    'Clave SICAR', 'Codigo', 'Descripcion', 'Letra', 'Existencia de referencia', 'Conteo fisico', 'Diferencia', 'Empleado', 'Observacion',
  ], rows.map(({ product, codigo, cantidad, existencia, diferencia }) => [
    codeCell(product.clave_sicar), codeCell(codigo), textCell(product.descripcion), textCell(product.letra),
    numberCell(existencia), numberCell(cantidad), numberCell(diferencia), textCell(product.empleado), textCell(product.observacion),
  ]), [22, 24, 52, 10, 24, 16, 16, 28, 52]);
  return XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx', compression: true });
}

module.exports = { createInventoryWorkbook };
