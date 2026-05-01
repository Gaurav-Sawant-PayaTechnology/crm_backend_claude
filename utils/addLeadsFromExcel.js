import ExcelJS from 'exceljs';
import connectToDatabase from '../db/dbConfig.js';
import sql from 'mssql';
import { validateMobile } from './dataValidations.js';
import { updateLeadStatusByCron } from '../cron/updateStatusByApiSalesApp.js';
import { verifyAgreementDoneFromFarvision } from '../cron/verifyAgreementDoneAtFarvision.js';
import { calculateUnitBonusSum } from '../controllers/customerControllers/walletController.js';
import { leadAddUnitBonusPointCredit } from '../controllers/customerControllers/leadsController.js';
import winston from 'winston';
import { getProjectUnitConfigKey, validateRequiredFields } from './utils.js';
import { logGlobalEvent } from '../controllers/LogController/logController.js';
import bcrypt from 'bcrypt';
import path from 'path';
import fs from 'fs';

// Configure Winston logger
const logger = winston.createLogger({
  level: 'info',
  format: winston.format.combine(winston.format.timestamp(), winston.format.json()),
  transports: [
    // new winston.transports.Console(),
    new winston.transports.File({ filename: 'lead_agreement_done_points.log' }),
  ],
});

const addPoints = async (
  rm_id,
  user_id,
  customer_bookings_units_id = null,
  points = 5000,
  rewardType = 'bonus',
  transaction
) => {
  try {
    // Fetch RM details
    const rmQuery = await transaction
      .request()
      .input('rm_id', sql.Int, rm_id)
      .query(`SELECT first_name, last_name, email FROM admin_users WHERE id = @rm_id`);

    if (rmQuery.recordset.length === 0) {
      throw new Error(`RM with ID ${rm_id} not found.`);
    }

    const rmDetails = rmQuery.recordset[0];

    // Check if entry already exists
    let checkResult = await transaction
      .request()
      .input('user_id', user_id)
      .input('reward_type', rewardType)
      .query(
        'SELECT 1 FROM points_history WHERE user_id = @user_id AND reward_type = @reward_type'
      );
    // console.log("checkResult", checkResult.recordset);
    if (checkResult.recordset.length > 0) {
      // Entry already exists
      console.error(
        `Entry with the same user_id:${user_id} and reward_type:${rewardType} already exists`
      );
    } else {
      let result = await transaction
        .request()
        .input('user_id', sql.Int, user_id)
        .input('lead_allotment_relation_id', 0)
        .input('points', sql.BigInt, points)
        .input('type', sql.VarChar, 'credit')
        .input('customer_booking_unit_id', customer_bookings_units_id)
        .input('reward_type', 'bonus')
        .input('status', 'approved')
        .query(
          `INSERT INTO points_history 
        (user_id, type, points, customer_booking_unit_id, reward_type, transaction_date, status, lead_allotment_relation_id) 
        VALUES 
        (@user_id, @type, @points, @customer_booking_unit_id, @reward_type, GETDATE(),  @status, @lead_allotment_relation_id)`
        );
      if (!result) {
        throw new Error('Error adding points');
      }

      let approve_customer;
      // Set rm_id and rm_display_name (concatenation of first and last name)
      const rm_display_name = `${rmDetails.first_name} ${rmDetails.last_name}`;

      const getUnitSumAmount = await calculateUnitBonusSum(user_id);

      // console.log("user_id:", user_id);
      // console.log("rm_id:", rm_id);
      // console.log("rm_display_name:", rm_display_name);

      approve_customer = await transaction
        .request()
        .input('user_id', user_id)
        .input('rm_id', rm_id)
        .input('rm_display_name', rm_display_name)
        .input('unit_type_bonus_amount', getUnitSumAmount)
        .query(
          'UPDATE customers SET is_verified = 1, rm_id = @rm_id, rm_display_name = @rm_display_name, unit_type_bonus_amount = @unit_type_bonus_amount WHERE id = @user_id'
        );

      if (approve_customer.rowsAffected[0] == 0) {
        throw new Error('Error occurred while approving customer');
      }

      // const getExistingCutomerLead = await transaction
      //   .request()
      //   .input("user_id", user_id)
      //   .query(`SELECT [sales_app_lead_display_id] FROM leads WHERE user_id = @user_id`);

      // // const numberOfLeads = getExistingCutomerLead.recordset.length;
      // // console.log("numberOfLeads   ----->", numberOfLeads);
      // const allLeads = getExistingCutomerLead.recordset;

      // // console.log("all Leads For This Cutomer :", allLeads);
      // // Iterate through each lead and update `rm_id`
      // for (const lead of allLeads) {
      //   // console.log("lead----->", lead);
      //   const sales_app_lead_display_id = lead.sales_app_lead_display_id;

      //   try {
      //     const UpdateRMForThisLead = await transaction.request().input("rm_id", rm_id).input("sales_app_lead_display_id", sales_app_lead_display_id)
      //       .query(`
      //   UPDATE leads
      //   SET rm_id = @rm_id
      //   WHERE sales_app_lead_display_id = @sales_app_lead_display_id
      //   `);
      //     console.log(`Successfully Added Rm id in RNl to lead: ${sales_app_lead_display_id}`);

      //     const cuid = formatId(sales_app_lead_display_id);
      //     const relationshipManagerName = rm_display_name;
      //     // console.log("relationshipManagerName", relationshipManagerName);
      //     // console.log("cuid", cuid);
      //     const body = { cuid, relationshipManagerName };
      //     const httpsAgent = new https.Agent({ rejectUnauthorized: false });
      //     const response = await axios.post(`${process.env.SALES_APP_BASE_URL}/referral/updateRelationshipManagerName`, body, { httpsAgent });
      //     // console.log("Response----->", response.data);
      //   } catch (err) {
      //     console.error(`Failed to update lead with ID: ${sales_app_lead_display_id}`, err);
      //   }
      // }

      console.log(`Successfully added ${points} points to user ID: ${user_id}`);
    }
  } catch (error) {
    // if (transaction) {
    //   await transaction.rollback();
    // }
    console.error('Error adding points:', error.message);
    throw error;
  }
};

export const addLeadtoRnl = async (leadData, isManual = 1) => {
  const {
    referralName,
    email,
    mobileNo,
    unitId,
    user_id,
    referredBy,
    projectName,
    apartmentPreference,
    status,
    sales_app_lead_id,
    booking_id,
    sales_app_lead_display_id,
    rm_id,
    leadRelationship,
    leadPan,
    smName,
    smId,
  } = leadData;

  let projectNameString = Array.isArray(projectName) ? projectName.join(', ') : projectName;
  let finalLeadRelationship = leadRelationship || 'Friend';

  let pool;
  let transaction;
  try {
    pool = await connectToDatabase();
    transaction = new sql.Transaction(pool);
    await transaction.begin();

    // if (!validateEmail(email)) {
    //   throw new Error('Invalid email address');
    // }
    if (!validateMobile(mobileNo)) {
      throw new Error('Invalid mobile number');
    }
    if (!sales_app_lead_id) {
      throw new Error('sales_app_lead_id not found');
    }
    if (!rm_id) {
      throw new Error('RM ID not found');
    }
    // Check if a lead with the same sales_app_lead_id already exists
    const existingLeadQuery = await transaction
      .request()
      .input('sales_app_lead_id', sql.NVarChar, sales_app_lead_id)
      .query(`SELECT id FROM leads WHERE sales_app_lead_id = @sales_app_lead_id`);

    if (existingLeadQuery.recordset.length > 0) {
      throw new Error(`Lead with sales_app_lead_id: ${sales_app_lead_id} already exists.`);
    }

    // Fetch the first unitId if not provided
    let finalUnitId = unitId;
    if (!finalUnitId) {
      const unitQuery = await transaction
        .request()
        .input('user_id', sql.Int, user_id)
        .query(
          `SELECT TOP 1 unit_id FROM customer_bookings_units WHERE customer_id = @user_id ORDER BY id ASC`
        );
      if (unitQuery.recordset.length > 0) {
        finalUnitId = unitQuery.recordset[0].unit_id;
      } else {
        throw new Error(`No units found for user_id: ${user_id}`);
      }
    }

    let insertLead = await transaction
      .request()
      .input('name', sql.NVarChar, referralName)
      .input('email', sql.NVarChar, email || '')
      .input('mobile', sql.NVarChar, mobileNo.toString())
      .input('unit_type', sql.NVarChar, apartmentPreference)
      .input('referredBy', sql.VarChar, referredBy)
      .input('user_id', sql.Int, user_id)
      .input('unitId', sql.Int, finalUnitId)
      .input('status', sql.VarChar, status)
      .input('referred_projects', sql.VarChar, projectNameString)
      .input('sales_app_lead_id', sql.VarChar, sales_app_lead_id)
      .input('booking_id', sql.BigInt, booking_id || null)
      .input('rm_id', sql.BigInt, rm_id)
      .input('sales_app_lead_display_id', sql.BigInt, sales_app_lead_display_id)
      .input('isKycDone', sql.Bit, 1)
      .input('lead_name_asper_pan', sql.VarChar, referralName)
      .input('leadRelationship', sql.VarChar, finalLeadRelationship)
      .input('is_manual', sql.Int, isManual)
      .input('leadPan', sql.VarChar, leadPan || null)
      .input('smName', sql.VarChar, smName)
      .input('smId', sql.VarChar, smId)
      .query(
        `INSERT INTO leads (name, email, mobile, unit_type, referred_by, user_id, unit_id, status, referred_projects, sales_app_lead_id, booking_id, rm_id, sales_app_lead_display_id, isKycDone, lead_name_asper_pan, leadRelationship, is_manual, lead_pan, sm_name, sm_relationship_table_id) 
          OUTPUT inserted.*
          VALUES (@name, @email, @mobile, @unit_type, @referredBy, @user_id, @unitId, @status, @referred_projects, @sales_app_lead_id, @booking_id, @rm_id, @sales_app_lead_display_id, @isKycDone, @lead_name_asper_pan, @leadRelationship, @is_manual, @leadPan, @smName, @smId)`
      );

    const insertedLeadData = insertLead?.recordset[0];

    if (insertLead.rowsAffected[0] == 1) {
      await addPoints(rm_id, user_id, null, 5000, 'bonus', transaction);
      await transaction.commit();
      return {
        message: 'Lead Added SuccessFully',
        success: true,
        lead: insertedLeadData,
      };
    } else {
      throw new Error('Error inserting lead');
    }
  } catch (err) {
    await transaction.rollback();
    throw new Error(err.message);
  }
};

