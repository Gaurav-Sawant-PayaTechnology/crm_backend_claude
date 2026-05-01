import sql from 'mssql';
import connectToDatabase from '../../db/dbConfig.js';
import bcrypt from 'bcrypt';
import generateToken from '../../utils/generateJwt.js';
import {
  rnltroubleLoggingQueryWhatsAppMessage,
  sendWhatsAppOtpToRnl,
} from '../../apis/whatsAppApi.js';
import { sendOTPEmail, troubleLoginEmailSend } from '../../services/emailService.js';
import { sendOTP } from '../../services/otpservice.js';
import pgPool from '../../db/dbPgAdmin.js';
import axios from 'axios';
import dotenv from 'dotenv';
import { getPhotoByKey } from '../S3Controllers/assetFuntions.js';
import { parsePhoneNumberFromString } from 'libphonenumber-js';
import ExcelJS from 'exceljs';
import { logGlobalEvent } from '../LogController/logController.js';

import fs from 'fs';
import path from 'path';
dotenv.config();

import { uploadPhotoToS3WebpBank } from '../../cron/uploadToS3.js';
import { getBankImagesByKey } from '../S3Controllers/assetFuntions.js';

export function generateUniqueImageId() {
  return crypto.randomBytes(16).toString('hex');
}
export const loginAdmin = async (req, res) => {
  const { email, password } = req.body;

  if (!email || !password) {
    return res.status(400).json({ message: 'Email and password are required' });
  }

  try {
    let pool = await connectToDatabase();
    let result = await pool
      .request()
      .input('email', email)
      .input('password', password)
      .query('SELECT * FROM admin_users WHERE email = @email');
    if (result.recordset.length === 0) {
      return res.status(404).json({ message: 'email not found' });
    }

    const user = result.recordset[0];
    const isPasswordValid = await bcrypt.compare(password, user.password);
    if (!isPasswordValid) {
      return res.status(401).json({ message: 'Invalid password' });
    }

    // Generate JWT token
    const token = generateToken(user.id, user.username);

    res.status(200).json({ token: token, message: 'success' });
  } catch (error) {
    res.status(500).json({ message: 'Error logging in', error });
    console.error(error);
  }
};

export const getAllRms = async (req, res) => {
  try {
    let pool = await connectToDatabase();
    const result = await pool.request().query(
      `SELECT
       [id],
       [first_name],
       [last_name]
      FROM
      [admin_users] 
      `
    );
    res.status(200).json({
      success: true,
      data: result.recordset,
    });
  } catch (error) {
    res.status(500).json({ message: 'Error fetching Rms', error: error.message });
    console.error(error);
  }
};

export const reAssignRm = async (req, res) => {
  const { rm_id, customer_id, rm_first_name, rm_last_name } = req.body;
  if (!rm_id || !customer_id || !rm_first_name || !rm_last_name) {
    return res.status(400).json({ message: 'All fields are required!' });
  }
  const rm_fullName = `${rm_first_name.trim()} ${rm_last_name.trim()}`;

  let pool = await connectToDatabase();
  const transaction = new sql.Transaction(pool);
  try {
    await transaction.begin();
    const request = new sql.Request(transaction);

    const updateQueryCustomers = `
    UPDATE customers
    SET [rm_id] = @rm_id, [rm_display_name] = @rm_fullName
    WHERE [id] = @customer_id
    `;
    request.input('rm_id', rm_id);
    request.input('customer_id', customer_id);
    request.input('rm_first_name', rm_first_name);
    request.input('rm_last_name', rm_last_name);
    request.input('rm_fullName', `${rm_first_name} ${rm_last_name}`);

    const result1 = await request.query(updateQueryCustomers);

    if (result1.rowsAffected[0] !== 1) {
      await transaction.rollback();
      console.log('result1', result1.rowsAffected[0]);
      return res.status(404).json({
        success: false,
        message: `No record found for customer with customer_id:${customer_id}`,
      });
    }

    request.parameters = {};

    const updateLeads = `
    UPDATE Leads
    SET [rm_id] = @rm_id
    WHERE [user_id] = @customer_id
    `;
    request.input('rm_id', rm_id);
    request.input('customer_id', customer_id);

    await request.query(updateLeads);
    // if (result2.rowsAffected[0] == 0) {
    //   await transaction.rollback();
    //   console.log('result2', result2.rowsAffected[0]);
    //   return res.status(404).json({
    //     success: false,
    //     message: `No record updated for customer with customer_id:${customer_id}`,
    //   });
    // }
    await transaction.commit();
    return res.status(200).json({
      success: true,
      message: 'RM reassigned successfully.',
      customer_id,
      rm: { rm_id, rm_fullName },
    });
  } catch (error) {
    if (!transaction._aborted) {
      try {
        await transaction.rollback();
      } catch (rollbackError) {
        console.error('Rollback failed:', rollbackError.message);
      }
    }
    console.error('Error during RM reassignment:', error.message);
    return res.status(500).json({
      message: 'Internal Server Error while reassigning RM.',
      error: error.message,
    });
  }
};

export const reAssignRmBulk = async (req, res) => {
  const { old_rm_id, new_rm_id, new_rm_first_name, new_rm_last_name } = req.body;

  if (!old_rm_id || !new_rm_id || !new_rm_first_name || !new_rm_last_name) {
    return res.status(400).json({
      success: false,
      message: 'All fields are required.',
    });
  }

  if (old_rm_id === new_rm_id) {
    return res.status(400).json({
      success: false,
      message: 'Old RM id and New RM id cannot be the same.',
    });
  }

  const new_rm_fullName = `${new_rm_first_name.trim()} ${new_rm_last_name.trim()}`;

  const pool = await connectToDatabase();
  const transaction = new sql.Transaction(pool);

  try {
    await transaction.begin();
    const selectQuery = `
      SELECT [id]
      FROM [customers]
      WHERE [rm_id] = @old_rm_id
    `;
    const selectRequest = new sql.Request(transaction);
    selectRequest.input('old_rm_id', sql.Int, old_rm_id);

    const selectResult = await selectRequest.query(selectQuery);
    const customerIds = selectResult.recordset.map((row) => row.id);

    if (customerIds.length === 0) {
      await transaction.rollback();
      return res.status(404).json({
        success: false,
        message: `No customers found for old RM: ${old_rm_id}`,
      });
    }

    const idParams = customerIds.map((_, idx) => `@id${idx}`).join(', ');

    const updateQuery = `
      UPDATE [customers]
      SET [rm_id] = @new_rm_id,
      [rm_display_name] = @new_rm_fullName
      WHERE [id] IN (${idParams})
    `;

    const updateLeadsQuery = `
      UPDATE [leads]
      SET [rm_id] = @new_rm_id
      WHERE [rm_id] = @old_rm_id
    `;

    const updateRequest = new sql.Request(transaction);
    updateRequest.input('new_rm_id', sql.Int, new_rm_id);
    updateRequest.input('new_rm_fullName', sql.NVarChar, new_rm_fullName);
    updateRequest.input('old_rm_id', sql.Int, old_rm_id);

    customerIds.forEach((id, idx) => {
      updateRequest.input(`id${idx}`, sql.Int, id);
    });

    const updateResult = await updateRequest.query(updateQuery);
    const updateLeadsResult = await updateRequest.query(updateLeadsQuery);

    if (updateResult.rowsAffected[0] !== customerIds.length || !updateLeadsResult.rowsAffected) {
      await transaction.rollback();
      return res.status(409).json({
        success: false,
        message: `Expected to update ${customerIds.length} customers but updated ${updateResult.rowsAffected[0]}. Operation cancelled.`,
      });
    }

    await transaction.commit();

    return res.status(200).json({
      success: true,
      message: `Successfully reassigned ${customerIds.length} customers from RM ${old_rm_id} to RM ${new_rm_id}.`,
      new_rm: {
        id: new_rm_id,
        display_name: new_rm_fullName,
      },
      old_rm_id,
      customer_ids: customerIds,
    });
  } catch (error) {
    if (!transaction._aborted) {
      try {
        await transaction.rollback();
      } catch (rollbackError) {
        console.error('Rollback failed:', rollbackError.message);
      }
    }
    console.error('Bulk RM reassignment failed:', error);
    return res.status(500).json({
      success: false,
      message: 'Internal Server Error during bulk RM reassignment.',
      error: error.message,
    });
  }
};

// ------------------------------------------------------------------>

// export const getAllCustomers = async (req, res) => {
//   const { search, status, startDate, endDate, project, page = 1, pageSize = 10 } = req.body;
//   console.log(req.body)

//   try {
//     let pool = await connectToDatabase();

//     // Pagination variables
//     const offset = (page - 1) * pageSize;

//     // Initial count query to count the total number of records for pagination
//     let countQuery = `
//         SELECT COUNT(*) as totalCount
//         FROM customers cust
//         WHERE
//           (ISNULL(@search, '') = '' OR
//             cust.name LIKE '%' + @search + '%' OR
//             cust.mobile LIKE '%' + @search + '%' OR
//             cust.email LIKE '%' + @search + '%' OR
//             EXISTS (
//               SELECT 1 FROM customer_bookings_units cbu
//               WHERE cbu.PAN = cust.PAN
//               AND (cbu.project LIKE '%' + @search + '%' OR
//                    cbu.wing LIKE '%' + @search + '%' OR
//                    cbu.unit_no LIKE '%' + @search + '%')
//             )
//           )
//     `;

//     // Data query to fetch the records with filters and pagination
//     let dataQuery = `
//         SELECT
//           cust.*, a.project, a.wing, a.unit_no
//         FROM
//           customers cust
//         OUTER APPLY (
//             SELECT TOP 1
//               cbu.project, cbu.wing, cbu.unit_no
//             FROM
//               customer_bookings_units cbu
//             WHERE
//               cbu.PAN = cust.PAN
//             ORDER BY
//               cbu.id DESC
//         ) a
//         WHERE
//           (ISNULL(@search, '') = '' OR
//             cust.name LIKE '%' + @search + '%' OR
//             cust.mobile LIKE '%' + @search + '%' OR
//             cust.email LIKE '%' + @search + '%'
//             --OR
//             --EXISTS (
//             --  SELECT 1 FROM customer_bookings_units cbu
//              -- WHERE cbu.PAN = cust.PAN
//              -- AND (cbu.project LIKE '%' + @search + '%' OR
//              --      cbu.wing LIKE '%' + @search + '%' OR
//               --     cbu.unit_no LIKE '%' + @search + '%')
//             --)
//           )
//     `;

//     const queryParams = {};

//     // Only apply the search filter if it's not empty
//     if (search && search.trim() !== "") {
//       queryParams["search"] = search;
//     }

//     if (status !== undefined && status !== null && status !== "") {
//       const statusFilter = parseInt(status, 10); // Convert status to integer
//       if (statusFilter === 1) {
//         countQuery += ` AND cust.is_verified = 1 `;
//         dataQuery += ` AND cust.is_verified = 1 `;
//       } else if (statusFilter === 0) {
//         countQuery += ` AND cust.is_verified = 0 `;
//         dataQuery += ` AND cust.is_verified = 0 `;
//       }
//     }

//     // Apply project filter in the main query
//     if (project && project.trim() !== "") {
//       countQuery += ` AND EXISTS (
//         SELECT 1 FROM customer_bookings_units cbu
//         WHERE cbu.PAN = cust.PAN AND cbu.project = @project
//       )`;
//       dataQuery += ` AND EXISTS (
//         SELECT 1 FROM customer_bookings_units cbu
//         WHERE cbu.PAN = cust.PAN AND cbu.project = @project
//       )`;
//       queryParams["project"] = project;
//     }

//     // Apply startDate and endDate filters based on created_at column
//     if (startDate) {
//       countQuery += ` AND cust.created_at >= @startDate `;
//       dataQuery += ` AND cust.created_at >= @startDate `;
//       queryParams['startDate'] = startDate;
//     }

//     if (endDate) {
//       countQuery += ` AND cust.created_at <= @endDate `;
//       dataQuery += ` AND cust.created_at <= @endDate `;
//       queryParams['endDate'] = endDate;
//     }

//     // Apply startDate and endDate filters based on created_at column
//     if (startDate) {
//       countQuery += ` AND cust.created_at >= @startDate `;
//       dataQuery += ` AND cust.created_at >= @startDate `;
//       queryParams['startDate'] = startDate;
//     }

//     if (endDate) {
//       countQuery += ` AND cust.created_at <= @endDate `;
//       dataQuery += ` AND cust.created_at <= @endDate `;
//       queryParams['endDate'] = endDate;
//     }

//     // Add pagination to the data query
//     dataQuery += `
//         ORDER BY cust.id
//         OFFSET @offset ROWS FETCH NEXT @pageSize ROWS ONLY
//     `;
//     queryParams['offset'] = offset;
//     queryParams['pageSize'] = pageSize;

//     // Check if the search parameter was provided
//     queryParams['search'] = search ? search : ''; // Ensure it's a valid string even if empty

//     // Execute the count query to get the total record count
//     let countResult = await pool
//       .request()
//       .input("search", queryParams['search'])
//       .input("project", queryParams['project'] || '')
//       .input("startDate", queryParams['startDate'] || null)
//       .input("endDate", queryParams['endDate'] || null)
//       .query(countQuery);

//     const totalRecords = countResult.recordset[0].totalCount; // Total number of matching records

//     // Execute the data query with pagination
//     let result = await pool
//       .request()
//       .input("search", queryParams['search'])
//       .input("project", queryParams['project'] || '')
//       .input("startDate", queryParams['startDate'] || null)
//       .input("endDate", queryParams['endDate'] || null)
//       .input("offset", queryParams['offset'])
//       .input("pageSize", queryParams['pageSize'])
//       .query(dataQuery);

//     if (result.recordset.length === 0) {
//       return res.status(200).json({ message: "No customers found for this" });
//     }

//     res.status(200).json({
//       customers: result.recordset,
//       totalRecords, // Include the total number of records
//       totalPages: Math.ceil(totalRecords / pageSize), // Calculate the total number of pages
//     });
//   } catch (error) {
//     console.log(error);
//     res.status(500).json({ message: "Error fetching customers data", error });
//   }
// };

export const getAllCustomers = async (req, res) => {
  const {
    search,
    startDate,
    endDate,
    project,
    approvedPage,
    approvedPageSize,
    notApprovedPage,
    notApprovedPageSize,
  } = req.body;

  try {
    let pool = await connectToDatabase();

    const approvedOffset = (approvedPage - 1) * approvedPageSize;
    const notApprovedOffset = (notApprovedPage - 1) * notApprovedPageSize;

    const queryParams = {
      search: search || '',
      project: project || '',
      startDate: startDate || null,
      endDate: endDate || null,
      approvedOffset,
      approvedPageSize,
      notApprovedOffset,
      notApprovedPageSize,
    };

    const baseApprovedDataSelect = `
      SELECT 
        cust.*, 
        a.project, a.wing, a.unit_no,
        FORMAT(cust.created_at, 'dd/MM/yyyy') AS formatted_created_at,
        FORMAT(ph.approved_date, 'dd/MM/yyyy') AS approved_date
      FROM 
        customers cust
      OUTER APPLY (
        SELECT TOP 1 cbu.project, cbu.wing, cbu.unit_no
        FROM customer_bookings_units cbu
        WHERE cbu.PAN = cust.PAN
        ORDER BY cbu.id DESC
      ) a
      OUTER APPLY (
        SELECT TOP 1 ph.transaction_date AS approved_date
        FROM points_history ph
        WHERE ph.user_id = cust.id 
        AND ph.reward_type = 'customer_profile_complete'
        ORDER BY ph.id DESC
      ) ph
    `;

    const baseNotApprovedDataSelect = `
      SELECT 
        cust.*, 
        a.project, a.wing, a.unit_no,
        FORMAT(cust.created_at, 'dd/MM/yyyy') AS formatted_created_at
      FROM 
        customers cust
      OUTER APPLY (
        SELECT TOP 1 cbu.project, cbu.wing, cbu.unit_no
        FROM customer_bookings_units cbu
        WHERE cbu.PAN = cust.PAN
        ORDER BY cbu.id DESC
      ) a
    `;

    const searchCondition = `
      (@search = '' OR 
        cust.name LIKE '%' + @search + '%' OR 
        cust.name LIKE '%' + REPLACE(@search, ' ', '%') + '%' OR 
        cust.mobile LIKE '%' + @search + '%' OR 
        cust.email LIKE '%' + @search + '%' OR 
        CAST(cust.id AS NVARCHAR) LIKE '%' + @search + '%' OR 
        FORMAT(cust.created_at, 'yyyy-MM-dd') LIKE '%' + @search + '%' OR 
        FORMAT(cust.created_at, 'dd-MM-yyyy') LIKE '%' + @search + '%' OR 
        FORMAT(cust.created_at, 'dd/MM/yyyy') LIKE '%' + @search + '%' OR 
        FORMAT(cust.created_at, 'yyyy/MM/dd') LIKE '%' + @search + '%' OR 
        cust.PAN LIKE '%' + @search + '%' OR 
        cust.rm_display_name LIKE '%' + @search + '%'
      )
    `;

    let approvedCountQuery = `
      SELECT COUNT(*) as totalCount
      FROM customers cust
      WHERE cust.is_verified = 1 AND ${searchCondition}
    `;

    let notApprovedCountQuery = `
      SELECT COUNT(*) as totalCount
      FROM customers cust
      WHERE cust.is_verified = 0 AND ${searchCondition}
    `;

    let approvedDataQuery =
      baseApprovedDataSelect +
      `
      WHERE cust.is_verified = 1 AND ${searchCondition}
    `;

    let notApprovedDataQuery =
      baseNotApprovedDataSelect +
      `
      WHERE cust.is_verified = 0 AND ${searchCondition}
    `;

    // Project filter
    if (project && project.trim() !== '') {
      const projectFilter = ` AND EXISTS (
        SELECT 1 FROM customer_bookings_units cbu 
        WHERE cbu.PAN = cust.PAN AND cbu.project = @project
      )`;
      approvedCountQuery += projectFilter;
      approvedDataQuery += projectFilter;
      notApprovedCountQuery += projectFilter;
      notApprovedDataQuery += projectFilter;
    }

    // Date filters
    if (startDate) {
      const startDateFilter = ` AND cust.created_at >= @startDate `;
      approvedCountQuery += startDateFilter;
      approvedDataQuery += startDateFilter;
      notApprovedCountQuery += startDateFilter;
      notApprovedDataQuery += startDateFilter;
    }

    if (endDate) {
      const endDateFilter = ` AND cust.created_at <= @endDate `;
      approvedCountQuery += endDateFilter;
      approvedDataQuery += endDateFilter;
      notApprovedCountQuery += endDateFilter;
      notApprovedDataQuery += endDateFilter;
    }

    // Pagination
    approvedDataQuery += `
      ORDER BY cust.id DESC
      OFFSET @approvedOffset ROWS FETCH NEXT @approvedPageSize ROWS ONLY
    `;
    notApprovedDataQuery += `
      ORDER BY cust.id DESC
      OFFSET @notApprovedOffset ROWS FETCH NEXT @notApprovedPageSize ROWS ONLY
    `;

    // Execute queries
    const approvedCountResult = await pool
      .request()
      .input('search', queryParams.search)
      .input('project', queryParams.project)
      .input('startDate', queryParams.startDate)
      .input('endDate', queryParams.endDate)
      .query(approvedCountQuery);

    const approvedTotalRecords = approvedCountResult.recordset[0].totalCount;

    const approvedDataResult = await pool
      .request()
      .input('search', queryParams.search)
      .input('project', queryParams.project)
      .input('startDate', queryParams.startDate)
      .input('endDate', queryParams.endDate)
      .input('approvedOffset', queryParams.approvedOffset)
      .input('approvedPageSize', queryParams.approvedPageSize)
      .query(approvedDataQuery);

    const approvedCustomers = approvedDataResult.recordset;

    const notApprovedCountResult = await pool
      .request()
      .input('search', queryParams.search)
      .input('project', queryParams.project)
      .input('startDate', queryParams.startDate)
      .input('endDate', queryParams.endDate)
      .query(notApprovedCountQuery);

    const notApprovedTotalRecords = notApprovedCountResult.recordset[0].totalCount;

    const notApprovedDataResult = await pool
      .request()
      .input('search', queryParams.search)
      .input('project', queryParams.project)
      .input('startDate', queryParams.startDate)
      .input('endDate', queryParams.endDate)
      .input('notApprovedOffset', queryParams.notApprovedOffset)
      .input('notApprovedPageSize', queryParams.notApprovedPageSize)
      .query(notApprovedDataQuery);

    const notApprovedCustomers = notApprovedDataResult.recordset;

    // Return combined result
    res.status(200).json({
      approvedCustomers,
      approvedTotalRecords,
      approvedTotalPages: Math.ceil(approvedTotalRecords / approvedPageSize),
      notApprovedCustomers,
      notApprovedTotalRecords,
      notApprovedTotalPages: Math.ceil(notApprovedTotalRecords / notApprovedPageSize),
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: 'Error fetching customers data', error });
  }
};

export const getAllRecentLogins = async (req, res) => {
  const { search, approvedPage, approvedPageSize, notApprovedPage, notApprovedPageSize } = req.body;

  try {
    let pool = await connectToDatabase();

    // Ensure pagination values are numbers
    const approvedOffset = (Number(approvedPage) - 1) * Number(approvedPageSize);
    const notApprovedOffset = (Number(notApprovedPage) - 1) * Number(notApprovedPageSize);

    // Base Query: Fetch login records with last login time
    let baseQuery = `
      SELECT customers.id, customers.is_verified, customers.PAN, customers.name, 
             customers.mobile, customers.email, 
             MAX(otp_codes.created_at) AS last_logged_in
      FROM customers
      INNER JOIN otp_codes ON customers.id = otp_codes.user_id
      WHERE otp_codes.is_used = 1
    `;

    // Search filter for ID, Email, and Name
    if (search && search.trim() !== '') {
      baseQuery += ` AND (
        customers.id LIKE '%' + @search + '%' 
        OR customers.name LIKE '%' + @search + '%'
        OR customers.email LIKE '%' + @search + '%'
      )`;
    }

    // Queries for Approved and Not Approved customers with pagination
    let approvedDataQuery = `
      ${baseQuery} 
      AND customers.is_verified = 1
      GROUP BY customers.id, customers.is_verified, customers.PAN, 
               customers.name, customers.mobile, customers.email
      ORDER BY last_logged_in DESC
      OFFSET @approvedOffset ROWS FETCH NEXT @approvedPageSize ROWS ONLY
    `;

    let notApprovedDataQuery = `
      ${baseQuery}
      AND customers.is_verified = 0
      GROUP BY customers.id, customers.is_verified, customers.PAN, 
               customers.name, customers.mobile, customers.email
      ORDER BY last_logged_in DESC
      OFFSET @notApprovedOffset ROWS FETCH NEXT @notApprovedPageSize ROWS ONLY
    `;

    // Count queries for pagination
    let approvedCountQuery = `
      SELECT COUNT(*) AS totalCount FROM customers 
      WHERE customers.is_verified = 1
      AND EXISTS (SELECT 1 FROM otp_codes WHERE customers.id = otp_codes.user_id AND otp_codes.is_used = 1)
    `;

    let notApprovedCountQuery = `
      SELECT COUNT(*) AS totalCount FROM customers 
      WHERE customers.is_verified = 0
      AND EXISTS (SELECT 1 FROM otp_codes WHERE customers.id = otp_codes.user_id AND otp_codes.is_used = 1)
    `;

    // Execute queries
    const approvedCountResult = await pool
      .request()
      .input('search', search || '')
      .query(approvedCountQuery);

    const notApprovedCountResult = await pool
      .request()
      .input('search', search || '')
      .query(notApprovedCountQuery);

    const approvedDataResult = await pool
      .request()
      .input('search', search || '')
      .input('approvedOffset', approvedOffset)
      .input('approvedPageSize', approvedPageSize)
      .query(approvedDataQuery);

    const notApprovedDataResult = await pool
      .request()
      .input('search', search || '')
      .input('notApprovedOffset', notApprovedOffset)
      .input('notApprovedPageSize', notApprovedPageSize)
      .query(notApprovedDataQuery);

    const approvedCustomers = approvedDataResult.recordset;
    const notApprovedCustomers = notApprovedDataResult.recordset;

    const approvedTotalRecords = approvedCountResult.recordset[0].totalCount;
    const notApprovedTotalRecords = notApprovedCountResult.recordset[0].totalCount;

    // Send response
    res.status(200).json({
      success: true,
      approvedCustomers,
      approvedTotalRecords,
      approvedTotalPages: Math.ceil(approvedTotalRecords / approvedPageSize),
      notApprovedCustomers,
      notApprovedTotalRecords,
      notApprovedTotalPages: Math.ceil(notApprovedTotalRecords / notApprovedPageSize),
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: 'Error fetching recent logins', error, success: false });
  }
};

