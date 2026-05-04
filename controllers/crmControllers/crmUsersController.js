/**
 * crmUsersController.js
 * Handles CRM team management.
 * CRM users can be backed by admin_users (legacy) OR employee_details (new).
 * getCrmIdentity() resolves whichever applies for the current request.
 */

import sql from 'mssql';
import connectToDatabase from '../../db/dbConfig.js';
import {
  getCrmIdentity,
  getCrmUserByAdminId,
  buildHierarchyTree,
  getAllChildUserIds,
  getVisibleCrmUserIds,
  wouldCreateCycle,
} from '../../utils/crmHierarchy.js';

// ── GET /api/crm/users ────────────────────────────────────────
export const listCRMUsers = async (req, res) => {
  try {
    const crmUser = await getCrmIdentity(req);
    if (!crmUser) {
      return res.status(403).json({ success: false, message: 'You are not a CRM user' });
    }
    if (crmUser.role !== 'HEAD') {
      return res.status(403).json({ success: false, message: 'Only HEAD can list all CRM users' });
    }

    const page       = Math.max(1, parseInt(req.query.page)  || 1);
    const limit      = Math.min(100, parseInt(req.query.limit) || 50);
    const offset     = (page - 1) * limit;
    const search     = req.query.search     ? `%${req.query.search}%`     : null;
    const filterRole = req.query.filterRole || null;

    const pool = await connectToDatabase();
    const req1 = pool.request()
      .input('offset', sql.Int, offset)
      .input('limit',  sql.Int, limit);

    let where = 'WHERE 1=1';
    if (search) {
      req1.input('search', sql.NVarChar(300), search);
      where += ' AND (u.name LIKE @search OR u.email LIKE @search)';
    }
    if (filterRole) {
      req1.input('filterRole', sql.NVarChar(20), filterRole);
      where += ' AND u.role = @filterRole';
    }

    const { recordset } = await req1.query(`
      SELECT
        u.id, u.name, u.role, u.email, u.team_id,
        u.parent_id, u.employee_id,
        p.name AS parent_name
      FROM crm_users u
      LEFT JOIN crm_users p ON u.parent_id = p.id
      ${where}
      ORDER BY
        CASE u.role WHEN 'HEAD' THEN 1 WHEN 'SUB_HEAD' THEN 2 ELSE 3 END,
        u.name
      OFFSET @offset ROWS FETCH NEXT @limit ROWS ONLY
    `);

    const req2 = pool.request();
    if (search)     req2.input('search',     sql.NVarChar(300), search);
    if (filterRole) req2.input('filterRole', sql.NVarChar(20),  filterRole);

    const countResult = await req2.query(
      `SELECT COUNT(*) AS total FROM crm_users u ${where}`
    );
    const total = countResult.recordset[0].total;

    return res.json({ success: true, data: recordset, total, page, limit });
  } catch (err) {
    console.error('listCRMUsers:', err);
    return res.status(500).json({ success: false, message: 'Internal server error' });
  }
};

