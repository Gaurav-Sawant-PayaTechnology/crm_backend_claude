import sql from 'mssql';

import connectToFosDatabase from '../../db/dbFOSConfig.js';
import pgPool from '../../db/dbPgAdmin.js';
import { fos_verifyAgreementDoneFromFarvision } from '../../fosCreditLeadAgreementPoints/fosCreditLeadAgreementPoints.js';

const BATCH_SIZE = 100; // Adjust the batch size as needed (e.g., 100, 200, etc.)
// synced all fos from sales app
// export const syncFOSFromSalesApp = async (req, res) => {
//   console.log('⏳ syncFOSFromSalesApp controller called...');

//   try {
//     const pool = await connectToFosDatabase(); // Connect to MSSQL fos database
//     const pgClient = await pgPool.connect(); // Connect to the source PostgreSQL DB
//     console.log('Connected to database: ' + pool.config.database);

//     // Fetch the FOS records from the Sales App (PostgreSQL)
//     const result = await pgClient.query(`
//       SELECT
//         "fosId",
//         "name",
//         "contactNumber" AS "contactNumber",
//         "email",
//         "fosDisplayId" AS "fosDisplayId",
//         "cpId" AS "cpId",
//         "bankAccountHolderName" AS "bankAccountHolderName",
//         "bankAccountNumber" AS "bankAccountNumber",
//         "bankIFSCCode" AS "bankIFSCCode",
//         "bankBranchName" AS "bankBranchName",
//         "created_at",
//         "approvalStatus"
//       FROM public."FOS"
//     `);

//     const salesAppFOSList = result.rows;
//     console.log(`✅ Fetched ${salesAppFOSList.length} FOS records from Sales App`);

//     // Log the first 10 rows
//     const first10Records = salesAppFOSList.slice(0, 10); // Extract the first 10 records
//     console.log('First 10 FOS records:', first10Records);

//     // Function to handle inserting a batch of records
//     const insertBatch = async (batch) => {
//       for (const fos of batch) {
//         const { fosDisplayId, fosId } = fos;

//         // Step 0: Check if FOS already exists in 'fos' table
//         const existingFosResult = await pool
//           .request()
//           .input('fos_sales_app_id', sql.NVarChar, fosId)
//           .query(`SELECT id FROM fos WHERE fos_sales_app_id = @fos_sales_app_id`);

//         if (existingFosResult.recordset.length > 0) {
//           console.log(`⏭️ Skipping existing FOS: ${fosDisplayId}`);

//           // Optionally: update bank details if you want to keep them current
//           // Continue with updating bank details below or skip entirely
//           // For example, update bank details here if needed
//           continue; // Skip to next fos record if no update needed
//         }

//         // Step 1: Insert FOS into 'fos' table
//         await pool
//           .request()
//           .input('fos_sales_app_id', sql.NVarChar, fosId)
//           .input('name', sql.NVarChar, fos.name)
//           .input('mobile', sql.NVarChar, fos.contactNumber)
//           .input('email', sql.NVarChar, fos.email || null)
//           .input('created_at', sql.BigInt, fos.created_at || 0)
//           .input('fos_sales_app_display_id', sql.NVarChar, fosDisplayId)
//           .input('cp_id', sql.NVarChar, fos.cpId || null)
//           .input('approval_status', sql.NVarChar, fos.approvalStatus || 'pending').query(`
//         INSERT INTO fos (
//           fos_sales_app_id, name, mobile, email, created_at,
//           fos_sales_app_display_id, cp_id, approval_status
//         ) VALUES (
//           @fos_sales_app_id, @name, @mobile, @email, @created_at,
//           @fos_sales_app_display_id, @cp_id, @approval_status
//         )
//       `);

//         console.log(`✅ Inserted FOS: ${fosDisplayId}`);

//         // Step 2: Check if bank details exist for this fos_sales_app_id
//         const existingBankDetails = await pool
//           .request()
//           .input('fos_sales_app_id', sql.NVarChar, fosId)
//           .query(`SELECT id FROM fos_bank_details WHERE fos_sales_app_id = @fos_sales_app_id`);

//         if (existingBankDetails.recordset.length > 0) {
//           console.log(`⏭️ Skipping existing bank details for: ${fosDisplayId}`);
//           continue; // Skip bank details insertion if exists
//         }

//         // Step 3: Insert bank details
//         // (Validate bankAccountNumber within BIGINT range as before)
//         const accountNumber =
//           typeof fos.bankAccountNumber === 'number' &&
//           fos.bankAccountNumber >= -9223372036854775808 &&
//           fos.bankAccountNumber <= 9223372036854775807
//             ? fos.bankAccountNumber
//             : 0;

//         await pool
//           .request()
//           .input('fos_sales_app_id', sql.NVarChar, fosId)
//           .input('account_number', sql.BigInt, accountNumber)
//           .input('branch_name', sql.NVarChar, fos.bankBranchName || null)
//           .input('ifsc_code', sql.NVarChar, fos.bankIFSCCode || null)
//           .input('bank_account_holder_name', sql.NVarChar, fos.bankAccountHolderName || null)
//           .query(`
//         INSERT INTO fos_bank_details (
//           fos_sales_app_id, account_number, branch_name,
//           IFSC_code, bank_account_holder_name
//         ) VALUES (
//           @fos_sales_app_id, @account_number, @branch_name,
//           @ifsc_code, @bank_account_holder_name
//         )
//       `);

//         console.log(`✅ Inserted FOS Bank Details: ${fosDisplayId}`);

//         // Step 4: Update fos_bank_details with fos_user_id as before
//         const fosUserIdResult = await pool
//           .request()
//           .input('fos_sales_app_id', sql.NVarChar, fosId)
//           .query(`SELECT id FROM fos WHERE fos_sales_app_id = @fos_sales_app_id`);

//         const fosUserId =
//           fosUserIdResult.recordset.length > 0 ? fosUserIdResult.recordset[0].id : null;

//         if (!fosUserId) {
//           console.log(
//             `Skipping fos_bank_details update for ${fosDisplayId}: No fos_user_id found.`
//           );
//           continue;
//         }

//         await pool
//           .request()
//           .input('fos_sales_app_id', sql.NVarChar, fosId)
//           .input('fos_user_id', sql.Int, fosUserId).query(`
//         UPDATE fos_bank_details
//         SET fos_user_id = @fos_user_id
//         WHERE fos_sales_app_id = @fos_sales_app_id
//       `);

//         console.log(`✅ Updated fos_bank_details with fos_user_id for ${fosDisplayId}`);
//       }
//     };

//     // Split the data into batches and process each batch sequentially
//     const BATCH_SIZE = 100; // Adjust the batch size as needed
//     for (let i = 0; i < salesAppFOSList.length; i += BATCH_SIZE) {
//       const batch = salesAppFOSList.slice(i, i + BATCH_SIZE);
//       await insertBatch(batch); // Process each batch one by one
//       console.log(`✅ Processed batch ${Math.floor(i / BATCH_SIZE) + 1}`);
//     }

//     pgClient.release(); // Release the connection to PostgreSQL

//     return res.status(200).json({
//       success: true,
//       message: '✅ FOS sync from Sales App completed successfully.',
//     });
//   } catch (err) {
//     console.error('❌ Error during FOS sync:', err.message);
//     return res.status(500).json({
//       success: false,
//       message: 'FOS sync from Sales App failed.',
//       error: err.message,
//     });
//   }
// };
//sync fos with pan in fos table