export const getAllRewardConfig = async (req, res) => {
  const {
    id,
    search,
    project,
    wingName,
    unit,
    startDate,
    endDate,
    status,
    page = 1,
    pageSize = 10,
  } = req.body;
  let pool;

  try {
    pool = await connectToDatabase();

    // Calculate offset for pagination
    const offset = (page - 1) * pageSize;

    // Base query with LEFT JOIN and GROUP BY
    let query = `
      SELECT 
          RC.[id] AS rewardId,
          RC.[project_id],
          RC.[reward_type],
          RC.[type],
          FORMAT(RC.[reward_date], 'yyyy-MM-dd') AS reward_date, -- Format date
          RC.[previous_referrals],
          RC.[reward_percentage],
          RC.[reward_amount],
          RC.[reward_start_date],
          RC.[reward_end_date],
          RC.[is_disabled],
          RC.[createdAt],
          RC.[updatedAt],
          RC.[wing_name],
          RC.[unit_type],
          RC.[typology],
          RC.[config_key],
          MAX(HLM.[BuId]) AS BuId,
          MAX(HLM.[BuName]) AS BuName
      FROM 
          [reward_config] RC
      LEFT JOIN 
          [HierarchyLevelMapping] HLM
      ON 
          RC.project_id = HLM.BuId
      WHERE 1=1 AND RC.[config_key] IS NULL
    `;

    // Dynamically add filters to the query
    if (search) {
      query += ` AND (RC.type LIKE @search 
      OR RC.reward_type LIKE @search 
      OR RC.project_id LIKE @search 
      OR RC.reward_amount LIKE @search 
      OR RC.reward_percentage LIKE @search 
      OR RC.reward_start_date LIKE @search
      OR RC.reward_end_date LIKE @search
      OR RC.previous_referrals LIKE @search
      OR RC.is_disabled LIKE @search 
      OR RC.wing_name LIKE @search 
      OR RC.unit_type LIKE @search
      OR HLM.BuName LIKE @search)`;
    }
    if (project) {
      query += ` AND HLM.[BuName] = @project`;
    }
    if (wingName) {
      query += ` AND RC.wing_name = @wingName`;
    }
    if (unit) {
      query += ` AND RC.unit_type = @unit`;
    }
    if (startDate) {
      query += ` AND RC.reward_date >= @startDate`;
    }
    if (endDate) {
      query += ` AND RC.reward_date <= @endDate`;
    }
    if (status) {
      query += ` AND RC.[type] = @status`;
    }

    // Add GROUP BY clause to avoid duplicate rows
    query += `
      GROUP BY 
          RC.[id], 
          RC.[project_id], 
          RC.[reward_type], 
          RC.[type], 
          RC.[reward_date], 
          RC.[previous_referrals], 
          RC.[reward_percentage], 
          RC.[reward_amount], 
          RC.[reward_start_date],
          RC.[reward_end_date],
          RC.[is_disabled],
          RC.[createdAt], 
          RC.[updatedAt],
          RC.[wing_name],
          RC.[unit_type],
          RC.[typology],
          RC.[config_key]
      ORDER BY 
          RC.[createdAt] DESC
      OFFSET @offset ROWS FETCH NEXT @pageSize ROWS ONLY;
    `;

    // Count query to get the total number of records
    let totalCountQuery = `
      SELECT COUNT(*) AS total
      FROM [reward_config] RC
      LEFT JOIN [HierarchyLevelMapping] HLM
      ON RC.project_id = HLM.BuId
      WHERE 1=1 AND RC.[config_key] IS NULL
    `;

    // Apply the same filters to the count query
    if (search) {
      totalCountQuery += ` AND (RC.type LIKE @search 
      OR HLM.BuName LIKE @search 
      OR RC.reward_type LIKE @search 
      OR RC.project_id LIKE @search 
      OR RC.reward_amount LIKE @search 
      OR RC.reward_percentage LIKE @search 
      OR RC.reward_start_date LIKE @search
      OR RC.reward_end_date LIKE @search
      OR RC.previous_referrals LIKE @search
      OR RC.wing_name LIKE @search 
      OR RC.unit_type LIKE @search
      OR RC.is_disabled LIKE @search)`;
    }
    if (project) {
      totalCountQuery += ` AND HLM.[BuName] = @project`;
    }
    if (wingName) {
      totalCountQuery += ` AND RC.wing_name = @wingName`;
    }
    if (unit) {
      totalCountQuery += ` AND RC.unit_type = @unit`;
    }
    if (startDate) {
      totalCountQuery += ` AND RC.reward_date >= @startDate`;
    }
    if (endDate) {
      totalCountQuery += ` AND RC.reward_date <= @endDate`;
    }
    if (status) {
      totalCountQuery += ` AND RC.[type] = @status`;
    }

    const request = pool.request();

    // Bind input parameters to prevent SQL injection
    if (id) request.input('id', id);
    if (search) request.input('search', `%${search}%`);
    if (project) request.input('project', project);
    if (wingName) request.input('wingName', wingName);
    if (unit) request.input('unit', unit);
    if (startDate) request.input('startDate', startDate);
    if (endDate) request.input('endDate', endDate);
    if (status) request.input('status', status);
    request.input('offset', offset);
    request.input('pageSize', pageSize);

    // Execute the main query
    const result = await request.query(query);

    // Execute the count query
    const totalCountResult = await pool
      .request()
      .input('search', `%${search}%`)
      .input('project', project)
      .input('wingName', wingName)
      .input('unit', unit)
      .input('startDate', startDate)
      .input('endDate', endDate)
      .input('status', status)
      .query(totalCountQuery);

    const totalRecords = totalCountResult.recordset[0].total;

    // Send the response
    res.status(200).json({
      rewards: result.recordset,
      totalRecords,
    });
  } catch (error) {
    console.error('Error fetching reward config:', error);
    res.status(500).json({ message: 'Error fetching reward config', error });
  }
};

// ----------------------------------------------------------------------------------------->

export const getSingupCustomerWithRmId = async (req, res) => {
  const { id, search, project, wing, unit, page = 1, pageSize = 10 } = req.body;
  try {
    let pool = await connectToDatabase();

    // Construct the base query with a relationship to `admin_users_projects`
    let baseQuery = `
      FROM  [sign_up_customers] suc
      INNER JOIN  [admin_users_projects] aup 
      ON suc.project = aup.project_name 
      AND suc.wing = aup.wing_name
      WHERE aup.admin_user_id = @id
    `;

    // Add dynamic conditions based on the presence of filters
    if (search) {
      baseQuery += ` AND suc.name LIKE @search`;
    }
    if (project) {
      baseQuery += ` AND suc.project = @project`;
    }
    if (wing) {
      baseQuery += ` AND suc.wing = @wing`;
    }
    if (unit) {
      baseQuery += ` AND suc.unit = @unit`;
    }

    // Count total records for pagination
    const countQuery = `
      SELECT COUNT(*) as totalCount
      ${baseQuery}
    `;

    // Prepare count request
    let countRequest = pool.request().input('id', id);
    if (search) countRequest = countRequest.input('search', `%${search}%`);
    if (project) countRequest = countRequest.input('project', project);
    if (wing) countRequest = countRequest.input('wing', wing);
    if (unit) countRequest = countRequest.input('unit', unit);

    const countResult = await countRequest.query(countQuery);
    const totalCount = countResult.recordset[0].totalCount;
    const totalPages = Math.ceil(totalCount / pageSize);

    // Fetch the filtered records with pagination
    const offset = (page - 1) * pageSize;

    const dataQuery = `
      SELECT suc.id, suc.name AS Name, suc.mobile AS Mobile, suc.email AS Email, 
             suc.project AS Project, suc.wing AS Wing, suc.unit AS Unit, suc.is_approved AS Status
      ${baseQuery}
      ORDER BY suc.id DESC
      OFFSET @offset ROWS FETCH NEXT @pageSize ROWS ONLY
    `;

    // Prepare data request
    let dataRequest = pool
      .request()
      .input('id', id)
      .input('offset', offset)
      .input('pageSize', pageSize);

    if (search) dataRequest = dataRequest.input('search', `%${search}%`);
    if (project) dataRequest = dataRequest.input('project', project);
    if (wing) dataRequest = dataRequest.input('wing', wing);
    if (unit) dataRequest = dataRequest.input('unit', unit);

    const result = await dataRequest.query(dataQuery);

    if (result.recordset.length === 0) {
      return res.status(200).json({ message: 'No customers found' });
    }

    // Send both the total records and the paginated results
    res.status(200).json({
      customers: result.recordset,
      totalPages,
      totalRecords: totalCount,
    });
  } catch (error) {
    console.error('Error fetching customers:', error);
    res.status(500).json({ message: 'Error fetching customers', error });
  }
};

export const getAllCustomerProfilies = async (req, res) => {
  const { search, status, project, page = 1, pageSize = 10 } = req.body;
  // console.log(req.body)
  try {
    let pool = await connectToDatabase();

    // Count the total number of records for pagination
    let countQuery = `
        SELECT COUNT(*) as totalCount
        FROM customers
        WHERE 
          (@search IS NULL OR name LIKE '%' + @search + '%')
          --AND (@status IS NULL OR CustomerType = @status)
          --AND (@project IS NULL OR BUName = @project)
      `;

    let countResult = await pool
      .request()
      .input('search', search || null)
      .input('status', status || null)
      .input('project', project || null)
      .query(countQuery);

    const totalCount = countResult.recordset[0].totalCount;
    const totalPages = Math.ceil(totalCount / pageSize);

    // Fetch the records with filters and pagination
    let query = `
   SELECT 
    cust.*,
    a.project,
    a.wing,
    a.unit_no
FROM 
    customers cust
OUTER APPLY (
    SELECT TOP 1 
        cbu.project, 
        cbu.wing, 
        cbu.unit_no
    FROM 
        customer_bookings_units cbu
    WHERE 
        cbu.PAN = cust.PAN
    ORDER BY 
        cbu.id DESC
) a
WHERE 
    cust.survey_completed = 1 -- Filter customers whose survey is completed
    AND (@search IS NULL OR cust.name LIKE '%' + @search + '%')
    -- AND (@status IS NULL OR cust.CustomerType = @status)
    -- AND (@project IS NULL OR a.project = @project) -- Ensure project filter applies to the correct column
ORDER BY 
    cust.created_at
OFFSET @offset ROWS FETCH NEXT @pageSize ROWS ONLY;
`;

    const offset = (page - 1) * pageSize;

    let result = await pool
      .request()
      .input('search', search || null)
      .input('status', status || null)
      .input('project', project || null)
      .input('offset', offset)
      .input('pageSize', pageSize)
      .query(query);

    if (result.recordset.length === 0) {
      return res.status(404).json({ message: 'No customers found' });
    }

    res.status(200).json({ customers: result.recordset, totalPages });
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: 'Error fetching customers data', error });
  }
};

export const getSingupCustomers = async (req, res) => {
  const {
    search,
    project,
    wing,
    unit,
    startDate,
    endDate,
    page = 1,
    pageSize = 10,
    is_approved, // 1 = approved tab, null = not approved tab
  } = req.body;

  try {
    let pool = await connectToDatabase();

    // Base reusable query for all conditions
    let baseQuery = `
      FROM [sign_up_customers] suc
      WHERE 1 = 1
    `;

    if (search) baseQuery += ` AND Name LIKE @search`;
    if (project) baseQuery += ` AND Project = @project`;
    if (wing) baseQuery += ` AND Wing = @wing`;
    if (unit) baseQuery += ` AND Unit = @unit`;

    if (is_approved === 1 || is_approved === '1') {
      baseQuery += ` AND is_approved = @is_approved`;
    } else if (is_approved === null || is_approved === 'null') {
      baseQuery += ` AND (is_approved IS NULL OR is_approved = 0)`;
    }

    if (startDate && endDate) {
      baseQuery += ` AND approved_date BETWEEN @startDate AND @endDate`;
    } else if (startDate) {
      baseQuery += ` AND approved_date >= @startDate`;
    } else if (endDate) {
      baseQuery += ` AND approved_date <= @endDate`;
    }

    // Total count query
    const countQuery = `SELECT COUNT(*) as totalCount ${baseQuery}`;
    let countRequest = pool.request();
    if (search) countRequest.input('search', `%${search}%`);
    if (project) countRequest.input('project', project);
    if (wing) countRequest.input('wing', wing);
    if (unit) countRequest.input('unit', unit);
    if (is_approved === 1 || is_approved === '1') countRequest.input('is_approved', 1);
    if (startDate) countRequest.input('startDate', startDate);
    if (endDate) countRequest.input('endDate', endDate);

    const countResult = await countRequest.query(countQuery);
    const totalCount = countResult.recordset[0].totalCount;
    const totalPages = Math.ceil(totalCount / pageSize);
    const offset = (page - 1) * pageSize;

    // Data query
    const dataQuery = `
                      SELECT 
                      suc.id,
                      suc.name AS Name,
                      suc.mobile AS Mobile,
                      suc.email AS Email,
                      suc.project AS Project,
                      suc.wing AS Wing,
                      suc.unit AS Unit,
                      suc.is_approved AS Status,
                      suc.user_role AS Role,
                      CONVERT(VARCHAR, suc.approved_date, 23) AS ApprovedDate
                    FROM sign_up_customers suc
                    WHERE 1=1
                      ${search ? 'AND suc.Name LIKE @search' : ''}
                      ${project ? 'AND suc.Project = @project' : ''}
                      ${wing ? 'AND suc.Wing = @wing' : ''}
                      ${unit ? 'AND suc.Unit = @unit' : ''}
                      ${
                        is_approved === 1 || is_approved === '1'
                          ? 'AND suc.is_approved = 1'
                          : is_approved === null || is_approved === 'null'
                            ? 'AND (suc.is_approved IS NULL OR suc.is_approved = 0)'
                            : ''
                      }
                      ${
                        startDate && endDate
                          ? 'AND suc.approved_date BETWEEN @startDate AND @endDate'
                          : startDate
                            ? 'AND suc.approved_date >= @startDate'
                            : endDate
                              ? 'AND suc.approved_date <= @endDate'
                              : ''
                      }
                    ORDER BY suc.id DESC
                    OFFSET @offset ROWS FETCH NEXT @pageSize ROWS ONLY
                     `;

    let dataRequest = pool.request().input('offset', offset).input('pageSize', pageSize);
    if (search) dataRequest.input('search', `%${search}%`);
    if (project) dataRequest.input('project', project);
    if (wing) dataRequest.input('wing', wing);
    if (unit) dataRequest.input('unit', unit);
    if (is_approved === 1 || is_approved === '1') dataRequest.input('is_approved', 1);
    if (startDate) dataRequest.input('startDate', startDate);
    if (endDate) dataRequest.input('endDate', endDate);

    const result = await dataRequest.query(dataQuery);

    // Approved and Not Approved Count Queries (with filters)
    // Approved and Not Approved Count Queries (with filters)
    const approvedBaseQuery = `
  FROM [sign_up_customers] suc
  WHERE 1=1
    ${search ? 'AND Name LIKE @search' : ''}
    ${project ? 'AND Project = @project' : ''}
    ${wing ? 'AND Wing = @wing' : ''}
    ${unit ? 'AND Unit = @unit' : ''}
    ${startDate && endDate ? 'AND approved_date BETWEEN @startDate AND @endDate' : ''}
    ${startDate && !endDate ? 'AND approved_date >= @startDate' : ''}
    ${!startDate && endDate ? 'AND approved_date <= @endDate' : ''}
    AND is_approved = 1
`;

    const notApprovedBaseQuery = `
  FROM [sign_up_customers] suc
  WHERE 1=1
    ${search ? 'AND Name LIKE @search' : ''}
    ${project ? 'AND Project = @project' : ''}
    ${wing ? 'AND Wing = @wing' : ''}
    ${unit ? 'AND Unit = @unit' : ''}
    ${startDate && endDate ? 'AND approved_date BETWEEN @startDate AND @endDate' : ''}
    ${startDate && !endDate ? 'AND approved_date >= @startDate' : ''}
    ${!startDate && endDate ? 'AND approved_date <= @endDate' : ''}
    AND (is_approved IS NULL OR is_approved = 0)
`;

    // Build filtered input params only once
    const filterInputs = (req) => {
      if (search) req.input('search', `%${search}%`);
      if (project) req.input('project', project);
      if (wing) req.input('wing', wing);
      if (unit) req.input('unit', unit);
      if (startDate) req.input('startDate', startDate);
      if (endDate) req.input('endDate', endDate);
    };

    let approvedRequest = pool.request();
    let notApprovedRequest = pool.request();
    filterInputs(approvedRequest);
    filterInputs(notApprovedRequest);

    const approvedCountQuery = `SELECT COUNT(*) as approvedCount ${approvedBaseQuery}`;
    const notApprovedCountQuery = `SELECT COUNT(*) as notApprovedCount ${notApprovedBaseQuery}`;

    const approvedCountResult = await approvedRequest.query(approvedCountQuery);
    const notApprovedCountResult = await notApprovedRequest.query(notApprovedCountQuery);

    const approvedCount = approvedCountResult.recordset[0].approvedCount;
    const notApprovedCount = notApprovedCountResult.recordset[0].notApprovedCount;

    if (!result.recordset || result.recordset.length === 0) {
      return res.status(200).json({
        message: 'No customers found',
        customers: [],
        totalRecords: 0,
        totalPages: 0,
        approvedCount,
        notApprovedCount,
      });
    }

    res.status(200).json({
      customers: result.recordset,
      totalRecords: totalCount,
      totalPages: totalPages,
      approvedCount,
      notApprovedCount,
    });
  } catch (error) {
    console.error('Error fetching signup customers:', error);
    res.status(500).json({ message: 'Error fetching customers data', error });
  }
};

export const getCustomerDetails = async (req, res) => {
  const { pan } = req.body;
  if (!pan || pan.length === 0) {
    console.error('Customer PAN is required');
    return res.status(400).json({ msg: 'Customer PAN is required' });
  }
  try {
    let pool = await connectToDatabase();
    const result = await pool.request().input('pan', sql.VarChar, pan).query(`
      SELECT * FROM customers WHERE PAN = @pan;
      SELECT * FROM customer_bookings_units WHERE PAN = @pan;
      SELECT * FROM customer_contacts WHERE PAN = @pan; 
      --SELECT  mobile, email  FROM customer_contacts  WHERE PAN = @pan GROUP BY mobile, email
      `);

    if (result.recordset.length === 0) {
      console.error('Customer not found');
      return res.status(404).json({ msg: 'Customer not found' });
    }
    res.status(200).json({
      customer: result.recordsets[0][0],
      customerUnits: result.recordsets[1],
      customerContacts: result.recordsets[2],
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ msg: 'Internal server error' });
  }
};

export const getCoapplicantDetails = async (req, res) => {
  const { pan } = req.body;
  if (!pan || pan.length === 0) {
    console.error('Customer PAN is required');
    return res.status(400).json({ msg: 'Customer PAN is required' });
  }
  try {
    let pool = await connectToDatabase();
    const result = await pool.request().input('pan', sql.VarChar, pan).query(`
      SELECT * FROM customers WHERE PAN = @pan;
      `);

    const userId = result.recordsets[0][0]?.id;
    const coapplicantResult = await pool.request().input('userId', sql.Int, userId).query(`
      SELECT * FROM co_applicants WHERE customer_id = @userId;
      `);

    res.status(200).json({
      coApplicants: coapplicantResult.recordset,
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ msg: 'Internal server error' });
  }
};

export const saveProofOfNameBank = async (req, res) => {
  try {
    console.log('Called API: saveProofOfNameBank', req.body);

    const { user_id, newBankName, imageName, rm_id, rm_name } = req.body;

    if (!user_id || !newBankName || !imageName || !rm_id || !rm_name) {
      return res.status(400).json({ success: false, message: 'Missing required fields.' });
    }

    let pool = await connectToDatabase();

    const insertQuery = `
          INSERT INTO [customer_bank_verification] 
          (user_id, customer_bank_name, bank_proof_image, rm_id, rm_name, created_at)
          VALUES (@user_id, @customer_bank_name, @bank_proof_image, @rm_id, @rm_name, GETDATE())
      `;

    await pool
      .request()
      .input('user_id', user_id)
      .input('customer_bank_name', newBankName)
      .input('bank_proof_image', imageName)
      .input('rm_id', rm_id)
      .input('rm_name', rm_name)
      .query(insertQuery);

    res.status(200).json({ success: true, message: 'Saved Data Successfully' });
  } catch (error) {
    console.error('Error saving bank proof data:', error);
    res.status(500).json({ success: false, message: 'Internal server error', error });
  }
};

export const getExistingBankDetailsByUserId = async (req, res) => {
  // console.log("called getExistingBankDetailsByUserId")
  // console.log(req.body);
  const { user_id } = req.body;
  try {
    const pool = await connectToDatabase();

    const result = await pool.request().input('user_id', user_id).query(`
    SELECT  [id]
      ,[user_id]
      ,[customer_bank_name]
      ,[bank_proof_image]
      ,[rm_id]
      ,[rm_name]
      ,[created_at]
  FROM [customer_bank_verification] where user_id=@user_id
    `);

    res.status(200).send({ success: true, data: result.recordset });
  } catch (error) {
    console.log('Error fetching existing bank details:', error);
  }
};

export const resetCustomerDetails = async (req, res) => {
  // console.log(req.body);

  const { pointHistoryAndTransactions, isVerified, surveyCompleted, leads, surveyAnswers } =
    req.body.state;
  const { customer_id } = req.body;

  try {
    const pool = await connectToDatabase();

    if (process.env.NODE_ENV === 'development') {
      // Reset Point History and Transactions
      if (pointHistoryAndTransactions) {
        await pool.request().input('customer_id', customer_id).query(`
          DELETE FROM [transactions] WHERE user_id = @customer_id;
        `);

        await pool.request().input('customer_id', customer_id).query(`
          DELETE FROM [points_history] WHERE user_id = @customer_id;
        `);
      }

      // Reset Is Verified
      if (isVerified) {
        await pool.request().input('customer_id', customer_id).query(`
          UPDATE [customers] SET is_verified = 0 WHERE id = @customer_id;
        `);
      }

      // Reset Survey Completed
      if (surveyCompleted) {
        await pool.request().input('customer_id', customer_id).query(`
          UPDATE [customers] SET survey_completed = 0 WHERE id = @customer_id;
        `);
      }

      // Delete Survey Answers
      if (surveyAnswers) {
        await pool.request().input('customer_id', customer_id).query(`
          DELETE FROM [survey_answers] WHERE user_id = @customer_id;
        `);
      }

      // Delete Leads
      if (leads) {
        const leadResult = await pool.request().input('customer_id', customer_id).query(`
          SELECT [sales_app_lead_id]
          FROM [leads]
          WHERE user_id = @customer_id
        `);

        // Check if there are results

        await pool.request().input('customer_id', customer_id).query(`
        DELETE FROM [RefferalAndLoyaltyNewOne].[dbo].[leads]
        WHERE user_id = @customer_id;
      `);
        if (leadResult.recordset && leadResult.recordset.length > 0) {
          for (const lead of leadResult.recordset) {
            const salesAppLeadId = lead.sales_app_lead_id;

            // Skip null or undefined sales_app_lead_id
            if (!salesAppLeadId) {
              console.log('Skipping null or undefined sales_app_lead_id');
              continue;
            }

            // Delete from lead_allotments
            await pool.request().input('sales_app_lead_id', salesAppLeadId).query(`
              DELETE FROM [RefferalAndLoyaltyNewOne].[dbo].[lead_allotments]
              WHERE sales_app_lead_id = @sales_app_lead_id;
            `);

            // Delete from lead_tokens
            await pool.request().input('sales_app_lead_id', salesAppLeadId).query(`
              DELETE FROM [RefferalAndLoyaltyNewOne].[dbo].[lead_tokens]
              WHERE sales_app_lead_id = @sales_app_lead_id;
            `);

            // Delete from leads

            console.log(`Processed sales_app_lead_id: ${salesAppLeadId}`);
          }
        } else {
          console.log('No sales_app_lead_id found for the customer.');
        }
      }

      res.status(200).send({
        success: true,
        message: 'Customer details have been reset successfully.',
      });
    } else {
      res.status(200).send({
        success: true,
        message: 'Node Env Required Developement',
      });
    }
  } catch (error) {
    console.log('Error in resetCustomerDetails:', error);
    res.status(500).send({
      success: false,
      message: 'An error occurred while resetting customer details.',
      error: error.message,
    });
  }
};

