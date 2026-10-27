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

const numberFields = (row, fields) => Object.fromEntries(fields.filter((key) => row[key] !== undefined).map((key) => [key, row[key] === null ? null : Number(row[key])]));
const assignmentFields = (row) => ({ ...row, ...numberFields(row, ['id', 'inventario_id', 'usuario_id', 'asignacion_id', 'total', 'contados', 'diferencias']) });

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

  async function lockInventory(connection, id) {
    const [inventory] = await rows(connection, 'SELECT * FROM inventarios WHERE id = ? FOR UPDATE', [id]);
    if (!inventory) fail('La jornada de inventario no existe.', 404);
    if (inventory.estado !== 'abierto') fail('Esta jornada de inventario está cerrada.', 409);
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
      if (!['todos', 'pendientes', 'contados', 'diferencias'].includes(estado)) fail('Filtro de estado inválido.');
      if (estado === 'diferencias' && user.rol !== 'admin') fail('Acceso denegado.', 403);
      const pageLimit = Number(limit);
      const pageOffset = Number(offset);
      if (!/^\d+$/.test(String(limit)) || !Number.isInteger(pageLimit) || pageLimit < 1 || pageLimit > 100 ||
          !/^\d+$/.test(String(offset)) || !Number.isInteger(pageOffset) || pageOffset > 1000000) fail('Paginación fuera de rango.');
      const [assignment] = await rows(pool, `SELECT a.*, i.nombre AS inventario_nombre, i.estado AS inventario_estado, u.nombre AS empleado,
        (SELECT COUNT(*) FROM inventario_partidas p WHERE p.inventario_id = a.inventario_id AND p.letra = a.letra) AS total,
        (SELECT COUNT(*) FROM inventario_partidas p WHERE p.inventario_id = a.inventario_id AND p.letra = a.letra AND p.cantidad IS NOT NULL) AS contados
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
      const where = filters.join(' AND ');
      const [count] = await rows(pool, `SELECT COUNT(*) AS total FROM inventario_partidas p WHERE ${where}`, parameters);
      const expected = user.rol === 'admin' ? ', p.existencia, p.cantidad - p.existencia AS diferencia' : '';
      const products = await rows(pool, `SELECT p.id, p.clave_sicar, p.codigo_barras, p.descripcion, p.cantidad, p.observacion, p.version${expected}
        FROM inventario_partidas p WHERE ${where} ORDER BY p.descripcion, p.id LIMIT ? OFFSET ?`, [...parameters, pageLimit, pageOffset]);
      return {
        asignacion: assignmentFields(assignment), total: Number(count.total),
        productos: products.map((row) => {
          const product = { id: Number(row.id), clave_sicar: row.clave_sicar, codigo_barras: row.codigo_barras, descripcion: row.descripcion,
            cantidad: row.cantidad === null ? null : Number(row.cantidad), observacion: row.observacion, version: Number(row.version) };
          return user.rol === 'admin' ? { ...product, ...numberFields(row, ['existencia', 'diferencia']) } : product;
        }),
      };
    },

    async save({ id, cantidad, observacion = '', version, user }) {
      authorize(user);
      const itemId = positiveId(id);
      const quantity = physicalQuantity(cantidad);
      const note = text(observacion, 1000, 'Observación');
      if (!Number.isSafeInteger(version) || version < 0 || version >= 4294967295) fail('Versión de conteo inválida.');
      return transaction(async (connection) => {
        const { assignment, item } = await lockItem(connection, itemId);
        assertPending(assignment, user);
        if (Number(item.version) !== version) fail('Este producto cambió desde otra pantalla. Actualiza antes de volver a guardar.', 409);
        const nextVersion = version + 1;
        await rows(connection, `UPDATE inventario_partidas SET cantidad = ?, observacion = ?, version = ?, contado_por = ?, contado_en = CURRENT_TIMESTAMP(3) WHERE id = ?`, [quantity, note, nextVersion, user.id, itemId]);
        const movement = await rows(connection, `INSERT INTO inventario_movimientos
          (partida_id, usuario_id, cantidad_anterior, cantidad_nueva, observacion_anterior, observacion_nueva, version_despues, creado_en)
          VALUES (?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP(3))`, [itemId, user.id, item.cantidad, quantity, item.observacion, note, nextVersion]);
        return { id: itemId, cantidad: quantity, observacion: note, version: nextVersion, movimientoId: Number(movement.insertId) };
      });
    },

    async undo({ id, user }) {
      authorize(user);
      const movementId = positiveId(id);
      return transaction(async (connection) => {
        const [identity] = await rows(connection, 'SELECT partida_id FROM inventario_movimientos WHERE id = ?', [movementId]);
        if (!identity) fail('El cambio no existe.', 404);
        const { assignment, item } = await lockItem(connection, identity.partida_id);
        assertPending(assignment, user);
        const [movement] = await rows(connection, 'SELECT * FROM inventario_movimientos WHERE id = ? FOR UPDATE', [movementId]);
        if (Number(movement.usuario_id) !== Number(user.id)) fail('Sólo puedes deshacer tus propios cambios.', 403);
        if (movement.deshecho || Number(item.version) !== Number(movement.version_despues)) fail('El producto tiene un cambio posterior o ya fue deshecho. Actualiza la lista.', 409);
        const nextVersion = Number(item.version) + 1;
        const quantity = movement.cantidad_anterior === null ? null : Number(movement.cantidad_anterior);
        await rows(connection, `UPDATE inventario_partidas SET cantidad = ?, observacion = ?, version = ?, contado_por = ?, contado_en = CURRENT_TIMESTAMP(3) WHERE id = ?`,
          [quantity, movement.observacion_anterior, nextVersion, quantity === null ? null : user.id, item.id]);
        await rows(connection, 'UPDATE inventario_movimientos SET deshecho = 1 WHERE id = ?', [movementId]);
        return { id: Number(item.id), cantidad: quantity, observacion: movement.observacion_anterior, version: nextVersion };
      });
    },

    async submit({ id, user }) {
      authorize(user);
      const assignmentId = positiveId(id);
      return transaction(async (connection) => {
        const assignment = await lockAssignment(connection, assignmentId);
        assertPending(assignment, user);
        // A locking read sees counts committed while this transaction waited for the inventory lock.
        const [progress] = await rows(connection, `SELECT COUNT(*) AS total, SUM(cantidad IS NOT NULL) AS contados FROM inventario_partidas WHERE inventario_id = ? AND letra = ? FOR UPDATE`, [assignment.inventario_id, assignment.letra]);
        if (!Number(progress.total) || Number(progress.total) !== Number(progress.contados)) fail('Cuenta todos los productos de esta letra antes de enviarla.', 409);
        await rows(connection, "UPDATE inventario_asignaciones SET estado = 'en_revision', enviado_en = CURRENT_TIMESTAMP(3) WHERE id = ?", [assignmentId]);
        return { id: assignmentId, estado: 'en_revision' };
      });
    },

    async review({ id, accion, nota = '', user }) {
      authorize(user, true);
      const assignmentId = positiveId(id);
      if (!['aprobar', 'devolver'].includes(accion)) fail('Acción de revisión inválida.');
      const note = text(nota, 1000, 'Nota de revisión', accion === 'devolver');
      return transaction(async (connection) => {
        const assignment = await lockAssignment(connection, assignmentId);
        if (assignment.estado !== 'en_revision' && !(accion === 'devolver' && assignment.estado === 'aprobada')) fail('La letra no está disponible para esta revisión.', 409);
        const state = accion === 'aprobar' ? 'aprobada' : 'pendiente';
        await rows(connection, `UPDATE inventario_asignaciones SET estado = ?, nota_revision = ?, revisado_en = CURRENT_TIMESTAMP(3), revisado_por = ? WHERE id = ?`, [state, note, user.id, assignmentId]);
        return { id: assignmentId, estado: state };
      });
    },

    async close({ id, user }) {
      authorize(user, true);
      const inventoryId = positiveId(id);
      return transaction(async (connection) => {
        await lockInventory(connection, inventoryId);
        const [status] = await rows(connection, `SELECT COUNT(*) AS total,
          SUM(a.id IS NULL OR a.estado <> 'aprobada') AS pendientes FROM
          (SELECT DISTINCT letra FROM inventario_partidas WHERE inventario_id = ?) p
          LEFT JOIN inventario_asignaciones a ON a.inventario_id = ? AND a.letra = p.letra`, [inventoryId, inventoryId]);
        if (!Number(status.total) || Number(status.pendientes)) fail('Asigna y aprueba todas las letras antes de cerrar la jornada.', 409);
        await rows(connection, "UPDATE inventarios SET estado = 'cerrado', cerrado_en = CURRENT_TIMESTAMP(3) WHERE id = ?", [inventoryId]);
        return { id: inventoryId, estado: 'cerrado' };
      });
    },
  };
}

module.exports = { createInventoryService };
