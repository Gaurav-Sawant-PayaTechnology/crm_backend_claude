import { Router } from 'express';
import {
  checkLeadPan,
  fetchLeadDataById,
  updateLeadDetails,
} from '../../controllers/kycController/kycController.js';
const router = Router();
router.post('/getLeadDetails', fetchLeadDataById);
router.post('/updateLeadDetails', updateLeadDetails);
router.post('/checkLeadPan', checkLeadPan);
// router.post("/saveKyc", saveKyc);

export default router;
