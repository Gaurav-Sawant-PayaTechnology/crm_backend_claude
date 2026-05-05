import sql from 'mssql';
import connectToDatabase from '../../db/dbConfig.js';
import bcrypt from 'bcrypt';
import generateToken from '../../utils/generateJwt.js';
import { encryptData } from '../../utils/encryptDecrypt.js';
import {
  getNextUser,
  handleWhatsAppMessaging,
  addLeadToSalesApp,
} from '../customerControllers/leadsController.js';

// ─── SUPER ADMIN: Create CRM Head ─────────────────────────────────────────────
export const createCrmHead = async (req, res) => {
  const { email, password, first_name, last_name, mobileNo, username } = req.body;

  if (!email || !password || !first_name || !last_name) {
    return res.status(400).json({ message: 'Email, password, first_name, last_name are required' });
  }

  try {
    const pool = await connectToDatabase();

    const existing = await pool
      .request()
      .input('email', sql.NVarChar, email)
      .query('SELECT id FROM admin_users WHERE email = @email');

    if (existing.recordset.length > 0) {
      return res.status(409).json({ message: 'Email already exists' });
    }

    const hashedPassword = await bcrypt.hash(password, 10);

    const result = await pool
      .request()
      .input('email', sql.NVarChar, email)
      .input('password', sql.NVarChar, hashedPassword)
      .input('first_name', sql.NVarChar, first_name)
      .input('last_name', sql.NVarChar, last_name)
      .input('mobileNo', sql.NVarChar, mobileNo || null)
      .input('username', sql.NVarChar, username || null)
      .input('role', sql.NVarChar, 'CRM Head')
      .query(`
        INSERT INTO admin_users (email, password, first_name, last_name, mobileNo, username, role, is_active, created_at, updated_at)
        OUTPUT INSERTED.*
        VALUES (@email, @password, @first_name, @last_name, @mobileNo, @username, @role, 1, GETDATE(), GETDATE())
      `);

    const newUser = result.recordset[0];
    delete newUser.password;

    return res.status(201).json({ message: 'CRM Head created successfully', data: newUser });
  } catch (error) {
    console.error('createCrmHead error:', error);
    return res.status(500).json({ message: 'Server error', error: error.message });
  }
};

// ─── CRM HEAD: Create Team Member (CRM User) ──────────────────────────────────
export const createTeamMember = async (req, res) => {
  const { email, password, first_name, last_name, mobileNo, username } = req.body;
  const crmHeadId = req.user.userId;

  if (!email || !password || !first_name || !last_name) {
    return res.status(400).json({ message: 'Email, password, first_name, last_name are required' });
  }

  try {
    const pool = await connectToDatabase();

    const existing = await pool
      .request()
      .input('email', sql.NVarChar, email)
      .query('SELECT id FROM admin_users WHERE email = @email');

    if (existing.recordset.length > 0) {
      return res.status(409).json({ message: 'Email already exists' });
    }

    const hashedPassword = await bcrypt.hash(password, 10);

    const result = await pool
      .request()
      .input('email', sql.NVarChar, email)
      .input('password', sql.NVarChar, hashedPassword)
      .input('first_name', sql.NVarChar, first_name)
      .input('last_name', sql.NVarChar, last_name)
      .input('mobileNo', sql.NVarChar, mobileNo || null)
      .input('username', sql.NVarChar, username || null)
      .input('role', sql.NVarChar, 'CRM User')
      .input('parent_id', sql.Int, crmHeadId)
      .query(`
        INSERT INTO admin_users (email, password, first_name, last_name, mobileNo, username, role, parent_id, is_active, created_at, updated_at)
        OUTPUT INSERTED.*
        VALUES (@email, @password, @first_name, @last_name, @mobileNo, @username, @role, @parent_id, 1, GETDATE(), GETDATE())
      `);

    const newUser = result.recordset[0];
    delete newUser.password;

    return res.status(201).json({ message: 'Team member created successfully', data: newUser });
  } catch (error) {
    console.error('createTeamMember error:', error);
    return res.status(500).json({ message: 'Server error', error: error.message });
  }
};

