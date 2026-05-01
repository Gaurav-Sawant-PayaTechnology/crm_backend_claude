import connectToDatabase from '../../db/dbConfig.js';

export const globalSearchAcrossDashboard = async (req, res) => {
  const { search } = req.body;

  if (!search || search.trim() === '') {
    return res.status(400).json({ success: false, message: 'Search term is required' });
  }

  try {
    const pool = await connectToDatabase();

    const [allCustomers, rmCustomers, recentLogins, leads, signups, queries, bankDetails, rms] =
      await Promise.all([
        searchAllCustomers(pool, search),
        searchRmCustomers(pool, search),
        searchRecentLogins(pool, search),
        searchLeads(pool, search),
        searchSignups(pool, search),
        searchQueries(pool, search),
        searchBankDetails(pool, search),
        searchRMUsers(pool, search),
      ]);

    res.status(200).json({
      success: true,
      results: [
        { tab: 'All Customers', matches: allCustomers },
        { tab: 'RM Customers', matches: rmCustomers },
        { tab: 'Recent Logins', matches: recentLogins },
        { tab: 'Leads', matches: leads },
        { tab: 'Signups', matches: signups },
        { tab: 'Customer Queries', matches: queries },
        { tab: 'Bank Details', matches: bankDetails },
        { tab: 'Relationship Managers', matches: rms },
      ],
    });
  } catch (error) {
    console.error('Error in Global Search:', error);
    res
      .status(500)
      .json({ success: false, message: 'Internal Server Error', error: error.message });
  }
};

const searchAllCustomers = async (pool, search) => {
  const query = `
      SELECT id, name
      FROM customers
      WHERE name LIKE '%' + @search + '%' OR CAST(id AS NVARCHAR) LIKE '%' + @search + '%'
      ORDER BY created_at DESC
      OFFSET 0 ROWS FETCH NEXT 5 ROWS ONLY;
    `;
  const result = await pool.request().input('search', search).query(query);
  return result.recordset;
};

const searchRmCustomers = async (pool, search) => {
  const query = `
      SELECT id, name
      FROM customers
      WHERE (is_verified = 1 OR is_verified = 0)
      AND (name LIKE '%' + @search + '%' OR CAST(id AS NVARCHAR) LIKE '%' + @search + '%')
      ORDER BY created_at DESC
      OFFSET 0 ROWS FETCH NEXT 5 ROWS ONLY;
    `;
  const result = await pool.request().input('search', search).query(query);
  return result.recordset;
};

const searchRecentLogins = async (pool, search) => {
  const query = `
      SELECT customers.id, customers.name
      FROM customers
      INNER JOIN otp_codes ON customers.id = otp_codes.user_id
      WHERE otp_codes.is_used = 1
        AND (customers.name LIKE '%' + @search + '%' OR CAST(customers.id AS NVARCHAR) LIKE '%' + @search + '%')
      GROUP BY customers.id, customers.name
      ORDER BY MAX(otp_codes.created_at) DESC
      OFFSET 0 ROWS FETCH NEXT 5 ROWS ONLY;
    `;
  const result = await pool.request().input('search', search).query(query);
  return result.recordset;
};

const searchLeads = async (pool, search) => {
  const query = `
      SELECT id, name, lead_name_asper_pan
      FROM leads
      WHERE 
        name LIKE '%' + @search + '%' 
        OR lead_name_asper_pan LIKE '%' + @search + '%'
        OR CAST(id AS NVARCHAR) LIKE '%' + @search + '%'
      ORDER BY id DESC
      OFFSET 0 ROWS FETCH NEXT 5 ROWS ONLY;
    `;
  const result = await pool.request().input('search', search).query(query);
  return result.recordset;
};

const searchSignups = async (pool, search) => {
  const query = `
      SELECT id, name
      FROM sign_up_customers
      WHERE name LIKE '%' + @search + '%' OR CAST(id AS NVARCHAR) LIKE '%' + @search + '%'
      ORDER BY id DESC
      OFFSET 0 ROWS FETCH NEXT 5 ROWS ONLY;
    `;
  const result = await pool.request().input('search', search).query(query);
  return result.recordset;
};

const searchQueries = async (pool, search) => {
  const query = `
      SELECT id, first_name AS name
      FROM customer_queries
      WHERE first_name LIKE '%' + @search + '%' OR CAST(id AS NVARCHAR) LIKE '%' + @search + '%'
      ORDER BY id DESC
      OFFSET 0 ROWS FETCH NEXT 5 ROWS ONLY;
    `;
  const result = await pool.request().input('search', search).query(query);
  return result.recordset;
};

const searchBankDetails = async (pool, search) => {
  const query = `
      SELECT log_id AS id, user_name AS name
      FROM transaction_audit_logs
      WHERE verification_status = 'FAIL'
      AND (user_name LIKE '%' + @search + '%' OR CAST(log_id AS NVARCHAR) LIKE '%' + @search + '%')
      ORDER BY created_at DESC
      OFFSET 0 ROWS FETCH NEXT 5 ROWS ONLY;
    `;
  const result = await pool.request().input('search', search).query(query);
  return result.recordset;
};

const searchRMUsers = async (pool, search) => {
  const query = `
      SELECT id, CONCAT(first_name, ' ', last_name) AS name
      FROM admin_users
      WHERE role = 'RM'
      AND (first_name LIKE '%' + @search + '%' OR last_name LIKE '%' + @search + '%' OR CAST(id AS NVARCHAR) LIKE '%' + @search + '%')
      ORDER BY id DESC
      OFFSET 0 ROWS FETCH NEXT 5 ROWS ONLY;
    `;
  const result = await pool.request().input('search', search).query(query);
  return result.recordset;
};
