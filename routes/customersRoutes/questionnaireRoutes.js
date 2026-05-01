import { Router } from 'express';
import {
  saveCustomerForm,
  getSurveyAnswersBySection,
  getProgress,
  getHighestSection,
} from '../../controllers/customerControllers/questionnaireController.js';
import { getLogger, logRequest } from '../../middlewares/logger.js';
const router = Router();
const customerLogger = getLogger('customer');
// router.get("/questions", submitQuestionnaire);
router.post('/questions', logRequest(customerLogger), saveCustomerForm);
router.post('/getSurveyAnswersBySection', logRequest(customerLogger), getSurveyAnswersBySection);
router.post('/getProgress', logRequest(customerLogger), getProgress);
router.post('/getHighestSection', getHighestSection);

export default router;