export const addLeadsFromExcel = async (filePath) => {
  if (!filePath) {
    console.error('File path is required.');
    return;
  }

  try {
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.readFile(filePath); // Read the Excel file

    const worksheet = workbook.getWorksheet(1); // Get the first worksheet
    if (!worksheet) {
      console.error('Worksheet not found in the Excel file.');
      return;
    }

    // Parse rows from the worksheet
    const rows = [];
    worksheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
      if (rowNumber > 1) {
        // Skip the header row
        const rowData = {
          referralName: row.getCell(2).value,
          mobileNo: row.getCell(3).value,
          email: row.getCell(4).value,
          user_id: row.getCell(5).value,
          unitId: row.getCell(6).value,
          proeject_id: row.getCell(8).value,
          apartmentPreference: row.getCell(9).value,
          location: row.getCell(10).value,
          budget: row.getCell(11).value,
          referredBy: row.getCell(12).value,
          status: row.getCell(13).value,
          sales_app_lead_id: row.getCell(14).value,
          booking_id: row.getCell(15).value,
          rm_id: row.getCell(17).value,
          sales_app_lead_display_id: row.getCell(18).value,
          projectName: row.getCell(19).value,
          leadRelationship: row.getCell(23).value,
          leadPan: row.getCell(25).value,
          smName: row.getCell(26).value,
          smId: row.getCell(27).value,
        };
        rows.push(rowData);
      }
    });

    if (!rows.length) {
      console.error('No data found in the Excel file.');
      return;
    }

    // Add leads from the parsed rows
    const results = [];
    for (const row of rows) {
      try {
        // console.log("row:  ", row);
        await addLeadtoRnl(row);
        console.log(`Successfully added lead: ${row.referralName}`);
        results.push({ row: row.referralName, status: 'success' });
      } catch (error) {
        console.error(`Error adding lead: ${row.referralName}`, error.message);
        results.push({
          row: row.referralName,
          status: 'failure',
          error: error.message,
        });
        // throw error;
      }
    }

    //? Call cron APIs
    try {
      console.log('Updating lead statuses via cron...');
      await updateLeadStatusByCron();
      await verifyAgreementDoneFromFarvision();
      console.log('Lead statuses updated successfully.');
    } catch (cronError) {
      console.error('Error in cron jobs:', cronError.message);
    }

    console.log('Lead processing completed.', results);
  } catch (error) {
    console.error('Error processing Excel file:', error.message);
  }
};

// Is Manual 2
// export const addLeadsFromExcelWithUnitBonus = async (filePath) => {
//   if (!filePath) {
//     console.error('File path is required.');
//     return;
//   }
//   let pool;

//   try {
//     pool = await connectToDatabase();
//     const workbook = new ExcelJS.Workbook();
//     await workbook.xlsx.readFile(filePath); // Read the Excel file

//     const worksheet = workbook.getWorksheet(1); // Get the first worksheet
//     if (!worksheet) {
//       console.error('Worksheet not found in the Excel file.');
//       return;
//     }

//     // Parse rows from the worksheet
//     const rows = [];
//     worksheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
//       if (rowNumber > 1) {
//         // Skip the header row
//         const rowData = {
//           referralName: row.getCell(2).value,
//           mobileNo: row.getCell(3).value,
//           email: row.getCell(4).value,
//           user_id: row.getCell(5).value,
//           unitId: row.getCell(6).value,
//           apartmentPreference: row.getCell(7).value,
//           location: row.getCell(8).value,
//           budget: row.getCell(9).value,
//           referredBy: row.getCell(10).value,
//           status: row.getCell(11).value,
//           sales_app_lead_id: row.getCell(12).value,
//           rm_id: row.getCell(13).value,
//           booking_id: row.getCell(14).value,
//           sales_app_lead_display_id: row.getCell(16).value,
//           projectName: row.getCell(17).value,
//           leadPan: row.getCell(19).value,
//           leadRelationship: row.getCell(21).value,
//           isManual: row.getCell(22).value,
//           smName: row.getCell(23).value,
//           smId: row.getCell(24).value,
//           type: row.getCell(25).value,
//           employeeId: row.getCell(26).value,
//         };
//         rows.push(rowData);
//       }
//     });

//     if (!rows.length) {
//       console.error('No data found in the Excel file.');
//       return;
//     }

//     // Add leads from the parsed rows
//     const results = [];
//     for (const row of rows) {
//       try {
//         if (!row.user_id) {
//           console.log(`user_id not present. Skipping...`);
//           results.push({
//             row: row.referralName,
//             status: 'skipped',
//             reason: 'User Id not present',
//           });
//           continue;
//         }
//         // Check if a lead with the same sales_app_lead_id already exists
//         const existingLeadQuery = await pool
//           .request()
//           .input('sales_app_lead_id', sql.NVarChar, row.sales_app_lead_id)
//           .query(`SELECT id FROM leads WHERE sales_app_lead_id = @sales_app_lead_id`);

//         if (existingLeadQuery.recordset.length > 0) {
//           console.log(
//             `Lead with sales_app_lead_id: ${row.sales_app_lead_id} already exists. Skipping...`
//           );
//           results.push({
//             row: row.referralName,
//             status: 'skipped',
//             reason: 'Lead already exists',
//           });
//           continue;
//         }

//         // Add lead to RNL
//         let checkIsManual = row.isManual ? row.isManual : 0;
//         const leadData = await addLeadtoRnl(row, checkIsManual);
//         console.log(`Successfully added lead: ${row.referralName}`);

//         // Check if reward is already added
//         const rewardCheckQuery = await pool
//           .request()
//           .input('user_id', sql.Int, row.user_id)
//           .input('reward_type', sql.VarChar, 'bonus')
//           .query(
//             'SELECT 1 FROM points_history WHERE user_id = @user_id AND reward_type = @reward_type'
//           );

//         if (rewardCheckQuery.recordset.length > 0) {
//           console.log(`Reward for user_id: ${row.user_id} already exists. Skipping reward...`);
//         } else {
//           await addPoints(row.rm_id, row.user_id, null, 5000, 'bonus', pool);
//         }

//         if (row?.leadRelationship?.toLowerCase() !== 'self') {
//           // Add unit bonus points
//           await leadAddUnitBonusPointCredit({
//             customerId: row.user_id,
//             leadId: leadData.lead.id,
//           });
//         }

//         // Call cron to update lead statuses and allotments
//         try {
//           console.log(`Updating lead statuses via cron...`);
//           await updateLeadStatusByCron(row.sales_app_lead_id);
//           console.log(`Lead statuses updated successfully.`);
//         } catch (cronError) {
//           console.error('Error in cron jobs:', { error: cronError.message });
//           throw new Error('Failed to update lead statuses via cron.');
//         }

//         // Call cron to update lead statuses and allotments
//         try {
//           console.log(`Verifying agreement done...`);
//           // await verifyAgreementDoneFromFarvision();
//           console.log(`Verifying agreement done successfully.`);
//         } catch (cronError) {
//           console.error('Error in Verifying agreement done:', { error: cronError.message });
//           throw new Error('Failed to Verifying agreement done.');
//         }

//         results.push({ row: row.referralName, status: 'success' });
//       } catch (error) {
//         console.error(`Error adding lead: ${row.referralName}`, error.message);
//         results.push({
//           row: row.referralName,
//           status: 'failure',
//           error: error.message,
//         });
//       }
//     }

//     // // Call cron APIs
//     // try {
//     //   console.log('Updating lead statuses via cron...');
//     //   await updateLeadStatusByCron();
//     //   await verifyAgreementDoneFromFarvision();
//     //   console.log('Lead statuses updated successfully.');
//     // } catch (cronError) {
//     //   console.error('Error in cron jobs:', cronError.message);
//     // }

//     console.log('Lead processing completed.', results);
//   } catch (error) {
//     console.error('Error processing Excel file:', error.message);
//   }
// };

