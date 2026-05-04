/**
 * crmRoutes.js
 * Mounted at: /api/crm  (see index.js)
 *
 * All routes require a valid admin JWT (authMiddleware).
 * Role/hierarchy checks are done inside each controller.
 */

import { Router } from 'express';
import authMiddleware from '../../middlewares/authMiddleware.js';

import {
  listCRMUsers,
  createCRMUser,
  getTeamTree,
  getTeamMembers,
  changeParent,
  listEmployees,
} from '../../controllers/crmControllers/crmUsersController.js';

import {
  getLeads,
  createLead,
  getLeadCountByMember,
  getLeadById,
} from '../../controllers/crmControllers/crmLeadsController.js';

import {
  registerHead,
  getCrmProfile,
} from '../../controllers/crmControllers/crmAuthController.js';

const router = Router();

// Apply admin JWT auth to every CRM route
router.use(authMiddleware);

// ── Auth / Profile ────────────────────────────────────────────
// POST /api/crm/register-head  — create first (or any) HEAD user  (admin only)
// GET  /api/crm/me             — return the caller's CRM profile   (any logged-in user)
router.post('/register-head', registerHead);
router.get('/me',             getCrmProfile);

// ── Team / User management ────────────────────────────────────
router.get('/users',                   listCRMUsers);   // HEAD only
router.post('/users',                  createCRMUser);  // admin or HEAD
router.get('/team-tree',               getTeamTree);    // any CRM user
router.get('/team-members',            getTeamMembers); // any CRM user
router.patch('/users/:userId/parent',  changeParent);   // HEAD only
router.get('/employees',               listEmployees);  // any authenticated user (for dropdown)

// ── Leads ─────────────────────────────────────────────────────
// NOTE: /leads/count-by-member must come BEFORE /leads/:id
// so Express does not treat "count-by-member" as an :id param.
router.get('/leads/count-by-member', getLeadCountByMember);
router.get('/leads',                 getLeads);
router.post('/leads',                createLead);
router.get('/leads/:id',             getLeadById);

export default router;
