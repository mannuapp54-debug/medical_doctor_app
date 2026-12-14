const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const { pool } = require('../db');

async function ensureMigrationTable(connection) {
  await connection.query(
    `CREATE TABLE IF NOT EXISTS migration_versions (
      id VARCHAR(190) NOT NULL PRIMARY KEY,
      migration_name VARCHAR(190) NOT NULL,
      checksum CHAR(64) NOT NULL,
      applied_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  );
}

async function migrateDatabase() {
  const connection = await pool.getConnection();
  try {
    await ensureMigrationTable(connection);
    const migrationsDirectory = path.join(__dirname, '..', 'migrations');
    const files = (await fs.readdir(migrationsDirectory))
      .filter((file) => /^\d{3}-.+\.sql$/i.test(file))
      .sort();

    for (const file of files) {
      const migrationPath = path.join(migrationsDirectory, file);
      const sql = await fs.readFile(migrationPath, 'utf8');
      const checksum = crypto.createHash('sha256').update(sql).digest('hex');
      const [rows] = await connection.execute(
        'SELECT checksum FROM migration_versions WHERE id = ? LIMIT 1',
        [file],
      );
      if (rows.length) {
        if (rows[0].checksum !== checksum) {
          throw new Error(`Migration ${file} was changed after it was applied.`);
        }
        continue;
      }

      const statements = sql
        .split(';')
        .map((statement) => statement.trim())
        .filter(Boolean);
      await connection.beginTransaction();
      try {
        for (const statement of statements) {
          await connection.query(statement);
        }
        await connection.execute(
          `INSERT INTO migration_versions (id, migration_name, checksum)
           VALUES (?, ?, ?)`,
          [file, file.replace(/^\d{3}-/, '').replace(/\.sql$/, ''), checksum],
        );
        await connection.commit();
        console.log(`Applied migration ${file}`);
      } catch (error) {
        await connection.rollback();
        throw error;
      }
    }
  } finally {
    connection.release();
  }
}

if (require.main === module) {
  migrateDatabase()
    .catch((error) => {
      console.error(`Migration failed: ${error.message}`);
      process.exitCode = 1;
    })
    .finally(async () => {
      await pool.end();
    });
}

module.exports = { migrateDatabase };
