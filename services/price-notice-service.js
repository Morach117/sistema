const { createHash, randomUUID } = require('node:crypto');
const { releaseConnection, rollbackTransaction } = require('../middleware/errors');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const BATCH_LIMIT = 100;
const MAX_SYNC_BYTES = 256 * 1024;

class PriceNoticeError extends Error {
  constructor(message, status = 422) {
    super(message);
    this.name = 'PriceNoticeError';
    this.status = status;
    this.isPublic = true;
  }
}

function object(value, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new PriceNoticeError(`${label} no es válido.`);
  }
  return value;
}
function uuid(value, label = 'El identificador') {
  if (typeof value !== 'string' || !UUID.test(value)) throw new PriceNoticeError(`${label} no es válido.`);
  return value.toLowerCase();
}
function text(value, label, max, required = false) {
  if (value !== undefined && value !== null && typeof value !== 'string') {
    throw new PriceNoticeError(`${label} no es válido.`);
  }
  const normalized = (value || '').trim();
  if (normalized.length > max || (required && !normalized)) throw new PriceNoticeError(`${label} no es válido.`);
  return normalized || null;
}
function integer(value, label, min = 0) {
  if (!Number.isSafeInteger(value) || value < min) throw new PriceNoticeError(`${label} no es válido.`);
  return value;
}
function inputInteger(value, label, min = 0) {
  if (typeof value !== 'number' && !(typeof value === 'string' && /^\d+$/.test(value))) {
    throw new PriceNoticeError(`${label} no es válido.`);
  }
  return integer(Number(value), label, min);
}
function money(value, label) {
  if ((typeof value !== 'string' && typeof value !== 'number') || !/^\d{1,10}(?:\.\d{1,2})?$/.test(String(value))) {
    throw new PriceNoticeError(`${label} debe ser un importe positivo en MXN con máximo dos decimales.`);
  }
  const [whole, fraction = ''] = String(value).split('.');
  const cents = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  if (!Number.isSafeInteger(cents) || cents <= 0 || cents > 999999999999) {
    throw new PriceNoticeError(`${label} no es válido.`);
  }
  return cents;
}
function prices(previous, next) {
  const oldCents = money(previous, 'El precio anterior');
  const newCents = money(next, 'El precio nuevo');
  if (newCents <= oldCents) throw new PriceNoticeError('El precio nuevo debe ser mayor que el precio anterior.');
  return { precioAnterior: oldCents / 100, precioNuevo: newCents / 100 };
}
function idempotency(value) {
  const key = text(value, 'La clave de idempotencia', 120);
  if (key && !/^[A-Za-z0-9_.:-]+$/.test(key)) throw new PriceNoticeError('La clave de idempotencia no es válida.');
  return key;
}
function timestamp(value, label = 'La fecha') {
  if (!(value instanceof Date) && typeof value !== 'string') throw new PriceNoticeError(`${label} no es válida.`);
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) throw new PriceNoticeError(`${label} no es válida.`);
  return date.toISOString();
}
function databaseDate(value) { return timestamp(value).slice(0, 23).replace('T', ' '); }
function json(value) { return typeof value === 'string' ? JSON.parse(value) : value; }
function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}`;
  return JSON.stringify(value);
}
function hash(value) { return createHash('sha256').update(canonical(value)).digest('hex'); }
function boundedBatch(values) {
  const selected = [];
  let bytes = 2;
  for (const value of values.slice(0, BATCH_LIMIT)) {
    const size = Buffer.byteLength(JSON.stringify(value), 'utf8') + (selected.length ? 1 : 0);
    if (bytes + size > MAX_SYNC_BYTES) {
      if (!selected.length) throw new PriceNoticeError('Un aviso excede el tamaño permitido de sincronización.', 409);
      break;
    }
    selected.push(value); bytes += size;
  }
  return selected;
}
function actor(user) {
  object(user, 'El usuario');
  const name = text(user.nombre || user.usuario || user.username, 'El nombre del usuario', 180, true);
  const id = user.id === undefined || user.id === null ? null : inputInteger(user.id, 'El usuario', 1);
  return { id, nombre: name };
}
function identity(configuration, requireLinked = false) {
  if (!configuration) throw new PriceNoticeError('Configura la identidad de esta instalación en Clientes para usar los avisos de precios.', 409);
  const id = uuid(configuration.sucursal_id, 'La sucursal local');
  const rol = configuration.rol_nodo;
  if (!['central', 'sucursal'].includes(rol)) throw new PriceNoticeError('La identidad local no tiene un rol válido.', 409);
  const nombre = text(configuration.sucursal_nombre, 'El nombre de la sucursal', 120, true);
  const linked = rol === 'central' || Boolean(configuration.central_fingerprint && configuration.central_public_key && configuration.sucursal_credential);
  if (requireLinked && !linked) throw new PriceNoticeError('Vincula esta sucursal con la Central en Clientes antes de emitir o confirmar avisos.', 409);
  return { id, nombre, rol, linked };
}
function publicNotice(notice, localId) {
  const { id, claveSicar, codigoBarras, descripcion, folio, precioAnterior, precioNuevo, nota, origenSucursal, creadoEn } = notice;
  const sucursales = notice.sucursales.map(({ id: branchId, nombre, estado, confirmadoEn, confirmadoPor }) => ({
    id: branchId, nombre, estado, confirmadoEn: confirmadoEn || null, confirmadoPor: confirmadoPor || null,
  }));
  return {
    id, claveSicar, codigoBarras, descripcion, folio, precioAnterior, precioNuevo, nota,
    origenSucursal, creadoEn, sincronizacionPendiente: Boolean(notice.sincronizacionPendiente), sucursales,
    puedeConfirmar: sucursales.some((branch) => branch.id === localId && branch.estado === 'pendiente'),
  };
}
function normalizeNotice(value, withTargets = false) {
  const notice = object(value, 'El aviso');
  const origin = object(notice.origenSucursal, 'La sucursal de origen');
  const normalized = {
    id: uuid(notice.id, 'El aviso'),
    claveSicar: text(notice.claveSicar, 'La clave SICAR', 100),
    codigoBarras: text(notice.codigoBarras, 'El código del producto', 100),
    descripcion: text(notice.descripcion, 'La descripción', 1000, true),
    folio: text(notice.folio, 'El folio de recepción', 100, true),
    ...prices(notice.precioAnterior, notice.precioNuevo),
    nota: text(notice.nota, 'La nota', 2000),
    origenSucursal: { id: uuid(origin.id, 'La sucursal de origen'), nombre: text(origin.nombre, 'La sucursal de origen', 120, true) },
    creadoEn: timestamp(notice.creadoEn),
    itemId: notice.itemId == null ? null : integer(notice.itemId, 'El artículo de recepción', 1),
    creadoPorId: notice.creadoPorId == null ? null : integer(notice.creadoPorId, 'El usuario creador', 1),
    creadoPor: text(notice.creadoPor, 'El usuario creador', 180, true),
    idempotencyKey: idempotency(notice.idempotencyKey),
    sucursales: [],
  };
  if (!normalized.claveSicar && !normalized.codigoBarras) throw new PriceNoticeError('El aviso debe identificar un producto.');
  if (withTargets) {
    if (!Array.isArray(notice.sucursales) || !notice.sucursales.length || notice.sucursales.length > 1000) {
      throw new PriceNoticeError('Los destinos del aviso no son válidos.');
    }
    const seen = new Set();
    normalized.sucursales = notice.sucursales.map((value) => {
      const branch = object(value, 'El destino');
      const id = uuid(branch.id, 'La sucursal destinataria');
      if (seen.has(id) || !['pendiente', 'confirmado'].includes(branch.estado)) throw new PriceNoticeError('Los destinos del aviso no son válidos.');
      seen.add(id);
      return {
        id, nombre: text(branch.nombre, 'La sucursal destinataria', 120, true), estado: branch.estado,
        confirmadoEn: branch.estado === 'confirmado' ? timestamp(branch.confirmadoEn) : null,
        confirmadoPor: branch.estado === 'confirmado' ? text(branch.confirmadoPor, 'El usuario que confirmó', 180, true) : null,
        confirmadoPorId: branch.confirmadoPorId == null ? null : integer(branch.confirmadoPorId, 'El usuario que confirmó', 1),
      };
    });
    if (!seen.has(normalized.origenSucursal.id)) throw new PriceNoticeError('El aviso no contiene su sucursal de origen.');
  }
  return normalized;
}
function normalizeOperation(value) {
  const operation = object(value, 'La operación de precios');
  const normalized = {
    id: uuid(operation.id, 'La operación'), tipo: operation.tipo,
    sucursalId: uuid(operation.sucursalId, 'La sucursal de la operación'),
    avisoId: uuid(operation.avisoId, 'El aviso de la operación'),
  };
  if (operation.tipo === 'aviso') {
    normalized.payload = normalizeNotice(operation.payload);
    // Destinations are assigned by the Central, never trusted from a sending branch.
    delete normalized.payload.sucursales;
    if (normalized.payload.id !== normalized.avisoId || normalized.payload.origenSucursal.id !== normalized.sucursalId) {
      throw new PriceNoticeError('El aviso no coincide con la sucursal de la operación.', 403);
    }
  } else if (operation.tipo === 'confirmacion') {
    const payload = object(operation.payload, 'La confirmación');
    normalized.payload = {
      confirmadoEn: timestamp(payload.confirmadoEn),
      confirmadoPor: text(payload.confirmadoPor, 'El usuario que confirmó', 180, true),
      confirmadoPorId: payload.confirmadoPorId == null ? null : integer(payload.confirmadoPorId, 'El usuario que confirmó', 1),
    };
  } else throw new PriceNoticeError('El tipo de operación de precios no es válido.');
  return normalized;
}

function createSqlPriceNoticeStore({ database = require('../config/database'), executor = database } = {}) {
  async function rows(sql, parameters = []) { const [result] = await executor.execute(sql, parameters); return result; }
  function mapRow(row) {
    return {
      id: row.id, claveSicar: row.clave_sicar, codigoBarras: row.codigo_barras,
      descripcion: row.descripcion, folio: row.folio,
      precioAnterior: Number(row.precio_anterior), precioNuevo: Number(row.precio_nuevo), nota: row.nota,
      origenSucursal: { id: row.origen_sucursal_id, nombre: row.origen_sucursal_nombre },
      creadoEn: timestamp(row.creado_en_utc || row.creado_en), itemId: row.item_recepcion_id == null ? null : Number(row.item_recepcion_id),
      creadoPorId: row.creado_por_id == null ? null : Number(row.creado_por_id), creadoPor: row.creado_por,
      idempotencyKey: row.idempotency_key, sincronizacionPendiente: Boolean(row.pendiente), sucursales: [],
    };
  }
  const store = {
    async transaction(work, requestId) {
      let connection;
      let started = false;
      try {
        connection = await database.getConnection();
        await connection.beginTransaction(); started = true;
        const result = await work(createSqlPriceNoticeStore({ database, executor: connection }));
        await connection.commit();
        return result;
      } catch (error) {
        if (started) await rollbackTransaction(connection, requestId);
        throw error;
      } finally { releaseConnection(connection, requestId); }
    },
    async readConfiguration(forUpdate = false) {
      const result = await rows(`SELECT c.sucursal_id, c.rol_nodo, c.central_fingerprint,
          c.central_public_key, c.sucursal_credential, s.nombre AS sucursal_nombre
        FROM cliente_configuracion c LEFT JOIN sucursales s ON s.id = c.sucursal_id
        WHERE c.alcance_local = 1 LIMIT 1${forUpdate ? ' FOR UPDATE' : ''}`);
      return result[0] || null;
    },
    async reception(itemId) {
      const result = await rows(`SELECT hi.id, hi.clave_final, hi.clave_sicar, hi.codigo_proveedor,
          hi.descripcion_original, hr.numero_remision,
          (SELECT MAX(cp.codigo_barras) FROM cat_productos cp
            WHERE cp.clave_sicar = COALESCE(NULLIF(TRIM(hi.clave_final), ''), NULLIF(TRIM(hi.clave_sicar), ''))
              OR (COALESCE(NULLIF(TRIM(hi.clave_final), ''), NULLIF(TRIM(hi.clave_sicar), '')) IS NULL
                AND cp.codigo_barras = hi.codigo_proveedor)) AS codigo_barras,
          (SELECT MAX(cp.clave_sicar) FROM cat_productos cp
            WHERE cp.codigo_barras = hi.codigo_proveedor) AS clave_catalogo
        FROM historial_items hi JOIN historial_remisiones hr ON hr.id = hi.remision_id
        WHERE hi.id = ? LIMIT 1 FOR UPDATE`, [itemId]);
      return result[0] || null;
    },
    async linkedBranches() {
      return rows(`SELECT id, nombre FROM sucursales WHERE activo = 1
        AND (rol_nodo = 'central' OR (rol_nodo = 'sucursal' AND public_key IS NOT NULL AND credential IS NOT NULL)) ORDER BY nombre, id`);
    },
    async getNotice(id, forUpdate = false) {
      const result = await rows(`SELECT a.*, DATE_FORMAT(a.creado_en, '%Y-%m-%dT%H:%i:%s.%fZ') AS creado_en_utc,
          EXISTS(SELECT 1 FROM precio_operaciones_sync o
          WHERE o.aviso_id = a.id AND o.estado = 'pendiente') AS pendiente
        FROM precio_avisos a WHERE a.id = ? LIMIT 1${forUpdate ? ' FOR UPDATE' : ''}`, [id]);
      if (!result.length) return null;
      const notice = mapRow(result[0]);
      const targets = await rows(`SELECT sucursal_id, sucursal_nombre, estado,
          DATE_FORMAT(confirmado_en, '%Y-%m-%dT%H:%i:%s.%fZ') AS confirmado_en,
          confirmado_por, confirmado_por_id FROM precio_aviso_sucursales WHERE aviso_id = ? ORDER BY sucursal_nombre, sucursal_id`, [id]);
      notice.sucursales = targets.map((branch) => ({
        id: branch.sucursal_id, nombre: branch.sucursal_nombre, estado: branch.estado,
        confirmadoEn: branch.confirmado_en ? timestamp(branch.confirmado_en) : null,
        confirmadoPor: branch.confirmado_por, confirmadoPorId: branch.confirmado_por_id == null ? null : Number(branch.confirmado_por_id),
      }));
      return notice;
    },
    async findByKey(branchId, key) {
      const result = await rows('SELECT id FROM precio_avisos WHERE origen_sucursal_id = ? AND idempotency_key = ? LIMIT 1', [branchId, key]);
      return result.length ? store.getNotice(result[0].id) : null;
    },
    async saveNotice(notice) {
      await rows(`INSERT INTO precio_avisos (id, origen_sucursal_id, origen_sucursal_nombre,
        item_recepcion_id, clave_sicar, codigo_barras, descripcion, folio, precio_anterior,
        precio_nuevo, nota, creado_por_id, creado_por, creado_en, idempotency_key)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, [
        notice.id, notice.origenSucursal.id, notice.origenSucursal.nombre, notice.itemId,
        notice.claveSicar, notice.codigoBarras, notice.descripcion, notice.folio,
        notice.precioAnterior.toFixed(2), notice.precioNuevo.toFixed(2), notice.nota,
        notice.creadoPorId, notice.creadoPor, databaseDate(notice.creadoEn), notice.idempotencyKey,
      ]);
      for (const target of notice.sucursales) await store.saveTarget(notice.id, target);
    },
    async saveTarget(id, target) {
      // A confirmed destination cannot be reverted by an older Central snapshot.
      await rows(`INSERT INTO precio_aviso_sucursales (aviso_id, sucursal_id, sucursal_nombre,
        estado, confirmado_en, confirmado_por_id, confirmado_por) VALUES (?, ?, ?, ?, ?, ?, ?)
        ON DUPLICATE KEY UPDATE sucursal_nombre = VALUES(sucursal_nombre),
          confirmado_en = IF(estado = 'confirmado', confirmado_en, VALUES(confirmado_en)),
          confirmado_por_id = IF(estado = 'confirmado', confirmado_por_id, VALUES(confirmado_por_id)),
          confirmado_por = IF(estado = 'confirmado', confirmado_por, VALUES(confirmado_por)),
          estado = IF(estado = 'confirmado', estado, VALUES(estado))`, [
        id, target.id, target.nombre, target.estado, target.confirmadoEn ? databaseDate(target.confirmadoEn) : null,
        target.confirmadoPorId || null, target.confirmadoPor || null,
      ]);
    },
    async saveOperation(operation, estado) {
      await rows(`INSERT INTO precio_operaciones_sync (id, sucursal_id, aviso_id, tipo,
        payload, payload_hash, estado, sincronizado_en) VALUES (?, ?, ?, ?, ?, ?, ?, ?)` , [
        operation.id, operation.sucursalId, operation.avisoId, operation.tipo,
        JSON.stringify(operation.payload), hash(operation), estado,
        estado === 'sincronizado' ? databaseDate(new Date()) : null,
      ]);
    },
    async getOperation(id) {
      const result = await rows('SELECT payload_hash FROM precio_operaciones_sync WHERE id = ? LIMIT 1', [id]);
      return result[0] ? { hash: result[0].payload_hash } : null;
    },
    async pendingOperations(branchId) {
      const result = await rows(`SELECT id, sucursal_id, aviso_id, tipo, payload
        FROM precio_operaciones_sync WHERE sucursal_id = ? AND estado = 'pendiente'
        ORDER BY secuencia LIMIT 100`, [branchId]);
      return result.map((row) => ({ id: row.id, sucursalId: row.sucursal_id, avisoId: row.aviso_id, tipo: row.tipo, payload: json(row.payload) }));
    },
    async markAcknowledged(ids) {
      if (ids.length) await rows(`UPDATE precio_operaciones_sync SET estado = 'sincronizado',
        sincronizado_en = CURRENT_TIMESTAMP(3) WHERE id IN (${ids.map(() => '?').join(',')}) AND estado = 'pendiente'`, ids);
    },
    async appendEvent(notice) {
      const payload = { ...notice, sincronizacionPendiente: false };
      await rows('INSERT INTO precio_eventos_sync (aviso_id, payload) VALUES (?, ?)', [notice.id, JSON.stringify(payload)]);
    },
    async eventsAfter(cursor) {
      const result = await rows('SELECT cursor_global AS event_cursor, payload FROM precio_eventos_sync WHERE cursor_global > ? ORDER BY cursor_global LIMIT 100', [cursor]);
      return result.map((row) => ({ cursor: Number(row.event_cursor), aviso: json(row.payload) }));
    },
    async maxCursor() {
      const result = await rows('SELECT COALESCE(MAX(cursor_global), 0) AS event_cursor FROM precio_eventos_sync');
      return Number(result[0].event_cursor);
    },
    async readCursor() {
      const result = await rows('SELECT ultimo_cursor_recibido FROM precio_sync_estado WHERE alcance_local = 1');
      return Number(result[0]?.ultimo_cursor_recibido || 0);
    },
    async saveCursor(cursor) {
      await rows('UPDATE precio_sync_estado SET ultimo_cursor_recibido = GREATEST(ultimo_cursor_recibido, ?) WHERE alcance_local = 1', [cursor]);
    },
    async listNotices({ limit, offset, search, status }) {
      const conditions = [];
      const parameters = [];
      if (search) {
        conditions.push('(a.descripcion LIKE ? OR a.clave_sicar LIKE ? OR a.codigo_barras LIKE ? OR a.folio LIKE ?)');
        parameters.push(...Array(4).fill(`%${search}%`));
      }
      if (status === 'pendiente') conditions.push("EXISTS(SELECT 1 FROM precio_aviso_sucursales t WHERE t.aviso_id = a.id AND t.estado = 'pendiente')");
      if (status === 'confirmado') conditions.push("NOT EXISTS(SELECT 1 FROM precio_aviso_sucursales t WHERE t.aviso_id = a.id AND t.estado = 'pendiente')");
      const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
      const totals = await rows(`SELECT COUNT(*) AS total FROM precio_avisos a ${where}`, parameters);
      const ids = await rows(`SELECT a.id FROM precio_avisos a ${where} ORDER BY a.creado_en DESC, a.id DESC LIMIT ${limit} OFFSET ${offset}`, parameters);
      return { total: Number(totals[0].total), avisos: await Promise.all(ids.map((row) => store.getNotice(row.id))) };
    },
    async summary() {
      const counts = await rows(`SELECT COUNT(*) AS total,
        COALESCE(SUM(EXISTS(SELECT 1 FROM precio_aviso_sucursales t WHERE t.aviso_id = a.id AND t.estado = 'pendiente')), 0) AS pendientes FROM precio_avisos a`);
      const recent = await store.listNotices({ limit: 5, offset: 0, search: '', status: 'todos' });
      return { pendientes: Number(counts[0].pendientes), confirmados: Number(counts[0].total) - Number(counts[0].pendientes), recientes: recent.avisos };
    },
  };
  return store;
}