// ── POST /api/crm/users ───────────────────────────────────────
export const createCRMUser = async (req, res) => {
  try {
    const isAdmin = (req.user.role === 'admin' || req.user.role === 'Admin');
    const crmUser = await getCrmIdentity(req);
    const isCrmHead = crmUser?.role === 'HEAD';

    if (!isAdmin && !isCrmHead) {
      return res.status(403).json({
        success: false,
        message: 'Only an admin or CRM HEAD can add CRM users',
      });
    }

    const { role, parent_id } = req.body;
    let { name, email, employee_id } = req.body;

    if (!['HEAD', 'SUB_HEAD', 'MEMBER'].includes(role)) {
      return res.status(400).json({
        success: false,
        message: 'role must be HEAD, SUB_HEAD, or MEMBER',
      });
    }

    const pool = await connectToDatabase();

    // If employee_id given, resolve name/email from employee_details
    if (employee_id) {
      const empRes = await pool
        .request()
        .input('empId', sql.NVarChar(50), String(employee_id))
        .query(`
          SELECT first_name + ' ' + last_name AS full_name, company_email_id
          FROM   employee_details
          WHERE  employee_id = @empId
        `);

      if (!empRes.recordset.length) {
        return res.status(404).json({ success: false, message: 'Employee not found' });
      }

      name  = empRes.recordset[0].full_name;
      email = empRes.recordset[0].company_email_id;

      // Prevent adding the same employee twice
      const dupEmp = await pool
        .request()
        .input('empId', sql.NVarChar(50), String(employee_id))
        .query(`SELECT id FROM crm_users WHERE employee_id = @empId`);

      if (dupEmp.recordset.length) {
        return res.status(409).json({ success: false, message: 'This employee is already a CRM user' });
      }
    }

    if (!name || !name.trim()) {
      return res.status(400).json({ success: false, message: 'name is required' });
    }

    // Validate parent for SUB_HEAD and MEMBER
    if (role !== 'HEAD') {
      if (!parent_id) {
        return res.status(400).json({
          success: false,
          message: `parent_id is required for ${role}`,
        });
      }

      const parentResult = await pool
        .request()
        .input('parentId', sql.Int, Number(parent_id))
        .query(`SELECT id, role FROM crm_users WHERE id = @parentId`);

      if (!parentResult.recordset.length) {
        return res.status(404).json({ success: false, message: 'Parent user not found' });
      }

      const parentRole = parentResult.recordset[0].role;
      const requiredParentRole = role === 'MEMBER' ? 'SUB_HEAD' : 'HEAD';

      if (parentRole !== requiredParentRole) {
        return res.status(400).json({
          success: false,
          message: `A ${role} must have a ${requiredParentRole} as parent, not a ${parentRole}`,
        });
      }
    }

    // Prevent duplicate email (only when email is provided)
    if (email && email.trim()) {
      const dupEmail = await pool
        .request()
        .input('email', sql.NVarChar(150), email.trim())
        .query(`SELECT id FROM crm_users WHERE email = @email`);

      if (dupEmail.recordset.length) {
        return res.status(409).json({ success: false, message: 'Email already in use' });
      }
    }

    const insertResult = await pool
      .request()
      .input('name',       sql.NVarChar(100), name.trim())
      .input('email',      sql.NVarChar(150), email?.trim() || null)
      .input('role',       sql.NVarChar(20),  role)
      .input('parentId',   sql.Int,           parent_id   ? Number(parent_id) : null)
      .input('employeeId', sql.NVarChar(50),  employee_id ? String(employee_id) : null)
      .query(`
        INSERT INTO crm_users (name, email, role, parent_id, employee_id)
        OUTPUT INSERTED.id
        VALUES (@name, @email, @role, @parentId, @employeeId)
      `);

    const newId = insertResult.recordset[0].id;
    return res.status(201).json({
      success: true,
      message: `${role} "${name}" created — they can now log in with their employee credentials`,
      data: { id: newId, name, role },
    });
  } catch (err) {
    console.error('createCRMUser:', err);
    return res.status(500).json({ success: false, message: 'Internal server error' });
  }
};

// ── GET /api/crm/team-tree ────────────────────────────────────
export const getTeamTree = async (req, res) => {
  try {
    const crmUser = await getCrmIdentity(req);
    if (!crmUser) {
      return res.status(403).json({ success: false, message: 'You are not a CRM user' });
    }

    const tree = await buildHierarchyTree(crmUser.id);
    if (!tree) {
      return res.status(404).json({ success: false, message: 'Hierarchy data not found' });
    }

    return res.json({ success: true, data: tree });
  } catch (err) {
    console.error('getTeamTree:', err);
    return res.status(500).json({ success: false, message: 'Internal server error' });
  }
};

