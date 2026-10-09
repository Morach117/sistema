const { createHash } = require('node:crypto');

const id = '007_reception_unit_cost_persistence';
const statement = 'ALTER TABLE `historial_items` ADD COLUMN `costo_es_por_pieza` TINYINT(1) NULL DEFAULT NULL AFTER `costo_unitario`';

module.exports = {
    id,
    checksum: createHash('sha256').update(statement).digest('hex'),
    async up(connection) {
        const [rows] = await connection.query(
            `SELECT column_name
               FROM information_schema.columns
              WHERE table_schema = DATABASE()
                AND table_name = ?
                AND column_name = ?`,
            ['historial_items', 'costo_es_por_pieza']
        );
        if (rows.length === 0) await connection.query(statement);
        // NULL preserves the interpretation of existing package costs.
    },
};