export const addLeadsFromExcelWithUnitBonus = async (req, res) => {
  const startTime = Date.now();

  const { password, userId, userRole } = req.body || {};
  const file = req.file;

  const hardcodedHash = process.env.LOCAL_FUNCTION_PASSWORD;

  const requiredFieldsCheck = await validateRequiredFields(
    { password, file, userId, userRole },
    ['password', 'file', 'userId', 'userRole'],
    'Excel Lead Upload with Unit Bonus',
    'addLeadsFromExcelWithUnitBonus',
    logger
  );

  if (!requiredFieldsCheck?.success) {
    return res.status(400).json({ success: false, message: requiredFieldsCheck?.message });
  }

  const isPasswordValid = await bcrypt.compare(password, hardcodedHash);
  if (!isPasswordValid) {
    return res.status(401).json({
      success: false,
      message: 'Invalid password. Unauthorized access.',
    });
  }

  let pool;
  let transaction;
  let adminUserId = userId;
  let adminUserRole = userRole;
  let worksheet = null;
  const results = [];
  try {
    pool = await connectToDatabase();
    transaction = new sql.Transaction(pool);
    await transaction.begin();

    const workbook = new ExcelJS.Workbook();
    // await workbook.xlsx.readFile(file); // Read the Excel file

    // ✅ FIX: Convert to standard Buffer before loading
    await workbook.xlsx.load(Buffer.from(file.buffer));

    worksheet = workbook.getWorksheet(1); // Get the first worksheet
    if (!worksheet) {
      console.error('Worksheet not found in the Excel file.');
      return res
        .status(401)
        .json({ success: false, message: 'Worksheet not found in the Excel file.' });
    }

    // HEADER VALIDATION
    const expectedHeaders = [
      'id',
      'name',
      'mobile',
      'email',
      'user_id',
      'unit_id',
      'unit_type',
      'location',
      'budget',
      'referred_by',
      'status',
      'sales_app_lead_id',
      'rm_id',
      'booking_id',
      'agreement_id',
      'sales_app_lead_display_id',
      'referred_projects',
      'IsKycDone',
      'lead_pan',
      'lead_name_asper_pan',
      'leadRelationship',
      'is_manual',
      'SM Name',
      'SM ID',
      'type',
      'employee id',
    ];

    const firstRow = worksheet.getRow(1);
    const excelHeaders = firstRow.values.slice(1).map((h) => (h + '').trim());

    const isHeaderValid =
      excelHeaders.length === expectedHeaders.length &&
      excelHeaders.every((h, i) => h === expectedHeaders[i]);

    if (!isHeaderValid) {
      logger.error('Invalid Excel Format. Headers do not match.');
      console.error('Invalid Excel Format. Headers do not match.');
      console.log('Received headers:', excelHeaders);
      console.log('Expected headers:', expectedHeaders);

      return res.status(401).json({
        success: false,
        message: 'Invalid Excel Format. Please upload valid file.',
        expectedHeader: expectedHeaders,
        // receivedHeader: excelHeaders,
      });
    }

    // Parse rows from the worksheet
    const rows = [];
    worksheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
      if (rowNumber > 1) {
        // Skip the header row
        const rowData = {
          referralName: row.getCell(2).value,
          mobileNo: row.getCell(3).value,
          email: row.getCell(4).value,
          user_id: row.getCell(5).value,
          unitId: row.getCell(6).value,
          apartmentPreference: row.getCell(7).value,
          location: row.getCell(8).value,
          budget: row.getCell(9).value,
          referredBy: row.getCell(10).value,
          status: row.getCell(11).value,
          sales_app_lead_id: row.getCell(12).value,
          rm_id: row.getCell(13).value,
          booking_id: row.getCell(14).value,
          sales_app_lead_display_id: row.getCell(16).value,
          projectName: row.getCell(17).value,
          leadPan: row.getCell(19).value,
          leadRelationship: row.getCell(21).value,
          isManual: row.getCell(22).value,
          smName: row.getCell(23).value,
          smId: row.getCell(24).value,
          type: row.getCell(25).value,
          employeeId: row.getCell(26).value,
        };
        rows.push(rowData);
      }
    });

    if (!rows.length) {
      console.error('No data found in the Excel file.');
      return res.status(401).json({ success: false, message: 'No data found in the Excel file.' });
    }

    // Add leads from the parsed rows
    for (const row of rows) {
      try {
        if (!row.user_id) {
          console.log(`user_id not present. Skipping...`);
          results.push({
            row: row.referralName,
            status: 'skipped',
            reason: 'User Id not present',
          });
          continue;
        }
        // Check if a lead with the same sales_app_lead_id already exists
        const existingLeadQuery = await pool
          .request()
          .input('sales_app_lead_id', sql.NVarChar, row.sales_app_lead_id)
          .query(`SELECT id FROM leads WHERE sales_app_lead_id = @sales_app_lead_id`);

        if (existingLeadQuery.recordset.length > 0) {
          console.log(
            `Lead with sales_app_lead_id: ${row.sales_app_lead_id} already exists. Skipping...`
          );
          results.push({
            row: row.referralName,
            status: 'skipped',
            reason: 'Lead already exists',
          });
          continue;
        }

        // Add lead to RNL
        let checkIsManual = row.isManual ? row.isManual : 0;
        const leadData = await addLeadtoRnl(row, checkIsManual);
        console.log(`Successfully added lead: ${row.referralName}`);

        // Check if reward is already added
        const rewardCheckQuery = await pool
          .request()
          .input('user_id', sql.Int, row.user_id)
          .input('reward_type', sql.VarChar, 'bonus')
          .query(
            'SELECT 1 FROM points_history WHERE user_id = @user_id AND reward_type = @reward_type'
          );

        if (rewardCheckQuery.recordset.length > 0) {
          console.log(`Reward for user_id: ${row.user_id} already exists. Skipping reward...`);
        } else {
          await addPoints(row.rm_id, row.user_id, null, 5000, 'bonus', pool);
        }

        if (row?.leadRelationship?.toLowerCase() !== 'self') {
          // Add unit bonus points
          await leadAddUnitBonusPointCredit({
            customerId: row.user_id,
            leadId: leadData.lead.id,
            leadRelationship: leadData?.leadRelationship,
          });
        }

        // Call cron to update lead statuses and allotments
        try {
          console.log(`Updating lead statuses via cron...`);
          await updateLeadStatusByCron(row.sales_app_lead_id);
          console.log(`Lead statuses updated successfully.`);
        } catch (cronError) {
          console.error('Error in cron jobs:', { error: cronError.message });
          throw new Error('Failed to update lead statuses via cron.');
        }

        // Call cron to update lead statuses and allotments
        try {
          console.log(`Verifying agreement done...`);
          // await verifyAgreementDoneFromFarvision();
          console.log(`Verifying agreement done successfully.`);
        } catch (cronError) {
          console.error('Error in Verifying agreement done:', { error: cronError.message });
          throw new Error('Failed to Verifying agreement done.');
        }

        results.push({ row: row.referralName, status: 'success' });
      } catch (error) {
        console.error(`Error adding lead: ${row.referralName}`, error.message);
        results.push({
          row: row.referralName,
          status: 'failure',
          error: error.message,
        });

        // Log individual failure
        await logGlobalEvent({
          application: 'leadService',
          environment: process.env.NODE_ENV || 'development',
          correlation_id: null,
          user_id: adminUserId,
          user_role: adminUserRole,
          event_type: 'LEAD_UPLOAD',
          entity_type: 'leads',
          action: 'ADD_LEADS_FROM_EXCEL',
          request_data: JSON.stringify(row),
          response_data: JSON.stringify({ error: error.message }),
          status_code: 500,
          duration_ms: Date.now() - startTime,
          remarks: 'Lead failed during Excel import',
          severity: 'ERROR',
          changed_by: 'system',
        });
      }
    }
    await transaction.commit();

    // 🟢 Log success
    await logGlobalEvent({
      application: 'leadService',
      environment: process.env.NODE_ENV || 'development',
      correlation_id: null,
      user_id: adminUserId,
      user_role: adminUserRole,
      event_type: 'LEAD_UPLOAD',
      entity_type: 'leads',
      action: 'ADD_LEADS_FROM_EXCEL',
      request_data: JSON.stringify(rows),
      response_data: JSON.stringify(results),
      status_code: 200,
      duration_ms: Date.now() - startTime,
      remarks: 'Leads added successfully from Excel',
      severity: 'INFO',
      changed_by: 'system',
    });

    return res.status(200).json({
      success: true,
      message: 'Lead processing completed.',
      results,
    });
  } catch (error) {
    if (transaction) await transaction.rollback();
    console.error('Error processing Excel file:', error.message);

    await logGlobalEvent({
      application: 'leadService',
      environment: process.env.NODE_ENV || 'development',
      correlation_id: null,
      user_id: adminUserId,
      user_role: adminUserRole,
      event_type: 'LEAD_UPLOAD',
      entity_type: 'leads',
      action: 'ADD_LEADS_FROM_EXCEL',
      request_data: JSON.stringify(worksheet),
      response_data: JSON.stringify({ error: error.message }),
      status_code: 500,
      duration_ms: Date.now() - startTime,
      error_message: error.message,
      remarks: 'Excel lead upload failed',
      severity: 'ERROR',
      changed_by: 'system',
    });

    return res.status(500).json({
      success: false,
      message: 'Internal Server Error',
      error: error.message,
    });
  }
};

export const addLeadAgreementDonePointsFromExcel = async (filePath) => {
  if (!filePath) {
    logger.error('File path is required.');
    return;
  }

  let pool;
  try {
    pool = await connectToDatabase();
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.readFile(filePath); // Read the Excel file

    const worksheet = workbook.getWorksheet(1); // Get the first worksheet
    if (!worksheet) {
      logger.error('Worksheet not found in the Excel file.');
      return;
    }

    // Parse rows from the worksheet
    const rows = [];
    worksheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
      if (rowNumber > 1) {
        // Skip the header row
        const rowData = {
          user_id: row.getCell(1).value,
          LeadID: row.getCell(2).value,
          lead_allotment_relation_id: row.getCell(3).value,
          points: row.getCell(4).value,
        };
        rows.push(rowData);
      }
    });

    if (!rows.length) {
      logger.error('No data found in the Excel file.');
      return;
    }

    // Process each row
    const results = [];
    for (const row of rows) {
      try {
        if (!row.user_id || !row.points) {
          logger.warn(`Skipping row due to missing data: ${JSON.stringify(row.user_id)}`);
          results.push({
            row,
            status: 'skipped',
            reason: 'Missing user_id or points',
          });
          continue;
        }

        // Fetch LeadID from the database if not provided in the Excel file
        let leadID = row.LeadID;
        if (!leadID && row.lead_allotment_relation_id) {
          const leadQuery = await pool
            .request()
            .input('lead_allotment_relation_id', sql.VarChar, row.lead_allotment_relation_id)
            .query(
              `SELECT rnl_lead_id FROM lead_allotments WHERE id = @lead_allotment_relation_id`
            );

          if (leadQuery.recordset.length > 0) {
            leadID = leadQuery.recordset[0].rnl_lead_id;
          } else {
            logger.warn(
              `LeadID not found for lead_allotment_relation_id: ${row.lead_allotment_relation_id}`
            );
          }
        }

        // Insert points into points_history
        const insertQuery = await pool
          .request()
          .input('user_id', sql.Int, row.user_id)
          .input('lead_allotment_relation_id', sql.Int, row.lead_allotment_relation_id || null)
          .input('points', sql.Decimal(10, 2), row.points)
          .input('type', sql.VarChar, 'credit')
          .input('reward_type', sql.VarChar, 'lead_agreement_done')
          .input('transaction_date', sql.DateTime, new Date())
          .input('status', sql.VarChar, 'approved')
          .input('description', sql.VarChar, 'Custom points credit')
          .input('LeadID', sql.Int, leadID || null)
          .query(
            `INSERT INTO points_history 
            (user_id, lead_allotment_relation_id, points, type, reward_type, transaction_date, status, description, LeadID) 
            VALUES 
            (@user_id, @lead_allotment_relation_id, @points, @type, @reward_type, @transaction_date, @status, @description, @LeadID)`
          );

        if (insertQuery.rowsAffected[0] === 1) {
          logger.info(`Successfully added points for user_id: ${row.user_id}`, row);
          results.push({ user_id: row.user_id, status: 'success' });
        } else {
          throw new Error('Insert query failed.');
        }
      } catch (error) {
        logger.error(`Error processing row: ${JSON.stringify(row.user_id)}`, {
          error: error.message,
        });
        results.push({
          user_id: row.user_id,
          status: 'failure',
          error: error.message,
        });
      }
    }

    logger.info('Processing completed.', { results });
  } catch (error) {
    logger.error('Error processing Excel file.', { error: error.message });
  }
  // finally {
  //   if (pool) {
  //     pool.close();
  //   }
  // }
};

// Is Manual 3
// export const addLeadsAndCreditPointsFromExcel = async (filePath) => {
//   if (!filePath) {
//     logger.error('File path is required.');
//     console.error('File path is required.');
//     return;
//   }

//   let pool;
//   try {
//     pool = await connectToDatabase();
//     const workbook = new ExcelJS.Workbook();
//     await workbook.xlsx.readFile(filePath); // Read the Excel file

//     const worksheet = workbook.getWorksheet(1); // Get the first worksheet
//     if (!worksheet) {
//       logger.error('Worksheet not found in the Excel file.');
//       console.error('Worksheet not found in the Excel file.');
//       return;
//     }

