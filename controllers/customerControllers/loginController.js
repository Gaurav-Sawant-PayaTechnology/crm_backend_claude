import sql from 'mssql';
import jwt from 'jsonwebtoken';
import connectToDatabase from '../../db/dbConfig.js';
import { sendOTP } from '../../services/otpservice.js';
import { sendWhatsAppOtpToRnl } from '../../apis/whatsAppApi.js';
import { sendOTPEmail } from '../../services/emailService.js';
import { verifyUserPanToDisplayNotice } from './customerController.js';
import { parsePhoneNumberFromString } from 'libphonenumber-js';

// Generate JWT token
function generateTokens(user) {
  const payload = {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
  };
  // console.log("payload", payload)
  const accessToken = jwt.sign(payload, process.env.JWT_SECRET, {
    expiresIn: '1h',
  }); // Token expires in 1 hour
  const refreshToken = jwt.sign(payload, process.env.JWT_REFRESH_SECRET, {
    expiresIn: '7d',
  }); // Token expires in 7 days

  return {
    accessToken,
    refreshToken,
  };
}

// async function createUser(pool, mobile, otp, otpExpiry) {
//   try {
//     let result = await pool
//       .request()
//       .input('mobile', sql.BigInt, mobile)
//       .input('otp', sql.Int, otp)
//       .input('otpExpiry', sql.BigInt, otpExpiry)
//       .query(
//         'INSERT INTO customers (mobile, otp, expires_at) OUTPUT INSERTED.* VALUES (@mobile, @otp, @otpExpiry)'
//       );
//     return result.recordset[0];
//   } catch (err) {
//     throw new Error('Error creating new user: ' + err.message);
//   }
// }

export const getAllProjects = async (req, res) => {
  try {
    let pool = await connectToDatabase();

    let result = await pool.request().query(`SELECT * FROM projects`);

    if (result.recordset.length === 0) {
      res.status(400).send('No Projects Found');
    } else {
      res.status(200).json(result.recordset);
    }
  } catch (error) {
    console.error('Error fetching projects:', error);
    res.status(500).send('Error fetching projects');
  }
};
// function normalizeToTenDigits(mobileNumber) {
//   // Remove non-digit characters and leading country codes
//   let cleanedNumber = mobileNumber.replace(/[^\d]/g, "");

//   // Check for and remove leading country codes
//   if (cleanedNumber.startsWith("91")) {
//     cleanedNumber = cleanedNumber.substring(2);
//   }

//   // Ensure only 10 digits are returned
//   if (cleanedNumber.length > 10) {
//     cleanedNumber = cleanedNumber.substring(cleanedNumber.length - 10);
//   }

//   return cleanedNumber;
// }

export const getUserByMobile = async (req, res) => {
  const mobile = req.body.mobile; // Already E.164 from frontend: +919876543210

  // Validate the mobile number using libphonenumber-js
  const phoneNumber = parsePhoneNumberFromString(mobile);

  if (!phoneNumber || !phoneNumber.isValid()) {
    return res.status(400).json({ message: 'Invalid mobile number.' });
  }
  try {
    let pool = await connectToDatabase();

    // Direct match on full phone number
    const userResult = await pool.request().input('mobile', sql.VarChar, mobile).query(`
        SELECT customer_id, email 
        FROM customer_contacts 
        WHERE mobile = @mobile
      `);

    if (userResult.recordset.length === 0) {
      return res.status(404).json({ message: 'Customer not found' });
    }

    const { customer_id, email } = userResult.recordset[0];

    const verifyResult = await pool
      .request()
      .input('customer_id', sql.Int, customer_id)
      .query(`SELECT is_verified FROM customers WHERE customer_id = @customer_id`);

    if (verifyResult.recordset.length === 0) {
      return res.status(403).json({ message: 'Customer not found!' });
    }

    const isVerified = verifyResult.recordset[0].is_verified;

    // Generate OTP
    const otp = Math.floor(1000 + Math.random() * 9000);
    const otpExpiry = new Date(Date.now() + 10 * 60 * 1000); // 10 minutes

    if (process.env.NODE_ENV === 'development') {
      console.log(otp);
    }
    // Save OTP
    await pool
      .request()
      .input('user_id', sql.Int, customer_id)
      .input('mobile_or_email', sql.VarChar, mobile)
      .input('otp', sql.Int, otp)
      .input('expires_at', sql.DateTime, otpExpiry).query(`
        INSERT INTO otp_codes (user_id, mobile_or_email, otp, expires_at) 
        VALUES (@user_id, @mobile_or_email, @otp, @expires_at)
      `);

    // Send OTP (SMS/WA/Email)
    if (process.env.NODE_ENV === 'production' || process.env.NODE_ENV === 'sandbox') {
      try {
        sendWhatsAppOtpToRnl({ otp, mobile });
      } catch (e) {
        console.error('WA error:', e.message);
      }

      sendOTP(mobile, otp); // SMS
      if (email) sendOTPEmail(email, otp);
    }

    res.status(200).json({
      message: 'OTP sent successfully',
      otp: process.env.NODE_ENV === 'development' ? otp : undefined,
      isVerified,
    });
  } catch (error) {
    console.error('Error validating mobile:', error);
    res.status(500).json({ message: 'Error validating mobile' });
  }
};