// ── GET /api/crm/team-members ─────────────────────────────────
export const getTeamMembers = async (req, res) => {
  try {
    const crmUser = await getCrmIdentity(req);
    if (!crmUser) {
      return res.status(403).json({ success: false, message: 'You are not a CRM user' });
    }

    const visibleIds = await getVisibleCrmUserIds(crmUser);

    const pool = await connectToDatabase();
    const request = pool.request();
    visibleIds.forEach((id, i) => request.input(`id${i}`, sql.Int, id));
    const inClause = visibleIds.map((_, i) => `@id${i}`).join(',');

    const { recordset } = await request.query(`
      SELECT id, name, role, parent_id, team_id, employee_id
      FROM   crm_users
      WHERE  id IN (${inClause})
      ORDER BY
        CASE role WHEN 'HEAD' THEN 1 WHEN 'SUB_HEAD' THEN 2 ELSE 3 END,
        name
    `);

    return res.json({ success: true, data: recordset });
  } catch (err) {
    console.error('getTeamMembers:', err);
    return res.status(500).json({ success: false, message: 'Internal server error' });
  }
};

// ── PATCH /api/crm/users/:userId/parent ───────────────────────
export const changeParent = async (req, res) => {
  try {
    const crmUser = await getCrmIdentity(req);
    if (!crmUser || crmUser.role !== 'HEAD') {
      return res.status(403).json({ success: false, message: 'Only a CRM HEAD can reassign members' });
    }

    const targetId    = Number(req.params.userId);
    const newParentId = Number(req.body.parent_id);

    if (!targetId || !newParentId || isNaN(targetId) || isNaN(newParentId)) {
      return res.status(400).json({ success: false, message: 'userId and parent_id are required' });
    }

    const pool = await connectToDatabase();

    const lookupResult = await pool
      .request()
      .input('t', sql.Int, targetId)
      .input('p', sql.Int, newParentId)
      .query(`SELECT id, name, role FROM crm_users WHERE id IN (@t, @p)`);

    const rows       = lookupResult.recordset;
    const targetUser = rows.find((r) => r.id === targetId);
    const newParent  = rows.find((r) => r.id === newParentId);

    if (!targetUser) return res.status(404).json({ success: false, message: 'Target user not found' });
    if (!newParent)  return res.status(404).json({ success: false, message: 'New parent not found' });

    const teamIds = await getAllChildUserIds(crmUser.id);
    if (!teamIds.includes(targetId) || !teamIds.includes(newParentId)) {
      return res.status(403).json({ success: false, message: 'Both users must be in your team' });
    }

    const requiredParentRole = targetUser.role === 'MEMBER' ? 'SUB_HEAD' : 'HEAD';
    if (newParent.role !== requiredParentRole) {
      return res.status(400).json({
        success: false,
        message: `A ${targetUser.role} must report to a ${requiredParentRole}, not a ${newParent.role}`,
      });
    }

    if (await wouldCreateCycle(targetId, newParentId)) {
      return res.status(400).json({
        success: false,
        message: 'This change would create a circular hierarchy',
      });
    }

    await pool
      .request()
      .input('newParentId', sql.Int, newParentId)
      .input('targetId',    sql.Int, targetId)
      .query(`UPDATE crm_users SET parent_id = @newParentId WHERE id = @targetId`);

    return res.json({
      success: true,
      message: `${targetUser.name} is now under ${newParent.name}`,
    });
  } catch (err) {
    console.error('changeParent:', err);
    return res.status(500).json({ success: false, message: 'Internal server error' });
  }
};

// ── GET /api/crm/employees ────────────────────────────────────
// Returns employees from employee_details for the "Add User" dropdown.
// Search is optional (min 2 chars recommended from frontend).
export const listEmployees = async (req, res) => {
  try {
    const search = req.query.search ? `%${req.query.search}%` : null;

    const pool = await connectToDatabase();
    const request = pool.request();

    let whereClause = '';
    if (search) {
      request.input('search', sql.NVarChar(300), search);
      whereClause = `
        WHERE (
          first_name + ' ' + last_name LIKE @search
          OR company_email_id           LIKE @search
          OR employee_id                LIKE @search
        )
      `;
    }

    const { recordset } = await request.query(`
      SELECT TOP 100
        employee_id,
        first_name + ' ' + last_name AS full_name,
        company_email_id
      FROM employee_details
      ${whereClause}
      ORDER BY first_name, last_name
    `);

    return res.json({ success: true, data: recordset });
  } catch (err) {
    console.error('listEmployees:', err);
    return res.status(500).json({ success: false, message: 'Internal server error' });
  }
};