//     // Parse rows from the worksheet
//     const rows = [];
//     worksheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
//       if (rowNumber > 1) {
//         // Skip the header row
//         const rowData = {
//           referralName: row.getCell(2).value,
//           mobileNo: row.getCell(3).value,
//           email: row.getCell(4).value,
//           user_id: row.getCell(5).value,
//           unitId: row.getCell(6).value,
//           proeject_id: row.getCell(8).value,
//           apartmentPreference: row.getCell(9).value,
//           location: row.getCell(10).value,
//           budget: row.getCell(11).value,
//           referredBy: row.getCell(12).value,
//           status: row.getCell(13).value,
//           sales_app_lead_id: row.getCell(14).value,
//           booking_id: row.getCell(15).value,
//           rm_id: row.getCell(17).value,
//           sales_app_lead_display_id: row.getCell(18).value,
//           projectName: row.getCell(19).value,
//           leadRelationship: row.getCell(23).value,
//           isManual: row.getCell(24).value,
//           leadPan: row.getCell(25).value,
//           smName: row.getCell(26).value,
//           smId: row.getCell(27).value,
//           points: row.getCell(28).value,
//           allotmentId: row.getCell(29).value,
//         };
//         rows.push(rowData);
//       }
//     });

//     if (!rows.length) {
//       logger.error('No data found in the Excel file.');
//       console.error('No data found in the Excel file.');
//       return;
//     }

//     // Process each row
//     const results = [];
//     for (const row of rows) {
//       try {
//         if (!row.user_id || !row.points) {
//           logger.warn(`Skipping row due to missing data: ${JSON.stringify(row)}`);
//           console.warn(`Skipping row due to missing data`);
//           results.push({
//             row,
//             status: 'skipped',
//             reason: 'Missing user_id or points',
//           });
//           continue;
//         }

//         // Check if a lead with the same sales_app_lead_id already exists
//         const existingLeadQuery = await pool
//           .request()
//           .input('sales_app_lead_id', sql.NVarChar, row.sales_app_lead_id)
//           .query(`SELECT id FROM leads WHERE sales_app_lead_id = @sales_app_lead_id`);

//         if (existingLeadQuery.recordset.length > 0) {
//           console.log(
//             `Lead with sales_app_lead_id: ${row.sales_app_lead_id} already exists. Skipping...`
//           );
//           results.push({
//             row: row.user_id,
//             status: 'skipped',
//             reason: 'Lead already exists',
//           });
//           continue;
//         }

//         // Add lead to RNL
//         let checkIsManual = parseInt(row.isManual) ? parseInt(row.isManual) : 0;
//         const leadData = await addLeadtoRnl(row, checkIsManual);
//         logger.info(`Successfully added lead: ${row.referralName}`, leadData);
//         console.log(`Successfully added lead: ${row.user_id}`);

//         // Call cron to update lead statuses and allotments
//         try {
//           logger.info('Updating lead statuses via cron...');
//           console.log(`Updating lead statuses via cron...`);
//           await updateLeadStatusByCron(row.sales_app_lead_id);
//           logger.info('Lead statuses updated successfully.');
//           console.log(`Lead statuses updated successfully.`);
//         } catch (cronError) {
//           logger.error('Error in cron jobs:', { error: cronError.message });
//           console.error('Error in cron jobs:', { error: cronError.message });
//           throw new Error('Failed to update lead statuses via cron.');
//         }

//         // Fetch lead_allotment_id using allotmentId
//         const leadAllotmentQuery = await pool
//           .request()
//           .input('allotmentId', sql.NVarChar, row.allotmentId)
//           .query(`SELECT id FROM lead_allotments WHERE allotmentId = @allotmentId;`);

//         if (leadAllotmentQuery.recordset.length === 0) {
//           throw new Error(`No lead_allotment_id found for allotmentId: ${row.allotmentId}`);
//         }

//         const lead_allotment_id = leadAllotmentQuery.recordset[0].id;

//         // Fetch lead_allotment_id using allotmentId
//         const pointsHistoryCheckQuery = await pool
//           .request()
//           .input('lead_allotments_id', sql.Int, lead_allotment_id)
//           .input('points', sql.Decimal, row.points)
//           .query(
//             `SELECT 1 FROM points_history WHERE lead_allotment_relation_id = @lead_allotments_id and points = @points;`
//           );

//         if (pointsHistoryCheckQuery.recordset.length > 1) {
//           throw new Error(`Points already added for allotmentId: ${row.allotmentId}`);
//         }

//         // Credit points
//         const insertQuery = await pool
//           .request()
//           .input('user_id', sql.Int, row.user_id)
//           .input('lead_allotment_relation_id', sql.Int, lead_allotment_id)
//           .input('points', sql.Decimal(10, 2), row.points)
//           .input('type', sql.VarChar, 'credit')
//           .input('reward_type', sql.VarChar, 'lead_agreement_done')
//           .input('transaction_date', sql.DateTime, new Date())
//           .input('status', sql.VarChar, 'approved')
//           .input('description', sql.VarChar, 'Points credited for is_manual 3')
//           .query(
//             `INSERT INTO points_history
//             (user_id, lead_allotment_relation_id, points, type, reward_type, transaction_date, status, description)
//             VALUES
//             (@user_id, @lead_allotment_relation_id, @points, @type, @reward_type, @transaction_date, @status, @description)`
//           );

//         if (insertQuery.rowsAffected[0] === 1) {
//           logger.info(`Successfully credited points for user_id: ${row.user_id}`, row);
//           console.log(`Successfully credited points for user_id: ${row.user_id}`);
//           results.push({ user_id: row.user_id, status: 'success' });
//         } else {
//           throw new Error('Insert query failed.');
//         }
//       } catch (error) {
//         logger.error(`Error processing row: ${JSON.stringify(row.user_id)}`, {
//           error: error.message,
//         });
//         console.error(`Error processing row: ${JSON.stringify(row.user_id)}`, {
//           error: error.message,
//         });
//         results.push({
//           user_id: row.user_id,
//           status: 'failure',
//           error: error.message,
//         });
//       }
//     }

//     logger.info('Processing completed.', { results });
//     console.log('Processing completed.', { results });
//   } catch (error) {
//     logger.error('Error processing Excel file.', { error: error.message });
//     console.error('Error processing Excel file.', { error: error.message });
//   }
//   // finally {
//   //   if (pool) {
//   //     pool.close();
//   //   }
//   // }
// };

