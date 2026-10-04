const { randomUUID } = require('node:crypto');
const { releaseConnection, rollbackTransaction } = require('../middleware/errors');

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MAX_PAGE_SIZE = 100;
const MAX_PAGINATION_OFFSET = 1_000_000;

class ClientesServiceError extends Error {
  constructor(message, status = 422) {
    super(message);
    this.name = 'ClientesServiceError';
    this.status = status;
    this.isPublic = true;
  }
}

function normalizeUuid(value, fieldName) {
  const normalized = String(value || '').trim();
  if (!UUID_PATTERN.test(normalized)) {
    throw new ClientesServiceError(`${fieldName} no es válido.`);
  }
  return normalized.toLowerCase();
}

function generatedUuid(createUuid) {
  const value = createUuid();
  if (!UUID_PATTERN.test(String(value || ''))) {
    throw new Error('El generador de UUID produjo un identificador inválido.');
  }
  return String(value).toLowerCase();
}

function optionalText(value, fieldName, maximumLength, fallback = null) {
  if (value === undefined) return fallback;
  if (value === null) return null;
  const normalized = String(value).trim();
  if (!normalized) return null;
  if (normalized.length > maximumLength) {
    throw new ClientesServiceError(`${fieldName} excede ${maximumLength} caracteres.`);
  }
  return normalized;
}

function customerName(value, fallback) {
  const normalized = optionalText(value, 'El nombre', 180, fallback);
  if (!normalized) throw new ClientesServiceError('El nombre del cliente es obligatorio.');
  return normalized;
}

function emailAddress(value, fallback = null) {
  const normalized = optionalText(value, 'El correo', 254, fallback);
  if (normalized === null) return null;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)) {
    throw new ClientesServiceError('El correo del cliente no es válido.');
  }
  return normalized.toLowerCase();
}

function actorIdentifier(value) {
  const normalized = Number(value);
  return Number.isInteger(normalized) && normalized > 0 ? normalized : null;
}

function money(value) {
  const normalized = Number(value);
  if (!Number.isFinite(normalized) || normalized < 0 || normalized > 999999999999.99) {
    throw new ClientesServiceError('El total de la compra no es válido.');
  }
  return Math.round((normalized + Number.EPSILON) * 100) / 100;
}

function jsonText(value, fieldName) {
  if (value === undefined || value === null) return null;
  try {
    const serialized = JSON.stringify(value);
    if (serialized === undefined) throw new TypeError('not JSON serializable');
    return serialized;
  } catch {
    throw new ClientesServiceError(`${fieldName} no contiene JSON válido.`);
  }
}

function purchaseDate(value) {
  const supplied = value !== undefined && value !== null && value !== '';
  const normalized = supplied ? String(value).trim() : new Date().toISOString();
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?Z$/.exec(normalized);
  const parsed = new Date(normalized);
  if (
    !match ||
    Number.isNaN(parsed.getTime()) ||
    Number(match?.[1]) < 1000 ||
    Number(match?.[1]) > 9999 ||
    parsed.getUTCFullYear() !== Number(match[1]) ||
    parsed.getUTCMonth() + 1 !== Number(match[2]) ||
    parsed.getUTCDate() !== Number(match[3]) ||
    parsed.getUTCHours() !== Number(match[4]) ||
    parsed.getUTCMinutes() !== Number(match[5]) ||
    parsed.getUTCSeconds() !== Number(match[6])
  ) {
    throw new ClientesServiceError('La fecha de compra no es válida.');
  }
  const iso = parsed.toISOString();
  return {
    iso,
    databaseValue: iso.slice(0, 23).replace('T', ' ')
  };
}

function paginationInteger(value, fallback, fieldName) {
  if (value === undefined || value === null || value === '') return fallback;
  const text = String(value);
  if (!/^[1-9]\d*$/.test(text)) {
    throw new ClientesServiceError(`La paginación contiene una ${fieldName} no válida.`);
  }
  const normalized = Number(text);
  if (!Number.isSafeInteger(normalized)) {
    throw new ClientesServiceError(`La paginación contiene una ${fieldName} fuera de rango.`);
  }
  return normalized;
}

