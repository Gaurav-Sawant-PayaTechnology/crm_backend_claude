import sql from 'mssql';
import connectToDatabase from '../../db/dbConfig.js';
import axios from 'axios';
import https from 'https';
import { messageToLeadWhatsAppMessage, rnlLeadAddWhatsAppMessage } from '../../apis/whatsAppApi.js';
import { rnlLeadAddEmail, sendKycEmail } from '../../services/emailService.js';
import { encryptData } from '../../utils/encryptDecrypt.js';
import { validateEmail, validateMobile } from '../../utils/dataValidations.js';
import moment from 'moment';
import { checkRewardBlacklist } from '../../utils/utils.js';
const agent = new https.Agent({
  rejectUnauthorized: false,
});
import winston from 'winston';
import { logGlobalEvent } from '../LogController/logController.js';

const logger = winston.createLogger({
  level: 'info',
  format: winston.format.combine(
    winston.format.timestamp(),
    winston.format.printf(({ timestamp, level, message }) => `${timestamp} [${level}]: ${message}`)
  ),
  transports: [
    new winston.transports.File({
      filename: 'logs/success.log',
      level: 'info',
    }),
    new winston.transports.File({ filename: 'logs/error.log', level: 'error' }),
  ],
});

export const addLead = async (req, res) => {
  const { name, email, mobile, user_id, unit_id } = req.body;

  try {
    let pool = await connectToDatabase();

    // Check if mobile number or email already exists in Users or Leads table
    let result = await pool
      .request()
      .input('email', sql.NVarChar, email)
      .input('mobile', sql.BigInt, mobile).query(`
                    SELECT 1 FROM customers WHERE email = @email OR mobile = @mobile
                    UNION
                    SELECT 1 FROM leads WHERE email = @email OR mobile = @mobile
                `);

    if (result.recordset.length > 0) {
      // Email or mobile already exists
      res.status(400).send('Email or mobile number already exists');
    } else {
      // Insert new lead into Leads table
      await pool
        .request()
        .input('name', sql.NVarChar, name)
        .input('email', sql.NVarChar, email)
        .input('mobile', sql.BigInt, mobile)
        .input('user_id', sql.Int, user_id)
        .input('unit_id', sql.Int, unit_id)
        .query(
          'INSERT INTO Leads (name, email, mobile, user_id, unit_id) VALUES (@name, @email, @mobile, @user_id, @unit_id)'
        );

      res.status(200).send({ message: 'Lead added successfully', success: true });
    }
  } catch (error) {
    console.error('Error adding lead:', error);
    res.status(500).send('Error adding lead');
  }
};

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

export const getWingsByProjectId = async (req, res) => {
  const projectId = req.params.projectId;

  try {
    let pool = await connectToDatabase();

    let result = await pool
      .request()
      .input('projectId', sql.Int, projectId)
      .query(`SELECT * FROM wings WHERE project_id = @projectId`);

    if (result.recordset.length === 0) {
      res.status(400).send('No wings Found');
    } else {
      res.status(200).json(result.recordset);
    }
  } catch (error) {
    console.error('Error fetching wings:', error);
    res.status(500).send('Error fetching wings');
  }
};