//added fos manually
export const syncFos = async (req, res) => {
  const records = Array.isArray(req.body) ? req.body : [req.body];
  const results = [];

  try {
    const pool = await connectToFosDatabase();

    for (const record of records) {
      const { fos_sales_app_id, fos_details } = record;

      if (!fos_sales_app_id || !fos_details?.fos_sales_app_display_id) {
        results.push({
          fos_sales_app_id: fos_sales_app_id || 'undefined',
          success: false,
          message: 'fos_sales_app_id and fos_sales_app_display_id are required.',
        });
        continue;
      }

      const {
        name,
        contactNumber,
        email,
        createdAt,
        fos_sales_app_display_id,
        cpId,
        approvalStatus,
        pannumber,
        bankAccountHolderName,
        bankAccountNumber,
        bankIFSCCode,
        bankBranchName,
        bankName,
      } = fos_details;

      try {
        // Check if FOS already exists
        const existing = await pool
          .request()
          .input('fos_sales_app_id', sql.NVarChar, fos_sales_app_id.trim())
          .query(`SELECT id FROM fos WHERE fos_sales_app_id = @fos_sales_app_id`);

        const isUpdate = existing.recordset.length > 0;

        const sharedInputs = pool
          .request()
          .input('fos_sales_app_id', sql.NVarChar, fos_sales_app_id.trim())
          .input('name', sql.NVarChar, name || '')
          .input('mobile', sql.NVarChar, contactNumber || '')
          .input('email', sql.NVarChar, email || null)
          .input('created_at', sql.BigInt, createdAt ? parseInt(createdAt) : Date.now())
          .input('fos_sales_app_display_id', sql.NVarChar, fos_sales_app_display_id)
          .input('cp_id', sql.NVarChar, cpId || null)
          .input('approval_status', sql.NVarChar, approvalStatus || null)
          .input('PAN', sql.NVarChar, pannumber || null);

        if (isUpdate) {
          console.log(`(fos) 🔄 Updating FOS: ${fos_sales_app_id}`);
          await sharedInputs.query(`
            UPDATE fos SET
              name = @name,
              mobile = @mobile,
              email = @email,
              created_at = @created_at,
              fos_sales_app_display_id = @fos_sales_app_display_id,
              cp_id = @cp_id,
              approval_status = @approval_status,
              PAN = @PAN
            WHERE fos_sales_app_id = @fos_sales_app_id
          `);

          results.push({
            fos_sales_app_id,
            success: true,
            message: '✅ FOS record updated successfully.',
          });
        } else {
          console.log(`(fos) ➕ Inserting new FOS: ${fos_sales_app_id}`);
          await sharedInputs.query(`
            INSERT INTO fos (
              fos_sales_app_id, name, mobile, email, created_at,
              fos_sales_app_display_id, cp_id, approval_status, PAN
            )
            VALUES (
              @fos_sales_app_id, @name, @mobile, @email, @created_at,
              @fos_sales_app_display_id, @cp_id, @approval_status, @PAN
            )
          `);

          results.push({
            fos_sales_app_id,
            success: true,
            message: '✅ FOS record inserted successfully.',
          });
        }

        // --- Optional: Insert Bank Details (commented for now) ---
        /*
        let safeAccountNumber = bankAccountNumber || 0;
        if (
          safeAccountNumber < -9223372036854775808 ||
          safeAccountNumber > 9223372036854775807
        ) {
          safeAccountNumber = 0;
        }

        await pool
          .request()
          .input('fos_sales_app_id', sql.NVarChar, fos_sales_app_id.trim())
          .input('bank_name', sql.NVarChar, bankName || null)
          .input('account_number', sql.BigInt, safeAccountNumber)
          .input('branch_name', sql.NVarChar, bankBranchName || null)
          .input('ifsc_code', sql.NVarChar, bankIFSCCode || null)
          .input('bank_account_holder_name', sql.NVarChar, bankAccountHolderName || null)
          .input('pannumber', sql.NVarChar, pannumber || null)
          .query(`
            INSERT INTO fos_bank_details (
              fos_sales_app_id, bank_name, account_number, branch_name,
              IFSC_code, bank_account_holder_name, pannumber
            )
            VALUES (
              @fos_sales_app_id, @bank_name, @account_number, @branch_name,
              @ifsc_code, @bank_account_holder_name, @pannumber
            )
          `);
        */

        // Link `fos_user_id` to fos_bank_details
        const userRes = await pool
          .request()
          .input('fos_sales_app_id', sql.NVarChar, fos_sales_app_id.trim())
          .query(`SELECT id FROM fos WHERE fos_sales_app_id = @fos_sales_app_id`);

        const fos_user_id = userRes.recordset.length > 0 ? userRes.recordset[0].id : null;

        if (fos_user_id) {
          await pool
            .request()
            .input('fos_user_id', sql.Int, fos_user_id)
            .input('fos_sales_app_id', sql.NVarChar, fos_sales_app_id.trim()).query(`
              UPDATE fos_bank_details
              SET fos_user_id = @fos_user_id
              WHERE fos_sales_app_id = @fos_sales_app_id
            `);
        }
      } catch (innerErr) {
        console.error(`(fos) ❌ Error syncing FOS ${fos_sales_app_id}:`, innerErr.message);
        results.push({
          fos_sales_app_id,
          success: false,
          message: '❌ Failed to insert/update FOS.',
          error: innerErr.message,
        });
      }
    }

    return res.status(200).json({ success: true, results });
  } catch (outerErr) {
    console.error('(fos) ❌ DB connection failed:', outerErr.message);
    return res.status(500).json({
      success: false,
      message: 'Top-level DB connection error.',
      error: outerErr.message,
    });
  }
};

export const fosSyncLeadAllotment = async (req, res) => {
  console.log('(fos) fosSyncLeadAllotment controller called...', req.body);
  const { salesAppLeadId, allotmentStatus } = req.body;

  if (!salesAppLeadId) {
    return res.status(400).json({
      success: false,
      message: 'salesAppLeadId is required.',
    });
  }

  if (!allotmentStatus) {
    return res.status(400).json({
      success: false,
      message: 'allotmentStatus is required.',
    });
  }

  const pool = await connectToFosDatabase();

  try {
    // Step 1: Get fos_lead_id and fos_sales_app_id from fos_leads
    const leadResult = await pool.request().input('sales_app_lead_id', salesAppLeadId).query(`
        SELECT id AS fos_lead_id, fos_sales_app_id
        FROM fos_leads
        WHERE sales_app_lead_id = @sales_app_lead_id
      `);

    if (leadResult.recordset.length === 0) {
      return res.status(404).json({ message: 'FOS Lead not found' });
    }

    const fos_lead_id = leadResult.recordset[0].fos_lead_id;
    const fos_sales_app_id = leadResult.recordset[0].fos_sales_app_id;

    // Step 2: Get fos_user_id from fos table using fos_sales_app_id
    const userResult = await pool
      .request()
      .input('fos_sales_app_id', fos_sales_app_id)
      .query(`SELECT id FROM fos WHERE fos_sales_app_id = @fos_sales_app_id`);

    const fos_user_id = userResult.recordset.length > 0 ? userResult.recordset[0].id : null;

    if (!fos_user_id) {
      return res.status(404).json({ message: 'FOS User not found' });
    }

    // Step 3: Extract allotment details
    const {
      allotmentId,
      unitCost: { bsp, sdr, gst, total },
      status,
      unitNo,
      wingName,
      projectName,
      farvisionUnitId,
      projectId,
      farvisionBuId,
      bookingId,
      dateCreated,
      dateModified,
    } = allotmentStatus;

    // Step 4: Prevent duplicate 'Agreement done' entries
    const unitConflict = await pool.request().input('farvisionUnitId', farvisionUnitId || 0).query(`
        SELECT COUNT(*) AS count
        FROM fos_lead_allotments
        WHERE farvisionUnitId = @farvisionUnitId AND status = 'Agreement done'
      `);

    if (unitConflict.recordset[0].count > 0) {
      return res.status(409).json({
        message: 'This unit already exists with Agreement Done status',
        success: false,
      });
    }

    // Step 5: Check for existing allotment
    const existsCheck = await pool.request().input('allotmentId', allotmentId || '').query(`
        SELECT COUNT(*) AS count
        FROM fos_lead_allotments
        WHERE allotmentId = @allotmentId
      `);

    // Step 6: Prepare shared inputs
    const sharedInputs = pool
      .request()
      .input('allotmentId', allotmentId || '')
      .input('bsp', bsp || 0)
      .input('sdr', sdr || 0)
      .input('gst', gst || 0)
      .input('total', total || 0)
      .input('status', status || '')
      .input('unitNo', unitNo || '')
      .input('wingName', wingName || '')
      .input('projectName', projectName || '')
      .input('farvisionUnitId', farvisionBuId || 0)
      .input('fos_lead_id', fos_lead_id)
      .input('fos_sales_app_id', fos_sales_app_id)
      .input('sales_app_lead_id', salesAppLeadId)
      .input('sales_app_project_id', projectId || 0)
      .input('farvisionBuId', farvisionBuId || 0)
      .input('bookingId', bookingId || null)
      .input('fos_user_id', fos_user_id)
      .input('date_created', dateCreated ? new Date(dateCreated) : new Date())
      .input('date_modified', dateModified ? new Date(dateModified) : new Date());

    // Step 7: Update or Insert
    if (existsCheck.recordset[0].count > 0) {
      console.log('(fos) FOS ALLOTMENT FOUND, UPDATING...', allotmentId);
      await sharedInputs.query(`
        UPDATE fos_lead_allotments
        SET bsp = @bsp, sdr = @sdr, gst = @gst, total = @total, status = @status,
            unitNo = @unitNo, wingName = @wingName, projectName = @projectName,
            farvisionUnitId = @farvisionUnitId, fos_lead_id = @fos_lead_id,
            fos_sales_app_id = @fos_sales_app_id, sales_app_lead_id = @sales_app_lead_id,
            date_modified = @date_modified, date_created = @date_created,
            sales_app_project_id = @sales_app_project_id,
            farvisionBuId = @farvisionBuId, booking_id = @bookingId,
            fos_user_id = @fos_user_id
        WHERE allotmentId = @allotmentId
      `);
    } else {
      console.log('(fos) FOS ALLOTMENT NOT FOUND, INSERTING...', allotmentId);
      await sharedInputs.query(`
        INSERT INTO fos_lead_allotments (
          allotmentId, bsp, sdr, gst, total, status, unitNo, wingName,
          projectName, farvisionUnitId, fos_lead_id, fos_sales_app_id,
          sales_app_lead_id, sales_app_project_id, farvisionBuId,
          booking_id, fos_user_id, date_created, date_modified
        )
        VALUES (
          @allotmentId, @bsp, @sdr, @gst, @total, @status, @unitNo, @wingName,
          @projectName, @farvisionUnitId, @fos_lead_id, @fos_sales_app_id,
          @sales_app_lead_id, @sales_app_project_id, @farvisionBuId,
          @bookingId, @fos_user_id, @date_created, @date_modified
        )
      `);
    }

    // Step 8: Check for reward status
    // const rewardCheck = await pool.request().input('allotmentId', allotmentId).query(`
    //     SELECT is_reward_added
    //     FROM fos_lead_allotments
    //     WHERE allotmentId = @allotmentId
    //   `);

    // const isRewardAdded = rewardCheck.recordset[0]?.is_reward_added;

    // if (isRewardAdded) {
    if (status?.toLowerCase() === 'agreement done' && bookingId > 0) {
      console.log('(fos) Calling FOS CREDIT POINTS LOGIC...');
      // await fos_verifyAgreementDoneFromFarvision();
    }
    // }

    return res.status(200).json({
      success: true,
      message: `FOS Allotment Sync Successful for Allotment ID: ${allotmentId}`,
    });
  } catch (err) {
    console.error(`(fos) FOS Sync failed: ${err.message}`, err.message);
    return res
      .status(500)
      .json({ success: false, message: 'FOS Allotment Sync Failed.', error: err.message });
  }
};