export const sendOtpUpdateCustomerData = async (req, res) => {
  const { customer_id, mobile, email } = req.body;
  // console.log(req.body)
  const newMobile = mobile?.updatedMobile;
  const newEmail = email?.updatedEmail;
  //validate mobile number
  const phoneNumber = parsePhoneNumberFromString(newMobile);

  if (!phoneNumber || !phoneNumber.isValid()) {
    return res.status(400).json({ error: 'Invalid mobile number.' });
  }

  try {
    let pool = await connectToDatabase();

    const checkExistsQuery = await pool
      .request()
      .input('newMobile', sql.VarChar, newMobile)
      .input('newEmail', sql.VarChar, newEmail).query(`
        SELECT *,
          CASE 
            WHEN email = @newEmail AND mobile = @newMobile THEN 'both'
            WHEN email = @newEmail THEN 'email'
            WHEN mobile = @newMobile THEN 'mobile'
          END AS matchType
        FROM customer_contacts
        WHERE (email = @newEmail OR mobile = @newMobile);
      `);

    if (checkExistsQuery.recordset.length > 0) {
      // Determine which value matched
      const matchedContacts = checkExistsQuery.recordset.map((contact) => contact.matchType);
      const uniqueMatches = [...new Set(matchedContacts)]; // Remove duplicates

      let errorMessage = '';
      if (uniqueMatches.includes('both')) {
        errorMessage += 'Both Email and Mobile';
      } else if (uniqueMatches.includes('email') && uniqueMatches.includes('mobile')) {
        errorMessage += 'Email and Mobile';
      } else if (uniqueMatches.includes('email')) {
        errorMessage += 'Email';
      } else if (uniqueMatches.includes('mobile')) {
        errorMessage += 'Mobile';
      }
      errorMessage += ' already exist in the database.';

      return res.status(404).json({ message: errorMessage });
    }

    // Generate OTP
    const mobileOtp = Math.floor(Math.random() * (9999 - 1000 + 1) + 1000);
    const emailOtp = Math.floor(Math.random() * (9999 - 1000 + 1) + 1000);

    // Store OTP expiry
    const otpExpiry = new Date(Date.now() + 10 * 60 * 1000); // Expiry time: 10 minutes

    // Send OTPs to mobile and/or email based on the presence of new values
    if (newMobile && newEmail) {
      if (process.env.NODE_ENV === 'production' || process.env.NODE_ENV === 'sandbox') {
        sendOTP(newMobile, mobileOtp);
        sendOTPEmail(newEmail, emailOtp);
        sendWhatsAppOtpToRnl({ otp: mobileOtp, mobile: newMobile });
      }

      // Insert mobile OTP
      await pool
        .request()
        .input('user_id', sql.Int, customer_id)
        .input('mobile', sql.VarChar, newMobile)
        .input('mobileOtp', sql.Int, mobileOtp)
        .input('expires_at', sql.DateTime, otpExpiry)
        .query(
          'INSERT INTO otp_codes (user_id, mobile_or_email, otp, expires_at) VALUES (@user_id, @mobile, @mobileOtp, @expires_at)'
        );

      // Insert email OTP
      await pool
        .request()
        .input('user_id', sql.Int, customer_id)
        .input('email', sql.VarChar, newEmail)
        .input('emailOtp', sql.Int, emailOtp)
        .input('expires_at', sql.DateTime, otpExpiry)
        .query(
          'INSERT INTO otp_codes (user_id, mobile_or_email, otp, expires_at) VALUES (@user_id, @email, @emailOtp, @expires_at)'
        );

      return res.status(200).send({
        message: `OTP sent to ${newMobile ? 'mobile' : ''}${newMobile && newEmail ? ' and ' : ''}${newEmail ? 'email' : ''}.`,
        emailOtp,
        mobileOtp,
      });
    } else if (newMobile) {
      if (process.env.NODE_ENV === 'production' || process.env.NODE_ENV === 'sandbox') {
        sendOTP(newMobile, mobileOtp);
        sendWhatsAppOtpToRnl({ otp: mobileOtp, mobile: newMobile });
      }

      // Insert mobile OTP
      await pool
        .request()
        .input('user_id', sql.Int, customer_id)
        .input('mobile', sql.VarChar, newMobile)
        .input('otp', sql.Int, mobileOtp)
        .input('expires_at', sql.DateTime, otpExpiry)
        .query(
          'INSERT INTO otp_codes (user_id, mobile_or_email, otp, expires_at) VALUES (@user_id, @mobile, @otp, @expires_at)'
        );

      return res.status(200).send({
        message: `OTP sent to ${newMobile ? 'mobile' : ''}${newMobile && newEmail ? ' and ' : ''}${newEmail ? 'email' : ''}.`,
        mobileOtp,
      });
    } else if (newEmail) {
      if (process.env.NODE_ENV === 'production' || process.env.NODE_ENV === 'sandbox') {
        sendOTPEmail(newEmail, emailOtp);
      }

      // Insert email OTP
      await pool
        .request()
        .input('user_id', sql.Int, customer_id)
        .input('email', sql.VarChar, newEmail)
        .input('otp', sql.Int, emailOtp)
        .input('expires_at', sql.DateTime, otpExpiry)
        .query(
          'INSERT INTO otp_codes (user_id, mobile_or_email, otp, expires_at) VALUES (@user_id, @email, @otp, @expires_at)'
        );

      return res.status(200).send({
        message: `OTP sent to ${newMobile ? 'mobile' : ''}${newMobile && newEmail ? ' and ' : ''}${newEmail ? 'email' : ''}.`,
        emailOtp,
      });
    }
  } catch (err) {
    console.error(err);
    return res.status(500).json({ msg: 'Internal server error' });
  }
};

export const updateCustomerData = async (req, res) => {
  const { customer_id, mobile, email } = req.body;
  const newMobile = mobile.updatedMobile;
  const newEmail = email.updatedEmail;
  const prevMobile = req.body.originalMobile;
  const prevEmail = req.body.originalEmail;
  const mobileOtp = mobile.otp;
  const emailOtp = email.otp;
  // console.log("updateCustomerData");
  try {
    // console.log("customer_id",customer_id)
    let pool = await connectToDatabase();

    // Initialize flags for OTP validation
    let emailOtpValid = true;
    let mobileOtpValid = true;
    // Validate OTPs for newEmail and newMobile if provided
    if (newEmail) {
      let emailOtpResult = await pool
        .request()
        .input('emailOtp', sql.Int, emailOtp)
        .query('SELECT * FROM otp_codes WHERE otp = @emailOtp AND is_used = 0');

      if (emailOtpResult.recordset.length > 0) {
        const userOtp = emailOtpResult.recordset[0];
        const expiryTime = userOtp.expires_at;
        const storedMobileOrEmail = userOtp.mobile_or_email;

        if (storedMobileOrEmail == newEmail) {
          if (expiryTime > new Date()) {
            emailOtpValid = true;
          } else {
            return res.status(400).send('Email OTP Expired');
          }
        } else {
          return res.status(404).send('Email Mismatch');
        }
      } else {
        emailOtpValid = false;
      }
    }
    if (newMobile) {
      let mobileOtpResult = await pool
        .request()
        .input('mobileOtp', sql.Int, mobileOtp)
        .query('SELECT * FROM otp_codes WHERE otp = @mobileOtp AND is_used = 0');

      if (mobileOtpResult.recordset.length > 0) {
        const userOtp = mobileOtpResult.recordset[0];
        const expiryTime = userOtp.expires_at;
        const storedMobileOrEmail = userOtp.mobile_or_email;

        if (storedMobileOrEmail == newMobile) {
          if (expiryTime > new Date()) {
            mobileOtpValid = true;
          } else {
            return res.status(400).send('Mobile OTP Expired');
          }
        } else {
          return res.status(404).send('Mobile Mismatch');
        }
      } else {
        mobileOtpValid = false;
      }
    }

    if (!emailOtpValid && newEmail && !mobileOtpValid && newMobile) {
      return res.status(400).json({
        success: false,
        message: 'Both OTPs are incorrect. Please try again.',
        otpErrors: { email: true, mobile: true },
      });
    } else if (!emailOtpValid && newEmail) {
      return res.status(400).json({
        success: false,
        message: 'OTP for email is incorrect. Please try again.',
        otpErrors: { email: true, mobile: false },
      });
    } else if (!mobileOtpValid && newMobile) {
      return res.status(400).json({
        success: false,
        message: 'OTP for mobile is incorrect. Please try again.',
        otpErrors: { email: false, mobile: true },
      });
    }

    // If OTPs are valid, mark them as used
    if (newEmail && emailOtpValid && newMobile && mobileOtpValid) {
      await pool
        .request()
        .input('mobileOrEmailEmail', sql.VarChar, newEmail)
        .input('otpEmail', sql.VarChar(4), emailOtp)
        .query(
          'UPDATE otp_codes SET is_used = 1 WHERE mobile_or_email = @mobileOrEmailEmail AND otp = @otpEmail'
        );

      await pool
        .request()
        .input('mobileOrEmailMobile', sql.VarChar, newMobile)
        .input('otpMobile', sql.VarChar(4), mobileOtp)
        .query(
          'UPDATE otp_codes SET is_used = 1 WHERE mobile_or_email = @mobileOrEmailMobile AND otp = @otpMobile'
        );
    } else if (newEmail && emailOtpValid) {
      await pool
        .request()
        .input('mobileOrEmailEmail', sql.VarChar, newEmail)
        .input('otpEmail', sql.VarChar(4), emailOtp)
        .query(
          'UPDATE otp_codes SET is_used = 1 WHERE mobile_or_email = @mobileOrEmailEmail AND otp = @otpEmail'
        );
    } else if (newMobile && mobileOtpValid) {
      await pool
        .request()
        .input('mobileOrEmailMobile', sql.VarChar, newMobile)
        .input('otpMobile', sql.VarChar(4), mobileOtp)
        .query(
          'UPDATE otp_codes SET is_used = 1 WHERE mobile_or_email = @mobileOrEmailMobile AND otp = @otpMobile'
        );
    }
    // Extract country code from the mobile number using libphonenumber-js
    let countryCodeExtracted = null;
    if (newMobile) {
      const phoneNumber = parsePhoneNumberFromString(newMobile);
      if (phoneNumber && phoneNumber.isValid()) {
        countryCodeExtracted = phoneNumber.countryCallingCode;
      }
    }

    const updateResult = await pool
      .request()
      .input('prevMobile', sql.VarChar, prevMobile)
      .input('prevEmail', sql.VarChar, prevEmail)
      .input('newMobile', sql.VarChar, newMobile ? newMobile : null)
      .input('newEmail', sql.VarChar, newEmail ? newEmail : null)
      .input('userId', sql.Int, customer_id)
      .input('country_code', sql.VarChar, countryCodeExtracted).query(`
        UPDATE customer_contacts
      SET email = COALESCE(@newEmail, email),
          mobile = COALESCE(@newMobile, mobile),
          country_code = COALESCE(@country_code, country_code),
          updated_at = GETDATE()
      WHERE customer_id = @userId
      AND email = @prevEmail
      AND mobile = @prevMobile;`);
    // console.log("updateResult", updateResult)

    const updateResult2 = await pool
      .request()
      .input('prevMobile', sql.VarChar, prevMobile)
      .input('prevEmail', sql.VarChar, prevEmail)
      .input('newMobile', sql.VarChar, newMobile ? newMobile : null)
      .input('newEmail', sql.VarChar, newEmail ? newEmail : null)
      .input('userId', sql.Int, customer_id)
      .input('country_code', sql.VarChar, countryCodeExtracted).query(`
        UPDATE customers
      SET email = COALESCE(@newEmail, email),
          mobile = COALESCE(@newMobile, mobile),
          country_code = COALESCE(@country_code, country_code),
          created_at = GETDATE()
      WHERE customer_id = @userId;`);

    // console.log("updateResult2", updateResult2)

    if (updateResult.rowsAffected[0] === 0 && updateResult2.rowsAffected[0] === 0) {
      return res.status(400).send({
        success: false,
        message: 'No matching contact found to update.',
      });
    }

    return res.status(200).send({ success: true, message: 'Contact info updated successfully.' });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ msg: 'Error validating OTPs and updating contact info' });
  }
};

export const getSignupCustomerDetails = async (req, res) => {
  const { id } = req.body;
  if (!id || id.length === 0) {
    console.error(" Signup Customer's Id is required");
    return res.status(400).json({ msg: ' Signup Customer Id is required' });
  }
  try {
    let pool = await connectToDatabase();
    const result = await pool.request().input('id', id).query(`select
      [id]
      ,[Name]
      ,[Mobile]
      ,[Email]
      ,[Project]
      ,[Wing]
      ,[Unit]
      ,[panDocument]
      ,[index2Document]
      ,[is_approved]
      ,[reason]
      ,[dob]
      ,[pan]
      ,[unit_id]
      ,[user_role]
      ,[tenantRentAgreementDocument]
  FROM [sign_up_customers] where id = ${id}`);
    if (result.recordset.length === 0) {
      console.error('Customer not found');
      return res.status(404).json({ msg: ' Signup Customer not found' });
    }
    const customerData = result.recordset[0];

    // Construct URLs to access the files
    const normalizeToWebp = (filename) => filename?.replace(/\.(png|jpg|jpeg)$/i, '.webp');
    // VIEW URLS (INLINE)
    const panDocumentUrl = await getPhotoByKey(
      normalizeToWebp(customerData?.panDocument),
      'inline'
    );
    const index2DocumentUrl = await getPhotoByKey(
      normalizeToWebp(customerData?.index2Document),
      'inline'
    );
    console.log(
      'customerData?.tenantRentAgreementDocument',
      customerData?.tenantRentAgreementDocument
    );
    const tenantRentAgreementDocumentUrl = await getPhotoByKey(
      normalizeToWebp(customerData?.tenantRentAgreementDocument),
      'inline'
    );

    // DOWNLOAD URLS (ATTACHMENT)
    const panDocumentUrlDownload = await getPhotoByKey(customerData?.panDocument, 'attachment');
    const index2DocumentUrlDownload = await getPhotoByKey(
      customerData?.index2Document,
      'attachment'
    );
    const tenantRentAgreementDocumentUrlDownload = await getPhotoByKey(
      customerData?.tenantRentAgreementDocument,
      'attachment'
    );

    // const panDocumentUrl = `${req.protocol}://${req.get("host")}/${customerData.panDocument}`;
    // const index2DocumentUrl = `${req.protocol}://${req.get("host")}/${customerData.index2Document}`;

    const finalData = {
      ...customerData,
      panDocumentUrl,
      index2DocumentUrl,
      panDocumentUrlDownload,
      index2DocumentUrlDownload,
      tenantRentAgreementDocumentUrl,
      tenantRentAgreementDocumentUrlDownload,
    };

    res.status(200).json({ customer: finalData });
  } catch (err) {
    console.error(err);
    res.status(500).json({ msg: 'Internal server error', error: err });
  }
};

export const editCustomerDetails = async (req, res) => {
  const { id, name, email, mobile } = req.body;
  if (!id || !name || !email || !mobile) {
    console.error('All fields are required');
    return res.status(400).json({ msg: 'All fields are required' });
  }
  try {
    let pool = await connectToDatabase();
    const result = await pool
      .request()
      .input('id', id)
      .input('name', name)
      .input('email', email)
      .input('mobile', mobile).query(`update  [customers] 
      set name = @name, email = @email, mobile = @mobile
      where CustomerId = ${id}`);
    if (!result) {
      console.error('Customer not found');
      return res.status(400).json({ msg: 'Customer not found' });
    }
    res.status(201).json({ msg: 'Customer details updated successfully', data: result });
  } catch (err) {
    console.error(err);
    res.status(500).json({ msg: 'Internal Server Error' });
  }
};
export const getQueriesAndDetailsForRm = async (req, res) => {
  const {
    id,
    search,
    project,
    wing,
    unit,
    paymentPage = 1,
    paymentPageSize = 10,
    loginPage = 1,
    loginPageSize = 10,
    status,
  } = req.body;

  try {
    const pool = await connectToDatabase();

    // Step 1: Get allowed projects and wings
    const adminUserProjectsQuery = `
      SELECT project_name, wing_name
      FROM admin_users_projects
      WHERE admin_user_id = @id
    `;
    const adminUserProjectsResult = await pool
      .request()
      .input('id', sql.Int, id)
      .query(adminUserProjectsQuery);

    const projectsAndWings = adminUserProjectsResult.recordset;

    if (projectsAndWings.length === 0) {
      return res.status(404).json({
        message: 'No projects or wings found for the provided admin_user_id',
      });
    }

    // Step 2: Build OR condition for all project+wing combos
    const projectWingConditionsGrouped = `(${projectsAndWings
      .map((_, index) => `(project = @project${index} AND wing = @wing${index})`)
      .join(' OR ')})`;

    // Step 3: Setup query templates
    const baseSelectFields = `
      id, first_name, last_name, mobile, email, project, wing, unit, query, customer_id, status, Created_at, Updated_at
    `;

    // Payment Queries
    let paymentQuery = `SELECT ${baseSelectFields}
      FROM customer_queries
      WHERE query_type = 'payment' AND ${projectWingConditionsGrouped}
    `;
    let paymentCountQuery = `
      SELECT COUNT(*) as totalCount
      FROM customer_queries
      WHERE query_type = 'payment' AND ${projectWingConditionsGrouped}
    `;

    // Login Queries
    let loginQuery = `SELECT ${baseSelectFields}
      FROM customer_queries
      WHERE query_type = 'login' AND ${projectWingConditionsGrouped}
    `;
    let loginCountQuery = `
      SELECT COUNT(*) as totalCount
      FROM customer_queries
      WHERE query_type = 'login' AND ${projectWingConditionsGrouped}
    `;

    // Step 4: Create parameterized queries
    const paymentParams = pool.request();
    const paymentCountParams = pool.request();
    const loginParams = pool.request();
    const loginCountParams = pool.request();

    projectsAndWings.forEach((item, index) => {
      paymentParams.input(`project${index}`, sql.VarChar, item.project_name);
      paymentParams.input(`wing${index}`, sql.VarChar, item.wing_name);
      paymentCountParams.input(`project${index}`, sql.VarChar, item.project_name);
      paymentCountParams.input(`wing${index}`, sql.VarChar, item.wing_name);
      loginParams.input(`project${index}`, sql.VarChar, item.project_name);
      loginParams.input(`wing${index}`, sql.VarChar, item.wing_name);
      loginCountParams.input(`project${index}`, sql.VarChar, item.project_name);
      loginCountParams.input(`wing${index}`, sql.VarChar, item.wing_name);
    });

    // Step 5: Optional filters
    if (project) {
      const clause = ` AND project = @projectFilter`;
      paymentQuery += clause;
      paymentCountQuery += clause;
      loginQuery += clause;
      loginCountQuery += clause;
      paymentParams.input('projectFilter', sql.VarChar, project);
      paymentCountParams.input('projectFilter', sql.VarChar, project);
      loginParams.input('projectFilter', sql.VarChar, project);
      loginCountParams.input('projectFilter', sql.VarChar, project);
    }

    if (wing) {
      const clause = ` AND wing = @wingFilter`;
      paymentQuery += clause;
      paymentCountQuery += clause;
      loginQuery += clause;
      loginCountQuery += clause;
      paymentParams.input('wingFilter', sql.VarChar, wing);
      paymentCountParams.input('wingFilter', sql.VarChar, wing);
      loginParams.input('wingFilter', sql.VarChar, wing);
      loginCountParams.input('wingFilter', sql.VarChar, wing);
    }

    if (unit) {
      const clause = ` AND unit = @unitFilter`;
      paymentQuery += clause;
      paymentCountQuery += clause;
      loginQuery += clause;
      loginCountQuery += clause;
      paymentParams.input('unitFilter', sql.VarChar, unit);
      paymentCountParams.input('unitFilter', sql.VarChar, unit);
      loginParams.input('unitFilter', sql.VarChar, unit);
      loginCountParams.input('unitFilter', sql.VarChar, unit);
    }

    if (status) {
      const statusClause = ` AND status = @statusFilter`;

      paymentQuery += statusClause;
      paymentCountQuery += statusClause;
      loginQuery += statusClause;
      loginCountQuery += statusClause;

      paymentParams.input('statusFilter', sql.VarChar, status);
      paymentCountParams.input('statusFilter', sql.VarChar, status);
      loginParams.input('statusFilter', sql.VarChar, status);
      loginCountParams.input('statusFilter', sql.VarChar, status);
    }

    if (search) {
      const searchClause = ` AND (
        first_name LIKE @searchFilter OR
        last_name LIKE @searchFilter OR
        mobile LIKE @searchFilter OR
        email LIKE @searchFilter
      )`;
      paymentQuery += searchClause;
      paymentCountQuery += searchClause;
      loginQuery += searchClause;
      loginCountQuery += searchClause;
      const searchPattern = `%${search}%`;
      paymentParams.input('searchFilter', sql.VarChar, searchPattern);
      paymentCountParams.input('searchFilter', sql.VarChar, searchPattern);
      loginParams.input('searchFilter', sql.VarChar, searchPattern);
      loginCountParams.input('searchFilter', sql.VarChar, searchPattern);
    }

    // Step 6: Pagination
    const paymentOffset = (paymentPage - 1) * paymentPageSize;
    paymentQuery += ` ORDER BY created_at DESC OFFSET @offset ROWS FETCH NEXT @limit ROWS ONLY`;
    paymentParams.input('offset', sql.Int, paymentOffset);
    paymentParams.input('limit', sql.Int, paymentPageSize);

    const loginOffset = (loginPage - 1) * loginPageSize;
    loginQuery += ` ORDER BY created_at DESC OFFSET @offset ROWS FETCH NEXT @limit ROWS ONLY`;
    loginParams.input('offset', sql.Int, loginOffset);
    loginParams.input('limit', sql.Int, loginPageSize);

    // Step 7: Execute
    const [paymentCountResult, paymentResult, loginCountResult, loginResult] = await Promise.all([
      paymentCountParams.query(paymentCountQuery),
      paymentParams.query(paymentQuery),
      loginCountParams.query(loginCountQuery),
      loginParams.query(loginQuery),
    ]);

    // Step 8: Response
    res.status(200).json({
      paymentQueries: paymentResult.recordset,
      paymentTotalPages: Math.ceil(paymentCountResult.recordset[0].totalCount / paymentPageSize),
      paymentTotalCount: paymentCountResult.recordset[0].totalCount,

      loginQueries: loginResult.recordset,
      loginTotalPages: Math.ceil(loginCountResult.recordset[0].totalCount / loginPageSize),
      loginTotalCount: loginCountResult.recordset[0].totalCount,
    });
  } catch (error) {
    console.error('Error fetching queries and details for RM:', error);
    res.status(500).json({ message: 'Internal server error', error });
  }
};

// -------------------------------------------------------------------------------------------->

export const getQueriesAndDetails = async (req, res) => {
  const {
    search,
    project,
    wing,
    unit,
    paymentPage = 1,
    paymentPageSize = 10,
    loginPage = 1,
    loginPageSize = 10,
    status,
  } = req.body;

  try {
    let pool = await connectToDatabase();

    /*** For 'payment' queries ***/
    let paymentCountQuery = `SELECT COUNT(*) as totalCount FROM [customer_queries] WHERE query_type = 'payment'`;
    let paymentDataQuery = `
      SELECT 
        *
      FROM [customer_queries]
      WHERE query_type = 'payment'
    `;

    const paymentQueryParams = pool.request();

    // Apply filters to 'payment' queries
    if (search && search.trim() !== '') {
      paymentCountQuery += ` AND first_name LIKE '%' + @search + '%'`;
      paymentDataQuery += ` AND first_name LIKE '%' + @search + '%'`;
      paymentQueryParams.input('search', search);
    }

    if (project && project.trim() !== '') {
      paymentCountQuery += ` AND project = @project`;
      paymentDataQuery += ` AND project = @project`;
      paymentQueryParams.input('project', project);
    }

    if (wing && wing.trim() !== '') {
      paymentCountQuery += ` AND wing = @wing`;
      paymentDataQuery += ` AND wing = @wing`;
      paymentQueryParams.input('wing', wing);
    }

    if (unit && unit.trim() !== '') {
      paymentCountQuery += ` AND unit = @unit`;
      paymentDataQuery += ` AND unit = @unit`;
      paymentQueryParams.input('unit', unit);
    }

    if (status) {
      paymentCountQuery += ` AND status = @status`;
      paymentDataQuery += ` AND status = @status`;
      paymentQueryParams.input('status', status);
    }

    // Pagination for 'payment' queries
    const paymentOffset = (paymentPage - 1) * paymentPageSize;
    paymentDataQuery += ` ORDER BY id desc OFFSET @paymentOffset ROWS FETCH NEXT @paymentPageSize ROWS ONLY`;
    paymentQueryParams.input('paymentOffset', paymentOffset);
    paymentQueryParams.input('paymentPageSize', paymentPageSize);

    // Execute 'payment' queries
    const paymentCountResult = await paymentQueryParams.query(paymentCountQuery);
    const paymentTotalCount = paymentCountResult.recordset[0].totalCount;

    const paymentResult = await paymentQueryParams.query(paymentDataQuery);
    const paymentData = paymentResult.recordset;

    /*** For 'login' queries ***/
    let loginCountQuery = `SELECT COUNT(*) as totalCount FROM [customer_queries] WHERE query_type = 'login'`;
    let loginDataQuery = `
      SELECT 
        id, first_name, last_name, mobile, email, project, wing, unit, query, customer_id, status,Created_at
      FROM [customer_queries]
      WHERE query_type = 'login'
    `;

    const loginQueryParams = pool.request();

    // Apply filters to 'login' queries
    if (search && search.trim() !== '') {
      loginCountQuery += ` AND first_name LIKE '%' + @search + '%'`;
      loginDataQuery += ` AND first_name LIKE '%' + @search + '%'`;
      loginQueryParams.input('search', search);
    }

    if (project && project.trim() !== '') {
      loginCountQuery += ` AND project = @project`;
      loginDataQuery += ` AND project = @project`;
      loginQueryParams.input('project', project);
    }

    if (wing && wing.trim() !== '') {
      loginCountQuery += ` AND wing = @wing`;
      loginDataQuery += ` AND wing = @wing`;
      loginQueryParams.input('wing', wing);
    }

    if (unit && unit.trim() !== '') {
      loginCountQuery += ` AND unit = @unit`;
      loginDataQuery += ` AND unit = @unit`;
      loginQueryParams.input('unit', unit);
    }

    if (status) {
      loginCountQuery += ` AND status = @status`;
      loginDataQuery += ` AND status = @status`;
      loginQueryParams.input('status', status);
    }

    // Pagination for 'login' queries
    const loginOffset = (loginPage - 1) * loginPageSize;
    loginDataQuery += ` ORDER BY id desc OFFSET @loginOffset ROWS FETCH NEXT @loginPageSize ROWS ONLY`;
    loginQueryParams.input('loginOffset', loginOffset);
    loginQueryParams.input('loginPageSize', loginPageSize);

    // Execute 'login' queries
    const loginCountResult = await loginQueryParams.query(loginCountQuery);
    const loginTotalCount = loginCountResult.recordset[0].totalCount;

    const loginResult = await loginQueryParams.query(loginDataQuery);
    const loginData = loginResult.recordset;
    // console.log("loginData",loginData)
    // console.log("paymentData",paymentData)
    // Return both counts and data
    res.status(200).json({
      paymentQueries: paymentData,
      paymentTotalPages: Math.ceil(paymentTotalCount / paymentPageSize),
      paymentTotalCount,
      loginQueries: loginData,
      loginTotalPages: Math.ceil(loginTotalCount / loginPageSize),
      loginTotalCount,
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: 'Error fetching customers data', error });
  }
};

// -------------------------------------------------------------------------------------------->

export const getQueriesById = async (req, res) => {
  const customer_id = req.body.id;
  if (!customer_id) {
    console.error('All fields are required');
    return res.status(400).json({ msg: 'All fields are required' });
  }
  try {
    let pool = await connectToDatabase();
    const result = await pool.request().input('customer_id', customer_id).query(`
            SELECT * FROM [customer_queries]
            where id = ${customer_id}
        `);
    if (!result) {
      console.error('Customer not found');
      return res.status(404).json({ msg: 'Customer not found' });
    }
    res.status(201).json({
      msg: 'Customer details fetched successfully',
      data: result.recordset[0],
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ msg: 'Internal server error' });
  }
};

