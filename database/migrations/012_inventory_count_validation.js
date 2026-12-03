const { createHash } = require('node:crypto');

const statement = 'ALTER TABLE inventario_partidas ADD COLUMN validado_por BIGINT UNSIGNED NULL';

module.exports = {
  id: '012_inventory_count_validation',
  checksum: createHash('sha256').update(statement).digest('hex'),
  async up(connection) {
    const [columns] = await connection.query(
      "SELECT column_name FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'inventario_partidas' AND column_name = 'validado_por'",
    );
    if (!columns.length) await connection.query(statement);
  },
};
