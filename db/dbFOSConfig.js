import dotenv from 'dotenv';
import sql from 'mssql';

dotenv.config();

const fosConfig = {
  user: process.env.DB_USER_FOS,
  password: process.env.DB_PASSWORD_FOS,
  server: process.env.DB_SERVER_FOS,
  database: process.env.DB_DATABASE_FOS,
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
    acquireTimeoutMillis: 60000,
  },
  requestTimeout: 60000,
  connectionTimeout: 60000,
  cancelTimeout: 10000,
};

let fosPool;

const connectToFosDatabase = async () => {
  if (!fosPool) {
    fosPool = await new sql.ConnectionPool(fosConfig).connect();
    try {
      if (fosPool.connecting) {
        console.log('(fos) Connecting to FOS Database...');
      } else if (fosPool.connected) {
        console.log('(fos) Connected to FOS Database');
      }
    } catch (error) {
      console.error('(fos) FOS DB connection failed:', error);
      throw error;
    }
  }
  return fosPool;
};

const closeFosConnection = async () => {
  if (fosPool) {
    try {
      await fosPool.close();
      console.log('(fos) FOS DB connection closed.');
    } catch (error) {
      console.error('(fos) Error closing FOS DB connection:', error);
    }
  }
};

process.on('SIGINT', async () => {
  console.log('SIGINT: Closing FOS DB connection...');
  await closeFosConnection();
  process.exit(0);
});

process.on('SIGTERM', async () => {
  console.log('SIGTERM: Closing FOS DB connection...');
  await closeFosConnection();
  process.exit(0);
});

process.on('exit', async () => {
  await closeFosConnection();
});

export default connectToFosDatabase;
