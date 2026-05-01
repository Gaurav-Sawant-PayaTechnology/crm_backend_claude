import { Router } from 'express';
import { manualSyncDailyInventoriesAndCustomers } from '../../controllers/AdminControllers/adminLoginController.js';
const router = Router();

// sync customer  at front end
router.post('/manual-sync-daily', manualSyncDailyInventoriesAndCustomers);

export default router;
