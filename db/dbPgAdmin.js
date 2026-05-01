import pkg from 'pg';
const { Pool } = pkg;

const pgPool = new Pool({
  user: process.env.USERPG,
  host: process.env.HOSTPG,
  database: process.env.DATABASEPG,
  password: process.env.PASSWORDPG,
  port: process.env.PORTPG,
});

export const connectToSalesAppPgAdmin = async () => {
  try {
    const client = await pgPool.connect();
    console.log('Connected to PostgreSQL successfully');
    client.release();
  } catch (error) {
    console.error('Error connecting to PostgreSQL', error);
  }
};

export default pgPool;
