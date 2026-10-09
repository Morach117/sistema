const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

const {
  MAX_TOTAL_UPLOAD_BYTES,
  assignReceptionProvider,
  deleteReceptionItem,
  finalizeReception,
  parseUpload,
  parseUploads,
  updateReceptionItem
} = require('../../services/recepciones-service');

async function temporaryUpload(name, content, mimetype) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'recepcion-test-'));
  const filePath = path.join(directory, name);
  await fs.writeFile(filePath, content, 'utf8');
  return {
    directory,
    file: { path: filePath, originalname: name, mimetype }
  };
}

test('parses the accepted CSV format and removes the temporary file', async (t) => {
  const upload = await temporaryUpload(
    'recepcion.csv',
    'REMISION,CODIGO,DESCRIPCION,CANTIDAD,COSTO,EXISTENCIA\nR-10,SKU-1,Lapiz,2,3.50,1\n',
    'text/csv'
  );
  t.after(() => fs.rm(upload.directory, { recursive: true, force: true }));

  const parsed = await parseUpload({ file: upload.file, maxRows: 10 });

  assert.deepEqual(parsed, {
    format: 'csv',
    remisiones: [{
      folio: 'R10',
      proveedor: 'MANUAL',
      items: [{
        codigo_proveedor: 'SKU-1',
        descripcion_original: 'Lapiz',
        cantidad: 2,
        costo_unitario: 3.5,
        existencia_lapiz: 1,
        aplica_descuento: 0
      }]
    }]
  });
  await assert.rejects(() => fs.access(upload.file.path), { code: 'ENOENT' });
});

test('rejects row counts before CSV parsing and still removes the temporary file', async (t) => {
  const upload = await temporaryUpload(
    'recepcion.csv',
    'R-1,SKU-1,Uno,1,1\nR-1,"unterminated\n',
    'text/csv'
  );
  t.after(() => fs.rm(upload.directory, { recursive: true, force: true }));

  await assert.rejects(
    () => parseUpload({ file: upload.file, maxRows: 1 }),
    (error) => error.statusCode === 422 && /filas/i.test(error.message)
  );
  await assert.rejects(() => fs.access(upload.file.path), { code: 'ENOENT' });
});

test('parses the accepted CFDI XML format and removes the temporary file', async (t) => {
  const upload = await temporaryUpload(
    'factura.xml',
    '<?xml version="1.0"?><cfdi:Comprobante xmlns:cfdi="urn:cfdi" Serie="A" Folio="12"><cfdi:Emisor Rfc="TTI961202IM1" Nombre="TONY"/><cfdi:Conceptos><cfdi:Concepto NoIdentificacion="SKU-2" Descripcion="Papel" Cantidad="3" ValorUnitario="4" Descuento="1"><cfdi:Impuestos><cfdi:Traslados><cfdi:Traslado Impuesto="002" TasaOCuota="0.160000" /></cfdi:Traslados></cfdi:Impuestos></cfdi:Concepto></cfdi:Conceptos></cfdi:Comprobante>',
    'application/xml'
  );
  t.after(() => fs.rm(upload.directory, { recursive: true, force: true }));

  const parsed = await parseUpload({ file: upload.file, maxRows: 10 });

  assert.deepEqual(parsed, {
    format: 'xml',
    remisiones: [{
      folio: 'A12',
      proveedor: 'TONY',
      items: [{
        codigo_proveedor: 'SKU-2',
        descripcion_original: 'Papel',
        cantidad: 3,
        costo_unitario: 4.64,
        existencia_lapiz: 0,
        aplica_iva: 1,
        aplica_descuento: 1,
        source: {
          tipo: 'xml',
          proveedorDetectado: 'TONY',
          ivaDetectado: 0.16,
          costoIncluyeIva: true,
          descuentoPorConcepto: true
        }
      }]
    }]
  });
  await assert.rejects(() => fs.access(upload.file.path), { code: 'ENOENT' });
});

test('removes every temporary file when one file in a bounded batch is invalid', async (t) => {
  const first = await temporaryUpload(
    'valid.csv',
    'REMISION,CODIGO,DESCRIPCION,CANTIDAD,COSTO\nR-1,SKU-1,Uno,1,1\n',
    'text/csv'
  );
  const second = await temporaryUpload('invalid.exe', 'bad', 'application/octet-stream');
  t.after(() => fs.rm(first.directory, { recursive: true, force: true }));
  t.after(() => fs.rm(second.directory, { recursive: true, force: true }));

  await assert.rejects(
    () => parseUploads({ files: [first.file, second.file], maxRows: 10 }),
    /XML|CSV/i
  );
  await assert.rejects(() => fs.access(first.file.path), { code: 'ENOENT' });
  await assert.rejects(() => fs.access(second.file.path), { code: 'ENOENT' });
});