export const fosSyncLeads = async (req, res) => {
  console.log('(fos) fosSyncLeads controller called...');

  const { salesAppLeadId, leadDetails } = req.body;

  if (!salesAppLeadId) {
    return res.status(400).json({ success: false, message: 'salesAppLeadId is required.' });
  }

  if (!leadDetails) {
    return res.status(400).json({ success: false, message: 'leadDetails is required.' });
  }

  const {
    name,
    mobile,
    email,
    fos_sales_app_id,
    unit_id,
    project_id,
    unit_type,
    status,
    booking_id,
    sales_app_lead_display_id,
    referred_projects,
    lead_pan,
    lead_name_asper_pan,
    createdAt,
  } = leadDetails;

  if (!name || !mobile || !fos_sales_app_id) {
    return res
      .status(400)
      .json({ success: false, message: 'Required fields: name, mobile, fos_sales_app_id' });
  }

  try {
    const pool = await connectToFosDatabase();

    // Fetch fos_user_id from fos table
    const userResult = await pool
      .request()
      .input('fos_sales_app_id', sql.NVarChar, fos_sales_app_id)
      .query(`SELECT id FROM fos WHERE fos_sales_app_id = @fos_sales_app_id`);

    const fos_user_id = userResult.recordset.length > 0 ? userResult.recordset[0].id : null;

    if (!fos_user_id) {
      return res.status(404).json({ success: false, message: 'FOS User not found.' });
    }

    // Check if lead already exists
    const leadCheck = await pool
      .request()
      .input('sales_app_lead_id', sql.NVarChar, salesAppLeadId)
      .query(`SELECT id FROM fos_leads WHERE sales_app_lead_id = @sales_app_lead_id`);

    const isUpdate = leadCheck.recordset.length > 0;

    const sharedInputs = pool
      .request()
      .input('sales_app_lead_id', salesAppLeadId)
      .input('sales_app_lead_display_id', sales_app_lead_display_id || null)
      .input('name', name)
      .input('mobile', mobile)
      .input('email', email || null)
      .input('fos_sales_app_id', fos_sales_app_id)
      .input('unit_id', unit_id || 0)
      .input('project_id', project_id || 0)
      .input('unit_type', unit_type || null)
      .input('status', status || null)
      .input('booking_id', booking_id || null)
      .input('referred_projects', referred_projects || null)
      .input('lead_pan', lead_pan || null)
      .input('lead_name_asper_pan', lead_name_asper_pan || null)
      .input('fos_user_id', fos_user_id)
      .input('created_at', createdAt ? new Date(createdAt) : new Date());

    if (isUpdate) {
      console.log(`(fos) Updating lead for salesAppLeadId: ${salesAppLeadId}`);
      await sharedInputs.query(`
        UPDATE fos_leads SET
          name = @name,
          mobile = @mobile,
          email = @email,
          fos_sales_app_id = @fos_sales_app_id,
          unit_id = @unit_id,
          project_id = @project_id,
          unit_type = @unit_type,
          status = @status,
          booking_id = @booking_id,
          referred_projects = @referred_projects,
          lead_pan = @lead_pan,
          lead_name_asper_pan = @lead_name_asper_pan,
          sales_app_lead_display_id = @sales_app_lead_display_id,
          created_at = @created_at,
          fos_user_id = @fos_user_id
        WHERE sales_app_lead_id = @sales_app_lead_id
      `);

      return res.status(200).json({ success: true, message: 'Lead updated successfully.' });
    } else {
      console.log(`(fos) Inserting new lead for salesAppLeadId: ${salesAppLeadId}`);
      await sharedInputs.query(`
        INSERT INTO fos_leads (
          sales_app_lead_id, sales_app_lead_display_id, name, mobile, email, fos_sales_app_id,
          unit_id, project_id, unit_type, status, booking_id,
          referred_projects, lead_pan, lead_name_asper_pan, created_at, fos_user_id
        ) VALUES (
          @sales_app_lead_id, @sales_app_lead_display_id, @name, @mobile, @email, @fos_sales_app_id,
          @unit_id, @project_id, @unit_type, @status, @booking_id,
          @referred_projects, @lead_pan, @lead_name_asper_pan, @created_at, @fos_user_id
        )
      `);

      return res.status(200).json({ success: true, message: 'Lead inserted successfully.' });
    }
  } catch (err) {
    console.error('(fos) fosSyncLeads error:', err.message);
    return res.status(500).json({ success: false, message: 'FOS Lead sync failed.' });
  }
};
// sync fos lead status
export const fosSyncLeadStatus = async (req, res) => {
  try {
    const { salesAppLeadId, leadStatus } = req.body;
    const cleanedSalesAppLeadId = salesAppLeadId?.trim();
    console.log('(fos) Raw salesAppLeadId:', salesAppLeadId);
    console.log('(fos) Raw leadStatus:', leadStatus);

    if (!cleanedSalesAppLeadId || !leadStatus?.trim()) {
      return res.status(400).json({
        success: false,
        message: 'Missing salesAppLeadId or leadStatus.',
      });
    }

    console.log('(fos) FOS syncLeadStatus called with:', cleanedSalesAppLeadId, leadStatus);

    const pool = await connectToFosDatabase();

    const result = await pool.request().input('sales_app_lead_id', cleanedSalesAppLeadId).query(`
        SELECT id AS fos_lead_id, fos_sales_app_id
        FROM fos_leads
        WHERE sales_app_lead_id = @sales_app_lead_id
      `);

    if (result.recordset.length === 0) {
      return res.status(404).json({ success: false, message: 'FOS Lead not found' });
    }

    const { fos_lead_id, fos_sales_app_id } = result.recordset[0];

    await pool
      .request()
      .input('sales_app_lead_id', cleanedSalesAppLeadId)
      .input('leadStatus', leadStatus.trim()).query(`
        UPDATE fos_leads
        SET status = @leadStatus
        WHERE sales_app_lead_id = @sales_app_lead_id
      `);

    console.log(
      `(fos) ✔️ Status updated to '${leadStatus}' for FOS Lead: ${cleanedSalesAppLeadId}`
    );

    return res.status(200).json({
      success: true,
      message: 'FOS leadStatus sync successful.',
      fos_lead_id,
      fos_sales_app_id,
    });
  } catch (error) {
    console.error('(fos) FOS syncLeadStatus failed:', error.message);
    return res.status(500).json({
      success: false,
      message: 'FOS leadStatus sync failed.',
    });
  }
};

// export const syncFosApprovalStatus = async (req, res) => {
//   const entries = Array.isArray(req.body) ? req.body : [req.body];
//   const results = [];

//   try {
//     const pool = await connectToFosDatabase();

//     for (const entry of entries) {
//       const { fos_sales_app_id, approvalStatus } = entry;

//       if (!fos_sales_app_id || !approvalStatus) {
//         results.push({
//           fos_sales_app_id: fos_sales_app_id || 'undefined',
//           success: false,
//           message: 'Missing fos_sales_app_id or approvalStatus',
//         });
//         continue;
//       }

//       try {
//         const check = await pool
//           .request()
//           .input('fos_sales_app_id', sql.NVarChar, fos_sales_app_id.trim())
//           .query(`SELECT id FROM fos WHERE fos_sales_app_id = @fos_sales_app_id`);

//         if (check.recordset.length === 0) {
//           results.push({
//             fos_sales_app_id,
//             success: false,
//             message: 'FOS record not found.',
//           });
//           continue;
//         }

//         await pool
//           .request()
//           .input('fos_sales_app_id', sql.NVarChar, fos_sales_app_id.trim())
//           .input('approval_status', sql.NVarChar, approvalStatus)
//           .query(`
//             UPDATE fos
//             SET approval_status = @approval_status
//             WHERE fos_sales_app_id = @fos_sales_app_id
//           `);

//         results.push({
//           fos_sales_app_id,
//           success: true,
//           message: '✅ approvalStatus updated successfully.',
//         });
//       } catch (updateErr) {
//         console.error(`❌ Update failed for ${fos_sales_app_id}:`, updateErr.message);
//         results.push({
//           fos_sales_app_id,
//           success: false,
//           message: '❌ Update failed.',
//           error: updateErr.message,
//         });
//       }
//     }

