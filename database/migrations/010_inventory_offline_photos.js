const { createHash } = require('node:crypto');

const statements = [
  `CREATE TABLE IF NOT EXISTS inventario_operaciones (
    usuario_id BIGINT UNSIGNED NOT NULL,
    operacion_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    partida_id BIGINT UNSIGNED NOT NULL,
    huella CHAR(64) CHARACTER SET ascii NOT NULL,
    respuesta TEXT NOT NULL,
    creado_en DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    PRIMARY KEY (usuario_id, operacion_id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS inventario_foto_permisos (
    usuario_id BIGINT UNSIGNED NOT NULL,
    permitido TINYINT NOT NULL DEFAULT 0,
    actualizado_por BIGINT UNSIGNED NOT NULL,
    actualizado_en DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    PRIMARY KEY (usuario_id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS inventario_fotografias (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    clave_sicar VARCHAR(100) NOT NULL,
    partida_id BIGINT UNSIGNED NOT NULL,
    usuario_id BIGINT UNSIGNED NOT NULL,
    operacion_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
    huella CHAR(64) CHARACTER SET ascii NOT NULL,
    mime VARCHAR(32) NOT NULL,
    bytes INT UNSIGNED NOT NULL,
    contenido LONGBLOB NOT NULL,
    creado_en DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    PRIMARY KEY (id),
    UNIQUE KEY uq_foto_operacion (usuario_id, operacion_id),
    INDEX idx_foto_producto (clave_sicar, id),
    INDEX idx_foto_partida (partida_id, id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS inventario_fotografia_partes (
    fotografia_id BIGINT UNSIGNED NOT NULL,
    parte SMALLINT UNSIGNED NOT NULL,
    contenido MEDIUMBLOB NOT NULL,
    PRIMARY KEY (fotografia_id, parte)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
];
const columns = [
  ['inventario_partidas', 'exportado_version', 'INT UNSIGNED NULL'],
  ['inventario_fotografias', 'fragmentada', 'TINYINT NOT NULL DEFAULT 0'],
];

module.exports = {
  id: '010_inventory_offline_photos',
  checksum: createHash('sha256').update(JSON.stringify({ statements, columns })).digest('hex'),
  async up(connection) {
    for (const statement of statements) await connection.query(statement);
    for (const [table, column, definition] of columns) {
      const [present] = await connection.query(
        'SELECT column_name FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = ? AND column_name = ?', [table, column],
      );
      if (!present.length) await connection.query(`ALTER TABLE \`${table}\` ADD COLUMN \`${column}\` ${definition}`);
    }
  },
};