test('rejects aggregate upload size before parsing and removes the full batch', async (t) => {
  const first = await temporaryUpload('one.csv', 'a', 'text/csv');
  const second = await temporaryUpload('two.csv', 'b', 'text/csv');
  first.file.size = MAX_TOTAL_UPLOAD_BYTES;
  second.file.size = 1;
  t.after(() => fs.rm(first.directory, { recursive: true, force: true }));
  t.after(() => fs.rm(second.directory, { recursive: true, force: true }));

  await assert.rejects(
    () => parseUploads({ files: [first.file, second.file], maxRows: 10 }),
    (error) => error.statusCode === 413
  );
  await assert.rejects(() => fs.access(first.file.path), { code: 'ENOENT' });
  await assert.rejects(() => fs.access(second.file.path), { code: 'ENOENT' });
});

test('rejects receipt item updates after the parent remision is finalized', async () => {
  const events = [];
  const connection = {
    async beginTransaction() { events.push('begin'); },
    async execute(sql, params) {
      events.push(['execute', sql, params]);
      return [[{ id: 8, estado: 'FINALIZADO' }], []];
    },
    async commit() { events.push('commit'); },
    async rollback() { events.push('rollback'); },
    release() { events.push('release'); }
  };

  await assert.rejects(
    () => updateReceptionItem({
      pool: { async getConnection() { return connection; } },
      itemId: 8,
      field: 'cantidad',
      value: 3
    }),
    (error) => error.statusCode === 409 && /finaliz/i.test(error.message)
  );
  assert.equal(events.includes('commit'), false);
  assert.deepEqual(events.slice(-2), ['rollback', 'release']);
});

test('updates a pending receipt item under the same row lock transaction', async () => {
  const events = [];
  const results = [
    [[{ id: 8, estado: 'PENDIENTE' }], []],
    [{ affectedRows: 1 }, []]
  ];
  const connection = {
    async beginTransaction() { events.push('begin'); },
    async execute(sql, params) { events.push(['execute', sql, params]); return results.shift(); },
    async commit() { events.push('commit'); },
    async rollback() { events.push('rollback'); },
    release() { events.push('release'); }
  };

  await updateReceptionItem({
    pool: { async getConnection() { return connection; } },
    itemId: 8,
    field: 'cantidad',
    value: 3
  });

  assert.match(events[1][1], /FOR UPDATE/i);
  assert.deepEqual(events[2], ['execute', 'UPDATE historial_items SET `cantidad` = ? WHERE id = ?', [3, 8]]);
  assert.deepEqual(events.slice(-2), ['commit', 'release']);
});

test('does not allow the generic item service to release a rectification hold', async () => {
  await assert.rejects(
    () => updateReceptionItem({
      pool: { getConnection: async () => assert.fail('blocked fields must not open a transaction') },
      itemId: 8,
      field: 'revision_pendiente',
      value: 0,
      actorId: 1
    }),
    (error) => error.statusCode === 422 && /Campo no permitido/.test(error.message)
  );
});

test('saving a captured unit cost marks it as per piece in the same audited transaction', async () => {
  const events = [];
  const results = [
    [[{ id: 8, remision_id: 21, estado: 'PENDIENTE', current_value: 120 }], []],
    [{ affectedRows: 1 }, []],
    [{ insertId: 90 }, []],
  ];
  await updateReceptionItem({
    pool: { async getConnection() { return {
      async beginTransaction() { events.push('begin'); },
      async execute(sql, params) { events.push([sql.replace(/\s+/g, ' ').trim(), params]); return results.shift(); },
      async commit() { events.push('commit'); },
      async rollback() { events.push('rollback'); },
      release() { events.push('release'); },
    }; } },
    itemId: 8, field: 'costo_unitario', value: 10, actorId: 17,
  });
  assert.deepEqual(events[2], ['UPDATE historial_items SET `costo_unitario` = ?, `costo_es_por_pieza` = 1 WHERE id = ?', [10, 8]]);
  assert.deepEqual(events[3][1], [21, 8, 17, 'costo_unitario', '120', '10']);
  assert.deepEqual(events.slice(-2), ['commit', 'release']);
});