function pagination({ pagina, limite } = {}) {
  const requestedPage = paginationInteger(pagina, 1, 'página');
  const requestedLimit = paginationInteger(limite, 25, 'cantidad');
  const boundedLimit = Math.min(requestedLimit, MAX_PAGE_SIZE);
  const offset = (requestedPage - 1) * boundedLimit;
  if (!Number.isSafeInteger(offset) || offset > MAX_PAGINATION_OFFSET) {
    throw new ClientesServiceError('La paginación solicitada está fuera de rango.');
  }
  return {
    pagina: requestedPage,
    limite: boundedLimit
  };
}

function activeFilter(value) {
  const normalized = String(value === undefined ? 'activo' : value).toLowerCase();
  if (normalized === 'todos' || normalized === 'all') return null;
  if (['0', 'false', 'inactivo', 'inactivos'].includes(normalized)) return 0;
  if (['1', 'true', 'activo', 'activos'].includes(normalized)) return 1;
  throw new ClientesServiceError('El filtro de estado no es válido.');
}

function mapCliente(row) {
  return { ...row, activo: Boolean(row.activo), version: Number(row.version) };
}

function visibleCustomerPredicate(customerIdColumn = 'clientes.id') {
  // Delivered sync operations are retained; the marker keeps removals permanent across later edits.
  return `NOT EXISTS (
    SELECT 1 FROM cliente_operaciones_sync AS eliminacion
     WHERE eliminacion.entidad = 'cliente'
       AND eliminacion.entidad_id = ${customerIdColumn}
       AND JSON_UNQUOTE(JSON_EXTRACT(eliminacion.payload, '$._eliminado')) = 'true'
  )`;
}

function mapStatistics(row = {}) {
  return {
    totalCompras: Number(row.total_compras || 0),
    totalGastado: Number(row.total_gastado || 0),
    ticketPromedio: Number(row.ticket_promedio || 0),
    ultimaCompra: row.ultima_compra || null
  };
}

// Purchases are stored in UTC. Calendar filters follow the store's Mexico City clock.
const reportingZone = 'America/Mexico_City';
const calendarParts = new Intl.DateTimeFormat('en-CA', {
  timeZone: reportingZone, year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'
});
function localMonthStart(year, month) {
  const target = Date.UTC(year, month - 1, 1);
  let instant = target;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const parts = Object.fromEntries(calendarParts.formatToParts(new Date(instant)).map((part) => [part.type, part.value]));
    const local = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour), Number(parts.minute), Number(parts.second));
    instant += target - local;
  }
  return new Date(instant).toISOString().slice(0, 19).replace('T', ' ');
}
function purchasePeriod(mes) {
  if (mes === undefined || mes === null || mes === '' || mes === 'todos') return null;
  if (typeof mes !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(mes)) throw new ClientesServiceError('El mes debe tener el formato AAAA-MM.');
  const [year, month] = mes.split('-').map(Number);
  if (year < 1000 || year > 9998) throw new ClientesServiceError('El año del mes está fuera de rango.');
  return { mes, inicio: localMonthStart(year, month), fin: localMonthStart(month === 12 ? year + 1 : year, month === 12 ? 1 : month + 1), zonaHoraria: reportingZone };
}