// ─── SUPER ADMIN: Update Reporting Manager (parent_id) ───────────────────────
export const updateManager = async (req, res) => {
  const { userId, newManagerId } = req.body;

  if (!userId || !newManagerId) {
    return res.status(400).json({ message: 'userId and newManagerId are required' });
  }

  try {
    const pool = await connectToDatabase();

    // Verify the new manager is a CRM Head
    const managerCheck = await pool
      .request()
      .input('id', sql.Int, newManagerId)
      .query("SELECT id, role FROM admin_users WHERE id = @id AND role = 'CRM Head'");

    if (managerCheck.recordset.length === 0) {
      return res.status(400).json({ message: 'New manager must be a CRM Head' });
    }

    await pool
      .request()
      .input('userId', sql.Int, userId)
      .input('parent_id', sql.Int, newManagerId)
      .query('UPDATE admin_users SET parent_id = @parent_id, updated_at = GETDATE() WHERE id = @userId');

    return res.status(200).json({ message: 'Reporting manager updated successfully' });
  } catch (error) {
    console.error('updateManager error:', error);
    return res.status(500).json({ message: 'Server error', error: error.message });
  }
};

// ─── SUPER ADMIN: Get All Admin Users ─────────────────────────────────────────
export const getAllUsers = async (req, res) => {
  try {
    const pool = await connectToDatabase();

    const result = await pool.request().query(`
      SELECT
        u.id, u.username, u.email, u.first_name, u.last_name, u.role,
        u.parent_id, u.mobileNo, u.is_active, u.created_at,
        m.first_name + ' ' + m.last_name AS manager_name,
        m.role AS manager_role
      FROM admin_users u
      LEFT JOIN admin_users m ON u.parent_id = m.id
      WHERE u.role IN ('CRM Head', 'CRM User')
      ORDER BY u.role, u.first_name
    `);

    return res.status(200).json({ message: 'success', data: result.recordset });
  } catch (error) {
    console.error('getAllUsers error:', error);
    return res.status(500).json({ message: 'Server error', error: error.message });
  }
};

// ─── CRM HEAD: Get Own Team Members ───────────────────────────────────────────
export const getTeamMembers = async (req, res) => {
  const crmHeadId = req.user.userId;

  try {
    const pool = await connectToDatabase();

    const result = await pool
      .request()
      .input('parent_id', sql.Int, crmHeadId)
      .query(`
        SELECT
          u.id, u.username, u.email, u.first_name, u.last_name,
          u.role, u.mobileNo, u.is_active, u.created_at,
          (SELECT COUNT(*) FROM leads l WHERE l.employee_id = u.username) AS total_leads
        FROM admin_users u
        WHERE u.parent_id = @parent_id AND u.role = 'CRM User'
        ORDER BY u.first_name
      `);

    return res.status(200).json({ message: 'success', data: result.recordset });
  } catch (error) {
    console.error('getTeamMembers error:', error);
    return res.status(500).json({ message: 'Server error', error: error.message });
  }
};

// ─── SEARCH employee_details (CRM dept) ───────────────────────────────────────
export const searchCrmEmployees = async (req, res) => {
  const { q } = req.query;

  try {
    const pool = await connectToDatabase();

    const search = `%${q || ''}%`;
    const result = await pool
      .request()
      .input('search', sql.NVarChar, search)
      .query(`
        SELECT TOP 25
          employee_id, first_name, last_name, company_email_id,
          office_mobile_no, group_name, short_group_name
        FROM employee_details
        WHERE short_group_name = 'CRM'
          AND is_approved = 1
          AND (
            employee_id LIKE @search OR
            first_name LIKE @search OR
            last_name LIKE @search OR
            company_email_id LIKE @search
          )
        ORDER BY first_name
      `);

    return res.status(200).json({ message: 'success', data: result.recordset });
  } catch (error) {
    console.error('searchCrmEmployees error:', error);
    return res.status(500).json({ message: 'Server error', error: error.message });
  }
};