test('legacy box normalization uses the locked old presentation once across packaging edits', async () => {
  const events = [];
  const state = { costo_unitario: 120, costo_es_por_pieza: null, es_paquete: 1, piezas_por_paquete: 12 };
  let activeField;
  const pool = { async getConnection() { return {
    async beginTransaction() { events.push('begin'); },
    async execute(sql, params) {
      const normalized = sql.replace(/\s+/g, ' ').trim();
      events.push([normalized, params]);
      if (/^SELECT/.test(normalized)) {
        assert.match(normalized, /FOR UPDATE/);
        assert.match(normalized, /hi\.costo_unitario, hi\.costo_es_por_pieza, hi\.es_paquete, hi\.piezas_por_paquete/);
        return [[{ id: 8, remision_id: 21, estado: 'PENDIENTE', current_value: state[activeField], ...state }], []];
      }
      if (/^UPDATE/.test(normalized)) {
        state[activeField] = params[0];
        if (/`costo_unitario` = \?/.test(normalized)) {
          state.costo_unitario = params[1];
          state.costo_es_por_pieza = 1;
        }
      }
      return [{ affectedRows: 1, insertId: 90 }, []];
    },
    async commit() { events.push('commit'); },
    async rollback() { events.push('rollback'); },
    release() { events.push('release'); },
  }; } };
  for (const [field, value] of [['piezas_por_paquete', 6], ['es_paquete', 0], ['es_paquete', 1], ['piezas_por_paquete', 24]]) {
    activeField = field;
    await updateReceptionItem({ pool, itemId: 8, field, value, actorId: 17 });
  }
  assert.deepEqual(state, { costo_unitario: 10, costo_es_por_pieza: 1, es_paquete: 1, piezas_por_paquete: 24 });
  const updates = events.filter((event) => Array.isArray(event) && /^UPDATE/.test(event[0]));
  assert.deepEqual(updates[0], ['UPDATE historial_items SET `piezas_por_paquete` = ?, `costo_unitario` = ?, `costo_es_por_pieza` = 1 WHERE id = ?', [6, 10, 8]]);
  assert.ok(updates.slice(1).every(([sql]) => !/costo_/.test(sql)));
  const audit = events.filter((event) => Array.isArray(event) && /^INSERT INTO recepcion_bitacora/.test(event[0])).map((event) => event[1]);
  assert.deepEqual(audit.slice(0, 3), [
    [21, 8, 17, 'piezas_por_paquete', '12', '6'],
    [21, 8, 17, 'costo_unitario', '120', '10'],
    [21, 8, 17, 'costo_es_por_pieza', null, '1'],
  ]);
  assert.equal(events.filter((event) => event === 'commit').length, 4);
});

test('packaging normalization rounds to the stored currency precision and never substitutes a missing cost', async () => {
  for (const [storedCost, expectedParameters] of [[10, [6, 0.83, 8]], [null, [6, 8]], [undefined, [6, 8]]]) {
    const updates = [];
    await updateReceptionItem({
      pool: { async getConnection() { return {
        async beginTransaction() {},
        async execute(sql, params) {
          if (/^SELECT/.test(sql.trim())) return [[{ id: 8, remision_id: 21, estado: 'PENDIENTE', current_value: 12, costo_unitario: storedCost, costo_es_por_pieza: null, es_paquete: 1, piezas_por_paquete: 12 }], []];
          if (/^UPDATE/.test(sql)) updates.push(params);
          return [{ affectedRows: 1, insertId: 90 }, []];
        },
        async commit() {}, async rollback() {}, release() {},
      }; } },
      itemId: 8, field: 'piezas_por_paquete', value: 6, actorId: 17,
    });
    assert.deepEqual(updates, [expectedParameters]);
  }
});

