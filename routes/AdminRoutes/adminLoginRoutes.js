import { Router } from 'express';
import {
  forgotPassword,
  loginAdmin,
  resetPassword,
} from '../../controllers/AdminControllers/adminLoginController.js';
import { getLogger, logRequest } from '../../middlewares/logger.js';
const AdminLogger = getLogger('admin');
const router = Router();

router.post('/login', logRequest(AdminLogger), loginAdmin);
router.post('/forgot-password', logRequest(AdminLogger), forgotPassword);
router.post('/reset-password/:encryptedId', logRequest(AdminLogger), resetPassword);

export default router;