export const createNewQuery = async (req, res) => {
  const { firstName, lastName, mobile, email, project, wing, unit, customer_query, customer_id } =
    req.body;
  // console.log("body", req.body);
  if (!customer_query || !firstName || !mobile) {
    console.error('All fields are required');
    return res.status(400).json({ msg: 'All fields are required' });
  }
  try {
    let pool = await connectToDatabase();
    const request = await pool
      .request()
      .input('first_name', sql.VarChar, firstName)
      .input('last_name', sql.VarChar, lastName)
      .input('mobile', sql.BigInt, mobile)
      .input('email', sql.NVarChar, email)
      .input('project', sql.VarChar, project)
      .input('wing', sql.NVarChar, wing)
      .input('unit', sql.NVarChar, unit)
      .input('query', sql.NVarChar, customer_query)
      .input('query_type', sql.VarChar, 'login');
    // .query(
    //   `INSERT INTO customer_queries (first_name, mobile, email, project, wing, unit, query, last_name) VALUES (@first_name, @mobile, @email, @project, @wing, @unit, @query, @last_name)`
    // );

    let query =
      'INSERT INTO customer_queries (first_name, mobile, email, project, wing, unit, query, last_name, query_type) VALUES (@first_name, @mobile, @email, @project, @wing, @unit, @query, @last_name, @query_type)';

    // Only add customer_id if it is provided
    if (customer_id !== undefined && customer_id !== null && customer_id !== '') {
      request.input('customer_id', sql.VarChar, customer_id);
      query =
        'INSERT INTO customer_queries (first_name, mobile, email, project, wing, unit, query, last_name, customer_id, query_type) VALUES (@first_name, @mobile, @email, @project, @wing, @unit, @query, @last_name, @customer_id, @query_type)';
    }

    let result = await request.query(query);

    if (!result) {
      console.error('Error sending query! Please try again.');
      return res.status(404).send('Error sending query! Please try again.');
    }

    //--------->Send WhatsApp Message here
    try {
      let name = firstName + ' ' + lastName;
      const body = { name, mobile };
      rnltroubleLoggingQueryWhatsAppMessage(body);

      troubleLoginEmailSend({ name, mobile, destination: email });
      console.log('WhatsApp message sent successfully!');
    } catch (error) {
      console.error('Failed to send WhatsApp message:', error.message);
    }

    res.send('Query sent successfully');
  } catch (err) {
    console.error(err);
    res.status(200).send('Internal server error');
  }
};

export const verifyOtp = async (req, res) => {
  const { userId, mobile, otp } = req.body;

  try {
    let pool = await connectToDatabase();
    const request = pool.request();

    const result = await request
      .input('userId', sql.Int, userId)
      .input('mobile', sql.VarChar, mobile)
      .input('otp', sql.Int, otp)
      .query(
        `SELECT * FROM [otp_codes] 
         WHERE user_id = @userId AND mobile = @mobile AND otp = @otp AND is_used = 0 `
      );

    if (result.recordset.length > 0) {
      await request
        .input('userId', sql.Int, userId)
        .input('mobile', sql.VarChar, mobile)
        .input('otp', sql.Int, otp)
        .query(
          `UPDATE [otp_codes] 
           SET is_used = 1 
           WHERE user_id = @userId AND mobile = @mobile AND otp = @otp`
        );

      res.status(200).json({ message: 'OTP verified successfully' });
    } else {
      res.status(400).json({ message: 'Invalid or expired OTP' });
    }
  } catch (err) {
    res.status(500).send(err.toString());
  }
};

export const getAllCustomerCounts = async (req, res) => {
  try {
    let pool = await connectToDatabase();
    const result = await pool.request().query(`
      SELECT 
        COUNT(*) AS totalCustomers
      FROM 
        [customers]
    `);
    const totalCustomers = result.recordset[0].totalCustomers;
    res.status(200).json({ totalCustomers });
  } catch (err) {
    console.error(err);
    res.status(500).json({ msg: 'Internal server error' });
  }
};

export const getSignupCustomersCount = async (req, res) => {
  try {
    let pool = await connectToDatabase();
    const result = await pool.request().query(`

      SELECT 
        COUNT(*) AS totalCustomers
      FROM 
        [sign_up_customers]
    `);
    const totalCustomers = result.recordset[0].totalCustomers;
    res.status(200).json({ totalCustomers });
  } catch (err) {
    console.error(err);
    res.status(500).json({ msg: 'Internal server error' });
  }
};

export const getAllQueriesCount = async (req, res) => {
  try {
    let pool = await connectToDatabase();
    const result = await pool.request().query(`
      SELECT 
        COUNT(*) AS totalQueries
      FROM 
        [customer_queries]
    `);
    const totalQueries = result.recordset[0].totalQueries;
    // console.log(totalQueries)
    // console.log(totalQueries)
    res.status(200).json({ totalQueries });
  } catch (err) {
    console.error(err);
    res.status(500).json({ msg: 'Internal server error' });
  }
};

export const getAllCronNotification = async (req, res) => {
  let pool = await connectToDatabase();
  try {
    const result = await pool.request().query(`
        SELECT [id]
              ,[description]
              ,[type]
              ,[status]
              ,[statusCode]
              ,[createdAt]
              ,[read_by]
        FROM [rnlNotification]
        ORDER BY [createdAt] DESC
      `);

    res.status(200).json({
      success: true,
      data: result.recordset,
    });
  } catch (error) {
    console.error('Error fetching cron logs:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to fetch cron logs',
      error: error.message,
    });
  }
};

export const markNotificationAsRead = async (req, res) => {
  let pool = await connectToDatabase(); // Connect to the database
  try {
    // console.log(req.body);
    const { notificationId, id } = req.body;

    // Validate input
    if (!notificationId || !id) {
      return res.status(400).json({ message: 'Invalid request data' });
    }

    // Retrieve the current read_by array for the notification
    const result = await pool
      .request()
      .input('notificationId', notificationId)
      .query('SELECT read_by FROM rnlNotification WHERE id = @notificationId');

    const currentReadBy = result.recordset[0]?.read_by || '[]'; // Default to empty array if null
    const updatedReadBy = JSON.parse(currentReadBy);

    // Check if the user's ID is already in the array
    if (!updatedReadBy.includes(id)) {
      updatedReadBy.push(id); // Add the user's ID to the array
    }

    // Update the read_by column in the database
    await pool
      .request()
      .input('updatedReadBy', JSON.stringify(updatedReadBy))
      .input('notificationId', notificationId)
      .query('UPDATE rnlNotification SET read_by = @updatedReadBy WHERE id = @notificationId');

    return res.status(200).json({ message: 'Notification marked as read' });
  } catch (error) {
    console.error('Error updating notification:', error);
    return res.status(500).json({ message: 'An error occurred', error: error.message });
  }
};

// export const Customers = async (req, res) => {
//   const {
//     id,
//     search,
//     project,
//     startDate,
//     endDate,
//     approvedPage = 1,
//     approvedPageSize = 10,
//     notApprovedPage = 1,
//     notApprovedPageSize = 10,
//   } = req.body;

//   try {
//     let pool = await connectToDatabase();

//     // Calculate separate offsets
//     const approvedOffset = (approvedPage - 1) * approvedPageSize;
//     const notApprovedOffset = (notApprovedPage - 1) * notApprovedPageSize;

//     // Base query parameters
//     const queryParams = {
//       search: search || "",
//       project: project || "",
//       startDate: startDate || null,
//       endDate: endDate || null,
//     };

//     // Approved Customers Query
//     let approvedDataQuery = `
//       SELECT c.*, a.project, a.wing, a.unit_no
//       FROM customers c
//       OUTER APPLY (
//         SELECT TOP 1 cbu.project, cbu.wing, cbu.unit_no
//         FROM customer_bookings_units cbu
//         WHERE cbu.PAN = c.PAN
//           AND EXISTS (
//             SELECT 1 FROM admin_users_projects aup
//             WHERE aup.admin_user_id = @id AND aup.project_id = cbu.BUId AND aup.wing_name = cbu.wing
//           )
//         ORDER BY cbu.id DESC
//       ) a
//       WHERE c.rm_id = @id AND c.is_verified = 1
//         AND (@search = '' OR c.name LIKE '%' + @search + '%' OR c.mobile LIKE '%' + @search + '%' OR c.email LIKE '%' + @search + '%')
//     `;

//     // Not Approved Customers Query
//     let notApprovedDataQuery = `
//       SELECT c.*, a.project, a.wing, a.unit_no
//       FROM customers c
//       OUTER APPLY (
//         SELECT TOP 1 cbu.project, cbu.wing, cbu.unit_no
//         FROM customer_bookings_units cbu
//         WHERE cbu.PAN = c.PAN
//           AND EXISTS (
//             SELECT 1 FROM admin_users_projects aup
//             WHERE aup.admin_user_id = @id AND aup.project_id = cbu.BUId AND aup.wing_name = cbu.wing
//           )
//         ORDER BY cbu.id DESC
//       ) a
//       WHERE c.rm_id = @id AND c.is_verified = 0
//         AND (@search = '' OR c.name LIKE '%' + @search + '%' OR c.mobile LIKE '%' + @search + '%' OR c.email LIKE '%' + @search + '%')
//     `;

//     // Apply project filter
//     if (project && project.trim() !== "") {
//       const projectFilter = ` AND EXISTS (
//         SELECT 1 FROM customer_bookings_units cbu
//         WHERE cbu.PAN = c.PAN AND cbu.project = @project
//       )`;

//       approvedDataQuery += projectFilter;
//       notApprovedDataQuery += projectFilter;
//     }

//     // Apply date filters
//     if (startDate) {
//       const startDateFilter = ` AND c.created_at >= @startDate `;
//       approvedDataQuery += startDateFilter;
//       notApprovedDataQuery += startDateFilter;
//     }

//     if (endDate) {
//       const endDateFilter = ` AND c.created_at <= @endDate `;
//       approvedDataQuery += endDateFilter;
//       notApprovedDataQuery += endDateFilter;
//     }

//     // Add pagination to the data queries
//     approvedDataQuery += ` ORDER BY c.id OFFSET @approvedOffset ROWS FETCH NEXT @approvedPageSize ROWS ONLY`;
//     notApprovedDataQuery += ` ORDER BY c.id OFFSET @notApprovedOffset ROWS FETCH NEXT @notApprovedPageSize ROWS ONLY`;

//     // Execute Approved Data Query
//     const approvedDataResult = await pool
//       .request()
//       .input("id", id)
//       .input("search", queryParams.search)
//       .input("project", queryParams.project)
//       .input("startDate", queryParams.startDate)
//       .input("endDate", queryParams.endDate)
//       .input("approvedOffset", approvedOffset)
//       .input("approvedPageSize", approvedPageSize)
//       .query(approvedDataQuery);

//     const approvedCustomers = approvedDataResult.recordset;

//     // Get Approved Total Count
//     const approvedCountQuery = `
//       SELECT COUNT(*) as totalCount
//       FROM customers c
//       INNER JOIN customer_bookings_units cbu ON c.PAN = cbu.PAN
//       INNER JOIN admin_users_projects aup ON aup.project_id = cbu.BUId AND aup.wing_name = cbu.wing
//       WHERE c.rm_id = @id AND aup.admin_user_id = @id
//         AND c.is_verified = 1
//         AND (@search = '' OR c.name LIKE '%' + @search + '%' OR c.mobile LIKE '%' + @search + '%' OR c.email LIKE '%' + @search + '%')
//         ${project ? `AND cbu.project = @project` : ''}
//         ${startDate ? `AND c.created_at >= @startDate` : ''}
//         ${endDate ? `AND c.created_at <= @endDate` : ''}
//     `;

//     const approvedCountResult = await pool
//       .request()
//       .input("id", id)
//       .input("search", queryParams.search)
//       .input("project", queryParams.project)
//       .input("startDate", queryParams.startDate)
//       .input("endDate", queryParams.endDate)
//       .query(approvedCountQuery);

//     const approvedTotalRecords = approvedCountResult.recordset[0].totalCount;

//     // Execute Not Approved Data Query
//     const notApprovedDataResult = await pool
//       .request()
//       .input("id", id)
//       .input("search", queryParams.search)
//       .input("project", queryParams.project)
//       .input("startDate", queryParams.startDate)
//       .input("endDate", queryParams.endDate)
//       .input("notApprovedOffset", notApprovedOffset)
//       .input("notApprovedPageSize", notApprovedPageSize)
//       .query(notApprovedDataQuery);

//     const notApprovedCustomers = notApprovedDataResult.recordset;

//     // Get Not Approved Total Count
//     const notApprovedCountQuery = `
//       SELECT COUNT(*) as totalCount
//       FROM customers c
//       INNER JOIN customer_bookings_units cbu ON c.PAN = cbu.PAN
//       INNER JOIN admin_users_projects aup ON aup.project_id = cbu.BUId AND aup.wing_name = cbu.wing
//       WHERE c.rm_id = @id AND aup.admin_user_id = @id
//         AND c.is_verified = 0
//         AND (@search = '' OR c.name LIKE '%' + @search + '%' OR c.mobile LIKE '%' + @search + '%' OR c.email LIKE '%' + @search + '%')
//         ${project ? `AND cbu.project = @project` : ''}
//         ${startDate ? `AND c.created_at >= @startDate` : ''}
//         ${endDate ? `AND c.created_at <= @endDate` : ''}
//     `;

//     const notApprovedCountResult = await pool
//       .request()
//       .input("id", id)
//       .input("search", queryParams.search)
//       .input("project", queryParams.project)
//       .input("startDate", queryParams.startDate)
//       .input("endDate", queryParams.endDate)
//       .query(notApprovedCountQuery);

//     const notApprovedTotalRecords = notApprovedCountResult.recordset[0].totalCount;

//     res.status(200).json({
//       approvedCustomers,
//       approvedTotalRecords,
//       approvedTotalPages: Math.ceil(approvedTotalRecords / approvedPageSize),
//       notApprovedCustomers,
//       notApprovedTotalRecords,
//       notApprovedTotalPages: Math.ceil(notApprovedTotalRecords / notApprovedPageSize),
//     });
//   } catch (error) {
//     console.error(error);
//     res.status(500).json({ message: "Error fetching customers data", error });
//   }
// };

// export const getAllRmCustomers = async (req, res) => {
//   const {
//     id, // Used only for fetching projects and wings
//     search,
//     project,
//     startDate,
//     endDate,
//     approvedPage = 1,
//     approvedPageSize = 10,
//     notApprovedPage = 1,
//     notApprovedPageSize = 10,
//   } = req.body;

//   try {
//     let pool = await connectToDatabase();

//     // Fetch project_name and wing_name for the given admin_user_id
//     const firstQuery = `
//       SELECT [project_name], [wing_name]
//       FROM [admin_users_projects]
//       WHERE admin_user_id = @id
//     `;

//     const firstResult = await pool
//       .request()
//       .input("id", id)
//       .query(firstQuery);

//     const projectWingData = firstResult.recordset;

//     if (projectWingData.length === 0) {
//       return res.status(404).json({ message: "No projects or wings found for the given admin user." });
//     }

//     // Prepare list of projects and wings for further queries
//     const projectsAndWings = projectWingData.map(row => ({
//       project_name: row.project_name,
//       wing_name: row.wing_name,
//     }));

//     const approvedOffset = (approvedPage - 1) * approvedPageSize;
//     const notApprovedOffset = (notApprovedPage - 1) * notApprovedPageSize;

//     const queryParams = {
//       search: search || "",
//       project: project || "",
//       startDate: startDate || null,
//       endDate: endDate || null,
//     };

//     // Convert projects and wings into SQL-friendly format
//     const projectWingCondition = projectsAndWings.map(
//       pw => `(cbu.project = '${pw.project_name}' AND cbu.wing = '${pw.wing_name}')`
//     ).join(" OR ");

//     if (!projectWingCondition) {
//       return res.status(404).json({ message: "No valid projects and wings found." });
//     }

//     // Approved Customers Query
//     let approvedDataQuery = `
//       SELECT c.*, a.project, a.wing, a.unit_no
//       FROM customers c
//       OUTER APPLY (
//         SELECT TOP 1 cbu.project, cbu.wing, cbu.unit_no
//         FROM customer_bookings_units cbu
//         WHERE cbu.PAN = c.PAN
//           AND (${projectWingCondition})
//         ORDER BY cbu.id DESC
//       ) a
//       WHERE c.is_verified = 1
//         AND (@search = '' OR c.name LIKE '%' + @search + '%' OR c.mobile LIKE '%' + @search + '%' OR c.email LIKE '%' + @search + '%')
//     `;

//     // Not Approved Customers Query
//     let notApprovedDataQuery = `
//       SELECT c.*, a.project, a.wing, a.unit_no
//       FROM customers c
//       OUTER APPLY (
//         SELECT TOP 1 cbu.project, cbu.wing, cbu.unit_no
//         FROM customer_bookings_units cbu
//         WHERE cbu.PAN = c.PAN
//           AND (${projectWingCondition})
//         ORDER BY cbu.id DESC
//       ) a
//       WHERE c.is_verified = 0
//         AND (@search = '' OR c.name LIKE '%' + @search + '%' OR c.mobile LIKE '%' + @search + '%' OR c.email LIKE '%' + @search + '%')
//     `;

//     // Apply project filter (optional)
//     if (project && project.trim() !== "") {
//       const projectFilter = ` AND EXISTS (
//         SELECT 1 FROM customer_bookings_units cbu
//         WHERE cbu.PAN = c.PAN AND cbu.project = @project
//       )`;

//       approvedDataQuery += projectFilter;
//       notApprovedDataQuery += projectFilter;
//     }

//     // Apply date filters (optional)
//     if (startDate) {
//       const startDateFilter = ` AND c.created_at >= @startDate `;
//       approvedDataQuery += startDateFilter;
//       notApprovedDataQuery += startDateFilter;
//     }

//     if (endDate) {
//       const endDateFilter = ` AND c.created_at <= @endDate `;
//       approvedDataQuery += endDateFilter;
//       notApprovedDataQuery += endDateFilter;
//     }

//     // Add pagination to the data queries
//     approvedDataQuery += ` ORDER BY c.id OFFSET @approvedOffset ROWS FETCH NEXT @approvedPageSize ROWS ONLY`;
//     notApprovedDataQuery += ` ORDER BY c.id OFFSET @notApprovedOffset ROWS FETCH NEXT @notApprovedPageSize ROWS ONLY`;

//     // Execute Approved Data Query
//     const approvedDataResult = await pool
//       .request()
//       .input("search", queryParams.search)
//       .input("project", queryParams.project)
//       .input("startDate", queryParams.startDate)
//       .input("endDate", queryParams.endDate)
//       .input("approvedOffset", approvedOffset)
//       .input("approvedPageSize", approvedPageSize)
//       .query(approvedDataQuery);

//     const approvedCustomers = approvedDataResult.recordset;

//     // Get Approved Total Count
//     const approvedCountQuery = `
//       SELECT COUNT(DISTINCT c.id) as totalCount
//       FROM customers c
//       INNER JOIN customer_bookings_units cbu ON c.PAN = cbu.PAN
//       INNER JOIN admin_users_projects aup ON aup.project_name = cbu.project AND aup.wing_name = cbu.wing
//       WHERE (${projectWingCondition})
//         AND c.is_verified = 1
//         AND (@search = '' OR c.name LIKE '%' + @search + '%' OR c.mobile LIKE '%' + @search + '%' OR c.email LIKE '%' + @search + '%')
//         ${project ? `AND cbu.project = @project` : ''}
//         ${startDate ? `AND c.created_at >= @startDate` : ''}
//         ${endDate ? `AND c.created_at <= @endDate` : ''}
//     `;

//     const approvedCountResult = await pool
//       .request()
//       .input("search", queryParams.search)
//       .input("project", queryParams.project)
//       .input("startDate", queryParams.startDate)
//       .input("endDate", queryParams.endDate)
//       .query(approvedCountQuery);

//     const approvedTotalRecords = approvedCountResult.recordset[0].totalCount;

//     // Execute Not Approved Data Query
//     const notApprovedDataResult = await pool
//       .request()
//       .input("search", queryParams.search)
//       .input("project", queryParams.project)
//       .input("startDate", queryParams.startDate)
//       .input("endDate", queryParams.endDate)
//       .input("notApprovedOffset", notApprovedOffset)
//       .input("notApprovedPageSize", notApprovedPageSize)
//       .query(notApprovedDataQuery);

//     const notApprovedCustomers = notApprovedDataResult.recordset;

//     // Get Not Approved Total Count
//     const notApprovedCountQuery = `
//       SELECT COUNT(DISTINCT c.id) as totalCount
//       FROM customers c
//       INNER JOIN customer_bookings_units cbu ON c.PAN = cbu.PAN
//       INNER JOIN admin_users_projects aup ON aup.project_name = cbu.project AND aup.wing_name = cbu.wing
//       WHERE (${projectWingCondition})
//         AND c.is_verified = 0
//         AND (@search = '' OR c.name LIKE '%' + @search + '%' OR c.mobile LIKE '%' + @search + '%' OR c.email LIKE '%' + @search + '%')
//         ${project ? `AND cbu.project = @project` : ''}
//         ${startDate ? `AND c.created_at >= @startDate` : ''}
//         ${endDate ? `AND c.created_at <= @endDate` : ''}
//     `;

//     const notApprovedCountResult = await pool
//       .request()
//       .input("search", queryParams.search)
//       .input("project", queryParams.project)
//       .input("startDate", queryParams.startDate)
//       .input("endDate", queryParams.endDate)
//       .query(notApprovedCountQuery);

//     const notApprovedTotalRecords = notApprovedCountResult.recordset[0].totalCount;

//     // Send response

//     console.log("approvedCustomers",approvedCustomers)
//     console.log("approvedTotalRecords",approvedTotalRecords)
//     console.log("notApprovedCustomers",notApprovedCustomers)
//     console.log("notApprovedTotalRecords",notApprovedTotalRecords)

//     res.status(200).json({
//       approvedCustomers,
//       approvedTotalRecords,
//       approvedTotalPages: Math.ceil(approvedTotalRecords / approvedPageSize),
//       notApprovedCustomers,
//       notApprovedTotalRecords,
//       notApprovedTotalPages: Math.ceil(notApprovedTotalRecords / notApprovedPageSize),
//     });
//   } catch (error) {
//     console.error(error);
//     res.status(500).json({ message: "Error fetching customers data", error });
//   }
// };

