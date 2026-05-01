import dotenv from 'dotenv';
import sql from 'mssql';

dotenv.config();
const config = {
  user: process.env.LIVE_DB_USER,
  password: process.env.LIVE_DB_PASSWORD,
  server: process.env.LIVE_DB_SERVER,
  database: process.env.LIVE_DB_DATABASE,
  options: {
    encrypt: false,
    trustServerCertificate: true,
    instancename: 'VJDLIVESERVER',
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

const connectToLiveDatabase = async () => {
  if (!pool) {
    try {
      pool = await new sql.ConnectionPool(config).connect();
      if (pool.connecting) {
        console.log('Connecting to Live Database');
      } else if (pool.connected) {
        console.log('Live Database Connected');
      }
    } catch (error) {
      console.error('Live Database connection failed:', error);
      throw error;
    }
  }
  return pool;
};
export default connectToLiveDatabase;