for (const scenario of [
  { field: 'clave_final', previousValue: '', nextValue: 'ABC123' },
  { field: 'cantidad', previousValue: 12, nextValue: 14 },
  { field: 'es_paquete', previousValue: 0, nextValue: 1 },
  { field: 'piezas_por_paquete', previousValue: 1, nextValue: 6 },
  { field: 'aplica_descuento_manual', previousValue: 0, nextValue: 1 }
]) {
  test(`audits ${scenario.field} item mutations with old and new values in the same transaction`, async () => {
    const events = [];
    const results = [
      [[{ id: 8, remision_id: 21, estado: 'PENDIENTE', current_value: scenario.previousValue }], []],
      [{ affectedRows: 1 }, []],
      [{ insertId: 90 }, []]
    ];
    const connection = {
      async beginTransaction() { events.push('begin'); },
      async execute(sql, params) {
        const normalized = sql.replace(/\s+/g, ' ').trim();
        events.push(['execute', normalized, params]);
        return results.shift();
      },
      async commit() { events.push('commit'); },
      async rollback() { events.push('rollback'); },
      release() { events.push('release'); }
    };

    await updateReceptionItem({
      pool: { async getConnection() { return connection; } },
      itemId: 8,
      field: scenario.field,
      value: scenario.nextValue,
      actorId: 17
    });

    const auditStatement = events.find((event) => Array.isArray(event) && /INSERT INTO recepcion_bitacora/i.test(event[1]));
    assert.ok(auditStatement, `missing audit statement in ${JSON.stringify(events)}`);
    assert.deepEqual(
      auditStatement[2],
      [21, 8, 17, scenario.field, String(scenario.previousValue), String(scenario.nextValue)]
    );
    assert.deepEqual(events.slice(-2), ['commit', 'release']);
  });
}

test('audits provider assignment with the previous and next provider inside the locked transaction', async () => {
  const events = [];
  const results = [
    [[{ id: 18, estado: 'PENDIENTE', proveedor: 'TONY' }], []],
    [{ affectedRows: 1 }, []],
    [{ insertId: 51 }, []]
  ];
  const connection = {
    async beginTransaction() { events.push('begin'); },
    async execute(sql, params) {
      const normalized = sql.replace(/\s+/g, ' ').trim();
      events.push(['execute', normalized, params]);
      return results.shift();
    },
    async commit() { events.push('commit'); },
    async rollback() { events.push('rollback'); },
    release() { events.push('release'); }
  };

  await assignReceptionProvider({
    pool: { async getConnection() { return connection; } },
    remisionId: 18,
    proveedor: 'PAOLA',
    actorId: 44
  });

  const auditStatement = events.find((event) => Array.isArray(event) && /INSERT INTO recepcion_bitacora/i.test(event[1]));
  assert.ok(auditStatement, `missing audit statement in ${JSON.stringify(events)}`);
  assert.deepEqual(auditStatement[2], [18, null, 44, 'proveedor', 'TONY', 'PAOLA']);
  assert.deepEqual(events.slice(-2), ['commit', 'release']);
});

test('finalizeReception blocks cost, rejected items, and invalid boxes while SICAR and physical count stay optional', async () => {
  const events = [];
  const connection = {
    async beginTransaction() { events.push('begin'); },
    async execute(sql, params) {
      const normalized = sql.replace(/\s+/g, ' ').trim();
      events.push(['execute', normalized, params]);
      if (/SELECT id, estado FROM historial_remisiones WHERE numero_remision = \? FOR UPDATE/i.test(normalized)) {
        return [[{ id: 8, estado: 'PENDIENTE' }], []];
      }
      if (/SELECT hi\.id, hi\.codigo_proveedor/i.test(normalized)) {
        return [[{
          id: 41,
          codigo_proveedor: 'SKU-BLOCKED',
          clave_final: '',
          clave_sicar: '',
          cantidad: 12,
          costo_unitario: 0,
          existencia_lapiz: 0,
          revision_pendiente: 2,
          es_paquete: 1,
          piezas_por_paquete: 0
        }], []];
      }
      assert.fail(`unexpected SQL: ${normalized}`);
    },
    async commit() { events.push('commit'); },
    async rollback() { events.push('rollback'); },
    release() { events.push('release'); }
  };

  await assert.rejects(
    () => finalizeReception({
      pool: { async getConnection() { return connection; } },
      numeroRemision: 'R-8',
      actorId: 91
    }),
    (error) => error.statusCode === 422
      && Array.isArray(error.details)
      && error.details.some((issue) => issue.code === 'zero-cost')
      && error.details.some((issue) => issue.code === 'rejected-item')
      && error.details.some((issue) => issue.code === 'invalid-package-config')
  );

  assert.equal(
    events.some((event) => Array.isArray(event) && /INSERT INTO rel_codigos_proveedor|INSERT INTO recepcion_bitacora|UPDATE historial_remisiones SET estado = 'FINALIZADO'/i.test(event[1])),
    false
  );
  assert.deepEqual(events.slice(-2), ['rollback', 'release']);
});

