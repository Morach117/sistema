const { createHash } = require('node:crypto');

const statements = [
  `CREATE TABLE IF NOT EXISTS inventarios (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    nombre VARCHAR(120) NOT NULL,
    estado VARCHAR(20) NOT NULL DEFAULT 'abierto',
    creado_por BIGINT UNSIGNED NOT NULL,
    creado_en DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    cerrado_en DATETIME(3) NULL,
    PRIMARY KEY (id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS inventario_asignaciones (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    inventario_id BIGINT UNSIGNED NOT NULL,
    letra VARCHAR(4) NOT NULL,
    usuario_id BIGINT UNSIGNED NOT NULL,
    estado VARCHAR(20) NOT NULL DEFAULT 'pendiente',
    nota_revision VARCHAR(1000) NULL,
    enviado_en DATETIME(3) NULL,
    revisado_en DATETIME(3) NULL,
    revisado_por BIGINT UNSIGNED NULL,
    PRIMARY KEY (id),
    UNIQUE KEY uq_inventario_letra (inventario_id, letra),
    INDEX idx_inventario_usuario (usuario_id, inventario_id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS inventario_partidas (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    inventario_id BIGINT UNSIGNED NOT NULL,
    letra VARCHAR(4) NOT NULL,
    clave_sicar VARCHAR(100) NOT NULL,
    codigo_barras VARCHAR(100) NULL,
    descripcion TEXT NOT NULL,
    existencia DECIMAL(10,2) NOT NULL DEFAULT 0,
    cantidad DECIMAL(10,2) NULL,
    observacion VARCHAR(1000) NOT NULL DEFAULT '',
    version INT UNSIGNED NOT NULL DEFAULT 0,
    contado_por BIGINT UNSIGNED NULL,
    contado_en DATETIME(3) NULL,
    PRIMARY KEY (id),
    UNIQUE KEY uq_inventario_producto (inventario_id, clave_sicar),
    INDEX idx_inventario_partidas_letra (inventario_id, letra, id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS inventario_movimientos (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    partida_id BIGINT UNSIGNED NOT NULL,
    usuario_id BIGINT UNSIGNED NOT NULL,
    cantidad_anterior DECIMAL(10,2) NULL,
    cantidad_nueva DECIMAL(10,2) NULL,
    observacion_anterior VARCHAR(1000) NOT NULL,
    observacion_nueva VARCHAR(1000) NOT NULL,
    version_despues INT UNSIGNED NOT NULL,
    deshecho TINYINT NOT NULL DEFAULT 0,
    creado_en DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    PRIMARY KEY (id),
    INDEX idx_inventario_movimientos_partida (partida_id, id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
];

module.exports = {
  id: '008_inventory_counts',
  checksum: createHash('sha256').update(statements.join('\n')).digest('hex'),
  async up(connection) {
    for (const statement of statements) await connection.query(statement);
  },
};