export const getAllRmCustomers = async (req, res) => {
  const {
    id, // Used only for fetching projects and wings
    search,
    project,
    startDate,
    endDate,
    approvedPage = 1,
    approvedPageSize = 10,
    notApprovedPage = 1,
    notApprovedPageSize = 10,
  } = req.body;
  // console.log("Hii", req.body);
  try {
    let pool = await connectToDatabase();

    // Fetch project_name and wing_name for the given admin_user_id
    const firstQuery = `
      SELECT [project_name], [wing_name]
      FROM [admin_users_projects]
      WHERE admin_user_id = @id
    `;

    const firstResult = await pool.request().input('id', id).query(firstQuery);

    const projectWingData = firstResult.recordset;
    // console.log("projectWingData", projectWingData);
    if (projectWingData.length === 0) {
      return res.status(404).json({
        message: 'No projects or wings found for the given admin user.',
      });
    }

    // Prepare list of projects and wings for further queries
    const projectsAndWings = projectWingData.map((row) => ({
      project_name: row.project_name,
      wing_name: row.wing_name,
    }));

    // Convert projects and wings into SQL-friendly format
    const projectWingCondition = projectsAndWings.length
      ? projectsAndWings
          .map(
            (pw) =>
              `(cbu.project = '${pw.project_name}' AND (cbu.wing = '${pw.wing_name}' OR cbu.wing IS NULL))`
          )
          .join(' OR ')
      : '1=1'; // Fallback to a valid condition if no projects/wings are found.

    /*** Approved Customers Query ***/
    let approvedCountQuery = `
      SELECT COUNT(DISTINCT cust.PAN) as totalCount
      FROM customers cust
      JOIN customer_bookings_units cbu ON cbu.PAN = cust.PAN
      WHERE cust.is_verified = 1`;

    if (projectWingCondition) {
      approvedCountQuery += ` AND (${projectWingCondition})`;
    }

    let approvedDataQuery = `
      SELECT 
        cust.id, 
        cust.name, 
        cust.mobile, 
        cust.email, 
        cust.created_at, 
        cust.role, 
        cust.is_verified, 
        cust.dob, 
        cust.customer_booking_unit_id, 
        cust.PAN, 
        cust.parent_id, 
        cust.member_type, 
        cust.survey_completed, 
        cust.rm_display_name, 
        cust.rm_id, 
        cust.pan_verified, 
        MAX(cbu.project) AS project,
        MAX(cbu.wing) AS wing,
        MAX(cbu.unit_no) AS unit_no
      FROM customers cust
      JOIN customer_bookings_units cbu ON cbu.PAN = cust.PAN
      WHERE cust.is_verified = 1`;

    if (projectWingCondition) {
      approvedDataQuery += ` AND (${projectWingCondition})`;
    }

    // Check for search filter
    if (search && search.trim() !== '') {
      approvedCountQuery += ` AND (cust.name LIKE '%' + @search + '%' OR cust.mobile LIKE '%' + @search + '%' OR cust.email LIKE '%' + @search + '%')`;
      approvedDataQuery += ` AND (cust.name LIKE '%' + @search + '%' OR cust.mobile LIKE '%' + @search + '%' OR cust.email LIKE '%' + @search + '%')`;
    }

    // Apply project filter, startDate, and endDate filters
    if (project) {
      approvedCountQuery += ` AND EXISTS (
        SELECT 1 FROM customer_bookings_units cbu 
        WHERE cbu.PAN = cust.PAN AND cbu.project = @project
      )`;
      approvedDataQuery += ` AND EXISTS (
        SELECT 1 FROM customer_bookings_units cbu 
        WHERE cbu.PAN = cust.PAN AND cbu.project = @project
      )`;
    }

    if (startDate) {
      approvedCountQuery += ` AND cust.created_at >= @startDate`;
      approvedDataQuery += ` AND cust.created_at >= @startDate`;
    }

    if (endDate) {
      approvedCountQuery += ` AND cust.created_at <= @endDate`;
      approvedDataQuery += ` AND cust.created_at <= @endDate`;
    }

    approvedDataQuery += `
      GROUP BY 
        cust.id, 
        cust.name, 
        cust.mobile, 
        cust.email, 
        cust.created_at, 
        cust.role, 
        cust.is_verified, 
        cust.dob, 
        cust.customer_booking_unit_id, 
        cust.PAN, 
        cust.parent_id, 
        cust.member_type, 
        cust.survey_completed, 
        cust.rm_display_name, 
        cust.rm_id, 
        cust.pan_verified
      ORDER BY cust.id DESC 
      OFFSET @approvedOffset ROWS 
      FETCH NEXT @approvedPageSize ROWS ONLY;
    `;

    /*** Not Approved Customers Query ***/
    let notApprovedCountQuery = `
      SELECT COUNT(DISTINCT cust.PAN) as totalCount
      FROM customers cust
      JOIN customer_bookings_units cbu ON cbu.PAN = cust.PAN
      WHERE cust.is_verified = 0`;

    if (projectWingCondition) {
      notApprovedCountQuery += ` AND (${projectWingCondition})`;
    }

    let notApprovedDataQuery = `
      SELECT 
        cust.id, 
        cust.name, 
        cust.mobile, 
        cust.email, 
        cust.created_at, 
        cust.role, 
        cust.is_verified, 
        cust.dob, 
        cust.customer_booking_unit_id, 
        cust.PAN, 
        cust.parent_id, 
        cust.member_type, 
        cust.survey_completed, 
        cust.rm_display_name, 
        cust.rm_id, 
        cust.pan_verified, 
        MAX(cbu.project) AS project,
        MAX(cbu.wing) AS wing,
        MAX(cbu.unit_no) AS unit_no
      FROM customers cust
      JOIN customer_bookings_units cbu ON cbu.PAN = cust.PAN
      WHERE cust.is_verified = 0`;

    if (projectWingCondition) {
      notApprovedDataQuery += ` AND (${projectWingCondition})`;
    }

    // Check for search filter for not approved customers
    if (search && search.trim() !== '') {
      notApprovedCountQuery += ` AND (cust.name LIKE '%' + @search + '%' OR cust.mobile LIKE '%' + @search + '%' OR cust.email LIKE '%' + @search + '%')`;
      notApprovedDataQuery += ` AND (cust.name LIKE '%' + @search + '%' OR cust.mobile LIKE '%' + @search + '%' OR cust.email LIKE '%' + @search + '%')`;
    }

    // Apply project filter, startDate, and endDate filters for not approved customers
    if (project) {
      notApprovedCountQuery += ` AND EXISTS (
        SELECT 1 FROM customer_bookings_units cbu 
        WHERE cbu.PAN = cust.PAN AND cbu.project = @project
      )`;
      notApprovedDataQuery += ` AND EXISTS (
        SELECT 1 FROM customer_bookings_units cbu 
        WHERE cbu.PAN = cust.PAN AND cbu.project = @project
      )`;
    }

    if (startDate) {
      notApprovedCountQuery += ` AND cust.created_at >= @startDate`;
      notApprovedDataQuery += ` AND cust.created_at >= @startDate`;
    }

    if (endDate) {
      notApprovedCountQuery += ` AND cust.created_at <= @endDate`;
      notApprovedDataQuery += ` AND cust.created_at <= @endDate`;
    }

    notApprovedDataQuery += `
      GROUP BY 
        cust.id, 
        cust.name, 
        cust.mobile, 
        cust.email, 
        cust.created_at, 
        cust.role, 
        cust.is_verified, 
        cust.dob, 
        cust.customer_booking_unit_id, 
        cust.PAN, 
        cust.parent_id, 
        cust.member_type, 
        cust.survey_completed, 
        cust.rm_display_name, 
        cust.rm_id, 
        cust.pan_verified 
      ORDER BY cust.id DESC 
      OFFSET @notApprovedOffset ROWS 
      FETCH NEXT @notApprovedPageSize ROWS ONLY;
    `;

    // Pagination for both approved and not approved customers
    const approvedOffset = (approvedPage - 1) * approvedPageSize;
    const notApprovedOffset = (notApprovedPage - 1) * notApprovedPageSize;

    // Execute Approved queries
    const approvedCountResult = await pool
      .request()
      .input('search', search || '')
      .input('project', project || '')
      .input('startDate', startDate || null)
      .input('endDate', endDate || null)
      .query(approvedCountQuery);

    const approvedTotalRecords = approvedCountResult.recordset[0].totalCount;

    const approvedDataResult = await pool
      .request()
      .input('search', search || '')
      .input('project', project || '')
      .input('startDate', startDate || null)
      .input('endDate', endDate || null)
      .input('approvedOffset', approvedOffset)
      .input('approvedPageSize', approvedPageSize)
      .query(approvedDataQuery);

    const approvedCustomers = approvedDataResult.recordset;

    // Execute Not Approved queries
    const notApprovedCountResult = await pool
      .request()
      .input('search', search || '')
      .input('project', project || '')
      .input('startDate', startDate || null)
      .input('endDate', endDate || null)
      .query(notApprovedCountQuery);

    const notApprovedTotalRecords = notApprovedCountResult.recordset[0].totalCount;

    const notApprovedDataResult = await pool
      .request()
      .input('search', search || '')
      .input('project', project || '')
      .input('startDate', startDate || null)
      .input('endDate', endDate || null)
      .input('notApprovedOffset', notApprovedOffset)
      .input('notApprovedPageSize', notApprovedPageSize)
      .query(notApprovedDataQuery);

    const notApprovedCustomers = notApprovedDataResult.recordset;

    // Return the results for both Approved and Not Approved customers
    res.status(200).json({
      approvedCustomers: approvedCustomers,
      approvedTotalRecords: approvedTotalRecords,
      approvedTotalPages: Math.ceil(approvedTotalRecords / approvedPageSize),
      notApprovedCustomers: notApprovedCustomers,
      notApprovedTotalRecords: notApprovedTotalRecords,
      notApprovedTotalPages: Math.ceil(notApprovedTotalRecords / notApprovedPageSize),
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: 'Error fetching RM customers data', error });
  }
};
// ------------------------------------------------------------->

export const distinctProjectLocations = async (req, res) => {
  try {
    // Establish connection to the database
    let pool = await connectToDatabase();

    // Define the SQL query to select distinct locations
    const query = `
      SELECT DISTINCT [location_id], [location_name]
      FROM  [Location];
    `;

    // Execute the query
    let result = await pool.request().query(query);

    // Send the result back to the client
    res.status(200).json({
      success: true,
      data: result.recordset,
    });
  } catch (error) {
    // Catch any errors and return an error response
    console.error(error);
    res.status(500).json({
      success: false,
      message: 'An error occurred while fetching distinct project locations',
      error: error.message,
    });
  }
};

export const distinctProjectsPreference = async (req, res) => {
  try {
    // Establish connection to the database
    let pool = await connectToDatabase();

    // Define the SQL query to select distinct project preferences
    const query = `
      SELECT DISTINCT [project_id], [project_name], [location_id] ,[rnl_display_name], [is_Disabled]
      FROM  [Project];
    `;

    // Execute the query
    let result = await pool.request().query(query);

    // Send the result back to the client
    res.status(200).json({
      success: true,
      data: result.recordset,
    });
  } catch (error) {
    // Catch any errors and return an error response
    console.error(error);
    res.status(500).json({
      success: false,
      message: 'An error occurred while fetching distinct project preferences',
      error: error.message,
    });
  }
};

export const distinctApartmentTypeAndBudgets = async (req, res) => {
  try {
    // Establish connection to the database
    let pool = await connectToDatabase();

    // First Query: Select distinct apartment types
    const apartmentTypeQuery = `
      SELECT 
        [apartment_type], 
        MIN([apartment_id]) AS apartment_id, 
        MIN([budget]) AS budget, 
        MIN([project_id]) AS project_id
      FROM  [ApartmentPreferences]
      GROUP BY [apartment_type];
    `;

    // Second Query: Select distinct budgets
    const budgetTypeQuery = `
      SELECT 
        [budget], 
        MIN([apartment_id]) AS apartment_id, 
        MIN([apartment_type]) AS apartment_type, 
        MIN([project_id]) AS project_id
      FROM  [ApartmentPreferences]
      GROUP BY [budget];
    `;

    // Execute both queries
    let apartmentTypeResult = await pool.request().query(apartmentTypeQuery);
    let budgetTypeResult = await pool.request().query(budgetTypeQuery);

    // Send the combined result back to the client
    // console.log("apartmentTypeResult.recordset",apartmentTypeResult.recordset)
    res.status(200).json({
      success: true,
      apartmentTypes: apartmentTypeResult.recordset,
      budgets: budgetTypeResult.recordset,
    });
  } catch (error) {
    // Catch any errors and return an error response
    console.error(error);
    res.status(500).json({
      success: false,
      message: 'An error occurred while fetching distinct apartment types and budgets',
      error: error.message,
    });
  }
};

export const addNewLocations = async (req, res) => {
  let pool = await connectToDatabase();
  const { data } = req.body;
  console.log('Incoming Data:', data);

  try {
    for (const item of data) {
      const {
        location,
        project,
        apartmentTypes,
        preReraSalesManagers,
        postReraSalesManagers,
        preReraStartDate,
        preReraEndDate,
        rnlDisplayName,
      } = item;

      // Step 1: Check or Insert Location
      let locationId = location.id;
      if (!locationId || locationId === location.name) {
        const locationResult = await pool
          .request()
          .input('locationName', sql.NVarChar, location.name)
          .query(`SELECT location_id FROM Location WHERE location_name = @locationName`);

        if (locationResult.recordset.length > 0) {
          locationId = locationResult.recordset[0].location_id;
        } else {
          const insertLocationResult = await pool
            .request()
            .input('locationName', sql.NVarChar, location.name)
            .query(
              `INSERT INTO Location (location_name) OUTPUT INSERTED.location_id VALUES (@locationName)`
            );
          locationId = insertLocationResult.recordset[0].location_id;
        }
      }

      // Step 2: Check if the project exists
      let projectId = project.id;
      if (!projectId || projectId === project.name) {
        const projectResult = await pool
          .request()
          .input('projectName', sql.NVarChar, project.name)
          .input('locationId', sql.Int, locationId)
          .query(
            `SELECT project_id FROM Project WHERE project_name = @projectName AND location_id = @locationId`
          );

        if (projectResult.recordset.length > 0) {
          projectId = projectResult.recordset[0].project_id;
          console.log(`Project "${project.name}" found. Proceeding with update.`);

          // Update existing project details
          await pool
            .request()
            .input('projectId', sql.Int, projectId)
            .input('preReraStartDate', sql.Date, preReraStartDate || null)
            .input('preReraEndDate', sql.Date, preReraEndDate || null)
            .input('rnlDisplayName', sql.NVarChar, rnlDisplayName || null).query(`
              UPDATE Project 
              SET pre_rera_start_date = @preReraStartDate, 
                  pre_rera_end_date = @preReraEndDate, 
                  rnl_display_name = @rnlDisplayName
              WHERE project_id = @projectId
            `);
        } else {
          console.log(`Project "${project.name}" not found. Inserting new project.`);

          // Insert a new project
          const insertProjectResult = await pool
            .request()
            .input('projectName', sql.NVarChar, project.name)
            .input('locationId', sql.Int, locationId)
            .input('preReraStartDate', sql.Date, preReraStartDate || null)
            .input('preReraEndDate', sql.Date, preReraEndDate || null)
            .input('rnlDisplayName', sql.NVarChar, rnlDisplayName || null).query(`
              INSERT INTO Project (project_name, location_id, pre_rera_start_date, pre_rera_end_date, rnl_display_name) 
              OUTPUT INSERTED.project_id 
              VALUES (@projectName, @locationId, @preReraStartDate, @preReraEndDate, @rnlDisplayName)
            `);

          projectId = insertProjectResult.recordset[0].project_id;
        }
      }

      // Step 3: Insert Apartment Types and Budgets using MERGE to prevent duplicates
      for (const apartment of apartmentTypes) {
        await pool
          .request()
          .input('apartmentType', sql.NVarChar, apartment.type)
          .input('budget', sql.NVarChar, apartment.budget)
          .input('projectId', sql.Int, projectId).query(`
            MERGE INTO ApartmentPreferences AS target
            USING (SELECT @apartmentType AS apartment_type, @budget AS budget, @projectId AS project_id) AS source
            ON target.apartment_type = source.apartment_type AND target.project_id = source.project_id
            WHEN MATCHED THEN 
                UPDATE SET budget = source.budget
            WHEN NOT MATCHED THEN 
                INSERT (apartment_type, budget, project_id) VALUES (source.apartment_type, source.budget, source.project_id);
          `);
      }

      // Step 4: Insert Pre-RERA Sales Managers (Avoiding Duplicates)
      // Step 4: Insert Pre-RERA Sales Managers (Avoiding Duplicates)
      if (Array.isArray(preReraSalesManagers)) {
        for (const sm of preReraSalesManagers) {
          await pool
            .request()
            .input('projectId', sql.Int, projectId)
            .input('smId', sql.VarChar, sm.id)
            .input('smName', sql.NVarChar, sm.name)
            .input('type', sql.NVarChar, 'Pre-RERA').query(`
                  MERGE INTO projectSalesManagerRelationship AS target
                  USING (SELECT @projectId AS project_id, 
                                @smId AS sm_id, 
                                @smName AS sm_name, 
                                @type AS type) AS source
                  ON target.project_id = source.project_id 
                  AND target.sm_id = source.sm_id 
                  AND target.type = source.type 
                  WHEN MATCHED AND target.sm_name <> source.sm_name THEN 
                      UPDATE SET target.sm_name = source.sm_name
                  WHEN NOT MATCHED THEN 
                      INSERT (project_id, sm_id, sm_name, type) 
                      VALUES (source.project_id, source.sm_id, source.sm_name, source.type);
      `);
        }
      }

      // Step 5: Insert Post-RERA Sales Managers (Avoiding Duplicates)
      if (Array.isArray(postReraSalesManagers)) {
        for (const sm of postReraSalesManagers) {
          await pool
            .request()
            .input('projectId', sql.Int, projectId)
            .input('smId', sql.VarChar, sm.id)
            .input('smName', sql.NVarChar, sm.name)
            .input('type', sql.NVarChar, 'Post-RERA').query(`
                  MERGE INTO projectSalesManagerRelationship AS target
                  USING (SELECT @projectId AS project_id, 
                                @smId AS sm_id, 
                                @smName AS sm_name, 
                                @type AS type) AS source
                  ON target.project_id = source.project_id 
                  AND target.sm_id = source.sm_id 
                  AND target.type = source.type 
                  WHEN MATCHED AND target.sm_name <> source.sm_name THEN 
                      UPDATE SET target.sm_name = source.sm_name
                  WHEN NOT MATCHED THEN 
                      INSERT (project_id, sm_id, sm_name, type) 
                      VALUES (source.project_id, source.sm_id, source.sm_name, source.type);
      `);
        }
      }
    }

    res.status(200).json({ message: 'Data inserted/updated successfully', success: true });
  } catch (error) {
    console.error('Error inserting/updating data:', error);
    res
      .status(500)
      .json({ message: 'An error occurred while inserting/updating data', success: false });
  }
};

export const getExistingSMForProject = async (req, res) => {
  const { projectId } = req.body;
  // console.log("projectId", req.body);
  try {
    let pool = await connectToDatabase();
    const query = `
     SELECT  [id]
      ,[project_id]
      ,[sm_name]
      ,[sm_id]
      ,[type]
      ,[created_at]
      ,[sm_mobile]
      ,[is_disabled]
  FROM [projectSalesManagerRelationship]
  WHERE project_id = @projectId
    `;
    const result = await pool.request().input('projectId', projectId).query(query);
    res.status(200).json({ success: true, data: result.recordset });
  } catch (error) {
    console.error('Error fetching existing sales managers:', error);
    res.status(500).json({
      success: false,
      message: 'An error occurred while fetching existing sales managers',
    });
  }
};

export const toggleSMStatus = async (req, res) => {
  const { smId, isDisabled } = req.body;
  console.log('smId', req.body);
  try {
    const pool = await connectToDatabase();
    const query = `
      UPDATE [projectSalesManagerRelationship]
      SET is_disabled = @isDisabled
      WHERE id = @smId;
    `;
    await pool.request().input('smId', smId).input('isDisabled', isDisabled).query(query);
    res.status(200).json({ success: true, message: 'Sales manager status updated successfully' });
  } catch (error) {
    console.error('Error updating sales manager status:', error);
    res
      .status(500)
      .json({ success: false, message: 'An error occurred while updating sales manager status' });
  }
};

export const deleteSM = async (req, res) => {
  const { smId } = req.body;
  console.log('smId', req.body);
  try {
    const pool = await connectToDatabase();
    const query = `
      DELETE FROM [projectSalesManagerRelationship]
      WHERE id = @smId;
    `;
    await pool.request().input('smId', smId).query(query);
    res.status(200).json({ success: true, message: 'Sales manager deleted successfully' });
  } catch (error) {
    console.error('Error deleting sales manager:', error);
    res
      .status(500)
      .json({ success: false, message: 'An error occurred while deleting sales manager' });
  }
};

export const addSMForProjectId = async (req, res) => {
  const smEntries = req.body; // Expecting an array of SM objects

  if (!Array.isArray(smEntries) || smEntries.length === 0) {
    return res.status(400).json({ success: false, message: 'Invalid request body' });
  }

  console.log('Received projectId data:', smEntries);

  try {
    const pool = await connectToDatabase();

    const query = `
      INSERT INTO [projectSalesManagerRelationship] 
        (project_id, sm_id, sm_name, type, sm_mobile, is_disabled)   
      VALUES (@projectId, @smId, @smName, @type, @smMobile, @isDisabled);
    `;

    for (const sm of smEntries) {
      await pool
        .request()
        .input('projectId', sm.projectId)
        .input('smId', sm.smId)
        .input('smName', sm.name) // Ensure this matches request body property
        .input('type', sm.type)
        .input('smMobile', sm.smMobile)
        .input('isDisabled', 0) // Explicitly setting is_Disabled to 0
        .query(query);
    }

    res.status(200).json({ success: true, message: 'Sales managers added successfully' });
  } catch (error) {
    console.error('Error adding sales managers:', error);
    res
      .status(500)
      .json({ success: false, message: 'An error occurred while adding sales managers' });
  }
};

// ------------------------------------------------------------->

export const getAllCustomerCountsByRmId = async (req, res) => {
  const id = req.params.id; // RM ID

  try {
    let pool = await connectToDatabase();

    // First query to get the projects and wings associated with the RM (admin_user_id)
    const projectWingQuery = `
      SELECT project_name, wing_name
      FROM [admin_users_projects]
      WHERE admin_user_id = @id
    `;

    const projectWingResult = await pool.request().input('id', sql.Int, id).query(projectWingQuery);

    const projectWingData = projectWingResult.recordset;

    if (projectWingData.length === 0) {
      return res
        .status(200)
        .json({ totalCustomers: 0, message: 'No projects or wings found for the given RM.' });
    }

    // Map the projects and wings into a SQL-friendly condition
    const projectWingCondition = projectWingData
      .map((pw) => `(cbu.project = '${pw.project_name}' AND cbu.wing = '${pw.wing_name}')`)
      .join(' OR ');

    // Query to get the total count of unique customers assigned to the RM for those projects and wings
    const customerCountQuery = `
      SELECT COUNT(DISTINCT c.id) as totalCustomers
      FROM [customers] c
      INNER JOIN [customer_bookings_units] cbu
      ON c.PAN = cbu.PAN
      --WHERE c.rm_id = @id 
        AND (${projectWingCondition})
    `;

    const customerCountResult = await pool
      .request()
      .input('id', sql.Int, id)
      .query(customerCountQuery);

    const totalCustomers = customerCountResult.recordset[0].totalCustomers;
    // console.log(totalCustomers)
    // Send the total count as a response
    res.status(200).json({ totalCustomers });
  } catch (err) {
    console.error(err);
    res.status(500).json({ msg: 'Internal server error' });
  }
};

export const getAllSignupCountforRM = async (req, res) => {
  const id = req.params.id; // Assuming the RM's ID (admin_user_id) is passed as a URL parameter.

  try {
    let pool = await connectToDatabase(); // Connect to the database.

    // Step 1: Fetch the projects and wings associated with the RM
    const projectsResult = await pool.request().input('id', sql.Int, id) // Pass the admin_user_id safely
      .query(`
        SELECT [project_id], [project_name], [wing_name]
        FROM  [admin_users_projects]
        WHERE admin_user_id = @id
      `);

    const projectsAndWings = projectsResult.recordset;

    if (projectsAndWings.length === 0) {
      return res.status(200).json({ totalCustomers: 0, message: 'No signUp Customers' });
    }

    // Step 2: Prepare the SQL query to match customers based on project and wing
    let whereConditions = projectsAndWings
      .map((item, index) => {
        return `(project = @project${index} AND wing = @wing${index})`;
      })
      .join(' OR ');

    const customerQuery = `
      SELECT COUNT(*) as totalCustomers
      FROM  [sign_up_customers]
      WHERE ${whereConditions}
    `;

    // Step 3: Bind the project and wing values to the query
    const customerRequest = pool.request();
    projectsAndWings.forEach((item, index) => {
      customerRequest.input(`project${index}`, sql.VarChar, item.project_name);
      customerRequest.input(`wing${index}`, sql.VarChar, item.wing_name);
    });

    // Step 4: Execute the customer count query
    const customersResult = await customerRequest.query(customerQuery);
    const totalCustomers = customersResult.recordset[0].totalCustomers;

    // Step 5: Return the result
    res.status(200).json({ totalCustomers });
  } catch (err) {
    console.error('Error fetching customer signup count:', err);
    res.status(500).json({ msg: 'Internal server error' });
  }
};

export const getCustomerFormDetails = async (req, res) => {
  const { id } = req.body;
  if (!id) {
    res.status(400).json({ msg: 'all fields are required' });
    console.error('id is missing');
  }
  try {
    let pool = await connectToDatabase();
    const result = await pool.request().input('id', id).query(`
        SELECT * FROM  [survey_answers] 
    WHERE user_id = @id;
    `);
    const customerDetails = result.recordset;
    res.status(200).json({ customerDetails });
  } catch (err) {
    console.error(err);
    res.status(500).json({ msg: 'Internal server error' });
  }
};

export const getQueriesCountForRm = async (req, res) => {
  const id = req.params.id; // Assuming the RM's admin_user_id is passed as a URL parameter.

  try {
    let pool = await connectToDatabase(); // Connect to the database.

    // Step 1: Fetch the projects and wings associated with the RM
    const projectsResult = await pool.request().input('id', sql.Int, id) // Pass the admin_user_id safely
      .query(`
        SELECT [project_id], [project_name], [wing_name]
        FROM  [admin_users_projects]
        WHERE admin_user_id = @id
      `);

    const projectsAndWings = projectsResult.recordset;

    if (projectsAndWings.length === 0) {
      return res.status(200).json({
        totalQueries: 0,
        message: 'No projects or wings found for the provided admin_user_id',
      });
    }

    // Step 2: Prepare the SQL query to match customer queries based on project and wing
    let whereConditions = projectsAndWings
      .map((item, index) => {
        return `(project = @project${index} AND wing = @wing${index})`;
      })
      .join(' OR ');

    const query = `
      SELECT COUNT(*) as totalQueries
      FROM  [customer_queries]
      WHERE ${whereConditions}
    `;

    // Step 3: Bind the project and wing values to the query
    const queryRequest = pool.request();
    projectsAndWings.forEach((item, index) => {
      queryRequest.input(`project${index}`, sql.VarChar, item.project_name);
      queryRequest.input(`wing${index}`, sql.VarChar, item.wing_name);
    });

    // Step 4: Execute the customer query count query
    const queriesResult = await queryRequest.query(query);
    const totalQueries = queriesResult.recordset[0].totalQueries;

    // Step 5: Return the result
    res.status(200).json({ totalQueries });
  } catch (error) {
    console.error('Error fetching queries count for RM:', error);
    res.status(500).json({ msg: 'Internal server error' });
  }
};

export const getAllRmCountByAdminId = async (req, res) => {
  const id = req.params.id; // Assuming the admin_user_id is passed as a URL parameter.

  try {
    // Connect to the database
    const pool = await connectToDatabase();

    // Query to count RM users under the given admin ID
    const result = await pool.request().input('id', sql.Int, id) // Safely pass the admin_user_id
      .query(`
        SELECT COUNT(*) AS TotalRms
        FROM [admin_users]
        WHERE parent_id = @id
      `);

    // Extract the count value from the recordset
    const totalRms = result.recordset[0]?.TotalRms || 0;
    // console.log('totalRms', totalRms)
    // Respond with the count
    res.status(200).json({ totalRms });
  } catch (error) {
    console.error('Error fetching RM count:', error);
    res.status(500).json({ message: 'Internal server error' });
  }
};