// ─── CRM HEAD: Add Lead on behalf of Employee ─────────────────────────────────
export const addLeadForEmployee = async (req, res) => {
  const {
    name, mobile, email, employee_id, project_id, location,
    budget, referred_by, leadRelationship, country_code,
    unit_type, referred_projects,
    // Tab 0 (Existing VJ Customer) fields
    userId, unitId, cuProject, cuWing,
    // Referrer contact info (for WhatsApp/KYC messaging)
    referredByMobile, referredByEmail, referredByCountryCode,
    // Customer contact info (Tab 0 only)
    customerEmail, customerCountryCode, customerMobileNumber, customerFullPhoneNumber,
    type: leadType,
  } = req.body;

  const crmHeadId = req.user.userId;

  if (!name || !mobile || !employee_id) {
    return res.status(400).json({ message: 'name, mobile, and employee_id are required' });
  }

  const isCustomerType = leadType === 'CUSTOMER';
  let sm_id = 'NA';
  let sm_mobile = '0000000000';
  let sm_name = 'NA';
  let pool;
  let transaction;

  try {
    // ── SM assignment (same round-robin as registerLead) ──────────────────────
    if (project_id) {
      try {
        const smResult = await getNextUser(parseInt(project_id));
        sm_id = smResult.assigned_user;
        sm_mobile = smResult.sm_mobile;
        sm_name = smResult.sm_name;
      } catch (err) {
        console.warn('SM assignment skipped:', err.message);
      }
    }

    pool = await connectToDatabase();

    // ── RM lookup from admin_users_projects (Tab 0 — existing customer) ────────
    let rmId = crmHeadId;
    if (isCustomerType && cuProject && cuWing) {
      try {
        const rmResult = await pool
          .request()
          .input('projectName', sql.VarChar, cuProject)
          .input('wing', sql.VarChar, cuWing)
          .query(`
            SELECT TOP 1 admin_user_id
            FROM admin_users_projects
            WHERE project_name = @projectName AND wing_name = @wing
          `);
        if (rmResult.recordset.length > 0) rmId = rmResult.recordset[0].admin_user_id;
      } catch (err) {
        console.warn('RM lookup failed, using CRM Head as RM:', err.message);
      }
    }

    // ── Fetch RM details for WhatsApp messaging ────────────────────────────────
    let rmDetails = null;
    try {
      const rmRes = await pool.request().input('rmId', sql.Int, rmId).query(`
        SELECT id, first_name, last_name, email, mobileNo, role
        FROM admin_users WHERE id = @rmId
      `);
      if (rmRes.recordset.length > 0) rmDetails = rmRes.recordset[0];
    } catch (err) {
      console.warn('RM details fetch failed:', err.message);
    }

    // ── Transaction: INSERT lead + notification ────────────────────────────────
    transaction = new sql.Transaction(pool);
    await transaction.begin();

    const insertResult = await transaction
      .request()
      .input('name', sql.NVarChar, name)
      .input('mobile', sql.NVarChar, mobile)
      .input('email', sql.NVarChar, email || null)
      .input('employee_id', sql.NVarChar, String(employee_id))
      .input('rm_id', sql.Int, rmId)
      .input('project_id', sql.Int, project_id ? parseInt(project_id) : null)
      .input('user_id', sql.Int, userId ? parseInt(userId) : null)
      .input('unit_id', sql.Int, unitId ? parseInt(unitId) : 0)
      .input('location', sql.NVarChar, location || null)
      .input('budget', sql.NVarChar, budget || null)
      .input('referred_by', sql.NVarChar, referred_by || null)
      .input('leadRelationship', sql.NVarChar, leadRelationship || null)
      .input('country_code', sql.NVarChar, (country_code || '+91').replace('+', ''))
      .input('unit_type', sql.NVarChar, unit_type || null)
      .input('referred_projects', sql.NVarChar, referred_projects || null)
      .input('sm_id', sql.VarChar, String(sm_id))
      .input('sm_name', sql.VarChar, sm_name)
      .input('lead_type', sql.NVarChar, leadType || 'FRIEND/RELATIVE')
      .query(`
        INSERT INTO leads
          (name, mobile, email, employee_id, rm_id, project_id, user_id, unit_id,
           location, budget, referred_by, leadRelationship, country_code,
           unit_type, referred_projects, sm_relationship_table_id, sm_name,
           status, type, created_at)
        OUTPUT INSERTED.*
        VALUES
          (@name, @mobile, @email, @employee_id, @rm_id, @project_id, @user_id, @unit_id,
           @location, @budget, @referred_by, @leadRelationship, @country_code,
           @unit_type, @referred_projects, @sm_id, @sm_name,
           'Referral Sent', @lead_type, GETDATE())
      `);

    if (insertResult.rowsAffected[0] !== 1) {
      await transaction.rollback();
      return res.status(500).json({ message: 'Failed to insert lead' });
    }

    const lead = insertResult.recordset[0];
    const leadId = lead.id;

    // ── Notification (only when we have a customer user_id) ───────────────────
    if (userId) {
      try {
        await transaction
          .request()
          .input('description', sql.NVarChar,
            `New lead added: ${name} by CRM employee ${employee_id}`)
          .input('notifType', sql.VarChar, 'NEW_LEAD_ADDED')
          .input('notifStatus', sql.VarChar, 'UNREAD')
          .input('statusCode', sql.Int, 0)
          .input('user_id', sql.Int, parseInt(userId))
          .query(`
            INSERT INTO rnlNotification (description, type, status, statusCode, user_id)
            VALUES (@description, @notifType, @notifStatus, @statusCode, @user_id)
          `);
      } catch (err) {
        console.warn('Notification insert failed:', err.message);
      }
    }

    await transaction.commit();

    // ── Post-commit: KYC + WhatsApp + Sales App (fire-and-forget) ────────────
    const encryptedLeadId = encryptData(leadId.toString());
    const record = { ...lead, referredByMobile };

    // For non-self: sends KYC link to lead/SM/referrer/customer/RM.
    //   addLeadToSalesApp is deferred — kycController calls it after KYC completion.
    // For self: handleWhatsAppMessaging calls addLeadToSalesApp directly (no KYC needed).
    handleWhatsAppMessaging({
      leadRelationship,
      referralName: name,
      mobileNo: mobile,
      referredBy: referred_by,
      referredByMobile,
      referredByEmail,
      referredByCountryCode,
      email,
      sm_mobile,
      encryptedLeadId,
      userId: userId ? parseInt(userId) : null,
      record,
      type: leadType || 'FRIEND/RELATIVE',
      customerEmail,
      customerCountryCode,
      customerMobileNumber,
      customerFullPhoneNumber,
      rmDetails,
    }).catch(err => console.error('WhatsApp/KYC messaging failed:', err.message));

    return res.status(201).json({ message: 'Lead added successfully', data: lead });
  } catch (error) {
    if (transaction) {
      try { await transaction.rollback(); } catch (_) {}
    }
    console.error('addLeadForEmployee error:', error);
    return res.status(500).json({ message: 'Server error', error: error.message });
  }
};

