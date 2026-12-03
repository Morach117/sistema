const { createHash } = require('node:crypto');

const statement = 'ALTER TABLE inventario_partidas ADD COLUMN cero_completado_por BIGINT UNSIGNED NULL';

module.exports = {
  id: '011_inventory_zero_completion',
  checksum: createHash('sha256').update(statement).digest('hex'),
  async up(connection) {
    const [columns] = await connection.query(
      "SELECT column_name FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'inventario_partidas' AND column_name = 'cero_completado_por'",
    );
    if (!columns.length) await connection.query(statement);
  },
};