function createPriceNoticeService({ database, store = createSqlPriceNoticeStore({ database }), now = () => new Date(), createUuid = randomUUID } = {}) {
  const transaction = (executor, work, requestId) => executor
    ? work(createSqlPriceNoticeStore({ database, executor }))
    : store.transaction(work, requestId);

  async function targets(transactionStore, local, origin) {
    // Offline branches know only their own destination until the Central assigns
    // the active recipients. A stale local branch list must not create ghosts.
    const branches = local.rol === 'central' ? await transactionStore.linkedBranches() : [];
    const all = new Map(branches.map((branch) => [branch.id, { id: branch.id, nombre: branch.nombre }]));
    all.set(local.id, { id: local.id, nombre: local.nombre });
    all.set(origin.id, { id: origin.id, nombre: origin.nombre });
    if (all.size > 1000) throw new PriceNoticeError('El aviso excede el límite de sucursales destinatarias.', 409);
    return [...all.values()].map((branch) => ({ ...branch, estado: 'pendiente', confirmadoEn: null, confirmadoPor: null, confirmadoPorId: null }));
  }
  async function emit(transactionStore, notice) {
    const snapshot = await transactionStore.getNotice(notice.id);
    // Leave room for the event cursor and surrounding signed envelope.
    if (Buffer.byteLength(JSON.stringify(snapshot), 'utf8') > MAX_SYNC_BYTES - 256) {
      throw new PriceNoticeError('El aviso y sus sucursales exceden el tamaño permitido de sincronización.', 409);
    }
    await transactionStore.appendEvent(snapshot);
  }
  return {
    async list({ limit = 50, offset = 0, search = '', status = 'todos' } = {}) {
      limit = inputInteger(limit, 'El límite', 1); offset = inputInteger(offset, 'El desplazamiento');
      if (limit > 100 || !['todos', 'pendiente', 'confirmado', 'pendientes', 'confirmados'].includes(status)) throw new PriceNoticeError('El filtro de avisos no es válido.');
      const configuration = await store.readConfiguration();
      if (!configuration) return { avisos: [], total: 0, sucursal: null, configuracionRequerida: true, centralVinculada: false };
      const local = identity(configuration);
      const result = await store.listNotices({ limit, offset, search: text(search, 'La búsqueda', 200) || '',
        status: ({ pendientes: 'pendiente', confirmados: 'confirmado' })[status] || status });
      return { avisos: result.avisos.map((notice) => publicNotice(notice, local.id)), total: result.total,
        sucursal: { id: local.id, nombre: local.nombre, rol: local.rol }, configuracionRequerida: !local.linked, centralVinculada: local.linked };
    },
    async summary() {
      const configuration = await store.readConfiguration();
      if (!configuration) return { pendientes: 0, confirmados: 0, recientes: [] };
      const local = identity(configuration);
      const result = await store.summary();
      return { ...result, recientes: result.recientes.map((notice) => publicNotice(notice, local.id)) };
    },
    async create({ itemId, precioAnterior, precioNuevo, nota, user, requestId, idempotencyKey } = {}) {
      const item = inputInteger(itemId, 'El artículo de recepción', 1);
      const price = prices(precioAnterior, precioNuevo);
      const normalizedNote = text(nota, 'La nota', 2000);
      const key = idempotency(idempotencyKey);
      const creator = actor(user);
      return store.transaction(async (transactionStore) => {
        const local = identity(await transactionStore.readConfiguration(true), true);
        if (key) {
          const existing = await transactionStore.findByKey(local.id, key);
          if (existing) {
            if (existing.itemId !== item || existing.precioAnterior !== price.precioAnterior || existing.precioNuevo !== price.precioNuevo || existing.nota !== normalizedNote) {
              throw new PriceNoticeError('Esta clave de idempotencia ya se utilizó para otro aviso.', 409);
            }
            return publicNotice(existing, local.id);
          }
        }
        const reception = await transactionStore.reception(item);
        if (!reception) throw new PriceNoticeError('El artículo no existe en una recepción.', 404);
        const resolvedKey = String(reception.clave_final || '').trim() || String(reception.clave_sicar || '').trim() || String(reception.clave_catalogo || '').trim();
        if (!resolvedKey && !reception.codigo_barras) {
          throw new PriceNoticeError('Resuelve la clave SICAR del artículo de recepción antes de emitir el aviso.');
        }
        const notice = normalizeNotice({
          id: createUuid(), itemId: item,
          claveSicar: resolvedKey || null,
          codigoBarras: reception.codigo_barras || null,
          descripcion: reception.descripcion_original,
          folio: reception.numero_remision, ...price, nota: normalizedNote,
          origenSucursal: { id: local.id, nombre: local.nombre }, creadoEn: now(),
          creadoPorId: creator.id, creadoPor: creator.nombre, idempotencyKey: key,
        });
        notice.sucursales = await targets(transactionStore, local, notice.origenSucursal);
        await transactionStore.saveNotice(notice);
        if (local.rol === 'central') await emit(transactionStore, notice);
        else await transactionStore.saveOperation(normalizeOperation({
          id: createUuid(), tipo: 'aviso', sucursalId: local.id, avisoId: notice.id, payload: notice,
        }), 'pendiente');
        return publicNotice(await transactionStore.getNotice(notice.id), local.id);
      }, requestId);
    },
    async confirm({ id, user, requestId } = {}) {
      const noticeId = uuid(id, 'El aviso');
      const confirmer = actor(user);
      return store.transaction(async (transactionStore) => {
        const local = identity(await transactionStore.readConfiguration(true), true);
        const notice = await transactionStore.getNotice(noticeId, true);
        if (!notice) throw new PriceNoticeError('El aviso no existe.', 404);
        const destination = notice.sucursales.find((branch) => branch.id === local.id);
        if (!destination) throw new PriceNoticeError('Esta sucursal no es destinataria del aviso.', 403);
        if (destination.estado === 'confirmado') return publicNotice(notice, local.id);
        const payload = { confirmadoEn: timestamp(now()), confirmadoPor: confirmer.nombre, confirmadoPorId: confirmer.id };
        await transactionStore.saveTarget(notice.id, { ...destination, ...payload, estado: 'confirmado' });
        if (local.rol === 'central') await emit(transactionStore, notice);
        else await transactionStore.saveOperation(normalizeOperation({
          id: createUuid(), tipo: 'confirmacion', sucursalId: local.id, avisoId: notice.id, payload,
        }), 'pendiente');
        return publicNotice(await transactionStore.getNotice(notice.id), local.id);
      }, requestId);
    },
    async buildSyncRequest({ configuration } = {}) {
      const local = identity(configuration, true);
      return { cursor: integer(await store.readCursor(), 'El cursor local'),
        operations: boundedBatch((await store.pendingOperations(local.id)).map(normalizeOperation)) };
    },
    async acceptSync({ data, branchId, allowNew = true, executor } = {}) {
      const sender = uuid(branchId, 'La sucursal remitente');
      const incoming = data == null ? { cursor: 0, operations: [] } : object(data, 'El subcanal de precios');
      const cursor = integer(incoming.cursor, 'El cursor de precios');
      if (!Array.isArray(incoming.operations) || incoming.operations.length > BATCH_LIMIT) throw new PriceNoticeError('El lote de precios excede 100 operaciones.');
      const operations = incoming.operations.map(normalizeOperation);
      if (operations.some((operation) => operation.sucursalId !== sender)) throw new PriceNoticeError('El lote de precios contiene operaciones de otra sucursal.', 403);
      if (new Set(operations.map((operation) => operation.id)).size !== operations.length) throw new PriceNoticeError('El lote contiene operaciones de precios duplicadas.');
      return transaction(executor, async (transactionStore) => {
        const local = identity(await transactionStore.readConfiguration(true), true);
        if (local.rol !== 'central') throw new PriceNoticeError('Esta instalación no es la Central.', 409);
        if (cursor > await transactionStore.maxCursor()) throw new PriceNoticeError('El cursor de precios está adelantado a la Central.');
        const acknowledgedIds = [];
        for (const operation of operations) {
          const processed = await transactionStore.getOperation(operation.id);
          if (processed) {
            if (processed.hash !== hash(operation)) throw new PriceNoticeError('Una operación de precios ya procesada cambió de contenido.', 409);
            acknowledgedIds.push(operation.id); continue;
          }
          if (!allowNew) throw new PriceNoticeError('La credencial rotada no permite operaciones de precios nuevas.', 401);
          let notice = await transactionStore.getNotice(operation.avisoId, true);
          if (operation.tipo === 'aviso') {
            if (notice) throw new PriceNoticeError('Ya existe otro aviso con ese identificador.', 409);
            const payload = operation.payload;
            if (payload.idempotencyKey && await transactionStore.findByKey(sender, payload.idempotencyKey)) {
              throw new PriceNoticeError('La clave de idempotencia ya identifica otro aviso.', 409);
            }
            notice = { ...payload, sucursales: await targets(transactionStore, local, payload.origenSucursal) };
            await transactionStore.saveNotice(notice);
          } else {
            if (!notice) throw new PriceNoticeError('El aviso de la confirmación no existe.', 404);
            const destination = notice.sucursales.find((branch) => branch.id === sender);
            if (!destination) throw new PriceNoticeError('La sucursal no es destinataria de ese aviso.', 403);
            if (destination.estado !== 'confirmado') {
              await transactionStore.saveTarget(notice.id, { ...destination, ...operation.payload, estado: 'confirmado' });
            }
          }
          await transactionStore.saveOperation(operation, 'sincronizado');
          await emit(transactionStore, notice);
          acknowledgedIds.push(operation.id);
        }
        const events = boundedBatch(await transactionStore.eventsAfter(cursor));
        return { acknowledgedIds, events, nextCursor: events.length ? events[events.length - 1].cursor : cursor };
      });
    },
    async applySyncResponse({ data, sent, configuration, executor } = {}) {
      const local = identity(configuration, true);
      const request = object(sent, 'El lote enviado');
      const previousCursor = integer(request.cursor, 'El cursor enviado');
      if (!Array.isArray(request.operations)) throw new PriceNoticeError('El lote enviado no es válido.');
      if (data == null) {
        if (request.operations.length) throw new PriceNoticeError('La Central no admite los avisos de precios; actualiza la Central.', 409);
        return { acknowledged: 0, received: 0 };
      }
      const response = object(data, 'La respuesta de precios');
      if (!Array.isArray(response.acknowledgedIds) || response.acknowledgedIds.length > BATCH_LIMIT || !Array.isArray(response.events) || response.events.length > BATCH_LIMIT) {
        throw new PriceNoticeError('La respuesta de precios excede los límites o no es válida.');
      }
      const sentIds = new Set(request.operations.map((operation) => uuid(operation.id, 'La operación enviada')));
      const acknowledged = response.acknowledgedIds.map((id) => uuid(id, 'El acuse'));
      if (new Set(acknowledged).size !== acknowledged.length || acknowledged.some((id) => !sentIds.has(id))) {
        throw new PriceNoticeError('La respuesta de precios contiene acuses de operaciones no enviadas.', 401);
      }
      let last = previousCursor;
      const events = response.events.map((value) => {
        const event = object(value, 'El evento de precios');
        const cursor = integer(event.cursor, 'El cursor del evento', 1);
        if (cursor <= last) throw new PriceNoticeError('Los eventos de precios no están ordenados.');
        last = cursor;
        return { cursor, aviso: normalizeNotice(event.aviso, true) };
      });
      const nextCursor = integer(response.nextCursor, 'El cursor de respuesta');
      if (nextCursor !== last) throw new PriceNoticeError('El cursor de respuesta no coincide con los eventos de precios.');
      return transaction(executor, async (transactionStore) => {
        const currentCursor = await transactionStore.readCursor();
        for (const event of events) {
          if (event.cursor <= currentCursor) continue;
          const existing = await transactionStore.getNotice(event.aviso.id, true);
          if (!existing) await transactionStore.saveNotice(event.aviso);
          else {
            const oldImmutable = normalizeNotice(existing);
            const nextImmutable = normalizeNotice(event.aviso);
            if (hash(oldImmutable) !== hash(nextImmutable)) throw new PriceNoticeError('La Central cambió los datos originales de un aviso.', 409);
            for (const destination of event.aviso.sucursales) await transactionStore.saveTarget(existing.id, destination);
          }
        }
        await transactionStore.markAcknowledged(acknowledged);
        await transactionStore.saveCursor(nextCursor);
        return { acknowledged: acknowledged.length, received: events.length };
      });
    },
  };
}

module.exports = { PriceNoticeError, createPriceNoticeService, createSqlPriceNoticeStore };