test('finalizeReception accepts an otherwise valid line without SICAR or physical count', async () => {
  const events = [];
  const connection = {
    async beginTransaction() { events.push('begin'); },
    async execute(sql, params) {
      const normalized = sql.replace(/\s+/g, ' ').trim();
      events.push(['execute', normalized, params]);
      if (/SELECT id, estado FROM historial_remisiones WHERE numero_remision = \? FOR UPDATE/i.test(normalized)) {
        return [[{ id: 19, estado: 'PENDIENTE' }], []];
      }
      if (/SELECT hi\.id, hi\.codigo_proveedor/i.test(normalized)) {
        return [[{
          id: 89, codigo_proveedor: 'SKU-SIN-CAPTURA', clave_final: '', clave_sicar: '',
          cantidad: 5, costo_unitario: 12.5, existencia_lapiz: 0,
          revision_pendiente: 0, es_paquete: 0, piezas_por_paquete: 1
        }], []];
      }
      if (/INSERT INTO recepcion_bitacora/i.test(normalized) || /UPDATE historial_remisiones SET estado = 'FINALIZADO'/i.test(normalized)) {
        return [{ affectedRows: 1 }, []];
      }
      assert.fail(`unexpected SQL: ${normalized}`);
    },
    async commit() { events.push('commit'); },
    async rollback() { events.push('rollback'); },
    release() { events.push('release'); }
  };

  await finalizeReception({
    pool: { async getConnection() { return connection; } },
    numeroRemision: 'R-19',
    actorId: 19
  });

  assert.ok(events.some((event) => Array.isArray(event) && /UPDATE historial_remisiones SET estado = 'FINALIZADO'/i.test(event[1])));
  assert.deepEqual(events.slice(-2), ['commit', 'release']);
});

test('finalizeReception learns only valid lines and records audit before state transition', async () => {
  const events = [];
  const connection = {
    async beginTransaction() { events.push('begin'); },
    async execute(sql, params) {
      const normalized = sql.replace(/\s+/g, ' ').trim();
      events.push(['execute', normalized, params]);
      if (/SELECT id, estado FROM historial_remisiones WHERE numero_remision = \? FOR UPDATE/i.test(normalized)) {
        return [[{ id: 15, estado: 'PENDIENTE' }], []];
      }
      if (/SELECT hi\.id, hi\.codigo_proveedor/i.test(normalized)) {
        return [[
          {
            id: 1,
            codigo_proveedor: 'SKU-OK',
            clave_final: 'ABC123',
            clave_sicar: '',
            cantidad: 12,
            costo_unitario: 14.5,
            existencia_lapiz: 12,
            revision_pendiente: 0,
            es_paquete: 1,
            piezas_por_paquete: 6
          },
          {
            id: 2,
            codigo_proveedor: 'SKU-FALT',
            clave_final: 'FALTANTE',
            clave_sicar: '',
            cantidad: 3,
            costo_unitario: 9,
            existencia_lapiz: 0,
            revision_pendiente: 0,
            es_paquete: 0,
            piezas_por_paquete: 1
          },
          {
            id: 3,
            codigo_proveedor: 'SKU-DEV',
            clave_final: 'DEVOLUCION',
            clave_sicar: '',
            cantidad: 2,
            costo_unitario: 9,
            existencia_lapiz: 0,
            revision_pendiente: 0,
            es_paquete: 0,
            piezas_por_paquete: 1
          }
        ], []];
      }
      if (/INSERT INTO rel_codigos_proveedor/i.test(normalized)) {
        return [{ affectedRows: 1 }, []];
      }
      if (/INSERT INTO recepcion_bitacora/i.test(normalized)) {
        return [{ insertId: 44 }, []];
      }
      if (/UPDATE historial_remisiones SET estado = 'FINALIZADO'/i.test(normalized)) {
        return [{ affectedRows: 1 }, []];
      }
      assert.fail(`unexpected SQL: ${normalized}`);
    },
    async commit() { events.push('commit'); },
    async rollback() { events.push('rollback'); },
    release() { events.push('release'); }
  };

  await finalizeReception({
    pool: { async getConnection() { return connection; } },
    numeroRemision: 'R-15',
    actorId: 19
  });

  const learningStatements = events.filter((event) => Array.isArray(event) && /INSERT INTO rel_codigos_proveedor/i.test(event[1]));
  assert.equal(learningStatements.length, 1);
  assert.deepEqual(learningStatements[0][2], ['SKU-OK', 'ABC123', 1, 6]);

  const auditIndex = events.findIndex((event) => Array.isArray(event) && /INSERT INTO recepcion_bitacora/i.test(event[1]));
  const finalizeIndex = events.findIndex((event) => Array.isArray(event) && /UPDATE historial_remisiones SET estado = 'FINALIZADO'/i.test(event[1]));
  assert.notEqual(auditIndex, -1);
  assert.notEqual(finalizeIndex, -1);
  assert.ok(auditIndex < finalizeIndex, `expected audit before final state change: ${JSON.stringify(events)}`);
  assert.deepEqual(events.slice(-2), ['commit', 'release']);
});

