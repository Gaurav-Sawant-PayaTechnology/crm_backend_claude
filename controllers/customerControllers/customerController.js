import connectToDatabase from '../../db/dbConfig.js';
import sql from 'mssql';
import axios from 'axios';
import { areNamesEquivalent } from '../../utils/utils.js';
import {
  addTransactionPendingRecords,
  calculateFinalRedeemablePoints,
  checkExistingTransaction,
  executeIMPSTransaction,
  executeUPITransaction,
  getCustomerNameFromDB,
  getCustomerNameUpdatedByAdminRm,
  insertTransactionAuditLog,
  processRedeemPointsWhatsappMessages,
  verifyBankAndName,
  verifyUPIandName,
  verifyUserIdandProjectId,
} from '../../utils/walletUtils.js';

import https from 'https';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { dirname } from 'path';
const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const TDS_FOLDER = path.join(__dirname, '..', '..', 'tds_certificates');
const httpsAgent = new https.Agent({ rejectUnauthorized: false });

// ── Redemption Pause Config ──────────────────────────────────────────
// Toggle this flag to pause/resume customer points redemption.
// TODO: Replace with API call to a system_config / feature_flags DB table
//       e.g. const { isRedemptionPaused } = await getFeatureFlags();
const IS_REDEMPTION_PAUSED = true;
const REDEMPTION_PAUSE_MESSAGE =
  'Points redemption is temporarily unavailable due to scheduled maintenance. Please try again later.';
// ─────────────────────────────────────────────────────────────────────

// console.log('TDS_FOLDER:', TDS_FOLDER);
// console.log('Resolved TDS_FOLDER:', TDS_FOLDER);
// console.log('Exists:', fs.existsSync(TDS_FOLDER));

// export const postTdsCertificatesByPan = (req, res) => {
//   const pan = req.body.pan?.toLowerCase();

//   if (!pan) {
//     return res.status(400).json({ error: 'PAN is required in request body' });
//   }

//   fs.readdir(TDS_FOLDER, (err, files) => {
//     if (err) {
//       return res.status(500).json({ error: 'Error reading TDS directory' });
//     }

//     const matchedFiles = files.filter(file =>
//       file?.toLowerCase().startsWith(pan) && file.endsWith('.pdf')
//     );

//     if (matchedFiles.length === 0) {
//       return res.status(404).json({ message: 'No TDS certificates found for this PAN' });
//     }

//     const fileURLs = matchedFiles.map(filename => `/api/tds/download/${filename}`);
//     res.json({ files: fileURLs });
//   });
// };

export const verifyUserPanToDisplayNotice = async ({ user_id }) => {
  if (!user_id) {
    return false;
  }

  try {
    const pool = await connectToDatabase();
    const result = await pool
      .request()
      .input('user_id', sql.Int, user_id)
      .query(`SELECT [PAN] FROM [customers] WHERE customer_id = @user_id`);

    if (result.recordset.length === 0) {
      return false;
    }

    const USER_PAN = result.recordset[0].PAN;
    if (!USER_PAN) {
      return false;
    }

    const panLower = USER_PAN?.toLowerCase();

    // Check if TDS folder exists
    if (!fs.existsSync(TDS_FOLDER)) {
      return false;
    }

    const files = fs.readdirSync(TDS_FOLDER);
    const hasPdf = files.some(
      (file) => file?.toLowerCase().startsWith(panLower) && file?.toLowerCase().endsWith('.pdf')
    );

    return hasPdf;
  } catch (err) {
    console.error('Error in verifyUserPanToDisplayNotice:', err.message);
    throw new Error(err.message);
  }
};

export const postTdsCertificatesByPan = async (req, res) => {
  const user_id = req.body.user_id;
  if (!user_id) {
    return res.status(400).json({ message: 'user_id is required in request body' });
  }

  try {
    const pool = await connectToDatabase();
    const result = await pool
      .request()
      .input('user_id', sql.Int, user_id)
      .query(`SELECT [PAN] FROM [customers] WHERE customer_id = @user_id`);

    if (result.recordset.length === 0) {
      return res.status(404).json({ message: 'Customer not found' });
    }

    const pan = result.recordset[0].PAN?.toLowerCase();
    if (!pan) {
      return res.status(400).json({ error: 'PAN is missing for the customer' });
    }

    fs.readdir(TDS_FOLDER, (err, files) => {
      if (err) {
        console.error('Error reading TDS folder:', err);
        return res.status(500).json({ error: 'Error reading TDS directory' });
      }

      const matchedFiles = files.filter(
        (file) => file?.toLowerCase().startsWith(pan) && file.endsWith('.pdf')
      );

      if (matchedFiles.length === 0) {
        return res.status(404).json({ message: 'No TDS certificates found for this PAN' });
      }

      const fileURLs = matchedFiles.map((filename) => `/api/tds/download/${filename}`);
      return res.status(200).json({ files: fileURLs });
    });
  } catch (error) {
    console.error('Error fetching TDS certificates:', error);
    return res.status(500).json({ error: 'Internal server error' });
  }
};

export const downloadTdsCertificate = async (req, res) => {
  try {
    const { filename } = req.body;

    if (!filename || typeof filename !== 'string') {
      return res.status(400).json({ message: 'Filename is required and must be a string' });
    }

    const filePath = path.join(TDS_FOLDER, filename);

    // preventing file traversal
    const resolvedPath = path.resolve(TDS_FOLDER, filename);
    if (!resolvedPath.startsWith(path.resolve(TDS_FOLDER))) {
      return res.status(403).json({ message: 'Access denied: invalid filename' });
    }

    // check if file exist
    if (!fs.existsSync(filePath)) {
      return res.status(404).json({ message: 'File not found' });
    }

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);

    const fileStream = fs.createReadStream(filePath);
    fileStream.pipe(res);

    //Handle stream errors
    fileStream.on('error', (err) => {
      console.error('Stream error:', err);
      res.status(500).json({ message: 'Error streaming the file' });
    });
  } catch (error) {
    console.error('Error while downloading TDS certificate:', error);
    res.status(500).json({ message: 'Internal server error while downloading file' });
  }
};

export const getUnits = async (req, res) => {
  const customer_id = req.body.customerId;

  let pool = await connectToDatabase();
  try {
    let result = await pool
      .request()
      .input('customer_id', sql.Int, customer_id)
      .query(`SELECT * FROM customer_bookings_units WHERE customer_id = @customer_id`);

    if (result.recordset.length === 0) {
      res.status(400).send('No units Found');
    } else {
      res.status(200).json(result.recordset);
    }
  } catch (error) {
    console.error('Error fetching units:', error);
    res.status(500).send('Error fetching units');
  }
};

export const getBankDetails = async (req, res) => {
  try {
    const { user_id } = req.body;

    if (!user_id) {
      return res.status(400).json({ msg: 'User id not found' });
    }

    let pool = await connectToDatabase();
    let result = await pool
      .request()
      .input('user_id', user_id)
      .query(`SELECT * from [bank_details] where user_id = @user_id AND upi_id IS NULL`);
    // console.log("getBankDetails",result)

    if (result.recordset[0] && result.recordset.length > 0) {
      return res.status(200).json({ success: true, data: result.recordset });
    }
    // else {
    //   return res.status(404).json({ success: false, msg: "Bank details not found." });
    // }
    return res.status(200).send({ message: 'No Bank Accounts.' });
  } catch (error) {
    console.error('Database error:', error);
    res.status(500).json({ msg: 'Internal server error', error: error.message });
  }
};

// export const editProfile = async (req, res) => {
//   try {
//     const { customerId, mobile, email } = req.body;
//     // console.log('re.body', req.body)

//     if (!customerId) {
//       return res.status(400).json({ message: 'Customer not found' });
//     }
//     let pool = await connectToDatabase();
//     let result = await pool
//       .request()
//       .input('customerId', customerId)
//       .input('mobile', mobile)
//       .input('email', email)
//       .query(
//         `UPDATE customer_contacts SET mobile=@mobile, email=@email WHERE customer_id = @customerId`
//       );

//     let result2 = await pool
//       .request()
//       .input('customerId', customerId)
//       .input('mobile', mobile)
//       .input('email', email)
//       .query(`UPDATE [customers] SET mobile=@mobile, email=@email WHERE customer_id = @customerId`);

//     if (result.rowsAffected[0] > 0 && result2.rowsAffected[0] > 0) {
//       return res.status(200).json({
//         success: true,
//         message: 'Profile Updated',
//         data: { mobile, email },
//       });
//     } else {
//       return res.status(400).json({ success: false, message: 'Failed to update profile.' });
//     }
//   } catch (error) {
//     console.error('Database error:', error);
//     res.status(500).json({ msg: 'Internal server error', error: error.message });
//   }
// };

// export const AddAccount = async (req, res) => {
//   const {
//     id_number,
//     ifsc,
//     bank_name,
//     branch_name,
//     upi_id,
//     user_id,
//     user_name,
//   } = req.body;

//   if (!id_number || !ifsc) {
//     return res.status(400).json({ msg: "All fields are required" });
//   }

//   try {
//     BigInt(id_number);
//   } catch (e) {
//     return res.status(400).json({ msg: "Invalid account number" });
//   }

//   try {
//     let pool = await connectToDatabase();
//     let checkResult = await pool
//       .request()
//       .input("account_number", sql.VarChar, id_number)
//       .input("IFSC_code", sql.VarChar, ifsc).query(`
//           SELECT COUNT(*) as count FROM [bank_details]
//           WHERE account_number = @account_number AND IFSC_code = @IFSC_code
//         `);

//     if (checkResult.recordset[0].count > 0) {
//       return res.status(400).json({ msg: "Account already exists" });
//     }

//     const token = `eyJ0eXAiOiJKV1QiLCJhbGciOiJIUzI1NiJ9.eyJmcmVzaCI6ZmFsc2UsImlhdCI6MTY0NzEwNDcxNCwianRpIjoiOWNhMDViZTAtZTMwYS00NTc5LTk5MzEtYWY3MmVmYzg1ZGFhIiwidHlwZSI6ImFjY2VzcyIsImlkZW50aXR5IjoiZGV2LmphdmRla2Fyc0BhYWRoYWFyYXBpLmlvIiwibmJmIjoxNjQ3MTA0NzE0LCJleHAiOjE5NjI0NjQ3MTQsInVzZXJfY2xhaW1zIjp7InNjb3BlcyI6WyJyZWFkIl19fQ.cGYIaxfNm0BDCol5_7I1DaJFZE-jXSel2E63EHl2A4A`;

//     const verificationResponse = await axios.post(
//       "https://kyc-api.surepass.io/api/v1/bank-verification/pennyless",
//       { id_number, ifsc, ifsc_details: true },
//       {
//         headers: {
//           "Content-Type": "application/json",
//           Authorization: `Bearer ${token}`,
//         },
//       }
//     );

//     const verificationData = verificationResponse.data;
//     const verifyName = areNamesEquivalent(
//       verificationData.data.full_name,
//       user_name
//     ); // Use the imported function

//     if (!verifyName) {
//       return res
//         .status(400)
//         .json({
//           msg: "Your bank account name does not match with your property details",
//           details: verificationData,
//         });
//     } else if (
//       verificationData.status_code == 500 &&
//       verificationData.success == false &&
//       verificationData.messge == "Contact Support."
//     ) {
//       return res
//         .status(400)
//         .json({
//           msg: "Invalid IFSC code & Account number ",
//           details: verificationData.data,
//         });
//     } else if (
//       verificationData.data.account_exists == false &&
//       !verificationData.data.ifsc_details.ifsc &&
//       !verificationData.data.ifsc_details.imps
//     ) {
//       return res
//         .status(400)
//         .json({
//           msg: "Invalid IFSC code & Account number ",
//           details: verificationData.data,
//         });
//     } else if (
//       verificationData.data.account_exists == true &&
//       !verificationData.data.ifsc_details.ifsc
//     ) {
//       return res
//         .status(400)
//         .json({ msg: "Invalid IFSC code ", details: verificationData.data });
//     } else if (
//       (verificationData.data.account_exists == false &&
//         verificationData.data.ifsc_details.ifsc == ifsc) ||
//       verificationData.data.ifsc_details
//     ) {
//       return res
//         .status(400)
//         .json({
//           msg: "Invalid Account number ",
//           details: verificationData.data,
//         });
//     } else if (
//       verificationData.data.account_exists == true &&
//       !verificationData.data.ifsc_details.ifsc &&
//       verificationData.data.ifsc_details.imps == false
//     ) {
//       return res
//         .status(400)
//         .json({
//           msg: "IMPS is disabled for your account ",
//           details: verificationData.data,
//         });
//     }
//     let result = await pool
//       .request()
//       .input("user_id", sql.Int, user_id)
//       .input(
//         "bank_name",
//         sql.VarChar,
//         bank_name || verificationData.data.bank_name || "Unknown Bank"
//       )
//       .input("account_number", sql.VarChar, id_number)
//       .input("IFSC_code", sql.VarChar, ifsc)
//       .input(
//         "branch_name",
//         sql.VarChar,
//         branch_name || verificationData.data.branch_name || "Unknown Branch"
//       )
//       .input("upi_id", sql.VarChar, upi_id)
//       .input("status", sql.VarChar, "verified").query(`
//           INSERT INTO [bank_details]
//           ([user_id], [bank_name], [account_number], [IFSC_code], [branch_name], [upi_id], [status])
//           VALUES
//           (@user_id, @bank_name, @account_number, @IFSC_code, @branch_name, @upi_id, @status)
//         `);

//     if (result.rowsAffected[0] > 0) {
//       return res
//         .status(200)
//         .json({
//           msg: "Account verified and added successfully",
//           status: "verified",
//         });
//     } else {
//       return res
//         .status(500)
//         .json({ msg: "Failed to add account to the database" });
//     }
//   } catch (error) {
//     if (error.response) {
//       console.error("Error occurred", error.response.data);
//       if (
//         verificationData.status_code == 500 &&
//         verificationData.success == false &&
//         verificationData.messge == "Contact Support."
//       ) {
//         return res
//           .status(400)
//           .json({
//             msg: "Invalid IFSC code & Account number ",
//             details: verificationData.data,
//           });
//       }
//       return res
//         .status(error.response.status)
//         .json({ msg: error.response.data.message });
//     } else if (error.message) {
//       console.error("Error occurred", error.message);
//       return res.status(500).send(error.message);
//     } else {
//       return res.status(500).json({ msg: error.response.data.message });
//     }
//   }
// };

// export const AddAccount = async (req, res) => {
//   const {
//     id_number,
//     ifsc,
//     bank_name,
//     branch_name,
//     upi_id,
//     user_id,
//     user_name,
//   } = req.body;

//   if (!id_number || !ifsc) {
//     return res.status(400).json({ msg: "All fields are required" });
//   }

//   try {
//     BigInt(id_number);
//   } catch (e) {
//     return res.status(400).json({ msg: "Invalid account number" });
//   }

//   try {
//     let pool = await connectToDatabase();
//     let checkResult = await pool
//       .request()
//       .input("account_number", sql.VarChar, id_number)
//       .input("IFSC_code", sql.VarChar, ifsc).query(`
//           SELECT COUNT(*) as count FROM [bank_details]
//           WHERE account_number = @account_number AND IFSC_code = @IFSC_code
//         `);

//     if (checkResult.recordset[0].count > 0) {
//       return res.status(400).json({ msg: "Account already exists" });
//     }

//     const token = `eyJ0eXAiOiJKV1QiLCJhbGciOiJIUzI1NiJ9.eyJmcmVzaCI6ZmFsc2UsImlhdCI6MTY0NzEwNDcxNCwianRpIjoiOWNhMDViZTAtZTMwYS00NTc5LTk5MzEtYWY3MmVmYzg1ZGFhIiwidHlwZSI6ImFjY2VzcyIsImlkZW50aXR5IjoiZGV2LmphdmRla2Fyc0BhYWRoYWFyYXBpLmlvIiwibmJmIjoxNjQ3MTA0NzE0LCJleHAiOjE5NjI0NjQ3MTQsInVzZXJfY2xhaW1zIjp7InNjb3BlcyI6WyJyZWFkIl19fQ.cGYIaxfNm0BDCol5_7I1DaJFZE-jXSel2E63EHl2A4A`;

//     const verificationResponse = await axios.post(
//       "https://kyc-api.surepass.io/api/v1/bank-verification/pennyless",
//       { id_number, ifsc, ifsc_details: true },
//       {
//         headers: {
//           "Content-Type": "application/json",
//           Authorization: `Bearer ${token}`,
//         },
//       }
//     );

//     const verificationData = verificationResponse.data;
//     console.log("areNamesEquivalent... calling...");
//     const verifyName = areNamesEquivalent(
//       verificationData.data.full_name,
//       user_name
//     );
//     console.log("areNamesEquivalent RESULT --> ", verifyName);

//     // Handle account name mismatch
//     if (!verifyName) {
//       return res.status(400).json({
//         msg: "Your bank account name does not match with your property details",
//         details: verificationData,
//       });
//     }

//     // Handle specific cases like invalid account or IFSC code
//     if (
//       verificationData.status_code === 500 &&
//       verificationData.success === false
//     ) {
//       // Check if the message is "Contact Support"
//       if (verificationData.message === "Contact Support.") {
//         return res.status(400).json({
//           msg: "Invalid IFSC code & Account number",
//           details: verificationData,
//         });
//       } else if (!verificationData.data.account_exists) {
//         return res.status(400).json({
//           msg: "Invalid account number",
//           details: verificationData.data,
//         });
//       }
//     }

//     if (!verificationData.data.ifsc_details.ifsc) {
//       return res.status(400).json({
//         msg: "Invalid IFSC code",
//         details: verificationData.data,
//       });
//     }

//     if (!verificationData.data.ifsc_details.imps) {
//       return res.status(400).json({
//         msg: "IMPS is disabled for your account",
//         details: verificationData.data,
//       });
//     }

//     // If all validations pass, insert into the database
//     let result = await pool
//       .request()
//       .input("user_id", sql.Int, user_id)
//       .input(
//         "bank_name",
//         sql.VarChar,
//         bank_name || verificationData.data.bank_name || "Unknown Bank"
//       )
//       .input("account_number", sql.VarChar, id_number)
//       .input("IFSC_code", sql.VarChar, ifsc)
//       .input(
//         "branch_name",
//         sql.VarChar,
//         branch_name || verificationData.data.branch_name || "Unknown Branch"
//       )
//       .input("upi_id", sql.VarChar, upi_id)
//       .input("status", sql.VarChar, "verified").query(`
//           INSERT INTO [bank_details]
//           ([user_id], [bank_name], [account_number], [IFSC_code], [branch_name], [upi_id], [status])
//           VALUES
//           (@user_id, @bank_name, @account_number, @IFSC_code, @branch_name, @upi_id, @status)
//         `);

//     if (result.rowsAffected[0] > 0) {
//       return res.status(200).json({
//         msg: "Account verified and added successfully",
//         status: "verified",
//       });
//     } else {
//       return res
//         .status(500)
//         .json({ msg: "Failed to add account to the database" });
//     }
//   } catch (error) {
//     // catch (error) {

//     //   console.error("Error occurred", error);

//     //   // Handle specific error from axios or fallback to a generic error
//     //   if (error.response) {
//     //     return res.status(error.response.status).json({ msg: error.response.data.message });
//     //   } else {
//     //     return res.status(500).json({ msg: "An unexpected error occurred. Please try again later." });
//     //   }
//     // }
//     console.error("Error occurred:", error);

