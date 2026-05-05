import { Router } from 'express';
import authMiddleware from '../../middlewares/authMiddleware.js';
import checkRole from '../../middlewares/roleMiddleware.js';
import {
  createCrmHead,
  createTeamMember,
  updateManager,
  getAllUsers,
  getTeamMembers,
  searchCrmEmployees,
  addLeadForEmployee,
  getTeamLeads,
  getMyLeads,
  addMyLead,
  getTeamAnalytics,
  getAdminAnalytics,
  toggleUserActive,
} from '../../controllers/AdminControllers/crmController.js';

const router = Router();

// ─── Super Admin only ─────────────────────────────────────────────────────────
router.post('/users/create-head', authMiddleware, checkRole(['Admin']), createCrmHead);
router.put('/users/update-manager', authMiddleware, checkRole(['Admin']), updateManager);
router.get('/users/all', authMiddleware, checkRole(['Admin']), getAllUsers);
router.get('/analytics/admin', authMiddleware, checkRole(['Admin']), getAdminAnalytics);

// ─── CRM Head only ────────────────────────────────────────────────────────────
router.post('/users/create-member', authMiddleware, checkRole(['Admin', 'CRM Head']), createTeamMember);
router.get('/users/team', authMiddleware, checkRole(['CRM Head']), getTeamMembers);
router.post('/leads/add-for-employee', authMiddleware, checkRole(['CRM Head']), addLeadForEmployee);
router.get('/leads/team-leads', authMiddleware, checkRole(['CRM Head']), getTeamLeads);
router.get('/analytics/team', authMiddleware, checkRole(['CRM Head']), getTeamAnalytics);

// ─── CRM User (Employee) ──────────────────────────────────────────────────────
router.get('/leads/my-leads', authMiddleware, checkRole(['CRM User']), getMyLeads);
router.post('/leads/add', authMiddleware, checkRole(['CRM User']), addMyLead);

// ─── Shared (Admin + CRM Head) ────────────────────────────────────────────────
router.get('/employees/search', authMiddleware, checkRole(['Admin', 'CRM Head']), searchCrmEmployees);
router.patch('/users/toggle-active', authMiddleware, checkRole(['Admin', 'CRM Head']), toggleUserActive);

export default router;