//     return res.status(200).json({ success: true, results });
//   } catch (connErr) {
//     console.error('❌ DB connection failed:', connErr.message);
//     return res.status(500).json({
//       success: false,
//       message: 'Top-level database connection error.',
//       error: connErr.message,
//     });
//   }
// };
// fos lead allotments  whose agreement is done after 1 Aril 2025
// export const syncFosLeadAllotmentsFromSalesApp = async (req, res) => {
//   try {
//     const pgClient = await pgPool.connect();
//     const sqlPool = await sql.connect();

//     const query = `
//       SELECT
//         ap."allotmentPaymentId",
//         ap."created_at",
//         ap."last_updated_at",
//         ap."leadId",
//         ap."status",
//         ap."crmUserId",
//         ap."kycFormFilled",
//         ap."bookingId",
//         ap."unitCost",
//         (ap."unitCost" ->> 'bsp')::numeric AS "bsp",
//         (ap."unitCost" ->> 'sdr')::numeric AS "sdr",
//         (ap."unitCost" ->> 'gst')::numeric AS "gst",
//         (ap."unitCost" ->> 'total')::numeric AS "total",
//         TO_CHAR(TO_TIMESTAMP(ap."created_at" / 1000), 'DD-MM-YYYY') AS "Date",
//         TO_CHAR(TO_TIMESTAMP(ap."last_updated_at" / 1000), 'DD-MM-YYYY') AS "UpdatedDate",
//         (af."agreementStatus" ->> 'agreement_done_status')::boolean AS "agreement_done_status",
//         af."agreementStatus" ->> 'agreement_date' AS "agreement_date",
//         TO_DATE(af."agreementStatus" ->> 'agreement_date', 'DD Month YYYY') AS "agreement_date_converted",
//         l."fosId",
//         cl."allotmentPaymentId" AS "crmLogAllotmentPaymentId",
//         inv."unitNo",
//         inv."projectId",
//         proj."projectName",
//         proj."BuId",
//         w."wingName",
//         inv."farvisionUnitId"
//       FROM public."AllotmentPayment" ap
//       JOIN public."Leads" l ON ap."leadId" = l."leadId"
//       JOIN public."AgreementForm" af ON ap."allotmentPaymentId" = af."allotmentPaymentId"
//       JOIN public."CRMLogs" cl ON ap."allotmentPaymentId" = cl."allotmentPaymentId"
//       JOIN public."Inventory" inv ON ap."unitId" = inv."unitId"
//       JOIN public."Projects" proj ON inv."projectId" = proj."projectId"
//       JOIN public."Wings" w ON inv."projectId" = w."projectId"
//       WHERE
//         l."leadType" = 'CP'
//         AND l."fosId" IS NOT NULL
//         AND af."agreementStatus" IS NOT NULL
//         AND cl."crmStatus" = 'Agreement done'
//         AND (af."agreementStatus" ->> 'agreement_done_status')::boolean = TRUE
//         AND TO_DATE(af."agreementStatus" ->> 'agreement_date', 'DD Month YYYY') >= '2025-04-01'
//       ORDER BY "agreement_date_converted" DESC;
//     `;

//     const pgResult = await pgClient.query(query);
//     const rows = pgResult.rows;

//     // Helper: parse DD-MM-YYYY string to JS Date
//     const parseDate = (str) => {
//       if (!str) return null;
//       const [dd, mm, yyyy] = str.split('-');
//       return new Date(`${yyyy}-${mm}-${dd}T00:00:00Z`);
//     };

//     for (const row of rows) {
//       // Get fos_lead_id from MSSQL fos_leads table by fos_sales_app_id
//       const fosLeadResult = await sqlPool.request()
//         .input('fos_sales_app_id', sql.NVarChar, row.fosId)
//         .query(`SELECT id FROM fos_leads WHERE fos_sales_app_id = @fos_sales_app_id`);

//       const fos_lead_id = fosLeadResult.recordset.length > 0 ? fosLeadResult.recordset[0].id : null;
//       if (!fos_lead_id) {
//         console.log(`Skipping allotment ${row.allotmentPaymentId} — no fos_lead_id for fos_sales_app_id ${row.fosId}`);
//         continue;
//       }

//       // Convert date strings to Date objects
//       const dateCreated = parseDate(row.Date);
//       const dateModified = parseDate(row.UpdatedDate);

//       // Upsert into fos_lead_allotment
//       await sqlPool.request()
//         .input('fos_lead_id', sql.Int, fos_lead_id)
//         .input('sales_app_lead_id', sql.NVarChar, row.leadId)
//         .input('fos_sales_app_id', sql.NVarChar, row.fosId)
//         .input('allotmentId', sql.NVarChar, row.allotmentPaymentId)
//         .input('bsp', sql.Decimal(18, 2), row.bsp)
//         .input('sdr', sql.Decimal(18, 2), row.sdr)
//         .input('gst', sql.Decimal(18, 2), row.gst)
//         .input('total', sql.Decimal(18, 2), row.total)
//         .input('status', sql.NVarChar, row.status)
//         .input('unitNo', sql.NVarChar, row.unitNo)
//         .input('wingName', sql.NVarChar, row.wingName)
//         .input('projectName', sql.NVarChar, row.projectName)
//         .input('farvisionUnitId', sql.NVarChar, row.farvisionUnitId)
//         .input('date_created', sql.DateTime, dateCreated)
//         .input('date_modified', sql.DateTime, dateModified)
//         .input('sales_app_project_id', sql.NVarChar, row.projectId)
//         .input('farvisionBuId', sql.NVarChar, row.BuId)
//         .input('booking_id', sql.NVarChar, row.bookingId)
//         .query(`
//           IF EXISTS (SELECT 1 FROM fos_lead_allotment WHERE allotmentId = @allotmentId)
//           BEGIN
//             UPDATE fos_lead_allotment SET
//               fos_lead_id = @fos_lead_id,
//               sales_app_lead_id = @sales_app_lead_id,
//               fos_sales_app_id = @fos_sales_app_id,
//               bsp = @bsp,
//               sdr = @sdr,
//               gst = @gst,
//               total = @total,
//               status = @status,
//               unitNo = @unitNo,
//               wingName = @wingName,
//               projectName = @projectName,
//               farvisionUnitId = @farvisionUnitId,
//               date_created = @date_created,
//               date_modified = @date_modified,
//               sales_app_project_id = @sales_app_project_id,
//               farvisionBuId = @farvisionBuId,
//               booking_id = @booking_id
//             WHERE allotmentId = @allotmentId
//           END
//           ELSE
//           BEGIN
//             INSERT INTO fos_lead_allotment (
//               fos_lead_id, sales_app_lead_id, fos_sales_app_id, allotmentId,
//               bsp, sdr, gst, total, status, unitNo,
//               wingName, projectName, farvisionUnitId,
//               date_created, date_modified,
//               sales_app_project_id, farvisionBuId, booking_id
//             ) VALUES (
//               @fos_lead_id, @sales_app_lead_id, @fos_sales_app_id, @allotmentId,
//               @bsp, @sdr, @gst, @total, @status, @unitNo,
//               @wingName, @projectName, @farvisionUnitId,
//               @date_created, @date_modified,
//               @sales_app_project_id, @farvisionBuId, @booking_id
//             )
//           END
//         `);
//     }

//     pgClient.release();

//     return res.status(200).json({
//       success: true,
//       message: `Sync completed successfully for ${rows.length} records.`,
//     });
//   } catch (err) {
//     console.error('Sync Error:', err);
//     return res.status(500).json({
//       success: false,
//       message: 'Sync failed.',
//       error: err.message,
//     });
//   }
// };

//fos lead allotments whose allotment is after 1 april 2025

//synced whole fos leads from pgadmin
// export const syncFosLeadsFromSalesApp = async (req, res) => {
//   let pgClient;
//   let sqlPool;

//   try {
//     // Connect to MSSQL fos database
//     sqlPool = await connectToFosDatabase();
//     // Connect to PostgreSQL sales app database
//     pgClient = await pgPool.connect();

//     const query = `
//       SELECT
//         p."personId",
//         p."name",
//         p."contactNumber",
//         p."email",
//         l."leadId",
//         l."userId",
//         l."cpId",
//         l."fosId",
//         l."leadDisplayId",
//         l."leadType",
//         l."created_at",
//         TO_TIMESTAMP(l."created_at" / 1000) AS "createdAtTimestamp",
//         ap."bookingId",
//         ap."status",
//         i."projectId",
//         i."farvisionUnitId",
//         it."type",
//         proj."projectName",
//         bf."panNumber" AS "bookingPanNumber",
//         kd."docHolderName" AS "nameAsPerPan",
//         kd."docNumber" AS "kycPanNumber"
//       FROM public."Person" p
//       INNER JOIN public."Leads" l ON p."personId" = l."personId"
//       LEFT JOIN public."AllotmentPayment" ap ON l."leadId" = ap."leadId"
//       LEFT JOIN public."Inventory" i ON ap."unitId" = i."unitId"
//       LEFT JOIN public."InventoryType" it ON i."inventoryTypeId" = it."inventoryTypeId"
//       LEFT JOIN public."Projects" proj ON i."projectId" = proj."projectId"
//       LEFT JOIN public."BookingForm" bf ON ap."bookingFormId" = bf."bookingFormId"
//       LEFT JOIN public."KycDocuments" kd ON l."leadId" = kd."leadId"
//       WHERE l."leadType" = 'CP'
//         AND l."fosId" IS NOT NULL;
//     `;