// ─── CRM HEAD: Get All Team Leads ─────────────────────────────────────────────
export const getTeamLeads = async (req, res) => {
  const crmHeadId = req.user.userId;

  try {
    const pool = await connectToDatabase();

    // Get all team members first
    const membersResult = await pool
      .request()
      .input('parent_id', sql.Int, crmHeadId)
      .query("SELECT username FROM admin_users WHERE parent_id = @parent_id AND role = 'CRM User'");

    const usernames = membersResult.recordset
      .map(m => m.username)
      .filter(Boolean)
      .map(u => `'${u.replace(/'/g, "''")}'`)
      .join(',');

    let leadsQuery = `
      SELECT
        l.id, l.name, l.mobile, l.email, l.employee_id, l.rm_id,
        l.project_id, l.location, l.budget, l.referred_by, l.status,
        l.leadRelationship, l.type, l.created_at, l.country_code,
        l.unit_type, l.referred_projects, l.user_id, l.unit_id,
        u.first_name + ' ' + u.last_name AS employee_name,
        u.email AS employee_email,
        mgr.first_name + ' ' + mgr.last_name AS rm_name
      FROM leads l
      LEFT JOIN admin_users u ON l.employee_id = u.username
      LEFT JOIN admin_users mgr ON l.rm_id = mgr.id
      WHERE l.rm_id = @crmHeadId
    `;

    if (usernames) {
      leadsQuery += ` OR l.employee_id IN (${usernames})`;
    }

    leadsQuery += ` ORDER BY l.created_at DESC`;

    const result = await pool
      .request()
      .input('crmHeadId', sql.Int, crmHeadId)
      .query(leadsQuery);

    return res.status(200).json({ message: 'success', data: result.recordset });
  } catch (error) {
    console.error('getTeamLeads error:', error);
    return res.status(500).json({ message: 'Server error', error: error.message });
  }
};

