const importantAuditPredicate = `audit_logs.action NOT LIKE 'admin.%'
  AND audit_logs.action NOT LIKE 'user.login%'
  AND audit_logs.action NOT LIKE 'user.password.%'
  AND audit_logs.action <> 'user.status'
  AND audit_logs.action NOT LIKE 'doctor.medical_report.%'`;

function getAuditRetentionDays(value = process.env.AUDIT_LOG_RETENTION_DAYS) {
  if (value === undefined || value === '') return 365;
  const days = Number(value);
  if (!Number.isInteger(days) || days < 30 || days > 3650) {
    throw new Error('AUDIT_LOG_RETENTION_DAYS must be an integer from 30 to 3650.');
  }
  return days;
}

async function archiveExpiredAuditEvents(pool, retentionDays = getAuditRetentionDays()) {
  if (!Number.isInteger(retentionDays) || retentionDays < 30 || retentionDays > 3650) {
    throw new Error('Audit retention days must be an integer from 30 to 3650.');
  }
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [archived] = await connection.execute(
      `INSERT IGNORE INTO audit_logs_archive
       SELECT *
       FROM audit_logs
       WHERE created_at < DATE_SUB(UTC_TIMESTAMP(), INTERVAL ? DAY)
         AND ${importantAuditPredicate}`,
      [retentionDays],
    );
    const [removed] = await connection.execute(
      `DELETE audit_logs
       FROM audit_logs
       JOIN audit_logs_archive AS archived ON archived.id = audit_logs.id
       WHERE audit_logs.created_at < DATE_SUB(UTC_TIMESTAMP(), INTERVAL ? DAY)
         AND ${importantAuditPredicate}`,
      [retentionDays],
    );
    await connection.commit();
    return { archived: archived.affectedRows, removed: removed.affectedRows };
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

module.exports = {
  archiveExpiredAuditEvents,
  getAuditRetentionDays,
  importantAuditPredicate,
};