export const getCutomerDetailForQuery = async (req, res) => {
  try {
    const { project, wing, unit } = req.body;

    let pool = await connectToDatabase();

    const query = `
     SELECT 
            ISNULL(CAST(c.[name] AS varchar), 'NA') AS name,
            ISNULL(CAST(c.[customer_id] AS varchar), 'NA') AS customer_id,
            ISNULL(CAST(c.[mobile] AS varchar), 'NA') AS mobile,
            ISNULL(CAST(c.[email] AS varchar), 'NA') AS email,
            CASE 
                WHEN c.[is_verified] = 1 THEN 'Yes'
                WHEN c.[is_verified] = 0 THEN 'No'
                ELSE 'NA'
            END AS is_verified,
            CASE 
                WHEN c.[survey_completed] = 1 THEN 'Yes'
                WHEN c.[survey_completed] = 0 THEN 'No'
                ELSE 'NA'
            END AS survey_completed,
            ISNULL(CAST(c.[rm_display_name] AS varchar), 'NA') AS rm_display_name,
            ISNULL(CAST(c.[rm_id] AS varchar), 'NA') AS rm_id,
            CASE 
                WHEN c.[pan_verified] = 1 THEN 'Yes'
                WHEN c.[pan_verified] = 0 THEN 'No'
                ELSE 'NA'
            END AS pan_verified,
            ISNULL(CAST(b.[wing] AS varchar), 'NA') AS wing,
            ISNULL(CAST(b.[unit_no] AS varchar), 'NA') AS unit_no,
            ISNULL(CAST(b.[project] AS varchar), 'NA') AS project
        FROM 
            [customers] c
        INNER JOIN 
            [customer_bookings_units] b 
        ON 
            c.customer_id = b.customer_id
        WHERE 
            b.wing = @wing 
            AND b.unit_no = @unit 
            AND b.project = @project;

      `;

    const result = await pool
      .request()
      .input('project', project)
      .input('wing', wing)
      .input('unit', unit)
      .query(query);

    if (result.recordset.length > 0) {
      res.send(result.recordset);
    } else {
      res.send({ message: 'No data found for the given criteria' });
    }
  } catch (error) {
    console.error('Error in fetching data:', error.message);
    res.status(500).send({ message: 'Error in fetching data' });
  }
};

export const editAllConfig = async (req, res) => {
  // Destructure the incoming request body
  const { project_id, type, reward_amount, previous_referrals, reward_percentage } = req.body;

  try {
    let pool = await connectToDatabase();

    // Update all records with matching project_id or type
    let updateQuery = `
      UPDATE reward_config
      SET 
        reward_amount = @reward_amount,
        previous_referrals = @previous_referrals,
        reward_percentage = @reward_percentage
      WHERE        
    `;
    if (project_id && type) {
      updateQuery += `(project_id = @project_id AND type = @type)`;
    } else if (project_id) {
      updateQuery += `project_id = @project_id`;
    } else if (type) {
      updateQuery += `type = @type`;
    }
    const updateRequest = pool
      .request()
      .input('project_id', sql.Int, project_id)
      .input('type', sql.VarChar, type)
      .input('reward_amount', sql.Decimal(10, 2), reward_amount)
      .input('previous_referrals', sql.Int, previous_referrals)
      .input('reward_percentage', sql.Decimal(5, 2), reward_percentage);

    const result = await updateRequest.query(updateQuery);

    // Check if any rows were affected
    if (result.rowsAffected[0] === 0) {
      console.error('No matching records found to update');
      return res.status(404).json({ msg: 'No matching records found to update' });
    }

    // Success response
    res.status(200).json({
      msg: 'Reward configuration updated successfully for all matching records',
    });
  } catch (err) {
    console.error('Error updating reward configuration:', err);
    res.status(500).json({ msg: 'Internal server error' });
  }
};
//add config
export const createConfig = async (req, res) => {
  const {
    project_id,
    reward_type,
    type,
    reward_amount,
    previous_referrals,
    reward_percentage,
    reward_start_date,
    reward_end_date,
    reward_date,
  } = req.body;

  // console.log("req.body", req.body);

  // Check if "Select All" is the project_id
  const isSelectAll = project_id === 'Select All';

  // Common validation logic
  if (
    !reward_type ||
    !type ||
    reward_amount === null ||
    reward_amount === undefined ||
    previous_referrals === null ||
    previous_referrals === undefined ||
    reward_percentage === null ||
    reward_percentage === undefined ||
    !reward_start_date ||
    !reward_end_date ||
    !reward_date
  ) {
    console.error('Some fields are missing');
    return res.status(400).json({ msg: 'All required fields must be filled' });
  }

  // Validation for Start Date and End Date
  if (new Date(reward_start_date) > new Date(reward_end_date)) {
    console.error('Start date cannot be greater than end date');
    return res.status(400).json({ msg: 'Start date cannot be greater than end date' });
  }

  try {
    let pool = await connectToDatabase();

    if (isSelectAll) {
      // If "Select All" is selected, fetch all project IDs
      const projectsQuery = `SELECT DISTINCT [buId] FROM [Inventory] WHERE buId IS NOT NULL`;
      // const projectsQuery = `SELECT DISTINCT BUId FROM customer_bookings_units`;
      const projectsResult = await pool.request().query(projectsQuery);
      const projectIds = projectsResult.recordset.map((row) => row.buId);

      // Loop through each project and apply the reward config
      for (const projectId of projectIds) {
        await insertRewardConfig(pool, {
          project_id: projectId,
          reward_type,
          type,
          reward_amount,
          previous_referrals,
          reward_percentage,
          reward_start_date,
          reward_end_date,
          reward_date,
        });
      }

      res.status(200).json({ msg: 'Reward created successfully for all projects' });
    } else {
      // If a single project ID is selected, insert the reward config for that project
      await insertRewardConfig(pool, {
        project_id,
        reward_type,
        type,
        reward_amount,
        previous_referrals,
        reward_percentage,
        reward_start_date,
        reward_end_date,
        reward_date,
      });

      res.status(200).json({ msg: 'Reward created successfully' });
    }
  } catch (err) {
    console.error('Error:', err);
    res.status(500).json({ msg: 'Internal server error' });
  }
};

// Helper function to insert a reward config with date range conflict check

const insertRewardConfig = async (pool, config) => {
  const {
    project_id,
    reward_type,
    type,
    reward_amount,
    previous_referrals,
    reward_percentage,
    reward_start_date,
    reward_end_date,
    reward_date,
  } = config;

  // Check if there's any conflicting record based on the conditions
  const checkQuery = `
    SELECT is_disabled
    FROM reward_config
    WHERE project_id = @project_id
    AND reward_start_date = @reward_start_date
    AND reward_end_date = @reward_end_date
    AND type = @type
  `;

  const checkRequest = pool
    .request()
    .input('project_id', sql.Int, project_id)
    .input('reward_start_date', sql.Date, reward_start_date)
    .input('reward_end_date', sql.Date, reward_end_date)
    .input('type', sql.VarChar, type);

  const existingReward = await checkRequest.query(checkQuery);

  if (existingReward.recordset.length > 0) {
    const isDisabled = existingReward.recordset[0].is_disabled;

    // If the existing record is not disabled, prevent insertion
    if (isDisabled === 0) {
      throw new Error(
        `This project with the same dates and type is already active and cannot be added again.`
      );
    }

    // If the existing record is disabled, allow adding the same date range and type
    console.log('Allowing record insertion as the existing record is disabled.');
  }

  // Allow adding records with different types but same project and same date range
  const checkDifferentTypeQuery = `
    SELECT 1
    FROM reward_config
    WHERE project_id = @project_id
    AND reward_start_date = @reward_start_date
    AND reward_end_date = @reward_end_date
    AND type != @type
  `;

  const differentTypeRequest = pool
    .request()
    .input('project_id', sql.Int, project_id)
    .input('reward_start_date', sql.Date, reward_start_date)
    .input('reward_end_date', sql.Date, reward_end_date)
    .input('type', sql.VarChar, type);

  const differentTypeReward = await differentTypeRequest.query(checkDifferentTypeQuery);

  // If no conflict exists with a different type, insert the record
  if (differentTypeReward.recordset.length === 0) {
    const insertQuery = `
      INSERT INTO reward_config 
      (project_id, reward_type, type, reward_amount, previous_referrals, reward_percentage, reward_start_date, reward_end_date, reward_date) 
      VALUES 
      (@project_id, @reward_type, @type, @reward_amount, @previous_referrals, @reward_percentage, @reward_start_date, @reward_end_date, @reward_date)
    `;

    await pool
      .request()
      .input('project_id', sql.Int, project_id)
      .input('reward_type', sql.VarChar, reward_type)
      .input('type', sql.VarChar, type)
      .input('reward_amount', sql.Decimal(10, 2), reward_amount)
      .input('previous_referrals', sql.Int, previous_referrals)
      .input('reward_percentage', sql.Decimal(5, 2), reward_percentage)
      .input('reward_start_date', sql.Date, reward_start_date)
      .input('reward_end_date', sql.Date, reward_end_date)
      .input('reward_date', sql.Date, reward_date)
      .query(insertQuery);

    console.log('Record inserted successfully.');
  } else {
    // If a different type is already inserted, prevent duplicate insertion for same date range
    // throw new Error(`This project with the same dates already exists for a different type.`);
    // If there's already a record with the same project, same date range, and different type, allow insertion
    console.log('Allowing record insertion as the dates are same, but type is different.');
    const insertQuery = `
      INSERT INTO reward_config 
      (project_id, reward_type, type, reward_amount, previous_referrals, reward_percentage, reward_start_date, reward_end_date, reward_date) 
      VALUES 
      (@project_id, @reward_type, @type, @reward_amount, @previous_referrals, @reward_percentage, @reward_start_date, @reward_end_date, @reward_date)
    `;

    await pool
      .request()
      .input('project_id', sql.Int, project_id)
      .input('reward_type', sql.VarChar, reward_type)
      .input('type', sql.VarChar, type)
      .input('reward_amount', sql.Decimal(10, 2), reward_amount)
      .input('previous_referrals', sql.Int, previous_referrals)
      .input('reward_percentage', sql.Decimal(5, 2), reward_percentage)
      .input('reward_start_date', sql.Date, reward_start_date)
      .input('reward_end_date', sql.Date, reward_end_date)
      .input('reward_date', sql.Date, reward_date)
      .query(insertQuery);

    console.log('Record inserted successfully with different type.');
  }
};

export const editConfig = async (req, res) => {
  const {
    project_id,
    reward_type,
    type,
    reward_amount,
    previous_referrals,
    reward_percentage,
    reward_start_date,
    reward_end_date,
    rewardId,
    selectedPlan,
    reward_date,
  } = req.body;

  // Validation for required fields
  if (
    !rewardId ||
    !project_id ||
    !reward_type ||
    !type ||
    reward_amount === null ||
    reward_amount === undefined ||
    previous_referrals === null ||
    previous_referrals === undefined ||
    reward_percentage === null ||
    reward_percentage === undefined ||
    !reward_start_date ||
    !reward_end_date
  ) {
    console.error('Some fields are missing');
    return res.status(400).json({ msg: 'All required fields must be filled' });
  }
  const selectedId = isNaN(selectedPlan.id) ? Number(selectedPlan.id) : selectedPlan.id;

  try {
    let pool = await connectToDatabase();
    const result = await pool
      .request()
      .input('rewardId', rewardId)
      .input('project_id', project_id)
      .input('reward_type', reward_type)
      .input('type', type)
      .input('reward_amount', reward_amount)
      .input('previous_referrals', previous_referrals)
      .input('reward_percentage', reward_percentage)
      .input('reward_start_date', sql.Date, reward_start_date)
      .input('reward_end_date', sql.Date, reward_end_date)
      .input('reward_date', sql.Date, reward_date)
      .input('refferal_bonus_point_id', sql.Int, selectedId).query(`update  [reward_config] 
          set project_id = @project_id, 
          reward_type = @reward_type, 
          type = @type, 
          reward_amount = @reward_amount, 
          previous_referrals = @previous_referrals , 
          reward_percentage = @reward_percentage, 
          reward_start_date = @reward_start_date, 
          reward_end_date = @reward_end_date , 
          reward_date = @reward_date,
          refferal_bonus_point_id = @refferal_bonus_point_id
          where id = ${rewardId}`);

    if (!result) {
      console.error('Config data not found');
      return res.status(400).json({ msg: 'Config Data not found' });
    }
    res.status(201).json({ msg: 'Config details updated successfully', data: result });
  } catch (error) {
    console.error(`Error in editConfig: ${error}`);
  }
};

export const deleteConfigById = async (req, res) => {
  const { rewardId } = req.params;

  const rewardIdInt = parseInt(rewardId, 10);

  if (!rewardIdInt) {
    console.error('rewardId is missing');
    return res.status(400).json({ msg: 'rewardId must be provided' });
  }

  try {
    let pool = await connectToDatabase();

    // Fetch the reward_id record to get project_id and type for checking overlap
    const rewardRecord = await pool.request().input('rewardId', rewardIdInt).query(`
        SELECT project_id, type, reward_start_date, reward_end_date
        FROM [reward_config]
        WHERE id = @rewardId
      `);

    if (rewardRecord.recordset.length === 0) {
      console.error('Reward record not found');
      return res.status(404).json({ msg: 'Reward data not found' });
    }

    const { project_id, type, reward_start_date, reward_end_date } = rewardRecord.recordset[0];

    // Check if there are any overlapping dates for the same project_id and type
    const dateConflictQuery = `
      SELECT COUNT(*) AS conflictCount
      FROM [reward_config]
      WHERE project_id = @project_id
        AND type = @type
        AND is_disabled = '0'
        AND (
          (reward_start_date <= @reward_end_date AND reward_end_date >= @reward_start_date)
        )
        AND id != @rewardId 
    `;
    const conflictResult = await pool
      .request()
      .input('project_id', project_id)
      .input('type', type)
      .input('reward_start_date', reward_start_date)
      .input('reward_end_date', reward_end_date)
      .input('rewardId', rewardIdInt)
      .query(dateConflictQuery);

    const { conflictCount } = conflictResult.recordset[0];
    if (conflictCount > 0) {
      // If there is a date conflict, return a message
      return res.status(400).json({
        msg: 'There are overlapping dates for this project and type.',
      });
    }

    // Proceed with updating the is_disabled field (toggle between 0 and 1)
    const result = await pool.request().input('rewardId', rewardIdInt).query(`
        UPDATE [reward_config]
        SET is_disabled = CASE 
                            WHEN is_disabled = 1 THEN 0 
                            WHEN is_disabled = 0 THEN 1
                          END
        WHERE id = @rewardId;
      `);

    if (result.rowsAffected[0] === 0) {
      console.error('Config data not found');
      return res.status(404).json({ msg: 'Config Data not found' });
    }

    // Fetch the updated is_disabled status for the given rewardId
    const updatedStatus = await pool.request().input('rewardId', rewardIdInt).query(`
        SELECT is_disabled, id AS rewardId
        FROM [reward_config]
        WHERE id = @rewardId
      `);

    // Return the updated status in the response
    res.status(200).json({
      msg: 'Config details changed successfully',
      is_disabled: updatedStatus.recordset[0]?.is_disabled,
    });
  } catch (error) {
    console.error('Error disabling config:', error);
    res.status(500).json({ msg: 'Error disabling config', error: error.message });
  }
};

export const getAllRewardConfigCount = async (req, res) => {
  try {
    let pool = await connectToDatabase();
    const result = await pool.request().query(`
      SELECT 
        COUNT(*) AS totalRewardConfig
      FROM 
        [reward_config] RC
      WHERE RC.[config_key] IS NULL
    `);
    const totalRewardConfig = result.recordset[0].totalRewardConfig;
    // console.log(totalQueries)
    res.status(200).json({ totalRewardConfig });
  } catch (err) {
    console.error(err);
    res.status(500).json({ msg: 'Internal server error' });
  }
};

//allow for is_disabled = '0' AND type = 'lead_agreement_done'
export const createBulkConfig = async (req, res) => {
  const { configs } = req.body; // Accept an array of configurations

  if (!Array.isArray(configs) || configs.length === 0) {
    return res.status(400).json({ msg: 'Configurations must be provided in an array' });
  }

  try {
    const pool = await connectToDatabase();

    // Build the values for bulk insert
    let values = '';
    let conflictCount = 0; // Track date conflicts

    // Iterate over each config and prepare values for the bulk insert
    for (const config of configs) {
      const {
        project_id,
        reward_type,
        type,
        reward_amount,
        previous_referrals,
        reward_start_date,
        reward_end_date,
        reward_date,
        reward_percentage,
        wing_name,
        unit_type,
        typology,
        config_key,
      } = config;

      // Common validation checks for each config
      if (
        !project_id ||
        !reward_type ||
        !type ||
        reward_amount === null ||
        reward_amount === undefined ||
        previous_referrals === null ||
        previous_referrals === undefined ||
        !reward_start_date ||
        !reward_end_date ||
        !reward_date ||
        reward_percentage === null ||
        reward_percentage === undefined ||
        !wing_name ||
        !unit_type ||
        !typology ||
        !config_key
      ) {
        console.error('Some fields are missing in one of the configurations');
        continue; // Skip this config if validation fails
      }

      // Append values for bulk insert
      values += `(
        ${project_id}, 
        '${reward_type}', 
        '${type}', 
        ${reward_amount}, 
        ${previous_referrals}, 
        ${reward_percentage}, 
        '${reward_start_date}', 
        '${reward_end_date}', 
        '${reward_date}', 
        '${wing_name}', 
        '${unit_type}', 
        '${typology}', 
        '${config_key}'
      ),`;

      // Check for date conflict with existing records in the database
      const dateConflictQuery = `
        SELECT COUNT(*) AS conflictCount
        FROM reward_config
        WHERE project_id = @project_id
          AND (
            (reward_start_date <= @reward_end_date AND reward_end_date >= @reward_start_date)
          )
            AND is_disabled = '0'
            AND type = 'lead_agreement_done'
      `;

      const conflictResult = await pool
        .request()
        .input('project_id', sql.Int, project_id)
        .input('reward_start_date', sql.Date, reward_start_date)
        .input('reward_end_date', sql.Date, reward_end_date)
        .query(dateConflictQuery);

      let { conflictCount } = conflictResult.recordset[0];

      // If there's a date conflict, we can log it and skip this config
      if (conflictCount > 0) {
        console.log(
          `Skipped configuration for project_id ${project_id} due to date range conflict`
        );
        // res.status(500).json({ msg: `Skipped configuration for project_id ${project_id} due to date range conflict`, error: err.message });
        conflictCount++; // Increment conflict count
      }
    }

    // Remove the trailing comma from the values string
    if (values.endsWith(',')) {
      values = values.slice(0, -1);
    }

    // If there are any valid configurations, perform the bulk insert
    if (values) {
      const insertQuery = `
        INSERT INTO reward_config (
          project_id, reward_type, type, reward_amount, 
          previous_referrals, reward_percentage,
          reward_start_date, reward_end_date, reward_date,
          wing_name, unit_type, typology, config_key
        ) 
        VALUES ${values}
      `;

      await pool.query(insertQuery);
      console.log(`Inserted ${configs.length - conflictCount} configurations successfully.`);
    }

    res.status(200).json({
      msg: `Bulk reward configurations processed successfully, ${configs.length - conflictCount} saved`,
    });
  } catch (err) {
    console.error('Error:', err);
    res.status(500).json({ msg: 'Internal server error', error: err.message });
  }
};

export const createLeadConfig = async (req, res) => {
  const {
    project_id,
    reward_type,
    type,
    reward_amount,
    previous_referrals,
    reward_percentage,
    reward_start_date,
    reward_end_date,
    reward_date,
    wing_name,
    unit_type,
    typology,
    config_key,
    levels,
    selectedPlan,
  } = req.body;
  console.log(req.body, 'create lead....');

  // Common validation logic
  if (
    !reward_type ||
    !type ||
    reward_amount === null ||
    reward_amount === undefined ||
    previous_referrals === null ||
    previous_referrals === undefined ||
    reward_percentage === null ||
    reward_percentage === undefined ||
    !reward_start_date ||
    !reward_end_date ||
    !reward_date ||
    !wing_name ||
    !unit_type ||
    !typology ||
    !config_key
  ) {
    console.error('Some fields are missing');
    return res.status(400).json({ msg: 'All required fields must be filled' });
  }

  // Validation for Start Date and End Date
  if (new Date(reward_start_date) > new Date(reward_end_date)) {
    console.error('Start date cannot be greater than end date');
    return res.status(400).json({ msg: 'Start date cannot be greater than end date' });
  }

  try {
    let pool = await connectToDatabase();
    // If a single project ID is selected, insert the reward config for that project
    let result;
    result = await insertLeadRewardConfig(pool, {
      project_id,
      reward_type,
      type,
      reward_amount,
      previous_referrals,
      reward_percentage,
      reward_start_date,
      reward_end_date,
      reward_date,
      wing_name,
      unit_type,
      typology,
      config_key,
      levels,
      selectedPlan,
    });

    if (result.error) {
      res.status(500).json({ message: 'Reward not created ', data: result });
    }
    // else {
    //   const bonusResult = await createReferralBonusPoints(
    //     result,
    //     req,
    //     res,
    //     selectedPlan
    //   );
    //   console.log(bonusResult, "bonus");

    //   if (bonusResult.error) {
    //     res.status(500).json({
    //       message:
    //         "Reward creation failed. An error occurred while processing the bonus. ",
    //       data: bonusResult,
    //     });
    //   }
    else {
      res.status(200).json({ message: 'Reward created successfully', data: result });
    }
    // }
  } catch (err) {
    console.error('Error:', err);
    res.status(500).json({ msg: 'Internal server error' });
  }
};

// Helper function to insert a reward config with date range conflict check
const insertLeadRewardConfig = async (pool, config) => {
  const {
    project_id,
    reward_type,
    type,
    reward_amount,
    previous_referrals,
    reward_percentage,
    reward_start_date,
    reward_end_date,
    reward_date,
    wing_name,
    unit_type,
    typology,
    config_key,
    selectedPlan,
  } = config;

  const selectedId = isNaN(selectedPlan.id) ? Number(selectedPlan.id) : selectedPlan.id;

  const checkQuery = `
    SELECT is_disabled
    FROM reward_config
    WHERE config_key = @config_key
    AND reward_start_date = @reward_start_date
    AND reward_end_date = @reward_end_date
    AND type = @type
  `;

  const checkRequest = pool
    .request()
    .input('config_key', sql.VarChar, config_key)
    .input('reward_start_date', sql.Date, reward_start_date)
    .input('reward_end_date', sql.Date, reward_end_date)
    .input('type', sql.VarChar, type);
  const existingReward = await checkRequest.query(checkQuery);

  if (existingReward.recordset.length > 0) {
    const isDisabled = existingReward.recordset[0].is_disabled;

    // If the existing record is not disabled, prevent insertion
    if (isDisabled === 0) {
      return {
        error: `This project with the same dates and type is already active and cannot be added again.`,
      };
    } else {
      // If the existing record is disabled, allow adding the same date range and type
      console.log('Allowing record insertion as the existing record is disabled.');
    }
    return { error: `Conflicting date range for project ID ${project_id}` };
  }
  // Allow adding records with different types but same project and same date range
  const checkDifferentTypeQuery = `
    SELECT 1
    FROM reward_config
    WHERE config_key = @config_key
    AND reward_start_date = @reward_start_date
    AND reward_end_date = @reward_end_date
    AND type != @type and is_disabled = 0
`;

  const differentTypeRequest = pool
    .request()
    .input('config_key', sql.VarChar, config_key)
    .input('reward_start_date', sql.Date, reward_start_date)
    .input('reward_end_date', sql.Date, reward_end_date)
    .input('type', sql.VarChar, type);

  const differentTypeReward = await differentTypeRequest.query(checkDifferentTypeQuery);

  let result;
  /////////////
  if (differentTypeReward.recordset.length === 0) {
    const insertQuery = `
    INSERT INTO reward_config 
    (project_id, reward_type, type, reward_amount, previous_referrals, reward_percentage, reward_start_date, reward_end_date, reward_date,wing_name,unit_type,typology,config_key,refferal_bonus_point_id) 
    OUTPUT INSERTED.id, INSERTED.project_id
    VALUES 
    (@project_id, @reward_type, @type, @reward_amount, @previous_referrals, @reward_percentage, @reward_start_date, @reward_end_date, @reward_date,@wing_name,@unit_type,@typology,@config_key,@refferal_bonus_point_id)
  `;

    result = await pool
      .request()
      .input('project_id', sql.Int, project_id)
      .input('reward_type', sql.VarChar, reward_type)
      .input('type', sql.VarChar, type)
      .input('reward_amount', sql.Decimal(10, 2), reward_amount)
      .input('previous_referrals', sql.Int, previous_referrals)
      .input('reward_percentage', sql.Decimal(5, 2), reward_percentage)
      .input('reward_start_date', sql.Date, reward_start_date)
      .input('reward_end_date', sql.Date, reward_end_date)
      .input('reward_date', sql.Date, reward_date)
      .input('wing_name', sql.VarChar, wing_name)
      .input('unit_type', sql.VarChar, unit_type)
      .input('typology', sql.VarChar, typology)
      .input('config_key', sql.VarChar, config_key)
      .input('refferal_bonus_point_id', sql.Int, selectedId)
      .query(insertQuery);
  } else {
    const insertQuery = `
    INSERT INTO reward_config 
    (project_id, reward_type, type, reward_amount, previous_referrals, reward_percentage, reward_start_date, reward_end_date, reward_date,wing_name,unit_type,typology,config_key,refferal_bonus_point_id) 
    OUTPUT INSERTED.id, INSERTED.project_id
    VALUES 
    (@project_id, @reward_type, @type, @reward_amount, @previous_referrals, @reward_percentage, @reward_start_date, @reward_end_date, @reward_date,@wing_name,@unit_type,@typology,@config_key,@refferal_bonus_point_id)
  `;

    result = await pool
      .request()
      .input('project_id', sql.Int, project_id)
      .input('reward_type', sql.VarChar, reward_type)
      .input('type', sql.VarChar, type)
      .input('reward_amount', sql.Decimal(10, 2), reward_amount)
      .input('previous_referrals', sql.Int, previous_referrals)
      .input('reward_percentage', sql.Decimal(5, 2), reward_percentage)
      .input('reward_start_date', sql.Date, reward_start_date)
      .input('reward_end_date', sql.Date, reward_end_date)
      .input('reward_date', sql.Date, reward_date)
      .input('wing_name', sql.VarChar, wing_name)
      .input('unit_type', sql.VarChar, unit_type)
      .input('typology', sql.VarChar, typology)
      .input('config_key', sql.VarChar, config_key)
      .input('refferal_bonus_point_id', sql.Int, selectedId)
      .query(insertQuery);
  }
  const insertedData = result.recordset[0];

  return insertedData;
};
//not usefull in early reward config
// Refactored createReferralBonusPoints function to accept only the necessary data
export const createReferralBonusPoints = async (data, req, res, selectedPlan) => {
  // Extract necessary fields from the passed data

  try {
    const { id } = data;
    // const { levels } = req.body;
    // const { id , unit_type} = req.body.selectedPlan;

    console.log('Received data:', id);
    console.log('Received id:', selectedPlan.id);
    const selectedId = isNaN(selectedPlan.id) ? Number(selectedPlan.id) : selectedPlan.id;
    // let pool = await connectToDatabase();
    // Get the inserted reward_config id
    // const rewardConfigId = id;

    console.log('Attempting to update record with:', {
      // reward_config_id: rewardConfigId,
      // config_key: config_key,
      id: selectedId,
    });

    //   const updateQuery = `
    //   UPDATE referral_level_bonus_points
    //   SET
    //     reward_config_id = @reward_config_id,
    //     config_key = @config_key
    //   WHERE id = @id
    // `;

    //   await pool
    //     .request()
    //     .input("reward_config_id", sql.Int, rewardConfigId) // The new reward_config_id
    //     .input("config_key", sql.VarChar, config_key) // The new config_key
    //     .input("id", sql.Int, selectedId) // The id of the record to update
    //     .query(updateQuery); // Execute the query

    console.log(
      `Referral bonus level points for Plan for ${selectedPlan.unit_type} updated successfully.`
    );

    // Return or process data as needed. Since res is not passed, handle response
    return {
      success: true,
      message: 'Referral bonus points updated successfully',
    };
  } catch (error) {
    console.error('Error creating referral bonus points:', error);
    return {
      success: false,
      message: 'Error creating referral bonus points',
      error: error.message,
    };
  }
};