// ─── EMPLOYEE (CRM User): Get Own Leads ───────────────────────────────────────
export const getMyLeads = async (req, res) => {
  const userId = req.user.userId;

  try {
    const pool = await connectToDatabase();

    // Get current user's username (VJD ID)
    const userResult = await pool
      .request()
      .input('id', sql.Int, userId)
      .query('SELECT username FROM admin_users WHERE id = @id');

    if (userResult.recordset.length === 0) {
      return res.status(404).json({ message: 'User not found' });
    }

    const username = userResult.recordset[0].username;

    if (!username) {
      return res.status(200).json({ message: 'success', data: [] });
    }

    const result = await pool
      .request()
      .input('employee_id', sql.NVarChar, username)
      .query(`
        SELECT
          l.id, l.name, l.mobile, l.email, l.employee_id, l.rm_id,
          l.project_id, l.location, l.budget, l.referred_by, l.status,
          l.leadRelationship, l.type, l.created_at, l.country_code,
          l.unit_type, l.referred_projects, l.user_id, l.unit_id,
          mgr.first_name + ' ' + mgr.last_name AS rm_name,
          mgr.mobileNo AS rm_mobile
        FROM leads l
        LEFT JOIN admin_users mgr ON l.rm_id = mgr.id
        WHERE l.employee_id = @employee_id
        ORDER BY l.created_at DESC
      `);

    return res.status(200).json({ message: 'success', data: result.recordset });
  } catch (error) {
    console.error('getMyLeads error:', error);
    return res.status(500).json({ message: 'Server error', error: error.message });
  }
};

// ─── EMPLOYEE: Add Own Lead ────────────────────────────────────────────────────
export const addMyLead = async (req, res) => {
  const {
    name, mobile, email, project_id, location,
    budget, referred_by, leadRelationship, country_code,
    unit_type, referred_projects
  } = req.body;

  const userId = req.user.userId;

  if (!name || !mobile) {
    return res.status(400).json({ message: 'name and mobile are required' });
  }

  try {
    const pool = await connectToDatabase();

    const userResult = await pool
      .request()
      .input('id', sql.Int, userId)
      .query('SELECT username FROM admin_users WHERE id = @id');

    const employeeId = userResult.recordset[0]?.username || null;

    const result = await pool
      .request()
      .input('name', sql.NVarChar, name)
      .input('mobile', sql.NVarChar, mobile)
      .input('email', sql.NVarChar, email || null)
      .input('employee_id', sql.NVarChar, employeeId)
      .input('project_id', sql.Int, project_id || null)
      .input('location', sql.NVarChar, location || null)
      .input('budget', sql.NVarChar, budget || null)
      .input('referred_by', sql.NVarChar, referred_by || null)
      .input('leadRelationship', sql.NVarChar, leadRelationship || null)
      .input('country_code', sql.NVarChar, country_code || '+91')
      .input('unit_type', sql.NVarChar, unit_type || null)
      .input('referred_projects', sql.NVarChar, referred_projects || null)
      .input('status', sql.NVarChar, 'new')
      .input('type', sql.NVarChar, 'employee')
      .input('is_manual', sql.Int, 1)
      .query(`
        INSERT INTO leads
          (name, mobile, email, employee_id, project_id, location, budget,
           referred_by, leadRelationship, country_code, unit_type, referred_projects,
           status, type, is_manual, created_at)
        OUTPUT INSERTED.*
        VALUES
          (@name, @mobile, @email, @employee_id, @project_id, @location, @budget,
           @referred_by, @leadRelationship, @country_code, @unit_type, @referred_projects,
           @status, @type, @is_manual, GETDATE())
      `);

    return res.status(201).json({ message: 'Lead added successfully', data: result.recordset[0] });
  } catch (error) {
    console.error('addMyLead error:', error);
    return res.status(500).json({ message: 'Server error', error: error.message });
  }
};