// api responsive function
export const addLeadsAndCreditPointsFromExcel = async (req, res) => {
  const file = req.file;
  const { user_id, user_role, password, mode, existing_leads } = req.body;
  let resultPushed = false;

  const fieldsResponse = await validateRequiredFields(
    req.body,
    ['user_id', 'user_role', 'password', 'mode', 'existing_leads'],
    '',
    'addLeadsAndCreditPointsFromExcel',
    logger
  );
  console.log('fieldsResponse', fieldsResponse);
  if (!fieldsResponse?.success) {
    return res.status(401).json(fieldsResponse);
  }

  const existingLeads = JSON.parse(existing_leads);
  const hardcodedHash = process.env.LOCAL_FUNCTION_PASSWORD;

  const isPasswordValid = await bcrypt.compare(password, hardcodedHash);

  if (!isPasswordValid) {
    return res.status(401).json({
      success: false,
      message: 'Invalid password. Unauthorized access.',
    });
  }

  if (!fieldsResponse?.success) {
    return res.status(400).json({
      success: false,
      message: fieldsResponse?.message,
    });
  }

  let pool;
  try {
    pool = await connectToDatabase();
    const workbook = new ExcelJS.Workbook();

    // ✅ FIX: Convert to standard Buffer before loading
    await workbook.xlsx.load(Buffer.from(file.buffer));

    const worksheet = workbook.getWorksheet(1); // Get the first worksheet
    if (!worksheet) {
      console.error('Worksheet not found in the Excel file.');
      return res.status(400).json({
        success: false,
        message: 'Worksheet not found in Excel file.',
      });
    }

    // Parse rows from the worksheet
    const rows = [];
    worksheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
      if (rowNumber > 1) {
        // Skip the header row
        const rowData = {
          referralName: row.getCell(2).value,
          mobileNo: row.getCell(3).value,
          email: row.getCell(4).value,
          user_id: row.getCell(5).value,
          unitId: row.getCell(6).value,
          proeject_id: row.getCell(8).value,
          apartmentPreference: row.getCell(9).value,
          location: row.getCell(10).value,
          budget: row.getCell(11).value,
          referredBy: row.getCell(12).value,
          status: row.getCell(13).value,
          sales_app_lead_id: row.getCell(14).value,
          booking_id: row.getCell(15).value,
          rm_id: row.getCell(17).value,
          sales_app_lead_display_id: row.getCell(18).value,
          projectName: row.getCell(19).value,
          leadRelationship: row.getCell(23).value,
          isManual: row.getCell(24).value,
          leadPan: row.getCell(25).value,
          smName: row.getCell(26).value,
          smId: row.getCell(27).value,
          points: row.getCell(28).value,
          allotmentId: row.getCell(29).value,
        };
        rows.push(rowData);
      }
    });

    if (!rows.length) {
      logger.error('No data found in the Excel file.');
      return res.status(400).json({ success: false, message: 'No data found in the Excel file.' });
    }

    // Process each row
    const results = [];
    for (const row of rows) {
      const rowStartTime = Date.now();
      let leadResult = {};
      try {
        if (!row.user_id || !row.points) {
          logger.warn(`Skipping row due to missing data: ${JSON.stringify(row)}`);
          console.warn(`Skipping row due to missing data`);
          results.push({
            row,
            status: 'skipped',
            reason: 'Missing user_id or points',
          });
          continue;
        }

        // Handle mode for existing leads
        if (mode === 'insert_only_new' && existingLeads.includes(row.sales_app_lead_id)) {
          console.log(`Skipping existing sales_app_lead_id: ${row.sales_app_lead_id}`);
          results.push({
            row,
            status: 'skipped_existing',
            reason: 'Lead already exists',
          });

          await logGlobalEvent({
            application: 'ReferralApp',
            environment: process.env.NODE_ENV || 'development',
            user_id: req.body?.user_id,
            user_role: req.body?.user_role,
            event_type: 'INSERT_LEAD',
            entity_type: 'lead',
            entity_id: row?.sales_app_lead_id,
            action: 'Skip existing lead',
            request_data: JSON.stringify(row),
            response_data: null,
            status_code: 200,
            duration_ms: 0,
            remarks: 'Lead already exists. Skipping.',
            severity: 'INFO',
            changed_by: 'system',
          });

          continue;
        }

        // Check if a lead with the same sales_app_lead_id already exists
        const existingLeadQuery = await pool
          .request()
          .input('sales_app_lead_id', sql.NVarChar, row.sales_app_lead_id)
          .query(`SELECT id FROM leads WHERE sales_app_lead_id = @sales_app_lead_id`);

        if (existingLeadQuery.recordset.length > 0) {
          console.log(
            `Lead with sales_app_lead_id: ${row.sales_app_lead_id} already exists. Skipping...`
          );
          results.push({
            row,
            status: 'skipped',
            reason: 'Lead already exists',
          });

          await logGlobalEvent({
            application: 'ReferralApp',
            environment: process.env.NODE_ENV || 'development',
            user_id: req.body?.user_id,
            user_role: req.body?.user_role,
            event_type: 'INSERT_LEAD',
            entity_type: 'lead',
            entity_id: row?.sales_app_lead_id,
            action: 'Skip existing lead',
            request_data: JSON.stringify(row),
            response_data: null,
            status_code: 200,
            duration_ms: 0,
            remarks: 'Lead already exists in the database. Skipping.',
            severity: 'INFO',
            changed_by: 'system',
          });
          continue;
        }

        // Add lead to RNL
        let checkIsManual = parseInt(row.isManual) ? parseInt(row.isManual) : 0;
        const leadData = await addLeadtoRnl(row, checkIsManual);
        logger.info(`Successfully added lead: ${row.referralName}`, leadData);
        console.log(`Successfully added lead: ${row.user_id}`);

        console.log('leadData', leadData);
        if (leadData?.success) {
          leadResult = {
            status: 'success',
            message: leadData?.message,
            sales_app_lead_display_id: leadData?.lead?.sales_app_lead_display_id,
            sales_app_lead_id: leadData?.lead?.sales_app_lead_id,
          };
        } else {
          leadResult = {
            status: 'failure',
            error: leadData?.message,
            sales_app_lead_display_id: leadData?.lead?.sales_app_lead_display_id,
            sales_app_lead_id: leadData?.lead?.sales_app_lead_id,
          };
        }

        await logGlobalEvent({
          application: 'ReferralApp',
          environment: process.env.NODE_ENV || 'development',
          user_id: req.body.user_id,
          user_role: req.body.user_role,
          event_type: 'INSERT_LEAD',
          entity_type: 'lead',
          entity_id: row.sales_app_lead_id,
          action: 'Lead added to RNL',
          request_data: JSON.stringify(row),
          response_data: JSON.stringify(leadData),
          status_code: 200,
          duration_ms: Date.now() - rowStartTime,
          remarks: 'Lead added successfully.',
          severity: 'INFO',
          changed_by: 'system',
        });

        // Call cron to update lead statuses and allotments
        try {
          logger.info('Updating lead statuses via cron...');
          console.log(`Updating lead statuses via cron...`);
          await updateLeadStatusByCron(row.sales_app_lead_id);
          logger.info('Lead statuses updated successfully.');
          console.log(`Lead statuses updated successfully.`);
        } catch (cronError) {
          logger.error('Error in cron jobs:', { error: cronError.message });
          console.error('Error in cron jobs:', { error: cronError.message });
          throw new Error('Failed to update lead statuses via cron.');
        }

        // Fetch lead_allotment_id using allotmentId
        const leadAllotmentQuery = await pool
          .request()
          .input('allotmentId', sql.NVarChar, row.allotmentId)
          .query(`SELECT id FROM lead_allotments WHERE allotmentId = @allotmentId;`);

        if (leadAllotmentQuery.recordset.length === 0) {
          throw new Error(
            `Failed to insert points due to no allotment found for allotmentId: ${row.allotmentId}`
          );
        }

        const lead_allotment_id = leadAllotmentQuery.recordset[0].id;

        // Fetch lead_allotment_id using allotmentId
        const pointsHistoryCheckQuery = await pool
          .request()
          .input('lead_allotments_id', sql.Int, lead_allotment_id)
          .input('points', sql.Decimal, row.points)
          .query(
            `SELECT 1 FROM points_history WHERE lead_allotment_relation_id = @lead_allotments_id and points = @points;`
          );

        if (pointsHistoryCheckQuery.recordset.length > 1) {
          throw new Error(`Points already added for allotmentId: ${row.allotmentId}`);
        }

        // Credit points
        const insertQuery = await pool
          .request()
          .input('user_id', sql.Int, row.user_id)
          .input('lead_allotment_relation_id', sql.Int, lead_allotment_id)
          .input('points', sql.Decimal(10, 2), row.points)
          .input('type', sql.VarChar, 'credit')
          .input('reward_type', sql.VarChar, 'lead_agreement_done')
          .input('transaction_date', sql.DateTime, new Date())
          .input('status', sql.VarChar, 'approved')
          .input('description', sql.VarChar, 'Points credited for is_manual 3')
          .query(
            `INSERT INTO points_history 
            (user_id, lead_allotment_relation_id, points, type, reward_type, transaction_date, status, description) 
            VALUES 
            (@user_id, @lead_allotment_relation_id, @points, @type, @reward_type, @transaction_date, @status, @description)`
          );

        if (insertQuery.rowsAffected[0] === 1) {
          logger.info(`Successfully credited points for user_id: ${row.user_id}`, row);
          console.log(`Successfully credited points for user_id: ${row.user_id}`);

          // results
          //   .filter((res) => res.sales_app_lead_display_id === row.sales_app_lead_display_id)
          //   .forEach((filteredResult) => {
          //     filteredResult.pointsStatus = 'success';
          //     filteredResult.pointsMessage = `Points successfully credited for user_id: ${row.user_id}`;
          //     filteredResult.points = row.points;
          //   });

          leadResult.pointsStatus = 'success';
          leadResult.pointsMessage = `Points successfully credited for user_id: ${row.user_id}`;
          leadResult.points = row.points;

          results.push(leadResult);
          resultPushed = true;
          console.log('leadResult', leadResult);

          await logGlobalEvent({
            application: 'ReferralApp',
            environment: process.env.NODE_ENV || 'development',
            user_id: req.body.user_id,
            user_role: req.body.user_role,
            event_type: 'INSERT_POINTS',
            entity_type: 'points_history',
            entity_id: row.sales_app_lead_id,
            action: 'Points credited',
            request_data: JSON.stringify(row),
            response_data: JSON.stringify({
              rowsAffected: insertQuery.rowsAffected,
              user_id: row.user_id,
              points: row.points,
            }),
            status_code: 200,
            duration_ms: Date.now() - rowStartTime,
            remarks: `Points successfully credited for user_id: ${row.user_id}`,
            severity: 'INFO',
            changed_by: 'system',
          });
        } else {
          results.push({
            row,
            ...leadResult,
            pointsStatus: 'failure',
            pointsMessage: `Points failed to credited for user_id: ${row.user_id}`,
            points: row.points,
            // results.push(leadResult),
            // status: 'failure',
            // error: error.message,
          });
          throw new Error('Insert query failed.');
        }
      } catch (error) {
        logger.error(`Error processing row: ${JSON.stringify(row)}`, {
          error: error.message,
        });
        console.error(`Error processing row: ${JSON.stringify(row)}`, {
          error: error.message,
        });
        if (!resultPushed) {
          results.push({
            row,
            ...leadResult,
            pointsStatus: 'failure',
            pointsMessage: `Points failed to credited for user_id: ${row.user_id}`,
            points: row.points,
            // results.push(leadResult),
            // status: 'failure',
            point_error: error.message,
          });
        }

        await logGlobalEvent({
          application: 'ReferralApp',
          environment: process.env.NODE_ENV || 'development',
          user_id: req.body.user_id,
          user_role: req.body.user_role,
          event_type: 'INSERT_POINTS',
          entity_type: 'points_history',
          entity_id: row.sales_app_lead_id,
          action: 'INSERT_POINTS_EXCEL',
          request_data: JSON.stringify(row),
          response_data: JSON.stringify(results),
          status_code: 500,
          duration_ms: Date.now() - rowStartTime,
          error_message: error.message,
          remarks: 'Error occurred while inserting points.',
          severity: 'ERROR',
          changed_by: 'system',
        });
      }
    }

    logger.info('Processing completed.', { results });
    // console.log('Processing completed.', { results });
    return res.status(200).json({ success: true, message: 'Processing completed:', results });
  } catch (error) {
    logger.error('Error processing Excel file.', { error: error.message });
    console.error('Error processing Excel file.', { error: error.message });
    return res
      .status(200)
      .json({ success: false, message: 'Error processing Excel file.', error: error.message });
  }
  // Error processing row: 23777 { error: "Cannot read properties of undefined (reading '0')" }
  // finally {
  //   if (pool) {
  //     pool.close();
  //   }
  // }
};