export const getAllLeadRewardConfig = async (req, res) => {
  const {
    id,
    search,
    project,
    wingName,
    unit,
    startDate,
    endDate,
    status,
    page = 1,
    pageSize = 10,
  } = req.body;

  let pool;

  try {
    pool = await connectToDatabase();

    // Calculate offset for pagination
    const offset = (page - 1) * pageSize;

    // Base query with LEFT JOIN and GROUP BY
    let query = `
      SELECT 
          RC.[id] AS rewardId,
          RC.[project_id],
          RC.[reward_type],
          RC.[type],
          FORMAT(RC.[reward_date], 'yyyy-MM-dd') AS reward_date, -- Format date
          RC.[previous_referrals],
          RC.[reward_percentage],
          RC.[reward_amount],
          RC.[reward_start_date],
          RC.[reward_end_date],
          RC.[is_disabled],
          RC.[createdAt],
          RC.[updatedAt],
          RC.[wing_name],
          RC.[unit_type],
          RC.[typology],
          RC.[config_key],
          RC.[refferal_bonus_point_id],
          MAX(HLM.[BuId]) AS BuId,
          MAX(HLM.[BuName]) AS BuName
      FROM 
          [reward_config] RC
      LEFT JOIN 
          [HierarchyLevelMapping] HLM
      ON 
          RC.project_id = HLM.BuId
      WHERE 1=1 
      AND RC.[config_key] IS NOT NULL
      AND type = 'lead_agreement_done'
    `;

    // Dynamically add filters to the query
    if (search) {
      query += ` AND (RC.type LIKE @search 
      OR RC.reward_type LIKE @search 
      OR RC.project_id LIKE @search 
      OR RC.reward_amount LIKE @search 
      OR RC.reward_percentage LIKE @search 
      OR RC.reward_start_date LIKE @search
      OR RC.reward_end_date LIKE @search
      OR RC.previous_referrals LIKE @search
      OR RC.is_disabled LIKE @search 
      OR RC.wing_name LIKE @search 
      OR RC.unit_type LIKE @search
      OR HLM.BuName LIKE @search)`;
    }
    if (project) {
      query += ` AND HLM.[BuName] = @project`;
    }
    if (wingName) {
      query += ` AND RC.wing_name = @wingName`;
    }
    if (unit) {
      query += ` AND RC.unit_type = @unit`;
    }
    if (startDate) {
      query += ` AND RC.reward_date >= @startDate`;
    }
    if (endDate) {
      query += ` AND RC.reward_date <= @endDate`;
    }
    if (status) {
      query += ` AND RC.[type] = @status`;
    }

    // Add GROUP BY clause to avoid duplicate rows
    query += `
      GROUP BY 
          RC.[id], 
          RC.[project_id], 
          RC.[reward_type], 
          RC.[type], 
          RC.[reward_date], 
          RC.[previous_referrals], 
          RC.[reward_percentage], 
          RC.[reward_amount], 
          RC.[reward_start_date],
          RC.[reward_end_date],
          RC.[is_disabled],
          RC.[createdAt], 
          RC.[updatedAt],
          RC.[wing_name],
          RC.[unit_type],
          RC.[typology],
          RC.[config_key],
          RC.[refferal_bonus_point_id]
      ORDER BY 
          RC.[createdAt] DESC
      OFFSET @offset ROWS FETCH NEXT @pageSize ROWS ONLY;
    `;

    // Count query to get the total number of records
    let totalCountQuery = `
      SELECT COUNT(*) AS total
      FROM [reward_config] RC
      LEFT JOIN [HierarchyLevelMapping] HLM
      ON RC.project_id = HLM.BuId
      WHERE 1=1 AND RC.[config_key] IS NOT NULL AND type = 'lead_agreement_done'
    `;

    // Apply the same filters to the count query
    if (search) {
      totalCountQuery += ` AND (RC.type LIKE @search 
      OR HLM.BuName LIKE @search 
      OR RC.reward_type LIKE @search 
      OR RC.project_id LIKE @search 
      OR RC.reward_amount LIKE @search 
      OR RC.reward_percentage LIKE @search 
      OR RC.reward_start_date LIKE @search
      OR RC.reward_end_date LIKE @search
      OR RC.previous_referrals LIKE @search
      OR RC.wing_name LIKE @search 
      OR RC.unit_type LIKE @search
      OR RC.is_disabled LIKE @search)`;
    }
    if (project) {
      totalCountQuery += ` AND HLM.[BuName] = @project`;
    }
    if (wingName) {
      totalCountQuery += ` AND RC.wing_name = @wingName`;
    }
    if (unit) {
      totalCountQuery += ` AND RC.unit_type = @unit`;
    }
    if (startDate) {
      totalCountQuery += ` AND RC.reward_date >= @startDate`;
    }
    if (endDate) {
      totalCountQuery += ` AND RC.reward_date <= @endDate`;
    }
    if (status) {
      totalCountQuery += ` AND RC.[type] = @status`;
    }

    const request = pool.request();

    // Bind input parameters to prevent SQL injection
    if (id) request.input('id', id);
    if (search) request.input('search', `%${search}%`);
    if (project) request.input('project', project);
    if (wingName) request.input('wingName', wingName);
    if (unit) request.input('unit', unit);
    if (startDate) request.input('startDate', startDate);
    if (endDate) request.input('endDate', endDate);
    if (status) request.input('status', status);
    request.input('offset', offset);
    request.input('pageSize', pageSize);

    // Execute the main query
    const result = await request.query(query);

    // Execute the count query
    const totalCountResult = await pool
      .request()
      .input('search', `%${search}%`)
      .input('project', project)
      .input('wingName', wingName)
      .input('unit', unit)
      .input('startDate', startDate)
      .input('endDate', endDate)
      .input('status', status)
      .query(totalCountQuery);

    const totalRecords = totalCountResult.recordset[0].total;

    // Send the response
    res.status(200).json({
      rewards: result.recordset,
      totalRecords,
    });
  } catch (error) {
    console.error('Error fetching reward config:', error);
    res.status(500).json({ message: 'Error fetching reward config', error });
  }
};

export const getAllLeadRewardConfigCount = async (req, res) => {
  try {
    let pool = await connectToDatabase();
    const result = await pool.request().query(`
      SELECT 
        COUNT(*) AS totalRewardConfig
      FROM 
        [reward_config] RC
      WHERE RC.[config_key] IS NOT NULL
    `);
    const totalLeadRewardConfig = result.recordset[0].totalRewardConfig;
    // console.log(totalQueries)
    res.status(200).json({ totalLeadRewardConfig });
  } catch (err) {
    console.error(err);
    res.status(500).json({ msg: 'Internal server error' });
  }
};

export const getAllRecentLoginCount = async (req, res) => {
  try {
    let pool = await connectToDatabase();

    const result = await pool.request().query(` 
      SELECT COUNT(DISTINCT customers.id) AS total_customers
      FROM customers
      INNER JOIN otp_codes ON customers.id = otp_codes.user_id
      WHERE customers.is_verified = 0
      AND otp_codes.is_used = 1;`);

    const totalCount = result.recordset[0].total_customers;
    // console.log("totalCount",totalCount)
    res.send({ success: true, totalCount });
  } catch (error) {
    console.error('Error fetching Customers:', error);
    res.status(500).json({ message: 'Error fetching Customers', error, success: false });
  }
};

export const getBankDetailsCutomersCount = async (req, res) => {
  try {
    let pool = await connectToDatabase();

    const result = await pool.request().query(` 
       SELECT COUNT(*) AS total_fail_count
        FROM [transaction_audit_logs]
        WHERE verification_status = 'FAIL'`);

    const totalCount = result.recordset[0].total_fail_count;
    res.send({ success: true, totalCount });
  } catch (error) {
    console.error('Error fetching Customers:', error);
    res.status(500).json({ message: 'Error fetching Customers', error, success: false });
  }
};

export const getBankDetailsCutomers = async (req, res) => {
  try {
    let pool = await connectToDatabase();

    // Get pagination and search parameters from request body
    const { search = '', page = 1, pageSize = 10 } = req.body;

    // Calculate the pagination offset
    const offset = (page - 1) * pageSize;

    // Query with search filter and pagination
    const result = await pool.request().input('search', `%${search}%`) // Apply search in query
      .query(`
        SELECT 
          [log_id],
          [user_id],
          [user_name],
          [bank_upi_user_name],
          [request_type],
          [request_details],
          [verification_status],
          [attempt_count],
          [created_at],
          [updated_at]
        FROM [transaction_audit_logs] 
        WHERE verification_status = 'FAIL' 
          AND (user_name LIKE @search OR user_id LIKE @search OR bank_upi_user_name LIKE @search)
        ORDER BY created_at DESC
        OFFSET ${offset} ROWS FETCH NEXT ${pageSize} ROWS ONLY
      `);

    // Get total count for pagination
    const countResult = await pool.request().input('search', `%${search}%`).query(`
        SELECT COUNT(*) AS totalRecords 
        FROM [transaction_audit_logs] 
        WHERE verification_status = 'FAIL' 
          AND (user_name LIKE @search OR user_id LIKE @search OR bank_upi_user_name LIKE @search)
      `);

    const totalRecords = countResult.recordset[0].totalRecords;

    res.status(200).send({
      success: true,
      data: result.recordset,
      totalRecords, // Send total records for frontend pagination
      totalPages: Math.ceil(totalRecords / pageSize),
    });
  } catch (error) {
    console.error('Error fetching Customers:', error);
    res.status(500).json({ message: 'Error fetching Customers', error, success: false });
  }
};

export const deleteLeadConfigByConfigKey = async (req, res) => {
  const { rewardId } = req.params;

  const rewardIdInt = parseInt(rewardId, 10);

  if (!rewardIdInt) {
    console.error('rewardId is missing');
    return res.status(400).json({ msg: 'rewardId must be provided' });
  }

  try {
    let pool = await connectToDatabase();

    // Fetch the reward_id record to get project_id and type for checking overlap
    const rewardRecord = await pool.request().input('rewardId', rewardIdInt).query(`
        SELECT project_id, type, reward_start_date, reward_end_date, config_key
        FROM [reward_config]
        WHERE id = @rewardId
      `);

    if (rewardRecord.recordset.length === 0) {
      console.error('Reward record not found');
      return res.status(404).json({ msg: 'Reward data not found' });
    }

    const { type, reward_start_date, reward_end_date, config_key } = rewardRecord.recordset[0];

    // Check if there are any overlapping dates for the same project_id and type
    const dateConflictQuery = `
      SELECT COUNT(*) AS conflictCount
      FROM [reward_config]
      WHERE config_key = @config_key
        AND type = @type
        AND is_disabled = '0'
        AND (
          (reward_start_date <= @reward_end_date AND reward_end_date >= @reward_start_date)
        )
        AND id != @rewardId 
    `;
    const conflictResult = await pool
      .request()
      .input('config_key', config_key)
      .input('type', type)
      .input('reward_start_date', reward_start_date)
      .input('reward_end_date', reward_end_date)
      .input('rewardId', rewardIdInt)
      .query(dateConflictQuery);

    const { conflictCount } = conflictResult.recordset[0];
    if (conflictCount > 0) {
      // If there is a date conflict, return a message
      return res.status(400).json({
        msg: 'There are overlapping dates for this project config_key and type.',
      });
    }

    // Proceed with updating the is_disabled field (toggle between 0 and 1)
    const result = await pool.request().input('rewardId', rewardIdInt).query(`
        UPDATE [reward_config]
        SET is_disabled = CASE 
                            WHEN is_disabled = 1 THEN 0 
                            WHEN is_disabled = 0 THEN 1
                          END
        WHERE id = @rewardId;
      `);

    if (result.rowsAffected[0] === 0) {
      console.error('Config data not found');
      return res.status(404).json({ msg: 'Config Data not found' });
    }

    // Fetch the updated is_disabled status for the given rewardId
    const updatedStatus = await pool.request().input('rewardId', rewardIdInt).query(`
        SELECT is_disabled, id AS rewardId
        FROM [reward_config]
        WHERE id = @rewardId
      `);

    // Return the updated status in the response
    res.status(200).json({
      msg: 'Lead Config details changed successfully',
      is_disabled: updatedStatus.recordset[0]?.is_disabled,
    });
  } catch (error) {
    console.error('Error disabling config:', error);
    res.status(500).json({ msg: 'Error disabling config', error: error.message });
  }
};

export const getCustomerDetailForQuery = async (req, res) => {
  try {
    const { project, wing, unit } = req.body;

    let pool = await connectToDatabase();

    const query = `
     SELECT 
            ISNULL(CAST(c.[name] AS varchar), 'NA') AS name,
            ISNULL(CAST(c.[customer_id] AS varchar), 'NA') AS customer_id,
            ISNULL(CAST(c.[mobile] AS varchar), 'NA') AS mobile,
            ISNULL(CAST(c.[email] AS varchar), 'NA') AS email,
            CASE 
                WHEN c.[is_verified] = 1 THEN 'Yes'
                WHEN c.[is_verified] = 0 THEN 'No'
                ELSE 'NA'
            END AS is_verified,
            CASE 
                WHEN c.[survey_completed] = 1 THEN 'Yes'
                WHEN c.[survey_completed] = 0 THEN 'No'
                ELSE 'NA'
            END AS survey_completed,
            ISNULL(CAST(c.[rm_display_name] AS varchar), 'NA') AS rm_display_name,
            ISNULL(CAST(c.[rm_id] AS varchar), 'NA') AS rm_id,
            CASE 
                WHEN c.[pan_verified] = 1 THEN 'Yes'
                WHEN c.[pan_verified] = 0 THEN 'No'
                ELSE 'NA'
            END AS pan_verified,
            ISNULL(CAST(b.[wing] AS varchar), 'NA') AS wing,
            ISNULL(CAST(b.[unit_no] AS varchar), 'NA') AS unit_no,
            ISNULL(CAST(b.[project] AS varchar), 'NA') AS project
        FROM 
            [customers] c
        INNER JOIN 
            [customer_bookings_units] b 
        ON 
            c.customer_id = b.customer_id
        WHERE 
            b.wing = @wing 
            AND b.unit_no = @unit 
            AND b.project = @project;

      `;

    const result = await pool
      .request()
      .input('project', project)
      .input('wing', wing)
      .input('unit', unit)
      .query(query);

    if (result.recordset.length > 0) {
      res.send(result.recordset);
    } else {
      res.send({ message: 'No data found for the given criteria' });
    }
  } catch (error) {
    console.error('Error in fetching data:', error.message);
    res.status(500).send({ message: 'Error in fetching data' });
  }
};

export const AddReferralBonusPoints = async (req, res) => {
  try {
    const { unitType, level1, level2, level3, level4, level5 } = req.body;
    console.log('req.body==>', req.body);
    // Common validation logic
    if (!unitType || !level1 || !level2 || !level3 || !level4 || !level5) {
      console.error('Some fields are missing');
      return res.status(400).json({ msg: 'All required fields must be filled' });
    }

    // Step 1: Connect to the database
    const pool = await connectToDatabase();

    // Step 2: Check if an entry for the given `unitType` exists in referral_level_bonus_points
    const checkQuery = `
      SELECT TOP 1 set_option 
      FROM referral_level_bonus_points 
      WHERE unit_type = @unitType 
      ORDER BY set_option DESC
    `;

    const checkRequest = pool.request().input('unitType', sql.NVarChar, unitType);

    const existingPlan = await checkRequest.query(checkQuery);

    if (existingPlan.recordset.length > 0) {
      // Step 3: If an entry exists, increment the `set_option`
      const lastSetOption = existingPlan.recordset[0].set_option;
      const lastPlanNumber = parseInt(lastSetOption.split('_')[1] || 0);
      const nextPlanNumber = lastPlanNumber + 1; // Increment the plan number
      const nextPlan = `Plan_${nextPlanNumber}`;

      // Step 4: Insert a new entry with the incremented `set_option`
      const insertQuery = `
        INSERT INTO referral_level_bonus_points (unit_type, level1, level2, level3, level4, level5, set_option) 
        VALUES (@unitType, @level1, @level2, @level3, @level4, @level5, @setOption)
      `;

      await pool
        .request()
        .input('unitType', sql.NVarChar, unitType)
        .input('level1', sql.Decimal(10, 2), level1)
        .input('level2', sql.Decimal(10, 2), level2)
        .input('level3', sql.Decimal(10, 2), level3)
        .input('level4', sql.Decimal(10, 2), level4)
        .input('level5', sql.Decimal(10, 2), level5)
        .input('setOption', sql.NVarChar, nextPlan)
        .query(insertQuery);

      return res.status(200).json({
        msg: `New referral bonus plan created: ${nextPlan}`,
      });
    } else {
      // Step 5: If no entry exists, insert the first entry with `Plan_1`
      const insertQuery = `
        INSERT INTO referral_level_bonus_points (unit_type, level1, level2, level3, level4, level5, set_option) 
        VALUES (@unitType, @level1, @level2, @level3, @level4, @level5, 'Plan_1')
      `;

      await pool
        .request()
        .input('unitType', sql.NVarChar, unitType)
        .input('level1', sql.Decimal(10, 2), level1)
        .input('level2', sql.Decimal(10, 2), level2)
        .input('level3', sql.Decimal(10, 2), level3)
        .input('level4', sql.Decimal(10, 2), level4)
        .input('level5', sql.Decimal(10, 2), level5)
        .query(insertQuery);

      return res.status(200).json({
        msg: 'First referral bonus plan created: Plan_1',
      });
    }
  } catch (error) {
    console.error('Error creating referral bonus points:', error);
    res.status(500).json({
      success: false,
      message: 'Error creating referral bonus points',
      error: error.message,
    });
  }
};

export const EditReferralBonusPoints = async (req, res) => {
  try {
    const { id, unitType, level1, level2, level3, level4, level5 } = req.body;
    console.log('req.body edit==>', req.body);

    // Common validation logic
    if (!unitType || !level1 || !level2 || !level3 || !level4 || !level5 || !id) {
      console.error('Some fields are missing');
      return res.status(400).json({ msg: 'All required fields must be filled, including the ID' });
    }

    // Step 1: Connect to the database
    const pool = await connectToDatabase();

    // Step 2: Check if the record with the provided ID exists
    const checkQuery = `
      SELECT * 
      FROM referral_level_bonus_points 
      WHERE id = @id
    `;

    const checkRequest = pool.request().input('id', sql.Int, id); // Use the ID from the request body to find the record

    const existingRecord = await checkRequest.query(checkQuery);

    // Step 3: If the record does not exist, return an error
    if (existingRecord.recordset.length === 0) {
      return res.status(404).json({ msg: 'Record not found' });
    }

    // Step 4: Update the record with the new values
    const updateQuery = `
      UPDATE referral_level_bonus_points
      SET 
        unit_type = @unitType,
        level1 = @level1,
        level2 = @level2,
        level3 = @level3,
        level4 = @level4,
        level5 = @level5
      WHERE id = @id
    `;

    await pool
      .request()
      .input('unitType', sql.NVarChar, unitType)
      .input('level1', sql.Decimal(10, 2), level1)
      .input('level2', sql.Decimal(10, 2), level2)
      .input('level3', sql.Decimal(10, 2), level3)
      .input('level4', sql.Decimal(10, 2), level4)
      .input('level5', sql.Decimal(10, 2), level5)
      .input('id', sql.Int, id) // The ID of the record to update
      .query(updateQuery);

    return res.status(200).json({
      msg: `Referral bonus plan updated for ID: ${id}`,
    });
  } catch (error) {
    console.error('Error editing referral bonus points:', error);
    return res.status(500).json({
      success: false,
      message: 'Error editing referral bonus points',
      error: error.message,
    });
  }
};

export const getDistinctSalesMangers = async (req, res) => {
  try {
    // Fetch distinct sales managers
    const query = `
            SELECT DISTINCT "userId", name, email, "contactNumber"
            FROM public."Users" 
        `;

    const result = await pgPool.query(query);

    // Send response
    // console.log("result.rows",result)
    res.status(200).json({ success: true, data: result.rows });
  } catch (error) {
    console.error('Error fetching distinct sales managers:', error);
    res.status(500).json({ success: false, error: 'Database query failed' });
  }
};

export const getDistinctProjectsFromSalesApp = async (req, res) => {
  try {
    // Fetch distinct sales managers
    const query = `
        SELECT "projectId", "projectName" FROM public."Projects";
    `;

    const result = await pgPool.query(query);

    // Send response
    // console.log("result.rows",result)
    res.status(200).json({ success: true, data: result.rows });
  } catch (error) {
    console.error('Error fetching distinct sales managers:', error);
    res.status(500).json({ success: false, error: 'Database query failed' });
  }
};

// getDistinctProjectsFromSalesApp()

export const getLeadDetailsById = async (req, res) => {
  const id = req.body.id;
  if (!id) {
    console.error('All fields are required');
    return res.status(400).json({ msg: 'All fields are required' });
  }
  try {
    let pool = await connectToDatabase();
    const result = await pool.request().input('id', id).query(`
            SELECT * FROM [reward_config]
            where id = ${id}
        `);
    if (!result) {
      console.error('reward config record not found');
      return res.status(404).json({ msg: 'reward config record not found' });
    }
    res.status(201).json({
      msg: 'reward config details fetched successfully',
      data: result.recordset[0],
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ msg: 'Internal server error' });
  }
};

export const editBonusConfig = async (req, res) => {
  const {
    project_id,
    reward_type,
    type,
    reward_amount,
    previous_referrals,
    reward_percentage,
    reward_start_date,
    reward_end_date,
    rewardId,
    reward_date,
  } = req.body;
  console.log(req.body, 'req');

  // Validation for required fields
  if (
    !rewardId ||
    !project_id ||
    !reward_type ||
    !type ||
    reward_amount === null ||
    reward_amount === undefined ||
    previous_referrals === null ||
    previous_referrals === undefined ||
    reward_percentage === null ||
    reward_percentage === undefined ||
    !reward_start_date ||
    !reward_end_date
  ) {
    console.error('Some fields are missing');
    return res.status(400).json({ msg: 'All required fields must be filled' });
  }

  try {
    let pool = await connectToDatabase();
    const result = await pool
      .request()
      .input('rewardId', rewardId)
      .input('project_id', project_id) // Assuming it's an array, converting to string
      .input('reward_type', reward_type) // Assuming it's an array, converting to string
      .input('type', type) // Assuming it's an array, converting to string
      .input('reward_amount', reward_amount) // Assuming it's a number or decimal
      .input('previous_referrals', previous_referrals) // Assuming it's an integer
      .input('reward_percentage', reward_percentage) // Assuming it's a percentage in decimal
      .input('reward_start_date', sql.Date, reward_start_date)
      .input('reward_end_date', sql.Date, reward_end_date)
      .input('reward_date', sql.Date, reward_date).query(`update  [reward_config] 
      set project_id = @project_id, reward_type = @reward_type, type = @type, reward_amount = @reward_amount, previous_referrals = @previous_referrals , reward_percentage = @reward_percentage, reward_start_date = @reward_start_date, reward_end_date = @reward_end_date,reward_date = @reward_date  
      where id = ${rewardId}`);

    if (!result) {
      console.error('Config data not found');
      return res.status(400).json({ msg: 'Config Data not found' });
    }
    res.status(201).json({ msg: 'Config details updated successfully', data: result });
  } catch (error) {
    console.error(`Error in editBonusConfig: ${error}`);
  }
};
export const getPanAdhaarLinkedCheck = async (req, res) => {
  try {
    const pool = await connectToDatabase();
    const result = await pool.request().query(`
        SELECT TOP (1000) 
          [id],
          [customer_id],
          [customer_name],
          [customer_pan],
          [is_pan_adhaar_linked],
          [tds],
          [is_pan_valid],
          [created_at]
        FROM [pan_aadhaar_link_status]
      `);

    res.status(200).json({
      message: 'Data fetched successfully',
      data: result.recordset,
    });
  } catch (error) {
    console.error('Error fetching PAN-Aadhaar link data:', error);
    res.status(500).json({
      message: 'Internal server error',
      error: error.message,
    });
  }
};