test('finalizeReception accepts learned provider memory when replayed imports have no explicit SICAR key', async () => {
  const events = [];
  const connection = {
    async beginTransaction() { events.push('begin'); },
    async execute(sql, params) {
      const normalized = sql.replace(/\s+/g, ' ').trim();
      events.push(['execute', normalized, params]);
      if (/SELECT id, estado FROM historial_remisiones WHERE numero_remision = \? FOR UPDATE/i.test(normalized)) {
        return [[{ id: 18, estado: 'PENDIENTE' }], []];
      }
      if (/SELECT hi\.id, hi\.codigo_proveedor/i.test(normalized)) {
        return [[{
          id: 88,
          codigo_proveedor: 'SKU-MEM',
          clave_final: '',
          clave_sicar: '',
          clave_memoria: 'MEM123',
          cantidad: 5,
          costo_unitario: 12.5,
          existencia_lapiz: 5,
          revision_pendiente: 0,
          es_paquete: 0,
          piezas_por_paquete: 1
        }], []];
      }
      if (/INSERT INTO rel_codigos_proveedor/i.test(normalized)) {
        return [{ affectedRows: 1 }, []];
      }
      if (/INSERT INTO recepcion_bitacora/i.test(normalized)) {
        return [{ insertId: 52 }, []];
      }
      if (/UPDATE historial_remisiones SET estado = 'FINALIZADO'/i.test(normalized)) {
        return [{ affectedRows: 1 }, []];
      }
      assert.fail(`unexpected SQL: ${normalized}`);
    },
    async commit() { events.push('commit'); },
    async rollback() { events.push('rollback'); },
    release() { events.push('release'); }
  };

  await finalizeReception({
    pool: { async getConnection() { return connection; } },
    numeroRemision: 'R-18',
    actorId: 27
  });

  const learningStatements = events.filter((event) => Array.isArray(event) && /INSERT INTO rel_codigos_proveedor/i.test(event[1]));
  assert.equal(learningStatements.length, 1);
  assert.deepEqual(learningStatements[0][2], ['SKU-MEM', 'MEM123', 0, 1]);
  assert.deepEqual(events.slice(-2), ['commit', 'release']);
});

function finalizedReceptionPool(lockRow = { id: 8, estado: 'FINALIZADO' }) {
  const events = [];
  const connection = {
    async beginTransaction() { events.push('begin'); },
    async execute(sql, params) { events.push(['execute', sql, params]); return [[lockRow], []]; },
    async commit() { events.push('commit'); },
    async rollback() { events.push('rollback'); },
    release() { events.push('release'); }
  };
  return { events, async getConnection() { return connection; } };
}

for (const [label, mutate] of [
  ['provider assignment', (pool) => assignReceptionProvider({ pool, remisionId: 8, proveedor: 'TONY' })],
  ['item deletion', (pool) => deleteReceptionItem({ pool, itemId: 12 })],
  ['repeat finalization', (pool) => finalizeReception({ pool, numeroRemision: 'R-8' })]
]) {
  test(`rejects ${label} after locking a finalized parent`, async () => {
    const pool = finalizedReceptionPool();
    await assert.rejects(
      () => mutate(pool),
      (error) => error.statusCode === 409 && /finaliz/i.test(error.message)
    );
    assert.match(pool.events[1][1], /FOR UPDATE/i);
    assert.equal(pool.events.some((event) => Array.isArray(event) && /^(UPDATE|DELETE)/.test(event[1])), false);
    assert.deepEqual(pool.events.slice(-2), ['rollback', 'release']);
  });
}