//     const pgResult = await pgClient.query(query);
//     const rows = pgResult.rows;

//     for (const row of rows) {
//       // Lookup fos_user_id from MSSQL fos table
//       const fosUserResult = await sqlPool.request()
//         .input('fos_sales_app_id', sql.NVarChar, row.fosId)
//         .query(`SELECT id FROM fos WHERE fos_sales_app_id = @fos_sales_app_id`);

//       const fosUserId = fosUserResult.recordset.length > 0 ? fosUserResult.recordset[0].id : null;

//       if (!fosUserId) {
//         console.log(`Skipping lead ${row.leadId}: No fos_user_id found for fos_sales_app_id ${row.fosId}`);
//         continue;
//       }

//       const createdAt = row.createdAtTimestamp || null;
//       const unitIdValue = row.farvisionUnitId && !isNaN(parseInt(row.farvisionUnitId)) ? parseInt(row.farvisionUnitId) : 0;
//       const projectIdValue = row.projectId && !isNaN(parseInt(row.projectId)) ? parseInt(row.projectId) : null;

//       await sqlPool.request()
//         .input('leadId', sql.NVarChar, row.leadId)
//         .input('name', sql.NVarChar, row.name)
//         .input('contactNumber', sql.NVarChar, row.contactNumber)
//         .input('email', sql.NVarChar, row.email)
//         .input('fosId', sql.NVarChar, row.fosId)
//         .input('unit_id', sql.Int, unitIdValue)
//         .input('created_at', sql.DateTime, createdAt)
//         .input('project_id', sql.Int, projectIdValue)
//         .input('unit_type', sql.NVarChar, row.type)
//         .input('status', sql.NVarChar, row.status)
//         .input('booking_id', sql.Int, row.bookingId)
//         .input('sales_app_lead_display_id', sql.NVarChar, row.leadDisplayId)
//         .input('referred_projects', sql.NVarChar, row.projectName)
//         .input('lead_pan', sql.NVarChar, row.kycPanNumber || row.bookingPanNumber)
//         .input('lead_name_asper_pan', sql.NVarChar, row.nameAsPerPan)
//         .input('fos_user_id', sql.Int, fosUserId)
//         .query(`
//           IF EXISTS (SELECT 1 FROM fos_leads WHERE sales_app_lead_id = @leadId)
//           BEGIN
//             UPDATE fos_leads SET
//               name = @name,
//               mobile = @contactNumber,
//               email = @email,
//               fos_sales_app_id = @fosId,
//               unit_id = @unit_id,
//               created_at = @created_at,
//               project_id = @project_id,
//               unit_type = @unit_type,
//               status = @status,
//               booking_id = @booking_id,
//               sales_app_lead_display_id = @sales_app_lead_display_id,
//               referred_projects = @referred_projects,
//               lead_pan = @lead_pan,
//               lead_name_asper_pan = @lead_name_asper_pan,
//               fos_user_id = @fos_user_id
//             WHERE sales_app_lead_id = @leadId
//           END
//           ELSE
//           BEGIN
//             INSERT INTO fos_leads (
//               name, mobile, email, fos_sales_app_id, unit_id, created_at,
//               project_id, unit_type, status, booking_id,
//               sales_app_lead_id, sales_app_lead_display_id, referred_projects,
//               lead_pan, lead_name_asper_pan, fos_user_id
//             ) VALUES (
//               @name, @contactNumber, @email, @fosId, @unit_id, @created_at,
//               @project_id, @unit_type, @status, @booking_id,
//               @leadId, @sales_app_lead_display_id, @referred_projects,
//               @lead_pan, @lead_name_asper_pan, @fos_user_id
//             )
//           END
//         `);
//     }

//     pgClient.release();

//     return res.status(200).json({
//       success: true,
//       message: `Sync completed successfully for ${rows.length} leads.`,
//     });
//   } catch (err) {
//     if (pgClient) pgClient.release();
//     console.error('Sync Error:', err);
//     return res.status(500).json({
//       success: false,
//       message: 'Sync failed.',
//       error: err.message,
//     });
//   }
// };

//sync fos lead allotments which are after 1 april 2025(created_at)
export const syncFosLeadAllotmentsFromSalesApp = async (req, res) => {
  let pgClient;
  let sqlPool;

  try {
    // Connect to MSSQL fos database
    sqlPool = await connectToFosDatabase();
    // Connect to PostgreSQL sales app database
    pgClient = await pgPool.connect();

    // PostgreSQL query to fetch records with created_at after 1 April 2025
    const query = `
      SELECT 
        ap."allotmentPaymentId",
        ap."created_at",
        TO_TIMESTAMP(ap."created_at" / 1000) AS "createdAtTimestamp",
        ap."last_updated_at",
        TO_TIMESTAMP(ap."last_updated_at" / 1000) AS "lastUpdatedTimestamp",
        ap."leadId",
        ap."status",
        ap."bookingId",
        ap."unitCost",
        (ap."unitCost" ->> 'bsp')::numeric AS "bsp",
        (ap."unitCost" ->> 'sdr')::numeric AS "sdr",
        (ap."unitCost" ->> 'gst')::numeric AS "gst",
        (ap."unitCost" ->> 'total')::numeric AS "total",
        l."fosId",
        inv."unitNo",
        inv."projectId",
        proj."projectName",
        proj."buId",
        w."wingName",
        inv."farvisionUnitId"
      FROM public."AllotmentPayment" ap
      JOIN public."Leads" l ON ap."leadId" = l."leadId"
      JOIN public."Inventory" inv ON ap."unitId" = inv."unitId"
      JOIN public."Projects" proj ON inv."projectId" = proj."projectId"
      JOIN public."Wings" w ON inv."wingId" = w."wingId"
      WHERE 
        TO_TIMESTAMP(ap."created_at" / 1000) >= '2025-04-01'
        AND l."fosId" IS NOT NULL;  -- Only records with fosId not null
    `;

    const pgResult = await pgClient.query(query);
    const rows = pgResult.rows;

    // Helper: Convert DD-MM-YYYY string to JS Date
    const parseDate = (str) => {
      if (!str) return null;
      const [dd, mm, yyyy] = str.split('-');
      return new Date(`${yyyy}-${mm}-${dd}T00:00:00Z`);
    };

    // Iterate over the rows and upsert into MSSQL
    for (const row of rows) {
      // Lookup fos_user_id from MSSQL fos table by fos_sales_app_id
      const fosUserResult = await sqlPool
        .request()
        .input('fos_sales_app_id', sql.NVarChar, row.fosId)
        .query(`SELECT id FROM fos WHERE fos_sales_app_id = @fos_sales_app_id`);

      const fosUserId = fosUserResult.recordset.length > 0 ? fosUserResult.recordset[0].id : null;

      // Lookup fos_lead_id from MSSQL fos_leads table by sales_app_lead_id (leadId)
      const fosLeadResult = await sqlPool
        .request()
        .input('sales_app_lead_id', sql.NVarChar, row.leadId)
        .query(`SELECT id FROM fos_leads WHERE sales_app_lead_id = @sales_app_lead_id`);

      const fosLeadId = fosLeadResult.recordset.length > 0 ? fosLeadResult.recordset[0].id : null;

      if (!fosUserId || !fosLeadId) {
        // console.log(`Skipping lead ${row.leadId}: No fos_user_id or fos_lead_id found`);
        continue;
      }

      const createdAt = row.createdAtTimestamp || null;
      const dateModified = row.lastUpdatedTimestamp || null;

      // Upsert into fos_lead_allotments table
      await sqlPool
        .request()
        .input('sales_app_lead_id', sql.NVarChar, row.leadId)
        .input('fos_sales_app_id', sql.NVarChar, row.fosId)
        .input('allotmentId', sql.NVarChar, row.allotmentPaymentId)
        .input('bsp', sql.Decimal(18, 2), row.bsp)
        .input('sdr', sql.Decimal(18, 2), row.sdr)
        .input('gst', sql.Decimal(18, 2), row.gst)
        .input('total', sql.Decimal(18, 2), row.total)
        .input('status', sql.NVarChar, row.status)
        .input('unitNo', sql.NVarChar, row.unitNo)
        .input('wingName', sql.NVarChar, row.wingName)
        .input('projectName', sql.NVarChar, row.projectName)
        .input('farvisionUnitId', sql.NVarChar, row.farvisionUnitId)
        .input('date_created', sql.DateTime, createdAt)
        .input('date_modified', sql.DateTime, dateModified)
        .input('sales_app_project_id', sql.NVarChar, row.projectId)
        .input('farvisionBuId', sql.NVarChar, row.buId)
        .input('booking_id', sql.NVarChar, row.bookingId)
        .input('fos_user_id', sql.Int, fosUserId)
        .input('fos_lead_id', sql.Int, fosLeadId) // Adding the fos_lead_id
        .query(`
          IF EXISTS (SELECT 1 FROM fos_lead_allotments WHERE allotmentId = @allotmentId)
          BEGIN
            UPDATE fos_lead_allotments SET
              sales_app_lead_id = @sales_app_lead_id,
              fos_sales_app_id = @fos_sales_app_id,
              bsp = @bsp,
              sdr = @sdr,
              gst = @gst,
              total = @total,
              status = @status,
              unitNo = @unitNo,
              wingName = @wingName,
              projectName = @projectName,
              farvisionUnitId = @farvisionUnitId,
              date_created = @date_created,
              date_modified = @date_modified,
              sales_app_project_id = @sales_app_project_id,
              farvisionBuId = @farvisionBuId,
              booking_id = @booking_id,
              fos_user_id = @fos_user_id,  -- Updating fos_user_id
              fos_lead_id = @fos_lead_id  -- Updating fos_lead_id
            WHERE allotmentId = @allotmentId
          END
          ELSE
          BEGIN
            INSERT INTO fos_lead_allotments (
              sales_app_lead_id, fos_sales_app_id, allotmentId, bsp, sdr, gst, total,
              status, unitNo, wingName, projectName, farvisionUnitId,
              date_created, date_modified, sales_app_project_id, farvisionBuId, booking_id,
              fos_user_id, fos_lead_id
            ) VALUES (
              @sales_app_lead_id, @fos_sales_app_id, @allotmentId, @bsp, @sdr, @gst, @total,
              @status, @unitNo, @wingName, @projectName, @farvisionUnitId,
              @date_created, @date_modified, @sales_app_project_id, @farvisionBuId, @booking_id,
              @fos_user_id, @fos_lead_id
            )
          END
        `);
    }

    pgClient.release();

    return res.status(200).json({
      success: true,
      message: `Sync completed successfully for ${rows.length} records.`,
    });
  } catch (err) {
    if (pgClient) pgClient.release();
    console.error('(fos) Sync Error:', err);
    return res.status(500).json({
      success: false,
      message: 'Sync failed.',
      error: err.message,
    });
  }
};

