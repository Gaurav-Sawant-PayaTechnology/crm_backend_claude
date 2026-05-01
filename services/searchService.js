import pgPool from '../db/dbPgAdmin.js';
import connectToDatabase from '../db/dbConfig.js';
import sql from 'mssql';

// -------------------------------------
// RM Role Services (MSSQL-based)
// -------------------------------------

export const getAllRmCustomers = async ({ searchTerm, user }) => {
  const pool = await connectToDatabase();
  const result = await pool
    .request()
    .input('searchTerm', sql.VarChar, searchTerm?.toLowerCase())
    .input('rmId', sql.Int, user.id).query(`
      SELECT id, name, '/customers/' + CAST(id AS VARCHAR) AS page, name AS pageTitle
      FROM customers
      WHERE LOWER(name) LIKE '%' + @searchTerm + '%' AND assignedRmId = @rmId
    `);
  return result.recordset;
};

export const getAllRecentLogins = async ({ searchTerm }) => {
  const pool = await connectToDatabase();
  const result = await pool.request().input('searchTerm', sql.VarChar, searchTerm?.toLowerCase())
    .query(`
      SELECT id, username, '/logins/' + CAST(id AS VARCHAR) AS page, username AS pageTitle
      FROM logins
      WHERE LOWER(username) LIKE '%' + @searchTerm + '%' OR LOWER(ipAddress) LIKE '%' + @searchTerm + '%'
    `);
  return result.recordset;
};

export const getAllLeadsByRmId = async ({ id, searchTerm }) => {
  const pool = await connectToDatabase();
  const result = await pool
    .request()
    .input('searchTerm', sql.VarChar, searchTerm?.toLowerCase())
    .input('rmId', sql.Int, id).query(`
      SELECT id, name, '/leads/' + CAST(id AS VARCHAR) AS page, name AS pageTitle
      FROM leads
      WHERE LOWER(name) LIKE '%' + @searchTerm + '%' AND assignedRmId = @rmId
    `);
  return result.recordset;
};

// -------------------------------------
// Admin / Super Admin Services (MSSQL)
// -------------------------------------

export const getAllCustomers = async ({ searchTerm }) => {
  const pool = await connectToDatabase();
  const result = await pool.request().input('searchTerm', sql.VarChar, searchTerm?.toLowerCase())
    .query(`
      SELECT id, name, '/customers/' + CAST(id AS VARCHAR) AS page, name AS pageTitle
      FROM customers
      WHERE LOWER(name) LIKE '%' + @searchTerm + '%'
    `);
  return result.recordset;
};

export const getAllLeadsByAdminId = async ({ id, searchTerm }) => {
  const pool = await connectToDatabase();
  const result = await pool
    .request()
    .input('searchTerm', sql.VarChar, searchTerm?.toLowerCase())
    .input('adminId', sql.Int, id).query(`
      SELECT id, name, '/leads/' + CAST(id AS VARCHAR) AS page, name AS pageTitle
      FROM leads
      WHERE LOWER(name) LIKE '%' + @searchTerm + '%' AND createdBy = @adminId
    `);
  return result.recordset;
};

export const getSingupCustomers = async ({ searchTerm }) => {
  const pool = await connectToDatabase();
  const result = await pool.request().input('searchTerm', sql.VarChar, searchTerm?.toLowerCase())
    .query(`
      SELECT id, name, '/signups/' + CAST(id AS VARCHAR) AS page, name AS pageTitle
      FROM customers
      WHERE LOWER(name) LIKE '%' + @searchTerm + '%' AND status = 'signup'
    `);
  return result.recordset;
};

export const getQueriesAndDetails = async ({ searchTerm }) => {
  const pool = await connectToDatabase();
  const result = await pool.request().input('searchTerm', sql.VarChar, searchTerm?.toLowerCase())
    .query(`
      SELECT id, subject AS name, '/queries/' + CAST(id AS VARCHAR) AS page, subject AS pageTitle
      FROM queries
      WHERE LOWER(subject) LIKE '%' + @searchTerm + '%' OR LOWER(message) LIKE '%' + @searchTerm + '%'
    `);
  return result.recordset;
};

export const getBankDetailsCustomers = async ({ searchTerm }) => {
  const pool = await connectToDatabase();
  const result = await pool.request().input('searchTerm', sql.VarChar, searchTerm?.toLowerCase())
    .query(`
      SELECT id, name, '/bank-details/' + CAST(id AS VARCHAR) AS page, name AS pageTitle
      FROM customers
      WHERE LOWER(bankAccountNumber) LIKE '%' + @searchTerm + '%'
    `);
  return result.recordset;
};

export const getAllRmByAdminId = async ({ searchTerm }) => {
  const pool = await connectToDatabase();
  const result = await pool.request().input('searchTerm', sql.VarChar, searchTerm?.toLowerCase())
    .query(`
      SELECT id, name, '/rms/' + CAST(id AS VARCHAR) AS page, name AS pageTitle
      FROM users
      WHERE role = 'RM' AND LOWER(name) LIKE '%' + @searchTerm + '%'
    `);
  return result.recordset;
};

// -------------------------------------
// PostgreSQL Example (Sales App)
// -------------------------------------

export const getSalesAppCustomers = async ({ searchTerm }) => {
  const client = await pgPool.connect();
  try {
    const res = await client.query(
      `SELECT id, name, '/sales/customers/' || id AS page, name AS pageTitle
       FROM sales_customers
       WHERE name ILIKE $1`,
      [`%${searchTerm}%`]
    );
    return res.rows;
  } finally {
    client.release();
  }
};
