/**
 * crmLeadsController.js
 * Hierarchy-aware CRM lead management.
 *
 *   GET  /api/crm/leads                — list (visibility by role)
 *   POST /api/crm/leads                — create (HEAD can assign to any member)
 *   GET  /api/crm/leads/count-by-member — lead count per team member
 *   GET  /api/crm/leads/:id            — single lead
 *
 * Visibility rules (enforced here, never on the frontend):
 *   HEAD     → sees crm_leads where created_by ∈ their entire subtree
 *   SUB_HEAD → same (their subtree = self + MEMBERs under them)
 *   MEMBER   → sees only their own leads
 */

import sql from 'mssql';
import connectToDatabase from '../../db/dbConfig.js';
import {
  getCrmIdentity,
  getVisibleCrmUserIds,
  getAllChildUserIds,
} from '../../utils/crmHierarchy.js';

// ── Shared helper: build @id0,@id1,... IN clause ──────────────
function attachIds(request, ids, prefix = 'vis') {
  ids.forEach((id, i) => request.input(`${prefix}${i}`, sql.Int, id));
  return ids.map((_, i) => `@${prefix}${i}`).join(',');
}

// ── GET /api/crm/leads ────────────────────────────────────────
export const getLeads = async (req, res) => {
  try {
    const crmUser = await getCrmIdentity(req);
    if (!crmUser) {
      return res.status(403).json({ success: false, message: 'You are not a CRM user' });
    }

    const visibleIds = await getVisibleCrmUserIds(crmUser);
    const page       = Math.max(1, parseInt(req.query.page)  || 1);
    const limit      = Math.min(100, parseInt(req.query.limit) || 20);
    const offset     = (page - 1) * limit;
    const search     = req.query.search ? `%${req.query.search}%` : null;

    const pool    = await connectToDatabase();
    const dataReq = pool.request()
      .input('offset', sql.Int, offset)
      .input('limit',  sql.Int, limit);

    const inClause = attachIds(dataReq, visibleIds);

    let searchClause = '';
    if (search) {
      dataReq.input('search', sql.NVarChar(300), search);
      searchClause = `AND (l.name LIKE @search OR l.mobile LIKE @search OR l.email LIKE @search)`;
    }

    const { recordset } = await dataReq.query(`
      SELECT
        l.id, l.name, l.mobile, l.email,
        l.status, l.notes, l.created_at, l.updated_at,
        l.created_by,  uc.name AS created_by_name,
        l.assigned_to, ua.name AS assigned_to_name
      FROM crm_leads l
      JOIN crm_users uc ON l.created_by  = uc.id
      JOIN crm_users ua ON l.assigned_to = ua.id
      WHERE l.created_by IN (${inClause}) ${searchClause}
      ORDER BY l.created_at DESC
      OFFSET @offset ROWS FETCH NEXT @limit ROWS ONLY
    `);

    // Count query (separate request object — MSSQL params are per-request)
    const cntReq = pool.request();
    const inClause2 = attachIds(cntReq, visibleIds, 'c');
    if (search) cntReq.input('search', sql.NVarChar(300), search);

    const cntResult = await cntReq.query(`
      SELECT COUNT(*) AS total
      FROM crm_leads l
      WHERE l.created_by IN (${inClause2}) ${searchClause}
    `);
    const total = cntResult.recordset[0].total;

    return res.json({ success: true, data: recordset, total, page, limit });
  } catch (err) {
    console.error('getLeads:', err);
    return res.status(500).json({ success: false, message: 'Internal server error' });
  }
};

