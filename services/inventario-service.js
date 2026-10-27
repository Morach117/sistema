const database = require('../config/database');
const { rollbackTransaction, releaseConnection } = require('../middleware/errors');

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

function createInventoryService({ pool = database } = {}) {
  async function rows(connection, sql, parameters = []) {
    return (await connection.execute(sql, parameters))[0];
  }

  async function transaction(work) {
    let connection;
    try {
      connection = await pool.getConnection();
      await connection.beginTransaction();
      const result = await work(connection);
      await connection.commit();
      return result;
    } catch (error) {
      await rollbackTransaction(connection);
      throw error;
    } finally {
      releaseConnection(connection);
    }
  }

  async function lockInventory(connection, id, requireOpen = true) {
    const [inventory] = await rows(connection, 'SELECT * FROM inventarios WHERE id = ? FOR UPDATE', [id]);
    if (!inventory) fail('La jornada de inventario no existe.', 404);
    if (requireOpen && inventory.estado !== 'abierto') fail('Esta jornada de inventario está cerrada.', 409);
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

  async function lockItem(connection, id) {
    const [identity] = await rows(connection, 'SELECT inventario_id, letra FROM inventario_partidas WHERE id = ?', [id]);
    if (!identity) fail('El producto no existe en este inventario.', 404);
    await lockInventory(connection, identity.inventario_id);
    const [assignment] = await rows(connection,
      'SELECT * FROM inventario_asignaciones WHERE inventario_id = ? AND letra = ? FOR UPDATE', [identity.inventario_id, identity.letra]);
    if (!assignment) fail('Este producto aún no está asignado.', 403);
    const [item] = await rows(connection, 'SELECT * FROM inventario_partidas WHERE id = ? FOR UPDATE', [id]);
    return { assignment, item };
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
      reconteo_nota = ?, contado_por = NULL, contado_en = NULL WHERE id = ?`, [version, note, item.id]);
    return { id: Number(item.id), cantidad: null, observacion: item.observacion, version, reconteo_pendiente: 1, reconteo_nota: note };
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

    async summary({ id, user }) {
      authorize(user);
      const inventoryId = positiveId(id);
      const own = user.rol !== 'admin';
      const [inventory] = await rows(pool, `SELECT i.id, i.nombre, i.estado FROM inventarios i WHERE i.id = ?
        ${own ? 'AND EXISTS (SELECT 1 FROM inventario_asignaciones a WHERE a.inventario_id = i.id AND a.usuario_id = ?)' : ''}`, own ? [inventoryId, user.id] : [inventoryId]);
      if (!inventory) fail('La jornada no existe o no tienes letras asignadas.', 404);
      const letters = await rows(pool, `SELECT p.letra, COUNT(p.id) AS total, SUM(p.cantidad IS NOT NULL) AS contados,
        SUM(p.reconteo_pendiente <> 0) AS reconteos,
        ${own ? '' : 'SUM(p.cantidad IS NOT NULL AND p.cantidad <> p.existencia) AS diferencias,'}
        a.id AS asignacion_id, a.usuario_id, u.nombre AS empleado, a.estado, a.nota_revision
        FROM inventario_partidas p LEFT JOIN inventario_asignaciones a ON a.inventario_id = p.inventario_id AND a.letra = p.letra
        LEFT JOIN usuarios u ON u.id = a.usuario_id WHERE p.inventario_id = ? ${own ? 'AND a.usuario_id = ?' : ''}
        GROUP BY p.letra, a.id, a.usuario_id, u.nombre, a.estado, a.nota_revision ORDER BY p.letra`, own ? [inventoryId, user.id] : [inventoryId]);
      const employees = own ? [] : await rows(pool, `SELECT u.id, u.nombre, u.usuario FROM usuarios u
        WHERE u.activo = 1 AND u.rol = 'empleado' AND EXISTS (SELECT 1 FROM usuario_permisos up
        WHERE up.usuario_id = u.id AND up.modulo = 'inventario' AND up.permitido = 1) ORDER BY u.nombre, u.id`);
      return { inventario: { ...inventory, id: Number(inventory.id) }, letras: letters.map(assignmentFields), empleados: employees.map((row) => ({ ...row, id: Number(row.id) })) };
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

    async products({ id, search = '', estado = 'todos', limit = 25, offset = 0, user }) {
      authorize(user);
      const assignmentId = positiveId(id);
      const term = text(search, 160, 'Búsqueda');
      if (!['todos', 'pendientes', 'contados', 'diferencias', 'reconteo'].includes(estado)) fail('Filtro de estado inválido.');
      if (estado === 'diferencias' && user.rol !== 'admin') fail('Acceso denegado.', 403);
      const pageLimit = Number(limit);
      const pageOffset = Number(offset);
      if (!/^\d+$/.test(String(limit)) || !Number.isInteger(pageLimit) || pageLimit < 1 || pageLimit > 100 ||
          !/^\d+$/.test(String(offset)) || !Number.isInteger(pageOffset) || pageOffset > 1000000) fail('Paginación fuera de rango.');
      const [assignment] = await rows(pool, `SELECT a.*, i.nombre AS inventario_nombre, i.estado AS inventario_estado, u.nombre AS empleado,
        (SELECT COUNT(*) FROM inventario_partidas p WHERE p.inventario_id = a.inventario_id AND p.letra = a.letra) AS total,
        (SELECT COUNT(*) FROM inventario_partidas p WHERE p.inventario_id = a.inventario_id AND p.letra = a.letra AND p.cantidad IS NOT NULL) AS contados,
        (SELECT COUNT(*) FROM inventario_partidas p WHERE p.inventario_id = a.inventario_id AND p.letra = a.letra AND p.reconteo_pendiente <> 0) AS reconteos
        FROM inventario_asignaciones a JOIN inventarios i ON i.id = a.inventario_id LEFT JOIN usuarios u ON u.id = a.usuario_id WHERE a.id = ?`, [assignmentId]);
      if (!assignment) fail('La asignación no existe.', 404);
      assertOwner(assignment, user);
      const filters = ['p.inventario_id = ?', 'p.letra = ?'];
      const parameters = [assignment.inventario_id, assignment.letra];
      if (term) {
        filters.push('(p.descripcion LIKE ? OR p.clave_sicar LIKE ? OR p.codigo_barras LIKE ?)');
        parameters.push(`%${term}%`, `%${term}%`, `%${term}%`);
      }
      if (estado === 'pendientes') filters.push('p.cantidad IS NULL');
      if (estado === 'contados') filters.push('p.cantidad IS NOT NULL');
      if (estado === 'diferencias') filters.push('p.cantidad IS NOT NULL AND p.cantidad <> p.existencia');
      if (estado === 'reconteo') filters.push('p.reconteo_pendiente = 1');
      const where = filters.join(' AND ');
      const [count] = await rows(pool, `SELECT COUNT(*) AS total FROM inventario_partidas p WHERE ${where}`, parameters);
      const expected = user.rol === 'admin' ? ', p.existencia, p.cantidad - p.existencia AS diferencia' : '';
      const products = await rows(pool, `SELECT p.id, p.clave_sicar, p.codigo_barras, p.descripcion, p.cantidad, p.observacion, p.version,
        p.reconteo_pendiente, p.reconteo_nota${expected}
        FROM inventario_partidas p WHERE ${where} ORDER BY p.reconteo_pendiente DESC, p.descripcion, p.id LIMIT ? OFFSET ?`, [...parameters, pageLimit, pageOffset]);
      return {
        asignacion: assignmentFields(assignment), total: Number(count.total),
        productos: products.map((row) => {
          const product = { id: Number(row.id), clave_sicar: row.clave_sicar, codigo_barras: row.codigo_barras, descripcion: row.descripcion,
            cantidad: row.cantidad === null ? null : Number(row.cantidad), observacion: row.observacion, version: Number(row.version),
            reconteo_pendiente: Number(row.reconteo_pendiente || 0), reconteo_nota: row.reconteo_nota ?? null };
          return user.rol === 'admin' ? { ...product, ...numberFields(row, ['existencia', 'diferencia']) } : product;
        }),
      };
    },

    async save({ id, cantidad, observacion = '', version, user }) {
      authorize(user);
      const itemId = positiveId(id);
      const quantity = physicalQuantity(cantidad);
      const note = text(observacion, 1000, 'Observación');
      countVersion(version);
      return transaction(async (connection) => {
        const { assignment, item } = await lockItem(connection, itemId);
        assertEditable(assignment, user);
        if (Number(item.version) !== version) fail('Este producto cambió desde otra pantalla. Actualiza antes de volver a guardar.', 409);
        const nextVersion = version + 1;
        await rows(connection, `UPDATE inventario_partidas SET cantidad = ?, observacion = ?, version = ?, contado_por = ?,
          contado_en = CURRENT_TIMESTAMP(3), reconteo_pendiente = 0, reconteo_nota = NULL WHERE id = ?`, [quantity, note, nextVersion, user.id, itemId]);
        const movement = await recordMovement(connection, item, { user, quantity, note, version: nextVersion });
        await invalidateApproval(connection, assignment);
        return { id: itemId, cantidad: quantity, observacion: note, version: nextVersion, movimientoId: Number(movement.insertId), reconteo_pendiente: 0, reconteo_nota: null };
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
        await rows(connection, `UPDATE inventario_partidas SET cantidad = ?, observacion = ?, version = ?, contado_por = ?,
          contado_en = CURRENT_TIMESTAMP(3), reconteo_pendiente = ?, reconteo_nota = ? WHERE id = ?`,
        [quantity, movement.observacion_anterior, nextVersion, quantity === null ? null : user.id, recount, recountNote, item.id]);
        await rows(connection, 'UPDATE inventario_movimientos SET deshecho = 1 WHERE id = ?', [movementId]);
        await invalidateApproval(connection, assignment);
        return { id: Number(item.id), cantidad: quantity, observacion: movement.observacion_anterior, version: nextVersion, reconteo_pendiente: recount, reconteo_nota: recountNote };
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

    async recount({ id, nota, version, user }) {
      authorize(user, true);
      const itemId = positiveId(id);
      const note = text(nota, 1000, 'Motivo del reconteo', true);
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

    async exportRows({ id, user }) {
      authorize(user, true);
      const inventoryId = positiveId(id);
      return transaction(async (connection) => {
        const [inventory] = await rows(connection, 'SELECT id, nombre, estado FROM inventarios WHERE id = ?', [inventoryId]);
        if (!inventory) fail('La jornada de inventario no existe.', 404);
        const products = await rows(connection, `SELECT p.id, p.clave_sicar, p.codigo_barras, p.descripcion, p.existencia,
          p.cantidad, p.cantidad - p.existencia AS diferencia, u.nombre AS empleado, p.observacion, p.letra
          FROM inventario_partidas p JOIN inventario_asignaciones a ON a.inventario_id = p.inventario_id AND a.letra = p.letra
          LEFT JOIN usuarios u ON u.id = a.usuario_id
          WHERE p.inventario_id = ? AND a.estado = 'aprobada' AND p.cantidad IS NOT NULL AND p.reconteo_pendiente = 0
          ORDER BY p.letra, p.descripcion, p.id`, [inventoryId]);
        if (!products.length) fail('Todavía no hay productos aprobados para exportar.', 409);
        return { inventario: { ...inventory, id: Number(inventory.id) }, productos: products.map((row) => ({ ...row, ...numberFields(row, ['id', 'existencia', 'cantidad', 'diferencia']) })) };
      });
    },

    async close({ id, user }) {
      authorize(user, true);
      const inventoryId = positiveId(id);
      return transaction(async (connection) => {
        await lockInventory(connection, inventoryId);
        const [status] = await rows(connection, `SELECT COUNT(p.id) AS total,
          SUM(a.id IS NULL OR a.estado <> 'aprobada' OR p.cantidad IS NULL OR p.reconteo_pendiente <> 0) AS pendientes
          FROM inventario_partidas p LEFT JOIN inventario_asignaciones a ON a.inventario_id = p.inventario_id AND a.letra = p.letra
          WHERE p.inventario_id = ? FOR UPDATE`, [inventoryId]);
        if (!Number(status.total) || Number(status.pendientes)) fail('Asigna y aprueba todas las letras antes de cerrar la jornada.', 409);
        await rows(connection, "UPDATE inventarios SET estado = 'cerrado', cerrado_en = CURRENT_TIMESTAMP(3) WHERE id = ?", [inventoryId]);
        return { id: inventoryId, estado: 'cerrado' };
      });
    },
  };
}

module.exports = { createInventoryService };