//     // Handle specific error from axios response if it exists
//     if (error.response) {
//       console.error("error.respone.data", error.response.data);
//       // Return the entire response object for detailed debugging
//       if (error.response.data.success === false) {
//         // Check if the message is "Contact Support"
//         if (
//           error.response.data.data.account_exists == false &&
//           !error.response.data.data.ifsc_details?.ifsc
//         ) {
//           return res.status(400).json({
//             msg: "Invalid IFSC code & Account number",
//             details: error.response.data,
//           });
//         } else if (
//           !error.response.data.data.account_exists &&
//           error.response.data.data.ifsc_details?.ifsc
//         ) {
//           return res.status(400).json({
//             msg: "Invalid account number",
//             details: error.response.data.data,
//           });
//         } else if (
//           error.response.data.data.account_exists &&
//           !error.response.data.data.ifsc_details?.ifsc
//         ) {
//           return res.status(400).json({
//             msg: "Invalid IFSC code",
//             details: error.response.data.data,
//           });
//         }
//       }
//       return res.status(error.response.status).json({
//         msg: "Error occurred during verification",
//         error: error.response.data, // Send the full error data received from the API
//       });
//     } else {
//       // If there's no response (other types of errors), return the whole error object
//       return res.status(500).json({
//         msg: "An unexpected error occurred. Please try again later.",
//         error: error.message || error, // Return the error message or the whole error object
//       });
//     }
//   }
// };

export const getCustomerByAddress = async (req, res) => {
  let pool;
  try {
    const { project, wing, unit_no } = req.query;
    if (!project || !wing || !unit_no) {
      return res.status(400).json({
        success: false,
        message: 'Missing parameters: project, wing, or unit_no.',
      });
    }

    pool = await connectToDatabase();

    // First query: Get customer_id and BUId from customer_bookings_units
    const queryResult1 = await pool
      .request()
      .input('project', sql.VarChar, project)
      .input('wing', sql.VarChar, wing)
      .input('unit_no', sql.VarChar, unit_no).query(`
        SELECT customer_id, BUId, unit_id
        FROM customer_bookings_units
        WHERE project = @project AND wing = @wing AND unit_no = @unit_no
      `);

    const customerIdRecord = queryResult1.recordset[0];
    if (!customerIdRecord) {
      return res.status(202).json({
        success: false,
        message: 'Customer not found with the given project, wing, and unit number.',
      });
    }

    const { customer_id, BUId, unit_id } = customerIdRecord;

    // Second query: Get customer details
    const queryResult2 = await pool.request().input('CustomerId', sql.Int, customer_id).query(`
        SELECT *
        FROM customers
        WHERE customer_id = @CustomerId
      `);

    const customerDetails = queryResult2.recordset[0];

    if (customerDetails) {
      // Extract phone number from customer details (adjust field name as per your DB schema)
      const phoneNumber =
        customerDetails.phone || customerDetails.mobile || customerDetails.contact_number;

      // Parse phone number to extract country code and mobile number
      let countryCode = null;
      let mobileNumber = null;

      if (phoneNumber) {
        const cleanPhone = phoneNumber.toString().trim();

        // Check if phone number starts with + (international format)
        if (cleanPhone.startsWith('+')) {
          // Split by '-' if present
          if (cleanPhone.includes('-')) {
            const parts = cleanPhone.split('-');
            countryCode = parts[0]; // e.g., "+91"
            mobileNumber = parts.slice(1).join(''); // e.g., "9765282305"
          } else {
            // Try to extract country code (assuming 2-3 digit country codes)
            const match = cleanPhone.match(/^(\+\d{1,3})(\d+)$/);
            if (match) {
              countryCode = match[1];
              mobileNumber = match[2];
            } else {
              // Fallback
              mobileNumber = cleanPhone;
            }
          }
        } else {
          // If no country code, treat entire number as mobile number
          mobileNumber = cleanPhone.replace(/\D/g, ''); // Remove non-digits
        }
      }

      return res.status(200).json({
        success: true,
        message: 'Customer data fetched successfully.',
        customer: customerDetails.name,
        customer_id: customerDetails.customer_id,
        BUId: BUId,
        CustomerEmail: customerDetails.email,
        unitId: customerIdRecord.unit_id,
        countryCode: countryCode, // e.g., "+91"
        mobileNumber: mobileNumber, // e.g., "9765282305"
        fullPhoneNumber: phoneNumber, // Original format: "+91-9765282305"
      });
    } else {
      return res.status(202).json({
        success: false,
        message: 'Customer record not found in customers table.',
      });
    }
  } catch (error) {
    console.error('Error in getCustomerByAddress:', error);
    return res.status(500).json({
      success: false,
      message: error.message || 'Something went wrong while fetching customer data.',
    });
  }
};

export const AddAccount = async (req, res) => {
  const { id_number, ifsc, bank_name, branch_name, upi_id, user_id, user_name, created_by } =
    req.body;

  if (!id_number || !ifsc) {
    return res.status(400).json({ msg: 'All fields are required' });
  }

  try {
    BigInt(id_number);
  } catch (e) {
    console.log(`Invalid account number: ${e}`);
    return res.status(400).json({ msg: 'Invalid account number' });
  }

  try {
    let pool = await connectToDatabase();
    let checkResult = await pool
      .request()
      .input('account_number', sql.VarChar, id_number)
      .input('IFSC_code', sql.VarChar, ifsc).query(`
          SELECT COUNT(*) as count FROM [bank_details]
          WHERE account_number = @account_number AND IFSC_code = @IFSC_code
        `);

    if (checkResult.recordset[0].count > 0) {
      console.log('Account already exists');
      return res.status(400).json({ msg: 'Account already exists' });
    }

    let customerPanNameResult = await pool.request().input('user_id', sql.Int, user_id).query(`
          SELECT name FROM customers
          WHERE id = @user_id;
        `);

    const customerPanName = customerPanNameResult.recordset[0].name;
    console.log('customerPanName', customerPanName);
    console.log('user_name', user_name);

    if (customerPanName !== user_name) {
      console.log('customerPanName !== user_name');
      return res.status(400).json({ msg: 'Some error occured! Please try again later.' });
    }

    const token = process.env.PAN_TOKEN;
    // let verificationResponse = pennylessBankVerification(
    //   id_number,
    //   ifsc)

    // if (!verificationResponse) {
    //   console.log('Error in pennylessBankVerification');
    //   verificationResponse = pennyDropBankVerification(id_number, ifsc);
    // }

    // await axios.post(
    //   'https://kyc-api.surepass.io/api/v1/bank-verification/pennyless',
    //   { id_number, ifsc, ifsc_details: true },
    //   {
    //     headers: {
    //       'Content-Type': 'application/json',
    //       Authorization: `Bearer ${token}`,
    //     },
    //   }
    // );

    // const verificationData = verificationResponse?.data;
    let verificationData = await pennylessVerificationController(id_number, ifsc, token);
    console.log('after pennyless verificationData : ', verificationData);
    // Check if the response contains an error (status_code 500) or success flag is false
    if (!verificationData) {
      console.log('pennyless API call failed, falling back to the pennydrop API call.');
      // If the first controller fails, call the fallback controller
      verificationData = await pennyDropVerificationController(id_number, ifsc, token);
      if (verificationData.success === false) {
        console.log('surepass both verification apis failed');
        return res
          .status(500)
          .json({ msg: 'Failed to verify bank account. Please try again later.' });
      }
    }

    // Handle the successful response from either controller
    console.log('Verification Data after pennydrop:', verificationData);
    let verifyName = false;
    verifyName = areNamesEquivalent(verificationData?.data?.full_name, customerPanName);
    if (!verifyName) {
      console.log('NAME VERIFICATION --- > NORMAL FLOW FAILED NOW LOOKING FOR UPDATED NAME.');
      const updatedNamesByRM = await getCustomerNameUpdatedByAdminRm(user_id);
      console.log('updatedNamesByRM received ------------> ', updatedNamesByRM);
      console.log('NAME IN BANK ----------> ', verificationData?.data?.full_name);

      verifyName =
        Array.isArray(updatedNamesByRM) &&
        updatedNamesByRM.length > 0 &&
        updatedNamesByRM?.some((element) =>
          areNamesEquivalent(verificationData?.data?.full_name, element?.customer_bank_name)
        );
    }
    console.log('verifyName new value ------>', verifyName);

    // LOG VALUES OF NAME VERIFICATION BOTH - (SUCCESS and FAILED)
    const logValues = {
      userId: user_id,
      userName: customerPanName,
      bankUpiUserName: verificationData?.data?.full_name || 'N.A.',
      requestType: 'NAME_VERIFICATION',
      requestDetails: JSON.stringify(req.body),
      pointsManipulated: 0,
      ipAddress: req.headers['x-forwarded-for'] || req.connection.remoteAddress,
      transactionMethod: 'IMPS',
      verificationStatus: verifyName ? 'PASS' : 'FAIL',
      attemptCount: 0,
      remarks: 'Name verification during add bank account.',
    };
    // console.log('logValues ===', logValues);

    await insertTransactionAuditLog(logValues);

    // Handle account name mismatch
    if (!verifyName) {
      return res.status(400).json({
        msg: 'Your bank account name does not match with your property details',
        details: verificationData,
        customerName: customerPanName,
        nameAsPerBankUPI: verificationData?.data?.full_name || 'N.A.',
      });
    }

    // Handle specific cases like invalid account or IFSC code
    if (verificationData.status_code === 500 && verificationData.success === false) {
      // Check if the message is "Contact Support"
      if (verificationData.message === 'Contact Support.') {
        return res.status(400).json({
          msg: 'Invalid IFSC code & Account number',
          details: verificationData,
        });
      } else if (!verificationData?.data?.account_exists) {
        return res.status(400).json({
          msg: 'Invalid account number',
          details: verificationData.data,
        });
      }
    }

    if (!verificationData.data.ifsc_details.ifsc) {
      return res.status(400).json({
        msg: 'Invalid IFSC code',
        details: verificationData.data,
      });
    }

    if (!verificationData.data.ifsc_details.imps) {
      return res.status(400).json({
        msg: 'IMPS is disabled for your account',
        details: verificationData.data,
      });
    }

    // If all validations pass, insert into the database
    let result = await pool
      .request()
      .input('user_id', sql.Int, user_id)
      .input(
        'bank_name',
        sql.VarChar,
        bank_name || verificationData.data.bank_name || 'Unknown Bank'
      )
      .input('account_number', sql.VarChar, id_number)
      .input('IFSC_code', sql.VarChar, ifsc)
      .input(
        'branch_name',
        sql.VarChar,
        branch_name || verificationData.data.branch_name || 'Unknown Branch'
      )
      .input('upi_id', sql.VarChar, upi_id)
      .input('bank_account_holder_name', sql.VarChar, verificationData.data.full_name)
      .input('created_by', sql.Int, created_by)

      .input('status', sql.VarChar, 'verified').query(`
          INSERT INTO [bank_details]
          ([user_id], [bank_name], [account_number], [IFSC_code], [branch_name], [upi_id], [status], [bank_account_holder_name],[created_by])
          VALUES
          (@user_id, @bank_name, @account_number, @IFSC_code, @branch_name, @upi_id, @status, @bank_account_holder_name, @created_by)
        `);

    if (result.rowsAffected[0] > 0) {
      return res.status(200).json({
        msg: 'Account verified and added successfully',
        status: 'verified',
      });
    } else {
      return res.status(500).json({ msg: 'Failed to add account to the database' });
    }
  } catch (error) {
    // catch (error) {

    //   console.error("Error occurred", error);

    //   // Handle specific error from axios or fallback to a generic error
    //   if (error.response) {
    //     return res.status(error.response.status).json({ msg: error.response.data.message });
    //   } else {
    //     return res.status(500).json({ msg: "An unexpected error occurred. Please try again later." });
    //   }
    // }

    // Handle specific error from axios response if it exists
    if (error.response) {
      console.error('error.respone.data', error.response.data.data);
      // Return the entire response object for detailed debugging
      if (error.response.data.success === false) {
        // Check if the message is "Contact Support"
        if (
          error.response.data?.data?.account_exists == false &&
          !error.response.data?.data?.ifsc_details?.ifsc
        ) {
          return res.status(400).json({
            msg: 'Invalid IFSC code & Account number',
            details: error.response.data,
          });
        } else if (
          !error.response.data?.data?.account_exists &&
          error.response.data?.data?.ifsc_details?.ifsc
        ) {
          return res.status(400).json({
            msg: 'Invalid account number',
            details: error.response.data.data,
          });
        } else if (
          error.response.data?.data?.account_exists &&
          !error.response.data?.data?.ifsc_details?.ifsc
        ) {
          return res.status(400).json({
            msg: 'Invalid IFSC code',
            details: error.response.data.data,
          });
        }
      }
      return res.status(error.response.status).json({
        msg: 'Error occurred during verification',
        error: error.response.data, // Send the full error data received from the API
      });
    } else {
      // If there's no response (other types of errors), return the whole error object
      console.error('Error occurred:', error);
      return res.status(500).json({
        msg: 'An unexpected error occurred. Please try again later.',
        error: error.message || error, // Return the error message or the whole error object
      });
    }
  }
};