function parsedJson(value) {
  if (value === null || value === undefined || typeof value !== 'string') return value;
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

function mapPurchase(row) {
  return {
    ...row,
    total: Number(row.total),
    detalle: parsedJson(row.detalle),
    version: Number(row.version)
  };
}

function isDuplicateFolioError(error, folio) {
  if (folio === null || (error?.code !== 'ER_DUP_ENTRY' && error?.errno !== 1062)) return false;
  const databaseMessage = `${error?.sqlMessage || ''} ${error?.message || ''}`;
  return /uq_cliente_compras_sucursal_folio/i.test(databaseMessage);
}

async function localBranchId(connection) {
  const [rows] = await connection.execute(
    `SELECT sucursal_id
       FROM cliente_configuracion
      WHERE alcance_local = 1
      LIMIT 1
      FOR UPDATE`
  );
  if (rows.length !== 1) {
    throw new ClientesServiceError('Esta instalación no tiene una sucursal local configurada.', 409);
  }
  return normalizeUuid(rows[0].sucursal_id, 'La sucursal local');
}

async function inTransaction(database, requestId, work) {
  let connection;
  let transactionStarted = false;
  try {
    connection = await database.getConnection();
    await connection.beginTransaction();
    transactionStarted = true;
    const result = await work(connection);
    await connection.commit();
    return result;
  } catch (error) {
    if (transactionStarted) await rollbackTransaction(connection, requestId);
    throw error;
  } finally {
    releaseConnection(connection, requestId);
  }
}

async function recordMutation(connection, createUuid, {
  branchId,
  actorId,
  entity,
  entityId,
  action,
  auditAction = action,
  version,
  payload,
  auditDetail = payload
}) {
  const operationId = generatedUuid(createUuid);
  const auditId = generatedUuid(createUuid);
  await connection.execute(
    `INSERT INTO cliente_operaciones_sync
       (id, sucursal_id, entidad, entidad_id, tipo_operacion, payload, version, estado)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'pendiente')`,
    [operationId, branchId, entity, entityId, action, JSON.stringify(payload), version]
  );
  await connection.execute(
    `INSERT INTO cliente_bitacora
       (id, sucursal_id, usuario_id, entidad, entidad_id, accion, detalle)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [auditId, branchId, actorIdentifier(actorId), entity, entityId, auditAction, JSON.stringify(auditDetail)]
  );
}

function createClientesService({
  database = require('../config/database'),
  createUuid = randomUUID
} = {}) {
  if (!database || typeof database.execute !== 'function' || typeof database.getConnection !== 'function') {
    throw new TypeError('Se requiere una conexión de base de datos válida.');
  }
  if (typeof createUuid !== 'function') throw new TypeError('Se requiere un generador de UUID.');

  return {
    async listClientes({ pagina, limite, buscar = '', activo } = {}) {
      const page = pagination({ pagina, limite });
      const search = String(buscar || '').trim();
      if (search.length > 120) throw new ClientesServiceError('La búsqueda es demasiado larga.');
      const desiredActive = activeFilter(activo);
      const clauses = [visibleCustomerPredicate()];
      const parameters = [];
      if (search) {
        const term = `%${search}%`;
        clauses.push('(nombre LIKE ? OR telefono LIKE ? OR correo LIKE ?)');
        parameters.push(term, term, term);
      }
      if (desiredActive !== null) {
        clauses.push('activo = ?');
        parameters.push(desiredActive);
      }
      const where = clauses.length ? ` WHERE ${clauses.join(' AND ')}` : '';
      const [countRows] = await database.execute(
        `SELECT COUNT(*) AS total FROM clientes${where}`,
        parameters
      );
      const total = Number(countRows[0]?.total || 0);
      const offset = (page.pagina - 1) * page.limite;
      const [rows] = await database.execute(
        `SELECT id, origen_sucursal_id, nombre, telefono, correo, notas, activo, version,
                creado_en, actualizado_en
           FROM clientes${where}
          ORDER BY actualizado_en DESC, nombre ASC, id ASC
          LIMIT ? OFFSET ?`,
        [...parameters, page.limite, offset]
      );
      return {
        data: rows.map(mapCliente),
        paginacion: {
          ...page,
          total,
          totalPaginas: Math.ceil(total / page.limite)
        }
      };
    },

    async rankClientes({ pagina, limite, buscar = '', activo = 'todos', mes } = {}) {
      const page = pagination({ pagina, limite });
      const period = purchasePeriod(mes);
      const search = String(buscar || '').trim();
      if (search.length > 120) throw new ClientesServiceError('La búsqueda es demasiado larga.');
      const desiredActive = activeFilter(activo);
      const clauses = [visibleCustomerPredicate('cliente.id')];
      const parameters = [];
      if (search) {
        const term = `%${search}%`;
        clauses.push('(cliente.nombre LIKE ? OR cliente.telefono LIKE ? OR cliente.correo LIKE ?)');
        parameters.push(term, term, term);
      }
      if (desiredActive !== null) {
        clauses.push('cliente.activo = ?');
        parameters.push(desiredActive);
      }
      const filter = clauses.length ? ` AND ${clauses.join(' AND ')}` : '';
      const periodParameters = period ? [period.inicio, period.fin] : [];
      const purchaseTotalsJoin = `INNER JOIN (
        SELECT cliente_id, COUNT(*) AS total_compras, SUM(total) AS total_gastado,
               AVG(total) AS ticket_promedio, DATE_FORMAT(MAX(fecha_compra), '%Y-%m-%dT%H:%i:%sZ') AS ultima_compra
          FROM cliente_compras
         ${period ? 'WHERE fecha_compra >= ? AND fecha_compra < ?' : ''}
         GROUP BY cliente_id
      ) AS estadisticas ON estadisticas.cliente_id = cliente.id`;
      const [summaryRows] = await database.execute(
        `SELECT COUNT(*) AS total,
                COALESCE(SUM(estadisticas.total_compras), 0) AS total_compras,
                COALESCE(SUM(estadisticas.total_gastado), 0) AS total_gastado,
                COALESCE(SUM(estadisticas.total_gastado) / NULLIF(SUM(estadisticas.total_compras), 0), 0) AS ticket_promedio,
                MAX(estadisticas.ultima_compra) AS ultima_compra
           FROM clientes AS cliente
           ${purchaseTotalsJoin}
          WHERE 1 = 1${filter}`,
        [...periodParameters, ...parameters]
      );
      const total = Number(summaryRows[0]?.total || 0);
      const offset = (page.pagina - 1) * page.limite;
      const [rows] = await database.execute(
        `SELECT cliente.id, cliente.nombre, cliente.telefono, cliente.correo, cliente.activo,
                cliente.origen_sucursal_id, sucursal_origen.nombre AS origen_sucursal_nombre,
                estadisticas.total_compras, estadisticas.total_gastado,
                estadisticas.ticket_promedio, estadisticas.ultima_compra
           FROM clientes AS cliente
           ${purchaseTotalsJoin}
           LEFT JOIN sucursales AS sucursal_origen ON sucursal_origen.id = cliente.origen_sucursal_id
          WHERE 1 = 1${filter}
          ORDER BY estadisticas.total_gastado DESC, estadisticas.total_compras DESC,
                   cliente.nombre ASC, cliente.id ASC
          LIMIT ? OFFSET ?`,
        [...periodParameters, ...parameters, page.limite, offset]
      );
      return {
        data: rows.map((row) => ({
          id: row.id,
          nombre: row.nombre,
          telefono: row.telefono,
          correo: row.correo,
          activo: Boolean(row.activo),
          origen_sucursal_id: row.origen_sucursal_id,
          origen_sucursal_nombre: row.origen_sucursal_nombre,
          estadisticas: mapStatistics(row)
        })),
        paginacion: {
          ...page,
          total,
          totalPaginas: Math.ceil(total / page.limite)
        },
        resumen: { clientesConCompras: total, ...mapStatistics(summaryRows[0]) },
        ...(period ? { periodo: period } : {})
      };
    },

    async purchaseAnalytics({ clienteId, buscar = '', activo = 'todos' } = {}) {
      const search = String(buscar || '').trim();
      if (search.length > 120) throw new ClientesServiceError('La búsqueda es demasiado larga.');
      const clauses = [visibleCustomerPredicate('cliente.id')];
      const parameters = [];
      if (clienteId) { clauses.push('cliente.id = ?'); parameters.push(normalizeUuid(clienteId, 'El cliente')); }
      if (search) { clauses.push('(cliente.nombre LIKE ? OR cliente.telefono LIKE ? OR cliente.correo LIKE ?)'); parameters.push(...Array(3).fill(`%${search}%`)); }
      const active = activeFilter(activo);
      if (active !== null) { clauses.push('cliente.activo = ?'); parameters.push(active); }
      // Build exact local-month UTC boundaries in Node, independent of MySQL timezone tables.
      const [extent] = await database.execute(
        `SELECT DATE_FORMAT(MIN(compra.fecha_compra), '%Y-%m-%dT%H:%i:%sZ') AS primera, DATE_FORMAT(MAX(compra.fecha_compra), '%Y-%m-%dT%H:%i:%sZ') AS ultima
           FROM cliente_compras AS compra JOIN clientes AS cliente ON cliente.id = compra.cliente_id
          WHERE ${visibleCustomerPredicate('cliente.id')}`
      );
      if (!extent[0]?.primera) return { mesesDisponibles: [], evolucion: [], zonaHoraria: reportingZone };
      const toInstant = (value) => value instanceof Date ? value : new Date(String(value).replace(' ', 'T') + (String(value).endsWith('Z') ? '' : 'Z'));
      const toMonth = (date) => {
        const parts = Object.fromEntries(calendarParts.formatToParts(date).map((part) => [part.type, part.value]));
        return `${parts.year}-${parts.month}`;
      };
      const first = toMonth(toInstant(extent[0].primera));
      const last = toMonth(new Date(Math.max(new Date().getTime(), toInstant(extent[0].ultima).getTime())));
      const months = [];
      let [year, month] = first.split('-').map(Number);
      while (`${year}-${String(month).padStart(2, '0')}` <= last) {
        if (months.length >= 2400) throw new ClientesServiceError('El rango de fechas de compras supera 200 años.');
        months.push(`${year}-${String(month).padStart(2, '0')}`);
        if (month === 12) { month = 1; year += 1; } else month += 1;
      }
      const boundaries = months.map((value) => purchasePeriod(value));
      const rangeParameters = boundaries.flatMap((period) => [period.mes, period.inicio, period.fin]);
      const periods = boundaries.map(() => 'SELECT ? AS mes, ? AS inicio, ? AS fin').join(' UNION ALL ');
      const [rows] = await database.execute(
        `SELECT periodo.mes, COUNT(*) AS total_compras, SUM(compra.total) AS total_gastado,
                AVG(compra.total) AS ticket_promedio, COUNT(DISTINCT compra.cliente_id) AS clientes_con_compras
           FROM (${periods}) AS periodo
           JOIN cliente_compras AS compra ON compra.fecha_compra >= periodo.inicio AND compra.fecha_compra < periodo.fin
           JOIN clientes AS cliente ON cliente.id = compra.cliente_id
          WHERE ${clauses.join(' AND ')} GROUP BY periodo.mes ORDER BY periodo.mes ASC`,
        [...rangeParameters, ...parameters]
      );
      const byMonth = new Map(rows.map((row) => [row.mes, row]));
      return {
        mesesDisponibles: [...months].reverse(),
        evolucion: months.map((mes) => ({ mes, ...mapStatistics(byMonth.get(mes)), clientesConCompras: Number(byMonth.get(mes)?.clientes_con_compras || 0) })),
        zonaHoraria: reportingZone
      };
    },

    async getCliente({ clienteId, includeAdminDetails = true, mes } = {}) {
      const id = normalizeUuid(clienteId, 'El cliente');
      const period = purchasePeriod(mes);
      if (!includeAdminDetails) {
        const [rows] = await database.execute(
          `SELECT id, nombre, telefono, correo, notas, activo, version
             FROM clientes
            WHERE id = ?
              AND ${visibleCustomerPredicate()}
            LIMIT 1`,
          [id]
        );
        if (rows.length !== 1) throw new ClientesServiceError('El cliente no existe.', 404);
        return mapCliente(rows[0]);
      }
      const [rows] = await database.execute(
        `SELECT cliente.id, cliente.origen_sucursal_id, cliente.nombre, cliente.telefono,
                cliente.correo, cliente.notas, cliente.activo, cliente.version,
                cliente.creado_en, cliente.actualizado_en,
                sucursal_origen.nombre AS origen_sucursal_nombre,
                alta.creado_en AS registrado_en,
                COALESCE(creador.nombre, creador.usuario,
                  JSON_UNQUOTE(JSON_EXTRACT(alta_sync.payload, '$._registro.nombre'))
                ) AS registrado_por_nombre,
                creador.usuario AS registrado_por_usuario
           FROM clientes AS cliente
           LEFT JOIN sucursales AS sucursal_origen ON sucursal_origen.id = cliente.origen_sucursal_id
           LEFT JOIN cliente_bitacora AS alta ON alta.id = (
             SELECT bitacora.id
               FROM cliente_bitacora AS bitacora
              WHERE bitacora.entidad = 'cliente'
                AND bitacora.entidad_id = cliente.id
                AND bitacora.accion = 'crear'
              ORDER BY bitacora.creado_en ASC, bitacora.id ASC
              LIMIT 1
           )
           LEFT JOIN usuarios AS creador ON creador.id = alta.usuario_id
           LEFT JOIN cliente_operaciones_sync AS alta_sync ON alta_sync.id = (
             SELECT operacion.id
               FROM cliente_operaciones_sync AS operacion
              WHERE operacion.entidad = 'cliente'
                AND operacion.entidad_id = cliente.id
                AND operacion.tipo_operacion = 'crear'
              ORDER BY operacion.creado_en ASC, operacion.id ASC
              LIMIT 1
           )
          WHERE cliente.id = ?
            AND ${visibleCustomerPredicate('cliente.id')}
          LIMIT 1`,
        [id]
      );
      if (rows.length !== 1) throw new ClientesServiceError('El cliente no existe.', 404);
      const [statisticsRows] = await database.execute(
        `SELECT COUNT(*) AS total_compras,
                COALESCE(SUM(total), 0) AS total_gastado,
                COALESCE(AVG(total), 0) AS ticket_promedio,
                DATE_FORMAT(MAX(fecha_compra), '%Y-%m-%dT%H:%i:%sZ') AS ultima_compra
           FROM cliente_compras
          WHERE cliente_id = ?${period ? ' AND fecha_compra >= ? AND fecha_compra < ?' : ''}`,
        period ? [id, period.inicio, period.fin] : [id]
      );
      const statistics = statisticsRows[0] || {};
      return {
        ...mapCliente(rows[0]),
        estadisticas: mapStatistics(statistics),
        periodo: period,
      };
    },

    async listPurchases({ clienteId, pagina, limite, mes } = {}) {
      const id = normalizeUuid(clienteId, 'El cliente');
      const page = pagination({ pagina, limite });
      const period = purchasePeriod(mes);
      const parameters = period ? [id, period.inicio, period.fin] : [id];
      const [customerRows] = await database.execute(
        `SELECT id FROM clientes
          WHERE id = ? AND ${visibleCustomerPredicate()}
          LIMIT 1`,
        [id]
      );
      if (customerRows.length !== 1) throw new ClientesServiceError('El cliente no existe.', 404);
      const [countRows] = await database.execute(
        `SELECT COUNT(*) AS total FROM cliente_compras WHERE cliente_id = ?${period ? ' AND fecha_compra >= ? AND fecha_compra < ?' : ''}`,
        parameters
      );
      const total = Number(countRows[0]?.total || 0);
      const offset = (page.pagina - 1) * page.limite;
      const [rows] = await database.execute(
        `SELECT compra.id, compra.cliente_id, compra.sucursal_id, compra.folio_ticket,
                compra.total, compra.detalle, DATE_FORMAT(compra.fecha_compra, '%Y-%m-%dT%H:%i:%s.%fZ') AS fecha_compra, compra.version,
                compra.creado_en, compra.actualizado_en, sucursal.nombre AS sucursal_nombre
           FROM cliente_compras AS compra
           LEFT JOIN sucursales AS sucursal ON sucursal.id = compra.sucursal_id
          WHERE compra.cliente_id = ?${period ? ' AND compra.fecha_compra >= ? AND compra.fecha_compra < ?' : ''}
          ORDER BY compra.fecha_compra DESC, compra.id DESC
          LIMIT ? OFFSET ?`,
        [...parameters, page.limite, offset]
      );
      return {
        data: rows.map(mapPurchase),
        paginacion: {
          ...page,
          total,
          totalPaginas: Math.ceil(total / page.limite)
        }
      };
    },

    async createCliente({ nombre, telefono, correo, notas, actorId, actorName, requestId } = {}) {
      const normalized = {
        nombre: customerName(nombre),
        telefono: optionalText(telefono, 'El teléfono', 40),
        correo: emailAddress(correo),
        notas: optionalText(notas, 'Las notas', 65_535)
      };
      const registeredBy = optionalText(actorName, 'El nombre del usuario', 180);
      return inTransaction(database, requestId, async (connection) => {
        const branchId = await localBranchId(connection);
        const id = generatedUuid(createUuid);
        const client = {
          id,
          origen_sucursal_id: branchId,
          ...normalized,
          activo: true,
          version: 1
        };
        await connection.execute(
          `INSERT INTO clientes
             (id, origen_sucursal_id, nombre, telefono, correo, notas, activo, version)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          [id, branchId, normalized.nombre, normalized.telefono, normalized.correo, normalized.notas, 1, 1]
        );
        await recordMutation(connection, createUuid, {
          branchId,
          actorId,
          entity: 'cliente',
          entityId: id,
          action: 'crear',
          version: 1,
          payload: {
            ...client,
            ...(registeredBy ? { _registro: { nombre: registeredBy } } : {})
          }
        });
        return client;
      });
    },

    async updateCliente({ clienteId, nombre, telefono, correo, notas, actorId, requestId } = {}) {
      const id = normalizeUuid(clienteId, 'El cliente');
      return inTransaction(database, requestId, async (connection) => {
        const branchId = await localBranchId(connection);
        const [rows] = await connection.execute(
          `SELECT id, origen_sucursal_id, nombre, telefono, correo, notas, activo, version
             FROM clientes
            WHERE id = ?
              AND ${visibleCustomerPredicate()}
            FOR UPDATE`,
          [id]
        );
        if (rows.length !== 1) throw new ClientesServiceError('El cliente no existe.', 404);
        const client = {
          id,
          origen_sucursal_id: rows[0].origen_sucursal_id,
          nombre: customerName(nombre, rows[0].nombre),
          telefono: optionalText(telefono, 'El teléfono', 40, rows[0].telefono),
          correo: emailAddress(correo, rows[0].correo),
          notas: optionalText(notas, 'Las notas', 65_535, rows[0].notas),
          activo: Boolean(rows[0].activo),
          version: Number(rows[0].version) + 1
        };
        await connection.execute(
          `UPDATE clientes
              SET nombre = ?, telefono = ?, correo = ?, notas = ?, version = ?
            WHERE id = ?`,
          [client.nombre, client.telefono, client.correo, client.notas, client.version, id]
        );
        await recordMutation(connection, createUuid, {
          branchId,
          actorId,
          entity: 'cliente',
          entityId: id,
          action: 'editar',
          version: client.version,
          payload: client,
          auditDetail: { anterior: mapCliente(rows[0]), actual: client }
        });
        return client;
      });
    },

    async deactivateCliente({ clienteId, actorId, requestId } = {}) {
      const id = normalizeUuid(clienteId, 'El cliente');
      return inTransaction(database, requestId, async (connection) => {
        const branchId = await localBranchId(connection);
        const [rows] = await connection.execute(
          `SELECT id, origen_sucursal_id, nombre, telefono, correo, notas, activo, version
             FROM clientes
            WHERE id = ?
              AND ${visibleCustomerPredicate()}
            FOR UPDATE`,
          [id]
        );
        if (rows.length !== 1) throw new ClientesServiceError('El cliente no existe.', 404);
        if (!rows[0].activo) throw new ClientesServiceError('El cliente ya está desactivado.', 409);
        const client = {
          ...mapCliente(rows[0]),
          activo: false,
          version: Number(rows[0].version) + 1
        };
        await connection.execute(
          'UPDATE clientes SET activo = 0, version = ? WHERE id = ?',
          [client.version, id]
        );
        await recordMutation(connection, createUuid, {
          branchId,
          actorId,
          entity: 'cliente',
          entityId: id,
          action: 'desactivar',
          version: client.version,
          payload: client,
          auditDetail: { anterior: mapCliente(rows[0]), actual: client }
        });
        return client;
      });
    },

    async deleteCliente({ clienteId, actorId, requestId } = {}) {
      const id = normalizeUuid(clienteId, 'El cliente');
      return inTransaction(database, requestId, async (connection) => {
        const branchId = await localBranchId(connection);
        const [rows] = await connection.execute(
          `SELECT id, origen_sucursal_id, nombre, telefono, correo, notas, activo, version
             FROM clientes
            WHERE id = ?
            FOR UPDATE`,
          [id]
        );
        if (rows.length !== 1) throw new ClientesServiceError('El cliente no existe.', 404);
        const [deletedRows] = await connection.execute(
          `SELECT id FROM cliente_operaciones_sync
            WHERE entidad = 'cliente' AND entidad_id = ?
              AND JSON_UNQUOTE(JSON_EXTRACT(payload, '$._eliminado')) = 'true'
            LIMIT 1`,
          [id]
        );
        if (deletedRows.length) return { id, eliminado: true };
        const client = {
          ...mapCliente(rows[0]),
          activo: false,
          version: Number(rows[0].version) + 1,
          _eliminado: true
        };
        await connection.execute(
          'UPDATE clientes SET activo = 0, version = ? WHERE id = ?',
          [client.version, id]
        );
        await recordMutation(connection, createUuid, {
          branchId,
          actorId,
          entity: 'cliente',
          entityId: id,
          action: 'desactivar',
          auditAction: 'eliminar',
          version: client.version,
          payload: client,
          auditDetail: { anterior: mapCliente(rows[0]), actual: client }
        });
        return { id, eliminado: true };
      });
    },

    async registerPurchase({
      clienteId,
      folio_ticket,
      total,
      detalle,
      fecha_compra,
      actorId,
      requestId
    } = {}) {
      const customerId = normalizeUuid(clienteId, 'El cliente');
      const folio = optionalText(folio_ticket, 'El folio', 100);
      const normalizedTotal = money(total);
      const serializedDetail = jsonText(detalle, 'El detalle');
      const date = purchaseDate(fecha_compra);
      return inTransaction(database, requestId, async (connection) => {
        const branchId = await localBranchId(connection);
        const [customerRows] = await connection.execute(
          `SELECT id, activo FROM clientes
            WHERE id = ? AND ${visibleCustomerPredicate()}
            FOR UPDATE`,
          [customerId]
        );
        if (customerRows.length !== 1) throw new ClientesServiceError('El cliente no existe.', 404);
        if (!customerRows[0].activo) throw new ClientesServiceError('El cliente está desactivado.', 409);
        const id = generatedUuid(createUuid);
        const purchase = {
          id,
          cliente_id: customerId,
          sucursal_id: branchId,
          folio_ticket: folio,
          total: normalizedTotal,
          detalle: detalle === undefined ? null : detalle,
          fecha_compra: date.iso,
          version: 1
        };
        try {
          await connection.execute(
            `INSERT INTO cliente_compras
               (id, cliente_id, sucursal_id, folio_ticket, total, detalle, fecha_compra, version)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
            [id, customerId, branchId, folio, normalizedTotal, serializedDetail, date.databaseValue, 1]
          );
        } catch (error) {
          if (isDuplicateFolioError(error, folio)) {
            throw new ClientesServiceError('El folio ya existe en esta sucursal.', 409);
          }
          throw error;
        }
        await recordMutation(connection, createUuid, {
          branchId,
          actorId,
          entity: 'compra',
          entityId: id,
          action: 'crear',
          version: 1,
          payload: purchase
        });
        return purchase;
      });
    }
  };
}

module.exports = { ClientesServiceError, createClientesService };
