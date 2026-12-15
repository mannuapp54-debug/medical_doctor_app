
const path = require('node:path');
const fs = require('node:fs');
const mysql = require('mysql2/promise');

require('dotenv').config({
  path: path.join(__dirname, '.env')
});

function firstDefined(...values) {
  return values.find(
    (value) =>
      typeof value === 'string' &&
      value.trim().length > 0
  );
}

// Railway MySQL variables
const railwayHost = firstDefined(process.env.MYSQLHOST);
const railwayPort = firstDefined(process.env.MYSQLPORT);
const railwayUser = firstDefined(process.env.MYSQLUSER);
const railwayPassword = firstDefined(process.env.MYSQLPASSWORD);
const railwayDatabase = firstDefined(process.env.MYSQLDATABASE);

// Parse Railway MySQL connection URL
let mysqlUrlOptions = {};

const mysqlUrlValue = firstDefined(
  process.env.MYSQL_URL,
  process.env.MYSQL_PUBLIC_URL
);

if (mysqlUrlValue) {
  try {
    const mysqlUrl = new URL(mysqlUrlValue);

    if (mysqlUrl.protocol !== 'mysql:') {
      throw new Error('Invalid MySQL protocol.');
    }

    mysqlUrlOptions = {
      host: mysqlUrl.hostname,
      port: mysqlUrl.port
        ? Number(mysqlUrl.port)
        : 3306,
      user: decodeURIComponent(mysqlUrl.username),
      password: decodeURIComponent(mysqlUrl.password),
      database: decodeURIComponent(
        mysqlUrl.pathname.replace(/^\/+/, '')
      ),
    };
  } catch (error) {
    throw new Error(
      'MYSQL_URL must be a valid mysql:// connection URL.'
    );
  }
}

// Existing production database name
const REQUIRED_DATABASE = 'medical_doctor_app';

const database = firstDefined(
  process.env.MYSQL_DATABASE,
  railwayDatabase,
  mysqlUrlOptions.database,
  REQUIRED_DATABASE
);

const isProduction =
  process.env.NODE_ENV === 'production';

// Validate database name
if (!/^[A-Za-z0-9_]+$/.test(database)) {
  throw new Error(
    'MYSQL_DATABASE may contain only letters, numbers, and underscores.'
  );
}

// Production database validation
if (isProduction && database !== REQUIRED_DATABASE) {
  throw new Error(
    `Production MYSQL_DATABASE must be ${REQUIRED_DATABASE}.`
  );
}

// MySQL password
const mysqlPassword = firstDefined(
  process.env.MYSQL_PASSWORD,
  railwayPassword,
  mysqlUrlOptions.password
);

if (mysqlPassword === undefined) {
  throw new Error(
    'Set MYSQL_PASSWORD or Railway MYSQLPASSWORD before starting the API.'
  );
}

if (isProduction && !mysqlPassword) {
  throw new Error(
    'Production requires a non-empty MySQL password.'
  );
}

// MySQL username
const mysqlUser = firstDefined(
  process.env.MYSQL_USER,
  railwayUser,
  mysqlUrlOptions.user,
  'root'
);

// Railway connection settings
const sslCaPath = process.env.MYSQL_SSL_CA?.trim();

const connectionOptions = {
  host: firstDefined(
    process.env.MYSQL_HOST,
    railwayHost,
    mysqlUrlOptions.host,
    '127.0.0.1'
  ),

  port: Number(
    firstDefined(
      process.env.MYSQL_PORT,
      railwayPort,
      mysqlUrlOptions.port
        ? String(mysqlUrlOptions.port)
        : undefined,
      '3306'
    )
  ),

  user: mysqlUser,

  password: mysqlPassword,

  allowPublicKeyRetrieval: true,

  ...(sslCaPath
    ? {
      ssl: {
        rejectUnauthorized: true,
        ca: fs.readFileSync(path.resolve(sslCaPath))
      }
    }
    : process.env.MYSQL_USE_SSL === 'true'
      ? {
        ssl: {
          rejectUnauthorized: true
        }
      }
      : {})
};

// Final MySQL configuration
const config = {
  ...connectionOptions,

  database: REQUIRED_DATABASE,

  waitForConnections: true,

  connectionLimit: 10,

  queueLimit: 0,
};

// Validate MySQL port
if (
  !Number.isInteger(config.port) ||
  config.port < 1 ||
  config.port > 65535
) {
  throw new Error(
    'MYSQL_PORT must be a valid TCP port.'
  );
}

// Create MySQL connection pool
const pool = mysql.createPool(config);

module.exports = {
  config,
  connectionOptions,
  pool
};
