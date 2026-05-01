import { Router } from 'express';
import { getLeadsByEmployeeId } from '../../controllers/AdminControllers/signUpController.js';
const router = Router();

router.post('/Leads', getLeadsByEmployeeId);

export default router;
