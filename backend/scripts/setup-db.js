const fs = require('node:fs/promises');
const path = require('node:path');
const mysql = require('mysql2/promise');
const { config, connectionOptions, pool } = require('../db');
const { migrateDatabase } = require('./migrate-db');
const { seedDatabase } = require('./seed-db');

async function setupDatabase() {
  const connection = await mysql.createConnection(connectionOptions);

  try {
    await connection.query('CREATE DATABASE IF NOT EXISTS ?? CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci', [
      config.database,
    ]);
    await connection.changeUser({ database: config.database });
    const schema = await fs.readFile(path.join(__dirname, '..', 'schema.sql'), 'utf8');
    const statements = schema.split(';').map((statement) => statement.trim()).filter(Boolean);

    for (const statement of statements) {
      await connection.query(statement);
    }

    const [appointmentIndexes] = await connection.query(
      `SELECT index_name
      FROM information_schema.statistics
      WHERE table_schema = DATABASE()
        AND table_name = 'appointments'
        AND index_name = 'idx_appointments_date_doctor_status'
      LIMIT 1`,
    );
    if (!appointmentIndexes.length) {
      await connection.query(
        'ALTER TABLE appointments ADD INDEX idx_appointments_date_doctor_status (appointment_date, doctor_id, status)',
      );
    }

    const [recentAppointmentIndexes] = await connection.query(
      `SELECT index_name
      FROM information_schema.statistics
      WHERE table_schema = DATABASE()
        AND table_name = 'appointments'
        AND index_name = 'idx_appointments_created_at'
      LIMIT 1`,
    );
    if (!recentAppointmentIndexes.length) {
      await connection.query(
        'ALTER TABLE appointments ADD INDEX idx_appointments_created_at (created_at, id)',
      );
    }

    const [appointmentStatusColumns] = await connection.query(
      `SELECT column_type
      FROM information_schema.columns
      WHERE table_schema = DATABASE()
        AND table_name = 'appointments'
        AND column_name = 'status'
      LIMIT 1`,
    );
    const appointmentStatusColumn = appointmentStatusColumns[0];
    if (
      appointmentStatusColumn &&
      !(appointmentStatusColumn.column_type || appointmentStatusColumn.COLUMN_TYPE || '').includes("'visited'")
    ) {
      await connection.query(
        "ALTER TABLE appointments MODIFY COLUMN status ENUM('confirmed', 'cancelled', 'visited') NOT NULL DEFAULT 'confirmed'",
      );
    }

    await migrateDatabase();
    await seedDatabase();

    console.log(`MySQL database "${config.database}" and clinic tables are ready.`);
  } finally {
    await connection.end();
  }
}

setupDatabase().catch((error) => {
  console.error(`Database setup failed: ${error.message}`);
  process.exitCode = 1;
}).finally(async () => {
  await pool.end();
});
