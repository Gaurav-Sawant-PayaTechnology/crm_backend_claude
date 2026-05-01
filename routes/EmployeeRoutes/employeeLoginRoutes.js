import { Router } from 'express';
import { employeeLogin } from '../../controllers/EmployeeControllers/employeeLoginController.js';

const router = Router();

router.post('/login', employeeLogin);

export default router;
