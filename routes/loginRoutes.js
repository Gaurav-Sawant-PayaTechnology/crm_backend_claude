import { Router } from 'express';
import {
  getUserByEmail,
  getUserByMobile,
  logout,
  refreshToken,
  verifyOtp,
  resendOtp,
  verifyGoogleSignIn,
  markTooltipSeen,
  resetTooltips,
} from '../controllers/customerControllers/loginController.js';
import { getLogger, logRequest } from '../middlewares/logger.js';
import { createNewQuery } from '../controllers/AdminControllers/customerDataController.js';
import {
  createOtpRequestLimiter,
  createOtpVerificationLimiter,
} from '../middlewares/rateLimiter.js';
import authMiddleware, { authMiddlewareGoogle } from '../middlewares/authMiddleware.js';
const customerLogger = getLogger('customer');
const router = Router();

const otpRequestLimiter = createOtpRequestLimiter();

const otpVerificationLimiter = createOtpVerificationLimiter();

router.post('/sendOtpMobile', otpRequestLimiter, getUserByMobile);
router.post('/sendOtpEmail', otpRequestLimiter, getUserByEmail);
router.post('/resendOtp', otpRequestLimiter, resendOtp);
router.post('/verifyOtp', logRequest(customerLogger), otpVerificationLimiter, verifyOtp);
router.get('/verifyGoogleSignIn', authMiddlewareGoogle, verifyGoogleSignIn);
// Trouble logging in
router.post('/query', createNewQuery);
router.post('/token', refreshToken);
router.post('/logout', logout);
router.post('/tooltip/seen', authMiddleware, markTooltipSeen);
router.post('/tooltip/reset', authMiddleware, resetTooltips);

export default router;