//sync fos leads whose allotments are after 1 april 2025
export const syncFosLeadsFromSalesApp = async (req, res) => {
  let pgClient;
  let sqlPool;

  try {
    // Connect to MSSQL fos database
    sqlPool = await connectToFosDatabase();
    // Connect to PostgreSQL sales app database
    pgClient = await pgPool.connect();

    // PostgreSQL query with condition for leads created after 1 Jan 2025
    const query = `
     


SELECT DISTINCT ON (l."leadId")
    p."personId",
    p."name",
    p."contactNumber",
    p."email",
    l."leadId",
    l."userId",
    l."cpId",
    l."fosId",
    l."leadDisplayId",
    l."leadType",
    l."created_at",
    TO_TIMESTAMP(l."created_at" / 1000) AS "createdAtTimestamp",
     ap."bookingId",
     ap."status",
    ap."created_at" AS "allotmentCreatedAt",
    TO_TIMESTAMP(ap."created_at" / 1000) AS "createdAtTimestampAllotment",

    i."projectId",
    i."farvisionUnitId",
        it."type" ,
    proj."projectName",


    bf."panNumber" AS "bookingPanNumber",
    kd."docHolderName" AS "nameAsPerPan",
    kd."docNumber" AS "kycPanNumber"

FROM public."Person" p
INNER JOIN public."Leads" l ON p."personId" = l."personId"

-- Join only one qualifying AllotmentPayment (after April 1) per lead
LEFT JOIN (
    SELECT DISTINCT ON ("leadId") *
    FROM public."AllotmentPayment"
    WHERE TO_TIMESTAMP("created_at" / 1000) >= '2025-04-01'
    ORDER BY "leadId", "created_at" ASC
) ap ON l."leadId" = ap."leadId"

-- Join supporting info
LEFT JOIN public."Inventory" i ON ap."unitId" = i."unitId"
LEFT JOIN public."Projects" proj ON i."projectId" = proj."projectId"
LEFT JOIN public."InventoryType" it ON i."inventoryTypeId" = it."inventoryTypeId"
LEFT JOIN public."BookingForm" bf ON ap."bookingFormId" = bf."bookingFormId"
LEFT JOIN public."KycDocuments" kd ON l."leadId" = kd."leadId"

-- WHERE clause must be last
WHERE l."leadType" = 'CP'
  AND l."fosId" IS NOT NULL
  AND ap."created_at" IS NOT NULL 
    `;

    const pgResult = await pgClient.query(query);
    const rows = pgResult.rows;

    for (const row of rows) {
      // Lookup fos_user_id from MSSQL fos table
      const fosUserResult = await sqlPool
        .request()
        .input('fos_sales_app_id', sql.NVarChar, row.fosId)
        .query(`SELECT id FROM fos WHERE fos_sales_app_id = @fos_sales_app_id`);

      const fosUserId = fosUserResult.recordset.length > 0 ? fosUserResult.recordset[0].id : null;

      if (!fosUserId) {
        logger.info(
          `Skipping lead ${row.leadId}: No fos_user_id found for fos_sales_app_id ${row.fosId}`
        );
        continue;
      }

      const createdAt = row.createdAtTimestamp || null;
      const unitIdValue =
        row.farvisionUnitId && !isNaN(parseInt(row.farvisionUnitId))
          ? parseInt(row.farvisionUnitId)
          : 0;
      const projectIdValue =
        row.projectId && !isNaN(parseInt(row.projectId)) ? parseInt(row.projectId) : null;

      await sqlPool
        .request()
        .input('leadId', sql.NVarChar, row.leadId)
        .input('name', sql.NVarChar, row.name)
        .input('contactNumber', sql.NVarChar, row.contactNumber)
        .input('email', sql.NVarChar, row.email)
        .input('fosId', sql.NVarChar, row.fosId)
        .input('unit_id', sql.Int, unitIdValue)
        .input('created_at', sql.DateTime, createdAt)
        .input('project_id', sql.Int, projectIdValue)
        .input('unit_type', sql.NVarChar, row.type)
        .input('status', sql.NVarChar, row.status)
        .input('booking_id', sql.Int, row.bookingId)
        .input('sales_app_lead_display_id', sql.NVarChar, row.leadDisplayId)
        .input('referred_projects', sql.NVarChar, row.projectName)
        .input('lead_pan', sql.NVarChar, row.kycPanNumber || row.bookingPanNumber)
        .input('lead_name_asper_pan', sql.NVarChar, row.nameAsPerPan)
        .input('fos_user_id', sql.Int, fosUserId).query(`
          IF EXISTS (SELECT 1 FROM fos_leads WHERE sales_app_lead_id = @leadId)
          BEGIN
            UPDATE fos_leads SET
              name = @name,
              mobile = @contactNumber,
              email = @email,
              fos_sales_app_id = @fosId,
              unit_id = @unit_id,
              created_at = @created_at,
              project_id = @project_id,
              unit_type = @unit_type,
              status = @status,
              booking_id = @booking_id,
              sales_app_lead_display_id = @sales_app_lead_display_id,
              referred_projects = @referred_projects,
              lead_pan = @lead_pan,
              lead_name_asper_pan = @lead_name_asper_pan,
              fos_user_id = @fos_user_id
            WHERE sales_app_lead_id = @leadId
          END
          ELSE
          BEGIN
            INSERT INTO fos_leads (
              name, mobile, email, fos_sales_app_id, unit_id, created_at,
              project_id, unit_type, status, booking_id,
              sales_app_lead_id, sales_app_lead_display_id, referred_projects,
              lead_pan, lead_name_asper_pan, fos_user_id
            ) VALUES (
              @name, @contactNumber, @email, @fosId, @unit_id, @created_at,
              @project_id, @unit_type, @status, @booking_id,
              @leadId, @sales_app_lead_display_id, @referred_projects,
              @lead_pan, @lead_name_asper_pan, @fos_user_id
            )
          END
        `);
    }

    pgClient.release();

    return res.status(200).json({
      success: true,
      message: `Sync completed successfully for ${rows.length} leads.`,
    });
  } catch (err) {
    if (pgClient) pgClient.release();
    console.error('(fos) Sync Error:', err);
    return res.status(500).json({
      success: false,
      message: 'Sync failed.',
      error: err.message,
    });
  }
};