export const getUserByEmail = async (req, res) => {
  let email = req.body.email;
  // const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  // if (!email || !emailPattern.test(email)) {
  //   return res.status(400).json({ error: "Invalid email" });
  // }
  // console.log('email', email);
  try {
    let pool = await connectToDatabase();

    // Check if user exists
    const userResult = await pool
      .request()
      .input('email', sql.VarChar, email)
      .query('SELECT customer_id FROM customers WHERE email = @email');
    if (userResult.recordset.length === 0) {
      // Customer not found
      res.status(404).json({ message: 'Customer not found' });
      return;
    }
    const customer_id = userResult.recordset[0].customer_id;

    let result = await pool
      .request()
      .input('customer_id', sql.Int, customer_id)
      .query('SELECT is_verified FROM customers WHERE customer_id = @customer_id');
    // console.log(result.recordset[0])

    const isVerified = result.recordset[0].is_verified;
    // if (result.recordset[0].is_verified == 0) {
    //   res.status(403).send("Customer not verified! Please contact customer service");
    // } else

    if (result.recordset.length == 0) {
      res.status(403).send('Customer not found!');
    } else {
      // Generate OTP
      const otp = Math.floor(Math.random() * (9999 - 1000 + 1) + 1000);

      // Store OTP in the database
      const otpExpiry = new Date(Date.now() + 10 * 60 * 1000); // Expiry time: 10 minutes
      if (result.recordset.length > 0) {
        await pool
          .request()
          .input('user_id', sql.Int, customer_id)
          .input('email', sql.VarChar, email)
          .input('otp', sql.Int, otp)
          .input('expires_at', sql.DateTime, otpExpiry)
          .query(
            'INSERT INTO otp_codes (user_id, mobile_or_email, otp, expires_at) VALUES (@user_id, @email, @otp, @expires_at)'
          );
        //  console.log(otp);
        // Send OTP via email
        if (process.env.NODE_ENV == 'production' || process.env.NODE_ENV == 'sandbox') {
          sendOTPEmail(email, otp);
          // console.log(otp);
        }

        res.status(200).send({
          message: 'OTP sent successfully',
          // otp: otp,
          isVerified: isVerified,
        });
      }
    }
  } catch (error) {
    console.error('Invalid Email:', error);
    res.status(500).send('Invalid Email');
  }
};