export const searchLeadExcelForCreditPoints = async (req, res) => {
  const file = req.file;
  const { user_id, user_role, password } = req.body;
  const hardcodedHash = process.env.LOCAL_FUNCTION_PASSWORD;

  // Required fields validation
  const fieldsResponse = await validateRequiredFields(
    { user_id, user_role, password, file },
    ['user_id', 'user_role', 'password', 'file'],
    '',
    'searchLeadsFromExcel',
    logger
  );
  if (!fieldsResponse?.success) {
    return res.status(400).json({
      success: false,
      message: fieldsResponse?.message,
    });
  }

  // Password validation
  const isPasswordValid = await bcrypt.compare(password, hardcodedHash);
  if (!isPasswordValid) {
    return res.status(401).json({
      success: false,
      message: 'Invalid password. Unauthorized access.',
    });
  }

  // File validation
  if (!file) {
    return res.status(400).json({ success: false, message: 'File is required.' });
  }

  // Check file type
  const mimeType = file.mimetype;
  if (mimeType !== 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet') {
    return res.status(400).json({
      success: false,
      message: 'Invalid file type. Please upload an XLSX file.',
    });
  }

  let pool;
  try {
    pool = await connectToDatabase();
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(Buffer.from(file.buffer));

    // Check all worksheets in the workbook

    const worksheet = workbook.getWorksheet('Sheet1');
    if (!worksheet) {
      return res.status(400).json({
        success: false,
        message: 'Worksheet not found.',
      });
    }

    // HEADER VALIDATION
    const expectedHeaders = [
      'ID',
      'name',
      'mobile',
      'email',
      'user_id',
      'unit_id',
      'created_at',
      'project_id',
      'unit_type',
      'location',
      'budget',
      'referred_by',
      'status',
      'sales_app_lead_id',
      'booking_id',
      'agreement_id',
      'rm_id',
      'sales_app_lead_display_id',
      'referred_projects',
      'IsKycDone',
      'lead_pan',
      'lead_name_asper_pan',
      'leadRelationship',
      'is_manual',
      'PAN',
      'SM Name',
      'SM ID',
      'Points',
      'Allotment Payment ID',
      'Remark',
    ];

    const firstRow = worksheet.getRow(1);
    const excelHeaders = firstRow.values.slice(1); // Remove null index 0

    const isHeaderValid =
      excelHeaders.length === expectedHeaders.length &&
      excelHeaders.every((h, i) => (h + '').trim() === expectedHeaders[i]);

    if (!isHeaderValid) {
      return res.status(401).json({
        success: false,
        message: 'Invalid Excel Format.',
        expectedHeader: expectedHeaders.join(', '),
      });
    }

    // Extract user_ids (or sales_app_lead_id)
    const userIds = [];
    const salesAppLeadIds = [];
    worksheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
      if (rowNumber > 1) {
        const leadId = row.getCell(14).value; // Assuming 14th cell is sales_app_lead_id
        if (leadId) salesAppLeadIds.push(leadId);
      }
    });

    if (!salesAppLeadIds.length) {
      return res.status(400).json({
        success: false,
        message: 'Excel does not contain valid sales_app_lead_id values.',
      });
    }

    const results = [];
    const existingLeads = [];
    const newLeads = [];

    // Check if sales_app_lead_id already exists
    for (const leadId of salesAppLeadIds) {
      const startTime = Date.now();
      console.log('salesAppLeadIds', salesAppLeadIds);

      try {
        const query = await pool
          .request()
          .input('sales_app_lead_id', sql.NVarChar, leadId)
          .query(
            `SELECT id, sales_app_lead_id, created_at  FROM leads WHERE sales_app_lead_id = @sales_app_lead_id`
          );

        if (query.recordset.length > 0) {
          const record = query.recordset[0];
          existingLeads.push(record);

          // Log event for existing lead
          // await logGlobalEvent({
          //   application: 'ReferralApp',
          //   environment: process.env.NODE_ENV || 'development',
          //   user_id,
          //   user_role,
          //   event_type: 'SEARCH_LEAD',
          //   entity_type: 'leads',
          //   entity_id: record.id,
          //   action: 'FOUND_LEAD',
          //   request_data: JSON.stringify({ searched_lead: leadId }),
          //   response_data: JSON.stringify(record),
          //   status_code: 200,
          //   duration_ms: Date.now() - startTime,
          //   remarks: `Lead found for sales_app_lead_id: ${leadId}`,
          //   severity: 'INFO',
          //   changed_by: 'system',
          // });

          results.push({
            sales_app_lead_id: leadId,
            found: true,
            status: 'skipped',
            reason: 'Lead already exists',
          });
        } else {
          newLeads.push({ sales_app_lead_id: leadId });
          results.push({
            sales_app_lead_id: leadId,
            found: false,
            status: 'new',
            reason: 'No lead found',
          });
        }
      } catch (err) {
        results.push({
          sales_app_lead_id: leadId,
          status: 'failure',
          error: err.message,
        });
      }
    }

    return res.status(200).json({
      success: true,
      message: 'Search completed.',
      results,
      existingLeads,
      newLeads,
      recordFound: results.filter((r) => r.found).length,
    });
  } catch (error) {
    console.error('Error searching leads:', error.message);
    return res.status(500).json({
      success: false,
      message: 'Internal server error.',
      error: error.message,
    });
  }
};

// export const insertPointsFromExcel = async (filePath) => {
//   if (!filePath) {
//     console.error('File path is required.');
//     return;
//   }

//   let pool;
//   try {
//     pool = await connectToDatabase();
//     const workbook = new ExcelJS.Workbook();
//     await workbook.xlsx.readFile(filePath); // Read the Excel file

//     const worksheet = workbook.getWorksheet(1); // Get the first worksheet
//     if (!worksheet) {
//       console.error('Worksheet not found in the Excel file.');
//       return;
//     }

//     // Parse rows from the worksheet
//     const rows = [];
//     worksheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
//       if (rowNumber > 1) {
//         // Skip the header row
//         const rowData = {
//           user_id: row.getCell(1).value,
//           points: row.getCell(2).value,
//           reward_type: row.getCell(3).value,
//           project_id: row.getCell(4).value,
//           unitId: row.getCell(5).value,
//           lead_allotment_relation_id: row.getCell(6).value,
//         };
//         rows.push(rowData);
//       }
//     });

//     if (!rows.length) {
//       console.error('No data found in the Excel file.');
//       return;
//     }

//     // Process each row
//     const results = [];
//     for (const row of rows) {
//       try {
//         const { user_id, points, reward_type, project_id, unitId, lead_allotment_relation_id } =
//           row;

//         if (!user_id || !reward_type) {
//           console.warn(`Skipping row due to missing data: ${JSON.stringify(row)}`);
//           results.push({
//             row,
//             status: 'skipped',
//             reason: 'Missing user_id or reward_type',
//           });
//           continue;
//         }

//         // Fetch customer_booking_unit_id and unit_type
//         const unitQuery = await pool
//           .request()
//           .input('customer_id', sql.Int, user_id)
//           .query(
//             `SELECT TOP 1 id AS customer_booking_unit_id, unit_type
//              FROM customer_bookings_units
//              WHERE customer_id = @customer_id
//              ORDER BY id ASC`
//           );

//         if (unitQuery.recordset.length === 0) {
//           throw new Error(`No customer_booking_unit_id found for user_id: ${user_id}`);
//         }

//         const { customer_booking_unit_id, unit_type } = unitQuery.recordset[0];

//         // Determine points if not provided in Excel
//         let finalPoints = points;
//         if (!finalPoints) {
//           const configKey = getProjectUnitConfigKey(unitId || customer_booking_unit_id, project_id);
//           const rewardQuery = await pool
//             .request()
//             .input('type', sql.VarChar, reward_type)
//             .input('project_id', sql.Int, project_id)
//             .input('unit_type', sql.VarChar, unit_type)
//             .input('config_key', sql.VarChar, configKey)
//             .input('current_date', sql.Date, new Date())
//             .query(
//               `SELECT TOP 1 points
//                FROM reward_config
//                WHERE type = @type AND project_id = @project_id AND unit_type = @unit_type
//                AND config_key = @config_key AND start_date <= @current_date AND end_date >= @current_date
//                ORDER BY id DESC`
//             );

//           if (rewardQuery.recordset.length === 0) {
//             throw new Error(`No reward configuration found for user_id: ${user_id}`);
//           }

//           finalPoints = rewardQuery.recordset[0].points;
//         }

//         // Insert points into points_history
//         const insertQuery = await pool
//           .request()
//           .input('user_id', sql.Int, user_id)
//           .input('lead_allotment_relation_id', sql.Int, lead_allotment_relation_id)
//           .input('customer_booking_unit_id', sql.Int, customer_booking_unit_id)
//           .input('points', sql.Decimal(10, 2), finalPoints)
//           .input('type', sql.VarChar, 'credit')
//           .input('reward_type', sql.VarChar, reward_type)
//           .input('transaction_date', sql.DateTime, new Date())
//           .input('status', sql.VarChar, 'approved')
//           .query(
//             `INSERT INTO points_history
//              (user_id, lead_allotment_relation_id, customer_booking_unit_id, points, type, reward_type, transaction_date, status)
//              VALUES
//              (@user_id, @lead_allotment_relation_id, @customer_booking_unit_id, @points, @type, @reward_type, @transaction_date, @status)`
//           );

//         if (insertQuery.rowsAffected[0] === 1) {
//           console.log(`Successfully added points for user_id: ${user_id}`);
//           results.push({ user_id: row.user_id, status: 'success' });
//         } else {
//           throw new Error('Insert query failed.');
//         }
//       } catch (error) {
//         console.log(`Error processing row: ${JSON.stringify(row.user_id)}`, error.message);
//         results.push({
//           user_id: row.user_id,
//           status: 'failure',
//           error: error.message,
//         });
//       }
//     }

//     console.log('Processing completed.', results);
//   } catch (error) {
//     console.error('Error processing Excel file.', error.message);
//   }
//   // finally {
//   //   if (pool) {
//   //     pool.close();
//   //   }
//   // }
// };