// ── POST /api/crm/leads ───────────────────────────────────────
export const createLead = async (req, res) => {
  try {
    const crmUser = await getCrmIdentity(req);
    if (!crmUser) {
      return res.status(403).json({ success: false, message: 'You are not a CRM user' });
    }

    const { name, mobile, email, notes, status, assigned_to } = req.body;

    if (!name || !name.trim()) {
      return res.status(400).json({ success: false, message: 'name is required' });
    }

    let targetCrmUserId = crmUser.id; // default: assign to self

    if (assigned_to && Number(assigned_to) !== crmUser.id) {
      if (crmUser.role !== 'HEAD') {
        return res.status(403).json({
          success: false,
          message: 'Only HEAD can assign leads to other team members',
        });
      }
      const allowedIds = await getAllChildUserIds(crmUser.id);
      if (!allowedIds.includes(Number(assigned_to))) {
        return res.status(403).json({
          success: false,
          message: 'The assigned user is not in your team',
        });
      }
      targetCrmUserId = Number(assigned_to);
    }

    const pool = await connectToDatabase();

    const insertResult = await pool
      .request()
      .input('name',        sql.NVarChar(100),  name.trim())
      .input('mobile',      sql.NVarChar(20),   mobile?.trim()  || null)
      .input('email',       sql.NVarChar(150),  email?.trim()   || null)
      .input('notes',       sql.NVarChar(4000), notes?.trim()   || null)
      .input('status',      sql.NVarChar(50),   status          || 'open')
      .input('createdBy',   sql.Int,            crmUser.id)
      .input('assignedTo',  sql.Int,            targetCrmUserId)
      .query(`
        INSERT INTO crm_leads (name, mobile, email, notes, status, created_by, assigned_to)
        OUTPUT INSERTED.id
        VALUES (@name, @mobile, @email, @notes, @status, @createdBy, @assignedTo)
      `);

    const newId = insertResult.recordset[0].id;
    return res.status(201).json({
      success: true,
      message: 'Lead created successfully',
      data: { id: newId },
    });
  } catch (err) {
    console.error('createLead:', err);
    return res.status(500).json({ success: false, message: 'Internal server error' });
  }
};

// ── GET /api/crm/leads/count-by-member ───────────────────────
export const getLeadCountByMember = async (req, res) => {
  try {
    const crmUser = await getCrmIdentity(req);
    if (!crmUser) {
      return res.status(403).json({ success: false, message: 'You are not a CRM user' });
    }

    const visibleIds = await getVisibleCrmUserIds(crmUser);
    const pool = await connectToDatabase();
    const request = pool.request();
    const inClause = attachIds(request, visibleIds);

    const { recordset } = await request.query(`
      SELECT
        u.id   AS user_id,
        u.name,
        u.role,
        u.parent_id,
        COUNT(l.id) AS lead_count
      FROM crm_users u
      LEFT JOIN crm_leads l ON l.created_by = u.id
      WHERE u.id IN (${inClause})
      GROUP BY u.id, u.name, u.role, u.parent_id
      ORDER BY lead_count DESC, u.name
    `);

    return res.json({ success: true, data: recordset });
  } catch (err) {
    console.error('getLeadCountByMember:', err);
    return res.status(500).json({ success: false, message: 'Internal server error' });
  }
};

// ── GET /api/crm/leads/:id ────────────────────────────────────
export const getLeadById = async (req, res) => {
  try {
    const crmUser = await getCrmIdentity(req);
    if (!crmUser) {
      return res.status(403).json({ success: false, message: 'You are not a CRM user' });
    }

    const leadId = Number(req.params.id);
    if (!leadId || isNaN(leadId)) {
      return res.status(400).json({ success: false, message: 'Invalid lead id' });
    }

    const pool = await connectToDatabase();
    const { recordset } = await pool
      .request()
      .input('id', sql.Int, leadId)
      .query(`
        SELECT
          l.id, l.name, l.mobile, l.email,
          l.status, l.notes, l.created_at, l.updated_at,
          l.created_by,  uc.name AS created_by_name,
          l.assigned_to, ua.name AS assigned_to_name
        FROM crm_leads l
        JOIN crm_users uc ON l.created_by  = uc.id
        JOIN crm_users ua ON l.assigned_to = ua.id
        WHERE l.id = @id
      `);

    if (!recordset.length) {
      return res.status(404).json({ success: false, message: 'Lead not found' });
    }

    const lead = recordset[0];

    // Access check
    const visibleIds = await getVisibleCrmUserIds(crmUser);
    if (!visibleIds.includes(lead.created_by)) {
      return res.status(403).json({ success: false, message: 'Access denied' });
    }

    return res.json({ success: true, data: lead });
  } catch (err) {
    console.error('getLeadById:', err);
    return res.status(500).json({ success: false, message: 'Internal server error' });
  }
};