export const getPanAdhaarlinkStatusCounts = async (req, res) => {
  try {
    let pool = await connectToDatabase();

    // Query total count
    const totalResult = await pool.request().query(`
      SELECT COUNT(*) AS total FROM pan_aadhaar_link_status
    `);
    const total = totalResult.recordset[0].total;
    res.status(200).json({
      total,
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ msg: 'Internal server error' });
  }
};

export const getAllRecentLoginsForRm = async (req, res) => {
  const { rmId, search, approvedPage, approvedPageSize, notApprovedPage, notApprovedPageSize } =
    req.body;

  try {
    const pool = await connectToDatabase();

    // Step 1: Fetch project-wing mappings assigned to RM
    const rmProjectsResult = await pool.request().input('rmId', sql.Int, rmId).query(`
        SELECT project_name, wing_name
        FROM admin_users_projects
        WHERE admin_user_id = @rmId
      `);

    const projectsAndWings = rmProjectsResult.recordset;

    if (projectsAndWings.length === 0) {
      return res.status(404).json({
        success: false,
        message: 'No projects or wings found for this RM',
      });
    }

    // Step 2: Build project-wing filter conditions from cbu table
    const projectWingConditions = projectsAndWings
      .map((_, i) => `(cbu.project = @project${i} AND cbu.wing = @wing${i})`)
      .join(' OR ');
    const conditionClause = `(${projectWingConditions})`;

    const searchClause = search?.trim()
      ? `AND (
          customers.id LIKE '%' + @search + '%' OR
          customers.name LIKE '%' + @search + '%' OR
          customers.email LIKE '%' + @search + '%'
        )`
      : '';

    const approvedOffset = (Number(approvedPage) - 1) * Number(approvedPageSize);
    const notApprovedOffset = (Number(notApprovedPage) - 1) * Number(notApprovedPageSize);

    const baseQuery = `
      FROM customers
      INNER JOIN customer_bookings_units cbu ON cbu.customer_id = customers.id
      INNER JOIN otp_codes ON customers.id = otp_codes.user_id
      WHERE otp_codes.is_used = 1
        AND ${conditionClause}
        ${searchClause}
    `;

    const selectFields = `
      SELECT customers.id, customers.is_verified, customers.PAN, customers.name,
             customers.mobile, customers.email, cbu.project, cbu.wing,
             MAX(otp_codes.created_at) AS last_logged_in
    `;

    const groupBy = `
      GROUP BY customers.id, customers.is_verified, customers.PAN,
               customers.name, customers.mobile, customers.email,
               cbu.project, cbu.wing
    `;

    // Step 3: Final queries
    const approvedQuery = `
      ${selectFields}
      ${baseQuery}
      AND customers.is_verified = 1
      ${groupBy}
      ORDER BY last_logged_in DESC
      OFFSET @approvedOffset ROWS FETCH NEXT @approvedPageSize ROWS ONLY
    `;

    const notApprovedQuery = `
      ${selectFields}
      ${baseQuery}
      AND customers.is_verified = 0
      ${groupBy}
      ORDER BY last_logged_in DESC
      OFFSET @notApprovedOffset ROWS FETCH NEXT @notApprovedPageSize ROWS ONLY
    `;

    const approvedCountQuery = `
      SELECT COUNT(DISTINCT customers.id) AS totalCount
      FROM customers
      INNER JOIN customer_bookings_units cbu ON cbu.customer_id = customers.id
      INNER JOIN otp_codes ON customers.id = otp_codes.user_id
      WHERE customers.is_verified = 1
        AND otp_codes.is_used = 1
        AND ${conditionClause}
        ${searchClause}
    `;

    const notApprovedCountQuery = `
      SELECT COUNT(DISTINCT customers.id) AS totalCount
      FROM customers
      INNER JOIN customer_bookings_units cbu ON cbu.customer_id = customers.id
      INNER JOIN otp_codes ON customers.id = otp_codes.user_id
      WHERE customers.is_verified = 0
        AND otp_codes.is_used = 1
        AND ${conditionClause}
        ${searchClause}
    `;

    // Step 4: Input bindings
    const bindInputs = (request) => {
      projectsAndWings.forEach((entry, i) => {
        request.input(`project${i}`, sql.VarChar, entry.project_name);
        request.input(`wing${i}`, sql.VarChar, entry.wing_name);
      });
      request.input('search', sql.VarChar, search || '');
      return request;
    };

    // Step 5: Execute queries in parallel
    const [approvedCountResult, notApprovedCountResult, approvedDataResult, notApprovedDataResult] =
      await Promise.all([
        bindInputs(pool.request()).query(approvedCountQuery),
        bindInputs(pool.request()).query(notApprovedCountQuery),
        bindInputs(pool.request())
          .input('approvedOffset', sql.Int, approvedOffset)
          .input('approvedPageSize', sql.Int, approvedPageSize)
          .query(approvedQuery),
        bindInputs(pool.request())
          .input('notApprovedOffset', sql.Int, notApprovedOffset)
          .input('notApprovedPageSize', sql.Int, notApprovedPageSize)
          .query(notApprovedQuery),
      ]);

    // Step 6: Respond
    const approvedCustomers = approvedDataResult.recordset;
    const notApprovedCustomers = notApprovedDataResult.recordset;
    const approvedTotalRecords = approvedCountResult.recordset[0].totalCount;
    const notApprovedTotalRecords = notApprovedCountResult.recordset[0].totalCount;

    res.status(200).json({
      success: true,
      approvedCustomers,
      approvedTotalRecords,
      approvedTotalPages: Math.ceil(approvedTotalRecords / approvedPageSize),
      notApprovedCustomers,
      notApprovedTotalRecords,
      notApprovedTotalPages: Math.ceil(notApprovedTotalRecords / notApprovedPageSize),
    });
  } catch (error) {
    console.error('Error in getAllRecentLoginsForRm:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to fetch recent logins for RM',
      error,
    });
  }
};

export const getRecentLoginCountByRm = async (req, res) => {
  const rmId = parseInt(req.query.rmId, 10); // ✅

  if (!rmId) {
    return res.status(400).json({
      success: false,
      message: 'Missing rmId in request body',
    });
  }

  try {
    const pool = await connectToDatabase();

    // Step 1: Get assigned projects and wings for this RM
    const rmProjectsResult = await pool.request().input('rmId', sql.Int, rmId).query(`
        SELECT project_name, wing_name
        FROM admin_users_projects
        WHERE admin_user_id = @rmId
      `);

    const projectsAndWings = rmProjectsResult.recordset;

    if (projectsAndWings.length === 0) {
      return res.status(200).json({
        success: true,
        rmId,
        loginCount: 0, // no assignments means no eligible logins
      });
    }

    // Step 2: Build project-wing filtering clause
    const projectWingConditions = projectsAndWings
      .map((_, i) => `(cbu.project = @project${i} AND cbu.wing = @wing${i})`)
      .join(' OR ');
    const conditionClause = `(${projectWingConditions})`;

    const countQuery = `
  SELECT COUNT(DISTINCT customers.id) AS loginCount
  FROM customers
  INNER JOIN customer_bookings_units cbu ON cbu.customer_id = customers.id
  INNER JOIN otp_codes ON customers.id = otp_codes.user_id
  WHERE customers.is_verified = 0
    AND otp_codes.is_used = 1
    AND ${conditionClause}
`;

    // Step 3: Bind project-wing values
    const request = pool.request();
    projectsAndWings.forEach((entry, i) => {
      request.input(`project${i}`, sql.VarChar, entry.project_name);
      request.input(`wing${i}`, sql.VarChar, entry.wing_name);
    });

    // Step 4: Execute
    const result = await request.query(countQuery);
    const loginCount = result.recordset[0].loginCount;

    res.status(200).json({
      success: true,
      rmId,
      loginCount,
    });
  } catch (error) {
    console.error('Error in getRecentLoginCountByRm:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to compute recent login count for RM',
      error,
    });
  }
};

export const surepassBankVerificationAndSaveDetails = async (req, res) => {
  try {
    const {
      user_id,
      account_number,
      IFSC_code,
      // bank_name,
      // branch_name,
      api_selected,
      created_by,
    } = req.body;

    // Basic validations
    if (!user_id || !account_number || !IFSC_code) {
      return res.status(400).json({ success: false, msg: 'All fields are required' });
    }

    if (!['pennyless', 'pennydrop'].includes(api_selected)) {
      return res.status(400).json({ success: false, msg: 'Invalid API selected' });
    }

    let pool = await connectToDatabase();

    let checkResult = await pool
      .request()
      .input('account_number', sql.VarChar, account_number)
      .input('IFSC_code', sql.VarChar, IFSC_code).query(`
        SELECT COUNT(*) as count FROM [bank_details]
        WHERE account_number = @account_number AND IFSC_code = @IFSC_code
      `);

    if (checkResult.recordset[0].count > 0) {
      return res.status(400).json({ success: false, msg: 'Bank details already exists' });
    }

    const payload = {
      id_number: account_number,
      ifsc: IFSC_code,
      ifsc_details: true,
    };

    let verificationUrl =
      api_selected === 'pennydrop'
        ? process.env.BANK_VERIFICATION_PENNYDROP_API_URL
        : process.env.BANK_VERIFICATION_API_URL;

    let verificationResponse;

    try {
      const response = await axios.post(verificationUrl, payload, {
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${process.env.BANK_VERIFICATION_API_TOKEN}`,
        },
      });
      const data = response?.data;
      console.log('response', response);

      if (data?.data?.account_exists && data?.data?.full_name) {
        verificationResponse = data;
      } else {
        return res.status(422).json({
          success: false,
          msg: 'Bank account verification failed',
          data,
        });
      }
    } catch (error) {
      console.error('error in innter try catch ', error.message);
      console.error(`${api_selected} verification error:`, error.message);
      return res.status(500).json({
        success: false,
        msg: `Error during ${api_selected} verification`,
        error: error.message,
      });
    }

    // Save to database only after successful verification
    if (verificationResponse) {
      const pool = await connectToDatabase();
      const query = `
        INSERT INTO bank_details
        (user_id, bank_name, account_number, IFSC_code, branch_name, bank_account_holder_name, status, created_by)
        VALUES
        (@user_id, @bank_name, @account_number, @IFSC_code, @branch_name, @account_holder_name, 'verified',@created_by);
      `;

      const result = await pool
        .request()
        .input('user_id', user_id)
        .input('bank_name', verificationResponse?.data?.ifsc_details?.bank_name)
        .input('account_number', account_number)
        .input('IFSC_code', IFSC_code)
        .input('branch_name', verificationResponse?.data?.ifsc_details?.branch)
        .input('account_holder_name', verificationResponse.data.full_name)
        .input('created_by', created_by)
        .query(query);

      if (result.rowsAffected[0] > 0) {
        return res.status(201).json({
          success: true,
          rows_affected: result.rowsAffected[0],
          msg: 'Bank details verified and saved successfully',
          verification_data: verificationResponse,
        });
      } else {
        return res.status(500).json({
          success: false,
          msg: 'Verification succeeded, but failed to save details',
        });
      }
    }
  } catch (err) {
    console.error('Internal error:', err.message);
    return res.status(500).json({
      success: false,
      msg: 'Internal server error',
      error: err.message,
    });
  }
};

// export const uploadBankProofDocument = async (req, res) => {
//   const { files, userId } = req.body;
//   const __dirname = path.resolve();
//   const uploadDir = path.join(__dirname, 'uploads');
//   const uniqueImageName = generateUniqueImageId();
//   try {
//     if (!fs.existsSync(uploadDir)) fs.mkdirSync(uploadDir, { recursive: true });

//     const uploadedFilesData = [];
//     const timestamp =
//       new Date().toLocaleDateString('en-GB').replace(/\//g, '-') +
//       '_' +
//       new Date().toLocaleTimeString('en-GB', { hour12: false }).replace(/:/g, '-');

//     for (const file of files) {
//       const baseIdentifier = `bankProof_${userId}_${timestamp}_${uniqueImageName}`;
//       const originalExt = path.extname(file.name)?.toLowerCase() || '.png';
//       const tempPath = path.join(uploadDir, `temp_${Date.now()}${originalExt}`);

//       fs.writeFileSync(tempPath, Buffer.from(file.data, 'base64'));

//       // Call child function
//       const s3FullKey = await uploadPhotoToS3WebpBank(tempPath, baseIdentifier, 'bank-images');

//       if (s3FullKey) {
//         uploadedFilesData.push({
//           originalName: file.name,
//           dbKey: path.basename(s3FullKey), // This will be "baseIdentifier.webp"
//         });
//       }
//     }

//     // Success response
//     return res.json({ success: true, files: uploadedFilesData });
//   } catch (error) {
//     console.error('Main Upload Error:', error);
//     res.status(500).json({ success: false, message: error.message });
//   }
// };

// export const uploadBankProofDocument = async (req, res) => {
//   const { files, userId } = req.body;

//   try {
//     if (!files || !Array.isArray(files)) {
//       return res.status(400).json({ success: false, message: "No files provided" });
//     }

//     const uploadedFilesData = [];

//     for (const file of files) {
//       const uniqueImageName = generateUniqueImageId();
//       const timestamp = new Date().toISOString().replace(/[:.]/g, '-');

//       const baseIdentifier = `bankProof_${userId}_${timestamp}_${uniqueImageName}`;

//       const s3FullKey = await uploadPhotoToS3WebpBank(file, baseIdentifier, 'bank-images');

//       if (s3FullKey) {
//         uploadedFilesData.push({
//           originalName: file.name,
//           dbKey: path.basename(s3FullKey),
//         });
//       }
//     }

//     return res.json({ success: true, files: uploadedFilesData });
//   } catch (error) {
//     console.error('Main Upload Error:', error);
//     res.status(500).json({ success: false, message: error.message });
//   }
// };

export const uploadBankProofDocument = async (req, res) => {
  const { files, userId } = req.body;

  try {
    if (!files || !Array.isArray(files) || files.length === 0) {
      return res.status(400).json({ success: false, message: 'No files provided' });
    }

    // Call the helper once with the entire files array
    const uploadedFilesData = await uploadPhotoToS3WebpBank(files, userId);

    if (uploadedFilesData.length === 0) {
      return res.status(500).json({ success: false, message: 'All uploads failed.' });
    }

    return res.json({
      success: true,
      count: uploadedFilesData.length,
      files: uploadedFilesData,
    });
  } catch (error) {
    console.error('Main Batch Upload Error:', error);
    res.status(500).json({ success: false, message: error.message });
  }
};
export const fetchBankImagesBykeys = async (req, res) => {
  try {
    const { key, type } = req.body; // 'type' will be 'view' or 'download'

    if (!key) return res.status(400).json({ error: 'Key is required' });

    const s3Path = `bank-images/${key}`;

    // If type is download, we use 'attachment', otherwise 'inline'
    const disposition = type === 'download' ? 'attachment' : 'inline';

    const url = await getBankImagesByKey(s3Path, disposition);

    return res.json({ success: true, url });
  } catch (err) {
    console.error('[fetch-bank-image] Error:', err);
    res.status(500).json({ error: 'Error fetching bank image' });
  }
};

export const addCommentToShowCustomerContacts = async (req, res) => {
  const { crmId, customerId, comment } = req.body;
  try {
    const pool = await connectToDatabase();

    const result = await pool.request().input('customer_id', sql.Int, customerId).query(`
      select top 1 cc.* from customer_contacts  cc
      join customers c on cc.customer_id = c.customer_id
      where c.customer_id = @customer_id
      `);

    if (result?.recordset[0]?.length !== 0) {
      const customerContactsId = result?.recordset[0]?.id;
      const addComment = pool
        .request()
        .input('crm_user_id', sql.Int, crmId)
        .input('customer_id', sql.Int, customerId)
        .input('comment', sql.VarChar(), comment)
        .input('customer_contacts_id', sql.Int, customerContactsId)
        .query(` insert into crm_customer_comments (
                  crm_user_id,
                  customer_id,
                  comment,
                  customer_contacts_id,
                  created_at) values(@crm_user_id, @customer_id, @comment, @customer_contacts_id, GETDATE())
                  `);

      if (addComment?.rowsAffected !== 0) {
        // console.log('Comment added successfully.');
        return res.status(200).json({ success: true, message: 'Comment added successfully.' });
      } else {
        return res.status(500).json({ success: false, message: 'Error in adding comment' });
      }
    } else {
      return res.status(500).json({ success: false, message: 'Contact details not found' });
    }
  } catch (error) {
    console.log('error', error.message);
    return res
      .status(500)
      .json({ success: false, message: 'Error in adding comment', error: error?.message });
  }
};

export const crmCommentHistoryByCustomerId = async (req, res) => {
  const { customerId } = req.body;
  // let customerContactsId;
  try {
    const pool = await connectToDatabase();

    const result = await pool.request().input('customer_id', sql.Int, customerId).query(`
                    select ccc.*,
                    au.first_name +' '+ au.last_name as crm_name
                    from crm_customer_comments ccc
                    join admin_users au on ccc.crm_user_id = au.id
                    where customer_id = @customer_id
                    order by ccc.id desc
                   `);
    // console.log('result', result);
    const cleanResult = result?.recordset;

    if (cleanResult?.length > 0) {
      return res.status(200).json({ success: true, data: cleanResult });
    } else {
      // console.log(`No any comment found, customer ID: ${customerId}`);
      return res
        .status(201)
        .json({ success: false, message: `No any comment found, customer ID: ${customerId}` });
    }
  } catch (error) {
    console.log('Error in getting CRM History', error);
    return res.status(500).json({ error: error.message });
  }
};

export const showAllCustomerContactsHistoryToCRM = async (req, res) => {
  const { custId } = req.body;
  if (!custId) {
    return res.status(400).json({ success: false, message: 'Customer ID is required' });
  }
  const customerCondition = custId ? 'where ccc.customer_id = @customer_id' : '';
  try {
    const pool = await connectToDatabase();
    const request = await pool.request();
    if (custId) request.input('customer_id', sql.Int, custId);
    const result = await request.query(`
          select distinct ccc.*, cu.pan,
          cu.name as customer_name,
          au.first_name +' ' + au.last_name as crm_full_name
          from crm_customer_comments ccc
             left join customer_contacts cc on ccc.customer_id = cc.customer_id
             left join customers cu on ccc.customer_id = cu.customer_id
             left join admin_users au on ccc.crm_user_id = au.id
          ${customerCondition}
          order by id desc
      `);
    // console.log('existingResult', existingResult);
    const existingCheckResult = result?.recordset;
    if (existingCheckResult.length != 0) {
      return res.status(200).json({ success: true, result: existingCheckResult });
    } else {
      console.log(`No any Customer Contact History Found for CRM  `);
      return res.status(201).json({ success: false, message: `No any History Found` });
    }
  } catch (error) {
    console.log('error', error);
    return res.status(500).json({ success: false, error: error.message });
  }
};

export const downloadCustomerQueriesReport = async (req, res) => {
  let pool;
  const startTime = Date.now();
  try {
    const { startDate, endDate, status, adminUser } = req.body;
    const dateStyle = { numFmt: 'dd/mm/yyyy hh:mm:ss' };

    if (!startDate || !endDate) {
      return res.status(400).json({
        success: false,
        message: 'startDate and endDate are required',
      });
    }

    pool = await connectToDatabase();

    const adminUserProjectsQuery = `
      SELECT project_name, wing_name
      FROM admin_users_projects
      WHERE admin_user_id = @id
    `;
    const adminUserProjectsResult = await pool
      .request()
      .input('id', sql.Int, adminUser?.id)
      .query(adminUserProjectsQuery);

    const projectsAndWings = adminUserProjectsResult.recordset;

    // Step 2: Build OR condition for all project+wing combos
    const projectWingConditionsGrouped = `(${projectsAndWings
      .map((_, index) => `(project = @project${index} AND wing = @wing${index})`)
      .join(' OR ')})`;

    const projectWingCondition =
      adminUser?.role === 'Admin' || adminUser?.role === 'PropTech'
        ? ' '
        : `and (${projectWingConditionsGrouped})`;

    let query = `
        SELECT 
          id,
          first_name + ' ' + last_name as full_name,
          --mobile,
          --email,
          project,
          wing,
          unit,
          query,
          customer_id,
          status,
          payment_issue_type,
          query_type,
          payment_error_message,
          Created_at,
          Updated_at
        FROM customer_queries
        WHERE (Created_at >= @startDate
          AND Created_at < DATEADD(DAY, 1, @endDate))  ${projectWingCondition}
          `;
    // ✅ Fetch data with date filter
    const request = await pool.request();

    request.input('startDate', sql.DateTime, new Date(startDate));
    request.input('endDate', sql.DateTime, new Date(endDate));

    if (projectsAndWings.length !== 0) {
      projectsAndWings.forEach((item, index) => {
        request.input(`project${index}`, sql.VarChar, item.project_name);
        request.input(`wing${index}`, sql.VarChar, item.wing_name);
      });
    }

    if (status?.length > 0) {
      request.input('status', sql.VarChar, status);
      query += 'and status = @status';
    }
    query += ' ORDER BY Created_at DESC';

    const result = await request.query(query);

    const data = result.recordset;

    // ✅ Create Excel
    const workbook = new ExcelJS.Workbook();
    const worksheet = workbook.addWorksheet('Customer Queries');

    // ✅ Define columns
    worksheet.columns = [
      { header: 'Query ID', key: 'id', width: 10 },
      { header: 'Name', key: 'full_name', width: 20 },
      // { header: 'Mobile', key: 'mobile', width: 20 },
      // { header: 'Email', key: 'email', width: 30 },
      { header: 'Project', key: 'project', width: 25 },
      { header: 'Wing', key: 'wing', width: 15 },
      { header: 'Unit', key: 'unit', width: 15 },
      { header: 'Customer Query', key: 'query', width: 40 },
      { header: 'Customer ID', key: 'customer_id', width: 15 },
      { header: 'Status', key: 'status', width: 15 },
      { header: 'Payment Issue Type', key: 'payment_issue_type', width: 20 },
      { header: 'Issue Type', key: 'query_type', width: 15 },
      { header: 'Payment Error Message', key: 'payment_error_message', width: 30 },
      { header: 'Issue Date', key: 'Created_at', width: 25 },
      { header: 'Updated Date', key: 'Updated_at', width: 25 },
    ];

    data.forEach((row) => {
      // Prepare safe values FIRST
      const createdAt =
        row.Created_at && !isNaN(new Date(row.Created_at)) ? new Date(row.Created_at) : 'N/A';

      const updatedAt =
        row.Updated_at && !isNaN(new Date(row.Updated_at)) ? new Date(row.Updated_at) : 'N/A';

      // Now replace other nulls (exclude date fields)
      Object.keys(row).forEach((key) => {
        if (
          key !== 'Created_at' &&
          key !== 'Updated_at' &&
          (row[key] === null || row[key] === '')
        ) {
          row[key] = 'N/A';
        }
      });

      const excelRow = worksheet.addRow({
        ...row,
        Created_at: createdAt,
        Updated_at: updatedAt,
      });

      // Apply Excel date format ONLY if value is Date
      if (createdAt instanceof Date) {
        excelRow.getCell('Created_at').style = dateStyle;
      }

      if (updatedAt instanceof Date) {
        excelRow.getCell('Updated_at').style = dateStyle;
      }
    });

    // ✅ Style header (optional but good)
    worksheet.getRow(1).font = { bold: true };

    // ✅ Log SUCCESS before sending response
    await logGlobalEvent({
      application: 'Queries',
      event_type: 'DOWANLOAD_REPORT',
      entity_type: 'customer_queries',
      action: 'Download Customer Queries Report',
      user_id: adminUser?.id,
      user_role: adminUser?.role,
      changed_by: `${adminUser?.first_name || ''} ${adminUser?.last_name || ''}`,
      request_data: {
        startDate,
        endDate,
      },
      response_data: {
        totalRecords: data.length,
      },
      status_code: 200,
      duration_ms: Date.now() - startTime,
      severity: 'INFO',
      remarks: 'Customer queries report downloaded successfully',
    });

    // ✅ Set response headers
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );

    const formatFileDate = (d) => {
      const date = new Date(d);
      const dd = String(date.getDate()).padStart(2, '0');
      const mm = String(date.getMonth() + 1).padStart(2, '0');
      const yyyy = date.getFullYear();
      return `${dd}-${mm}-${yyyy}`;
    };

    const fileName = `customer_queries_${formatFileDate(startDate)}_to_${formatFileDate(endDate)}.xlsx`;

    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);

    // ✅ Send file
    await workbook.xlsx.write(res);
    res.end();
  } catch (error) {
    console.error('Error generating report:', error);

    await logGlobalEvent({
      application: 'Queries',
      event_type: 'DOWANLOAD_REPORT',
      entity_type: 'customer_queries',
      action: 'Download Customer Queries Report',
      user_id: req.body?.adminUser?.id,
      user_role: req.body?.adminUser?.role,
      changed_by: `${req.body?.adminUser?.first_name || ''} ${req.body?.adminUser?.last_name || ''}`,
      request_data: {
        startDate: req.body?.startDate,
        endDate: req.body?.endDate,
      },
      error_message: error,
      status_code: 500,
      duration_ms: Date.now() - startTime,
      severity: 'ERROR',
      remarks: 'Failed to download customer queries report',
    });

    return res.status(500).json({
      success: false,
      message: 'Failed to generate report',
      error: error.message,
    });
  }
};