//api responsive function
export const insertPointsFromExcel = async (req, res) => {
  const file = req.file;
  const { user_id, user_role, password, mode, existing_user_id } = req.body;
  const existingUserId = JSON.parse(existing_user_id);
  const hardcodedHash = process.env.LOCAL_FUNCTION_PASSWORD;

  if (!user_id || !user_role || !password || !mode || !existing_user_id) {
    return res.status(400).json({
      success: false,
      message: 'user_id, user_role, password, mode, and existing_user_id are required.',
    });
  }

  const isPasswordValid = await bcrypt.compare(password, hardcodedHash);
  if (!isPasswordValid) {
    return res.status(401).json({
      success: false,
      message: 'Invalid password. Unauthorized access.',
    });
  }

  if (!file) {
    console.log({ success: false, message: 'File is required.' });
    return res.status(400).json({ success: false, message: 'File is required' });
  }

  let pool;
  try {
    pool = await connectToDatabase();
    const workbook = new ExcelJS.Workbook();

    // ✅ FIX: Convert to standard Buffer before loading
    await workbook.xlsx.load(Buffer.from(file.buffer));

    const worksheet = workbook.getWorksheet(1); // Get the first worksheet
    if (!worksheet) {
      console.error('Worksheet not found in the Excel file.');
      return res.status(400).json({
        success: false,
        message: 'Worksheet not found in Excel file.',
      });
    }

    // Parse rows from the worksheet
    const rows = [];
    worksheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
      if (rowNumber > 1) {
        // Skip the header row
        const rowData = {
          user_id: row.getCell(1).value,
          points: row.getCell(2).value,
          reward_type: row.getCell(3).value,
          project_id: row.getCell(4).value,
          unitId: row.getCell(5).value,
          lead_allotment_relation_id: row.getCell(6).value,
        };
        rows.push(rowData);
      }
    });

    if (!rows.length) {
      console.error('No data found in the Excel file.');
      return res.status(400).json({ success: false, message: 'No data found in the Excel file.' });
    }

    // Process each row
    const results = [];
    for (const row of rows) {
      let requestData;
      const rowStartTime = Date.now();
      let insertedId = null;

      try {
        const { user_id, points, reward_type, project_id, unitId } = row;

        //if lead_allotment_relation_id is null set to 0
        let lead_allotment_relation_id = row.lead_allotment_relation_id;
        if (!lead_allotment_relation_id) {
          lead_allotment_relation_id = 0;
        }

        requestData = row;

        if (!user_id || !reward_type) {
          console.warn(`Skipping row due to missing data: ${JSON.stringify(row)}`);
          results.push({
            row,
            status: 'skipped',
            reason: 'Missing user_id or reward_type',
          });
          continue;
        }

        if (mode === 'insert_only_new' && Array.isArray(existingUserId)) {
          const excelUserId = Number(row.user_id);
          const newList = existingUserId.map((id) => Number(id?.user_id));

          if (!newList.includes(excelUserId)) {
            console.log(`Skipping existing user_id: ${excelUserId}`);
            results.push({
              user_id: excelUserId,
              status: 'skipped_existing',
              reason: 'Already has initial redeem bonus',
            });
            continue;
          }
        }

        // Fetch customer_booking_unit_id and unit_type
        const unitQuery = await pool
          .request()
          .input('customer_id', sql.Int, user_id)
          .query(
            `SELECT TOP 1 id AS customer_booking_unit_id, unit_type 
             FROM customer_bookings_units 
             WHERE customer_id = @customer_id 
             ORDER BY id ASC`
          );

        if (unitQuery.recordset.length === 0) {
          console.warn(`⚠️ No customer_booking_unit_id found for user_id: ${user_id}`);
          results.push({
            user_id,
            status: 'failure',
            error: `No customer_booking_unit_id found for user_id: ${user_id}`,
          });

          await logGlobalEvent({
            application: 'ReferralApp',
            environment: process.env.NODE_ENV || 'development',
            user_id: req.body.user_id,
            user_role: req.body.user_role,
            event_type: 'INSERT_POINTS',
            entity_type: 'customer_bookings_units',
            entity_id: null,
            action: 'Insert special_inital_redeeem_bonus',
            request_data: JSON.stringify(requestData),
            response_data: null,
            status_code: 404,
            duration_ms: Date.now() - rowStartTime,
            error_message: `No customer_booking_unit_id found for user_id: ${user_id}`,
            remarks: 'Skipping record due to missing customer_booking_unit_id.',
            severity: 'WARN',
            changed_by: 'system',
          });

          continue; // Skip this row and continue to next
        }

        const { customer_booking_unit_id, unit_type } = unitQuery.recordset[0];

        // Determine points if not provided in Excel
        let finalPoints = points;
        if (!finalPoints) {
          const configKey = await getProjectUnitConfigKey(
            unitId || customer_booking_unit_id,
            project_id
          );
          console.log('configKey---->', configKey);
          const rewardQuery = await pool
            .request()
            .input('type', sql.VarChar, reward_type)
            .input('project_id', sql.Int, project_id)
            .input('unit_type', sql.VarChar, unit_type)
            .input('config_key', sql.VarChar, JSON.stringify(configKey))
            .input('current_date', sql.Date, new Date())
            .query(
              `SELECT TOP 1 points 
               FROM reward_config 
               WHERE type = @type AND project_id = @project_id AND unit_type = @unit_type 
               AND config_key = @config_key AND start_date <= @current_date AND end_date >= @current_date 
               ORDER BY id DESC`
            );

          console.log('rewardQuery', rewardQuery);

          if (rewardQuery.recordset.length === 0) {
            console.warn(`⚠️ No reward configuration found for user_id: ${user_id}`);
            results.push({
              user_id,
              status: 'failure',
              error: `No reward configuration found for user_id: ${user_id}`,
            });

            await logGlobalEvent({
              application: 'ReferralApp',
              environment: process.env.NODE_ENV || 'development',
              user_id: req.body.user_id,
              user_role: req.body.user_role,
              event_type: 'INSERT_POINTS',
              entity_type: 'reward_config',
              entity_id: null,
              action: 'Insert special_inital_redeeem_bonus',
              request_data: JSON.stringify(requestData),
              response_data: null,
              status_code: 404,
              duration_ms: Date.now() - rowStartTime,
              error_message: `No reward configuration found for user_id: ${user_id}`,
              remarks: 'Skipping record due to missing reward config.',
              severity: 'WARN',
              changed_by: 'system',
            });

            continue;
          }

          finalPoints = rewardQuery.recordset[0].points;
        }

        // Insert points into points_history
        const insertQuery = await pool
          .request()
          .input('user_id', sql.Int, user_id)
          .input('lead_allotment_relation_id', sql.Int, lead_allotment_relation_id)
          .input('customer_booking_unit_id', sql.Int, customer_booking_unit_id)
          .input('points', sql.Decimal(10, 2), finalPoints)
          .input('type', sql.VarChar, 'credit')
          .input('reward_type', sql.VarChar, reward_type)
          .input('transaction_date', sql.DateTime, new Date())
          .input('status', sql.VarChar, 'approved')
          .query(
            `INSERT INTO points_history 
             (user_id, lead_allotment_relation_id, customer_booking_unit_id, points, type, reward_type, transaction_date, status) 
             OUTPUT 
                INSERTED.id AS inserted_id, 
                INSERTED.points AS inserted_points
             VALUES 
             (@user_id, @lead_allotment_relation_id, @customer_booking_unit_id, @points, @type, @reward_type, @transaction_date, @status)`
          );

        if (insertQuery?.rowsAffected[0] === 1) {
          console.log(`Successfully added points for user_id: ${user_id}`);
          insertedId = insertQuery?.recordset[0]?.inserted_id;
          const insertedPoints = insertQuery?.recordset[0]?.inserted_points;
          results.push({
            user_id: row?.user_id,
            points: insertQuery?.recordset[0]?.inserted_points,
            status: 'success',
          });

          await logGlobalEvent({
            application: 'ReferralApp',
            environment: process.env.NODE_ENV || 'development',
            user_id: req.body.user_id,
            user_role: req.body.user_role,
            event_type: 'INSERT_POINTS',
            entity_type: 'points_history',
            entity_id: insertedId,
            action: 'Insert special_inital_redeeem_bonus',
            request_data: JSON.stringify(requestData),
            response_data: JSON.stringify({ insertedId, points: insertedPoints }),
            status_code: 200,
            duration_ms: Date.now() - rowStartTime,
            remarks: `Inserted ${insertedPoints} points for user_id: ${user_id}`,
            severity: 'INFO',
            changed_by: 'system',
          });
        } else {
          throw new Error('Insert query failed.');
        }
      } catch (error) {
        console.log(`Error processing row: ${JSON.stringify(row.user_id)}`, error.message);
        results.push({
          user_id: row.user_id,
          status: 'failure',
          error: error.message,
        });

        await logGlobalEvent({
          application: 'ReferralApp',
          environment: process.env.NODE_ENV || 'development',
          user_id: req.body.user_id,
          user_role: req.body.user_role,
          event_type: 'INSERT_POINTS',
          entity_type: 'points_history',
          entity_id: insertedId,
          action: 'INSERT_POINTS_EXCEL',
          request_data: JSON.stringify(requestData),
          response_data: JSON.stringify(results),
          status_code: 500,
          duration_ms: Date.now() - rowStartTime,
          error_message: error.message,
          remarks: 'Error occurred while inserting points.',
          severity: 'ERROR',
          changed_by: 'system',
        });
      }
    }

    console.log('Processing completed.', results);
    return res.status(200).json({ success: true, message: 'Processing completed:', results });
  } catch (error) {
    console.error('Error processing Excel file.', error.message);
    return res
      .status(200)
      .json({ success: false, message: 'Error processing Excel file.', error: error.message });
  }
  // finally {
  //   if (pool) {
  //     pool.close();
  //   }
  // }
};

// Search Initial Redeem Bonus From Excel
export const searchInitialRedeemBonusFromExcel = async (req, res) => {
  const file = req.file;
  const { user_id, user_role, password } = req.body;
  const hardcodedHash = process.env.LOCAL_FUNCTION_PASSWORD;
  const existingCustomers = [];
  const newCustomers = [];
  let pointHistoryID;

  // Required fields
  const fieldsResponse = await validateRequiredFields(
    { user_id, user_role, password, file },
    ['user_id', 'user_role', 'password', 'file'],
    'Search Initial Redeem Bonus From Excel',
    'searchInitialRedeemBonusFromExcel',
    logger
  );
  // console.log('fieldsResponse', fieldsResponse);
  if (!fieldsResponse?.success) {
    return res.status(400).json({
      success: false,
      message: fieldsResponse?.message,
    });
  }

  // Password validation
  const isPasswordValid = await bcrypt.compare(password, hardcodedHash);
  if (!isPasswordValid) {
    return res.status(401).json({
      success: false,
      message: 'Invalid password. Unauthorized access.',
    });
  }

  // File validation
  if (!file) {
    return res.status(400).json({ success: false, message: 'File is required.' });
  }

  let pool;

  try {
    pool = await connectToDatabase();
    const workbook = new ExcelJS.Workbook();

    // Load buffer
    await workbook.xlsx.load(Buffer.from(file.buffer));

    const worksheet = workbook.getWorksheet(1);
    if (!worksheet) {
      return res.status(400).json({
        success: false,
        message: 'Worksheet not found.',
      });
    }

    // HEADER VALIDATION
    const expectedHeaders = [
      'User Id',
      'Points',
      'Reward Type',
      'Bu Id',
      'FV Unit Id',
      'R&L AllotmentID',
    ];

    const firstRow = worksheet.getRow(1);

    const excelHeaders = firstRow.values.slice(1); // remove null index 0

    const isHeaderValid =
      excelHeaders.length === expectedHeaders.length &&
      excelHeaders.every((h, i) => (h + '').trim() === expectedHeaders[i]);

    if (!isHeaderValid) {
      return res.status(401).json({
        success: false,
        message: 'Invalid Excel Format.',
        expectedHeader: expectedHeaders.join(', '),
      });
    }

    // Extract user_id list
    const userIds = [];
    worksheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
      if (rowNumber > 1) {
        const id = row.getCell(1).value;
        if (id) userIds.push(id);
      }
    });

    if (!userIds.length) {
      return res.status(400).json({
        success: false,
        message: 'Excel does not contain valid user_id values.',
      });
    }

    const results = [];

    for (const uid of userIds) {
      const startTime = Date.now();

      try {
        const query = await pool
          .request()
          .input('user_id', sql.Int, uid)
          .query(
            `SELECT id, user_id, points, reward_type, transaction_date, status
             FROM points_history
             WHERE user_id = @user_id AND reward_type = 'special_initial_redeem_bonus' and type = 'credit'
             ORDER BY transaction_date DESC`
          );

        if (query.recordset.length > 0) {
          // const record = query.recordset;
          // pointHistoryID = query.recordset[0]?.id || null;
          results.push({
            user_id: uid,
            found: true,
            records: query.recordset,
          });
          existingCustomers.push({
            user_id: uid,
            records: query.recordset,
          });

          // LOG event for found record
          // const logResponse = await logGlobalEvent({
          //   application: 'ReferralApp',
          //   environment: process.env.NODE_ENV || 'development',
          //   user_id,
          //   user_role,
          //   event_type: 'SEARCH_INITIAL_REDEEM',
          //   entity_type: 'points_history',
          //   entity_id: pointHistoryID,
          //   action: 'FOUND_SPECIAL_INITIAL_REDEEM',
          //   request_data: JSON.stringify({ searched_user: uid }),
          //   response_data: JSON.stringify(record),
          //   status_code: 200,
          //   duration_ms: Date.now() - startTime,
          //   remarks: `Initial redeem bonus FOUND for user_id: ${uid}`,
          //   severity: 'INFO',
          //   changed_by: 'system',
          // });
          // console.log('logResponse', logResponse);
        } else {
          results.push({
            user_id: uid,
            found: false,
            message: 'No initial redeem bonus found',
          });
          newCustomers.push({ user_id: uid });
        }

        // // Log event (optional)
        // await logGlobalEvent({
        //   application: 'ReferralApp',
        //   environment: process.env.NODE_ENV || 'development',
        //   user_id,
        //   user_role,
        //   event_type: 'SEARCH_INITIAL_REDEEM',
        //   entity_type: 'points_history',
        //   entity_id: pointHistoryID,
        //   action: 'SEARCH_REDEEM_EXCEL',
        //   status_code: 200,
        //   duration_ms: Date.now() - startTime,
        //   remarks: `Checked initial redeem bonus for user_id: ${uid}`,
        //   severity: 'INFO',
        //   changed_by: 'system',
        // });
      } catch (err) {
        results.push({
          user_id: uid,
          found: false,
          error: err.message,
        });
      }
    }

    return res.status(200).json({
      success: true,
      message: 'Search completed.',
      results,
      recordFound: results.filter((r) => r.found).length,
      existingCustomers,
      newCustomers,
    });
  } catch (error) {
    console.error('Error searching:', error.message);
    return res.status(500).json({
      success: false,
      message: 'Internal server error.',
      error: error.message,
    });
  }
};

