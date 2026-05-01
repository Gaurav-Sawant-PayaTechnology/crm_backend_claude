import sql from 'mssql';
import { v4 as uuid } from 'uuid';
import dotenv from 'dotenv';
dotenv.config();

// ---------- CONFIG ----------
const cfg = {
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  server: process.env.DB_SERVER,
  database: process.env.DB_DATABASE,
  // Feel free to tune pool size here
  pool: { max: 10, min: 0, idleTimeoutMillis: 30_000 },
  options: { encrypt: false, trustServerCertificate: true },
};

// ---------- STATE ----------
let pool; // singleton for this process
let lastHealthCheck = 0; //simple throttle

// ---------- LOW‑LEVEL LOGGING ----------
function logPool(tag) {
  if (!pool) {
    console.log(`[${tag}] <no pool>`);
    return;
  }
  const t = pool.pool; // the underlying Tarn.js pool
  console.log(
    `[${tag}] id=${pool.__id} ` +
      `connected=${pool.connected} connecting=${pool.connecting} closed=${pool.closePending} | ` +
      `used=${t?.numUsed()} free=${t?.numFree()} pending=${t?.numPendingAcquires()} creating=${t?.numPendingCreates()}`
  );
}

async function getPool() {
  if (!pool || pool.closePending || pool.connected === false) {
    // (Re)create and connect
    pool = new sql.ConnectionPool(cfg);
    pool.__id = uuid(); // custom identifier purely for logging
    pool.on('error', async (err) => {
      console.error(`[POOL‑ERROR] ${err}`);
      logPool('error‑handler');
      try {
        await pool.close();
      } catch (error) {
        console.log('error', error);
      }
      pool = null; // force fresh connect next time
    });
    await pool.connect(); // IMPORTANT – actually opens first physical connection
    logPool('connect');
  }
  return pool;
}

// 3.1 Normal query -------------------------------------------
export async function simpleQuery() {
  const p = await getPool();
  const { recordset } = await p.request().query('SELECT 1 AS n');
  console.log('SELECT 1 ->', recordset);
  logPool('simpleQuery‑end');
}

// 3.2 Forced ECONNCLOSED error -------------------------------
export async function forceClosedError() {
  const p = await getPool();
  await p.close(); // deliberately close every connection
  logPool('after‑manual‑close');
  try {
    await p.request().query('SELECT 2 AS n'); // will throw
  } catch (e) {
    console.error('EXPECTED‑ERROR', e.code); // ECONNCLOSED
  }
}

// 3.3 Invalid SQL to prove pool survives ---------------------
export async function invalidSql() {
  const p = await getPool();
  try {
    await p.request().query('SELECT * FROM definitely_not_a_table');
  } catch (e) {
    console.error('Simulated syntax error:', e.number);
  }
  logPool('after‑bad‑sql'); // pool is still healthy
}

// 3.4 Graceful application shutdown --------------------------
export async function gracefulShutdown() {
  if (pool) {
    await pool.close();
    console.log('Pool closed gracefully');
  }
  logPool('shutdown');
}

(async () => {
  console.log('\n--- 1. first connect');
  await simpleQuery();

  console.log('\n--- 2. reuse same pool');
  await simpleQuery(); // reuses without reconnecting

  console.log('\n--- 3. simulate ECONNCLOSED');
  await forceClosedError(); // pool now null inside error handler

  console.log('\n--- 4. automatic self‑healing');
  await simpleQuery(); // getPool() creates a brand‑new pool

  console.log('\n--- 5. syntax error but pool lives on');
  await invalidSql();

  console.log('\n--- 6. again simple query');
  await simpleQuery(); // getPool() creates a brand‑new pool

  console.log('\n--- 7. graceful shutdown');
  await gracefulShutdown();
})();