export const preRedeemtionPanVerification = async (req, res) => {
  // ── Redemption Pause Guard (reads from system_config table) ─────────
  if (await isRedemptionPaused()) {
    return res.status(503).json({
      success: false,
      message: REDEMPTION_PAUSE_MESSAGE,
    });
  }

  const {
    bankId,
    customerId,
    customerMobile,
    customerNameFromFrontEnd,
    points,
    projectId = 0,
    method,
    upiId,
  } = req.body;

  if (!customerId) {
    return res.status(400).json({
      success: false,
      message: 'customerId is required.',
    });
  }

  let pan = null;
  let customer_name = null;
  let user_role = null;

  try {
    let pool = await connectToDatabase();
    //setting  tds 10
    const tds = 10;

    const queryResult = await pool.request().input('customerId', sql.Int, customerId || 0).query(`
       SELECT
          lead_allotment_relation_id,
          COALESCE(
            SUM(
              CASE WHEN [type] = 'credit'
                        AND status = 'approved'
                        AND reward_type = 'lead_agreement_done'
                  THEN points
                  ELSE 0 
              END
            ), 0
          ) AS total_credited,
          COALESCE(
            SUM(
              CASE WHEN [type] = 'debit'
                        AND status IN ('success','processing')
                        AND reward_type = 'lead_agreement_done'
                  THEN (points + TDS)
                  ELSE 0
              END
            ), 0
          ) AS total_debited
      FROM points_history
      WHERE
        user_id = @customerId
        -- Filter out rows that are NOT for lead_agreement_done
        AND reward_type = 'lead_agreement_done'
      GROUP BY lead_allotment_relation_id;
      `);

    const recordset = queryResult.recordset || [];
    const creditsResult = recordset.filter((point) => point.total_credited !== point.total_debited);

    // Checking for lead type R&L only for reward type lead agreement done and if there are any credits which are not debited for the same lead allotment relation id
    if (creditsResult?.length !== 0) {
      const leadAllotmentIds = creditsResult
        .map((result) => result.lead_allotment_relation_id)
        .join(',');

      const salesAppleadIdsResult = await pool
        .request()
        .query(`select sales_app_lead_id from lead_allotments where id in (${leadAllotmentIds})`);

      // console.log('salesAppleadIds', salesAppleadIdsResult);

      const salesAppleadIds = salesAppleadIdsResult?.recordset?.map((row) => row.sales_app_lead_id);

      let notRnlLeads = 0;

      for (const salesAppleadId of salesAppleadIds) {
        const getStatusApi = `${process.env.SALES_APP_BASE_URL}/referral/getLeadType/${salesAppleadId}`;

        const getStatusResponse = await axios.get(getStatusApi, { httpsAgent });
        const lead_type = getStatusResponse?.data?.leadType || null;

        if (lead_type !== 'R&L') {
          notRnlLeads++;
        }
      }

      if (notRnlLeads > 0) {
        return res.status(400).json({
          success: false,
          message: 'Invalid lead, Please contact RM.',
          error: 'No R&L lead found',
        });
      }
    }

    // chaitanya -fetching the customer pan from the db using customerId
    const customerPanResult = await pool.request().input('customerId', sql.Int, customerId).query(`
      SELECT PAN, name, role FROM customers WHERE id = @customerId
    `);

    // chaitanya -setting pan value and name value

    if (customerPanResult.recordset.length > 0) {
      pan = customerPanResult.recordset[0].PAN;
      console.log('pan :', pan);
    }

    if (customerPanResult.recordset.length > 0) {
      customer_name = customerPanResult.recordset[0].name;
      console.log('customer_name :', customer_name);
    }
    if (customerPanResult.recordset.length > 0) {
      user_role = customerPanResult.recordset[0].role;
    }
    if (!pan || !customer_name) {
      return res.status(400).json({
        success: false,
        message: 'Customer PAN or name not found for the given customer ID.',
      });
    }

    const verificationResponse = await axios.post(
      process.env.PAN_VERIFICATION_API_URL,
      { id_number: pan },
      {
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${process.env.PAN_TOKEN}`,
        },
      }
    );

    const responseData = verificationResponse?.data;
    const panStatus = responseData?.data?.status;
    const panAdhaarLinked = responseData?.data?.aadhaar_linked;

    console.log('responseData', responseData);
    console.log('panStatus', panStatus);
    console.log('panAdhaarLinked', panAdhaarLinked);
    console.log('customer_name', customer_name);

    //chaitanya-handling invalid pan number
    // chaitanya - if pan is valid, check if aadhaar is linked
    if (
      responseData?.status_code === 200 &&
      responseData?.success &&
      responseData?.data?.status === 'valid'
    ) {
      const isAadhaarLinked = responseData?.data.aadhaar_linked;

      //  //chaitanya - adding below comment for testing purpose for no aadhaar linked flow
      // if (isAadhaarLinked) {
      //   console.log('Aadhaar is linked with this PAN.');
      //   return res.status(200).json({
      //     success: false,
      //     message: 'Aadhaar is linked with this PAN.',
      //     aadhaarLinked: false,
      //   });
      // }

      //  //  uncomment below part for correct flow of redeem points transaction
      if (isAadhaarLinked && method === 'bank') {
        if (
          !customerId ||
          !customerNameFromFrontEnd ||
          !customerMobile ||
          // !projectId ||
          !points ||
          !bankId ||
          !tds
        ) {
          return res.status(400).json({
            success: false,
            message: 'All bank fields are required.',
          });
        }

        try {
          const result = await processRedeemPointsIMPSTransactionNew({
            customerId,
            customerNameFromFrontEnd,
            customerMobile,
            projectId,
            points,
            bankId,
            tds,
            req,
            user_role,
          });

          try {
            await logCustomerPanAdhaarRecord({
              panStatus,
              panAdhaarLinked,
              customer_name,
              customerId,
              pan,
              tds,
            });
          } catch (logError) {
            console.error('Error logging PAN-Aadhaar record (imps):', logError.message);
          }

          return res.status(200).json(result);
        } catch (error) {
          console.error('Error in processRedeemPointsIMPSTransactionNew:', error);
          return res.status(500).json({
            success: false,
            message: error.message || 'Something went wrong while processing the transaction.',
          });
        }
      } else if (isAadhaarLinked && method === 'upi') {
        if (
          !customerId ||
          !customerNameFromFrontEnd ||
          !customerMobile ||
          //   !projectId ||
          !points ||
          !upiId ||
          !tds
        ) {
          return res.status(400).json({
            success: false,
            message: 'All UPI fields are rqeuired.',
          });
        }
        try {
          const result = await processRedeemPointsUPITransaction({
            customerId,
            customerNameFromFrontEnd,
            customerMobile,
            points,
            projectId,
            upiId,
            tds,
            req,
            user_role,
          });

          try {
            await logCustomerPanAdhaarRecord({
              panStatus,
              panAdhaarLinked,
              customer_name,
              customerId,
              pan,
              tds,
            });
          } catch (logError) {
            console.error('Error logging PAN-Aadhaar record (upi):', logError.message);
          }

          return res.status(200).json(result);
        } catch (error) {
          console.error('Error in processRedeemPointsUPITransaction:', error);
          return res.status(500).json({
            success: false,
            message: error.message || 'Something went wrong while processing the transaction.',
          });
        }
      } else if (!isAadhaarLinked) {
        return res.status(200).json({
          success: false,
          message: 'Aadhaar is NOT linked with this PAN. TDS will be 20%.',
          aadhaarLinked: false,
        });
      }
    } else {
      return res.status(500).json({
        success: false,
        message: 'PAN verification failed. Please try again later.',
      });
    }
  } catch (error) {
    console.error('PAN verification error:', error.message);
    const status_code = error.response?.data?.status_code;
    const responseData = error.response?.data;
    if (status_code === 422 && responseData.message === 'Invalid PAN') {
      {
        const panStatus = responseData?.data?.status;

        //test panAdhaarLinked null check
        // let panAdhaarLinked = null;
        const panAdhaarLinked =
          responseData?.data?.aadhaarLinked === null ||
          responseData?.data?.aadhaarLinked === undefined
            ? 0
            : responseData?.data?.aadhaarLinked;
        try {
          await logCustomerPanAdhaarRecord({
            panStatus,
            panAdhaarLinked,
            customer_name: customerNameFromFrontEnd,
            customerId,
            pan,
            tds: 0,
          });
        } catch (logError) {
          console.error('Error logging PAN-Aadhaar record (invalid pan):', logError.message);
          return res.status(500).json({
            success: false,
            message: 'Error while logging PAN-Aadhaar record: ' + logError.message,
          });
        }
        return res.status(422).json({
          success: false,
          message: 'Invalid PAN',
          aadhaarLinked: false,
        });
      }
    }

    if (error.response?.data) {
      return res.status(error.response.status || 500).json({
        success: false,
        source: 'surepass',
        ...error.response.data,
      });
    }
    return res.status(500).json({
      success: false,
      message: error.message || 'Internal Server Error',
    });
  }
};

//surepass pennyless method

// Controller for the main API call
const pennylessVerificationController = async (id_number, ifsc, token) => {
  try {
    const response = await axios.post(
      'https://kyc-api.surepass.io/api/v1/bank-verification/pennyless',
      { id_number, ifsc, ifsc_details: true },
      {
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
      }
    );
    console.log('response?.data by Surepass Pennyless', response?.data);
    return response?.data;
    // return null;
  } catch (error) {
    console.error('Main API call error:', error.message);
    return null;
  }
};

// Controller for the fallback API call
const pennyDropVerificationController = async (id_number, ifsc, token) => {
  try {
    const response = await axios.post(
      'https://kyc-api.surepass.io/api/v1/bank-verification/',
      { id_number, ifsc, ifsc_details: true },
      {
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
      }
    );
    console.log('response?.data by surepass pennydrop', response?.data);

    return response?.data;
  } catch (error) {
    console.error('Main API call error:', error.message);
    return {
      success: false,
      message: 'Error occurred while verifying bank details.',
    };
  }
};

// chaitanya - controller for logging pan_adhaar_link status

export const logCustomerPanAdhaarRecord = async ({
  panStatus,
  panAdhaarLinked,
  customer_name,
  customerId,
  pan,
  tds,
}) => {
  try {
    const areRequiredFieldsPresent = (fields) => {
      return Object.values(fields).every((val) => val !== undefined && val !== null);
    };

    const requiredFields = { panStatus, customer_name, customerId, pan, tds, panAdhaarLinked };

    if (!areRequiredFieldsPresent(requiredFields)) {
      throw new Error('Required fields are missing or null.');
    }

    // console.log('----------------> INSIDE LOG CUSTOMER PAN ADHAAR RECORD');
    // console.log('panStatus', panStatus);
    // console.log('panAdhaarLinked', panAdhaarLinked);
    // console.log('customer_name', customer_name);
    // console.log('customerId', customerId);
    // console.log('pan', pan);
    // console.log('tds :', tds);
    let pool = await connectToDatabase();
    if (!pool) {
      throw new Error('Database connection failed.');
    }
    const insertResult = await pool
      .request()
      .input('customer_id', sql.Int, customerId)
      .input('customer_name', sql.NVarChar, customer_name)
      .input('customer_pan', sql.NVarChar, pan)
      .input('is_pan_valid', sql.NVarChar, panStatus)
      .input('is_pan_adhaar_linked', sql.Bit, panAdhaarLinked)
      .input('tds', sql.Int, tds).query(`
        INSERT INTO pan_aadhaar_link_status (customer_id, customer_name, customer_pan, is_pan_valid, is_pan_adhaar_linked, tds)
        VALUES (@customer_id, @customer_name, @customer_pan, @is_pan_valid, @is_pan_adhaar_linked, @tds);
      `);

    if (insertResult.rowsAffected?.[0] === 1) {
      console.log('INSERT QUERY EXECUTED SUCCESSFULLY');
    } else {
      throw new Error('Insert operation did not affect any rows.');
    }
  } catch (error) {
    console.error('error', error.message);
    throw error;
  }
};

//adhaar not linked flow
export const processRedeemCaller = async (req, res) => {
  // ── Redemption Pause Guard (reads from system_config table) ─────────
  if (await isRedemptionPaused()) {
    return res.status(503).json({
      success: false,
      message: REDEMPTION_PAUSE_MESSAGE,
    });
  }

  const {
    customerId,
    customerNameFromFrontEnd,
    customerMobile,
    projectId = 0,
    points,
    bankId,
    upiId,
    method,
  } = req.body;

  console.log(' in processRedeemCaller called with method:', method);
  if (
    !method ||
    !customerId ||
    !customerNameFromFrontEnd ||
    !customerMobile ||
    // !projectId ||
    !points
  ) {
    return res.status(400).json({
      success: false,
      message: 'All fields is required.',
    });
  }

  const tds = 20;
  try {
    let pool = await connectToDatabase();
    const customer_pan = await pool
      .request()
      .input('customer_id', sql.Int, customerId)
      .query(`SELECT PAN as customer_pan FROM customers WHERE customer_id = @customer_id`);

    if (customer_pan.recordset.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'Customer PAN not found.',
      });
    }

    const pan = customer_pan.recordset[0].customer_pan;

    if (method === 'bank') {
      try {
        if (!bankId) {
          return res.status(400).json({
            success: false,
            message: 'bank Id is required.',
          });
        }
        const response = await processRedeemPointsIMPSTransactionNew({
          bankId,
          customerId,
          customerMobile,
          customerNameFromFrontEnd,
          points,
          projectId,
          // tds: 20,
          tds,
          req,
        });

        try {
          await logCustomerPanAdhaarRecord({
            panStatus: 'valid',
            panAdhaarLinked: false,
            customer_name: customerNameFromFrontEnd,
            customerId,
            pan,
            tds,
          });
        } catch (logError) {
          console.log('logCustomerPanAdhaarRecord error', logError);
        }

        return res.status(200).json(response);
      } catch (error) {
        console.error('Error in processRedeemIMPSCaller: ', error);
        return res.status(400).json({
          success: false,
          message: error.message,
        });
      }
    } else if (method === 'upi') {
      console.log('now in actual upi if else block');
      try {
        if (!upiId) {
          return res.status(400).json({
            success: false,
            message: 'UPI ID is required.',
          });
        }
        const response = await processRedeemPointsUPITransaction({
          customerId,
          customerNameFromFrontEnd,
          customerMobile,
          points,
          projectId,
          upiId,
          // tds: 20,
          tds,
          req,
        });

        try {
          await logCustomerPanAdhaarRecord({
            panStatus: 'valid',
            panAdhaarLinked: false,
            customer_name: customerNameFromFrontEnd,
            customerId,
            pan,
            tds,
          });
        } catch (logError) {
          console.log('logCustomerPanAdhaarRecord error', logError);
        }
        return res.status(200).json(response);
      } catch (error) {
        console.error('Error in processRedeemUPICaller: ', error);
        return res.status(400).json({
          success: false,
          message: error.message,
        });
      }
    } else {
      return res.status(400).json({
        success: false,
        message: 'Something went wrong. Please try again later.',
      });
    }
  } catch (error) {
    console.error('Error in processRedeemCaller: ', error);
    return res.status(400).json({
      success: false,
      message: error.message,
    });
  }
};

// export const processRedeemPointsIMPSTransactionNewAadhaarNotLinked = async ({
//   bankId,
//   customerId,
//   customerMobile,
//   customerNameFromFrontEnd,
//   points,
//   projectId,
//   tds,
//   req,
// }) => {
//   console.log('tds in processRedeemPointsIMPSTransactionNewPAN', tds);
//   if (points && points > 1000000) {
//     return {
//       success: false,
//       message:
//         'To redeem an amount greater than 10 lakhs, please contact your Relationship Manager.',
//     };
//   }

//   // // Validate required fields
//   if (
//     !customerId ||
//     !customerNameFromFrontEnd ||
//     !customerMobile ||
//     !projectId ||
//     !points ||
//     !bankId ||
//     !tds
//   ) {
//     return {
//       success: false,
//       message: 'All fields are required bro.',
//     };
//   }
//   // if (!customerId) {
//   //   console.log('customerId is not present', customerId);
//   // }
//   // if (!customerNameFromFrontEnd) {
//   //   console.log('customerNameFromFrontEnd is not present', customerNameFromFrontEnd);
//   // }
//   // if (!customerMobile) {
//   //   console.log('customerMobile is not present', customerMobile);
//   // }
//   // if (!projectId) {
//   //   console.log('projectId is not present', projectId);
//   // }
//   // if (!points) {
//   //   console.log('points is not present', points);
//   // }
//   // if (!bankId) {
//   //   console.log('bankId is not present', bankId);
//   // }
//   // if (!tds) {
//   //   console.log('tds is not present', tds);
//   // }

//   // Validate specific field types and values
//   if (typeof customerId !== 'number' || customerId <= 0) {
//     return {
//       success: false,
//       message: 'All fields are mandatory and must be in the correct format.',
//     };
//   }

//   let requestDetails = {
//     customerId,
//     customerNameFromFrontEnd,
//     customerMobile,
//     projectId,
//     points,
//     bankId,
//     tds,
//   };

//   // OLD LOGIC
//   // //---------------------------------- RATE LIMITING STARTS LOGIC----------------------------------------------------
//   // // In-memory store to track requests
//   // if (!global.customerRateLimits) {
//   //   global.customerRateLimits = new Map();
//   // }
//   // // Rate limiting logic directly inside the controller
//   // const currentTime = Date.now();
//   // const windowMs = 5 * 60 * 1000; // 5 minutes
//   // const customerLastRequest = global.customerRateLimits.get(customerId);

//   // if (customerLastRequest && currentTime - customerLastRequest < windowMs) {
//   //   return res.status(429).json({
//   //     success: false,
//   //     message: "Too many requests. Please wait 5 minutes before trying again.",
//   //   });
//   // }

//   // // Update the last request time for the customer
//   // global.customerRateLimits.set(customerId, currentTime);

//   // //---------------------------------- RATE LIMITING LOGIC ENDS HERE----------------------------------------------------

//   // --- NEW LOGIC ---
//   //---------------------------------- RATE LIMITING STARTS LOGIC----------------------------------------------------
//   // In-memory store to track requests
//   if (!global.customerRateLimits) {
//     global.customerRateLimits = new Map();
//   }

//   const currentTime = Date.now();
//   const windowMs = 5 * 60 * 1000; // 5 minutes
//   const maxRequests = 3; // Maximum requests allowed in the time window

//   // Retrieve or initialize the request timestamps for the customer
//   let customerRequests = global.customerRateLimits.get(customerId) || [];

//   // Filter out timestamps older than the rate-limiting window
//   customerRequests = customerRequests.filter((timestamp) => currentTime - timestamp < windowMs);

//   // Check if the number of requests exceeds the limit
//   if (customerRequests.length >= maxRequests) {
//     return {
//       success: false,
//       message: 'Too many requests. Please wait 5 minutes before trying again.',
//     };
//   }

//   // Add the current request timestamp
//   customerRequests.push(currentTime);

//   // Update the Map with the new timestamps for this customer
//   global.customerRateLimits.set(customerId, customerRequests);

//   // Calculate the current attempt count
//   // const attemptCount = customerRequests.length;

//   //---------------------------------- RATE LIMITING LOGIC ENDS HERE----------------------------------------------------

//   // Extract IP address
//   const ipAddress = req.headers['x-forwarded-for'] || req.connection.remoteAddress;

// // 17 Jan 2025 RNL launch check
// if (points && points > 110000) {
//   const logValues = {
//     userId: customerId,
//     userName: customerName,
//     bankUpiUserName: '',
//     requestType: 'POINTS_VERIFICATION',
//     requestDetails: JSON.stringify(requestDetails),
//     pointsManipulated: 1,
//     ipAddress: ipAddress,
//     transactionMethod: 'UPI',
//     verificationStatus: 'SUSPICIOUS',
//     attemptCount: attemptCount,
//     remarks: 'Points are manipulated.',
//   };

//   // Insert log into transaction_audit_logs
//   await insertTransactionAuditLog(logValues);

//   return res.status(400).json({
//     success: false,
//     message: 'You do not have sufficient points balance.',
//   });
// }

//   if (typeof customerNameFromFrontEnd !== 'string' || customerNameFromFrontEnd.trim() === '') {
//     return {
//       success: false,
//       message: 'All fields are mandatory and must be in the correct format.',
//     };
//   }

//   if (typeof points !== 'number' || points <= 0) {
//     return {
//       success: false,
//       message: 'All fields are mandatory and must be in the correct format.',
//     };
//   }

//   if (typeof projectId !== 'number' || projectId <= 0) {
//     return {
//       success: false,
//       message: 'All fields are mandatory and must be in the correct format.',
//     };
//   }

//   // If all validations pass
//   console.log('Input validation passed.');

//   const pool = await connectToDatabase(); // Establish DB connection
//   const transactionOne = new sql.Transaction(pool); // Initialize the first transaction

//   let customerName = ''; // Customer Name to be used accross transaction

//   try {
//     // Start the first transaction
//     await transactionOne.begin();
//     console.log('Transaction One started...');

//     customerName = await getCustomerNameFromDB(customerId, transactionOne);
//     console.log('customerName 16 JAN change ----> ', customerName);

//     if (!customerName || customerName == '') {
//       console.log('-1. Transaction One rollback called...');
//       await transactionOne.rollback();
//       throw new Error('Invalid customer name.');
//     }

//     // Step 0: Verify USER_ID and PROJECT_ID
//     const isValidUserAndProjectId = await verifyUserIdandProjectId(
//       customerId,
//       projectId,
//       transactionOne
//     );
//     if (!isValidUserAndProjectId) {
//       console.log('0. Transaction One rollback called...');
//       await transactionOne.rollback();
//       throw new Error('Invalid UserId or ProjectId.');
//     }

//     // Step 1: Verify Bank Details and name
//     const bankDetails = await verifyBankAndName(customerId, bankId, customerName, transactionOne);
//     console.log('verifyBankAndName result --> ', bankDetails);
//     if (!bankDetails) {
//       console.log('1. Transaction One rollback called...');
//       await transactionOne.rollback();
//       throw new Error('Bank Details or Name Verification Failed.');
//     }

//     // Destructure Account number and IFSC for further use.
//     const { beneAccNo, beneIFSC } = bankDetails;

//     // Step 2: Calculate redeemable points
//     let finalRedeemablePointsWithTDS = await calculateFinalRedeemablePoints(
//       customerId,
//       projectId,
//       transactionOne,
//       tds
//     );
//     console.log('tds --> ', tds);
//     console.log('finalRedeemablePointsWithTDS --> ', finalRedeemablePointsWithTDS);
//     console.log('finalRedeemablePointsWithTDS length --> ', finalRedeemablePointsWithTDS.length);
//     if (!Array.isArray(finalRedeemablePointsWithTDS) || finalRedeemablePointsWithTDS.length <= 0) {
//       console.log('2. Transaction One rollback called...');
//       await transactionOne.rollback();
//       throw new Error('No redeemable points found in our records.');
//     }

//     // Remove negative and zero values
//     finalRedeemablePointsWithTDS = finalRedeemablePointsWithTDS.filter(
//       ({ transactionValue }) => transactionValue > 0
//     );
//     console.log('After filtering out 0 and negative values --> ', finalRedeemablePointsWithTDS);

//     // Check if calculated points and points from FE are equal
//     const areFEandBEPointsEqual =
//       finalRedeemablePointsWithTDS.reduce((sum, item) => sum + (item.points || 0), 0) === points;
//     if (!areFEandBEPointsEqual) {
//       console.log('FE and BE points not equal');
//       console.log('3. Transaction One rollback called...');
//       await transactionOne.rollback();
//       throw new Error('Invalid user points.');
//     }

//     if (Array.isArray(finalRedeemablePointsWithTDS) && finalRedeemablePointsWithTDS.length <= 0) {
//       console.log('3. Transaction One rollback called...');
//       await transactionOne.rollback();
//       throw new Error('No redeemable points found in our records.');
//     }

//     // Check if any transactionValue exceeds 90,000 for 17th
//     // Find the first transactionValue that exceeds 90,000
//     // const exceedingTransaction = finalRedeemablePointsWithTDS.find(
//     //   ({ transactionValue }) => transactionValue > 90000
//     // );

//     // if (exceedingTransaction) {
//     //   console.log(
//     //     "---------Transaction value exceeds the permissible limit. Rolling back...---------------"
//     //   );
//     //   console.log("Exceeding Transaction: ", exceedingTransaction);
//     //   const logValues = {
//     //     userId: customerId,
//     //     userName: customerName,
//     //     bankUpiUserName: "",
//     //     requestType: "POINTS_VERIFICATION",
//     //     requestDetails: JSON.stringify(exceedingTransaction),
//     //     pointsManipulated: 1,
//     //     ipAddress: ipAddress,
//     //     transactionMethod: "IMPS",
//     //     verificationStatus: "SUSPICIOUS",
//     //     attemptCount: attemptCount,
//     //     remarks: `Transaction value ${exceedingTransaction.transactionValue} exceeds the permissible limit of 90,000.`,
//     //   };

//     //   // Insert log into transaction_audit_logs
//     //   await insertTransactionAuditLog(logValues);

//     //   await transactionOne.rollback();
//     //   throw new Error(
//     //     `Your points do not match with our records. Please contact relationship manager.`
//     //   );
//     // }

//     //  // Calculate the sum of transactionValue
//     //  const totalTransactionValue = finalRedeemablePointsWithTDS.reduce(
//     //   (sum, { transactionValue }) => sum + transactionValue,
//     //   0
//     // );
//     // console.log("Total Transaction Value: ", totalTransactionValue);

//     // // Check if the totalTransactionValue exceeds the limit
//     // if (totalTransactionValue > 99000) {
//     //   console.log(
//     //     "Transaction value exceeds the permissible limit. Rolling back..."
//     //   );
//     //   await transactionOne.rollback();
//     //   throw new Error(
//     //     "Total transaction value exceeds the permissible limit of 110000."
//     //   );
//     // }

//     // Step 3: Check if already similar debit entry exists
//     const isSimilarTransactionExist = await checkExistingTransaction(
//       customerId,
//       finalRedeemablePointsWithTDS,
//       transactionOne
//     );
//     if (isSimilarTransactionExist) {
//       await transactionOne.rollback();
//       throw new Error(
//         'A similar transaction has already been processed. Please contact Relationship Manager.'
//       );
//     }

//     // Step 4: Add pending records
//     const pendingRecordsAdded = await addTransactionPendingRecords(
//       customerId,
//       customerName,
//       'IMPS',
//       beneAccNo,
//       beneIFSC,
//       '',
//       finalRedeemablePointsWithTDS,
//       transactionOne
//     );
//     console.log('pendingRecordsAdded: ', pendingRecordsAdded);

//     // Commit the first transaction
//     if (pendingRecordsAdded) {
//       console.log('Committing first transaction...');
//       await transactionOne.commit();
//       console.log('First transaction committed successfully.');
//     } else {
//       // Rollback the first transaction
//       console.log('4. Rollback first transaction...');
//       await transactionOne.rollback();
//       throw new Error('Something went wrong. Please try again.');
//     }

//     //-----------------------------------------------------------------------------------------------------------------------
//     // 2nd TRANSACTION STARTS HERE
//     //-----------------------------------------------------------------------------------------------------------------------

//     // Create the second transaction using the same pool
//     // const transactionTwo = new sql.Transaction(pool);
//     // await transactionTwo.begin();
//     console.log('executeUPITransaction started...');

//     try {
//       // Step 5: Execute IMPS transactions and update pending records
//       const finalArrayOfTransactionsExecuted = await executeIMPSTransaction(
//         customerId,
//         customerName,
//         beneAccNo,
//         beneIFSC,
//         finalRedeemablePointsWithTDS,
//         pool
//       );

//       console.log('finalArrayOfTransactionsExecuted: ', finalArrayOfTransactionsExecuted);
//       if (!finalArrayOfTransactionsExecuted || finalArrayOfTransactionsExecuted.length === 0) {
//         throw new Error('Transaction failed! For help, visit the Redeem section to raise a query.');
//       }

//       // SEND WHATSAPP MESSAGES FOR SUCCESSFULL TRANSACTIONS
//       try {
//         console.log('Executing Whatsapp logic...');
//         await processRedeemPointsWhatsappMessages(
//           customerName,
//           customerMobile,
//           finalArrayOfTransactionsExecuted
//         );
//       } catch (error) {
//         console.error('ERROR OCCURED WHILE SENDING WHATSAPP MESSAGE: ', error.message);
//       }

//       // Commit the second transaction
//       // console.log("Committing second transaction...");
//       // await transactionTwo.commit();
//       console.log('Second transaction committed successfully.');

//       // Return success response
//       return {
//         success: true,
//         message: 'IMPS Transaction Completed.',
//         transactions: finalArrayOfTransactionsExecuted,
//       };
//     } catch (secondError) {
//       console.error('Error in second transaction: ', secondError);

//       // Rollback the second transaction
//       console.log('Rollback second transaction...');
//       // await transactionTwo.rollback();

//       throw secondError; // Rethrow to the outer catch
//     }
//   } catch (error) {
//     console.error('Error in processRedeemPointsIMPSTransactionNew: ', error);

//     // Rollback the first transaction if it wasn't committed
//     if (transactionOne._rollbackOnError) {
//       console.log('Rollback first transaction...');
//       await transactionOne.rollback();
//     }

//     // Return error response
//     return {
//       success: false,
//       message: error.message,
//     };
//   } finally {
//     // Release the database connection
//     // if (pool) {
//     //   pool.close();
//     //   console.log("Database connection released.");
//     // }
//   }
// };

// export const processRedeemPointsUPITransactionAadhaarNotLinked = async ({
//   // console.log("processRedeemPointsUPITransaction controller called...");
//   customerId,
//   customerNameFromFrontEnd: customerNameFromFE,
//   customerMobile,
//   points,
//   projectId,
//   upiId,
//   tds,
//   req,
// }) => {
//   console.log('processRedeemPointsUPITransactionAadhaarNotLinked controller called...');
//   console.log('tds in processRedeemPointsUPITransactionAadhaarNotLinked', tds);
//   let requestDetails = {
//     customerId: customerId,
//     customerName: customerNameFromFE,
//     customerMobile: customerMobile,
//     points: points,
//     projectId: projectId,
//     upiId: upiId,
//     tds: tds,
//   };
//   // Validate required fields
//   if (
//     !customerId ||
//     !customerNameFromFE ||
//     !customerMobile ||
//     !points ||
//     !upiId ||
//     !projectId ||
//     !tds
//   ) {
//     // return res.status(400).json({
//     //   success: false,
//     //   message: 'All fields are required.',
//     // });
//     throw new Error('All fields are required.....bruh');
//   }

//   // Validate specific field types and values
//   if (typeof customerId !== 'number' || customerId <= 0) {
//     // return res.status(400).json({
//     //   success: false,
//     //   message: 'All fields are mandatory and must be in the correct format.',
//     // });
//     throw new Error('All fields are mandatory and must be in the correct format.');
//   }

//   //--- OLD LOGIC ---

//   // //---------------------------------- RATE LIMITING STARTS LOGIC----------------------------------------------------
//   // // In-memory store to track requests
//   // if (!global.customerRateLimits) {
//   //   global.customerRateLimits = new Map();
//   // }
//   // // Rate limiting logic directly inside the controller
//   // const currentTime = Date.now();
//   // const windowMs = 5 * 60 * 1000; // 5 minutes
//   // const customerLastRequest = global.customerRateLimits.get(customerId);

//   // if (customerLastRequest && currentTime - customerLastRequest < windowMs) {
//   //   return res.status(429).json({
//   //     success: false,
//   //     message: "Too many requests. Please wait 5 minutes before trying again.",
//   //   });
//   // }

//   // // Update the last request time for the customer
//   // global.customerRateLimits.set(customerId, currentTime);

//   // //---------------------------------- RATE LIMITING LOGIC ENDS HERE----------------------------------------------------

//   // --- NEW LOGIC ---
//   //---------------------------------- RATE LIMITING STARTS LOGIC----------------------------------------------------
//   // In-memory store to track requests
//   if (!global.customerRateLimits) {
//     global.customerRateLimits = new Map();
//   }

//   const currentTime = Date.now();
//   const windowMs = 5 * 60 * 1000; // 5 minutes
//   const maxRequests = 3; // Maximum requests allowed in the time window

//   // Retrieve or initialize the request timestamps for the customer
//   let customerRequests = global.customerRateLimits.get(customerId) || [];

//   // Filter out timestamps older than the rate-limiting window
//   customerRequests = customerRequests.filter((timestamp) => currentTime - timestamp < windowMs);

//   // Check if the number of requests exceeds the limit
//   if (customerRequests.length >= maxRequests) {
//     // return res.status(429).json({
//     //   success: false,
//     //   message: 'Too many requests. Please wait 5 minutes before trying again.',
//     // });
//   }

//   // Add the current request timestamp
//   customerRequests.push(currentTime);

//   // Update the Map with the new timestamps for this customer
//   global.customerRateLimits.set(customerId, customerRequests);

//   // Calculate the current attempt count
//   const attemptCount = customerRequests.length;

//   //---------------------------------- RATE LIMITING LOGIC ENDS HERE----------------------------------------------------

//   // Extract IP address
//   const ipAddress = req.headers['x-forwarded-for'] || req.connection.remoteAddress;

// 17 Jan 2025 RNL launch check
// if (points && points > 110000) {
//   const logValues = {
//     userId: customerId,
//     userName: customerNameFromFE,
//     bankUpiUserName: '',
//     requestType: 'POINTS_VERIFICATION',
//     requestDetails: {
//       customerId: customerId,
//       customerName: customerNameFromFE,
//       points: points,
//       projectId: projectId,
//       upiId: upiId,
//     },
//     pointsManipulated: 1,
//     ipAddress: ipAddress,
//     transactionMethod: 'UPI',
//     verificationStatus: 'SUSPICIOUS',
//     attemptCount: attemptCount,
//     remarks: 'Points are manipulated.',
//   };

//   // Insert log into transaction_audit_logs
//   await insertTransactionAuditLog(logValues);

//   // return res.status(400).json({
//   //   success: false,
//   //   message: 'You do not have sufficient points balance.',
//   // });
//   throw new Error('You do not have sufficient points balance.');
// }

//   if (typeof customerNameFromFE !== 'string' || customerNameFromFE.trim() === '') {
//     // return res.status(400).json({
//     //   success: false,
//     //   message: 'All fields are mandatory and must be in the correct format.',
//     // });
//     throw new Error('All fields are mandatory and must be in the correct format.');
//   }

//   if (typeof points !== 'number' || points <= 0) {
//     // return res.status(400).json({
//     //   success: false,
//     //   message: 'All fields are mandatory and must be in the correct format.',
//     // });
//     throw new Error('All fields are mandatory and must be in the correct format.');
//   }

//   if (typeof projectId !== 'number' || projectId <= 0) {
//     // return res.status(400).json({
//     //   success: false,
//     //   message: 'All fields are mandatory and must be in the correct format.',
//     // });
//     throw new Error('All fields are mandatory and must be in the correct format.');
//   }

//   // CHECK IF VALID UPI ID
//   const upiRegex = /^[a-zA-Z0-9_.-]+@[a-zA-Z0-9.-]+$/;
//   if (!upiRegex.test(upiId)) {
//     // return res.status(400).json({
//     //   success: false,
//     //   message: 'Invalid UPI ID format.',
//     // });
//     throw new Error('Invalid UPI ID format.');
//   }

//   // If all validations pass
//   console.log('Input validation passed.');

//   const pool = await connectToDatabase(); // Establish DB connection
//   const transactionOne = new sql.Transaction(pool); // Initialize the first transaction
//   let customerName = '';
//   try {
//     // Start the first transaction
//     await transactionOne.begin();
//     console.log('Transaction One started...');
//     // console.log(
//     //   "ransactionOne._rollbackOnError: ",
//     //   transactionOne._rollbackOnError
//     // );

//     customerName = await getCustomerNameFromDB(customerId, transactionOne);
//     console.log('customerName 16 JAN change ----> ', customerName);

//     if (!customerName || customerName == '') {
//       console.log('-1. Transaction One rollback called...');
//       await transactionOne.rollback();
//       throw new Error('Invalid customer name.');
//     }

//     // Step 0: Verify USER_ID and PROJECT_ID
//     const isValidUserAndProjectId = await verifyUserIdandProjectId(
//       customerId,
//       projectId,
//       transactionOne
//     );
//     if (!isValidUserAndProjectId) {
//       console.log('0. Transaction One rollback called...');
//       await transactionOne.rollback();
//       throw new Error('Invalid UserId or ProjectId.');
//     }

//     // Step 1: Verify UPI ID and name
//     const upiIdandNameVerified = await verifyUPIandName(
//       customerId,
//       upiId,
//       customerName,
//       transactionOne,
//       requestDetails,
//       ipAddress,
//       attemptCount
//     );
//     console.log('-----------------upiIdandNameVerified --------------', upiIdandNameVerified);

//     if (!upiIdandNameVerified?.verificationSuccess) {
//       console.log('1. Transaction One rollback called...');
//       await transactionOne.rollback();
//       // throw new Error("UPI ID or Name Verification Failed.");
//       const errorDetails = {
//         message: 'UPI ID or Name Verification Failed.',
//         customerName: customerName, // Assuming you have `customerName` available in the context
//         bankVerifiedName: upiIdandNameVerified?.nameAsPerBankUPI, // Assuming you have `nameAsPerBankUPI` available
//       };

//       console.log('-----------------throwing errorDetails --------------', errorDetails);
//       // Pass the error details to the frontend
//       throw errorDetails; // This can be caught and handled by your error middleware or frontend
//     }

//     // Step 2: Calculate redeemable points
//     let finalRedeemablePointsWithTDS = await calculateFinalRedeemablePoints(
//       customerId,
//       projectId,
//       transactionOne,
//       tds
//     );
//     console.log('finalRedeemablePointsWithTDS --> ', finalRedeemablePointsWithTDS);
//     if (!Array.isArray(finalRedeemablePointsWithTDS) || finalRedeemablePointsWithTDS.length <= 0) {
//       console.log('2. Transaction One rollback called...');
//       await transactionOne.rollback();
//       throw new Error('No redeemable points found in our records.');
//     }

//     // Remove negative and zero values
//     finalRedeemablePointsWithTDS = finalRedeemablePointsWithTDS.filter(
//       ({ transactionValue }) => transactionValue > 0
//     );
//     console.log('After filtering out 0 and negative values --> ', finalRedeemablePointsWithTDS);
//     if (Array.isArray(finalRedeemablePointsWithTDS) && finalRedeemablePointsWithTDS.length <= 0) {
//       console.log('3. Transaction One rollback called...');
//       await transactionOne.rollback();
//       throw new Error('No redeemable points found in our records.');
//     }

//     // Check if calculated points and points from FE are equal
//     const areFEandBEPointsEqual =
//       finalRedeemablePointsWithTDS.reduce((sum, item) => sum + (item.points || 0), 0) === points;
//     if (!areFEandBEPointsEqual) {
//       console.log('FE and BE points not equal');
//       console.log('3. Transaction One rollback called...');
//       await transactionOne.rollback();
//       throw new Error('Invalid user points.');
//     }

//     // Check if any transactionValue exceeds 90,000
//     // Find the first transactionValue that exceeds 90,000
//     // const exceedingTransaction = finalRedeemablePointsWithTDS.find(
//     //   ({ transactionValue }) => transactionValue > 90000
//     // );

//     // if (exceedingTransaction) {
//     //   console.log(
//     //     "---------Transaction value exceeds the permissible limit. Rolling back...---------------"
//     //   );
//     //   console.log("Exceeding Transaction: ", exceedingTransaction);
//     //   const logValues = {
//     //     userId: customerId,
//     //     userName: customerName,
//     //     bankUpiUserName: "",
//     //     requestType: "POINTS_VERIFICATION",
//     //     requestDetails: JSON.stringify(exceedingTransaction),
//     //     pointsManipulated: 1,
//     //     ipAddress: ipAddress,
//     //     transactionMethod: "UPI",
//     //     verificationStatus: "SUSPICIOUS",
//     //     attemptCount: attemptCount,
//     //     remarks: `Transaction value ${exceedingTransaction.transactionValue} exceeds the permissible limit of 90,000.`,
//     //   };

//     //   // Insert log into transaction_audit_logs
//     //   await insertTransactionAuditLog(logValues);

//     //   await transactionOne.rollback();
//     //   throw new Error(
//     //     `Your points do not match with our records. Please contact relationship manager.`
//     //   );
//     // }

//     // // Calculate the sum of transactionValue
//     // const totalTransactionValue = finalRedeemablePointsWithTDS.reduce(
//     //   (sum, { transactionValue }) => sum + transactionValue,
//     //   0
//     // );
//     // console.log("Total Transaction Value: ", totalTransactionValue);

//     // // Check if the totalTransactionValue exceeds the limit
//     // if (totalTransactionValue > 99000) {
//     //   console.log(
//     //     "Transaction value exceeds the permissible limit. Rolling back..."
//     //   );
//     //   await transactionOne.rollback();
//     //   throw new Error(
//     //     "Total transaction value exceeds the permissible limit of 110000."
//     //   );
//     // }

//     // Step 3: Check if already similar debit entry exists
//     const isSimilarTransactionExist = await checkExistingTransaction(
//       customerId,
//       finalRedeemablePointsWithTDS,
//       transactionOne
//     );
//     if (isSimilarTransactionExist) {
//       await transactionOne.rollback();
//       throw new Error(
//         'A similar transaction has already been processed. Please contact Relationship Manager.'
//       );
//     }

//     // Step 4: Add pending records
//     // const pendingRecordsAdded = await addTransactionPendingRecords(customerId, customerName, upiId, finalRedeemablePointsWithTDS, transactionOne);
//     const pendingRecordsAdded = await addTransactionPendingRecords(
//       customerId,
//       customerName,
//       'UPI',
//       null,
//       null,
//       upiId,
//       finalRedeemablePointsWithTDS,
//       transactionOne
//     );
//     console.log('pendingRecordsAdded: ', pendingRecordsAdded);

//     // Commit the first transaction
//     if (pendingRecordsAdded) {
//       console.log('Committing first transaction...');
//       await transactionOne.commit();
//       console.log('First transaction committed successfully.');
//     } else {
//       // Rollback the first transaction
//       console.log('4. Rollback first transaction...');
//       await transactionOne.rollback();
//       throw new Error('Something went wrong. Please try again.');
//     }

//     //-----------------------------------------------------------------------------------------------------------------------
//     // 2nd TRANSACTION STARTS HERE
//     //-----------------------------------------------------------------------------------------------------------------------

//     // Create the second transaction using the same pool
//     // const transactionTwo = new sql.Transaction(pool);
//     // await transactionTwo.begin();
//     console.log('executeUPITransaction started...');

//     try {
//       // Step 5: Execute UPI transactions and update pending records
//       const finalArrayOfTransactionsExecuted = await executeUPITransaction(
//         customerId,
//         customerName,
//         upiId,
//         finalRedeemablePointsWithTDS,
//         pool
//       );

//       console.log('finalArrayOfTransactionsExecuted: ', finalArrayOfTransactionsExecuted);
//       if (!finalArrayOfTransactionsExecuted || finalArrayOfTransactionsExecuted.length === 0) {
//         throw new Error('Transaction failed! For help, visit the Redeem section to raise a query.');
//       }

//       // SEND WHATSAPP MESSAGES FOR SUCCESSFULL TRANSACTIONS
//       try {
//         console.log('Executing Whatsapp logic...');
//         await processRedeemPointsWhatsappMessages(
//           customerName,
//           customerMobile,
//           finalArrayOfTransactionsExecuted
//         );
//       } catch (error) {
//         console.error('ERROR OCCURED WHILE SENDING WHATSAPP MESSAGE: ', error.message);
//       }

//       // Commit the second transaction
//       // console.log("Committing second transaction...");
//       // await transactionTwo.commit();
//       console.log('Second transaction committed successfully.');

//       //returning success response
//       return {
//         success: true,
//         message: 'UPI Transaction Completed.',
//         transactions: finalArrayOfTransactionsExecuted,
//       };
//     } catch (secondError) {
//       console.error('Error in second transaction: ', secondError);

//       // Rollback the second transaction
//       console.log('Rollback second transaction...');
//       // await transactionTwo.rollback();

//       throw secondError; // Rethrow to the outer catch
//     }
//   } catch (error) {
//     console.error('Error in processRedeemPointsUPITransaction: ', error);

//     // Rollback the first transaction if it wasn't committed
//     if (transactionOne._rollbackOnError) {
//       console.log('Rollback first transaction...');
//       await transactionOne.rollback();
//     }

//     // Return error response
//     if (error.message === 'UPI ID or Name Verification Failed.') {
//       // return res.status(400).json({
//       //   success: false,
//       //   message: error.message || 'Some error occured.',
//       //   bankVerifiedName: error?.bankVerifiedName || 'N.A.',
//       // });
//       throw new Error(error.message || 'Some error occured.', {
//         bankVerifiedName: error?.bankVerifiedName || 'N.A.',
//       });
//     } else {
//       // return res.status(400).json({
//       //   success: false,
//       //   message: error.message,
//       // });
//       return {
//         success: false,
//         message: error.message,
//       };
//     }
//   } finally {
//     // Release the database connection
//     // if (pool) {
//     //   pool.close();
//     //   console.log("Database connection released.");
//     // }
//   }
// };

export const processRedeemPointsIMPSTransactionNew = async ({
  customerId,
  customerNameFromFrontEnd,
  customerMobile,
  projectId,
  points,
  bankId,
  tds,
  req,
  user_role,
}) => {
  console.log('tds in processRedeemPointsIMPSTransactionNewPAN', tds);
  const allowedUserIds = []; // users allowed to redeem more than 10 lakhs
  if (points && points > 1000000 && !allowedUserIds.includes(customerId)) {
    throw new Error(
      'To redeem an amount greater than 10 lakhs, please contact your Relationship Manager.'
    );
  }
  // let requestDetails = {
  //   customerId: customerId,
  //   customerName: customerNameFromFrontEnd,
  //   customerMobile: customerMobile,
  //   points: points,
  //   projectId: projectId,
  //   bankId: bankId,
  //   tds: tds,
  // };

  // if (!customerId) {
  //   console.log('customerId is not present', customerId);
  // }
  // if (!customerNameFromFrontEnd) {
  //   console.log('customerNameFromFrontEnd is not present', customerNameFromFrontEnd);
  // }
  // if (!customerMobile) {
  //   console.log('customerMobile is not present', customerMobile);
  // }
  // if (!projectId) {
  //   console.log('projectId is not present', projectId);
  // }
  // if (!points) {
  //   console.log('points is not present', points);
  // }
  // if (!bankId) {
  //   console.log('bankId is not present', bankId);
  // }

  // Validate required fields
  if (
    !customerNameFromFrontEnd ||
    !customerId ||
    !customerMobile ||
    !points ||
    //!projectId ||
    !bankId
  ) {
    return {
      success: false,
      message: 'All fields are required.',
    };
  }

  // Validate specific field types and values
  if (typeof customerId !== 'number' || customerId <= 0) {
    return {
      success: false,
      message: 'All fields are mandatory and must be in the correct format.',
    };
  }

  const isUserRoleCustomer = ['customer', 'dbo', 'user'].includes(user_role?.toLowerCase());

  // OLD LOGIC
  // //---------------------------------- RATE LIMITING STARTS LOGIC----------------------------------------------------
  // // In-memory store to track requests
  // if (!global.customerRateLimits) {
  //   global.customerRateLimits = new Map();
  // }
  // // Rate limiting logic directly inside the controller
  // const currentTime = Date.now();
  // const windowMs = 5 * 60 * 1000; // 5 minutes
  // const customerLastRequest = global.customerRateLimits.get(customerId);

  // if (customerLastRequest && currentTime - customerLastRequest < windowMs) {
  //   return res.status(429).json({
  //     success: false,
  //     message: "Too many requests. Please wait 5 minutes before trying again.",
  //   });
  // }

  // // Update the last request time for the customer
  // global.customerRateLimits.set(customerId, currentTime);

  // //---------------------------------- RATE LIMITING LOGIC ENDS HERE----------------------------------------------------

  // --- NEW LOGIC ---
  //---------------------------------- RATE LIMITING STARTS LOGIC----------------------------------------------------
  // In-memory store to track requests
  if (!global.customerRateLimits) {
    global.customerRateLimits = new Map();
  }

  const currentTime = Date.now();
  const windowMs = 5 * 60 * 1000; // 5 minutes
  const maxRequests = 3; // Maximum requests allowed in the time window

  // Retrieve or initialize the request timestamps for the customer
  let customerRequests = global.customerRateLimits.get(customerId) || [];

  // Filter out timestamps older than the rate-limiting window
  customerRequests = customerRequests.filter((timestamp) => currentTime - timestamp < windowMs);

  // Check if the number of requests exceeds the limit
  if (customerRequests.length >= maxRequests) {
    return {
      success: false,
      message: 'Too many requests. Please wait 5 minutes before trying again.',
    };
  }

  // Add the current request timestamp
  customerRequests.push(currentTime);

  // Update the Map with the new timestamps for this customer
  global.customerRateLimits.set(customerId, customerRequests);

  // Calculate the current attempt count
  const attemptCount = customerRequests.length;

  //---------------------------------- RATE LIMITING LOGIC ENDS HERE----------------------------------------------------

  // Extract IP address
  const ipAddress = req.headers['x-forwarded-for'] || req.connection.remoteAddress;

  // // 17 Jan 2025 RNL launch check
  // if (points && points > 110000) {
  //   const logValues = {
  //     userId: customerId,
  //     userName: customerNameFromFrontEnd,
  //     bankUpiUserName: '',
  //     requestType: 'POINTS_VERIFICATION',
  //     requestDetails: JSON.stringify(requestDetails),
  //     pointsManipulated: 1,
  //     ipAddress: ipAddress,
  //     transactionMethod: 'UPI',
  //     verificationStatus: 'SUSPICIOUS',
  //     attemptCount: attemptCount,
  //     remarks: 'Points are manipulated.',
  //   };

  //   // Insert log into transaction_audit_logs
  //   await insertTransactionAuditLog(logValues);
  //   // Insert log into transaction_audit_logs
  //   await insertTransactionAuditLog(logValues);

  //   return res.status(400).json({
  //     success: false,
  //     message: 'You do not have sufficient points balance.',
  //   });
  // }
  //   return res.status(400).json({
  //     success: false,
  //     message: 'You do not have sufficient points balance.',
  //   });
  // }

  if (typeof customerNameFromFrontEnd !== 'string' || customerNameFromFrontEnd.trim() === '') {
    return {
      success: false,
      message: 'All fields are mandatory and must be in the correct format.',
    };
  }

  if (typeof points !== 'number' || points <= 0) {
    return {
      success: false,
      message: 'All fields are mandatory and must be in the correct format.',
    };
  }

  if (isUserRoleCustomer) {
    if (typeof projectId !== 'number' || projectId <= 0) {
      return {
        success: false,
        message: 'All fields are mandatory and must be in the correct format.',
      };
    }
  }

  if (
    typeof customerId !== 'number' ||
    customerId <= 0 ||
    typeof customerNameFromFrontEnd !== 'string' ||
    customerNameFromFrontEnd.trim() === '' ||
    typeof points !== 'number' ||
    points <= 0 ||
    typeof projectId !== 'number'
    // projectId <= 0
  ) {
    throw new Error('All fields are mandatory and must be in the correct format.');
  }

  // If all validations pass
  console.log('Input validation passed.');

  const pool = await connectToDatabase(); // Establish DB connection
  const transactionOne = new sql.Transaction(pool); // Initialize the first transaction

  let customerName = ''; // Customer Name to be used accross transaction

  try {
    // Start the first transaction
    await transactionOne.begin();
    console.log('Transaction One started...');

    customerName = await getCustomerNameFromDB(customerId, transactionOne);
    console.log('customerName 16 JAN change ----> ', customerName);

    if (!customerName || customerName == '') {
      console.log('-1. Transaction One rollback called...');
      await transactionOne.rollback();
      throw new Error('Invalid customer name.');
    }

    // Step 0: Verify USER_ID and PROJECT_ID
    if (isUserRoleCustomer) {
      const isValidUserAndProjectId = await verifyUserIdandProjectId(
        customerId,
        projectId,
        transactionOne
      );
      if (!isValidUserAndProjectId) {
        console.log('0. Transaction One rollback called...');
        await transactionOne.rollback();
        throw new Error('Invalid UserId or ProjectId.');
      }
    }
    // Step 1: Verify Bank Details and name
    const bankDetails = await verifyBankAndName(customerId, bankId, customerName, transactionOne);
    console.log('verifyBankAndName result --> ', bankDetails);
    if (!bankDetails) {
      console.log('1. Transaction One rollback called...');
      await transactionOne.rollback();
      throw new Error('Bank Details or Name Verification Failed.');
    }

    // Destructure Account number and IFSC for further use.
    const { beneAccNo, beneIFSC } = bankDetails;

    // Step 2: Calculate redeemable points
    let finalRedeemablePointsWithTDS = await calculateFinalRedeemablePoints(
      customerId,
      projectId,
      transactionOne,
      tds,
      user_role
    );
    console.log('finalRedeemablePointsWithTDS --> ', finalRedeemablePointsWithTDS);
    console.log('finalRedeemablePointsWithTDS length --> ', finalRedeemablePointsWithTDS.length);
    if (!Array.isArray(finalRedeemablePointsWithTDS) || finalRedeemablePointsWithTDS.length <= 0) {
      console.log('2. Transaction One rollback called...');
      await transactionOne.rollback();
      throw new Error('No redeemable points found in our records.');
    }

    // Remove negative and zero values
    finalRedeemablePointsWithTDS = finalRedeemablePointsWithTDS.filter(
      ({ transactionValue }) => transactionValue > 0
    );
    console.log('After filtering out 0 and negative values --> ', finalRedeemablePointsWithTDS);

    // Check if calculated points and points from FE are equal
    const areFEandBEPointsEqual =
      finalRedeemablePointsWithTDS.reduce((sum, item) => sum + (item.points || 0), 0) === points;
    if (!areFEandBEPointsEqual) {
      console.log('FE and BE points not equal');
      console.log('3. Transaction One rollback called...');
      await transactionOne.rollback();
      throw new Error('Invalid user points.');
    }

    if (Array.isArray(finalRedeemablePointsWithTDS) && finalRedeemablePointsWithTDS.length <= 0) {
      console.log('3. Transaction One rollback called...');
      await transactionOne.rollback();
      throw new Error('No redeemable points found in our records.');
    }

    // Check if any transactionValue exceeds 90,000 for 17th
    // Find the first transactionValue that exceeds 90,000
    // const exceedingTransaction = finalRedeemablePointsWithTDS.find(
    //   ({ transactionValue }) => transactionValue > 90000
    // );

    // if (exceedingTransaction) {
    //   console.log(
    //     "---------Transaction value exceeds the permissible limit. Rolling back...---------------"
    //   );
    //   console.log("Exceeding Transaction: ", exceedingTransaction);
    //   const logValues = {
    //     userId: customerId,
    //     userName: customerName,
    //     bankUpiUserName: "",
    //     requestType: "POINTS_VERIFICATION",
    //     requestDetails: JSON.stringify(exceedingTransaction),
    //     pointsManipulated: 1,
    //     ipAddress: ipAddress,
    //     transactionMethod: "IMPS",
    //     verificationStatus: "SUSPICIOUS",
    //     attemptCount: attemptCount,
    //     remarks: `Transaction value ${exceedingTransaction.transactionValue} exceeds the permissible limit of 90,000.`,
    //   };

    //   // Insert log into transaction_audit_logs
    //   await insertTransactionAuditLog(logValues);

    //   await transactionOne.rollback();
    //   throw new Error(
    //     `Your points do not match with our records. Please contact relationship manager.`
    //   );
    // }

    //  // Calculate the sum of transactionValue
    //  const totalTransactionValue = finalRedeemablePointsWithTDS.reduce(
    //   (sum, { transactionValue }) => sum + transactionValue,
    //   0
    // );
    // console.log("Total Transaction Value: ", totalTransactionValue);

    // // Check if the totalTransactionValue exceeds the limit
    // if (totalTransactionValue > 99000) {
    //   console.log(
    //     "Transaction value exceeds the permissible limit. Rolling back..."
    //   );
    //   await transactionOne.rollback();
    //   throw new Error(
    //     "Total transaction value exceeds the permissible limit of 110000."
    //   );
    // }

    // Step 3: Check if already similar debit entry exists
    const isSimilarTransactionExist = await checkExistingTransaction(
      customerId,
      finalRedeemablePointsWithTDS,
      transactionOne
    );
    if (isSimilarTransactionExist) {
      await transactionOne.rollback();
      throw new Error(
        'A similar transaction has already been processed. Please contact Relationship Manager.'
      );
    }

    // Step 4: Add pending records
    const pendingRecordsAdded = await addTransactionPendingRecords(
      customerId,
      customerName,
      'IMPS',
      beneAccNo,
      beneIFSC,
      '',
      finalRedeemablePointsWithTDS,
      transactionOne
    );
    console.log('pendingRecordsAdded: ', pendingRecordsAdded);

    // Commit the first transaction
    if (pendingRecordsAdded) {
      console.log('Committing first transaction...');
      await transactionOne.commit();
      console.log('First transaction committed successfully.');
    } else {
      // Rollback the first transaction
      console.log('4. Rollback first transaction...');
      await transactionOne.rollback();
      throw new Error('Something went wrong. Please try again.');
    }

    //-----------------------------------------------------------------------------------------------------------------------
    // 2nd TRANSACTION STARTS HERE
    //-----------------------------------------------------------------------------------------------------------------------

    // Create the second transaction using the same pool
    // const transactionTwo = new sql.Transaction(pool);
    // await transactionTwo.begin();
    console.log('executeUPITransaction started...');

    try {
      // Step 5: Execute IMPS transactions and update pending records
      const finalArrayOfTransactionsExecuted = await executeIMPSTransaction(
        customerId,
        customerName,
        beneAccNo,
        beneIFSC,
        finalRedeemablePointsWithTDS,
        pool
      );

      console.log('finalArrayOfTransactionsExecuted: ', finalArrayOfTransactionsExecuted);
      if (!finalArrayOfTransactionsExecuted || finalArrayOfTransactionsExecuted.length === 0) {
        throw new Error('Transaction failed! For help, visit the Redeem section to raise a query.');
      }

      // SEND WHATSAPP MESSAGES FOR SUCCESSFULL TRANSACTIONS
      try {
        console.log('Executing Whatsapp logic...');
        await processRedeemPointsWhatsappMessages(
          customerName,
          customerMobile,
          finalArrayOfTransactionsExecuted
        );
      } catch (error) {
        console.error('ERROR OCCURED WHILE SENDING WHATSAPP MESSAGE: ', error.message);
      }

      // Commit the second transaction
      // console.log("Committing second transaction...");
      // await transactionTwo.commit();
      console.log('Second transaction committed successfully.');

      // Return success response
      return {
        success: true,
        message: 'IMPS Transaction Completed.',
        transactions: finalArrayOfTransactionsExecuted,
      };
    } catch (secondError) {
      console.error('Error in second transaction: ', secondError);

      // Rollback the second transaction
      console.log('Rollback second transaction...');
      // await transactionTwo.rollback();

      throw secondError; // Rethrow to the outer catch
    }
  } catch (error) {
    console.error('Error in processRedeemPointsIMPSTransactionNew: ', error);

    // Rollback the first transaction if it wasn't committed
    if (transactionOne._rollbackOnError) {
      console.log('Rollback first transaction...');
      await transactionOne.rollback();
    }

    // Return error response
    // return {
    //   success: false,
    //   message: error.message,
    // };
    throw error; // Rethrow the error to be handled by the caller
  } finally {
    // Release the database connection
    // if (pool) {
    //   pool.close();
    //   console.log("Database connection released.");
    // }
  }
};

export const processRedeemPointsUPITransaction = async ({
  // console.log("processRedeemPointsUPITransaction controller called...");
  customerId,
  customerNameFromFrontEnd: customerNameFromFE,
  customerMobile,
  points,
  projectId,
  upiId,
  tds,
  req,
  user_role,
}) => {
  console.log('processRedeemPointsUPITransaction controller called...');
  console.log('tds in processRedeemPointsUPITransaction', tds);
  console.log('user_role in processRedeemPointsUPITransaction', user_role);
  let requestDetails = {
    customerId: customerId,
    customerName: customerNameFromFE,
    customerMobile: customerMobile,
    points: points,
    projectId: projectId,
    upiId: upiId,
    tds: tds,
  };

  const isUserRoleCustomer = ['customer', 'dbo', 'user'].includes(user_role?.toLowerCase());

  // Validate required fields
  if (
    !customerId ||
    !customerNameFromFE ||
    !customerMobile ||
    !points ||
    !upiId ||
    (isUserRoleCustomer && !projectId)
  ) {
    // return res.status(400).json({
    //   success: false,
    //   message: 'All fields are required.',
    // });
    throw new Error('All fields are required.');
  }

  // Validate specific field types and values
  if (typeof customerId !== 'number' || customerId <= 0) {
    // return res.status(400).json({
    //   success: false,
    //   message: 'All fields are mandatory and must be in the correct format.',
    // });
    throw new Error('All fields are mandatory and must be in the correct format.');
  }

  //--- OLD LOGIC ---

  // //---------------------------------- RATE LIMITING STARTS LOGIC----------------------------------------------------
  // // In-memory store to track requests
  // if (!global.customerRateLimits) {
  //   global.customerRateLimits = new Map();
  // }
  // // Rate limiting logic directly inside the controller
  // const currentTime = Date.now();
  // const windowMs = 5 * 60 * 1000; // 5 minutes
  // const customerLastRequest = global.customerRateLimits.get(customerId);

  // if (customerLastRequest && currentTime - customerLastRequest < windowMs) {
  //   return res.status(429).json({
  //     success: false,
  //     message: "Too many requests. Please wait 5 minutes before trying again.",
  //   });
  // }

  // // Update the last request time for the customer
  // global.customerRateLimits.set(customerId, currentTime);

  // //---------------------------------- RATE LIMITING LOGIC ENDS HERE----------------------------------------------------

  // --- NEW LOGIC ---
  //---------------------------------- RATE LIMITING STARTS LOGIC----------------------------------------------------
  // In-memory store to track requests
  if (!global.customerRateLimits) {
    global.customerRateLimits = new Map();
  }

  const currentTime = Date.now();
  const windowMs = 5 * 60 * 1000; // 5 minutes
  const maxRequests = 3; // Maximum requests allowed in the time window

  // Retrieve or initialize the request timestamps for the customer
  let customerRequests = global.customerRateLimits.get(customerId) || [];

  // Filter out timestamps older than the rate-limiting window
  customerRequests = customerRequests.filter((timestamp) => currentTime - timestamp < windowMs);

  // Check if the number of requests exceeds the limit
  if (customerRequests.length >= maxRequests) {
    // return res.status(429).json({
    //   success: false,
    //   message: 'Too many requests. Please wait 5 minutes before trying again.',
    // });
  }

  // Add the current request timestamp
  customerRequests.push(currentTime);

  // Update the Map with the new timestamps for this customer
  global.customerRateLimits.set(customerId, customerRequests);

  // Calculate the current attempt count
  const attemptCount = customerRequests.length;

  //---------------------------------- RATE LIMITING LOGIC ENDS HERE----------------------------------------------------

  // Extract IP address
  const ipAddress = req.headers['x-forwarded-for'] || req.connection.remoteAddress;

  // 17 Jan 2025 RNL launch check
  // if (points && points > 110000) {
  //   const logValues = {
  //     userId: customerId,
  //     userName: customerNameFromFE,
  //     bankUpiUserName: '',
  //     requestType: 'POINTS_VERIFICATION',
  //     requestDetails: {
  //       customerId: customerId,
  //       customerName: customerNameFromFE,
  //       points: points,
  //       projectId: projectId,
  //       upiId: upiId,
  //     },
  //     pointsManipulated: 1,
  //     ipAddress: ipAddress,
  //     transactionMethod: 'UPI',
  //     verificationStatus: 'SUSPICIOUS',
  //     attemptCount: attemptCount,
  //     remarks: 'Points are manipulated.',
  //   };

  //   // Insert log into transaction_audit_logs
  //   await insertTransactionAuditLog(logValues);

  //   // return res.status(400).json({
  //   //   success: false,
  //   //   message: 'You do not have sufficient points balance.',
  //   // });
  //   throw new Error('You do not have sufficient points balance.');
  // }

  if (typeof customerNameFromFE !== 'string' || customerNameFromFE.trim() === '') {
    // return res.status(400).json({
    //   success: false,
    //   message: 'All fields are mandatory and must be in the correct format.',
    // });
    throw new Error('All fields are mandatory and must be in the correct format.');
  }

  if (typeof points !== 'number' || points <= 0) {
    // return res.status(400).json({
    //   success: false,
    //   message: 'All fields are mandatory and must be in the correct format.',
    // });
    throw new Error('All fields are mandatory and must be in the correct format.');
  }

  if (isUserRoleCustomer) {
    if (typeof projectId !== 'number' || projectId <= 0) {
      // return res.status(400).json({
      //   success: false,
      //   message: 'All fields are mandatory and must be in the correct format.',
      // });
      throw new Error('All fields are mandatory and must be in the correct format.');
    }
  }

  // CHECK IF VALID UPI ID
  const upiRegex = /^[a-zA-Z0-9_.-]+@[a-zA-Z0-9.-]+$/;
  if (!upiRegex.test(upiId)) {
    // return res.status(400).json({
    //   success: false,
    //   message: 'Invalid UPI ID format.',
    // });
    throw new Error('Invalid UPI ID format.');
  }

  // If all validations pass
  console.log('Input validation passed.');

  const pool = await connectToDatabase(); // Establish DB connection
  const transactionOne = new sql.Transaction(pool); // Initialize the first transaction
  let customerName = '';
  try {
    // Start the first transaction
    await transactionOne.begin();
    console.log('Transaction One started...');
    // console.log(
    //   "ransactionOne._rollbackOnError: ",
    //   transactionOne._rollbackOnError
    // );

    customerName = await getCustomerNameFromDB(customerId, transactionOne);
    console.log('customerName 16 JAN change ----> ', customerName);

    if (!customerName || customerName == '') {
      console.log('-1. Transaction One rollback called...');
      await transactionOne.rollback();
      throw new Error('Invalid customer name.');
    }

    // Step 0: Verify USER_ID and PROJECT_ID
    if (isUserRoleCustomer) {
      const isValidUserAndProjectId = await verifyUserIdandProjectId(
        customerId,
        projectId,
        transactionOne
      );
      if (!isValidUserAndProjectId) {
        console.log('0. Transaction One rollback called...');
        await transactionOne.rollback();
        throw new Error('Invalid UserId or ProjectId.');
      }
    }

    // Step 1: Verify UPI ID and name
    const upiIdandNameVerified = await verifyUPIandName(
      customerId,
      upiId,
      customerName,
      transactionOne,
      requestDetails,
      ipAddress,
      attemptCount
    );
    console.log('-----------------upiIdandNameVerified --------------', upiIdandNameVerified);

    if (!upiIdandNameVerified?.verificationSuccess) {
      console.log('1. Transaction One rollback called...');
      await transactionOne.rollback();
      // throw new Error("UPI ID or Name Verification Failed.");
      const errorDetails = {
        message: 'UPI ID or Name Verification Failed.',
        customerName: customerName, // Assuming you have `customerName` available in the context
        bankVerifiedName: upiIdandNameVerified?.nameAsPerBankUPI, // Assuming you have `nameAsPerBankUPI` available
      };

      console.log('-----------------throwing errorDetails --------------', errorDetails);
      // Pass the error details to the frontend
      throw errorDetails; // This can be caught and handled by your error middleware or frontend
    }

    // Step 2: Calculate redeemable points
    let finalRedeemablePointsWithTDS = await calculateFinalRedeemablePoints(
      customerId,
      projectId,
      transactionOne,
      tds,
      user_role
    );
    console.log('finalRedeemablePointsWithTDS --> ', finalRedeemablePointsWithTDS);
    if (!Array.isArray(finalRedeemablePointsWithTDS) || finalRedeemablePointsWithTDS.length <= 0) {
      console.log('2. Transaction One rollback called...');
      await transactionOne.rollback();
      throw new Error('No redeemable points found in our records.');
    }

    // Remove negative and zero values
    finalRedeemablePointsWithTDS = finalRedeemablePointsWithTDS.filter(
      ({ transactionValue }) => transactionValue > 0
    );
    console.log('After filtering out 0 and negative values --> ', finalRedeemablePointsWithTDS);
    if (Array.isArray(finalRedeemablePointsWithTDS) && finalRedeemablePointsWithTDS.length <= 0) {
      console.log('3. Transaction One rollback called...');
      await transactionOne.rollback();
      throw new Error('No redeemable points found in our records.');
    }

    // Check if calculated points and points from FE are equal
    const areFEandBEPointsEqual =
      finalRedeemablePointsWithTDS.reduce((sum, item) => sum + (item.points || 0), 0) === points;
    if (!areFEandBEPointsEqual) {
      console.log('FE and BE points not equal');
      console.log('3. Transaction One rollback called...');
      await transactionOne.rollback();
      throw new Error('Invalid user points.');
    }

    // Check if any transactionValue exceeds 90,000
    // Find the first transactionValue that exceeds 90,000
    // const exceedingTransaction = finalRedeemablePointsWithTDS.find(
    //   ({ transactionValue }) => transactionValue > 90000
    // );

    // if (exceedingTransaction) {
    //   console.log(
    //     "---------Transaction value exceeds the permissible limit. Rolling back...---------------"
    //   );
    //   console.log("Exceeding Transaction: ", exceedingTransaction);
    //   const logValues = {
    //     userId: customerId,
    //     userName: customerName,
    //     bankUpiUserName: "",
    //     requestType: "POINTS_VERIFICATION",
    //     requestDetails: JSON.stringify(exceedingTransaction),
    //     pointsManipulated: 1,
    //     ipAddress: ipAddress,
    //     transactionMethod: "UPI",
    //     verificationStatus: "SUSPICIOUS",
    //     attemptCount: attemptCount,
    //     remarks: `Transaction value ${exceedingTransaction.transactionValue} exceeds the permissible limit of 90,000.`,
    //   };

    //   // Insert log into transaction_audit_logs
    //   await insertTransactionAuditLog(logValues);

    //   await transactionOne.rollback();
    //   throw new Error(
    //     `Your points do not match with our records. Please contact relationship manager.`
    //   );
    // }

    // // Calculate the sum of transactionValue
    // const totalTransactionValue = finalRedeemablePointsWithTDS.reduce(
    //   (sum, { transactionValue }) => sum + transactionValue,
    //   0
    // );
    // console.log("Total Transaction Value: ", totalTransactionValue);

    // // Check if the totalTransactionValue exceeds the limit
    // if (totalTransactionValue > 99000) {
    //   console.log(
    //     "Transaction value exceeds the permissible limit. Rolling back..."
    //   );
    //   await transactionOne.rollback();
    //   throw new Error(
    //     "Total transaction value exceeds the permissible limit of 110000."
    //   );
    // }

    // Step 3: Check if already similar debit entry exists
    const isSimilarTransactionExist = await checkExistingTransaction(
      customerId,
      finalRedeemablePointsWithTDS,
      transactionOne
    );
    if (isSimilarTransactionExist) {
      await transactionOne.rollback();
      throw new Error(
        'A similar transaction has already been processed. Please contact Relationship Manager.'
      );
    }

    // Step 4: Add pending records
    // const pendingRecordsAdded = await addTransactionPendingRecords(customerId, customerName, upiId, finalRedeemablePointsWithTDS, transactionOne);
    const pendingRecordsAdded = await addTransactionPendingRecords(
      customerId,
      customerName,
      'UPI',
      null,
      null,
      upiId,
      finalRedeemablePointsWithTDS,
      transactionOne
    );
    console.log('pendingRecordsAdded: ', pendingRecordsAdded);

    // Commit the first transaction
    if (pendingRecordsAdded) {
      console.log('Committing first transaction...');
      await transactionOne.commit();
      console.log('First transaction committed successfully.');
    } else {
      // Rollback the first transaction
      console.log('4. Rollback first transaction...');
      await transactionOne.rollback();
      throw new Error('Something went wrong. Please try again.');
    }

    //-----------------------------------------------------------------------------------------------------------------------
    // 2nd TRANSACTION STARTS HERE
    //-----------------------------------------------------------------------------------------------------------------------

    // Create the second transaction using the same pool
    // const transactionTwo = new sql.Transaction(pool);
    // await transactionTwo.begin();
    console.log('executeUPITransaction started...');

    try {
      // Step 5: Execute UPI transactions and update pending records
      const finalArrayOfTransactionsExecuted = await executeUPITransaction(
        customerId,
        customerName,
        upiId,
        finalRedeemablePointsWithTDS,
        pool
      );

      console.log('finalArrayOfTransactionsExecuted: ', finalArrayOfTransactionsExecuted);
      if (!finalArrayOfTransactionsExecuted || finalArrayOfTransactionsExecuted.length === 0) {
        throw new Error('Transaction failed! For help, visit the Redeem section to raise a query.');
      }

      // SEND WHATSAPP MESSAGES FOR SUCCESSFULL TRANSACTIONS
      try {
        console.log('Executing Whatsapp logic...');
        await processRedeemPointsWhatsappMessages(
          customerName,
          customerMobile,
          finalArrayOfTransactionsExecuted
        );
      } catch (error) {
        console.error('ERROR OCCURED WHILE SENDING WHATSAPP MESSAGE: ', error.message);
      }

      // Commit the second transaction
      // console.log("Committing second transaction...");
      // await transactionTwo.commit();
      console.log('Second transaction committed successfully.');

      //returning success response
      return {
        success: true,
        message: 'UPI Transaction Completed.',
        transactions: finalArrayOfTransactionsExecuted,
      };
    } catch (secondError) {
      console.error('Error in second transaction: ', secondError);

      // Rollback the second transaction
      console.log('Rollback second transaction...');
      // await transactionTwo.rollback();

      throw secondError; // Rethrow to the outer catch
    }
  } catch (error) {
    console.error('Error in processRedeemPointsUPITransaction: ', error);

    // Rollback the first transaction if it wasn't committed
    if (transactionOne._rollbackOnError) {
      console.log('Rollback first transaction...');
      await transactionOne.rollback();
    }

    // Return error response
    if (error.message === 'UPI ID or Name Verification Failed.') {
      // return res.status(400).json({
      //   success: false,
      //   message: error.message || 'Some error occured.',
      //   bankVerifiedName: error?.bankVerifiedName || 'N.A.',
      // });
      throw new Error(error.message || 'Some error occured.', {
        bankVerifiedName: error?.bankVerifiedName || 'N.A.',
      });
    } else {
      // return res.status(400).json({
      //   success: false,
      //   message: error.message,
      // });
      return {
        success: false,
        message: error.message,
      };
    }
  } finally {
    // Release the database connection
    // if (pool) {
    //   pool.close();
    //   console.log("Database connection released.");
    // }
  }
};

//orignal UPI controller
// export const processRedeemPointsUPITransaction = async (req, res) => {
//   // console.log("processRedeemPointsUPITransaction controller called...");

//   const {
//     customerId,
//     customerName: customerNameFromFE,
//     customerMobile,
//     points,
//     upiId,
//     projectId,
//   } = req.body;
//   console.log('processRedeemPointsUPITransaction req.body: ', req.body);

//   // Validate required fields
//   if (!customerId || !customerNameFromFE || !customerMobile || !points || !upiId || !projectId) {
//     return res.status(400).json({
//       success: false,
//       message: 'All fields are required.',
//     });
//   }

//   // Validate specific field types and values
//   if (typeof customerId !== 'number' || customerId <= 0) {
//     return res.status(400).json({
//       success: false,
//       message: 'All fields are mandatory and must be in the correct format.',
//     });
//   }

//   //--- OLD LOGIC ---

//   // //---------------------------------- RATE LIMITING STARTS LOGIC----------------------------------------------------
//   // // In-memory store to track requests
//   // if (!global.customerRateLimits) {
//   //   global.customerRateLimits = new Map();
//   // }
//   // // Rate limiting logic directly inside the controller
//   // const currentTime = Date.now();
//   // const windowMs = 5 * 60 * 1000; // 5 minutes
//   // const customerLastRequest = global.customerRateLimits.get(customerId);

//   // if (customerLastRequest && currentTime - customerLastRequest < windowMs) {
//   //   return res.status(429).json({
//   //     success: false,
//   //     message: "Too many requests. Please wait 5 minutes before trying again.",
//   //   });
//   // }

//   // // Update the last request time for the customer
//   // global.customerRateLimits.set(customerId, currentTime);

//   // //---------------------------------- RATE LIMITING LOGIC ENDS HERE----------------------------------------------------

//   // --- NEW LOGIC ---
//   //---------------------------------- RATE LIMITING STARTS LOGIC----------------------------------------------------
//   // In-memory store to track requests
//   if (!global.customerRateLimits) {
//     global.customerRateLimits = new Map();
//   }

//   const currentTime = Date.now();
//   const windowMs = 5 * 60 * 1000; // 5 minutes
//   const maxRequests = 3; // Maximum requests allowed in the time window

//   // Retrieve or initialize the request timestamps for the customer
//   let customerRequests = global.customerRateLimits.get(customerId) || [];

//   // Filter out timestamps older than the rate-limiting window
//   customerRequests = customerRequests.filter((timestamp) => currentTime - timestamp < windowMs);

//   // Check if the number of requests exceeds the limit
//   if (customerRequests.length >= maxRequests) {
//     return res.status(429).json({
//       success: false,
//       message: 'Too many requests. Please wait 5 minutes before trying again.',
//     });
//   }

//   // Add the current request timestamp
//   customerRequests.push(currentTime);

//   // Update the Map with the new timestamps for this customer
//   global.customerRateLimits.set(customerId, customerRequests);

//   // Calculate the current attempt count
//   const attemptCount = customerRequests.length;

//   //---------------------------------- RATE LIMITING LOGIC ENDS HERE----------------------------------------------------

//   // Extract IP address
//   const ipAddress = req.headers['x-forwarded-for'] || req.connection.remoteAddress;

//   // 17 Jan 2025 RNL launch check
//   if (points && points > 110000) {
//     const logValues = {
//       userId: customerId,
//       userName: customerNameFromFE,
//       bankUpiUserName: '',
//       requestType: 'POINTS_VERIFICATION',
//       requestDetails: JSON.stringify(req.body),
//       pointsManipulated: 1,
//       ipAddress: ipAddress,
//       transactionMethod: 'UPI',
//       verificationStatus: 'SUSPICIOUS',
//       attemptCount: attemptCount,
//       remarks: 'Points are manipulated.',
//     };

//     // Insert log into transaction_audit_logs
//     await insertTransactionAuditLog(logValues);

//     return res.status(400).json({
//       success: false,
//       message: 'You do not have sufficient points balance.',
//     });
//   }

//   if (typeof customerNameFromFE !== 'string' || customerNameFromFE.trim() === '') {
//     return res.status(400).json({
//       success: false,
//       message: 'All fields are mandatory and must be in the correct format.',
//     });
//   }

//   if (typeof points !== 'number' || points <= 0) {
//     return res.status(400).json({
//       success: false,
//       message: 'All fields are mandatory and must be in the correct format.',
//     });
//   }

//   if (typeof projectId !== 'number' || projectId <= 0) {
//     return res.status(400).json({
//       success: false,
//       message: 'All fields are mandatory and must be in the correct format.',
//     });
//   }

//   // CHECK IF VALID UPI ID
//   const upiRegex = /^[a-zA-Z0-9_.-]+@[a-zA-Z0-9.-]+$/;
//   if (!upiRegex.test(upiId)) {
//     return res.status(400).json({
//       success: false,
//       message: 'Invalid UPI ID format.',
//     });
//   }

//   // If all validations pass
//   console.log('Input validation passed.');

//   const pool = await connectToDatabase(); // Establish DB connection
//   const transactionOne = new sql.Transaction(pool); // Initialize the first transaction
//   let customerName = '';
//   try {
//     // Start the first transaction
//     await transactionOne.begin();
//     console.log('Transaction One started...');
//     // console.log(
//     //   "ransactionOne._rollbackOnError: ",
//     //   transactionOne._rollbackOnError
//     // );

//     customerName = await getCustomerNameFromDB(customerId, transactionOne);
//     console.log('customerName 16 JAN change ----> ', customerName);

//     if (!customerName || customerName == '') {
//       console.log('-1. Transaction One rollback called...');
//       await transactionOne.rollback();
//       throw new Error('Invalid customer name.');
//     }

//     // Step 0: Verify USER_ID and PROJECT_ID
//     const isValidUserAndProjectId = await verifyUserIdandProjectId(
//       customerId,
//       projectId,
//       transactionOne
//     );
//     if (!isValidUserAndProjectId) {
//       console.log('0. Transaction One rollback called...');
//       await transactionOne.rollback();
//       throw new Error('Invalid UserId or ProjectId.');
//     }

//     // Step 1: Verify UPI ID and name
//     const upiIdandNameVerified = await verifyUPIandName(
//       customerId,
//       upiId,
//       customerName,
//       transactionOne,
//       req,
//       ipAddress,
//       attemptCount
//     );
//     console.log('-----------------upiIdandNameVerified --------------', upiIdandNameVerified);

//     if (!upiIdandNameVerified?.verificationSuccess) {
//       console.log('1. Transaction One rollback called...');
//       await transactionOne.rollback();
//       // throw new Error("UPI ID or Name Verification Failed.");
//       const errorDetails = {
//         message: 'UPI ID or Name Verification Failed.',
//         customerName: customerName, // Assuming you have `customerName` available in the context
//         bankVerifiedName: upiIdandNameVerified?.nameAsPerBankUPI, // Assuming you have `nameAsPerBankUPI` available
//       };

//       console.log('-----------------throwing errorDetails --------------', errorDetails);
//       // Pass the error details to the frontend
//       throw errorDetails; // This can be caught and handled by your error middleware or frontend
//     }

//     // Step 2: Calculate redeemable points
//     let finalRedeemablePointsWithTDS = await calculateFinalRedeemablePoints(
//       customerId,
//       projectId,
//       transactionOne
//     );
//     console.log('finalRedeemablePointsWithTDS --> ', finalRedeemablePointsWithTDS);
//     if (!Array.isArray(finalRedeemablePointsWithTDS) || finalRedeemablePointsWithTDS.length <= 0) {
//       console.log('2. Transaction One rollback called...');
//       await transactionOne.rollback();
//       throw new Error('No redeemable points found in our records.');
//     }

//     // Remove negative and zero values
//     finalRedeemablePointsWithTDS = finalRedeemablePointsWithTDS.filter(
//       ({ transactionValue }) => transactionValue > 0
//     );
//     console.log('After filtering out 0 and negative values --> ', finalRedeemablePointsWithTDS);
//     if (Array.isArray(finalRedeemablePointsWithTDS) && finalRedeemablePointsWithTDS.length <= 0) {
//       console.log('3. Transaction One rollback called...');
//       await transactionOne.rollback();
//       throw new Error('No redeemable points found in our records.');
//     }

//     // Check if calculated points and points from FE are equal
//     const areFEandBEPointsEqual =
//       finalRedeemablePointsWithTDS.reduce((sum, item) => sum + (item.points || 0), 0) === points;
//     if (!areFEandBEPointsEqual) {
//       console.log('FE and BE points not equal');
//       console.log('3. Transaction One rollback called...');
//       await transactionOne.rollback();
//       throw new Error('Invalid user points.');
//     }

//     // Check if any transactionValue exceeds 90,000
//     // Find the first transactionValue that exceeds 90,000
//     // const exceedingTransaction = finalRedeemablePointsWithTDS.find(
//     //   ({ transactionValue }) => transactionValue > 90000
//     // );

//     // if (exceedingTransaction) {
//     //   console.log(
//     //     "---------Transaction value exceeds the permissible limit. Rolling back...---------------"
//     //   );
//     //   console.log("Exceeding Transaction: ", exceedingTransaction);
//     //   const logValues = {
//     //     userId: customerId,
//     //     userName: customerName,
//     //     bankUpiUserName: "",
//     //     requestType: "POINTS_VERIFICATION",
//     //     requestDetails: JSON.stringify(exceedingTransaction),
//     //     pointsManipulated: 1,
//     //     ipAddress: ipAddress,
//     //     transactionMethod: "UPI",
//     //     verificationStatus: "SUSPICIOUS",
//     //     attemptCount: attemptCount,
//     //     remarks: `Transaction value ${exceedingTransaction.transactionValue} exceeds the permissible limit of 90,000.`,
//     //   };

//     //   // Insert log into transaction_audit_logs
//     //   await insertTransactionAuditLog(logValues);

//     //   await transactionOne.rollback();
//     //   throw new Error(
//     //     `Your points do not match with our records. Please contact relationship manager.`
//     //   );
//     // }

//     // // Calculate the sum of transactionValue
//     // const totalTransactionValue = finalRedeemablePointsWithTDS.reduce(
//     //   (sum, { transactionValue }) => sum + transactionValue,
//     //   0
//     // );
//     // console.log("Total Transaction Value: ", totalTransactionValue);

//     // // Check if the totalTransactionValue exceeds the limit
//     // if (totalTransactionValue > 99000) {
//     //   console.log(
//     //     "Transaction value exceeds the permissible limit. Rolling back..."
//     //   );
//     //   await transactionOne.rollback();
//     //   throw new Error(
//     //     "Total transaction value exceeds the permissible limit of 110000."
//     //   );
//     // }

//     // Step 3: Check if already similar debit entry exists
//     const isSimilarTransactionExist = await checkExistingTransaction(
//       customerId,
//       finalRedeemablePointsWithTDS,
//       transactionOne
//     );
//     if (isSimilarTransactionExist) {
//       await transactionOne.rollback();
//       throw new Error(
//         'A similar transaction has already been processed. Please contact Relationship Manager.'
//       );
//     }

//     // Step 4: Add pending records
//     // const pendingRecordsAdded = await addTransactionPendingRecords(customerId, customerName, upiId, finalRedeemablePointsWithTDS, transactionOne);
//     const pendingRecordsAdded = await addTransactionPendingRecords(
//       customerId,
//       customerName,
//       'UPI',
//       null,
//       null,
//       upiId,
//       finalRedeemablePointsWithTDS,
//       transactionOne
//     );
//     console.log('pendingRecordsAdded: ', pendingRecordsAdded);

//     // Commit the first transaction
//     if (pendingRecordsAdded) {
//       console.log('Committing first transaction...');
//       await transactionOne.commit();
//       console.log('First transaction committed successfully.');
//     } else {
//       // Rollback the first transaction
//       console.log('4. Rollback first transaction...');
//       await transactionOne.rollback();
//       throw new Error('Something went wrong. Please try again.');
//     }

//     //-----------------------------------------------------------------------------------------------------------------------
//     // 2nd TRANSACTION STARTS HERE
//     //-----------------------------------------------------------------------------------------------------------------------

//     // Create the second transaction using the same pool
//     // const transactionTwo = new sql.Transaction(pool);
//     // await transactionTwo.begin();
//     console.log('executeUPITransaction started...');

//     try {
//       // Step 5: Execute UPI transactions and update pending records
//       const finalArrayOfTransactionsExecuted = await executeUPITransaction(
//         customerId,
//         customerName,
//         upiId,
//         finalRedeemablePointsWithTDS,
//         pool
//       );

//       console.log('finalArrayOfTransactionsExecuted: ', finalArrayOfTransactionsExecuted);
//       if (!finalArrayOfTransactionsExecuted || finalArrayOfTransactionsExecuted.length === 0) {
//         throw new Error('Transaction failed! For help, visit the Redeem section to raise a query.');
//       }

//       // SEND WHATSAPP MESSAGES FOR SUCCESSFULL TRANSACTIONS
//       try {
//         console.log('Executing Whatsapp logic...');
//         await processRedeemPointsWhatsappMessages(
//           customerName,
//           customerMobile,
//           finalArrayOfTransactionsExecuted
//         );
//       } catch (error) {
//         console.error('ERROR OCCURED WHILE SENDING WHATSAPP MESSAGE: ', error.message);
//       }

//       // Commit the second transaction
//       // console.log("Committing second transaction...");
//       // await transactionTwo.commit();
//       console.log('Second transaction committed successfully.');

//       // Return success response
//       return res.status(200).json({
//         success: true,
//         message: 'UPI Transaction Completed.',
//         transactions: finalArrayOfTransactionsExecuted,
//       });
//     } catch (secondError) {
//       console.error('Error in second transaction: ', secondError);

//       // Rollback the second transaction
//       console.log('Rollback second transaction...');
//       // await transactionTwo.rollback();

//       throw secondError; // Rethrow to the outer catch
//     }
//   } catch (error) {
//     console.error('Error in processRedeemPointsUPITransaction: ', error);

//     // Rollback the first transaction if it wasn't committed
//     if (transactionOne._rollbackOnError) {
//       console.log('Rollback first transaction...');
//       await transactionOne.rollback();
//     }

//     // Return error response
//     if (error.message === 'UPI ID or Name Verification Failed.') {
//       return res.status(400).json({
//         success: false,
//         message: error.message || 'Some error occured.',
//         bankVerifiedName: error?.bankVerifiedName || 'N.A.',
//       });
//     } else {
//       return res.status(400).json({
//         success: false,
//         message: error.message,
//       });
//     }
//   } finally {
//     // Release the database connection
//     // if (pool) {
//     //   pool.close();
//     //   console.log("Database connection released.");
//     // }
//   }
// };

//orignal IMPS controller
// export const processRedeemPointsIMPSTransactionNew = async (req, res) => {
//   const {
//     customerId,
//     customerName: customerNameFromFrontEnd,
//     customerMobile,
//     points,
//     bankId,
//     projectId,
//   } = req.body;
//   console.log('processRedeemPointsIMPSTransaction req.body: ', req.body);

//   if (points && points > 1000000) {
//     return res.status(400).json({
//       success: false,
//       message:
//         'To redeem an amount greater than 10 lakhs, please contact your Relationship Manager.',
//     });
//   }
//   // Validate required fields
//   if (
//     !customerId ||
//     !customerNameFromFrontEnd ||
//     !customerMobile ||
//     !points ||
//     !bankId ||
//     !projectId
//   ) {
//     return res.status(400).json({
//       success: false,
//       message: 'All fields are required.',
//     });
//   }

//   // Validate specific field types and values
//   if (typeof customerId !== 'number' || customerId <= 0) {
//     return res.status(400).json({
//       success: false,
//       message: 'All fields are mandatory and must be in the correct format.',
//     });
//   }

//   // OLD LOGIC
//   // //---------------------------------- RATE LIMITING STARTS LOGIC----------------------------------------------------
//   // // In-memory store to track requests
//   // if (!global.customerRateLimits) {
//   //   global.customerRateLimits = new Map();
//   // }
//   // // Rate limiting logic directly inside the controller
//   // const currentTime = Date.now();
//   // const windowMs = 5 * 60 * 1000; // 5 minutes
//   // const customerLastRequest = global.customerRateLimits.get(customerId);

//   // if (customerLastRequest && currentTime - customerLastRequest < windowMs) {
//   //   return res.status(429).json({
//   //     success: false,
//   //     message: "Too many requests. Please wait 5 minutes before trying again.",
//   //   });
//   // }

//   // // Update the last request time for the customer
//   // global.customerRateLimits.set(customerId, currentTime);

//   // //---------------------------------- RATE LIMITING LOGIC ENDS HERE----------------------------------------------------

//   // --- NEW LOGIC ---
//   //---------------------------------- RATE LIMITING STARTS LOGIC----------------------------------------------------
//   // In-memory store to track requests
//   if (!global.customerRateLimits) {
//     global.customerRateLimits = new Map();
//   }

//   const currentTime = Date.now();
//   const windowMs = 5 * 60 * 1000; // 5 minutes
//   const maxRequests = 3; // Maximum requests allowed in the time window

//   // Retrieve or initialize the request timestamps for the customer
//   let customerRequests = global.customerRateLimits.get(customerId) || [];

//   // Filter out timestamps older than the rate-limiting window
//   customerRequests = customerRequests.filter((timestamp) => currentTime - timestamp < windowMs);

//   // Check if the number of requests exceeds the limit
//   if (customerRequests.length >= maxRequests) {
//     return res.status(429).json({
//       success: false,
//       message: 'Too many requests. Please wait 5 minutes before trying again.',
//     });
//   }

//   // Add the current request timestamp
//   customerRequests.push(currentTime);

//   // Update the Map with the new timestamps for this customer
//   global.customerRateLimits.set(customerId, customerRequests);

//   // Calculate the current attempt count
//   const attemptCount = customerRequests.length;

//   //---------------------------------- RATE LIMITING LOGIC ENDS HERE----------------------------------------------------

//   // Extract IP address
//   const ipAddress = req.headers['x-forwarded-for'] || req.connection.remoteAddress;

//   // // 17 Jan 2025 RNL launch check
//   // if (points && points > 110000) {
//   //   const logValues = {
//   //     userId: customerId,
//   //     userName: customerName,
//   //     bankUpiUserName: "",
//   //     requestType: "POINTS_VERIFICATION",
//   //     requestDetails: JSON.stringify(req.body),
//   //     pointsManipulated: 1,
//   //     ipAddress: ipAddress,
//   //     transactionMethod: "UPI",
//   //     verificationStatus: "SUSPICIOUS",
//   //     attemptCount: attemptCount,
//   //     remarks: "Points are manipulated.",
//   //   };

//   //   // Insert log into transaction_audit_logs
//   //   await insertTransactionAuditLog(logValues);

//   //   return res.status(400).json({
//   //     success: false,
//   //     message: "You do not have sufficient points balance.",
//   //   });
//   // }

//   if (typeof customerNameFromFrontEnd !== 'string' || customerNameFromFrontEnd.trim() === '') {
//     return res.status(400).json({
//       success: false,
//       message: 'All fields are mandatory and must be in the correct format.',
//     });
//   }

//   if (typeof points !== 'number' || points <= 0) {
//     return res.status(400).json({
//       success: false,
//       message: 'All fields are mandatory and must be in the correct format.',
//     });
//   }

//   if (typeof projectId !== 'number' || projectId <= 0) {
//     return res.status(400).json({
//       success: false,
//       message: 'All fields are mandatory and must be in the correct format.',
//     });
//   }

//   // If all validations pass
//   console.log('Input validation passed.');

//   const pool = await connectToDatabase(); // Establish DB connection
//   const transactionOne = new sql.Transaction(pool); // Initialize the first transaction

//   let customerName = ''; // Customer Name to be used accross transaction

//   try {
//     // Start the first transaction
//     await transactionOne.begin();
//     console.log('Transaction One started...');

//     customerName = await getCustomerNameFromDB(customerId, transactionOne);
//     console.log('customerName 16 JAN change ----> ', customerName);

//     if (!customerName || customerName == '') {
//       console.log('-1. Transaction One rollback called...');
//       await transactionOne.rollback();
//       throw new Error('Invalid customer name.');
//     }

//     // Step 0: Verify USER_ID and PROJECT_ID
//     const isValidUserAndProjectId = await verifyUserIdandProjectId(
//       customerId,
//       projectId,
//       transactionOne
//     );
//     if (!isValidUserAndProjectId) {
//       console.log('0. Transaction One rollback called...');
//       await transactionOne.rollback();
//       throw new Error('Invalid UserId or ProjectId.');
//     }

//     // Step 1: Verify Bank Details and name
//     const bankDetails = await verifyBankAndName(customerId, bankId, customerName, transactionOne);
//     console.log('verifyBankAndName result --> ', bankDetails);
//     if (!bankDetails) {
//       console.log('1. Transaction One rollback called...');
//       await transactionOne.rollback();
//       throw new Error('Bank Details or Name Verification Failed.');
//     }

//     // Destructure Account number and IFSC for further use.
//     const { beneAccNo, beneIFSC } = bankDetails;

//     // Step 2: Calculate redeemable points
//     let finalRedeemablePointsWithTDS = await calculateFinalRedeemablePoints(
//       customerId,
//       projectId,
//       transactionOne
//     );
//     console.log('finalRedeemablePointsWithTDS --> ', finalRedeemablePointsWithTDS);
//     if (!Array.isArray(finalRedeemablePointsWithTDS) || finalRedeemablePointsWithTDS.length <= 0) {
//       console.log('2. Transaction One rollback called...');
//       await transactionOne.rollback();
//       throw new Error('No redeemable points found in our records.');
//     }

//     // Remove negative and zero values
//     finalRedeemablePointsWithTDS = finalRedeemablePointsWithTDS.filter(
//       ({ transactionValue }) => transactionValue > 0
//     );
//     console.log('After filtering out 0 and negative values --> ', finalRedeemablePointsWithTDS);

//     // Check if calculated points and points from FE are equal
//     const areFEandBEPointsEqual =
//       finalRedeemablePointsWithTDS.reduce((sum, item) => sum + (item.points || 0), 0) === points;
//     if (!areFEandBEPointsEqual) {
//       console.log('FE and BE points not equal');
//       console.log('3. Transaction One rollback called...');
//       await transactionOne.rollback();
//       throw new Error('Invalid user points.');
//     }

//     if (Array.isArray(finalRedeemablePointsWithTDS) && finalRedeemablePointsWithTDS.length <= 0) {
//       console.log('3. Transaction One rollback called...');
//       await transactionOne.rollback();
//       throw new Error('No redeemable points found in our records.');
//     }

//     // Check if any transactionValue exceeds 90,000 for 17th
//     // Find the first transactionValue that exceeds 90,000
//     // const exceedingTransaction = finalRedeemablePointsWithTDS.find(
//     //   ({ transactionValue }) => transactionValue > 90000
//     // );

//     // if (exceedingTransaction) {
//     //   console.log(
//     //     "---------Transaction value exceeds the permissible limit. Rolling back...---------------"
//     //   );
//     //   console.log("Exceeding Transaction: ", exceedingTransaction);
//     //   const logValues = {
//     //     userId: customerId,
//     //     userName: customerName,
//     //     bankUpiUserName: "",
//     //     requestType: "POINTS_VERIFICATION",
//     //     requestDetails: JSON.stringify(exceedingTransaction),
//     //     pointsManipulated: 1,
//     //     ipAddress: ipAddress,
//     //     transactionMethod: "IMPS",
//     //     verificationStatus: "SUSPICIOUS",
//     //     attemptCount: attemptCount,
//     //     remarks: `Transaction value ${exceedingTransaction.transactionValue} exceeds the permissible limit of 90,000.`,
//     //   };

//     //   // Insert log into transaction_audit_logs
//     //   await insertTransactionAuditLog(logValues);

//     //   await transactionOne.rollback();
//     //   throw new Error(
//     //     `Your points do not match with our records. Please contact relationship manager.`
//     //   );
//     // }

//     //  // Calculate the sum of transactionValue
//     //  const totalTransactionValue = finalRedeemablePointsWithTDS.reduce(
//     //   (sum, { transactionValue }) => sum + transactionValue,
//     //   0
//     // );
//     // console.log("Total Transaction Value: ", totalTransactionValue);

//     // // Check if the totalTransactionValue exceeds the limit
//     // if (totalTransactionValue > 99000) {
//     //   console.log(
//     //     "Transaction value exceeds the permissible limit. Rolling back..."
//     //   );
//     //   await transactionOne.rollback();
//     //   throw new Error(
//     //     "Total transaction value exceeds the permissible limit of 110000."
//     //   );
//     // }

//     // Step 3: Check if already similar debit entry exists
//     const isSimilarTransactionExist = await checkExistingTransaction(
//       customerId,
//       finalRedeemablePointsWithTDS,
//       transactionOne
//     );
//     if (isSimilarTransactionExist) {
//       await transactionOne.rollback();
//       throw new Error(
//         'A similar transaction has already been processed. Please contact Relationship Manager.'
//       );
//     }

//     // Step 4: Add pending records
//     const pendingRecordsAdded = await addTransactionPendingRecords(
//       customerId,
//       customerName,
//       'IMPS',
//       beneAccNo,
//       beneIFSC,
//       '',
//       finalRedeemablePointsWithTDS,
//       transactionOne
//     );
//     console.log('pendingRecordsAdded: ', pendingRecordsAdded);

//     // Commit the first transaction
//     if (pendingRecordsAdded) {
//       console.log('Committing first transaction...');
//       await transactionOne.commit();
//       console.log('First transaction committed successfully.');
//     } else {
//       // Rollback the first transaction
//       console.log('4. Rollback first transaction...');
//       await transactionOne.rollback();
//       throw new Error('Something went wrong. Please try again.');
//     }

//     //-----------------------------------------------------------------------------------------------------------------------
//     // 2nd TRANSACTION STARTS HERE
//     //-----------------------------------------------------------------------------------------------------------------------

//     // Create the second transaction using the same pool
//     // const transactionTwo = new sql.Transaction(pool);
//     // await transactionTwo.begin();
//     console.log('executeUPITransaction started...');

//     try {
//       // Step 5: Execute IMPS transactions and update pending records
//       const finalArrayOfTransactionsExecuted = await executeIMPSTransaction(
//         customerId,
//         customerName,
//         beneAccNo,
//         beneIFSC,
//         finalRedeemablePointsWithTDS,
//         pool
//       );

//       console.log('finalArrayOfTransactionsExecuted: ', finalArrayOfTransactionsExecuted);
//       if (!finalArrayOfTransactionsExecuted || finalArrayOfTransactionsExecuted.length === 0) {
//         throw new Error('Transaction failed! For help, visit the Redeem section to raise a query.');
//       }

//       // SEND WHATSAPP MESSAGES FOR SUCCESSFULL TRANSACTIONS
//       try {
//         console.log('Executing Whatsapp logic...');
//         await processRedeemPointsWhatsappMessages(
//           customerName,
//           customerMobile,
//           finalArrayOfTransactionsExecuted
//         );
//       } catch (error) {
//         console.error('ERROR OCCURED WHILE SENDING WHATSAPP MESSAGE: ', error.message);
//       }

//       // Commit the second transaction
//       // console.log("Committing second transaction...");
//       // await transactionTwo.commit();
//       console.log('Second transaction committed successfully.');

//       // Return success response
//       return res.status(200).json({
//         success: true,
//         message: 'IMPS Transaction Completed.',
//         transactions: finalArrayOfTransactionsExecuted,
//       });
//     } catch (secondError) {
//       console.error('Error in second transaction: ', secondError);

//       // Rollback the second transaction
//       console.log('Rollback second transaction...');
//       // await transactionTwo.rollback();

//       throw secondError; // Rethrow to the outer catch
//     }
//   } catch (error) {
//     console.error('Error in processRedeemPointsIMPSTransactionNew: ', error);

//     // Rollback the first transaction if it wasn't committed
//     if (transactionOne._rollbackOnError) {
//       console.log('Rollback first transaction...');
//       await transactionOne.rollback();
//     }

//     // Return error response
//     return res.status(400).json({
//       success: false,
//       message: error.message,
//     });
//   } finally {
//     // Release the database connection
//     // if (pool) {
//     //   pool.close();
//     //   console.log("Database connection released.");
//     // }
//   }
// };

// export const processRedeemPointsIMPSTransaction = async (req, res) => {
//   // console.log("IMPS Transaction controller called...");

//   const { customerId, customerName, points, bankId } = req.body;
//   // console.log("req.body: ", req.body);

//   if (points && points > 1000000) {
//     return res.status(400).json({
//       success: false,
//       message:
//         "To redeem an amount greater than 10 lakhs, please contact your Relationship Manager.",
//     });
//   }
//   if (!customerId || !customerName || !points || !bankId) {
//     return res.status(400).json({
//       success: false,
//       message: "All fields are required.",
//     });
//   }

//   let pool;
//   try {
//     // Get the bank Account number and IFSC code from received bankID
//     pool = await connectToDatabase();
//     const bankDetailsQuery = await pool.request().input("bankId", bankId)
//       .query(`
//         SELECT *
//         FROM [bank_details]
//         WHERE
//         id=@bankId
//     `);
//     // console.log("bankDetailsQuery: ", bankDetailsQuery);

//     const beneAccNo = bankDetailsQuery?.recordset[0]?.account_number || 0;
//     const beneIFSC = bankDetailsQuery?.recordset[0]?.IFSC_code || "";

//     // console.log("beneAccNo: ", beneAccNo);
//     // console.log("beneIFSC: ", beneIFSC);

//     if (beneAccNo === 0 || beneIFSC === "") {
//       return res.status(400).json({
//         success: false,
//         message: "The bank account was not found in our records.",
//       });
//     }

//     //Verify POINTS
//     pool = await connectToDatabase();
//     const balanceQuery = await pool.request().input("customerId", customerId)
//       .query(`
//         SELECT
//         SUM(CASE WHEN type = 'credit' AND (status = 'success' OR status = 'approved') THEN points ELSE 0 END) AS credited_points,
//         SUM(CASE WHEN type = 'debit' AND (status = 'success' OR status = 'processing') THEN points ELSE 0 END) AS debited_points,
//         SUM(CASE WHEN type = 'debit' AND (status = 'success' OR status = 'processing') THEN TDS ELSE 0 END) AS total_tds
//         FROM [points_history]
//         WHERE user_id = @customerId
//     `);

//     const creditedBalance =
//       balanceQuery.recordset[0].credited_points.toFixed(2);
//     const debitedBalance = balanceQuery.recordset[0].debited_points.toFixed(2);
//     const totalTDS = balanceQuery.recordset[0].total_tds.toFixed(2);
//     let totalBalance = (creditedBalance - debitedBalance - totalTDS).toFixed(2);
//     // If the sum is very close to zero, treat it as zero
//     totalBalance = Math.abs(totalBalance) < 1e-10 ? 0 : totalBalance;

//     // console.log("debitedBalance: ", debitedBalance);
//     // console.log("creditedBalance: ", creditedBalance);
//     // console.log("totalBalance: ", totalBalance);

//     if (!totalBalance) {
//       return res.status(400).json({
//         success: false,
//         message: "You do not have the required points balance.",
//       });
//     }
//     if (!(totalBalance === points)) {
//       return res.status(400).json({
//         success: false,
//         message: "Points did not match with our records.",
//       });
//     }

//     //Calculate actual transaction amount and TDS
//     const amount = points;
//     // Calculate TDS as 10% of the amount
//     const tds = amount * 0.1;
//     // Calculate the final transaction amount after deducting TDS
//     const finalAmount = amount - tds;

//     // console.log(`TDS: ${tds}`);
//     // console.log(`Final Transaction Amount: ${finalAmount}`);

//     //Call ICICI IMPS TRANSACTION API
//     const payload = {
//       customerId,
//       customerName,
//       permissions: "imps_transaction",
//     };
//     // console.log("Came below payload...");
//     const jwttoken = jwt.sign(payload, process.env.JWT_PAYMENT_SECRET, {
//       expiresIn: "1h",
//     });
//     let impsTransactionBody = JSON.stringify({
//       beneAccNo: beneAccNo,
//       beneIFSC: beneIFSC,
//       amount: finalAmount,
//       paymentRef: "IMPSTransferP2A",
//     });

//     // console.log("came below impsTransactionBody");
//     const impsTransactionResponse = await axios.post(
//       process.env.ICICI_IMPS_TRANSACTION_API_URL,
//       impsTransactionBody,
//       {
//         headers: {
//           "Content-Type": "application/json",
//           Authorization: `Bearer ${jwttoken}`,
//         },
//       }
//     );

//     console.log("impsTransactionResponse: ", impsTransactionResponse);

//     if (!impsTransactionResponse?.data?.success) {
//       return res.status(400).json({
//         success: false,
//         message: "Something went wrong. Please try again.",
//       });
//     }

//     //Save IMPS transaction details in transactions table
//     pool = await connectToDatabase();
//     let transactionsTableQueryResult = await pool
//       .request()
//       .input("user_id", sql.Int, customerId)
//       .input("transaction_type", "IMPS")
//       .input("payee_va", null)
//       .input(
//         "payee_name",
//         impsTransactionResponse?.data?.data?.BeneName || customerName
//       )
//       .input(
//         "amount",
//         impsTransactionResponse?.data?.requestData?.amount || finalAmount
//       )
//       .input(
//         "account_number",
//         sql.BigInt,
//         impsTransactionResponse?.data?.requestData?.beneAccNo || beneAccNo
//       )
//       .input(
//         "ifsc",
//         impsTransactionResponse?.data?.requestData?.beneIFSC || beneIFSC
//       )
//       .input(
//         "unique_id",
//         impsTransactionResponse?.data?.data?.TransRefNo || "NA"
//       )
//       .input(
//         "icici_success",
//         String(impsTransactionResponse?.data?.data?.success) || "NA"
//       )
//       .input(
//         "response_code",
//         impsTransactionResponse?.data?.data?.ActCode || "NA"
//       )
//       .input("message", impsTransactionResponse?.data?.data?.Response || "NA")
//       .input("status", null)
//       .input("UTR", impsTransactionResponse?.data?.data?.BankRRN || "NA")
//       .input("upi_trans_log_id", null)
//       .input("req_id", null)
//       .input("error_code", null)
//       .input("response_obj", JSON.stringify(impsTransactionResponse?.data))
//       .query(`
//         insert into transactions
//               (user_id, transaction_type, payee_va, payee_name, amount, account_number, ifsc, unique_id, icici_success,
//                 response_code,  message,  status, UTR, upi_trans_log_id, req_id, error_code, response_obj, transaction_date)
//         OUTPUT inserted.id, inserted.transaction_date
//         VALUES
//               (@user_id, @transaction_type, @payee_va, @payee_name, @amount, @account_number, @ifsc, @unique_id, @icici_success,
//               @response_code, @message, @status, @UTR, @upi_trans_log_id, @req_id, @error_code, @response_obj, GETDATE())
//       `);
//     // console.log("transactionsTableQueryResult: ", transactionsTableQueryResult);

//     let finalTransactionStatus = "";
//     if (
//       impsTransactionResponse?.data?.data?.BankRRN &&
//       impsTransactionResponse?.data?.data?.TransRefNo &&
//       impsTransactionResponse?.data?.data?.ActCode == 0
//     ) {
//       finalTransactionStatus = "success";
//     } else if (impsTransactionResponse?.data?.data?.ActCode == 13) {
//       finalTransactionStatus = "failed";
//       // } else if (impsTransactionResponse?.data?.data?.BankRRN) {
//       //   finalTransactionStatus = "processing";
//     } else {
//       finalTransactionStatus = "failed";
//     }

//     if (transactionsTableQueryResult?.rowsAffected[0] > 0) {
//       //Save upi transaction details in points_history table
//       pool = await connectToDatabase();
//       let pointsHistoryQueryResult = await pool
//         .request()
//         .input("user_id", sql.Int, customerId)
//         .input("lead_allotment_relation_id", null)
//         .input(
//           "points",
//           impsTransactionResponse?.data?.requestData?.amount || finalAmount
//         )
//         // .input('created_at',)
//         .input("bank_id", bankId)
//         .input("customer_booking_unit_id", null)
//         .input("type", "debit")
//         .input("reward_type", "bonus")
//         .input("bonus_debited", null)
//         .input("transaction_type", "IMPS")
//         .input(
//           "transaction_date",
//           transactionsTableQueryResult?.recordset[0]?.transaction_date ||
//             new Date()
//         )
//         .input(
//           "transaction_id",
//           transactionsTableQueryResult?.recordset[0]?.id || 0
//         )
//         .input("status", finalTransactionStatus) //Temp logic, ideal code should be 0
//         .input("TDS", tds).query(`
//         insert into points_history
//              (user_id, lead_allotment_relation_id, points, bank_id, customer_booking_unit_id,
//              [type], reward_type, bonus_debited, transaction_type, transaction_date, transaction_id, [status],
//              TDS)
//         VALUES
//              (@user_id, @lead_allotment_relation_id, @points, @bank_id, @customer_booking_unit_id,
//              @type, @reward_type, @bonus_debited, @transaction_type, @transaction_date, @transaction_id, @status,
//              @TDS)
//       `);
//       // console.log("pointsHistoryQueryResult: ", pointsHistoryQueryResult);
//     }

//     //send WhatsApp Message here
//     const utr = impsTransactionResponse?.data?.data?.BankRRN || "";
//     const [date, time] = new Date().toISOString().split("T");
//     // const amount= impsTransactionResponse?.data?.requestData?.amount || finalAmount;

//     return res.status(200).json({
//       success: true,
//       message: "IMPS Transaction Successfull.",
//       details: {
//         utr: impsTransactionResponse?.data?.data?.BankRRN || "",
//         uniqueID: impsTransactionResponse?.data?.data?.TransRefNo || "",
//         finalTransactionStatus,
//       },
//     });
//   } catch (error) {
//     console.error("error: ", error);
//     return res.status(400).json({
//       success: false,
//       message:
//         "Something went wrong while processing the transaction. Please try again.",
//     });
//   }
// };

export const addTroubleInPaymentQuery = async (req, res) => {
  try {
    // console.log("addTroubleInPaymentQuery controller called...");
    // console.log("req.body", req.body);
    const {
      id,
      name,
      mobile,
      email,
      project,
      wing,
      unit,
      query,
      // status,
      payment_issue_type,
      query_type,
      payment_error_message,
    } = req.body; // Assuming data comes from the request body

    if (!id || !name || !mobile || !query_type) {
      return res.status(400).json({
        message: 'ID, NAME, MOBILE, query_type is required.',
        success: false,
      });
    }

    let pool = await connectToDatabase();
    let queryResult = await pool
      .request()
      .input('first_name', sql.VarChar, name) // Saving Full name in this column
      .input('last_name', sql.VarChar, '') // We don't have FName and LName separately.
      .input('mobile', sql.VarChar, mobile)
      .input('email', sql.VarChar, email)
      .input('project', sql.VarChar, project)
      .input('wing', sql.VarChar, wing)
      .input('unit', sql.VarChar, unit)
      .input('query', sql.VarChar, query)
      .input('customer_id', sql.Int, id)
      .input('payment_issue_type', sql.VarChar, payment_issue_type || null) // Optional: default to null if not provided
      .input('query_type', sql.VarChar, query_type)
      .input('status', sql.VarChar, 'open') // Default value for status
      .input('Created_at', sql.DateTime, new Date()) // Current timestamp
      .input('payment_error_message', sql.VarChar, payment_error_message || null).query(`
        INSERT INTO customer_queries
          (first_name, last_name, mobile, email, project, wing, unit, query, customer_id, payment_issue_type, query_type, status, Created_at, payment_error_message)
        VALUES
          (@first_name, @last_name, @mobile, @email, @project, @wing, @unit, @query, @customer_id, @payment_issue_type, @query_type, @status, @Created_at, @payment_error_message)
      `);
    if (queryResult.rowsAffected[0] === 0) {
      throw new Error('Failed to add query.');
    }

    return res.status(200).json({
      message: 'Query added successfully',
      success: true,
    });
  } catch (error) {
    console.error('Error in addTroubleInPaymentQuery: ', error);
    return res.status(400).json({
      message: 'An error occurred while adding the query',
      success: false,
    });
  }
};

export const getCustomerIsVerifiedStatus = async (req, res) => {
  try {
    // console.log("getCustomerIsVerifiedStatus controller called...");
    // console.log("req.params: ", req.params);
    const { id } = req.params;
    // console.log("id: ", id);
    let pool = await connectToDatabase();
    let queryResult = await pool.request().input('id', sql.BigInt, id) // Saving Full name in this column
      .query(`
      SELECT 
        customers.is_verified, 
        customers.rm_id, 
        customers.rm_display_name, 
        admin_users.id AS admin_id, 
        admin_users.email as rm_email,
        admin_users.mobileNo  as rm_mobile
      FROM 
        customers
      JOIN 
        admin_users 
      ON 
        customers.rm_id = admin_users.id
      WHERE 
        customers.id = @id
      `);
    // console.log("queryResult: ", queryResult.recordset);
    // console.log("queryResult?.recordset?.length", queryResult?.recordset?.length);
    if (queryResult?.recordset?.length > 0) {
      return res.status(200).json({
        success: true,
        message: 'Customer is verified.',
        isVerified: queryResult?.recordset[0]?.is_verified || false,
        rm_id: queryResult?.recordset[0]?.rm_id,
        rm_display_name: queryResult?.recordset[0]?.rm_display_name,
        rm_mobile: queryResult?.recordset[0]?.rm_mobile,
        rm_email: queryResult?.recordset[0]?.rm_email,
      });
    } else {
      return res.status(404).json({
        success: true,
        message: 'User not found.',
        isVerified: false,
      });
    }
  } catch (error) {
    console.error('Error in getCustomerIsVerifiedStatus: ', error);
    return res.status(400).json({
      success: false,
      message: 'Something went wrong while fetching is_verified status.',
    });
  }
};

// export const AddAccount = async (req, res) => {
//   const { id_number, ifsc, bank_name, branch_name, upi_id, user_id } = req.body;

//   if (!id_number || !ifsc || !user_id) {
//       return res.status(400).json({ msg: "All fields are required" });
//   }

//   try {
//       const token = `eyJ0eXAiOiJKV1QiLCJhbGciOiJIUzI1NiJ9.eyJmcmVzaCI6ZmFsc2UsImlhdCI6MTY0NzEwNDcxNCwianRpIjoiOWNhMDViZTAtZTMwYS00NTc5LTk5MzEtYWY3MmVmYzg1ZGFhIiwidHlwZSI6ImFjY2VzcyIsImlkZW50aXR5IjoiZGV2LmphdmRla2Fyc0BhYWRoYWFyYXBpLmlvIiwibmJmIjoxNjQ3MTA0NzE0LCJleHAiOjE5NjI0NjQ3MTQsInVzZXJfY2xhaW1zIjp7InNjb3BlcyI6WyJyZWFkIl19fQ.cGYIaxfNm0BDCol5_7I1DaJFZE-jXSel2E63EHl2A4A`;

//       const verificationResponse = await axios.post(
//           "https://kyc-api.surepass.io/api/v1/bank-verification/pennyless",
//           { id_number, ifsc },
//           {
//               headers: {
//                   "Content-Type": "application/json",
//                   "Authorization": `Bearer ${token}`
//               }
//           }
//       );

//       const verificationData = verificationResponse.data;

//       if (!verificationData.success || !verificationData.data.account_exists) {
//           return res.status(400).json({ msg: "Account verification failed", details: verificationData });
//       }

//       let pool = await connectToDatabase();
//       let result = await pool.request()
//           .input('user_id', sql.Int, user_id)
//           .input('bank_name', sql.VarChar, bank_name || verificationData.data.bank_name || "Unknown Bank")
//           .input('account_number', sql.VarChar, id_number)
//           .input('IFSC_code', sql.VarChar, ifsc)
//           .input('branch_name', sql.VarChar, branch_name || verificationData.data.branch_name || "Unknown Branch")
//           .input('upi_id', sql.VarChar, upi_id)
//           .input('status', sql.VarChar, "verified")
//           .query(`
//               INSERT INTO [bank_details]
//               ([user_id], [bank_name], [account_number], [IFSC_code], [branch_name], [upi_id], [status])
//               VALUES
//               (@user_id, @bank_name, @account_number, @IFSC_code, @branch_name, @upi_id, @status)
//           `);

//       if (result.rowsAffected[0] > 0) {
//           return res.status(200).json({ msg: "Account verified and added successfully", status: "verified" });
//       } else {
//           return res.status(500).json({ msg: "Failed to add account to the database" });
//       }
//   } catch (error) {
//       console.error("Error occurred", error);

//       if (error.response) {
//           return res.status(error.response.status).json({
//               msg: "Failed to verify account",
//               error: error.response.data
//           });
//       } else {
//           return res.status(500).json({ msg: "Internal server error" });
//       }
//   }
// };

// ── System Config Helpers ─────────────────────────────────────────────

/**
 * Reads a single key from the system_config table.
 * Returns the config_value as a string, or null if not found / inactive.
 */
export const getSystemConfigValue = async (configKey) => {
  const pool = await connectToDatabase();
  const result = await pool
    .request()
    .input('configKey', sql.VarChar(100), configKey)
    .query(
      `SELECT config_value FROM system_config WHERE config_key = @configKey AND is_active = 1`
    );
  return result.recordset.length > 0 ? result.recordset[0].config_value : null;
};

/**
 * Returns true if redemption is currently paused in the DB.
 */
export const isRedemptionPaused = async () => {
  const value = await getSystemConfigValue('REDEMPTION_PAUSED');
  return value === '1';
};

/**
 * GET /customer/getSystemConfig?key=REDEMPTION_PAUSED
 * Frontend calls this to check feature flags.
 */
export const getSystemConfig = async (req, res) => {
  try {
    const { key } = req.query;
    if (!key) {
      return res.status(400).json({ success: false, message: 'config key is required.' });
    }
    const value = await getSystemConfigValue(key);
    return res.status(200).json({ success: true, configKey: key, configValue: value });
  } catch (error) {
    console.error('Error fetching system config:', error);
    return res.status(500).json({ success: false, message: 'Failed to fetch system config.' });
  }
};
