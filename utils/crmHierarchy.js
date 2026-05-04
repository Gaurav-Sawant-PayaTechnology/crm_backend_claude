/**
 * crmHierarchy.js
 * Pure utility functions for CRM hierarchy operations.
 * Uses MSSQL (mssql library) with named parameters — no raw string concatenation.
 */

import sql from 'mssql';
import connectToDatabase from '../db/dbConfig.js';

// ── Internal helper ───────────────────────────────────────────
// Attaches each id in the array as a named MSSQL input and returns
// the corresponding @p0,@p1,... clause string.
function attachIds(request, ids, prefix = 'p') {
  ids.forEach((id, i) => request.input(`${prefix}${i}`, sql.Int, id));
  return ids.map((_, i) => `@${prefix}${i}`).join(',');
}

// ─────────────────────────────────────────────────────────────
// getAllChildUserIds
// BFS over crm_users.parent_id, returns flat array of ALL
// user IDs in the subtree rooted at crmUserId (inclusive).
// Cycle-safe via visited Set.
// ─────────────────────────────────────────────────────────────
export async function getAllChildUserIds(crmUserId) {
  const pool = await connectToDatabase();
  const visited = new Set([Number(crmUserId)]);
  let frontier = [Number(crmUserId)];

  while (frontier.length > 0) {
    const req = pool.request();
    const inClause = attachIds(req, frontier);

    const { recordset } = await req.query(
      `SELECT id FROM crm_users WHERE parent_id IN (${inClause})`
    );

    frontier = [];
    for (const { id } of recordset) {
      if (!visited.has(id)) {
        visited.add(id);
        frontier.push(id);
      }
    }
  }

  return [...visited];
}

// ─────────────────────────────────────────────────────────────
// buildHierarchyTree
// Loads ALL crm_users in one query, assembles nested JSON in memory.
// Returns the subtree node rooted at rootId, or null if not found.
// Each node: { id, name, role, parent_id, team_id, children: [...] }
// ─────────────────────────────────────────────────────────────
export async function buildHierarchyTree(rootId) {
  const pool = await connectToDatabase();

  const { recordset } = await pool.request().query(
    `SELECT id, name, role, parent_id, team_id FROM crm_users`
  );

  const map = {};
  for (const u of recordset) {
    map[u.id] = { ...u, children: [] };
  }

  for (const u of recordset) {
    if (u.parent_id !== null && u.parent_id !== undefined && map[u.parent_id]) {
      map[u.parent_id].children.push(map[u.id]);
    }
  }

  return map[rootId] ?? null;
}

// ─────────────────────────────────────────────────────────────
// wouldCreateCycle
// Returns true if setting newParentId as the parent of userId
// would introduce a circular reference.
// ─────────────────────────────────────────────────────────────
export async function wouldCreateCycle(userId, newParentId) {
  if (Number(userId) === Number(newParentId)) return true;
  const descendants = await getAllChildUserIds(Number(userId));
  return descendants.includes(Number(newParentId));
}

// ─────────────────────────────────────────────────────────────
// getCrmUserByAdminId
// Looks up the crm_users row linked to an admin_users.id.
// Returns null if the admin is not a CRM user.
// ─────────────────────────────────────────────────────────────
export async function getCrmUserByAdminId(adminUserId) {
  const pool = await connectToDatabase();

  const { recordset } = await pool
    .request()
    .input('adminUserId', sql.Int, Number(adminUserId))
    .query(
      `SELECT id, name, role, parent_id, team_id
       FROM   crm_users
       WHERE  admin_user_id = @adminUserId`
    );

  return recordset[0] ?? null;
}

// ─────────────────────────────────────────────────────────────
// getCrmUserByEmployeeId
// Looks up the crm_users row linked to employee_details.employee_id.
// Returns null if the employee has no CRM role.
// ─────────────────────────────────────────────────────────────
export async function getCrmUserByEmployeeId(employeeId) {
  if (!employeeId) return null;
  const pool = await connectToDatabase();

  const { recordset } = await pool
    .request()
    .input('empId', sql.NVarChar(50), String(employeeId))
    .query(
      `SELECT id, name, role, parent_id, team_id
       FROM   crm_users
       WHERE  employee_id = @empId`
    );

  return recordset[0] ?? null;
}

// ─────────────────────────────────────────────────────────────
// getCrmIdentity
// Resolves the crm_users row from an Express request.
// Tries admin_user_id first (admin JWT), then employee_id
// (employee JWT where req.user.username holds employee_id).
// Returns null if the caller has no CRM role.
// ─────────────────────────────────────────────────────────────
export async function getCrmIdentity(req) {
  // Try admin-based lookup first
  const byCrmAdmin = await getCrmUserByAdminId(req.user.userId);
  if (byCrmAdmin) return byCrmAdmin;

  // Employee JWT: username field holds the employee_id string
  if (req.user.username) {
    return getCrmUserByEmployeeId(req.user.username);
  }
  return null;
}

// ─────────────────────────────────────────────────────────────
// getVisibleCrmUserIds
// Returns IDs the calling CRM user is allowed to see:
//   HEAD / SUB_HEAD → full subtree (incl. self)
//   MEMBER          → only themselves
// ─────────────────────────────────────────────────────────────
export async function getVisibleCrmUserIds(crmUser) {
  if (crmUser.role === 'HEAD' || crmUser.role === 'SUB_HEAD') {
    return getAllChildUserIds(crmUser.id);
  }
  return [crmUser.id];
}
