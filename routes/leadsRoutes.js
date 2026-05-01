import { Router } from 'express';
import {
  getAllProjects,
  getUnitsByWingId,
  getWingsByProjectId,
  registerLead,
  registerLeadByTenant,
  resendKycMessage,
} from '../controllers/customerControllers/leadsController.js';
// import checkRole from '../middlewares/roleMiddleware.js';
import { logRequest, getLogger } from '../middlewares/logger.js';
const customerLogger = getLogger('customer');
const adminLogger = getLogger('admin');
const leadsRoutes = Router();

// leadsRoutes.use(checkRole(['ADMIN', 'USER']));
// leadsRoutes.post("/", addLead);
leadsRoutes.post('/registerLead', logRequest(customerLogger), registerLead);
leadsRoutes.post('/registerLeadByTenant', logRequest(customerLogger), registerLeadByTenant);
// leadsRoutes.post("/leadAddUnitBonusPointCredit",   leadAddUnitBonusPointCredit);
leadsRoutes.post('/resendKycMessage', logRequest(adminLogger), resendKycMessage);

leadsRoutes.get('/projects', getAllProjects);
leadsRoutes.get('/wings/:projectId', getWingsByProjectId);
leadsRoutes.get('/units/:wingId', getUnitsByWingId);

export default leadsRoutes;