export const resendOtp = async (req, res) => {
  let inputValue = req.body.inputValue;
  let isMobile = req.body.isMobile;

  if (isMobile) {
    // Validate the mobile number using libphonenumber-js
    const phoneNumber = parsePhoneNumberFromString(inputValue);

    if (!phoneNumber || !phoneNumber.isValid()) {
      return res.status(400).json({ error: 'Invalid mobile number.' });
    }

    try {
      let pool = await connectToDatabase();
      // Check if user exists
      let userResult;

      userResult = await pool
        .request()
        .input('mobile', sql.VarChar, inputValue)
        .query('SELECT customer_id, email FROM customer_contacts WHERE mobile = @mobile');

      if (userResult.recordset.length === 0) {
        // Customer not found
        res.status(404).json({ message: 'Customer not found' });
        return;
      }
      const customer_id = userResult.recordset[0].customer_id;

      let result = await pool
        .request()
        .input('customer_id', sql.Int, customer_id)
        .query('SELECT is_verified FROM customers WHERE customer_id = @customer_id');

      // if (result.recordset[0].is_verified == 0) {
      //   res.status(403).send("Customer not verified! Please contact customer service");
      // } else
      if (result.recordset.length == 0) {
        res.status(403).send('Customer not found!');
      } else {
        // Generate OTP
        const otp = Math.floor(Math.random() * (9999 - 1000 + 1) + 1000);
        // console.log('otp', otp);

        // Store OTP in the database
        const otpExpiry = new Date(Date.now() + 10 * 60 * 1000); // Expiry time: 10 minutes
        if (result.recordset.length > 0) {
          // Existing user
          const userEmail = userResult.recordset[0].email;

          await pool
            .request()
            .input('user_id', sql.Int, customer_id)
            .input('mobile', sql.VarChar, inputValue)
            .input('otp', sql.Int, otp)
            .input('expires_at', sql.DateTime, otpExpiry)
            .query(
              'INSERT INTO otp_codes (user_id, mobile_or_email, otp, expires_at) VALUES (@user_id, @mobile, @otp, @expires_at)'
            );

          // Send OTP via SMS
          if (process.env.NODE_ENV == 'production' || process.env.NODE_ENV == 'sandbox') {
            //send WhatsApp Message Here ----------------->

            const body = { otp, mobile: inputValue };

            try {
              const response = sendWhatsAppOtpToRnl(body);

              if (response && response.success) {
                console.log('WhatsApp OTP sent successfully.');
              } else {
                throw new Error('WhatsApp OTP process failed with no success response.');
              }
            } catch (error) {
              console.error('WhatsApp OTP failed:', error.message);
            }

            sendOTP(inputValue, otp);
            if (userEmail) {
              sendOTPEmail(userEmail, otp);
            }
            // console.log(otp);
          }

          res.status(200).send({
            message: 'OTP sent successfully',
            // otp: otp
          });
        } else {
          // New user
          // Customer not found, create new user
          // let newUser = await createUser(pool, mobile, otp, otpExpiry);
          // res.status(201).json("OTP sent successfully");
        }
      }
    } catch (error) {
      console.error('Invalid Mobile Number:', error);
      res.status(500).send('Invalid Mobile Number');
    }
  } else {
    try {
      let pool = await connectToDatabase();

      // Check if user exists
      const userResult = await pool
        .request()
        .input('email', sql.VarChar, inputValue)
        .query('SELECT customer_id FROM customers WHERE email = @email');
      if (userResult.recordset.length === 0) {
        // Customer not found
        res.status(404).json({ message: 'Customer not found' });
        return;
      }
      const customer_id = userResult.recordset[0].customer_id;

      let result = await pool
        .request()
        .input('customer_id', sql.Int, customer_id)
        .query('SELECT is_verified FROM customers WHERE customer_id = @customer_id');
      // console.log(result.recordset[0])

      // if (result.recordset[0].is_verified == 0) {
      //   res.status(403).send("Customer not verified! Please contact customer service");
      // } else
      if (result.recordset.length == 0) {
        res.status(403).send('Customer not found!');
      } else {
        // Generate OTP
        const otp = Math.floor(Math.random() * (9999 - 1000 + 1) + 1000);

        // Store OTP in the database
        const otpExpiry = new Date(Date.now() + 10 * 60 * 1000); // Expiry time: 10 minutes
        if (result.recordset.length > 0) {
          await pool
            .request()
            .input('user_id', sql.Int, customer_id)
            .input('email', sql.VarChar, inputValue)
            .input('otp', sql.Int, otp)
            .input('expires_at', sql.DateTime, otpExpiry)
            .query(
              'INSERT INTO otp_codes (user_id, mobile_or_email, otp, expires_at) VALUES (@user_id, @email, @otp, @expires_at)'
            );
          // console.log(otp);
          if (process.env.NODE_ENV == 'production' || process.env.NODE_ENV == 'sandbox') {
            // Send OTP via email
            sendOTPEmail(inputValue, otp);
            // console.log(otp);
          }

          res.status(200).send({
            message: 'OTP sent successfully',
            // otp: otp
          });
        }
      }
    } catch (error) {
      console.error('Invalid Email:', error);
      res.status(500).send('Invalid Email');
    }
  }
};

