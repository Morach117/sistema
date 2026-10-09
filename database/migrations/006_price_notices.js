const { createHash } = require('node:crypto');

const id = '006_price_notices';
const uuid = 'CHAR(36) CHARACTER SET ascii COLLATE ascii_bin';
const statements = [
  `CREATE TABLE IF NOT EXISTS precio_avisos (
    id ${uuid} NOT NULL,
    origen_sucursal_id ${uuid} NOT NULL,
    origen_sucursal_nombre VARCHAR(120) NOT NULL,
    item_recepcion_id BIGINT UNSIGNED NULL,
    clave_sicar VARCHAR(100) NULL,
    codigo_barras VARCHAR(100) NULL,
    descripcion VARCHAR(1000) NOT NULL,
    folio VARCHAR(100) NOT NULL,
    precio_anterior DECIMAL(12,2) NOT NULL,
    precio_nuevo DECIMAL(12,2) NOT NULL,
    nota VARCHAR(2000) NULL,
    creado_por_id BIGINT UNSIGNED NULL,
    creado_por VARCHAR(180) NOT NULL,
    creado_en DATETIME(3) NOT NULL,
    idempotency_key VARCHAR(120) CHARACTER SET ascii COLLATE ascii_bin NULL,
    PRIMARY KEY (id),
    UNIQUE KEY uq_precio_aviso_idempotencia (origen_sucursal_id, idempotency_key),
    INDEX idx_precio_avisos_fecha (creado_en, id),
    INDEX idx_precio_avisos_clave (clave_sicar),
    INDEX idx_precio_avisos_codigo (codigo_barras)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS precio_aviso_sucursales (
    aviso_id ${uuid} NOT NULL,
    sucursal_id ${uuid} NOT NULL,
    sucursal_nombre VARCHAR(120) NOT NULL,
    estado VARCHAR(20) NOT NULL DEFAULT 'pendiente',
    confirmado_en DATETIME(3) NULL,
    confirmado_por_id BIGINT UNSIGNED NULL,
    confirmado_por VARCHAR(180) NULL,
    PRIMARY KEY (aviso_id, sucursal_id),
    INDEX idx_precio_destino_estado (sucursal_id, estado, aviso_id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS precio_operaciones_sync (
    id ${uuid} NOT NULL,
    secuencia BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    sucursal_id ${uuid} NOT NULL,
    aviso_id ${uuid} NOT NULL,
    tipo VARCHAR(20) NOT NULL,
    payload JSON NOT NULL,
    payload_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    estado VARCHAR(20) NOT NULL DEFAULT 'pendiente',
    creado_en DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    sincronizado_en DATETIME(3) NULL,
    PRIMARY KEY (id),
    UNIQUE KEY uq_precio_operacion_secuencia (secuencia),
    INDEX idx_precio_operaciones_pendientes (sucursal_id, estado, secuencia),
    INDEX idx_precio_operaciones_aviso (aviso_id, estado)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS precio_eventos_sync (
    cursor_global BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    aviso_id ${uuid} NOT NULL,
    payload JSON NOT NULL,
    creado_en DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    PRIMARY KEY (cursor_global),
    INDEX idx_precio_eventos_aviso (aviso_id, cursor_global)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS precio_sync_estado (
    alcance_local TINYINT UNSIGNED NOT NULL DEFAULT 1,
    ultimo_cursor_recibido BIGINT UNSIGNED NOT NULL DEFAULT 0,
    PRIMARY KEY (alcance_local),
    CONSTRAINT chk_precio_sync_local CHECK (alcance_local = 1)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  'INSERT IGNORE INTO precio_sync_estado (alcance_local, ultimo_cursor_recibido) VALUES (1, 0)',
];

module.exports = {
  id,
  checksum: createHash('sha256').update(statements.join('\n')).digest('hex'),
  async up(connection) {
    for (const statement of statements) await connection.query(statement);
  },
};