export const getUnitsByWingId = async (req, res) => {
  const wingId = req.params.wingId;

  try {
    let pool = await connectToDatabase();

    let result = await pool
      .request()
      .input('wingId', sql.Int, wingId)
      .query(`SELECT * FROM units WHERE wing_id = @wingId`);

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

// export const registerLead = async (req, res) => {
//   const {
//     referralName,
//     email,
//     countryCode,
//     mobileNo,
//     userId,
//     unitId,
//     referredBy,
//     referredByMobile,
//     referredByEmail,
//     projectName,
//     projectId,
//     apartmentPreference,
//     locationPreference,
//     budget,
//     rmId,
//     leadRelationship,
//   } = req.body;

//   // console.log("projectName-------->", projectName);
//   // console.log("projectId-------->", projectId);

//   const getUserResponse = await getNextUser(projectId);
//   const sm_id = getUserResponse.assigned_user;
//   const sm_mobile = getUserResponse.sm_mobile;
//   const sm_name = getUserResponse.sm_name;
//   // console.log("SM ID------->", sm_id);

//   //get the Sm List Pre or Post according to Date

//   // Convert array to comma-separated string
//   let projectNameString = Array.isArray(projectName) ? projectName.join(', ') : projectName;
//   let locationPreferenceString = Array.isArray(locationPreference)
//     ? locationPreference.join(', ')
//     : locationPreference;

//   let pool;
//   let transaction;
//   try {
//     pool = await connectToDatabase();
//     transaction = new sql.Transaction(pool);
//     try {
//       if (!validateEmail(email)) {
//         return res.status(400).send('Invalid email address');
//       }
//       if (!validateMobile(mobileNo)) {
//         return res.status(400).send('Invalid mobile number');
//       }

//       // //get SM name through sm_id from smrealationShip Table

//       //   const getSmName = pool.reques().input("sm_id", sm_id).query(`
//       //                     SELECT TOP (1) [id]
//       //                     ,[project_id]
//       //                     ,[sm_name]
//       //                     ,[sm_id]
//       //                     ,[type]
//       //                     ,[created_at]
//       //                 FROM [projectSalesManagerRelationship] where sm_id=@sm_id
//       //   `)
//       //   let sm_name, leadStatus;
//       //   if (getSmName.recordset.length > 0) {
//       //     sm_name = getSmName.recordset[0].sm_name;
//       //     leadStatus = 'Claimed'
//       //   } else {
//       //     sm_name = 'SuperAdmin';
//       //     leadStatus = 'Unclaimed'
//       //   }

//       await transaction.begin();

//       let insertLead = await transaction
//         .request()
//         .input('name', sql.NVarChar, referralName)
//         .input('email', sql.NVarChar, email)
//         .input('mobile', sql.NVarChar, mobileNo)
//         .input('projectId', sql.VarChar, projectNameString) // Pass the joined project name string
//         .input('apartmentPreference', sql.NVarChar, apartmentPreference)
//         .input('locationPreference', sql.NVarChar, locationPreferenceString) // Pass the joined location preference string
//         .input('budget', sql.VarChar, budget)
//         .input('referredBy', sql.VarChar, referredBy)
//         .input('userId', sql.Int, userId)
//         .input('unitId', sql.Int, unitId)
//         .input('rmId', sql.Int, rmId)
//         .input('referred_projects', sql.VarChar, projectNameString)
//         .input('leadRelationship', sql.VarChar, leadRelationship)
//         .input('sm_id', sql.VarChar, sm_id)
//         .input('sm_name', sql.VarChar, sm_name)
//         .query(
//           `INSERT INTO [leads] (name, email, mobile, project_id, unit_type, location, budget, referred_by, user_id, unit_id, status, rm_id, referred_projects, leadRelationship, sm_relationship_table_id, sm_name)
//           OUTPUT inserted.*
//           VALUES (@name, @email, @mobile, @unitId, @apartmentPreference, @locationPreference, @budget, @referredBy, @userId, @unitId, 'Referral Sent', @rmId, @referred_projects, @leadRelationship, @sm_id, @sm_name)`
//         );

//       // console.log(inser)
//       if (insertLead.rowsAffected[0] == 1) {
//         const leadId = insertLead.recordset[0].id; //got lead id here
//         const record = insertLead.recordset[0];
//         const encryptedLeadId = encryptData(leadId.toString()); //encrypting lead id and storing hre

//         await transaction.commit();
//         // console.log("leadRelationship",leadRelationship)

//         if (leadRelationship?.toLowerCase() !== 'self') {
//           // Send WhatsApp Message here Lead-------->
//           const leadName = referralName;
//           const LeadMobile = countryCode + mobileNo;
//           const referredBy1 = referredBy;
//           const link = `https://${process.env.DOMAIN_NAME}/kycform/${encryptedLeadId}`;
//           // const link = `http://localhost:5173/kycform/${salesAppAddLeadResp?.data?.leadId}`
//           let body = {
//             leadName,
//             LeadMobile,
//             referredBy1,
//             link,
//           };
//           try {
//             messageToLeadWhatsAppMessage(body);
//           } catch (error) {
//             console.error('Error sending message to lead:', error.message);
//           }

//           // send kyc message to sm
//           let SMbody = {
//             leadName,
//             LeadMobile: sm_mobile,
//             referredBy1,
//             link,
//           };
//           messageToLeadWhatsAppMessage(SMbody);

//           // Send Email  here Lead for Kyc Verification-------->
//           try {
//             console.log(email, link, referredBy);
//             sendKycEmail({ to: email, link, customer_name: referredBy });
//             console.log('Email sent successfully to the lead!');
//           } catch (error) {
//             console.error('Error sending Email for Kyc to lead:', error.message);
//           }

//           // Send WhatsApp Message here customer-------->
//           body = {
//             name: referredBy,
//             mobile: referredByMobile,
//             referralName: referralName,
//             referralMobileNumber: '+' + countryCode + '-' + mobileNo,
//             referralEmail: email,
//             relationShip: leadRelationship,
//           };

//           // console.log("req.body--->", req.body)
//           try {
//             rnlLeadAddWhatsAppMessage(body);

//             rnlLeadAddEmail({
//               name: referredBy,
//               destination: referredByEmail,
//               referralName: referralName,
//               referralMobileNumber: '+' + countryCode + '-' + mobileNo,
//               referralEmail: email,
//               relationShip: leadRelationship,
//             });

//             // console.log("Message sent successfully to the Customer!");
//           } catch (error) {
//             console.error('Error sending message to Customer:', error.message);
//           }

//           // Send lead add Message to SM
//           body = {
//             name: referredBy,
//             mobile: sm_mobile,
//             referralName: referralName,
//             referralMobileNumber: '+' + countryCode + '-' + mobileNo,
//             referralEmail: email,
//             relationShip: leadRelationship,
//           };
//           rnlLeadAddWhatsAppMessage(body);

//           // res.status(200).send({ message: "Lead added successfully", success: true });
//         } else {
//           //------------------>Sales App Lead Start here if Self Referral ----------->
//           addLeadToSalesApp(userId, referralName, record);
//           //------------------> Sales App Code Ends Here ----------->
//         }

//         res.status(200).send({ message: 'Lead Added SuccessFully', success: true });
//       } else {
//         res.status(404).send({ message: 'Error adding lead', success: false });
//       }
//     } catch (error) {
//       console.log(error);
//       // await transaction.rollback();
//       throw error;
//     }
//   } catch (err) {
//     await transaction.rollback();
//     console.error('Error adding lead:', err.message);
//     res.status(500).send(`Error connecting to database: ${err.message}`);
//   }
// };

///////////////////////// Employee also can  Registered Lead ///////////////////////////
export const registerLead = async (req, res) => {
  let {
    referralName,
    email,
    countryCode,
    mobileNo,
    userId,
    unitId,
    referredBy,
    referredByMobile,
    referredByEmail,
    referredByCountryCode,
    projectName,
    projectId,
    apartmentPreference,
    locationPreference,
    budget,
    rmId,
    leadRelationship,
    employeeId,
    type = 'customer',
    // wing,
    cuProject,
    cuWing,
    // customerBookingUnitId,
    // Correct field names from your frontend payload
    customerName,
    customerEmail,
    customerCountryCode,
    customerMobileNumber,
    customerFullPhoneNumber,
  } = req.body;

  // console.log('All body : ', req.body);

  // if (!validateMobile(mobileNo)) {
  //   return res.status(400).send('Invalid mobile number');
  // }

  // if (!validateEmail(email)) {
  //   return res.status(400).send('Invalid email address');
  // }

  userId = userId || null;
  rmId = rmId || 74;

  const isUserRoleCustomer = type && ['customer', 'dbo', 'user'].includes(type?.toLowerCase());

  let sm_id;
  let sm_mobile;
  let sm_name;

  let pool;
  let transaction;

  try {
    if (projectName !== 'H 202') {
      const getUserResponse = await getNextUser(projectId);
      sm_id = getUserResponse.assigned_user;
      sm_mobile = getUserResponse.sm_mobile;
      sm_name = getUserResponse.sm_name;
    } else {
      // For project 'H 202', assign to a default SM
      sm_id = 'NA'; // Default SM ID for H 202
      sm_mobile = '0000000000'; // Default SM mobile for H 202
      sm_name = 'Default SM for H 202'; // Default SM name for H 202
    }

    let projectNameString = Array.isArray(projectName) ? projectName.join(', ') : projectName;
    let locationPreferenceString = Array.isArray(locationPreference)
      ? locationPreference.join(', ')
      : locationPreference;

    pool = await connectToDatabase();

    // Conditionally override rmId if type is 'customer'
    if (isUserRoleCustomer && cuProject && cuWing) {
      try {
        const rmResult = await pool
          .request()
          .input('projectName', sql.VarChar, cuProject)
          .input('wing', sql.VarChar, cuWing).query(`
            SELECT TOP 1 admin_user_id
            FROM admin_users_projects
            WHERE project_name = @projectName AND wing_name = @wing
          `);

        if (rmResult.recordset.length > 0) {
          rmId = rmResult.recordset[0].admin_user_id;
        } else {
          console.warn('No matching RM found in admin_users_projects. Using default RM ID.');
        }
      } catch (error) {
        console.error('Error fetching RM ID from admin_users_projects:', error.message);
      }
    }

    // ✅ NEW: Fetch RM details from admin_users table
    let rmDetails = null;
    if (rmId) {
      try {
        const rmDetailsResult = await pool.request().input('rmId', sql.Int, rmId).query(`
            SELECT 
              id, username, email, first_name, last_name, 
              mobileNo, role
            FROM admin_users 
            WHERE id = @rmId
          `);

        if (rmDetailsResult.recordset.length > 0) {
          rmDetails = rmDetailsResult.recordset[0];
        } else {
          console.warn('⚠️ No RM found with ID:', rmId);
        }
      } catch (error) {
        console.error('❌ Error fetching RM details from admin_users:', error.message);
      }
    }

    transaction = new sql.Transaction(pool);

    // if (!validateEmail(email)) {
    //   return res.status(400).send('Invalid email address');
    // }

    await transaction.begin();

    let insertLead = await transaction
      .request()
      .input('name', sql.NVarChar, referralName)
      .input('email', sql.NVarChar, email)
      .input('mobile', sql.NVarChar, mobileNo)
      .input('country_code', sql.VarChar, countryCode.replace('+', ''))
      .input('projectId', sql.VarChar, String(projectNameString))
      .input('apartmentPreference', sql.NVarChar, apartmentPreference)
      .input('locationPreference', sql.NVarChar, locationPreferenceString)
      .input('budget', sql.VarChar, budget)
      .input('referredBy', sql.VarChar, referredBy)
      .input('userId', sql.Int, userId)
      .input('unitId', sql.Int, unitId || 0)
      .input('rmId', sql.Int, rmId)
      .input('referred_projects', sql.VarChar, projectNameString)
      .input('leadRelationship', sql.VarChar, leadRelationship)
      .input('sm_id', sql.VarChar, sm_id)
      .input('sm_name', sql.VarChar, sm_name)
      .input('type', sql.VarChar, type)
      .input('employeeId', sql.VarChar, employeeId).query(`
        INSERT INTO [leads] (
          name, email, mobile, project_id, unit_type, location, budget,
          referred_by, user_id, unit_id, status, rm_id, referred_projects,
          leadRelationship, sm_relationship_table_id, sm_name, type, employee_id,country_code
        )
        OUTPUT inserted.*
        VALUES (
          @name, @email, @mobile, @unitId, @apartmentPreference, @locationPreference,
          @budget, @referredBy, @userId, @unitId, 'Referral Sent', @rmId,
          @referred_projects, @leadRelationship, @sm_id, @sm_name, @type, @employeeId,@country_code
        )
      `);
    // .input('employeeId', sql.VarChar, employeeId).query(`
    //   INSERT INTO [leads] (
    //     name, email, mobile, project_id, unit_type, location, budget,
    //     referred_by, user_id, unit_id, status, rm_id, referred_projects,
    //     leadRelationship, type, employee_id,country_code
    //   )
    //   OUTPUT inserted.*
    //   VALUES (
    //     @name, @email, @mobile, @unitId, @apartmentPreference, @locationPreference,
    //     @budget, @referredBy, @userId, @unitId, 'Referral Sent', @rmId,
    //     @referred_projects, @leadRelationship, @type, @employeeId, @country_code
    //   )
    // `);

    if (insertLead.rowsAffected[0] === 1) {
      const leadId = insertLead.recordset[0].id;
      const record = {
        ...insertLead?.recordset[0],
        referredByMobile,
      };
      const encryptedLeadId = encryptData(leadId.toString());
      // ✅ Add notification
      await transaction
        .request()
        .input(
          'description',
          sql.NVarChar,
          `New lead added: ${referralName} by userId-${userId} for ${projectNameString}`
        )
        .input('type', sql.VarChar, 'NEW_LEAD_ADDED')
        .input('status', sql.VarChar, 'UNREAD')
        .input('statusCode', sql.Int, 0)
        .input('user_id', sql.Int, userId).query(`
          INSERT INTO rnlNotification (description, type, status, statusCode, user_id)
          VALUES (@description, @type, @status, @statusCode, @user_id)
        `);

      // console.log('added notification');
      await transaction.commit();

      // WhatsApp messaging logic with RM details
      await handleWhatsAppMessaging({
        leadRelationship,
        referralName,
        countryCode,
        mobileNo,
        referredBy,
        referredByMobile,
        referredByEmail,
        referredByCountryCode,
        email,
        sm_mobile,
        encryptedLeadId,
        userId,
        record,
        type,
        // Exact field names from frontend
        customerName,
        customerEmail,
        customerCountryCode,
        customerMobileNumber,
        customerFullPhoneNumber,
        // ✅ NEW: Pass RM details
        rmDetails,
      });

      res.status(200).send({ message: 'Lead Added Successfully', success: true });
    } else {
      res.status(404).send({ message: 'Error adding lead', success: false });
    }
  } catch (err) {
    if (transaction) {
      await transaction.rollback();
    }
    console.error('Error adding lead:', err.message);
    res.status(500).send(`Error connecting to database: ${err.message}`);
  }
};

export const registerLeadByTenant = async (req, res) => {
  let {
    referralName,
    email,
    countryCode,
    mobileNo,
    userId,
    unitId,
    referredBy,
    referredByMobile,
    referredByEmail,
    referredByCountryCode,
    projectName,
    projectId,
    apartmentPreference,
    locationPreference,
    budget,
    rmId,
    leadRelationship,
    employeeId,
    type,
    // wing,
    // cuProject,
    // cuWing,
    // customerBookingUnitId,
    // Correct field names from your frontend payload
    customerName,
    customerEmail,
    customerCountryCode,
    customerMobileNumber,
    customerFullPhoneNumber,
  } = req.body;

  console.log('All body : ', req.body);

  if (!validateMobile(mobileNo)) {
    return res.status(400).send('Invalid mobile number');
  }

  if (!validateEmail(email)) {
    return res.status(400).send('Invalid email address');
  }

  userId = userId || null;
  rmId = rmId || 74;

  let pool;
  let transaction;

  try {
    const getUserResponse = await getNextUser(projectId);
    const sm_id = getUserResponse.assigned_user;
    const sm_mobile = getUserResponse.sm_mobile;
    const sm_name = getUserResponse.sm_name;

    let projectNameString = Array.isArray(projectName) ? projectName.join(', ') : projectName;
    let locationPreferenceString = Array.isArray(locationPreference)
      ? locationPreference.join(', ')
      : locationPreference;

    pool = await connectToDatabase();

    // Conditionally override rmId if type is 'customer'
    // if (req.body.type === 'CUSTOMER' && cuProject && cuWing) {
    //   try {
    //     const rmResult = await pool
    //       .request()
    //       .input('projectName', sql.VarChar, cuProject)
    //       .input('wing', sql.VarChar, cuWing).query(`
    //         SELECT TOP 1 admin_user_id
    //         FROM admin_users_projects
    //         WHERE project_name = @projectName AND wing_name = @wing
    //       `);

    //     if (rmResult.recordset.length > 0) {
    //       rmId = rmResult.recordset[0].admin_user_id;
    //     } else {
    //       console.warn('No matching RM found in admin_users_projects. Using default RM ID.');
    //     }
    //   } catch (error) {
    //     console.error('Error fetching RM ID from admin_users_projects:', error.message);
    //   }
    // }

    // ✅ NEW: Fetch RM details from admin_users table
    let rmDetails = null;
    if (rmId) {
      try {
        const rmDetailsResult = await pool.request().input('rmId', sql.Int, rmId).query(`
            SELECT 
              id, username, email, first_name, last_name, 
              mobileNo, role
            FROM admin_users 
            WHERE id = @rmId
          `);

        if (rmDetailsResult.recordset.length > 0) {
          rmDetails = rmDetailsResult.recordset[0];
        } else {
          console.warn('⚠️ No RM found with ID:', rmId);
        }
      } catch (error) {
        console.error('❌ Error fetching RM details from admin_users:', error.message);
      }
    }

    transaction = new sql.Transaction(pool);

    if (!validateEmail(email)) {
      return res.status(400).send('Invalid email address');
    }

    await transaction.begin();

    let insertLead = await transaction
      .request()
      .input('name', sql.NVarChar, referralName)
      .input('email', sql.NVarChar, email)
      .input('mobile', sql.NVarChar, mobileNo)
      .input('country_code', sql.VarChar, countryCode)
      .input('projectId', sql.VarChar, projectNameString)
      .input('apartmentPreference', sql.NVarChar, apartmentPreference)
      .input('locationPreference', sql.NVarChar, locationPreferenceString)
      .input('budget', sql.VarChar, budget)
      .input('referredBy', sql.VarChar, referredBy)
      .input('userId', sql.Int, userId)
      .input('unitId', sql.Int, unitId || 0)
      .input('rmId', sql.Int, rmId)
      .input('referred_projects', sql.VarChar, projectNameString)
      .input('leadRelationship', sql.VarChar, leadRelationship)
      .input('sm_id', sql.VarChar, sm_id)
      .input('sm_name', sql.VarChar, sm_name)
      .input('type', sql.VarChar, type)
      .input('employeeId', sql.VarChar, employeeId).query(`
        INSERT INTO [leads] (
          name, email, mobile, project_id, unit_type, location, budget,
          referred_by, user_id, unit_id, status, rm_id, referred_projects,
          leadRelationship, sm_relationship_table_id, sm_name, type, employee_id,country_code
        )
        OUTPUT inserted.*
        VALUES (
          @name, @email, @mobile, @unitId, @apartmentPreference, @locationPreference,
          @budget, @referredBy, @userId, @unitId, 'Referral Sent', @rmId,
          @referred_projects, @leadRelationship, @sm_id, @sm_name, @type, @employeeId,@country_code
        )
      `);

    if (insertLead.rowsAffected[0] === 1) {
      const leadId = insertLead.recordset[0].id;
      const record = {
        ...insertLead?.recordset[0],
        role: 'TENANT',
        referredByMobile,
      };
      const encryptedLeadId = encryptData(leadId.toString());
      // ✅ Add notification
      await transaction
        .request()
        .input(
          'description',
          sql.NVarChar,
          `New lead added: ${referralName} by userId-${userId} for ${projectNameString}`
        )
        .input('type', sql.VarChar, 'NEW_LEAD_ADDED')
        .input('status', sql.VarChar, 'UNREAD')
        .input('statusCode', sql.Int, 0)
        .input('user_id', sql.Int, userId).query(`
          INSERT INTO rnlNotification (description, type, status, statusCode, user_id)
          VALUES (@description, @type, @status, @statusCode, @user_id)
        `);

      // console.log('added notification');
      await transaction.commit();

      // WhatsApp messaging logic with RM details
      await handleWhatsAppMessaging({
        leadRelationship,
        referralName,
        countryCode,
        mobileNo,
        referredBy,
        referredByMobile,
        referredByEmail,
        referredByCountryCode,
        email,
        sm_mobile,
        encryptedLeadId,
        userId,
        record,
        type,
        // Exact field names from frontend
        customerName,
        customerEmail,
        customerCountryCode,
        customerMobileNumber,
        customerFullPhoneNumber,
        // ✅ NEW: Pass RM details
        rmDetails,
      });

      res.status(200).send({ message: 'Lead Added Successfully', success: true });
    } else {
      res.status(404).send({ message: 'Error adding lead', success: false });
    }
  } catch (err) {
    if (transaction) {
      await transaction.rollback();
    }
    console.error('Error adding lead:', err.message);
    res.status(500).send(`Error connecting to database: ${err.message}`);
  }
};

// Updated function with RM messaging
const handleWhatsAppMessaging = async ({
  leadRelationship,
  referralName,
  // countryCode,
  mobileNo,
  referredBy,
  referredByMobile,
  referredByEmail,
  // referredByCountryCode,
  email,
  sm_mobile,
  encryptedLeadId,
  userId,
  record,
  type = 'customer',
  // Exact parameter names from frontend
  // customerName,
  customerEmail,
  customerCountryCode,
  customerMobileNumber,
  customerFullPhoneNumber,
  // ✅ NEW: RM details
  rmDetails,
}) => {
  // console.log('domain name', process.env.DOMAIN_NAME);

  const link = `https://${process.env.DOMAIN_NAME}/kycform/${encryptedLeadId}`;
  // const link = `http://localhost:5173/kycform/${encryptedLeadId}`;
  console.log(' hitting Link:-------------->', link);

  // console.log('🔍 Customer Details for WhatsApp (from frontend):', {
  //   customerName,
  //   customerEmail,
  //   customerCountryCode,
  //   customerMobileNumber,
  //   customerFullPhoneNumber,
  //   leadRelationship,
  // });

  // console.log('🔍 RM Details for WhatsApp:', rmDetails);

  const isUserRoleCustomer = type && ['customer', 'dbo', 'user'].includes(type?.toLowerCase());

  // 1. Send WhatsApp message to the lead
  if (leadRelationship?.toLowerCase() !== 'self') {
    const leadMobile = mobileNo;
    const leadWhatsAppBody = {
      leadName: referralName,
      LeadMobile: leadMobile,
      referredBy1: referredBy,
      link,
    };

    try {
      await messageToLeadWhatsAppMessage(leadWhatsAppBody);
      console.log(`✅ WhatsApp message sent to lead: ${leadMobile}`);
    } catch (error) {
      console.error('❌ Error sending WhatsApp message to lead:', error.message);
    }

    // 2. Send WhatsApp message to Sales Manager
    const smWhatsAppBody = {
      leadName: referralName,
      LeadMobile: sm_mobile,
      referredBy1: referredBy,
      link,
    };

    try {
      await messageToLeadWhatsAppMessage(smWhatsAppBody);
      console.log(`✅ WhatsApp message sent to SM: ${sm_mobile}`);
    } catch (error) {
      console.error('❌ Error sending WhatsApp message to SM:', error.message);
    }

    // 3. Send KYC email to lead
    try {
      await sendKycEmail({
        to: email,
        link,
        customer_name: referredBy,
      });
      console.log(`✅ KYC email sent to: ${email}`);
    } catch (error) {
      console.error('❌ Error sending KYC email to lead:', error.message);
    }

    // 4. Send WhatsApp message to customer
    const referrerWhatsAppBody = {
      name: referredBy,
      mobile: referredByMobile,
      referralName: referralName,
      referralMobileNumber: mobileNo,
      referralEmail: email,
      relationShip: leadRelationship,
    };
    // console.log('🔍 Referrer WhatsApp Body-------------->', referrerWhatsAppBody);

    try {
      await rnlLeadAddWhatsAppMessage(referrerWhatsAppBody);
      console.log(`✅ WhatsApp message sent to referrer: ${referredByMobile}`);
    } catch (error) {
      console.error('❌ Error sending WhatsApp message to referrer:', error.message);
    }

    // 5. Send email to customer
    try {
      await rnlLeadAddEmail({
        name: referredBy,
        destination: referredByEmail,
        referralName: referralName,
        referralMobileNumber: mobileNo,
        referralEmail: email,
        relationShip: leadRelationship,
      });
      console.log(`✅ Email sent to referrer: ${referredByEmail}`);
    } catch (error) {
      console.error('❌ Error sending email to referrer:', error.message);
    }

    // 6. Send WhatsApp message to SM about the referrer
    const smReferrerBody = {
      name: referredBy,
      mobile: sm_mobile,
      referralName: referralName,
      referralMobileNumber: mobileNo,
      referralEmail: email,
      relationShip: leadRelationship,
    };

    try {
      await rnlLeadAddWhatsAppMessage(smReferrerBody);
      console.log(`✅ WhatsApp message sent to SM about referrer: ${sm_mobile}`);
    } catch (error) {
      console.error('❌ Error sending WhatsApp message to SM about referrer:', error.message);
    }

    // 7. Send WhatsApp to customer ( brand embassador------------------------> )
    if (
      (customerFullPhoneNumber || (customerCountryCode && customerMobileNumber)) &&
      isUserRoleCustomer
    ) {
      // Handle different mobile number formats
      let customerMobile;

      if (customerFullPhoneNumber) {
        customerMobile = customerFullPhoneNumber.replace(/-/g, '');
      } else if (customerCountryCode && customerMobileNumber) {
        customerMobile = customerCountryCode + customerMobileNumber;
      }

      const customerWhatsAppBody = {
        leadName: referralName,
        LeadMobile: customerMobile,
        referredBy1: referredBy,
        link,
      };

      try {
        await messageToLeadWhatsAppMessage(customerWhatsAppBody);
        console.log(`✅ WhatsApp message sent to customer: ${customerMobile}`);
      } catch (error) {
        console.error('❌ Error sending WhatsApp message to customer:', error.message);
      }

      // 8. Send email to customer if email is provided
      if (customerEmail) {
        try {
          await sendKycEmail({
            to: email,
            link,
            customer_name: referredBy,
          });
          console.log(`✅ Email sent to customer: ${email}`);
        } catch (error) {
          console.error('❌ Error sending email to customer:', error.message);
        }
      }
    } else {
      console.log('failed to send WhatsApp message and email to the customer');
    }

    // ✅ NEW: 9. Send WhatsApp messages to RM (same messages as customer and lead)
    if (rmDetails && rmDetails.mobileNo && isUserRoleCustomer) {
      // Format RM mobile number
      let rmMobile = rmDetails.mobileNo;
      if (!rmMobile.startsWith('+')) {
        rmMobile = rmMobile.startsWith('91') ? '+' + rmMobile : '+91' + rmMobile;
      }

      const rmName = `${rmDetails.first_name} ${rmDetails.last_name}`.trim();

      // A. Send lead notification to RM (same as what we send to lead)
      const rmLeadWhatsAppBody = {
        leadName: referralName,
        LeadMobile: rmMobile,
        referredBy1: referredBy,
        link,
      };

      try {
        await messageToLeadWhatsAppMessage(rmLeadWhatsAppBody);
        console.log(`✅ WhatsApp lead notification sent to RM: ${rmMobile}`);
      } catch (error) {
        console.error('❌ Error sending WhatsApp lead notification to RM:', error.message);
      }

      // B. Send referrer notification to RM (same as what we send to customer/referrer)
      const rmReferrerWhatsAppBody = {
        name: rmName,
        mobile: rmMobile,
        referralName: referralName,
        referralMobileNumber: mobileNo,
        referralEmail: email,
        relationShip: leadRelationship,
      };

      try {
        await rnlLeadAddWhatsAppMessage(rmReferrerWhatsAppBody);
        console.log(`✅ WhatsApp referrer notification sent to RM: ${rmMobile}`);
      } catch (error) {
        console.error('❌ Error sending WhatsApp referrer notification to RM:', error.message);
      }

      // C. Send email to RM if email is provided
      if (rmDetails.email) {
        try {
          await rnlLeadAddEmail({
            name: rmName,
            destination: rmDetails.email,
            referralName: referralName,
            referralMobileNumber: mobileNo,
            referralEmail: email,
            relationShip: leadRelationship,
          });
          console.log(`✅ Email sent to RM: ${rmDetails.email}`);
        } catch (error) {
          console.error('❌ Error sending email to RM:', error.message);
        }
      }
    } else {
      console.log('⚠️ failed to send WhatsApp message and email to RM ,  Details:', rmDetails);
    }
  } else {
    // Handle self referral case
    try {
      await addLeadToSalesApp(userId, referralName, record);
      console.log(`✅ Self referral processed for user: ${userId}`);
    } catch (error) {
      console.error('❌ Error processing self referral:', error);
    }
    {
      /*country code is default set 91*/
    }
    // ✅ NEW: Send WhatsApp to RM even for self referrals
    if (rmDetails && rmDetails.mobileNo) {
      // Format RM mobile number
      let rmMobile = rmDetails.mobileNo;
      if (!rmMobile.startsWith('+')) {
        rmMobile = rmMobile.startsWith('91') ? '+' + rmMobile : '+91' + rmMobile;
      }

      const rmName = `${rmDetails.first_name} ${rmDetails.last_name}`.trim();

      // Send self-referral notification to RM
      const rmSelfReferralBody = {
        name: rmName,
        mobile: rmMobile,
        referralName: referralName,
        referralMobileNumber: mobileNo,
        referralEmail: email,
        relationShip: leadRelationship,
      };

      try {
        await rnlLeadAddWhatsAppMessage(rmSelfReferralBody);
        console.log(`✅ WhatsApp self-referral notification sent to RM: ${rmMobile}`);
      } catch (error) {
        console.error('❌ Error sending WhatsApp self-referral notification to RM:', error.message);
      }

      // Send email to RM for self-referral
      // if (rmDetails.email) {
      //   try {
      //     await sendKycEmail({
      //       to: rmDetails.email,
      //       link,
      //       customer_name: rmName,
      //     });
      //     console.log(`✅ Self-referral KYC email sent to RM: ${rmDetails.email}`);
      //   } catch (error) {
      //     console.error('❌ Error sending self-referral email to RM:', error.message);
      //   }
      // }
    }
  }
};

// export const resendKycMessage = async (req, res) => {
//   const { leadId } = req.body;

//   if (!leadId) {
//     return res.status(400).send({ message: 'leadId is required' });
//   }

//   let pool;
//   try {
//     pool = await connectToDatabase();

//     const result = await pool.request().input('leadId', sql.Int, leadId).query(`
//         SELECT id, name, email, mobile, sm_name, sm_relationship_table_id, referred_by, isKycDone
//         FROM leads
//         WHERE id = @leadId
//       `);

//     if (result.recordset.length === 0) {
//       return res.status(404).send({ message: 'Lead not found' });
//     }

//     const lead = result.recordset[0];

//     if (lead.isKycDone) {
//       return res.status(400).send({ message: 'KYC already completed for this lead' });
//     }

//     const encryptedLeadId = encryptData(lead.id.toString());
//     // const link = `https://${process.env.DOMAIN_NAME}/kycform/${encryptedLeadId}`;
//     const link = `http://localhost:5173/kycform/${encryptedLeadId}`;
//     const body = {
//       leadName: lead.name,
//       LeadMobile: lead.mobile,
//       referredBy1: lead.referred_by,
//       link,
//     };

//     try {
//       console.log('Resending WhatsApp KYC to:', lead.mobile);
//       await messageToLeadWhatsAppMessage(body);

//       console.log('Resending Email KYC to:', lead.email);
//       await sendKycEmail({
//         to: lead.email,
//         link,
//         customer_name: lead.referred_by,
//       });
//       console.log('KYC message and email resent successfully');
//       return res.status(200).send({ message: 'KYC message and email resent successfully' });
//     } catch (err) {
//       console.error('Error sending KYC message/email:', err.message);
//       return res
//         .status(500)
//         .send({ message: 'Failed to resend KYC communication', error: err.message });
//     }
//   } catch (err) {
//     console.error('DB Error:', err.message);
//     return res.status(500).send({ message: 'Server error', error: err.message });
//   }
// };

export const resendKycMessage = async (req, res) => {
  const { leadId } = req.body;

  if (!leadId) {
    return res.status(400).send({ message: 'leadId is required' });
  }

  let pool;
  try {
    pool = await connectToDatabase();

    const result = await pool.request().input('leadId', sql.Int, leadId).query(`
        SELECT id, name, email, mobile, sm_name, sm_relationship_table_id, referred_by, isKycDone
        FROM leads
        WHERE id = @leadId
      `);

    if (result.recordset.length === 0) {
      return res.status(404).send({ message: 'Lead not found' });
    }

    const lead = result.recordset[0];

    if (lead.isKycDone) {
      return res.status(400).send({ message: 'KYC already completed for this lead' });
    }

    const encryptedLeadId = encryptData(lead.id.toString());
    // const link = `https://${process.env.DOMAIN_NAME}/kycform/${encryptedLeadId}`;
    const link = `https://vjoneparivaar.com/kycform/${encryptedLeadId}`;
    console.log('link', link);
    const body = {
      leadName: lead.name,
      LeadMobile: lead.mobile,
      referredBy1: lead.referred_by,
      link,
    };

    try {
      await messageToLeadWhatsAppMessage(body);

      await sendKycEmail({
        to: lead.email,
        link,
        customer_name: lead.referred_by,
      });
      console.log('KYC message and email resent successfully');
      return res.status(200).send({ message: 'KYC message and email resent successfully' });
    } catch (err) {
      console.error('Error sending KYC message/email:', err.message);
      return res
        .status(500)
        .send({ message: 'Failed to resend KYC communication', error: err.message });
    }
  } catch (err) {
    console.error('DB Error:', err.message);
    return res.status(500).send({ message: 'Server error', error: err.message });
  }
};

const addLeadToSalesApp = async (userId, referralName, record) => {
  try {
    let userDetailsQuery;
    let employeeDetailsQuery;
    let pool = await connectToDatabase();
    // const tenant = record?.role === 'TENANT' ? true : false;
    let referrerType;
    // const requiredFieldsResponse = await validateRequiredFields(
    //   { userId, employeeId },
    //   ['userId', 'employeeId'],
    //   'Add lead to sales app',
    //   'addLeadToSalesApp'
    // );
    // if (!requiredFieldsResponse) {
    //   return console.log(requiredFieldsResponse);
    //   // return res.status(400).json(requiredFieldsResponse);
    // }

    if (record?.employee_id) {
      userDetailsQuery = await pool.request().input('rmId', sql.Int, record?.rm_id).query(`SELECT 
                          first_name AS rm_first_name,
                          last_name AS rm_last_name
                          FROM admin_users 
                          WHERE id = @rmId
                      `);

      employeeDetailsQuery = await pool
        .request()
        .input('employeeId', sql.VarChar(), record?.employee_id)
        .query(`select CONCAT(first_name , ' ',  last_name )  as employee_name,
                                                COALESCE( office_mobile_no, personal_mobile_no) as mobile_number
                                                FROM employee_details 
                                                WHERE employee_id = @employeeId
                                            `);
    } else if (userId) {
      userDetailsQuery = await pool.request().input('userId', sql.Int, userId).query(`SELECT 
                          c.name, 
                          c.rm_id, 
                          c.mobile,
                          c.role,
                          au.first_name AS rm_first_name,
                          au.last_name AS rm_last_name
                      FROM customers c
                      LEFT JOIN admin_users au 
                          ON c.rm_id = au.id
                      WHERE c.id = @userId;
                      `);
    } else {
      return console.log('userId or employeeId missing in addLeadToSalesApp function.');
    }

    let userDetails = userDetailsQuery.recordset[0];
    let employeeDetails = employeeDetailsQuery?.recordset[0];
    referrerType =
      record?.type == 'CUSTOMER'
        ? 'CUSTOMER'
        : record?.employee_id
          ? 'EMPLOYEE'
          : userDetails?.role?.toLowerCase() == 'tenant'
            ? 'TENANT'
            : 'CUSTOMER';

    referrerType =
      record?.type == 'CUSTOMER'
        ? 'CUSTOMER'
        : record?.employee_id
          ? 'EMPLOYEE'
          : userDetails?.role?.toLowerCase() == 'tenant'
            ? 'TENANT'
            : 'CUSTOMER';

    // console.log('referrerType', referrerType)
    // console.log('userDetails', userDetails);

    let unitDetailsQuery = await pool
      .request()
      .input('customerBookingUnitId', sql.Int, record.unit_id)
      .query(
        'SELECT unit_no, unit_type, project, wing FROM customer_bookings_units WHERE unit_id = @customerBookingUnitId'
      );
    let unitDetails = unitDetailsQuery.recordset[0];
    // console.log("unitDetails", unitDetails);

    let salesAppAddLeadResp;

    //get SM name through sm_id from smrealationShip Table

    const getSmName = await pool.request().input('sm_id', record.sm_relationship_table_id).query(`
   SELECT TOP (1) 
        psr.id,
        psr.project_id,
        psr.sm_name,
        psr.sm_id,
        psr.type,
        psr.created_at,
        p.project_name
    FROM [projectSalesManagerRelationship] psr
    LEFT JOIN [Project] p 
        ON p.project_id = psr.project_id
    WHERE psr.sm_id = @sm_id
    ORDER BY psr.created_at DESC;
    `);

    console.log('getSmName', getSmName.recordset[0]?.sm_name);

    let sm_name, leadStatus;
    if (getSmName.recordset.length > 0) {
      sm_name = getSmName.recordset[0].sm_name;
      leadStatus = 'Claimed';
    } else {
      sm_name = '';
      leadStatus = 'Unclaimed';
    }

    let leadSubType = record?.leadRelationship?.toLowerCase() === 'self' ? 'loyalty' : 'referral';
    const finalLeadReferrerName = record?.referred_by ?? userDetails?.name;
    const finalLeadReferrerMobile =
      record?.referredByMobile ??
      userDetails?.mobile.replace('+', ''); /*country code is default set 91*/

    let salesAppAddLeadBody = {
      leads: [
        {
          leadName: referralName,
          leadContact: record?.mobile.replace('+', ''),
          leadEmail: record?.email || 'N/A',
          project: record?.referred_projects,
          unitType: record?.unit_type,
          leadRelationship: record?.leadRelationship,
          native: 'Pune',
          nationality: 'India',
          profession: 'IT',
          note: 'Hello, This is test note',
          // Referral Details
          leadReferrerName: finalLeadReferrerName,
          leadReferrerUnitNo: unitDetails?.unit_no,
          // unitType: unitDetails.unit_type,
          leadReferrerProject: unitDetails?.project.split(',')[0],
          leadReferrerWing: unitDetails?.wing,
          custId: record?.user_id,
          relationshipManager: `${userDetails?.rm_first_name} ${userDetails?.rm_last_name}`,
          leadReferrerUnitType: unitDetails?.unit_type,
          leadStatus: leadStatus,
          salesManagerName: sm_name,
          leadReferrerMobile: finalLeadReferrerMobile,
          subType: leadSubType,
          brandambassador: employeeDetails?.employee_name || 'N/A', // Yet to be merged
          referrerType: referrerType || 'N/A',
        },
      ],
    };

    // console.log('salesAppAddLeadBody', salesAppAddLeadBody);

    //? Live
    salesAppAddLeadResp = await axios.post(
      `${process.env.SALES_APP_BASE_URL}/referral/addLead`,
      JSON.stringify(salesAppAddLeadBody),
      {
        httpsAgent: agent,
        headers: {
          'Content-Type': 'application/json',
        },
      }
    );

    if (salesAppAddLeadResp.data.success == true) {
      await pool
        .request()
        .input('salesAppLeadId', sql.VarChar, salesAppAddLeadResp?.data?.leadId[0])
        .input('salesAppLeadDisplayId', sql.VarChar, salesAppAddLeadResp?.data?.leadDisplayId[0])
        .input('leadId', sql.Int, record.id)
        .query(
          `UPDATE leads
       SET
          sales_app_lead_id = @salesAppLeadId,
          sales_app_lead_display_id = @salesAppLeadDisplayId
       WHERE
          id = @leadId`
        );
    }

    console.log('salesAppAddLeadResp', salesAppAddLeadResp?.data);
  } catch (error) {
    console.error('Error in addLeadToSalesApp:', error.message);
    throw error;
  }
};

async function getNextUser(project_id) {
  if (!project_id) {
    throw new Error('Project ID is required');
  }

  try {
    let pool = await connectToDatabase();
    let today = moment().format('YYYY-MM-DD');

    // Fetch project details to determine RERA type
    let projectQuery = await pool.request().input('project_id', sql.Int, project_id).query(`
              SELECT project_name,pre_rera_start_date, pre_rera_end_date
              FROM Project
              WHERE project_id = @project_id
          `);

    if (projectQuery.recordset.length === 0) {
      throw new Error('Project not found');
    }

    let { pre_rera_start_date, pre_rera_end_date } = projectQuery.recordset[0];
    console.log('projectQuery.recordset[0]', projectQuery.recordset[0]);
    let project_name = projectQuery.recordset[0].project_name;
    let userType = 'Post-RERA'; // Default to Post-RERA
    if (pre_rera_start_date && pre_rera_end_date) {
      userType = moment(today).isBetween(pre_rera_start_date, pre_rera_end_date, undefined, '[]')
        ? 'Pre-RERA'
        : 'Post-RERA';
    }

    // Fetch available sales managers of correct RERA type
    let usersQuery = await pool
      .request()
      .input('project_id', sql.Int, project_id)
      .input('user_type', sql.VarChar, userType).query(`
              SELECT sm_id, sm_mobile, sm_name FROM projectSalesManagerRelationship
              WHERE project_id = @project_id AND type = @user_type AND is_disabled=0
              ORDER BY id DESC
          `);

    let users = usersQuery.recordset.map((row) => row.sm_id);

    // console.log("getNextUser users", users);

    if (users.length === 0) {
      throw new Error(`No users found for project ID ${project_id} under type: ${userType}`);
    }

    // Get last assigned Sales Manager *of the same RERA type*
    let lastLeadQuery = await pool
      .request()
      .input('project_id', sql.Int, project_id)
      .input('project_name', project_name)
      .input('user_type', sql.VarChar, userType).query(`
              SELECT TOP 1 sm_relationship_table_id 
              FROM leads 
              WHERE referred_projects = @project_name 
              and sm_relationship_table_id is not null
              ORDER BY id DESC
          `);

    let lastAssignedUser = lastLeadQuery.recordset[0]?.sm_relationship_table_id ?? null;

    // Round-robin selection within correct type
    let nextUserIndex = 0;
    if (lastAssignedUser) {
      let lastIndex = users.indexOf(lastAssignedUser);
      if (lastIndex !== -1) {
        nextUserIndex = (lastIndex + 1) % users.length;
      }
    }

    let nextUser = users[nextUserIndex];
    const sm_data = usersQuery.recordset.find((sm) => sm.sm_id === nextUser);

    return {
      assigned_user: nextUser,
      user_type: userType,
      sm_mobile: sm_data.sm_mobile || 0,
      sm_name: sm_data.sm_name || 'NA',
    };
  } catch (err) {
    console.error('Error in getNextUser:', err);
    throw err;
  }
}

export const leadAddUnitBonusPointCredit = async (body, transaction = null) => {
  let pool;
  if (transaction) {
    console.log('Using existing transaction for leadAddUnitBonusPointCredit');
    pool = transaction;
  } else {
    console.log('Creating new pool connection for leadAddUnitBonusPointCredit');
    pool = await connectToDatabase();
  }
  try {
    const { customerId, leadId, leadRelationship, unitTypeBonusAmount = null } = body;

    // Validate input
    if (!customerId || !leadId || !leadRelationship) {
      return {
        success: false,
        message: 'Customer ID, Lead ID and Lead Relationship are required.',
      };
    }

    if (leadRelationship?.toLowerCase() === 'self') {
      console.log(
        `Failed to credit points because the lead relationship is self. Customer ID: ${customerId} and lead ID: ${leadId}`
      );
      return {
        success: false,
        reason: 'Self referral',
        message: `Failed to credit points because the lead relationship is self. Customer ID: ${customerId} and lead ID: ${leadId}`,
      };
    }

    let unitId;
    const leadUnitIdResult = await pool
      .request()
      .input('leadId', sql.Int, Number(leadId))
      .query(`select * from leads where id = @leadId`);
    if (leadUnitIdResult?.recordset?.length > 0) {
      unitId = leadUnitIdResult?.recordset[0]?.unit_id;
    } else {
      console.log(
        `failed to get unit_id of lead: ${leadId} and Customer ${customerId} at leadAddUnitBonusPointCredit`
      );
      return {
        success: false,
        message: `failed to get unit_id of lead: ${leadId} and Customer ${customerId} at leadAddUnitBonusPointCredit`,
      };
    }

    const blacklistCheck = await checkRewardBlacklist({
      pool,
      customerId,
      rewardType: 'unit_bonus',
      unitId,
    });

    if (!blacklistCheck.success) {
      return blacklistCheck;
    }

    if (blacklistCheck?.isBlacklisted) {
      logger.error(`Customer ${customerId} is blacklisted for reward_type: unit_bonus`);

      await logGlobalEvent({
        application: 'RNL',
        event_type: 'BLACKLIST_BLOCK',
        entity_type: 'customers',
        entity_id: customerId,
        action: 'Blocked due to blacklist',
        request_data: { rewardType: 'unit_bonus', leadId, customerId },
        status_code: 403,
        severity: 'WARN',
        source: 'SERVICE',
      });

      return {
        success: false,
        message: `Customer ${customerId} is blacklisted for reward_type: unit_bonus`,
      };
    }

    const leadAlreadyExistsCheckresult = await pool.request().input('leadId', sql.Int, leadId)
      .query(`
        SELECT COUNT(*) AS Count
        FROM [points_history]
        WHERE LeadID = @leadId;
      `);

    if (leadAlreadyExistsCheckresult.recordset[0].Count > 0) {
      console.log(`Reward for LeadID ${leadId} already exists`);
      return `Reward for LeadID ${leadId} already exists`;
    }

    // Fetch Lead Count for the Customer
    const getLeadCountByCustomerId = await pool.request().input('customerId', sql.Int, customerId)
      .query(`
        SELECT COUNT(*) AS LeadCount
        FROM [leads]
        WHERE user_id = @customerId 
        AND (isKycDone = 1) 
        AND is_manual IN (0, 2)
        AND leadRelationship <> 'Self';
      `);

    const leadCount = getLeadCountByCustomerId.recordset[0]?.LeadCount || 0;
    console.log(`Lead count for customer ID ${customerId}:`, leadCount);

    // Initialize variables for points calculation
    let percentage = 0;
    let pointsToCredit = 0;

    // Proceed only if the lead count is within the allowed limit
    if (leadCount <= 5) {
      const leadCountPercentageMap = { 1: 10, 2: 15, 3: 20, 4: 25, 5: 30 };
      const rewardSubTypeMap = {
        1: 'unit_bonus_one',
        2: 'unit_bonus_two',
        3: 'unit_bonus_three',
        4: 'unit_bonus_four',
        5: 'unit_bonus_five',
      };

      percentage = leadCountPercentageMap[leadCount];
      const Sub_reward_type = rewardSubTypeMap[leadCount];

      //get the sum of all unit type of a customer
      let totalAmount = unitTypeBonusAmount;
      if (totalAmount === null || totalAmount === undefined) {
        const getAllAmountToCalculatePercentage = await pool
          .request()
          .input('customerId', sql.Int, customerId)
          .query(
            ` SELECT [unit_type_bonus_amount] AS totalAmount  FROM [customers]  WHERE id = @customerId `
          );
        totalAmount = getAllAmountToCalculatePercentage.recordset[0]?.totalAmount || 0;
      }

      if (totalAmount === 0) {
        console.log(`No unit type bonus amount found for Customer ID ${customerId}`);
        return {
          success: false,
          message: 'No unit type bonus amount found for this customer.',
        };
      }
      // Replace with actual logic to fetch the sum
      // const DummySum = 100;

      console.log('totalAmount: ', totalAmount);
      console.log('percentage: ', percentage);
      pointsToCredit = (totalAmount * percentage) / 100;

      console.log(`Points to Credit for Customer ID ${customerId}:`, pointsToCredit);

      // Insert points into points_history
      try {
        await pool
          .request()
          .input('user_id', sql.Int, customerId)
          .input('points', sql.Decimal, pointsToCredit)
          .input('type', sql.VarChar, 'credit')
          .input('reward_type', sql.VarChar, 'unit_bonus')
          .input('transaction_date', sql.DateTime, new Date())
          .input('status', sql.VarChar, 'approved')
          .input('LeadID', sql.Int, leadId)
          .input('Sub_reward_type', sql.VarChar, Sub_reward_type).query(`
            INSERT INTO [points_history] 
            (user_id, points, [type], reward_type, transaction_date, [status], LeadID, Sub_reward_type)
            VALUES 
            (@user_id, @points, @type, @reward_type, @transaction_date, @status, @LeadID, @Sub_reward_type)
          `);

        console.log(`Points successfully credited to points_history for Customer ID ${customerId}`);
        return {
          success: true,
          message: 'Points credited successfully.',
          pointsCredited: pointsToCredit,
        };
      } catch (error) {
        console.error('Error inserting points into points_history:', error.message);
        return {
          success: false,
          message: 'Failed to credit points. Please try again later.',
          error: error.message,
        };
      }
    } else {
      console.log(
        `No points credited. Lead count for Customer ID ${customerId} exceeds the limit.`
      );
      return {
        success: true,
        message: 'Lead count exceeds the allowed limit for point credits.',
      };
    }
  } catch (error) {
    console.error('Error in leadAddUnitBonusPointCredit function:', error.message);
    return {
      success: false,
      message: 'An unexpected error occurred.',
      error: error.message,
    };
  }
};

// leadAddUnitBonusPointCredit({customerId:23779, leadId:128})

export { getNextUser, handleWhatsAppMessaging, addLeadToSalesApp };
