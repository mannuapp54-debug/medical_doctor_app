const { pool } = require('../db');
const {
  archiveExpiredAuditEvents,
  getAuditRetentionDays,
} = require('../audit-retention');

async function main() {
  try {
    const result = await archiveExpiredAuditEvents(pool, getAuditRetentionDays());
    console.log(
      `Audit retention complete: archived ${result.archived}; removed ${result.removed} source records.`,
    );
  } finally {
    await pool.end();
  }
}

if (require.main === module) {
  main().catch((error) => {
    console.error(`Audit retention failed: ${error.message}`);
    process.exitCode = 1;
  });
}

module.exports = { main };