export const syncFOSFromSalesApp = async (req, res) => {
  // console.log('⏳ syncFOSFromSalesApp controller called...');

  try {
    const pool = await connectToFosDatabase();
    const pgClient = await pgPool.connect();

    const result = await pgClient.query(`
      SELECT
        f."fosId",
        f."name",
        f."contactNumber",
        f."email",
        f."fosDisplayId",
        f."cpId",
        f."bankAccountHolderName",
        f."bankAccountNumber",
        f."bankIFSCCode",
        f."bankBranchName",
        f."created_at",
        f."approvalStatus",
        kd."docNumber" AS "pannumber"
      FROM
        public."FOS" f
      LEFT JOIN
        public."KycDocuments" kd
        ON f."fosId" = kd."fosId"
        AND kd."docType" = 'PanCard'
       AND f."approvalStatus"='approved'
      ORDER BY
        f."fosId" ASC
     
    `);

    const salesAppFOSList = result.rows;
    // console.log(`✅ Fetched ${salesAppFOSList.length} approved FOS with PAN`);

    const upsertBatch = async (batch) => {
      for (const fos of batch) {
        const { fosDisplayId, fosId, pannumber } = fos;

        try {
          const existingFosResult = await pool
            .request()
            .input('fos_sales_app_id', sql.NVarChar, fosId)
            .input('fos_sales_app_display_id', sql.NVarChar, fosDisplayId).query(`
              SELECT id FROM fos WHERE fos_sales_app_id = @fos_sales_app_id OR fos_sales_app_display_id = @fos_sales_app_display_id
            `);

          if (existingFosResult.recordset.length > 0) {
            const fos_user_id = existingFosResult.recordset[0].id;

            // Update existing FOS with PAN
            await pool
              .request()
              .input('fos_sales_app_id', sql.NVarChar, fosId)
              .input('name', sql.NVarChar, fos.name || '')
              .input('mobile', sql.NVarChar, fos.contactNumber || '')
              .input('email', sql.NVarChar, fos.email || null)
              .input('created_at', sql.BigInt, fos.created_at || Date.now())
              .input('fos_sales_app_display_id', sql.NVarChar, fosDisplayId)
              .input('cp_id', sql.NVarChar, fos.cpId || null)
              .input('approval_status', sql.NVarChar, fos.approvalStatus || 'pending')
              .input('PAN', sql.NVarChar, pannumber || null).query(`
                UPDATE fos
                SET name = @name,
                    mobile = @mobile,
                    email = @email,
                    created_at = @created_at,
                    fos_sales_app_display_id = @fos_sales_app_display_id,
                    cp_id = @cp_id,
                    approval_status = @approval_status,
                    PAN = @PAN
                WHERE fos_sales_app_id = @fos_sales_app_id
              `);

            //   console.log(`🔄 Updated existing FOS (with PAN): ${fosDisplayId}`);

            /*
            // Bank details insert/update logic commented out

            // Normalize bank account number
            let safeAccountNumber = 0;
            if (
              typeof fos.bankAccountNumber === 'number' &&
              fos.bankAccountNumber >= -9223372036854775808 &&
              fos.bankAccountNumber <= 9223372036854775807
            ) {
              safeAccountNumber = fos.bankAccountNumber;
            }

            const existingBankResult = await pool
              .request()
              .input('fos_sales_app_id', sql.NVarChar, fosId)
              .query(`SELECT id FROM fos_bank_details WHERE fos_sales_app_id = @fos_sales_app_id`);

            if (existingBankResult.recordset.length > 0) {
              await pool
                .request()
                .input('fos_sales_app_id', sql.NVarChar, fosId)
                .input('bank_name', sql.NVarChar, fos.bankName || null)
                .input('account_number', sql.BigInt, safeAccountNumber)
                .input('branch_name', sql.NVarChar, fos.bankBranchName || null)
                .input('ifsc_code', sql.NVarChar, fos.bankIFSCCode || null)
                .input('bank_account_holder_name', sql.NVarChar, fos.bankAccountHolderName || null)
                .input('fos_user_id', sql.Int, fos_user_id)
                .query(`
                  UPDATE fos_bank_details
                  SET bank_name = @bank_name,
                      account_number = @account_number,
                      branch_name = @branch_name,
                      IFSC_code = @ifsc_code,
                      bank_account_holder_name = @bank_account_holder_name,
                      fos_user_id = @fos_user_id
                  WHERE fos_sales_app_id = @fos_sales_app_id
                `);

              console.log(`🔄 Updated bank details for FOS: ${fosDisplayId}`);
            } else {
              await pool
                .request()
                .input('fos_sales_app_id', sql.NVarChar, fosId)
                .input('bank_name', sql.NVarChar, fos.bankName || null)
                .input('account_number', sql.BigInt, safeAccountNumber)
                .input('branch_name', sql.NVarChar, fos.bankBranchName || null)
                .input('ifsc_code', sql.NVarChar, fos.bankIFSCCode || null)
                .input('bank_account_holder_name', sql.NVarChar, fos.bankAccountHolderName || null)
                .query(`
                  INSERT INTO fos_bank_details (
                    fos_sales_app_id, bank_name, account_number, branch_name,
                    IFSC_code, bank_account_holder_name
                  )
                  VALUES (
                    @fos_sales_app_id, @bank_name, @account_number, @branch_name,
                    @ifsc_code, @bank_account_holder_name
                  )
                `);

              await pool
                .request()
                .input('fos_sales_app_id', sql.NVarChar, fosId)
                .input('fos_user_id', sql.Int, fos_user_id)
                .query(`
                  UPDATE fos_bank_details
                  SET fos_user_id = @fos_user_id
                  WHERE fos_sales_app_id = @fos_sales_app_id
                `);

              console.log(`✅ Inserted new bank details for FOS: ${fosDisplayId}`);
            }
            */
          } else {
            // Insert new FOS with PAN
            await pool
              .request()
              .input('fos_sales_app_id', sql.NVarChar, fosId)
              .input('name', sql.NVarChar, fos.name || '')
              .input('mobile', sql.NVarChar, fos.contactNumber || '')
              .input('email', sql.NVarChar, fos.email || null)
              .input('created_at', sql.BigInt, fos.created_at || Date.now())
              .input('fos_sales_app_display_id', sql.NVarChar, fosDisplayId)
              .input('cp_id', sql.NVarChar, fos.cpId || null)
              .input('approval_status', sql.NVarChar, fos.approvalStatus || 'pending')
              .input('PAN', sql.NVarChar, pannumber || null).query(`
                INSERT INTO fos (
                  fos_sales_app_id, name, mobile, email, created_at,
                  fos_sales_app_display_id, cp_id, approval_status, PAN
                )
                VALUES (
                  @fos_sales_app_id, @name, @mobile, @email, @created_at,
                  @fos_sales_app_display_id, @cp_id, @approval_status, @PAN
                )
              `);

            //     console.log(`✅ Inserted new FOS (with PAN): ${fosDisplayId}`);

            /*
            // Bank details insert commented out here too

            // Normalize bank account number
            let safeAccountNumber = 0;
            if (
              typeof fos.bankAccountNumber === 'number' &&
              fos.bankAccountNumber >= -9223372036854775808 &&
              fos.bankAccountNumber <= 9223372036854775807
            ) {
              safeAccountNumber = fos.bankAccountNumber;
            }

            await pool
              .request()
              .input('fos_sales_app_id', sql.NVarChar, fosId)
              .input('bank_name', sql.NVarChar, fos.bankName || null)
              .input('account_number', sql.BigInt, safeAccountNumber)
              .input('branch_name', sql.NVarChar, fos.bankBranchName || null)
              .input('ifsc_code', sql.NVarChar, fos.bankIFSCCode || null)
              .input('bank_account_holder_name', sql.NVarChar, fos.bankAccountHolderName || null)
              .query(`
                INSERT INTO fos_bank_details (
                  fos_sales_app_id, bank_name, account_number, branch_name,
                  IFSC_code, bank_account_holder_name
                )
                VALUES (
                  @fos_sales_app_id, @bank_name, @account_number, @branch_name,
                  @ifsc_code, @bank_account_holder_name
                )
              `);
            */
          }
        } catch (error) {
          console.error(`(fos) ❌ Error upserting FOS ${fosDisplayId}:`, error.message);
          continue;
        }
      }
    };

    const BATCH_SIZE = 100;
    for (let i = 0; i < salesAppFOSList.length; i += BATCH_SIZE) {
      const batchNumber = Math.floor(i / BATCH_SIZE) + 1;
      const batch = salesAppFOSList.slice(i, i + BATCH_SIZE);
      //  console.log(`⏳ Starting batch ${batchNumber} with ${batch.length} records`);

      try {
        await upsertBatch(batch);
        //     console.log(`✅ Completed batch ${batchNumber}`);
      } catch (batchError) {
        console.error(`(fos) ❌ Failed batch ${batchNumber}:`, batchError);
        // Continue with next batch
      }
    }

    pgClient.release();

    return res.status(200).json({
      success: true,
      message: '✅ FOS sync from Sales App completed successfully with PAN in fos table.',
    });
  } catch (err) {
    console.error('(fos) ❌ Error during FOS sync:', err);
    return res.status(500).json({
      success: false,
      message: 'FOS sync from Sales App failed.',
      error: err.message,
    });
  }
};

//sync single fos lead allotment by allotmentId

