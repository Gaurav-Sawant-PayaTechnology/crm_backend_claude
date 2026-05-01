import dotenv from 'dotenv';
import sql from 'mssql';
import { v4 as uuid } from 'uuid';

dotenv.config();
const config = {
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  server: process.env.DB_SERVER,
  database: process.env.DB_DATABASE,
  options: {
    encrypt: false,
    trustServerCertificate: true,
    instancename: 'VJSERVER',
    enableArithAbort: true,
    trustedConnection: false,
    charset: 'UTF-8',
  },

  pool: {
    max: 20,
    min: 0,
    idleTimeoutMillis: 30000,
    acquireTimeoutMillis: 20000, // Increase idle timeout if needed
  },
  requestTimeout: 30000, // Set timeout to 30 seconds
  connectionTimeout: 30000, // Set connection timeout to 30 seconds
  cancelTimeout: 10000,
};
const fos_config = {
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  server: process.env.DB_SERVER,
  database: process.env.DB_FOS_DATABASE,
  options: {
    encrypt: false,
    trustServerCertificate: true,
    instancename: 'VJSERVER',
    enableArithAbort: true,
    trustedConnection: false,
    charset: 'UTF-8',
  },

  pool: {
    max: 10,
    min: 0,
    idleTimeoutMillis: 60000,
    acquireTimeoutMillis: 60000, // Increase idle timeout if needed
  },
  requestTimeout: 60000, // Set timeout to 30 seconds
  connectionTimeout: 60000, // Set connection timeout to 30 seconds
  cancelTimeout: 10000,
};

let pool;
let fosPool;

// ─── LOGGING HELPER ──────────────────────────────────────────────────────────
function logPool(tag) {
  if (!pool) return console.log(`[${tag}] <no pool>`);
  const t = pool.pool; // underlying Tarn.js pool
  console.log(
    `[${tag}] id=${pool.__id} ` +
      `connected=${pool.connected} connecting=${pool.connecting} closing=${pool.closePending} | ` +
      `used=${t?.numUsed()} free=${t?.numFree()} pending=${t?.numPendingAcquires()} creating=${t?.numPendingCreates()}`
  );
}

const connectToDatabase = async () => {
  if (!pool || pool.closePending || pool.connected === false) {
    pool = new sql.ConnectionPool(config);
    pool.__id = uuid();

    pool.on('error', async (err) => {
      console.error('SQL Pool Error:', err);
      logPool('on-error');
      try {
        await pool.close();
      } catch (e) {
        console.error('Error closing pool after error:', e);
      }
      pool = null; // reset to force reconnect
    });

    try {
      await pool.connect();
      logPool('on-connect');
      if (pool.connecting) {
        console.log('⏳ Connecting to Database...');
      } else if (pool.connected) {
        console.log('✅ MSSQL Database Connected Successfully!');
      }
    } catch (error) {
      console.error('Database connection failed:', error);
      logPool('on-error');
      pool = null;
      throw error;
    }
  }
  return pool;
};
export const connectToFosDatabase = async () => {
  if (!fosPool) {
    fosPool = await new sql.ConnectionPool(fos_config).connect();
    try {
      // console.log('config', config)
      if (fosPool.connecting) {
        console.log('Connecting to Database');
      } else if (fosPool.connected) {
        console.log('Database Connected');
      }
    } catch (error) {
      console.error('Database connection failed:', error);
      throw error;
    }
  }
  return fosPool;
};
const closeDatabaseConnection = async () => {
  if (pool) {
    try {
      await pool.close();
      console.log('Database connection pool closed.');
    } catch (error) {
      console.error('Error closing database connection pool:', error);
    }
  }
};

// Handle app shutdown gracefully

process.on('SIGINT', async () => {
  console.log('Received SIGINT. Shutting down gracefully...');
  await closeDatabaseConnection();
  process.exit(0);
});

process.on('SIGTERM', async () => {
  console.log('Received SIGTERM. Shutting down gracefully...');
  await closeDatabaseConnection();
  process.exit(0);
});

process.on('exit', async () => {
  await closeDatabaseConnection();
});

export default connectToDatabase;