// ─── CRM HEAD: Team Analytics ─────────────────────────────────────────────────
export const getTeamAnalytics = async (req, res) => {
  const crmHeadId = req.user.userId;

  try {
    const pool = await connectToDatabase();

    // Leads per employee
    const leadsPerEmployee = await pool
      .request()
      .input('rm_id', sql.Int, crmHeadId)
      .query(`
        SELECT
          u.first_name + ' ' + u.last_name AS employee_name,
          u.username AS employee_id,
          COUNT(l.id) AS total_leads,
          SUM(CASE WHEN l.status = 'new' THEN 1 ELSE 0 END) AS new_leads,
          SUM(CASE WHEN l.status = 'Approved' THEN 1 ELSE 0 END) AS approved_leads,
          SUM(CASE WHEN l.status = 'Rejected' THEN 1 ELSE 0 END) AS rejected_leads
        FROM admin_users u
        LEFT JOIN leads l ON l.employee_id = u.username
        WHERE u.parent_id = @rm_id AND u.role = 'CRM User'
        GROUP BY u.first_name, u.last_name, u.username
        ORDER BY total_leads DESC
      `);

    // Monthly trend (last 6 months)
    const monthlyTrend = await pool
      .request()
      .input('rm_id', sql.Int, crmHeadId)
      .query(`
        SELECT
          FORMAT(l.created_at, 'yyyy-MM') AS month,
          COUNT(l.id) AS total_leads
        FROM leads l
        INNER JOIN admin_users u ON l.employee_id = u.username
        WHERE u.parent_id = @rm_id
          AND l.created_at >= DATEADD(MONTH, -6, GETDATE())
        GROUP BY FORMAT(l.created_at, 'yyyy-MM')
        ORDER BY month
      `);

    // Status breakdown
    const statusBreakdown = await pool
      .request()
      .input('rm_id', sql.Int, crmHeadId)
      .query(`
        SELECT
          ISNULL(l.status, 'Unknown') AS status,
          COUNT(l.id) AS count
        FROM leads l
        INNER JOIN admin_users u ON l.employee_id = u.username
        WHERE u.parent_id = @rm_id OR l.rm_id = @rm_id
        GROUP BY l.status
      `);

    // Summary totals
    const totals = await pool
      .request()
      .input('rm_id', sql.Int, crmHeadId)
      .query(`
        SELECT
          COUNT(DISTINCT u.id) AS total_members,
          COUNT(l.id) AS total_leads,
          SUM(CASE WHEN l.status = 'new' THEN 1 ELSE 0 END) AS new_leads,
          SUM(CASE WHEN CAST(l.created_at AS DATE) = CAST(GETDATE() AS DATE) THEN 1 ELSE 0 END) AS today_leads
        FROM admin_users u
        LEFT JOIN leads l ON l.employee_id = u.username
        WHERE u.parent_id = @rm_id AND u.role = 'CRM User'
      `);

    return res.status(200).json({
      message: 'success',
      data: {
        leadsPerEmployee: leadsPerEmployee.recordset,
        monthlyTrend: monthlyTrend.recordset,
        statusBreakdown: statusBreakdown.recordset,
        totals: totals.recordset[0],
      },
    });
  } catch (error) {
    console.error('getTeamAnalytics error:', error);
    return res.status(500).json({ message: 'Server error', error: error.message });
  }
};

// ─── SUPER ADMIN: Analytics across all CRM Heads ──────────────────────────────
export const getAdminAnalytics = async (req, res) => {
  try {
    const pool = await connectToDatabase();

    const headsStats = await pool.request().query(`
      SELECT
        h.id, h.first_name + ' ' + h.last_name AS head_name,
        COUNT(DISTINCT m.id) AS team_size,
        COUNT(l.id) AS total_leads
      FROM admin_users h
      LEFT JOIN admin_users m ON m.parent_id = h.id AND m.role = 'CRM User'
      LEFT JOIN leads l ON l.employee_id = m.username
      WHERE h.role = 'CRM Head'
      GROUP BY h.id, h.first_name, h.last_name
      ORDER BY total_leads DESC
    `);

    const monthlyTrend = await pool.request().query(`
      SELECT
        FORMAT(l.created_at, 'yyyy-MM') AS month,
        COUNT(l.id) AS total_leads
      FROM leads l
      INNER JOIN admin_users u ON l.employee_id = u.username
      WHERE u.role = 'CRM User'
        AND l.created_at >= DATEADD(MONTH, -6, GETDATE())
      GROUP BY FORMAT(l.created_at, 'yyyy-MM')
      ORDER BY month
    `);

    return res.status(200).json({
      message: 'success',
      data: { headsStats: headsStats.recordset, monthlyTrend: monthlyTrend.recordset },
    });
  } catch (error) {
    console.error('getAdminAnalytics error:', error);
    return res.status(500).json({ message: 'Server error', error: error.message });
  }
};

// ─── Toggle user active status ─────────────────────────────────────────────────
export const toggleUserActive = async (req, res) => {
  const { userId, is_active } = req.body;

  if (!userId || is_active === undefined) {
    return res.status(400).json({ message: 'userId and is_active are required' });
  }

  try {
    const pool = await connectToDatabase();

    await pool
      .request()
      .input('id', sql.Int, userId)
      .input('is_active', sql.Bit, is_active ? 1 : 0)
      .query('UPDATE admin_users SET is_active = @is_active, updated_at = GETDATE() WHERE id = @id');

    return res.status(200).json({ message: 'User status updated' });
  } catch (error) {
    console.error('toggleUserActive error:', error);
    return res.status(500).json({ message: 'Server error', error: error.message });
  }
};