export const syncSingleFosAllotmentFromSalesApp = async (req, res) => {
  let pgClient;
  let sqlPool;

  try {
    const { allotmentId } = req.body; // or req.query
    if (!allotmentId) {
      return res.status(400).json({ success: false, message: 'Missing allotmentId in request.' });
    }

    // Connect to databases
    sqlPool = await connectToFosDatabase();
    pgClient = await pgPool.connect();

    // Fetch allotment and lead details from PostgreSQL
    const query = `
      SELECT 
        ap."allotmentPaymentId",
        ap."created_at",
        TO_TIMESTAMP(ap."created_at" / 1000) AS "createdAtTimestamp",
        ap."last_updated_at",
        TO_TIMESTAMP(ap."last_updated_at" / 1000) AS "lastUpdatedTimestamp",
        ap."leadId",
        ap."status",
        ap."bookingId",
        ap."unitCost",
        (ap."unitCost" ->> 'bsp')::numeric AS "bsp",
        (ap."unitCost" ->> 'sdr')::numeric AS "sdr",
        (ap."unitCost" ->> 'gst')::numeric AS "gst",
        (ap."unitCost" ->> 'total')::numeric AS "total",
        l."fosId",
        l."leadDisplayId",
        l."leadType",
        p."personId",
        p."name",
        p."contactNumber",
        p."email",
        inv."unitNo",
        inv."projectId",
        proj."projectName",
        proj."buId",
        w."wingName",
        inv."farvisionUnitId",
        it."type" AS "inventoryType",
        bf."panNumber" AS "bookingPanNumber",
        kd."docHolderName" AS "nameAsPerPan",
        kd."docNumber" AS "kycPanNumber"
      FROM public."AllotmentPayment" ap
      JOIN public."Leads" l ON ap."leadId" = l."leadId"
      JOIN public."Person" p ON p."personId" = l."personId"
      JOIN public."Inventory" inv ON ap."unitId" = inv."unitId"
      JOIN public."Projects" proj ON inv."projectId" = proj."projectId"
      JOIN public."Wings" w ON inv."wingId" = w."wingId"
      LEFT JOIN public."InventoryType" it ON inv."inventoryTypeId" = it."inventoryTypeId"
      LEFT JOIN public."BookingForm" bf ON ap."bookingFormId" = bf."bookingFormId"
      LEFT JOIN public."KycDocuments" kd ON l."leadId" = kd."leadId"
      WHERE ap."allotmentPaymentId" = $1
      LIMIT 1;
    `;

    const pgResult = await pgClient.query(query, [allotmentId]);
    if (pgResult.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'No allotment found with this ID.' });
    }

    const row = pgResult.rows[0];

    // Find fos_user_id
    const fosUserResult = await sqlPool
      .request()
      .input('fos_sales_app_id', sql.NVarChar, row.fosId)
      .query(`SELECT id FROM fos WHERE fos_sales_app_id = @fos_sales_app_id`);
    const fosUserId = fosUserResult.recordset.length > 0 ? fosUserResult.recordset[0].id : null;

    if (!fosUserId) {
      // console.log(`Skipping lead ${row.leadId}: No fos_user_id found for ${row.fosId}`);
      return res
        .status(400)
        .json({ success: false, message: `No FOS user found for ${row.fosId}` });
    }

    // Upsert Lead in fos_leads
    const unitIdValue =
      row.farvisionUnitId && !isNaN(parseInt(row.farvisionUnitId))
        ? parseInt(row.farvisionUnitId)
        : 0;
    const projectIdValue =
      row.projectId && !isNaN(parseInt(row.projectId)) ? parseInt(row.projectId) : null;
    const leadCreatedAt = row.createdAtTimestamp || null;

    await sqlPool
      .request()
      .input('leadId', sql.NVarChar, row.leadId)
      .input('name', sql.NVarChar, row.name)
      .input('contactNumber', sql.NVarChar, row.contactNumber)
      .input('email', sql.NVarChar, row.email)
      .input('fosId', sql.NVarChar, row.fosId)
      .input('unit_id', sql.Int, unitIdValue)
      .input('created_at', sql.DateTime, leadCreatedAt)
      .input('project_id', sql.Int, projectIdValue)
      .input('unit_type', sql.NVarChar, row.inventoryType)
      .input('status', sql.NVarChar, row.status)
      .input('booking_id', sql.Int, row.bookingId)
      .input('sales_app_lead_display_id', sql.NVarChar, row.leadDisplayId)
      .input('referred_projects', sql.NVarChar, row.projectName)
      .input('lead_pan', sql.NVarChar, row.kycPanNumber || row.bookingPanNumber)
      .input('lead_name_asper_pan', sql.NVarChar, row.nameAsPerPan)
      .input('fos_user_id', sql.Int, fosUserId).query(`
        IF EXISTS (SELECT 1 FROM fos_leads WHERE sales_app_lead_id = @leadId)
        BEGIN
          UPDATE fos_leads SET
            name = @name, mobile = @contactNumber, email = @email,
            fos_sales_app_id = @fosId, unit_id = @unit_id, created_at = @created_at,
            project_id = @project_id, unit_type = @unit_type, status = @status,
            booking_id = @booking_id, sales_app_lead_display_id = @sales_app_lead_display_id,
            referred_projects = @referred_projects, lead_pan = @lead_pan,
            lead_name_asper_pan = @lead_name_asper_pan, fos_user_id = @fos_user_id
          WHERE sales_app_lead_id = @leadId
        END
        ELSE
        BEGIN
          INSERT INTO fos_leads (
            name, mobile, email, fos_sales_app_id, unit_id, created_at,
            project_id, unit_type, status, booking_id,
            sales_app_lead_id, sales_app_lead_display_id, referred_projects,
            lead_pan, lead_name_asper_pan, fos_user_id
          ) VALUES (
            @name, @contactNumber, @email, @fosId, @unit_id, @created_at,
            @project_id, @unit_type, @status, @booking_id,
            @leadId, @sales_app_lead_display_id, @referred_projects,
            @lead_pan, @lead_name_asper_pan, @fos_user_id
          )
        END
      `);

    // Fetch fos_lead_id for allotment link
    const fosLeadResult = await sqlPool
      .request()
      .input('sales_app_lead_id', sql.NVarChar, row.leadId)
      .query(`SELECT id FROM fos_leads WHERE sales_app_lead_id = @sales_app_lead_id`);
    const fosLeadId = fosLeadResult.recordset.length > 0 ? fosLeadResult.recordset[0].id : null;

    if (!fosLeadId) {
      return res
        .status(400)
        .json({ success: false, message: 'Lead upsert failed, no fos_lead_id found.' });
    }

    // Upsert Allotment
    await sqlPool
      .request()
      .input('sales_app_lead_id', sql.NVarChar, row.leadId)
      .input('fos_sales_app_id', sql.NVarChar, row.fosId)
      .input('allotmentId', sql.NVarChar, row.allotmentPaymentId)
      .input('bsp', sql.Decimal(18, 2), row.bsp)
      .input('sdr', sql.Decimal(18, 2), row.sdr)
      .input('gst', sql.Decimal(18, 2), row.gst)
      .input('total', sql.Decimal(18, 2), row.total)
      .input('status', sql.NVarChar, row.status)
      .input('unitNo', sql.NVarChar, row.unitNo)
      .input('wingName', sql.NVarChar, row.wingName)
      .input('projectName', sql.NVarChar, row.projectName)
      .input('farvisionUnitId', sql.NVarChar, row.farvisionUnitId)
      .input('date_created', sql.DateTime, row.createdAtTimestamp)
      .input('date_modified', sql.DateTime, row.lastUpdatedTimestamp)
      .input('sales_app_project_id', sql.NVarChar, row.projectId)
      .input('farvisionBuId', sql.NVarChar, row.buId)
      .input('booking_id', sql.NVarChar, row.bookingId)
      .input('fos_user_id', sql.Int, fosUserId)
      .input('fos_lead_id', sql.Int, fosLeadId).query(`
        IF EXISTS (SELECT 1 FROM fos_lead_allotments WHERE allotmentId = @allotmentId)
        BEGIN
          UPDATE fos_lead_allotments SET
            sales_app_lead_id = @sales_app_lead_id, fos_sales_app_id = @fos_sales_app_id,
            bsp = @bsp, sdr = @sdr, gst = @gst, total = @total, status = @status,
            unitNo = @unitNo, wingName = @wingName, projectName = @projectName,
            farvisionUnitId = @farvisionUnitId, date_created = @date_created,
            date_modified = @date_modified, sales_app_project_id = @sales_app_project_id,
            farvisionBuId = @farvisionBuId, booking_id = @booking_id,
            fos_user_id = @fos_user_id, fos_lead_id = @fos_lead_id
          WHERE allotmentId = @allotmentId
        END
        ELSE
        BEGIN
          INSERT INTO fos_lead_allotments (
            sales_app_lead_id, fos_sales_app_id, allotmentId, bsp, sdr, gst, total,
            status, unitNo, wingName, projectName, farvisionUnitId,
            date_created, date_modified, sales_app_project_id, farvisionBuId, booking_id,
            fos_user_id, fos_lead_id
          ) VALUES (
            @sales_app_lead_id, @fos_sales_app_id, @allotmentId, @bsp, @sdr, @gst, @total,
            @status, @unitNo, @wingName, @projectName, @farvisionUnitId,
            @date_created, @date_modified, @sales_app_project_id, @farvisionBuId, @booking_id,
            @fos_user_id, @fos_lead_id
          )
        END
      `);

    pgClient.release();

    return res.status(200).json({
      success: true,
      message: `Allotment ${allotmentId} synced successfully.`,
    });
  } catch (err) {
    if (pgClient) pgClient.release();
    console.error('(fos) Sync Error:', err);
    return res.status(500).json({ success: false, message: 'Sync failed.', error: err.message });
  }
};