export const verifyOtp = async (req, res) => {
  const { mobileOrEmail, otp } = req.body;

  try {
    let pool = await connectToDatabase();

    // Retrieve OTP and user details from the database
    let result = await pool
      .request()
      .input('otp', sql.Int, otp)
      .query('SELECT * FROM otp_codes WHERE otp = @otp AND is_used = 0');
    // console.log("get otp_codes data",result)

    if (result.recordset.length > 0) {
      const userOtp = result.recordset[0];
      const storedOTP = userOtp.otp;
      const expiryTime = userOtp.expires_at;
      const storedMobileOrEmail = userOtp.mobile_or_email;
      const customer_id = userOtp.user_id;
      // console.log("userOtp", userOtp);

      const userQuery = await pool.request().input('user_id', sql.Int, customer_id).query(`
                  SELECT 
                      customers.* ,
                      admin_users.id AS admin_id, 
                      admin_users.email as rm_email,
                      admin_users.[mobileNo]  as rm_mobile,
                      admin_users.profile_image  as rm_profile_image,
                      admin_users.profileimage_document as rm_profileimage_document
                  FROM 
                    customers
                  LEFT JOIN 
                    admin_users 
                  ON 
                    customers.rm_id = admin_users.id WHERE customers.customer_id = @user_id`);
      const userData = userQuery.recordset[0];

      // const photoImageDocumentUrl = `https://sandboxrnl.vjoneparivaar.com/${userData.rm_profileimage_document}`;
      // const ImageURL = `${req.protocol}://${req.get("host")}/${userData.rm_profileimage_document}`;
      // console.log("ImageURL", ImageURL);

      // console.log('userData', userData);
      let userContactsQuery;

      userContactsQuery = await pool
        .request()
        .input('mobileOrEmail', mobileOrEmail)
        .query(
          'SELECT * FROM customer_contacts WHERE mobile = @mobileOrEmail OR email = @mobileOrEmail'
        );

      const userContactsData = userContactsQuery.recordset[0];

      if (storedMobileOrEmail == mobileOrEmail) {
        // Verify OTP and check if it's still valid
        if (expiryTime > new Date()) {
          // OTP verification successful

          // Mark OTP as used
          await pool
            .request()
            .input('mobileOrEmail', sql.VarChar, mobileOrEmail)
            .input('otp', sql.VarChar(6), storedOTP)
            .query('UPDATE otp_codes SET is_used = 1 WHERE mobile_or_email = @mobileOrEmail');

          const customerUnits = await pool
            .request()
            .input('customer_id', sql.Int, customer_id)
            .query(`SELECT * FROM customer_bookings_units WHERE customer_id = @customer_id`);

          const customerUnitsResult = customerUnits.recordset[0];
          const customerBUID = customerUnitsResult?.BUId;
          const customerWingName = customerUnitsResult?.wing;

          const CustomerUnitRM = await pool
            .request()
            .input('project_id', sql.Int, customerBUID)
            .input('wing_name', sql.NVarChar, customerWingName)
            .query(
              `SELECT * FROM [admin_users_projects] WHERE project_id = @project_id and wing_name = @wing_name`
            );

          const CustomerUnitRMResult = CustomerUnitRM.recordset[0];
          const admin_user_id = CustomerUnitRMResult?.admin_user_id;

          const fetchProjectRm = await pool
            .request()
            .input('admin_user_id', sql.Int, admin_user_id)
            .query(`SELECT * FROM admin_users WHERE id = @admin_user_id`);

          // Generate JWT token
          const tokens = generateTokens(userData);

          const tdsCertificateExist = await verifyUserPanToDisplayNotice({
            user_id: userData?.customer_id,
          });

          // Add refresh token in db
          // Mark OTP as used
          await pool
            .request()
            .input('user_id', sql.Int, customer_id)
            .input('token', sql.VarChar, tokens.refreshToken)
            .query('INSERT INTO refresh_tokens (user_id, token) VALUES (@user_id, @token)');

          // Fetch tooltip views from new table
          const tooltipViewResult = await pool
            .request()
            .input('customer_id', sql.Int, userData.customer_id)
            .query(
              `SELECT tooltip_type FROM customer_tooltip_views WHERE customer_id = @customer_id`
            );

          const seenTooltips = tooltipViewResult.recordset.map((t) => t.tooltip_type);

          const tooltipSeenStates = {
            dashboard: seenTooltips.includes('dashboard'),
            recommendation: seenTooltips.includes('recommendation'),
            ewallet: seenTooltips.includes('ewallet'),
            redeem: seenTooltips.includes('redeem'),
            bottomBar: seenTooltips.includes('bottomBar'),
            profile: seenTooltips.includes('profile'),
          };

          // Return user details
          res.status(200).json({
            user: {
              id: userData.customer_id,
              user_id: userData.id,
              name: userData.name,
              email: userContactsData.email,
              mobile: userContactsData.mobile,
              country_code: userContactsData.country_code,
              rm: userData?.rm_display_name,
              rmId: userData?.rm_id,
              survey_completed: userData.survey_completed,
              is_verified: userData.is_verified,
              rm_email: userData?.rm_email,
              rm_mobile: userData?.rm_mobile,
              rm_profile_image: userData?.rm_profile_image,
              tdsCertificateExist: tdsCertificateExist,
              ProjectRM: fetchProjectRm,
              // rm_profileimage_document: photoImageDocumentUrl,
              tooltipSeenStates: tooltipSeenStates,
              role: userData?.role,
            },
            units: customerUnits.recordset,

            tokens: tokens,
            message: 'OTP verified successfully',
          });
        } else {
          res.status(400).send('OTP Expired');
        }
      } else {
        res.status(404).send('Mobile/Email Mismatch');
      }
    } else {
      res.status(404).send('Invalid OTP');
    }
  } catch (error) {
    console.error('Error verifying OTP:', error);
    res.status(500).send('Error verifying OTP');
  }
};

