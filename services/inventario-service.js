const database = require('../config/database');
const { createHash, randomUUID } = require('node:crypto');
const { validateProductPhoto } = require('./inventario-photo-validation');
const { rollbackTransaction, releaseConnection } = require('../middleware/errors');
const PHOTO_INLINE_BYTES = 512 * 1024;
const PHOTO_CHUNK_BYTES = 256 * 1024;

function fail(message, status = 422) {
  const error = new Error(message);
  error.status = status;
  error.isPublic = true;
  throw error;
}

function positiveId(value) {
  if (!['string', 'number'].includes(typeof value) || !/^[1-9]\d*$/.test(String(value)) || !Number.isSafeInteger(Number(value))) fail('Identificador inválido.');
  return Number(value);
}

function authorize(user, adminOnly = false) {
  if (!user || !['admin', 'empleado'].includes(user.rol) ||
      (user.rol !== 'admin' && (adminOnly || !Array.isArray(user.permisos) || !user.permisos.includes('inventario')))) fail('Acceso denegado.', 403);
  positiveId(user.id);
}

function text(value, maximum, label, required = false) {
  if (typeof value !== 'string' || value.length > maximum || (required && !value.trim())) fail(`${label} inválido.`);
  return value.trim();
}

function physicalQuantity(value) {
  if (!['string', 'number'].includes(typeof value) || !/^\d+(\.\d{1,2})?$/.test(String(value)) ||
      !Number.isFinite(Number(value)) || Number(value) > 99999999.99) fail('Ingresa una cantidad de 0 a 99999999.99, con máximo dos decimales.');
  return Number(value);
}

function assertOwner(assignment, user) {
  if (user.rol !== 'admin' && Number(assignment.usuario_id) !== Number(user.id)) fail('Esta letra no está asignada a tu cuenta.', 403);
}

function assertPending(assignment, user) {
  assertOwner(assignment, user);
  if (assignment.estado !== 'pendiente') fail('La letra está en revisión o aprobada. Solicita al administrador que la devuelva.', 409);
}

function assertEditable(assignment, user) {
  if (user.rol !== 'admin') assertPending(assignment, user);
}

function countVersion(value) {
  if (!Number.isSafeInteger(value) || value < 0 || value >= 4294967295) fail('Versión de conteo inválida.');
  return value;
}

const numberFields = (row, fields) => Object.fromEntries(fields.filter((key) => row[key] !== undefined).map((key) => [key, row[key] === null ? null : Number(row[key])]));
const assignmentFields = (row) => ({ ...row, ...numberFields(row, ['id', 'inventario_id', 'usuario_id', 'asignacion_id', 'total', 'contados', 'diferencias', 'reconteos']) });
const photoFields = (row) => row?.foto_id ? { id: Number(row.foto_id), mime: row.foto_mime, bytes: Number(row.foto_bytes), creado_en: row.foto_creado_en, url: `/api/inventario/fotografias/${row.foto_id}/archivo` } : null;
const approvedItem = "(a.estado = 'aprobada' OR p.validado_por IS NOT NULL OR p.cero_completado_por IS NOT NULL)";
const catalogJoin = 'LEFT JOIN cat_productos c ON c.clave_sicar = p.clave_sicar COLLATE utf8mb4_general_ci';
const liveStock = (open) => (open ? 'COALESCE(c.existencia, p.existencia)' : 'p.existencia');
const warehouseTables = ['bodega_inventario', 'bodega_movimientos'];
const BATCH_HISTORY_CHUNK = 200;
const verifiedAtSql = `COALESCE(
  (SELECT mv.creado_en FROM inventario_movimientos mv
    WHERE mv.partida_id = p.id AND mv.tipo = 'validacion' AND mv.deshecho = 0
      AND (mv.version_despues = p.version OR (p.contado_en IS NOT NULL AND mv.creado_en >= p.contado_en))
    ORDER BY mv.id DESC LIMIT 1),
  CASE
    WHEN p.validado_por IS NOT NULL AND p.validado_por = p.contado_por THEN p.contado_en
    WHEN a.estado = 'aprobada' THEN a.revisado_en
    ELSE NULL
  END
)`;
const countedBySql = 'COALESCE(uc.nombre, u.nombre)';
const verifiedBySql = 'COALESCE(uv.nombre, uz.nombre, ur.nombre)';
const exportUserJoins = `LEFT JOIN usuarios u ON u.id = a.usuario_id
  LEFT JOIN usuarios uc ON uc.id = p.contado_por
  LEFT JOIN usuarios uv ON uv.id = p.validado_por
  LEFT JOIN usuarios uz ON uz.id = p.cero_completado_por
  LEFT JOIN usuarios ur ON ur.id = a.revisado_por`;

function approvalOrigin(row) {
  if (row.validado_por != null) return 'validado';
  if (row.cero_completado_por != null) return 'cero_completado';
  return 'letra_aprobada';
}

function serializeTimestamp(value) {
  if (!value) return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.toISOString();
  return String(value);
}

