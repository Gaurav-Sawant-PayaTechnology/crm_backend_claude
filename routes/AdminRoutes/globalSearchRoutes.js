// routes/AdminRoutes/globalSearchRoutes.js

import express from 'express';
import { globalSearchAcrossDashboard } from '../../controllers/AdminControllers/globalSearchDashboardController.js';

const router = express.Router();

// Main Global Search API Endpoint
router.post('/', globalSearchAcrossDashboard);

export default router;
