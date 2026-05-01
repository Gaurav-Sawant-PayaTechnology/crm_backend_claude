import { Router } from 'express';
import {
  syncLeadAllotmentDetails,
  syncLeadStatus,
  syncLeadTokens,
  getAllProjectWingUnit,
  addLeadFromSalesApp,
  getCustomerDetailsByProjectWingUnit,
} from '../../controllers/salesAppControllers/salesAppController.js';

const salesAppRoutes = Router();

// Routes
salesAppRoutes.post('/sync/leadAllotmentDetails', syncLeadAllotmentDetails);
salesAppRoutes.post('/sync/leadStatus', syncLeadStatus);
salesAppRoutes.post('/sync/leadTokens', syncLeadTokens);
salesAppRoutes.get('/getAllProjectWingUnit', getAllProjectWingUnit);
salesAppRoutes.post('/addLeadFromSalesApp', addLeadFromSalesApp);
salesAppRoutes.get('/getCustomerDetailsByProjectWingUnit', getCustomerDetailsByProjectWingUnit);

// Export router

//http://localhost:5000/api/salesapp/getAllProjectWingUnit
export default salesAppRoutes;