function parseBatchMeta(raw) {
  if (!raw || typeof raw !== 'string') return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function countValidated(item, assignmentState) {
  return item.cantidad !== null && !Number(item.reconteo_pendiente || 0) &&
    Boolean(item.validado_por || item.cero_completado_por || assignmentState === 'aprobada');
}

function zeroRemovalReason({ completo, existencia, jornada_posterior, en_bodega, historial_bodega }) {
  if (!completo) return 'Primero confirma el conteo en cero.';
  if (existencia === null || Number(existencia) !== 0) return 'La existencia actual del catálogo debe estar en cero.';
  if (Number(jornada_posterior)) return 'Revisa el producto en su jornada más reciente.';
  if (Number(historial_bodega)) return 'Tiene movimientos en Bodega.';
  if (Number(en_bodega)) return 'Tiene un registro en Bodega.';
  return null;
}

function operationId(value) {
  if (value === undefined) return null;
  if (typeof value !== 'string' || !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(value)) fail('Identificador de guardado inválido.');
  return value.toLowerCase();
}

const syncMissingProductsSql = `INSERT INTO inventario_partidas
  (inventario_id, letra, clave_sicar, codigo_barras, descripcion, existencia)
  SELECT ?, COALESCE(NULLIF(UPPER(LEFT(TRIM(c.descripcion), 1)), ''), '#'), c.clave_sicar,
    c.codigo_barras, COALESCE(c.descripcion, ''), COALESCE(c.existencia, 0)
  FROM cat_productos c
  WHERE NOT EXISTS (
    SELECT 1 FROM inventario_partidas p
    WHERE p.inventario_id = ? AND p.clave_sicar = c.clave_sicar COLLATE utf8mb4_general_ci
  )`;

const reopenAssignmentsWithUncountedSql = `UPDATE inventario_asignaciones a
  SET a.estado = 'pendiente', a.enviado_en = NULL, a.revisado_en = NULL, a.revisado_por = NULL
  WHERE a.inventario_id = ? AND a.estado <> 'pendiente'
    AND EXISTS (
      SELECT 1 FROM inventario_partidas p
      WHERE p.inventario_id = a.inventario_id AND p.letra = a.letra AND p.cantidad IS NULL
    )`;

async function syncOpenInventoriesWithCatalog(pool = database) {
  let connection;
  try {
    connection = await pool.getConnection();
    const [openInventories] = await connection.execute("SELECT id FROM inventarios WHERE estado = 'abierto'");
    if (!openInventories.length) return { jornadas: 0, agregados: 0 };
    let agregados = 0;
    await connection.beginTransaction();
    for (const row of openInventories) {
      const inventoryId = Number(row.id);
      const [inserted] = await connection.execute(syncMissingProductsSql, [inventoryId, inventoryId]);
      const added = Number(inserted?.affectedRows || 0);
      agregados += added;
      if (added > 0) {
        await connection.execute(reopenAssignmentsWithUncountedSql, [inventoryId]);
      }
    }
    await connection.commit();
    return { jornadas: openInventories.length, agregados };
  } catch (error) {
    await rollbackTransaction(connection);
    throw error;
  } finally {
    releaseConnection(connection);
  }
}

function createInventoryService({ pool = database } = {}) {
  const bootId = randomUUID().slice(0, 8);
  const changeVersions = new Map();
  const txTouched = new WeakMap();

  function touchInventory(inventoryId) {
    const numericId = Number(inventoryId);
    if (!Number.isSafeInteger(numericId) || numericId <= 0) return;
    changeVersions.set(numericId, (changeVersions.get(numericId) || 0) + 1);
  }

  function noteInventory(connection, inventoryId) {
    const set = txTouched.get(connection);
    const numericId = Number(inventoryId);
    if (set && Number.isSafeInteger(numericId) && numericId > 0) set.add(numericId);
  }

  async function rows(connection, sql, parameters = []) {
    return (await connection.execute(sql, parameters))[0];
  }

  async function transaction(work) {
    let connection;
    const touched = new Set();
    try {
      connection = await pool.getConnection();
      txTouched.set(connection, touched);
      await connection.beginTransaction();
      const result = await work(connection);
      await connection.commit();
      for (const inventoryId of touched) touchInventory(inventoryId);
      return result;
    } catch (error) {
      await rollbackTransaction(connection);
      throw error;
    } finally {
      if (connection) txTouched.delete(connection);
      releaseConnection(connection);
    }
  }

  async function lockInventory(connection, id, requireOpen = true) {
    const [inventory] = await rows(connection, 'SELECT * FROM inventarios WHERE id = ? FOR UPDATE', [id]);
    if (!inventory) fail('La jornada de inventario no existe.', 404);
    if (requireOpen && inventory.estado !== 'abierto') fail('Esta jornada de inventario está cerrada.', 409);
    noteInventory(connection, inventory.id);
    return inventory;
  }

  async function lockAssignment(connection, id) {
    const [identity] = await rows(connection, 'SELECT inventario_id FROM inventario_asignaciones WHERE id = ?', [id]);
    if (!identity) fail('La asignación no existe.', 404);
    await lockInventory(connection, identity.inventario_id);
    const [assignment] = await rows(connection, 'SELECT * FROM inventario_asignaciones WHERE id = ? FOR UPDATE', [id]);
    if (!assignment) fail('La asignación no existe.', 404);
    return assignment;
  }

  async function lockItem(connection, id, requireOpen = true) {
    const [identity] = await rows(connection, 'SELECT inventario_id, letra FROM inventario_partidas WHERE id = ?', [id]);
    if (!identity) fail('El producto no existe en este inventario.', 404);
    const inventory = await lockInventory(connection, identity.inventario_id, requireOpen);
    const [assignment] = await rows(connection,
      'SELECT * FROM inventario_asignaciones WHERE inventario_id = ? AND letra = ? FOR UPDATE', [identity.inventario_id, identity.letra]);
    if (!assignment) fail('Este producto aún no está asignado.', 403);
    const [item] = await rows(connection, 'SELECT * FROM inventario_partidas WHERE id = ? FOR UPDATE', [id]);
    return { assignment, item, inventory };
  }

  async function recordMovement(connection, item, { user, quantity, note, version, tipo = 'conteo' }) {
    return rows(connection, `INSERT INTO inventario_movimientos
      (partida_id, usuario_id, cantidad_anterior, cantidad_nueva, observacion_anterior, observacion_nueva,
        version_despues, tipo, reconteo_anterior, reconteo_nota_anterior, creado_en)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP(3))`,
    [item.id, user.id, item.cantidad, quantity, item.observacion, note, version, tipo, Number(item.reconteo_pendiente || 0), item.reconteo_nota ?? null]);
  }

  async function markRecount(connection, item, note, user) {
    const version = countVersion(Number(item.version)) + 1;
    await recordMovement(connection, item, { user, quantity: null, note: item.observacion, version, tipo: 'reconteo' });
    await rows(connection, `UPDATE inventario_partidas SET cantidad = NULL, version = ?, reconteo_pendiente = 1,
      reconteo_nota = ?, contado_por = NULL, contado_en = NULL, validado_por = NULL, cero_completado_por = NULL WHERE id = ?`, [version, note, item.id]);
    return { id: Number(item.id), cantidad: null, observacion: item.observacion, version, reconteo_pendiente: 1, reconteo_nota: note, cero_completado: false };
  }

  async function returnForRecount(connection, assignmentId, note) {
    await rows(connection, `UPDATE inventario_asignaciones SET estado = 'pendiente', nota_revision = ?,
      enviado_en = NULL, revisado_en = NULL, revisado_por = NULL WHERE id = ?`, [note, assignmentId]);
  }

  async function invalidateApproval(connection, assignment) {
    if (assignment.estado === 'aprobada') {
      await rows(connection, `UPDATE inventario_asignaciones SET estado = 'en_revision', revisado_en = NULL, revisado_por = NULL WHERE id = ?`, [assignment.id]);
    }
  }

  async function progress(connection, assignment) {
    // A locking read sees counts committed while this transaction waited for the inventory lock.
    const [result] = await rows(connection, `SELECT COUNT(*) AS total, SUM(cantidad IS NOT NULL) AS contados,
      SUM(reconteo_pendiente <> 0) AS reconteos FROM inventario_partidas WHERE inventario_id = ? AND letra = ? FOR UPDATE`, [assignment.inventario_id, assignment.letra]);
    if (!Number(result.total) || Number(result.total) !== Number(result.contados) || Number(result.reconteos)) fail('Cuenta todos los productos y resuelve los reconteos antes de continuar.', 409);
  }

  async function availableWarehouseTables(connection) {
    const tables = await rows(connection, `SELECT table_name FROM information_schema.tables
      WHERE table_schema = DATABASE() AND table_name IN (?, ?)`, warehouseTables);
    return new Set(tables.map(({ table_name }) => table_name));
  }

  return {
    async list({ user }) {
      authorize(user);
      const own = user.rol !== 'admin';
      const result = await rows(pool, `SELECT i.id, i.nombre, i.estado, i.creado_en,
        COUNT(p.id) AS total, COALESCE(SUM(p.cantidad IS NOT NULL), 0) AS contados
        FROM inventarios i JOIN inventario_partidas p ON p.inventario_id = i.id
        ${own ? 'JOIN inventario_asignaciones a ON a.inventario_id = p.inventario_id AND a.letra = p.letra AND a.usuario_id = ?' : ''}
        GROUP BY i.id, i.nombre, i.estado, i.creado_en ORDER BY i.id DESC`, own ? [user.id] : []);
      return result.map((row) => ({ ...row, ...numberFields(row, ['id', 'total', 'contados']) }));
    },

    async create({ nombre, user }) {
      authorize(user, true);
      const name = text(nombre, 120, 'Nombre', true);
      return transaction(async (connection) => {
        const result = await rows(connection, 'INSERT INTO inventarios (nombre, creado_por, creado_en) VALUES (?, ?, CURRENT_TIMESTAMP(3))', [name, user.id]);
        const snapshot = await rows(connection, `INSERT INTO inventario_partidas
          (inventario_id, letra, clave_sicar, codigo_barras, descripcion, existencia)
          SELECT ?, COALESCE(NULLIF(UPPER(LEFT(TRIM(descripcion), 1)), ''), '#'), clave_sicar,
            codigo_barras, COALESCE(descripcion, ''), COALESCE(existencia, 0) FROM cat_productos`, [result.insertId]);
        if (!snapshot.affectedRows) fail('El catálogo no tiene productos para inventariar.', 409);
        return { id: Number(result.insertId) };
      });
    },

    async syncCatalog({ id, user }) {
      authorize(user, true);
      const inventoryId = positiveId(id);
      return transaction(async (connection) => {
        await lockInventory(connection, inventoryId, true);
        const inserted = await rows(connection, syncMissingProductsSql, [inventoryId, inventoryId]);
        const agregados = Number(inserted?.affectedRows || 0);
        if (agregados > 0) {
          await rows(connection, reopenAssignmentsWithUncountedSql, [inventoryId]);
        }
        return { id: inventoryId, agregados };
      });
    },

    async summary({ id, user }) {
      authorize(user);
      const inventoryId = positiveId(id);
      const own = user.rol !== 'admin';
      const [inventory] = await rows(pool, `SELECT i.id, i.nombre, i.estado,
        EXISTS (SELECT 1 FROM inventario_foto_permisos fp WHERE fp.usuario_id = ? AND fp.permitido = 1) AS puede_subir_fotos
        FROM inventarios i WHERE i.id = ?
        ${own ? 'AND EXISTS (SELECT 1 FROM inventario_asignaciones a WHERE a.inventario_id = i.id AND a.usuario_id = ?)' : ''}`, own ? [user.id, inventoryId, user.id] : [user.id, inventoryId]);
      if (!inventory) fail('La jornada no existe o no tienes letras asignadas.', 404);
      const open = inventory.estado === 'abierto';
      const stock = liveStock(open);
      const letters = await rows(pool, `SELECT p.letra, COUNT(p.id) AS total, SUM(p.cantidad IS NOT NULL) AS contados,
        SUM(p.reconteo_pendiente <> 0) AS reconteos,
        ${own ? '' : `SUM(p.cantidad IS NOT NULL AND p.cantidad <> ${stock}) AS diferencias,
          SUM(${approvedItem} AND p.cantidad IS NOT NULL AND p.reconteo_pendiente = 0) AS aprobados,
          SUM(${approvedItem} AND p.cantidad IS NOT NULL AND p.reconteo_pendiente = 0 AND (p.exportado_version IS NULL OR p.exportado_version <> p.version)) AS nuevos,`}
        a.id AS asignacion_id, a.usuario_id, u.nombre AS empleado, a.estado, a.nota_revision
        FROM inventario_partidas p LEFT JOIN inventario_asignaciones a ON a.inventario_id = p.inventario_id AND a.letra = p.letra
        LEFT JOIN usuarios u ON u.id = a.usuario_id${!own && open ? ` ${catalogJoin}` : ''} WHERE p.inventario_id = ? ${own ? 'AND a.usuario_id = ?' : ''}
        GROUP BY p.letra, a.id, a.usuario_id, u.nombre, a.estado, a.nota_revision
        ORDER BY ${own ? "a.estado <> 'pendiente', reconteos DESC, SUM(p.cantidad IS NULL) DESC, a.id" : 'p.letra'}`, own ? [inventoryId, user.id] : [inventoryId]);
      const employees = own ? [] : await rows(pool, `SELECT u.id, u.nombre, u.usuario,
        EXISTS (SELECT 1 FROM inventario_foto_permisos fp WHERE fp.usuario_id = u.id AND fp.permitido = 1) AS puede_subir_fotos FROM usuarios u
        WHERE u.activo = 1 AND u.rol = 'empleado' AND EXISTS (SELECT 1 FROM usuario_permisos up
        WHERE up.usuario_id = u.id AND up.modulo = 'inventario' AND up.permitido = 1) ORDER BY u.nombre, u.id`);
      return { inventario: { ...inventory, id: Number(inventory.id) }, letras: letters.map(assignmentFields),
        puede_subir_fotos: user.rol === 'admin' || Boolean(Number(inventory.puede_subir_fotos)),
        exportacion: own ? undefined : { total: letters.reduce((sum, row) => sum + Number(row.aprobados || 0), 0), nuevos: letters.reduce((sum, row) => sum + Number(row.nuevos || 0), 0) },
        empleados: employees.map((row) => ({ ...row, id: Number(row.id), puede_subir_fotos: Boolean(Number(row.puede_subir_fotos)) })) };
    },

    async assign({ id, usuarioId, letras, user }) {
      authorize(user, true);
      const inventoryId = positiveId(id);
      const employeeId = positiveId(usuarioId);
      if (!Array.isArray(letras) || !letras.length || letras.length > 100 || letras.some((letter) => typeof letter !== 'string' || !letter.trim() || Array.from(letter).length > 4)) fail('Selecciona entre una y cien letras válidas.');
      const letters = [...new Set(letras)].sort();
      return transaction(async (connection) => {
        await lockInventory(connection, inventoryId);
        const [employee] = await rows(connection, `SELECT u.id FROM usuarios u WHERE u.id = ? AND u.activo = 1 AND u.rol = 'empleado'
          AND EXISTS (SELECT 1 FROM usuario_permisos up WHERE up.usuario_id = u.id AND up.modulo = 'inventario' AND up.permitido = 1)`, [employeeId]);
        if (!employee) fail('Selecciona un empleado activo con permiso de Inventario físico.');
        for (const letter of letters) {
          const [exists] = await rows(connection, 'SELECT id FROM inventario_partidas WHERE inventario_id = ? AND letra = ? LIMIT 1', [inventoryId, letter]);
          if (!exists) fail('Una de las letras no pertenece a esta jornada.');
          const [assignment] = await rows(connection, 'SELECT * FROM inventario_asignaciones WHERE inventario_id = ? AND letra = ? FOR UPDATE', [inventoryId, letter]);
          if (assignment && assignment.estado !== 'pendiente') fail('Devuelve las letras enviadas o aprobadas antes de reasignarlas.', 409);
          await rows(connection, `INSERT INTO inventario_asignaciones (inventario_id, letra, usuario_id) VALUES (?, ?, ?)
            ON DUPLICATE KEY UPDATE usuario_id = VALUES(usuario_id)`, [inventoryId, letter, employeeId]);
        }
        return { asignadas: letters.length };
      });
    },

    async products({ id, search = '', estado = 'todos', limit = 25, offset = 0, orden = 'estado', user }) {
      authorize(user);
      const assignmentId = positiveId(id);
      const term = text(search, 160, 'Búsqueda');
      if (!['todos', 'pendientes', 'contados', 'diferencias', 'reconteo'].includes(estado)) fail('Filtro de estado inválido.');
      if (!['estado', 'id'].includes(orden)) fail('Orden de productos inválido.');
      if (estado === 'diferencias' && user.rol !== 'admin') fail('Acceso denegado.', 403);
      const pageLimit = Number(limit);
      const pageOffset = Number(offset);
      if (!/^\d+$/.test(String(limit)) || !Number.isInteger(pageLimit) || pageLimit < 1 || pageLimit > 500 ||
          !/^\d+$/.test(String(offset)) || !Number.isInteger(pageOffset) || pageOffset > 1000000) fail('Paginación fuera de rango.');
      const [assignment] = await rows(pool, `SELECT a.*, i.nombre AS inventario_nombre, i.estado AS inventario_estado, u.nombre AS empleado,
        EXISTS (SELECT 1 FROM inventario_foto_permisos fp WHERE fp.usuario_id = ? AND fp.permitido = 1) AS puede_subir_fotos,
        (SELECT COUNT(*) FROM inventario_partidas p WHERE p.inventario_id = a.inventario_id AND p.letra = a.letra) AS total,
        (SELECT COUNT(*) FROM inventario_partidas p WHERE p.inventario_id = a.inventario_id AND p.letra = a.letra AND p.cantidad IS NOT NULL) AS contados,
        (SELECT COUNT(*) FROM inventario_partidas p WHERE p.inventario_id = a.inventario_id AND p.letra = a.letra AND p.reconteo_pendiente <> 0) AS reconteos
        FROM inventario_asignaciones a JOIN inventarios i ON i.id = a.inventario_id LEFT JOIN usuarios u ON u.id = a.usuario_id WHERE a.id = ?`, [user.id, assignmentId]);
      if (!assignment) fail('La asignación no existe.', 404);
      assertOwner(assignment, user);
      const filters = ['p.inventario_id = ?', 'p.letra = ?'];
      const parameters = [assignment.inventario_id, assignment.letra];
      const strippedDigits = /^\d+$/.test(term) ? term.replace(/^0+(?=\d)/, '') : '';
      if (term) {
        if (strippedDigits && strippedDigits !== term) {
          filters.push("(p.descripcion LIKE ? OR p.clave_sicar LIKE ? OR p.codigo_barras LIKE ? OR TRIM(LEADING '0' FROM p.clave_sicar) = ? OR TRIM(LEADING '0' FROM p.codigo_barras) = ?)");
          parameters.push(`%${term}%`, `%${term}%`, `%${term}%`, strippedDigits, strippedDigits);
        } else {
          filters.push('(p.descripcion LIKE ? OR p.clave_sicar LIKE ? OR p.codigo_barras LIKE ?)');
          parameters.push(`%${term}%`, `%${term}%`, `%${term}%`);
        }
      }
      const open = assignment.inventario_estado === 'abierto';
      const stock = liveStock(open);
      const joinCatalog = user.rol === 'admin' && open ? ` ${catalogJoin}` : '';
      const adminVerJoins = user.rol === 'admin'
        ? ' LEFT JOIN inventario_asignaciones a ON a.id = ? LEFT JOIN usuarios uv ON uv.id = p.validado_por LEFT JOIN usuarios uz ON uz.id = p.cero_completado_por LEFT JOIN usuarios ur ON ur.id = a.revisado_por'
        : '';
      if (estado === 'pendientes') filters.push('p.cantidad IS NULL');
      if (estado === 'contados') filters.push('p.cantidad IS NOT NULL');
      if (estado === 'diferencias') filters.push(`p.cantidad IS NOT NULL AND p.cantidad <> ${stock}`);
      if (estado === 'reconteo') filters.push('p.reconteo_pendiente = 1');
      const where = filters.join(' AND ');
      const [count] = await rows(pool, `SELECT COUNT(*) AS total FROM inventario_partidas p${estado === 'diferencias' ? joinCatalog : ''} WHERE ${where}`, parameters);
      const expected = user.rol === 'admin'
        ? `, ${stock} AS existencia, p.cantidad - ${stock} AS diferencia, ${verifiedAtSql} AS verificado_en, ${verifiedBySql} AS verificado_por`
        : '';
      const orderParams = [];
      let searchOrder = '';
      if (term) {
        const codeNoZero = strippedDigits || term;
        searchOrder = `CASE
          WHEN p.codigo_barras = ? OR p.clave_sicar = ? THEN 0
          WHEN TRIM(LEADING '0' FROM COALESCE(p.codigo_barras, '')) = ? OR TRIM(LEADING '0' FROM p.clave_sicar) = ? THEN 1
          WHEN p.codigo_barras LIKE ? OR p.clave_sicar LIKE ? THEN 2
          WHEN p.codigo_barras LIKE ? OR p.clave_sicar LIKE ? THEN 3
          WHEN p.descripcion LIKE ? THEN 4
          ELSE 5
        END, `;
        orderParams.push(term, term, codeNoZero, codeNoZero, `${term}%`, `${term}%`, `%${term}%`, `%${term}%`, `${term}%`);
      }
      const selectParams = [
        ...(user.rol === 'admin' ? [assignmentId] : []),
        ...parameters,
        ...orderParams,
        pageLimit,
        pageOffset,
      ];
      const products = await rows(pool, `SELECT p.id, p.clave_sicar, p.codigo_barras, p.descripcion, p.cantidad, p.observacion, p.version,
        p.reconteo_pendiente, p.reconteo_nota, p.contado_en, p.validado_por, p.cero_completado_por,
        COALESCE((SELECT m.cantidad_nueva FROM inventario_movimientos m WHERE m.partida_id = p.id AND m.tipo = 'conteo'
          AND m.deshecho = 0 AND m.cantidad_nueva IS NOT NULL ORDER BY m.id LIMIT 1), p.cantidad) AS cantidad_inicial${expected},
        f.id AS foto_id, f.mime AS foto_mime, f.bytes AS foto_bytes, f.creado_en AS foto_creado_en
        FROM inventario_partidas p${joinCatalog}${adminVerJoins} LEFT JOIN inventario_fotografias f ON f.id = (SELECT MAX(fi.id) FROM inventario_fotografias fi WHERE fi.clave_sicar = p.clave_sicar)
        WHERE ${where} ORDER BY ${searchOrder}${orden === 'id' ? 'p.id' : 'p.reconteo_pendiente DESC, p.cantidad IS NOT NULL, p.contado_en, p.id'} LIMIT ? OFFSET ?`, selectParams);
      return {
        asignacion: assignmentFields(assignment), total: Number(count.total), puede_subir_fotos: user.rol === 'admin' || Boolean(Number(assignment.puede_subir_fotos)),
        productos: products.map((row) => {
          const validated = countValidated(row, assignment.estado);
          const product = { id: Number(row.id), clave_sicar: row.clave_sicar, codigo_barras: row.codigo_barras, descripcion: row.descripcion,
            cantidad: row.cantidad === null ? null : Number(row.cantidad), observacion: row.observacion, version: Number(row.version),
            ...numberFields(row, ['cantidad_inicial']), contado_en: serializeTimestamp(row.contado_en),
            reconteo_pendiente: Number(row.reconteo_pendiente || 0), reconteo_nota: row.reconteo_nota ?? null, foto: photoFields(row) };
          return user.rol === 'admin'
            ? {
                ...product,
                validado: validated,
                cero_completado: validated && Number(row.cantidad) === 0,
                verificado_en: validated ? serializeTimestamp(row.verificado_en) : null,
                verificado_por: validated ? (row.verificado_por ?? null) : null,
                ...numberFields(row, ['existencia', 'diferencia']),
              }
            : product;
        }),
      };
    },

    async save({ id, cantidad, observacion = '', version, operacionId, user }) {
      authorize(user);
      const itemId = positiveId(id);
      const quantity = physicalQuantity(cantidad);
      const note = text(observacion, 1000, 'Observación');
      countVersion(version);
      const operation = operationId(operacionId);
      const hash = createHash('sha256').update(JSON.stringify([itemId, quantity, note, version])).digest('hex');
      return transaction(async (connection) => {
        const { assignment, item, inventory } = await lockItem(connection, itemId, !operation);
        assertOwner(assignment, user);
        if (operation) {
          const [previous] = await rows(connection, 'SELECT partida_id, huella, respuesta FROM inventario_operaciones WHERE usuario_id = ? AND operacion_id = ? FOR UPDATE', [user.id, operation]);
          if (previous) {
            if (Number(previous.partida_id) !== itemId || previous.huella !== hash) fail('El identificador de guardado ya se utilizó para otro cambio.', 409);
            const { diferencia_sistema: _ignored, ...stored } = JSON.parse(previous.respuesta);
            return stored;
          }
          if (inventory.estado !== 'abierto') fail('Esta jornada de inventario está cerrada.', 409);
        }
        assertEditable(assignment, user);
        if (Number(item.version) !== version) fail('Este producto cambió desde otra pantalla. Actualiza antes de volver a guardar.', 409);
        const nextVersion = version + 1;
        const validatedBy = user.rol === 'admin' ? user.id : null;
        await rows(connection, `UPDATE inventario_partidas SET cantidad = ?, observacion = ?, version = ?, contado_por = ?,
          contado_en = CURRENT_TIMESTAMP(3), reconteo_pendiente = 0, reconteo_nota = NULL, validado_por = ?, cero_completado_por = NULL WHERE id = ?`, [quantity, note, nextVersion, user.id, validatedBy, itemId]);
        const movement = await recordMovement(connection, item, { user, quantity, note, version: nextVersion });
        await invalidateApproval(connection, assignment);
        const result = { id: itemId, cantidad: quantity, observacion: note, version: nextVersion, movimientoId: Number(movement.insertId),
          reconteo_pendiente: 0, reconteo_nota: null, cero_completado: user.rol === 'admin' && quantity === 0,
          ...(user.rol === 'admin' ? { validado: true } : {}) };
        if (operation) await rows(connection, 'INSERT INTO inventario_operaciones (usuario_id, operacion_id, partida_id, huella, respuesta) VALUES (?, ?, ?, ?, ?)', [user.id, operation, itemId, hash, JSON.stringify(result)]);
        return result;
      });
    },

    async undo({ id, user }) {
      authorize(user);
      const movementId = positiveId(id);
      return transaction(async (connection) => {
        const [identity] = await rows(connection, 'SELECT partida_id FROM inventario_movimientos WHERE id = ?', [movementId]);
        if (!identity) fail('El cambio no existe.', 404);
        const { assignment, item } = await lockItem(connection, identity.partida_id);
        assertEditable(assignment, user);
        const [movement] = await rows(connection, 'SELECT * FROM inventario_movimientos WHERE id = ? FOR UPDATE', [movementId]);
        if (movement.tipo !== 'conteo') fail('Las solicitudes de reconteo no se pueden deshacer.', 409);
        if (Number(movement.usuario_id) !== Number(user.id)) fail('Sólo puedes deshacer tus propios cambios.', 403);
        if (movement.deshecho || Number(item.version) !== Number(movement.version_despues)) fail('El producto tiene un cambio posterior o ya fue deshecho. Actualiza la lista.', 409);
        const nextVersion = countVersion(Number(item.version)) + 1;
        const quantity = movement.cantidad_anterior === null ? null : Number(movement.cantidad_anterior);
        const recount = Number(movement.reconteo_anterior || 0);
        const recountNote = movement.reconteo_nota_anterior ?? null;
        const [previousCount] = quantity === null ? [] : await rows(connection, `SELECT usuario_id, creado_en FROM inventario_movimientos
          WHERE partida_id = ? AND id < ? AND tipo = 'conteo' AND deshecho = 0 AND cantidad_nueva IS NOT NULL
          ORDER BY id DESC LIMIT 1`, [item.id, movementId]);
        await rows(connection, `UPDATE inventario_partidas SET cantidad = ?, observacion = ?, version = ?, contado_por = ?,
          contado_en = ?, reconteo_pendiente = ?, reconteo_nota = ?, validado_por = NULL, cero_completado_por = NULL WHERE id = ?`,
        [quantity, movement.observacion_anterior, nextVersion, previousCount?.usuario_id ?? null, previousCount?.creado_en ?? null, recount, recountNote, item.id]);
        await rows(connection, 'UPDATE inventario_movimientos SET deshecho = 1 WHERE id = ?', [movementId]);
        await invalidateApproval(connection, assignment);
        return { id: Number(item.id), cantidad: quantity, observacion: movement.observacion_anterior, version: nextVersion, reconteo_pendiente: recount,
          reconteo_nota: recountNote, cero_completado: false };
      });
    },

    async submit({ id, user }) {
      authorize(user);
      const assignmentId = positiveId(id);
      return transaction(async (connection) => {
        const assignment = await lockAssignment(connection, assignmentId);
        assertPending(assignment, user);
        await progress(connection, assignment);
        await rows(connection, "UPDATE inventario_asignaciones SET estado = 'en_revision', enviado_en = CURRENT_TIMESTAMP(3) WHERE id = ?", [assignmentId]);
        return { id: assignmentId, estado: 'en_revision' };
      });
    },

    async review({ id, accion, nota = '', user }) {
      authorize(user, true);
      const assignmentId = positiveId(id);
      if (!['aprobar', 'devolver', 'reconteo'].includes(accion)) fail('Acción de revisión inválida.');
      const note = text(nota, 1000, 'Nota de revisión', accion !== 'aprobar');
      return transaction(async (connection) => {
        const assignment = await lockAssignment(connection, assignmentId);
        if (accion === 'reconteo') {
          const items = await rows(connection, 'SELECT * FROM inventario_partidas WHERE inventario_id = ? AND letra = ? ORDER BY id FOR UPDATE', [assignment.inventario_id, assignment.letra]);
          for (const item of items) await markRecount(connection, item, note, user);
          await returnForRecount(connection, assignmentId, note);
          return { id: assignmentId, estado: 'pendiente' };
        }
        if (assignment.estado !== 'en_revision' && !(accion === 'devolver' && assignment.estado === 'aprobada')) fail('La letra no está disponible para esta revisión.', 409);
        if (accion === 'aprobar') await progress(connection, assignment);
        const state = accion === 'aprobar' ? 'aprobada' : 'pendiente';
        await rows(connection, `UPDATE inventario_asignaciones SET estado = ?, nota_revision = ?, revisado_en = CURRENT_TIMESTAMP(3), revisado_por = ? WHERE id = ?`, [state, note, user.id, assignmentId]);
        return { id: assignmentId, estado: state };
      });
    },

    reviewVersion({ id, user }) {
      authorize(user, true);
      const inventoryId = positiveId(id);
      return {
        inventario_id: inventoryId,
        version: `${bootId}:${changeVersions.get(inventoryId) || 0}`,
      };
    },

    async reviewCounts({ id, user }) {
      authorize(user, true);
      const inventoryId = positiveId(id);
      const [inventory] = await rows(pool, 'SELECT id, estado FROM inventarios WHERE id = ?', [inventoryId]);
      if (!inventory) fail('La jornada de inventario no existe.', 404);
      const open = inventory.estado === 'abierto';
      const stock = liveStock(open);
      const movements = await rows(pool, `SELECT p.id, p.letra, p.clave_sicar, p.codigo_barras, p.descripcion, ${stock} AS existencia,
        p.cantidad, p.observacion, p.version, p.reconteo_pendiente, p.reconteo_nota, p.validado_por, p.cero_completado_por,
        a.id AS asignacion_id, a.estado AS estado_asignacion, m.usuario_id, u.nombre, u.usuario,
        m.cantidad_nueva AS cantidad_conteo, m.creado_en AS contado_en,
        ${verifiedAtSql} AS verificado_en, ${verifiedBySql} AS verificado_por
        FROM inventario_partidas p${open ? ` ${catalogJoin}` : ''} JOIN inventario_movimientos m ON m.partida_id = p.id
        LEFT JOIN inventario_asignaciones a ON a.inventario_id = p.inventario_id AND a.letra = p.letra
        LEFT JOIN usuarios u ON u.id = m.usuario_id
        LEFT JOIN usuarios uv ON uv.id = p.validado_por
        LEFT JOIN usuarios uz ON uz.id = p.cero_completado_por
        LEFT JOIN usuarios ur ON ur.id = a.revisado_por
        WHERE p.inventario_id = ? AND m.tipo = 'conteo' AND m.deshecho = 0 AND m.cantidad_nueva IS NOT NULL
        ORDER BY p.descripcion, p.id, m.id`, [inventoryId]);
      const users = new Map();
      const firstCounts = new Map();
      const activeCounters = new Map();
      for (const row of movements) {
        const userId = Number(row.usuario_id);
        const productId = Number(row.id);
        const count = Number(row.cantidad_conteo);
        if (!firstCounts.has(productId)) firstCounts.set(productId, count);
        if (!users.has(userId)) users.set(userId, { id: userId, nombre: row.nombre || row.usuario || `Usuario ${userId}`, usuario: row.usuario, productos: new Map() });

        const products = users.get(userId).productos;
        const currentQuantity = row.cantidad === null ? null : Number(row.cantidad);
        const expected = Number(row.existencia);
        const recount = Number(row.reconteo_pendiente || 0);
        if (currentQuantity !== null) activeCounters.set(productId, userId);
        if (!products.has(productId)) {
          const validated = countValidated(row, row.estado_asignacion);
          products.set(productId, {
            ...numberFields(row, ['id', 'asignacion_id', 'version']), letra: row.letra,
            descripcion: row.descripcion, clave_sicar: row.clave_sicar, codigo_barras: row.codigo_barras,
            cantidad_actual: currentQuantity, cantidad_inicial: firstCounts.get(productId), existencia: expected,
            diferencia: currentQuantity === null ? null : currentQuantity - expected,
            observacion: row.observacion || '',
            reconteo_pendiente: recount, reconteo_nota: row.reconteo_nota, estado_asignacion: row.estado_asignacion,
            validado: validated, cero_completado: validated && currentQuantity === 0,
            contado_en: serializeTimestamp(row.contado_en),
            verificado_en: validated ? serializeTimestamp(row.verificado_en) : null,
            verificado_por: validated ? (row.verificado_por ?? null) : null,
            conteos: [],
          });
        }
        const product = products.get(productId);
        product.cantidad = count;
        product.contado_en = serializeTimestamp(row.contado_en);
        product.conteos.push({ cantidad: count, contado_en: serializeTimestamp(row.contado_en) });
      }
      return { usuarios: [...users.values()].map(({ productos, ...person }) => ({
        ...person, total: productos.size, productos: [...productos.values()].map((product) => ({
          ...product, contado_por: activeCounters.get(product.id) ?? null,
        })),
      })).sort((a, b) => b.total - a.total || a.id - b.id) };
    },

    async validateCount({ id, version, user }) {
      authorize(user, true);
      const itemId = positiveId(id);
      countVersion(version);
      return transaction(async (connection) => {
        const { assignment, item } = await lockItem(connection, itemId);
        if (Number(item.version) !== version) fail('Este producto cambió desde otra pantalla. Actualiza antes de validar.', 409);
        if (item.cantidad === null || Number(item.reconteo_pendiente)) fail('El producto necesita un conteo vigente antes de validar.', 409);
        if (!countValidated(item, assignment.estado)) {
          await rows(connection, 'UPDATE inventario_partidas SET validado_por = ? WHERE id = ?', [user.id, itemId]);
          await recordMovement(connection, item, {
            user,
            quantity: Number(item.cantidad),
            note: item.observacion || '',
            version: item.version,
            tipo: 'validacion',
          });
        }
        return {
          id: itemId,
          version,
          validado: true,
          verificado_en: new Date().toISOString(),
          verificado_por: user.nombre || user.usuario || null,
        };
      });
    },

    async completeZeros({ id, user }) {
      authorize(user, true);
      const inventoryId = positiveId(id);
      return transaction(async (connection) => {
        await lockInventory(connection, inventoryId);
        await rows(connection, `INSERT INTO inventario_movimientos
          (partida_id, usuario_id, cantidad_anterior, cantidad_nueva, observacion_anterior, observacion_nueva,
           version_despues, tipo, reconteo_anterior, reconteo_nota_anterior, creado_en)
          SELECT p.id, ?, p.cantidad, p.cantidad, p.observacion, p.observacion,
           p.version, 'validacion', p.reconteo_pendiente, p.reconteo_nota, CURRENT_TIMESTAMP(3)
          FROM inventario_partidas p
          JOIN inventario_asignaciones a ON a.inventario_id = p.inventario_id AND a.letra = p.letra
          WHERE p.inventario_id = ? AND p.cantidad = 0 AND p.reconteo_pendiente = 0
            AND NOT ${approvedItem}`, [user.id, inventoryId]);
        const result = await rows(connection, `UPDATE inventario_partidas p
          JOIN inventario_asignaciones a ON a.inventario_id = p.inventario_id AND a.letra = p.letra
          SET p.cero_completado_por = ?
          WHERE p.inventario_id = ? AND p.cantidad = 0 AND p.reconteo_pendiente = 0
            AND NOT ${approvedItem}`, [user.id, inventoryId]);
        return { completados: result.affectedRows };
      });
    },

    async zeroProducts({ id, user }) {
      authorize(user, true);
      const inventoryId = positiveId(id);
      const [inventory] = await rows(pool, 'SELECT id, estado FROM inventarios WHERE id = ?', [inventoryId]);
      if (!inventory) fail('La jornada de inventario no existe.', 404);
      const tables = await availableWarehouseTables(pool);
      const inWarehouse = (table) => tables.has(table)
        ? `EXISTS (SELECT 1 FROM ${table} b WHERE b.clave_sicar = c.clave_sicar COLLATE utf8mb4_general_ci)`
        : '0';
      const products = await rows(pool, `SELECT p.id, p.version, p.clave_sicar, p.codigo_barras, p.descripcion, p.cantidad,
        p.existencia AS existencia_inventario, c.existencia, ${approvedItem} AS completo,
        EXISTS (SELECT 1 FROM inventario_partidas n WHERE n.inventario_id > p.inventario_id AND n.clave_sicar = p.clave_sicar) AS jornada_posterior,
        ${inWarehouse('bodega_inventario')} AS en_bodega, ${inWarehouse('bodega_movimientos')} AS historial_bodega
        FROM inventario_partidas p JOIN inventario_asignaciones a ON a.inventario_id = p.inventario_id AND a.letra = p.letra
        JOIN cat_productos c ON c.clave_sicar = p.clave_sicar COLLATE utf8mb4_general_ci
        WHERE p.inventario_id = ? AND p.cantidad = 0 AND p.reconteo_pendiente = 0 ORDER BY p.id`, [inventoryId]);
      return {
        inventario: { id: Number(inventory.id), estado: inventory.estado },
        productos: products.map((row) => {
          const completo = Boolean(Number(row.completo));
          const motivo = zeroRemovalReason({ ...row, completo });
          return { ...numberFields(row, ['id', 'version', 'existencia', 'existencia_inventario', 'cantidad']),
            clave_sicar: row.clave_sicar, codigo_barras: row.codigo_barras, descripcion: row.descripcion,
            completo, puede_eliminar: motivo === null, motivo };
        }),
      };
    },

    async deleteZeroProduct({ id, partidaId, user }) {
      authorize(user, true);
      const inventoryId = positiveId(id);
      const itemId = positiveId(partidaId);
      return transaction(async (connection) => {
        const { assignment, item } = await lockItem(connection, itemId, false);
        if (Number(item.inventario_id) !== inventoryId) fail('El producto no existe en esta jornada.', 404);
        if (item.cantidad === null || Number(item.cantidad) !== 0 || Number(item.reconteo_pendiente)) fail('El conteo actual debe estar en cero.', 409);
        const [catalog] = await rows(connection, 'SELECT clave_sicar, existencia FROM cat_productos WHERE clave_sicar = ? FOR UPDATE', [item.clave_sicar]);
        if (!catalog) fail('El producto ya no está en el catálogo local.', 404);
        const [newer] = await rows(connection, 'SELECT id FROM inventario_partidas WHERE inventario_id > ? AND clave_sicar = ? LIMIT 1 FOR UPDATE', [inventoryId, item.clave_sicar]);
        const tables = await availableWarehouseTables(connection);
        const [warehouse] = tables.has('bodega_inventario')
          ? await rows(connection, 'SELECT clave_sicar FROM bodega_inventario WHERE clave_sicar = ? LIMIT 1 FOR UPDATE', [catalog.clave_sicar]) : [];
        const [history] = tables.has('bodega_movimientos')
          ? await rows(connection, 'SELECT clave_sicar FROM bodega_movimientos WHERE clave_sicar = ? LIMIT 1 FOR UPDATE', [catalog.clave_sicar]) : [];
        const reason = zeroRemovalReason({ completo: countValidated(item, assignment.estado),
          existencia: catalog.existencia, jornada_posterior: Boolean(newer), en_bodega: Boolean(warehouse), historial_bodega: Boolean(history) });
        if (reason) fail(reason, 409);
        await rows(connection, 'DELETE FROM cat_productos WHERE clave_sicar = ? AND existencia = 0', [catalog.clave_sicar]);
        await recordMovement(connection, item, { user, quantity: 0, note: item.observacion, version: item.version, tipo: 'eliminacion_catalogo' });
        return { id: itemId };
      });
    },

    async recount({ id, nota = '', version, user }) {
      authorize(user, true);
      const itemId = positiveId(id);
      const note = text(nota, 1000, 'Motivo del reconteo') || 'Vuelve a contar este producto.';
      countVersion(version);
      return transaction(async (connection) => {
        const { assignment, item } = await lockItem(connection, itemId);
        if (Number(item.version) !== version) fail('Este producto cambió desde otra pantalla. Actualiza antes de solicitar reconteo.', 409);
        const result = await markRecount(connection, item, note, user);
        await returnForRecount(connection, assignment.id, note);
        return result;
      });
    },

    async reopen({ id, user }) {
      authorize(user, true);
      const inventoryId = positiveId(id);
      return transaction(async (connection) => {
        const inventory = await lockInventory(connection, inventoryId, false);
        if (inventory.estado !== 'cerrado') fail('La jornada ya está abierta.', 409);
        await rows(connection, "UPDATE inventarios SET estado = 'abierto', cerrado_en = NULL WHERE id = ?", [inventoryId]);
        return { id: inventoryId, estado: 'abierto' };
      });
    },

    async previewExport({ id, tipo = 'total', user }) {
      authorize(user, true);
      const inventoryId = positiveId(id);
      if (!['nuevo', 'total'].includes(tipo)) fail('Tipo de descarga inválido.');
      const [inventory] = await rows(pool, 'SELECT id, nombre, estado FROM inventarios WHERE id = ?', [inventoryId]);
      if (!inventory) fail('La jornada de inventario no existe.', 404);
      const open = inventory.estado === 'abierto';
      const stock = liveStock(open);
      const products = await rows(pool, `SELECT p.id, p.clave_sicar, p.codigo_barras, p.descripcion, ${stock} AS existencia,
        p.cantidad, p.cantidad - ${stock} AS diferencia, ${countedBySql} AS empleado, p.observacion, p.letra,
        p.version, p.exportado_version, p.validado_por, p.cero_completado_por,
        p.contado_en, ${verifiedAtSql} AS verificado_en, ${verifiedBySql} AS verificado_por
        FROM inventario_partidas p${open ? ` ${catalogJoin}` : ''} JOIN inventario_asignaciones a ON a.inventario_id = p.inventario_id AND a.letra = p.letra
        ${exportUserJoins}
        WHERE p.inventario_id = ? AND ${approvedItem} AND p.cantidad IS NOT NULL AND p.reconteo_pendiente = 0
        ${tipo === 'nuevo' ? 'AND (p.exportado_version IS NULL OR p.exportado_version <> p.version)' : ''}
        ORDER BY p.letra, p.descripcion, p.id`, [inventoryId]);
      const items = products.map((row) => {
        const origen = approvalOrigin(row);
        const descargado = row.exportado_version !== null && Number(row.exportado_version) === Number(row.version);
        return {
          ...numberFields(row, ['id', 'version', 'existencia', 'cantidad', 'diferencia']),
          clave_sicar: row.clave_sicar,
          codigo_barras: row.codigo_barras,
          descripcion: row.descripcion,
          empleado: row.empleado,
          observacion: row.observacion,
          letra: row.letra,
          origen,
          descargado,
          contado_en: serializeTimestamp(row.contado_en),
          verificado_en: serializeTimestamp(row.verificado_en),
          verificado_por: row.verificado_por ?? null,
        };
      });
      const resumen = {
        total: items.length,
        validados: items.filter((item) => item.origen === 'validado').length,
        ceros: items.filter((item) => item.origen === 'cero_completado').length,
        letras_aprobadas: items.filter((item) => item.origen === 'letra_aprobada').length,
      };
      return { inventario: { ...inventory, id: Number(inventory.id) }, tipo, resumen, productos: items };
    },

    async exportRows({ id, tipo = 'total', user }) {
      authorize(user, true);
      const inventoryId = positiveId(id);
      if (!['nuevo', 'total'].includes(tipo)) fail('Tipo de descarga inválido.');
      return transaction(async (connection) => {
        const [inventory] = await rows(connection, `SELECT id, nombre, estado FROM inventarios WHERE id = ?${tipo === 'nuevo' ? ' FOR UPDATE' : ''}`, [inventoryId]);
        if (!inventory) fail('La jornada de inventario no existe.', 404);
        const open = inventory.estado === 'abierto';
        const stock = liveStock(open);
        const products = await rows(connection, `SELECT p.id, p.clave_sicar, p.codigo_barras, p.descripcion, ${stock} AS existencia,
          p.cantidad, p.cantidad - ${stock} AS diferencia, ${countedBySql} AS empleado, p.observacion, p.letra, p.version,
          p.validado_por, p.cero_completado_por, p.contado_en, ${verifiedAtSql} AS verificado_en, ${verifiedBySql} AS verificado_por
          FROM inventario_partidas p${open ? ` ${catalogJoin}` : ''} JOIN inventario_asignaciones a ON a.inventario_id = p.inventario_id AND a.letra = p.letra
          ${exportUserJoins}
          WHERE p.inventario_id = ? AND ${approvedItem} AND p.cantidad IS NOT NULL AND p.reconteo_pendiente = 0
          ${tipo === 'nuevo' ? 'AND (p.exportado_version IS NULL OR p.exportado_version <> p.version)' : ''}
          ORDER BY p.letra, p.descripcion, p.id`, [inventoryId]);
        if (!products.length) fail('Todavía no hay productos aprobados para exportar.', 409);
        let batchId = null;
        if (tipo === 'nuevo') {
          noteInventory(connection, inventoryId);
          await rows(connection, `UPDATE inventario_partidas SET exportado_version = version WHERE inventario_id = ?
            AND id IN (${products.map(() => '?').join(',')})`, [inventoryId, ...products.map((product) => product.id)]);
          batchId = randomUUID();
          for (let offset = 0; offset < products.length; offset += BATCH_HISTORY_CHUNK) {
            const slice = products.slice(offset, offset + BATCH_HISTORY_CHUNK);
            const placeholders = slice.map(() => "(?, ?, ?, ?, ?, ?, ?, 'descarga_lote', 0, NULL, CURRENT_TIMESTAMP(3))").join(', ');
            const params = [];
            for (const row of slice) {
              const meta = JSON.stringify({
                lote: batchId,
                origen: approvalOrigin(row),
                contado_en: serializeTimestamp(row.contado_en),
                verificado_en: serializeTimestamp(row.verificado_en),
                verificado_por: row.verificado_por ? String(row.verificado_por).slice(0, 120) : null,
                empleado: row.empleado ? String(row.empleado).slice(0, 120) : null,
              });
              params.push(
                Number(row.id),
                user.id,
                Number(row.existencia),
                Number(row.cantidad),
                batchId,
                meta,
                Number(row.version ?? 0),
              );
            }
            await rows(connection, `INSERT INTO inventario_movimientos
              (partida_id, usuario_id, cantidad_anterior, cantidad_nueva, observacion_anterior, observacion_nueva,
               version_despues, tipo, reconteo_anterior, reconteo_nota_anterior, creado_en)
              VALUES ${placeholders}`, params);
          }
        }
        return {
          inventario: { ...inventory, id: Number(inventory.id) },
          ...(batchId ? { lote_id: batchId } : {}),
          productos: products.map((row) => ({ ...row, ...numberFields(row, ['id', 'existencia', 'cantidad', 'diferencia']) })),
        };
      });
    },

    async exportHistory({ id, user }) {
      authorize(user, true);
      const inventoryId = positiveId(id);
      const [inventory] = await rows(pool, 'SELECT id, nombre, estado FROM inventarios WHERE id = ?', [inventoryId]);
      if (!inventory) fail('La jornada de inventario no existe.', 404);
      const records = await rows(pool, `SELECT m.id AS movimiento_id, m.partida_id, m.cantidad_anterior, m.cantidad_nueva,
        m.observacion_anterior, m.observacion_nueva, m.version_despues, m.creado_en AS descargado_en,
        ud.nombre AS descargado_por, p.clave_sicar, p.codigo_barras, p.descripcion, p.letra, p.observacion,
        p.contado_en, ${countedBySql} AS empleado, ${verifiedAtSql} AS verificado_en, ${verifiedBySql} AS verificado_por,
        p.validado_por, p.cero_completado_por
        FROM inventario_movimientos m
        JOIN inventario_partidas p ON p.id = m.partida_id
        LEFT JOIN inventario_asignaciones a ON a.inventario_id = p.inventario_id AND a.letra = p.letra
        LEFT JOIN usuarios ud ON ud.id = m.usuario_id
        ${exportUserJoins}
        WHERE p.inventario_id = ? AND m.tipo = 'descarga_lote' AND m.deshecho = 0
        ORDER BY m.creado_en ASC, m.id ASC`, [inventoryId]);
      const batches = new Map();
      for (const row of records) {
        const meta = parseBatchMeta(row.observacion_nueva);
        const batchId = String(meta.lote || row.observacion_anterior || `lote-${row.movimiento_id}`);
        if (!batches.has(batchId)) {
          batches.set(batchId, {
            lote_id: batchId,
            descargado_en: serializeTimestamp(row.descargado_en),
            descargado_por: row.descargado_por || 'Administrador',
            letrasSet: new Set(),
            productos: [],
          });
        }
        const batch = batches.get(batchId);
        if (row.letra) batch.letrasSet.add(row.letra);
        const cantidad = Number(row.cantidad_nueva ?? 0);
        const existencia = Number(row.cantidad_anterior ?? 0);
        batch.productos.push({
          id: Number(row.partida_id),
          version: Number(row.version_despues ?? 0),
          clave_sicar: row.clave_sicar,
          codigo_barras: row.codigo_barras,
          descripcion: row.descripcion,
          letra: row.letra,
          observacion: row.observacion || '',
          cantidad,
          existencia,
          diferencia: Math.round((cantidad - existencia) * 100) / 100,
          empleado: meta.empleado ?? row.empleado ?? null,
          origen: meta.origen || approvalOrigin(row),
          contado_en: meta.contado_en ?? serializeTimestamp(row.contado_en),
          verificado_en: meta.verificado_en ?? serializeTimestamp(row.verificado_en),
          verificado_por: meta.verificado_por ?? row.verificado_por ?? null,
        });
      }
      const list = [...batches.values()].map((batch, index) => ({
        lote_id: batch.lote_id,
        numero: index + 1,
        descargado_en: batch.descargado_en,
        descargado_por: batch.descargado_por,
        total: batch.productos.length,
        letras: [...batch.letrasSet].sort((left, right) => left.localeCompare(right, 'es-MX')),
        productos: batch.productos.sort((left, right) =>
          String(left.letra || '').localeCompare(String(right.letra || ''), 'es-MX') ||
          String(left.descripcion || '').localeCompare(String(right.descripcion || ''), 'es-MX', { sensitivity: 'base', numeric: true }) ||
          left.id - right.id),
      })).reverse();
      return { inventario: { ...inventory, id: Number(inventory.id) }, lotes: list };
    },

    async exportBatchRows({ id, loteId, user }) {
      authorize(user, true);
      const inventoryId = positiveId(id);
      const batchId = operationId(loteId);
      if (!batchId) fail('Identificador de lote inválido.');
      const [inventory] = await rows(pool, 'SELECT id, nombre, estado FROM inventarios WHERE id = ?', [inventoryId]);
      if (!inventory) fail('La jornada de inventario no existe.', 404);
      const records = await rows(pool, `SELECT m.partida_id AS id, m.cantidad_anterior AS existencia, m.cantidad_nueva AS cantidad,
        m.observacion_nueva, p.clave_sicar, p.codigo_barras, p.descripcion, p.letra, p.observacion, ${countedBySql} AS empleado
        FROM inventario_movimientos m
        JOIN inventario_partidas p ON p.id = m.partida_id
        LEFT JOIN inventario_asignaciones a ON a.inventario_id = p.inventario_id AND a.letra = p.letra
        LEFT JOIN usuarios u ON u.id = a.usuario_id
        LEFT JOIN usuarios uc ON uc.id = p.contado_por
        WHERE p.inventario_id = ? AND m.tipo = 'descarga_lote' AND m.deshecho = 0 AND m.observacion_anterior = ?
        ORDER BY p.letra, p.descripcion, p.id`, [inventoryId, batchId]);
      if (!records.length) fail('El lote de descarga no existe.', 404);
      return {
        inventario: { ...inventory, id: Number(inventory.id) },
        lote_id: batchId,
        productos: records.map((row) => {
          const meta = parseBatchMeta(row.observacion_nueva);
          const cantidad = Number(row.cantidad);
          const existencia = Number(row.existencia);
          return {
            id: Number(row.id),
            clave_sicar: row.clave_sicar,
            codigo_barras: row.codigo_barras,
            descripcion: row.descripcion,
            letra: row.letra,
            observacion: row.observacion || '',
            empleado: meta.empleado ?? row.empleado ?? '',
            cantidad,
            existencia,
            diferencia: Math.round((cantidad - existencia) * 100) / 100,
          };
        }),
      };
    },

    async photoPermissions({ user }) {
      authorize(user, true);
      const employees = await rows(pool, `SELECT u.id, u.nombre, u.usuario, COALESCE(fp.permitido, 0) AS puede_subir_fotos
        FROM usuarios u LEFT JOIN inventario_foto_permisos fp ON fp.usuario_id = u.id
        WHERE u.activo = 1 AND u.rol = 'empleado' AND EXISTS (SELECT 1 FROM usuario_permisos up
          WHERE up.usuario_id = u.id AND up.modulo = 'inventario' AND up.permitido = 1) ORDER BY u.nombre, u.id`);
      return employees.map((row) => ({ ...row, id: Number(row.id), puede_subir_fotos: Boolean(Number(row.puede_subir_fotos)) }));
    },

    async setPhotoPermission({ usuarioId, permitido, user }) {
      authorize(user, true);
      const employeeId = positiveId(usuarioId);
      if (typeof permitido !== 'boolean') fail('El permiso de fotografías debe ser verdadero o falso.');
      return transaction(async (connection) => {
        const [employee] = await rows(connection, `SELECT id FROM usuarios WHERE id = ? AND rol = 'empleado' AND activo = 1
          AND EXISTS (SELECT 1 FROM usuario_permisos up WHERE up.usuario_id = usuarios.id AND up.modulo = 'inventario' AND up.permitido = 1) FOR UPDATE`, [employeeId]);
        if (!employee) fail('Selecciona un empleado activo con permiso de Inventario físico.');
        await rows(connection, `INSERT INTO inventario_foto_permisos (usuario_id, permitido, actualizado_por) VALUES (?, ?, ?)
          ON DUPLICATE KEY UPDATE permitido = VALUES(permitido), actualizado_por = VALUES(actualizado_por), actualizado_en = CURRENT_TIMESTAMP(3)`, [employeeId, Number(permitido), user.id]);
        return { usuarioId: employeeId, permitido };
      });
    },

    async savePhoto({ id, file, operacionId, user }) {
      authorize(user);
      const itemId = positiveId(id);
      const operation = operationId(operacionId);
      const photo = validateProductPhoto(file);
      const hash = createHash('sha256').update(photo.buffer).digest('hex');
      return transaction(async (connection) => {
        const { assignment, item, inventory } = await lockItem(connection, itemId, false);
        assertOwner(assignment, user);
        if (user.rol !== 'admin') {
          const [permission] = await rows(connection, 'SELECT permitido FROM inventario_foto_permisos WHERE usuario_id = ? AND permitido = 1 FOR UPDATE', [user.id]);
          if (!permission) fail('Tu cuenta no tiene permiso para subir fotografías.', 403);
        }
        if (operation) {
          const [previous] = await rows(connection, `SELECT id AS foto_id, mime AS foto_mime, bytes AS foto_bytes, creado_en AS foto_creado_en, partida_id, huella
            FROM inventario_fotografias WHERE usuario_id = ? AND operacion_id = ? FOR UPDATE`, [user.id, operation]);
          if (previous) {
            if (Number(previous.partida_id) !== itemId || previous.huella !== hash) fail('El identificador de fotografía ya se utilizó para otra imagen.', 409);
            return { id: itemId, clave_sicar: item.clave_sicar, foto: photoFields(previous) };
          }
        }
        if (inventory.estado !== 'abierto') fail('Esta jornada de inventario está cerrada.', 409);
        const fragmented = photo.bytes > PHOTO_INLINE_BYTES;
        const result = await rows(connection, `INSERT INTO inventario_fotografias
          (clave_sicar, partida_id, usuario_id, operacion_id, huella, mime, bytes, contenido, fragmentada) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [item.clave_sicar, itemId, user.id, operation, hash, photo.mime, photo.bytes, fragmented ? Buffer.alloc(0) : photo.buffer, Number(fragmented)]);
        // XAMPP commonly limits MySQL packets to 1 MiB; keep camera originals without changing server settings.
        if (fragmented) for (let offset = 0; offset < photo.bytes; offset += PHOTO_CHUNK_BYTES) {
          await rows(connection, 'INSERT INTO inventario_fotografia_partes (fotografia_id, parte, contenido) VALUES (?, ?, ?)',
            [result.insertId, offset / PHOTO_CHUNK_BYTES, photo.buffer.subarray(offset, offset + PHOTO_CHUNK_BYTES)]);
        }
        const [saved] = await rows(connection, 'SELECT id AS foto_id, mime AS foto_mime, bytes AS foto_bytes, creado_en AS foto_creado_en FROM inventario_fotografias WHERE id = ?', [result.insertId]);
        if (!saved?.foto_id) fail('No se pudo confirmar el guardado de la fotografía en el servidor. Intenta de nuevo.', 503);
        return { id: itemId, clave_sicar: item.clave_sicar, foto: photoFields(saved) };
      });
    },

    async photos({ search = '', limit = 25, offset = 0, user }) {
      authorize(user, true);
      const term = text(search, 160, 'Búsqueda');
      if (!/^\d+$/.test(String(limit)) || !/^\d+$/.test(String(offset)) || Number(limit) < 1 || Number(limit) > 100 || Number(offset) > 1000000) fail('Paginación fuera de rango.');
      const where = `f.id = (SELECT MAX(fi.id) FROM inventario_fotografias fi WHERE fi.clave_sicar = f.clave_sicar)
        AND (p.descripcion LIKE ? OR f.clave_sicar LIKE ? OR p.codigo_barras LIKE ?)`;
      const params = [`%${term}%`, `%${term}%`, `%${term}%`];
      const [count] = await rows(pool, `SELECT COUNT(*) AS total FROM inventario_fotografias f JOIN inventario_partidas p ON p.id = f.partida_id WHERE ${where}`, params);
      const photoOrder = term
        ? 'CASE WHEN p.codigo_barras = ? OR f.clave_sicar = ? THEN 0 WHEN p.codigo_barras LIKE ? OR f.clave_sicar LIKE ? THEN 1 ELSE 2 END, '
        : '';
      const photoOrderParams = term ? [term, term, `${term}%`, `${term}%`] : [];
      const products = await rows(pool, `SELECT f.id, f.clave_sicar, p.descripcion, p.codigo_barras, u.nombre AS empleado, f.creado_en,
        f.id AS foto_id, f.mime AS foto_mime, f.bytes AS foto_bytes, f.creado_en AS foto_creado_en
        FROM inventario_fotografias f JOIN inventario_partidas p ON p.id = f.partida_id LEFT JOIN usuarios u ON u.id = f.usuario_id
        WHERE ${where} ORDER BY ${photoOrder}f.id DESC LIMIT ? OFFSET ?`, [...params, ...photoOrderParams, Number(limit), Number(offset)]);
      return { total: Number(count.total), productos: products.map((row) => ({ id: Number(row.id), clave_sicar: row.clave_sicar, descripcion: row.descripcion,
        codigo_barras: row.codigo_barras, empleado: row.empleado, creado_en: row.creado_en, foto: photoFields(row) })) };
    },

    async photoFile({ id, user }) {
      authorize(user);
      const photoId = positiveId(id);
      const [photo] = await rows(pool, `SELECT f.mime, f.bytes, f.contenido, f.fragmentada, f.huella FROM inventario_fotografias f WHERE f.id = ?
        ${user.rol === 'admin' ? '' : `AND EXISTS (SELECT 1 FROM inventario_partidas p JOIN inventario_asignaciones a ON a.inventario_id = p.inventario_id AND a.letra = p.letra
          WHERE p.clave_sicar = f.clave_sicar AND a.usuario_id = ?)`}`, user.rol === 'admin' ? [photoId] : [photoId, user.id]);
      if (!photo) fail('La fotografía no existe o no está asignada a tu cuenta.', 404);
      if (Number(photo.fragmentada)) {
        const parts = await rows(pool, 'SELECT contenido FROM inventario_fotografia_partes WHERE fotografia_id = ? ORDER BY parte', [photoId]);
        photo.contenido = Buffer.concat(parts.map((part) => part.contenido));
        if (photo.contenido.length !== Number(photo.bytes) || createHash('sha256').update(photo.contenido).digest('hex') !== photo.huella) fail('No se pudo recuperar la fotografía completa. Vuelve a intentar.', 503);
      }
      return photo;
    },

    async close({ id, user }) {
      authorize(user, true);
      const inventoryId = positiveId(id);
      return transaction(async (connection) => {
        await lockInventory(connection, inventoryId);
        const [status] = await rows(connection, `SELECT COUNT(p.id) AS total,
          SUM(a.id IS NULL OR NOT ${approvedItem} OR p.cantidad IS NULL OR p.reconteo_pendiente <> 0) AS pendientes
          FROM inventario_partidas p LEFT JOIN inventario_asignaciones a ON a.inventario_id = p.inventario_id AND a.letra = p.letra
          WHERE p.inventario_id = ? FOR UPDATE`, [inventoryId]);
        if (!Number(status.total) || Number(status.pendientes)) fail('Asigna y valida todos los productos antes de cerrar la jornada.', 409);
        await rows(connection, `UPDATE inventario_partidas p
          JOIN cat_productos c ON c.clave_sicar = p.clave_sicar COLLATE utf8mb4_general_ci
          SET p.existencia = c.existencia WHERE p.inventario_id = ?`, [inventoryId]);
        await rows(connection, "UPDATE inventarios SET estado = 'cerrado', cerrado_en = CURRENT_TIMESTAMP(3) WHERE id = ?", [inventoryId]);
        return { id: inventoryId, estado: 'cerrado' };
      });
    },
  };
}

module.exports = { createInventoryService, syncOpenInventoriesWithCatalog };
