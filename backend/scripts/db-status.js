const { pool } = require('../db');

async function databaseStatus() {
  const connection = await pool.getConnection();
  try {
    const [databaseRows] = await connection.query('SELECT DATABASE() AS databaseName');
    const [tableRows] = await connection.query(
      `SELECT table_name AS tableName
       FROM information_schema.tables
       WHERE table_schema = DATABASE() AND table_type = 'BASE TABLE'
       ORDER BY table_name`,
    );
    const [migrationRows] = await connection.query(
      'SELECT id, migration_name, checksum, applied_at FROM migration_versions ORDER BY applied_at',
    ).catch(() => [[]]);

    console.log(`Database: ${databaseRows[0].databaseName}`);
    console.log(`Tables: ${tableRows.length}`);
    console.log(`Migrations: ${migrationRows.length}`);
    for (const migration of migrationRows) {
      console.log(`- ${migration.id} (${migration.applied_at.toISOString?.() || migration.applied_at})`);
    }
  } finally {
    connection.release();
  }
}

if (require.main === module) {
  databaseStatus()
    .catch((error) => {
      console.error(`Database status failed: ${error.message}`);
      process.exitCode = 1;
    })
    .finally(async () => {
      await pool.end();
    });
}

module.exports = { databaseStatus };
