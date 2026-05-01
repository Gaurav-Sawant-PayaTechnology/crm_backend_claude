import rateLimit from 'express-rate-limit';

const environment = process.env.NODE_ENV || 'development';
const isProduction = environment === 'production' || environment === 'sandbox';

const createOtpRequestLimiter = () =>
  rateLimit({
    windowMs: 15 * 60 * 1000, // 15 minutes
    max: isProduction ? 5 : 50, // Lower limit for production, higher for non-production
    keyGenerator: (req) => {
      const identifier = req.body.mobile || req.body.email || req.body.inputValue;
      if (!identifier) {
        console.warn('Email or mobile number is missing in OTP request.');
        return 'unknown'; // Fallback key for missing identifier
      }
      return identifier; // Use email or mobile as the key
    },
    message: 'Maximum number of OTP requests exceeded. Please try again after 15 minutes.',
    handler: (req, res) => {
      console.error(
        `Rate limit exceeded for identifier: ${req.body.email || req.body.mobile || 'unknown'}`
      );
      res.status(429).json({
        message: 'Maximum number of OTP requests exceeded. Please try again after 15 minutes.',
      });
    },
  });

const createOtpVerificationLimiter = () =>
  rateLimit({
    windowMs: 15 * 60 * 1000, // 15 minutes
    max: isProduction ? 10 : 50, // Lower limit for production, higher for non-production
    keyGenerator: (req) => {
      const identifier = req.body.mobileOrEmail;
      if (!identifier) {
        console.warn('Email or mobile number is missing in OTP verification.');
        return 'unknown'; // Fallback key for missing identifier
      }
      return identifier;
    },
    message: 'Maximum number of OTP verification exceeded. Please try again after 15 minutes.',
    handler: (req, res) => {
      console.error(`Rate limit exceeded for identifier: ${req.body.mobileOrEmail || 'unknown'}`);
      res
        .status(429)
        .send('Maximum number of OTP verification exceeded. Please try again after 15 minutes.');
    },
  });

export { createOtpRequestLimiter, createOtpVerificationLimiter };