// Function to download the sample file
export const sampleTemplate = async (req, res) => {
  const { mode } = req.body;
  const requiredFieldsCheck = await validateRequiredFields(
    { mode },
    ['mode'],
    '',
    'sampleTemplate',
    logger
  );

  if (!requiredFieldsCheck?.success) {
    return res.status(400).json({ success: false, message: requiredFieldsCheck?.message });
  }
  // mode:
  // SpecialInitialRedeemBonus
  // IsManual2
  // IsManual3
  try {
    const filePath = path.resolve('uploads', 'sampleTemplate', `${mode}.xlsx`);
    if (fs.existsSync(filePath)) {
      res.download(filePath, `${mode}.xlsx`, (err) => {
        if (err) {
          console.error('Error downloading file:', err);
          res
            .status(500)
            .json({ success: false, message: 'Error downloading file', error: err.message });
        }
      });
    } else {
      console.error('File not found at:', filePath);
      logger.error(`${mode} Sample file not found at:`, filePath);
      res.status(404).json({ success: false, message: `${mode} Sample file not found` });
    }
  } catch (error) {
    console.error('Error in downloading sample file:', error.message);
    res.status(500).json({ success: false, message: 'Internal server error' });
  }
};

// api reponsive function
export const updateLeadIds = async (req, res) => {
  const { userId, userRole, password, vjopIds, salesAppIds } = req.body;

  const { vjop_sales_app_lead_id = null, vjop_lead_display_id = null } = vjopIds || {};
  const { sales_app_lead_id = null, sales_app_lead_display_id = null } = salesAppIds || {};

  const hardcodedHash = process.env.LOCAL_FUNCTION_PASSWORD;
  const startTime = Date.now();

  const requiredFieldsCheck = await validateRequiredFields(
    {
      userId,
      userRole,
      password,
      vjop_sales_app_lead_id,
      vjop_lead_display_id,
      sales_app_lead_id,
      sales_app_lead_display_id,
    },
    [
      'userId',
      'userRole',
      'password',
      'vjop_sales_app_lead_id',
      'vjop_lead_display_id',
      'sales_app_lead_id',
      'sales_app_lead_display_id',
    ],
    'Lead Sales App ID Update',
    'updateLeadIds',
    logger
  );

  if (!requiredFieldsCheck?.success) {
    return res.status(400).json({ success: false, message: requiredFieldsCheck?.message });
  }

  const isPasswordValid = await bcrypt.compare(password, hardcodedHash);
  if (!isPasswordValid) {
    return res.status(401).json({
      success: false,
      message: 'Invalid password. Unauthorized access.',
    });
  }

  let pool;
  let transaction;
  let adminUserId = null;
  let adminUserRole = null;

  try {
    pool = await connectToDatabase();
    transaction = new sql.Transaction(pool);
    await transaction.begin();

    adminUserId = userId;
    adminUserRole = userRole;

    // 🔍 1. Validate that VJOP lead exists
    const existingVjopLeadQuery = await transaction
      .request()
      .input('vjop_sales_app_lead_id', sql.NVarChar, vjop_sales_app_lead_id)
      .input('vjop_lead_display_id', sql.NVarChar, vjop_lead_display_id).query(`
        SELECT id, user_id FROM leads 
        WHERE sales_app_lead_id = @vjop_sales_app_lead_id 
          AND sales_app_lead_display_id = @vjop_lead_display_id
      `);

    if (existingVjopLeadQuery.recordset.length === 0) {
      const msg = `No lead found with VJOP.`;
      console.error(msg);

      const logBody = {
        application: 'leadService',
        environment: process.env.NODE_ENV || 'development',
        correlation_id: null,
        user_id: adminUserId,
        user_role: adminUserRole,
        event_type: 'LEAD_UPDATE',
        entity_type: 'leads',
        entity_id: vjop_sales_app_lead_id,
        action: 'UPDATE_LEAD_IDS',
        request_data: JSON.stringify({ vjopIds, salesAppIds }),
        response_data: JSON.stringify({ message: msg }),
        status_code: 404,
        duration_ms: Date.now() - startTime,
        remarks: 'No lead found in VJOP',
        severity: 'WARN',
        changed_by: 'system',
      };
      await logGlobalEvent(logBody);

      await transaction.rollback();
      return res.status(404).json({
        success: false,
        message: msg,
        vjop_sales_app_lead_id: vjop_sales_app_lead_id,
        vjop_lead_display_id: vjop_lead_display_id,
      });
    }

    const targetLeadId = existingVjopLeadQuery.recordset[0].id;

    // ⚠️ 2. Ensure the new SalesApp IDs don’t already exist
    const duplicateCheck = await transaction
      .request()
      .input('sales_app_lead_id', sql.NVarChar, sales_app_lead_id)
      .input('sales_app_lead_display_id', sql.NVarChar, sales_app_lead_display_id).query(`
        SELECT id, sales_app_lead_id, sales_app_lead_display_id 
        FROM leads 
        WHERE sales_app_lead_id = @sales_app_lead_id 
           OR sales_app_lead_display_id = @sales_app_lead_display_id
      `);

    if (duplicateCheck.recordset.length > 0) {
      const existing = duplicateCheck.recordset[0];
      const msg = `Lead already exists.`;
      console.error(msg);

      const logBody = {
        application: 'leadService',
        environment: process.env.NODE_ENV || 'development',
        correlation_id: null,
        user_id: adminUserId,
        user_role: adminUserRole,
        event_type: 'LEAD_UPDATE',
        entity_type: 'leads',
        entity_id: vjop_sales_app_lead_id,
        action: 'UPDATE_LEAD_IDS',
        request_data: JSON.stringify({ vjopIds, salesAppIds }),
        response_data: JSON.stringify({ message: msg }),
        status_code: 409,
        duration_ms: Date.now() - startTime,
        remarks: 'Lead already exists',
        severity: 'WARN',
        changed_by: 'system',
      };
      await logGlobalEvent(logBody);

      await transaction.rollback();
      return res.status(409).json({ success: false, message: msg, existingLead: existing });
    }

    // ✏️ 3. Perform the update
    const updateQuery = await transaction
      .request()
      .input('id', sql.Int, targetLeadId)
      .input('sales_app_lead_id', sql.NVarChar, sales_app_lead_id)
      .input('sales_app_lead_display_id', sql.NVarChar, sales_app_lead_display_id).query(`
        UPDATE leads 
        SET sales_app_lead_id = @sales_app_lead_id, 
            sales_app_lead_display_id = @sales_app_lead_display_id
        OUTPUT inserted.*
        WHERE id = @id
      `);

    if (updateQuery.rowsAffected[0] === 0) {
      const msg = ' Failed to update Lead Sales App IDs.';

      const logBody = {
        application: 'leadService',
        environment: process.env.NODE_ENV || 'development',
        correlation_id: null,
        user_id: adminUserId,
        user_role: adminUserRole,
        event_type: 'LEAD_UPDATE',
        entity_type: 'leads',
        entity_id: targetLeadId,
        action: 'UPDATE_LEAD_IDS',
        request_data: JSON.stringify({ vjopIds, salesAppIds }),
        response_data: JSON.stringify({ message: msg }),
        status_code: 500,
        duration_ms: Date.now() - startTime,
        remarks: 'Failed to update Lead',
        severity: 'ERROR',
        changed_by: 'system',
      };
      await logGlobalEvent(logBody);

      await transaction.rollback();
      return res.status(500).json({ success: false, message: msg });
    }

    await transaction.commit();

    const successMsg = `sales_app_lead_id and sales_app_lead_display_id updated successfully for Sales_app_lead_id: ${vjop_sales_app_lead_id}`;

    // 🟢 Log success
    const loggerSuccessBody = {
      application: 'leadService',
      environment: process.env.NODE_ENV || 'development',
      correlation_id: null,
      user_id: adminUserId,
      user_role: adminUserRole,
      event_type: 'LEAD_UPDATE',
      entity_type: 'leads',
      entity_id: targetLeadId,
      action: 'UPDATE_LEAD_IDS',
      request_data: JSON.stringify({ vjopIds, salesAppIds }),
      response_data: JSON.stringify(updateQuery.recordset[0]),
      status_code: 200,
      duration_ms: Date.now() - startTime,
      remarks: 'Lead Sales App Ids updated successfully',
      severity: 'INFO',
      changed_by: 'system',
    };
    await logGlobalEvent(loggerSuccessBody);

    return res.status(200).json({
      success: true,
      message: successMsg,
      updatedLead: updateQuery.recordset[0],
    });
  } catch (err) {
    if (transaction) await transaction.rollback();
    console.error('🔥 Error updating Lead Sales App ID:', err.message);

    // 🔴 Log failure
    const loggerFailedBody = {
      application: 'leadService',
      environment: process.env.NODE_ENV || 'development',
      correlation_id: null,
      user_id: adminUserId,
      user_role: adminUserRole,
      event_type: 'LEAD_UPDATE',
      entity_type: 'leads',
      entity_id: vjop_sales_app_lead_id || null,
      action: 'UPDATE_LEAD_IDS',
      request_data: JSON.stringify({ vjopIds, salesAppIds }),
      response_data: JSON.stringify({ error: err }),
      status_code: 500,
      duration_ms: Date.now() - startTime,
      error_message: err.message,
      remarks: 'Lead Sales App ID update failed due to error',
      severity: 'ERROR',
      changed_by: 'system',
    };
    await logGlobalEvent(loggerFailedBody);

    return res.status(500).json({
      success: false,
      message: 'Internal Server Error',
      error: err.message,
    });
  }
};