export const verifyGoogleSignIn = async (req, res) => {
  // const { googleId, name, email } = req.user;
  // console.log('req.user', req.user);
  try {
    //   let pool = await connectToDatabase();
    //   if (result.recordset.length > 0) {
    //     const userQuery = await pool.request().input("user_id", sql.Int, customer_id).query(`
    //                 SELECT
    //                     customers.* ,
    //                     admin_users.id AS admin_id,
    //                     admin_users.email as rm_email,
    //                     admin_users.[mobileNo]  as rm_mobile,
    //                     admin_users.profile_image  as rm_profile_image,
    //                     admin_users.profileimage_document as rm_profileimage_document
    //                 FROM
    //                   customers
    //                 LEFT JOIN
    //                   admin_users
    //                 ON
    //                   customers.rm_id = admin_users.id WHERE customers.customer_id = @user_id`);
    //     const userData = userQuery.recordset[0];
    //     // const photoImageDocumentUrl = `https://sandboxrnl.vjoneparivaar.com/${userData.rm_profileimage_document}`;
    //     // const ImageURL = `${req.protocol}://${req.get("host")}/${userData.rm_profileimage_document}`;
    //     // console.log("ImageURL", ImageURL);
    //     // console.log("userData", userData);
    //     const userContactsQuery = await pool
    //       .request()
    //       .input("mobileOrEmail", mobileOrEmail)
    //       .query(
    //         "SELECT * FROM customer_contacts WHERE RIGHT(REPLACE(REPLACE(REPLACE(mobile, '+', ''), '-', ''), ' ', ''), 10) = @mobileOrEmail OR email = @mobileOrEmail"
    //       );
    //     const userContactsData = userContactsQuery.recordset[0];
    //     if (storedMobileOrEmail == mobileOrEmail) {
    //       // Verify OTP and check if it's still valid
    //       if (expiryTime > new Date()) {
    //         // OTP verification successful
    //         // Mark OTP as used
    //         await pool
    //           .request()
    //           .input("mobileOrEmail", sql.VarChar, mobileOrEmail)
    //           .input("otp", sql.VarChar(6), storedOTP)
    //           .query("UPDATE otp_codes SET is_used = 1 WHERE mobile_or_email = @mobileOrEmail");
    //         const customerUnits = await pool
    //           .request()
    //           .input("customer_id", sql.Int, customer_id)
    //           .query(`SELECT * FROM customer_bookings_units WHERE customer_id = @customer_id`);
    //         // Generate JWT token
    //         const tokens = generateTokens(userData);
    //         // Add refresh token in db
    //         // Mark OTP as used
    //         await pool
    //           .request()
    //           .input("user_id", sql.Int, customer_id)
    //           .input("token", sql.VarChar, tokens.refreshToken)
    //           .query("INSERT INTO refresh_tokens (user_id, token) VALUES (@user_id, @token)");
    //         // Return user details
    //         res.status(200).json({
    //           user: {
    //             id: userData.customer_id,
    //             user_id: userData.id,
    //             name: userData.name,
    //             email: userContactsData.email,
    //             mobile: userContactsData.mobile,
    //             rm: userData?.rm_display_name,
    //             rmId: userData?.rm_id,
    //             survey_completed: userData.survey_completed,
    //             is_verified: userData.is_verified,
    //             rm_email: userData?.rm_email,
    //             rm_mobile: userData?.rm_mobile,
    //             rm_profile_image: userData?.rm_profile_image,
    //             // rm_profileimage_document: photoImageDocumentUrl,
    //           },
    //           units: customerUnits.recordset,
    //           tokens: tokens,
    //           message: "OTP verified successfully",
    //         });
    //       } else {
    //         res.status(400).send("OTP Expired");
    //       }
    //     } else {
    //       res.status(404).send("Mobile/Email Mismatch");
    //     }
    //   } else {
    //     res.status(404).send("Invalid OTP");
    //   }
  } catch (error) {
    console.error('Error verifying OTP:', error);
    res.status(500).send('Error verifying OTP');
  }
};

export const refreshToken = async (req, res) => {
  const { token } = req.body;

  if (!token) {
    return res.sendStatus(401);
  }

  try {
    let pool = await connectToDatabase();

    const result = await pool
      .request()
      .input('token', sql.VarChar, token)
      .query('SELECT * FROM refresh_tokens WHERE token = @token');
    // console.log("dbtoken", result.recordset[0]);

    const storedToken = result.recordset[0];

    if (!storedToken) {
      return res.sendStatus(403);
    }

    jwt.verify(token, process.env.JWT_REFRESH_SECRET, async (err, user) => {
      if (err) {
        return res.sendStatus(403);
      }

      const tokens = generateTokens(user);
      // console.log("user_id", user);
      await pool
        .request()
        .input('user_id', sql.Int, user.id)
        .input('token', sql.VarChar, tokens.refreshToken)
        .query('UPDATE refresh_tokens SET token = @token WHERE user_id = @user_id');

      res.json(tokens);
    });
  } catch (error) {
    console.error(error);
    res.status(500).send('Internal Server Error');
  }
};

export const logout = async (req, res) => {
  const { token } = req.body;

  try {
    let pool = await connectToDatabase();

    await pool
      .request()
      .input('token', sql.VarChar, token)
      .query('DELETE FROM refresh_tokens WHERE token = @token');
    res.send('Logout successful');
  } catch (error) {
    console.error(error);
    res.status(500).send('Internal Server Error');
  }
};

export const markTooltipSeen = async (req, res) => {
  const userId = req.user.id;
  const { tooltipType } = req.body;

  const validTooltips = [
    'dashboard',
    'recommendation',
    'ewallet',
    'redeem',
    'bottomBar',
    'profile',
  ];
  if (!validTooltips.includes(tooltipType)) {
    return res.status(400).json({ error: 'Invalid tooltip type' });
  }

  try {
    const pool = await connectToDatabase();

    await pool
      .request()
      .input('customer_id', sql.Int, userId)
      .input('tooltip_type', sql.VarChar, tooltipType).query(`
        IF NOT EXISTS (
          SELECT 1 FROM customer_tooltip_views
          WHERE customer_id = @customer_id AND tooltip_type = @tooltip_type
        )
        BEGIN
          INSERT INTO customer_tooltip_views (customer_id, tooltip_type)
          VALUES (@customer_id, @tooltip_type)
        END
      `);

    res.status(200).json({ message: `${tooltipType} tooltip marked as seen` });
  } catch (error) {
    // Optional: Check for unique constraint violation
    if (error.originalError?.info?.number === 2627) {
      // Unique constraint violation, safe to ignore
      return res.status(200).json({ message: `${tooltipType} tooltip already marked` });
    }

    console.error('Error marking tooltip as seen:', error);
    res.status(500).json({ error: 'Server error while marking tooltip' });
  }
};

export const resetTooltips = async (req, res) => {
  const userId = req.user.id;

  try {
    const pool = await connectToDatabase();

    await pool.request().input('customer_id', sql.Int, userId).query(`
        DELETE FROM customer_tooltip_views WHERE customer_id = @customer_id
      `);

    res.status(200).json({ message: 'Tooltips reset successfully' });
  } catch (error) {
    console.error('Failed to reset tooltips:', error);
    res.status(500).json({ error: 'Server error while resetting tooltips' });
  }
};
