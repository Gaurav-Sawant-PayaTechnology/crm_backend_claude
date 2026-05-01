import sql from 'mssql';
import connectToFosDatabase from '../../db/dbFOSConfig.js';
import { getRewardAmountByFarvisionUnitId } from '../../fosCreditLeadAgreementPoints/fosCreditLeadAgreementPointsForSelectedAllotments.js';
import { GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import path from 'path';
import crypto from 'crypto';
import sharp from 'sharp';
export function generateUniqueImageId() {
  return crypto.randomBytes(16).toString('hex');
}
// ================= AWS S3 Config =================
const s3Client = new S3Client({
  region: process.env.AWS_REGION || 'ap-south-1',
  credentials: {
    accessKeyId: process.env.AWS_ACCESS_KEY_ID,
    secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY,
  },
});

const bucketName = process.env.AWS_BUCKET;
const S3_REGION = process.env.AWS_REGION || 'ap-south-1';
const baseS3Url = `https://${bucketName}.s3.${S3_REGION}.amazonaws.com/`;
// console.log('base s3 url', baseS3Url);

const IMAGE_EXTS = new Set([
  '.jpg',
  '.jpeg',
  '.png',
  '.webp',
  '.gif',
  '.tif',
  '.tiff',
  '.bmp',
  '.heic',
  '.heif',
]);
const isImageExt = (ext) => IMAGE_EXTS.has(ext?.toLowerCase());
const isPdfExt = (ext) => ext?.toLowerCase() === '.pdf';

export const getAllFos = async (req, res) => {
  const {
    search,
    startDate,
    endDate,
    cpId,
    approvedPage,
    approvedPageSize,
    notApprovedPage,
    notApprovedPageSize,
    resubmittedPage, // NEW param
    resubmittedPageSize, // NEW param
  } = req.body;

  try {
    const pool = await connectToFosDatabase();

    const approvedOffset = (approvedPage - 1) * approvedPageSize;
    const notApprovedOffset = (notApprovedPage - 1) * notApprovedPageSize;
    const resubmittedOffset = (resubmittedPage - 1) * resubmittedPageSize; // NEW offset

    const searchCondition = `
      (@search = '' OR 
        fos.name LIKE '%' + @search + '%' OR 
        fos.name LIKE '%' + REPLACE(@search, ' ', '%') + '%' OR 
        fos.mobile LIKE '%' + @search + '%' OR 
        fos.email LIKE '%' + @search + '%' OR 
        fos.id LIKE '%' + @search + '%' OR 
        FORMAT(fos.created_at, 'yyyy-MM-dd') LIKE '%' + @search + '%' OR 
        FORMAT(fos.created_at, 'dd-MM-yyyy') LIKE '%' + @search + '%' OR 
        FORMAT(fos.created_at, 'dd/MM/yyyy') LIKE '%' + @search + '%' OR 
        FORMAT(fos.created_at, 'yyyy/MM/dd') LIKE '%' + @search + '%'
      )
    `;

    const baseSelect = `
      SELECT 
        name, id, mobile, email, fos_sales_app_display_id, cp_id, approval_status,
       DATEADD(SECOND, [created_at] / 1000, '1970-01-01') AS formatted_created_at
      FROM fos
      WHERE ${searchCondition}
    `;

    const baseCount = `
      SELECT COUNT(*) AS totalCount
      FROM fos
      WHERE ${searchCondition}
    `;

    const buildFilters = (statusList, alias) => {
      const statusFilter = ` AND approval_status IN (${statusList.map((_, i) => `@status${alias}${i}`).join(', ')})`;
      const cpFilter = cpId ? ` AND cp_id = @cpId` : '';
      const start = startDate ? ` AND created_at >= @startDate` : '';
      const end = endDate ? ` AND created_at <= @endDate` : '';
      return statusFilter + cpFilter + start + end;
    };

    // Approved = only 'approved'
    const approvedStatuses = ['approved'];
    const approvedCountQuery = baseCount + buildFilters(approvedStatuses, 'A');
    const approvedDataQuery =
      baseSelect +
      buildFilters(approvedStatuses, 'A') +
      `
      ORDER BY created_at DESC
      OFFSET @approvedOffset ROWS FETCH NEXT @approvedPageSize ROWS ONLY
    `;

    // Not Approved = pending + rejected
    const notApprovedStatuses = ['pending', 'rejected'];
    const notApprovedCountQuery = baseCount + buildFilters(notApprovedStatuses, 'N');
    const notApprovedDataQuery =
      baseSelect +
      buildFilters(notApprovedStatuses, 'N') +
      `
      ORDER BY created_at DESC
      OFFSET @notApprovedOffset ROWS FETCH NEXT @notApprovedPageSize ROWS ONLY
    `;

    // Resubmitted = only 'resubmitted'
    const resubmittedStatuses = ['resubmitted'];
    const resubmittedCountQuery = baseCount + buildFilters(resubmittedStatuses, 'R');
    const resubmittedDataQuery =
      baseSelect +
      buildFilters(resubmittedStatuses, 'R') +
      `
      ORDER BY created_at DESC
      OFFSET @resubmittedOffset ROWS FETCH NEXT @resubmittedPageSize ROWS ONLY
    `;

    // Bind inputs helper function
    const bindInputs = (req, statusList, alias) => {
      statusList.forEach((s, i) => req.input(`status${alias}${i}`, s));
      req.input('search', search || '');
      if (cpId) req.input('cpId', cpId);
      if (startDate) req.input('startDate', startDate);
      if (endDate) req.input('endDate', endDate);
    };

    // Approved queries
    const approvedCountReq = pool.request();
    bindInputs(approvedCountReq, approvedStatuses, 'A');
    const approvedCount = await approvedCountReq.query(approvedCountQuery);

    const approvedDataReq = pool.request();
    bindInputs(approvedDataReq, approvedStatuses, 'A');
    approvedDataReq.input('approvedOffset', approvedOffset);
    approvedDataReq.input('approvedPageSize', approvedPageSize);
    const approvedData = await approvedDataReq.query(approvedDataQuery);

    // Not Approved queries
    const notApprovedCountReq = pool.request();
    bindInputs(notApprovedCountReq, notApprovedStatuses, 'N');
    const notApprovedCount = await notApprovedCountReq.query(notApprovedCountQuery);

    const notApprovedDataReq = pool.request();
    bindInputs(notApprovedDataReq, notApprovedStatuses, 'N');
    notApprovedDataReq.input('notApprovedOffset', notApprovedOffset);
    notApprovedDataReq.input('notApprovedPageSize', notApprovedPageSize);
    const notApprovedData = await notApprovedDataReq.query(notApprovedDataQuery);

    // Resubmitted queries
    const resubmittedCountReq = pool.request();
    bindInputs(resubmittedCountReq, resubmittedStatuses, 'R');
    const resubmittedCount = await resubmittedCountReq.query(resubmittedCountQuery);

    const resubmittedDataReq = pool.request();
    bindInputs(resubmittedDataReq, resubmittedStatuses, 'R');
    resubmittedDataReq.input('resubmittedOffset', resubmittedOffset);
    resubmittedDataReq.input('resubmittedPageSize', resubmittedPageSize);
    const resubmittedData = await resubmittedDataReq.query(resubmittedDataQuery);

    // Respond with all three tabs
    res.status(200).json({
      approvedFos: approvedData.recordset,
      approvedTotalRecords: approvedCount.recordset[0].totalCount,
      approvedTotalPages: Math.ceil(approvedCount.recordset[0].totalCount / approvedPageSize),

      notApprovedFos: notApprovedData.recordset,
      notApprovedTotalRecords: notApprovedCount.recordset[0].totalCount,
      notApprovedTotalPages: Math.ceil(
        notApprovedCount.recordset[0].totalCount / notApprovedPageSize
      ),

      resubmittedFos: resubmittedData.recordset,
      resubmittedTotalRecords: resubmittedCount.recordset[0].totalCount,
      resubmittedTotalPages: Math.ceil(
        resubmittedCount.recordset[0].totalCount / resubmittedPageSize
      ),
    });
  } catch (error) {
    console.error('(fos) [getAllFos] Error:', error);
    res.status(500).json({ message: 'Error fetching FOS data', error });
  }
};

// export const getAllFosBankDetails = async (req, res) => {
//   const {
//     search = '',
//     statusFilterActivePage = 1,
//     statusFilterActivePageSize = 10,
//     statusFilterInactivePage = 1,
//     statusFilterInactivePageSize = 10,
//     fosUserId,
//   } = req.body;

//   try {
//     const pool = await connectToFosDatabase();

//     const activeOffset = (statusFilterActivePage - 1) * statusFilterActivePageSize;
//     const inactiveOffset = (statusFilterInactivePage - 1) * statusFilterInactivePageSize;

//     // ✅ FIXED: Properly closed search block, removed mobile, added fos_user_id cast
//     const searchCondition = `
//       (@search = '' OR
//         bank_name LIKE '%' + @search + '%' OR
//         account_number LIKE '%' + @search + '%' OR
//         IFSC_code LIKE '%' + @search + '%' OR
//         branch_name LIKE '%' + @search + '%' OR
//         upi_id LIKE '%' + @search + '%' OR
//         bank_account_holder_name LIKE '%' + @search + '%' OR
//         CAST(fos_user_id AS VARCHAR) LIKE '%' + @search + '%'
//       )
//     `;

//     const baseSelect = `
//       SELECT
//         id, fos_sales_app_id, bank_name, account_number, IFSC_code,
//         branch_name, upi_id, status, bank_account_holder_name, fos_user_id
//       FROM fos_bank_details
//       WHERE ${searchCondition}
//     `;

//     const baseCount = `
//       SELECT COUNT(*) AS totalCount
//       FROM fos_bank_details
//       WHERE ${searchCondition}
//     `;

//     const buildFilters = (statusList, alias) => {
//       const statusFilter = ` AND status IN (${statusList.map((_, i) => `@status${alias}${i}`).join(', ')})`;
//       const fosUserFilter = fosUserId ? ` AND fos_user_id = @fosUserId` : '';
//       return statusFilter + fosUserFilter;
//     };

//     const activeStatuses = ['active'];
//     const inactiveStatuses = ['inactive', 'rejected'];

//     const activeCountQuery = baseCount + buildFilters(activeStatuses, 'A');
//     const activeDataQuery =
//       baseSelect +
//       buildFilters(activeStatuses, 'A') +
//       `
//       ORDER BY id DESC
//       OFFSET @activeOffset ROWS FETCH NEXT @statusFilterActivePageSize ROWS ONLY
//     `;

//     const inactiveCountQuery = baseCount + buildFilters(inactiveStatuses, 'I');
//     const inactiveDataQuery =
//       baseSelect +
//       buildFilters(inactiveStatuses, 'I') +
//       `
//       ORDER BY id DESC
//       OFFSET @inactiveOffset ROWS FETCH NEXT @statusFilterInactivePageSize ROWS ONLY
//     `;

//     const bindInputs = (request, statusList, alias) => {
//       statusList.forEach((s, i) => request.input(`status${alias}${i}`, s));
//       request.input('search', search || '');
//       if (fosUserId) request.input('fosUserId', fosUserId);
//     };

//     // === Active Data ===
//     const activeCountReq = pool.request();
//     bindInputs(activeCountReq, activeStatuses, 'A');
//     const activeCount = await activeCountReq.query(activeCountQuery);

//     const activeDataReq = pool.request();
//     bindInputs(activeDataReq, activeStatuses, 'A');
//     activeDataReq.input('activeOffset', activeOffset);
//     activeDataReq.input('statusFilterActivePageSize', statusFilterActivePageSize);
//     const activeData = await activeDataReq.query(activeDataQuery);

//     // === Inactive/Rejected Data ===
//     const inactiveCountReq = pool.request();
//     bindInputs(inactiveCountReq, inactiveStatuses, 'I');
//     const inactiveCount = await inactiveCountReq.query(inactiveCountQuery);

//     const inactiveDataReq = pool.request();
//     bindInputs(inactiveDataReq, inactiveStatuses, 'I');
//     inactiveDataReq.input('inactiveOffset', inactiveOffset);
//     inactiveDataReq.input('statusFilterInactivePageSize', statusFilterInactivePageSize);
//     const inactiveData = await inactiveDataReq.query(inactiveDataQuery);

//     // === Final Response ===
//     res.status(200).json({
//       activeBankDetails: activeData.recordset,
//       activeTotalRecords: activeCount.recordset[0].totalCount,
//       activeTotalPages: Math.ceil(activeCount.recordset[0].totalCount / statusFilterActivePageSize),
//       inactiveBankDetails: inactiveData.recordset,
//       inactiveTotalRecords: inactiveCount.recordset[0].totalCount,
//       inactiveTotalPages: Math.ceil(
//         inactiveCount.recordset[0].totalCount / statusFilterInactivePageSize
//       ),
//     });
//   } catch (error) {
//     console.error('[getAllFosBankDetails] Error:', error);
//     res.status(500).json({
//       message: 'Error fetching bank details',
//       error: error.message || error,
//     });
//   }
// };

export const getFosDetailsById = async (req, res) => {
  const { fosId } = req.params;

  if (!fosId) {
    return res.status(400).json({ msg: 'FOS ID is required' });
  }

  const fosIdInt = parseInt(fosId, 10);
  if (isNaN(fosIdInt)) {
    return res.status(400).json({ msg: 'FOS ID must be a valid integer' });
  }

  try {
    const pool = await connectToFosDatabase();

    // Check that connection is working with a simple test query before main query
    // Uncomment to debug
    // const test = await pool.request().query('SELECT 1');
    // console.log('DB connection test:', test);

    const result = await pool
      .request()
      .input('fos_id', sql.Int, fosIdInt)
      .query(`SELECT * FROM fos WHERE id = @fos_id`);

    if (result.recordset.length === 0) {
      return res.status(404).json({ msg: 'FOS not found' });
    }

    res.status(200).json({ fos: result.recordset[0] });
  } catch (err) {
    console.error('(fos) Error fetching FOS details:', err);

    // Log err.message and stack for full diagnostics
    console.error(err.message);
    console.error(err.stack);

    res.status(500).json({ msg: 'Internal server error' });
  }
};

export const getFosBankDetailsById = async (req, res) => {
  const { fosId } = req.params;

  if (!fosId) {
    return res.status(400).json({ msg: 'FOS ID is required' });
  }
  const fosIdInt = parseInt(fosId, 10);
  if (isNaN(fosIdInt)) {
    return res.status(400).json({ msg: 'FOS ID must be a valid integer' });
  }

  try {
    const pool = await connectToFosDatabase();

    const result = await pool
      .request()
      .input('fos_id', sql.Int, fosIdInt)
      .query(`SELECT * FROM fos_bank_details WHERE fos_user_id = @fos_user_id`);

    if (result.recordset.length === 0) {
      return res.status(404).json({ msg: 'Bank details not found for FOS' });
    }

    res.status(200).json({ fosBankDetails: result.recordset });
  } catch (err) {
    console.error('(fos) Error fetching FOS bank details:', err);
    res.status(500).json({ msg: 'Internal server error' });
  }
};

export const getFosLeadsById = async (req, res) => {
  const { fosId } = req.params;

  if (!fosId) {
    return res.status(400).json({ msg: 'FOS ID is required' });
  }

  try {
    const pool = await connectToFosDatabase();

    const result = await pool
      .request()
      .input('fos_user_id', sql.Int, fosId)
      .query(`SELECT * FROM fos_leads WHERE fos_user_id = @fos_user_id`);

    if (result.recordset.length === 0) {
      return res.status(404).json({ msg: 'No leads found for FOS' });
    }

    res.status(200).json({ fosLeads: result.recordset });
  } catch (err) {
    console.error('(fos) Error fetching FOS leads:', err);
    res.status(500).json({ msg: 'Internal server error' });
  }
};

export const getAllLeads = async (req, res) => {
  const {
    search = '',
    status = '',
    startDate = '',
    endDate = '',
    page = '1',
    pageSize = '10',
  } = req.query;

  try {
    const pool = await connectToFosDatabase();

    // Validate and parse pagination params
    const pageNumber = Math.max(parseInt(page, 10) || 1, 1);
    const size = Math.max(parseInt(pageSize, 10) || 10, 1);
    const offset = (pageNumber - 1) * size;

    // Base query and request for parameter binding
    let baseQuery = `FROM fos_leads WHERE 1=1`;
    const request = pool.request();

    if (search) {
      baseQuery += ` AND (name LIKE @search OR mobile LIKE @search OR email LIKE @search)`;
      request.input('search', sql.NVarChar, `%${search}%`);
    }
    if (status) {
      if (status === 'Unknown') {
        baseQuery += ` AND status IS NULL`;
      } else {
        baseQuery += ` AND status = @status`;
        request.input('status', sql.NVarChar, status);
      }
    }

    if (startDate) {
      baseQuery += ` AND created_at >= @startDate`;
      request.input('startDate', sql.DateTime, new Date(startDate));
    }
    if (endDate) {
      // Exclusive end date: filter with created_at < start of next day
      const endDateObj = new Date(endDate);
      const exclusiveEndDate = new Date(endDateObj);
      exclusiveEndDate.setDate(endDateObj.getDate() + 1);
      exclusiveEndDate.setHours(0, 0, 0, 0);

      baseQuery += ` AND created_at < @endDate`;
      request.input('endDate', sql.DateTime, exclusiveEndDate);
    }

    // Count total matching records for pagination
    const countQuery = `SELECT COUNT(*) AS totalCount ${baseQuery}`;
    const countResult = await request.query(countQuery);
    const totalCount = countResult.recordset[0]?.totalCount || 0;

    // Query paginated data
    const dataQuery = `
      SELECT *
      ${baseQuery}
      ORDER BY created_at DESC
      OFFSET @offset ROWS
      FETCH NEXT @pageSize ROWS ONLY
    `;
    request.input('offset', sql.Int, offset);
    request.input('pageSize', sql.Int, size);

    const leadsResult = await request.query(dataQuery);

    res.status(200).json({
      success: true,
      count: leadsResult.recordset.length,
      totalCount,
      page: pageNumber,
      pageSize: size,
      leads: leadsResult.recordset,
    });
  } catch (err) {
    console.error('(fos) Error fetching leads:', err);
    res.status(500).json({ success: false, message: 'Internal server error' });
  }
};

export const getLeadAllotmentsByFosLeadId = async (req, res) => {
  const { fosLeadId } = req.params;

  if (!fosLeadId) {
    return res.status(400).json({ success: false, message: 'fosLeadId parameter is required.' });
  }

  try {
    const pool = await connectToFosDatabase();

    const result = await pool.request().input('fos_lead_id', sql.Int, fosLeadId).query(`
        SELECT *
        FROM fos_lead_allotments
        WHERE fos_lead_id = @fos_lead_id
        ORDER BY date_created DESC
      `);

    if (result.recordset.length === 0) {
      return res
        .status(404)
        .json({ success: false, message: 'No lead allotments found for this FOS lead.' });
    }

    return res.status(200).json({
      success: true,
      count: result.recordset.length,
      leadAllotments: result.recordset,
    });
  } catch (error) {
    console.error('(fos) Error fetching lead allotments:', error);
    return res.status(500).json({ success: false, message: 'Internal server error' });
  }
};

export const getAllQueries = async (req, res) => {
  const { search = '', status = '' } = req.query;

  try {
    const pool = await connectToFosDatabase();

    // Build filter dynamically based on presence of search and status
    let filterQuery = '';
    if (search) {
      filterQuery += ` AND (first_name LIKE @search OR last_name LIKE @search OR mobile LIKE @search OR email LIKE @search OR [query] LIKE @search)`;
    }
    if (status) {
      filterQuery += `AND status = @status`;
    }

    const result = await pool
      .request()
      .input('search', sql.NVarChar, `%${search}%`)
      .input('status', sql.NVarChar, status).query(`
        SELECT *
        FROM fos_queries
        WHERE 1=1 ${filterQuery}
        ORDER BY Created_at DESC
      `);

    res.status(200).json({
      success: true,
      count: result.recordset.length,
      queries: result.recordset,
    });
  } catch (err) {
    console.error('(fos) Error fetching queries:', err);
    res.status(500).json({ success: false, message: 'Internal server error' });
  }
};

export const getFosCount = async (req, res) => {
  try {
    const pool = await connectToFosDatabase();
    const result = await pool.request().query(`SELECT COUNT(*) AS count FROM fos`);
    res.status(200).json({ count: result.recordset[0].count });
  } catch (err) {
    console.error('(fos) [getFosCount] Error:', err);
    res.status(500).json({ message: 'Error getting FOS count' });
  }
};

export const getLeadsCount = async (req, res) => {
  try {
    const pool = await connectToFosDatabase();
    const result = await pool.request().query(`SELECT COUNT(*) AS count FROM fos_leads`);
    res.status(200).json({ count: result.recordset[0].count });
  } catch (err) {
    console.error('(fos) [getLeadsCount] Error:', err);
    res.status(500).json({ message: 'Error getting leads count' });
  }
};
export const getAllotmentsCount = async (req, res) => {
  try {
    const pool = await connectToFosDatabase();
    const result = await pool
      .request()
      .query(`SELECT COUNT(*) AS count FROM fos_lead_allotments where status='Agreement Done'`);
    res.status(200).json({ count: result.recordset[0].count });
  } catch (err) {
    console.error('(fos) [getLeadAllotmentsCount] Error:', err);
    res.status(500).json({ message: 'Error getting leads count' });
  }
};

export const getQueriesCount = async (req, res) => {
  try {
    const pool = await connectToFosDatabase();
    const result = await pool.request().query(`SELECT COUNT(*) AS count FROM fos_queries`);
    res.status(200).json({ count: result.recordset[0].count });
  } catch (err) {
    console.error('(fos) [getQueriesCount] Error:', err);
    res.status(500).json({ message: 'Error getting queries count' });
  }
};

export const getFosBankDetailsCount = async (req, res) => {
  try {
    const pool = await connectToFosDatabase();
    const result = await pool
      .request()
      .query(`SELECT COUNT(*) AS count FROM fos_transaction_audit_logs`);
    res.status(200).json({ count: result.recordset[0].count });
  } catch (err) {
    console.error('(fos) [getFosBankDetailsCount] Error:', err);
    res.status(500).json({ message: 'Error getting FOS bank details count' });
  }
};

export const getAdhaarPanStatusCount = async (req, res) => {
  try {
    const pool = await connectToFosDatabase();
    const result = await pool
      .request()
      .query(`SELECT COUNT(*) AS count FROM fos_pan_aadhaar_link_status`);
    res.status(200).json({ count: result.recordset[0].count });
  } catch (err) {
    console.error('(fos) [getAdhaarPanStatusCount ] Error:', err);
    res.status(500).json({ message: 'Error getting Adhaar Pan Status  count' });
  }
};

export const getLeadRewardConfigCount = async (req, res) => {
  try {
    const pool = await connectToFosDatabase();
    const result = await pool
      .request()
      .query(`SELECT COUNT(*) AS count FROM fos_lead_reward_config`);
    res.status(200).json({ count: result.recordset[0].count });
  } catch (error) {
    console.error('(fos) [getLeadRewardConfigCount] Error:', error);
    res.status(500).json({ message: 'Error fetching Lead Reward Config count', error });
  }
};

export const getFosQueryById = async (req, res) => {
  const queryId = req.body.id;

  if (!queryId) {
    console.error('(fos) Query ID is required');
    return res.status(400).json({ msg: 'Query ID is required' });
  }

  try {
    const pool = await connectToFosDatabase();
    const result = await pool.request().input('query_id', queryId).query(`
        SELECT * FROM [fos_queries]
        WHERE id = @query_id
      `);

    const queryData = result.recordset[0];

    if (!queryData) {
      console.warn(`(fos) FOS Query not found for ID ${queryId}`);
      return res.status(404).json({ msg: 'FOS Query not found' });
    }

    return res.status(200).json({
      msg: 'FOS Query fetched successfully',
      data: queryData,
    });
  } catch (err) {
    console.error('(fos) Error fetching FOS query by ID:', err);
    return res.status(500).json({ msg: 'Internal Server Error' });
  }
};

// export const getFosDetailsForQuery = async (req, res) => {
//   try {
//     const { project, wing, unit } = req.body;

//     if (!project || !wing || !unit) {
//       return res.status(400).json({ message: 'Missing required fields: project, wing, unit' });
//     }

//     const pool = await connectToFosDatabase();

//     const query = `
//       SELECT
//         ISNULL(CAST(b.[project] AS varchar), 'NA') AS project,
//         ISNULL(CAST(b.[wing] AS varchar), 'NA') AS wing,
//         ISNULL(CAST(b.[unit] AS varchar), 'NA') AS unit,
//         ISNULL(CAST(b.[first_name] AS varchar), 'NA') AS name,
//         ISNULL(CAST(b.[email] AS varchar), 'NA') AS email,
//         ISNULL(CAST(b.[mobile] AS varchar), 'NA') AS mobile
//       FROM
//         [fos_queries] b
//       WHERE
//         b.project = @project AND
//         b.wing = @wing AND
//         b.unit = @unit
//     `;

//     const result = await pool
//       .request()
//       .input('project', project)
//       .input('wing', wing)
//       .input('unit', unit)
//       .query(query);

//     if (result.recordset.length > 0) {
//       res.status(200).json(result.recordset);
//     } else {
//       res.status(404).json({ message: 'No matching inventory data found for this query' });
//     }
//   } catch (error) {
//     console.error('Error in fetching FOS query details:', error.message);
//     res.status(500).json({ message: 'Internal server error' });
//   }
// };

export const updateFosPaymentQueryStatus = async (req, res) => {
  const { newStatus, queryId } = req.body;

  if (!queryId || !newStatus) {
    return res.status(400).json({ message: 'Missing required fields: id and newStatus' });
  }

  try {
    const pool = await connectToFosDatabase();

    console.log('(fos) Updating query status with:', { queryId, newStatus });

    const updateResult = await pool
      .request()
      .input('newStatus', sql.VarChar, newStatus)
      .input('queryId', sql.Int, queryId).query(`
    UPDATE fos_queries
    SET status = @newStatus
    WHERE id = @queryId;
  `);

    console.log('(fos) Update Result:', updateResult);

    return res.status(200).json({
      message: 'FOS payment query status updated successfully',
      result: updateResult,
    });
  } catch (error) {
    console.error('(fos) Error updating FOS payment query status:', error);
    return res.status(500).json({
      message: 'Failed to update FOS query status',
      error: error.message,
    });
  }
};

// export const getFosDistinctProjects = async (req, res) => {
//   try {
//     const pool = await connectToFosDatabase();
//     const result = await pool.request().query(`
//       SELECT DISTINCT project FROM fos_queries WHERE project IS NOT NULL
//     `);
//     const projects = result.recordset.map((r) => r.project);
//     res.status(200).json(projects);
//   } catch (err) {
//     console.error('Error fetching distinct projects:', err);
//     res.status(500).json({ error: 'Failed to fetch projects' });
//   }
// };

// export const getFosWingsByProject = async (req, res) => {
//   const { project } = req.body;

//   if (!project) {
//     return res.status(400).json({ error: 'Project is required' });
//   }

//   try {
//     const pool = await connectToFosDatabase();
//     const result = await pool.request().input('project', sql.VarChar, project).query(`
//         SELECT DISTINCT wing FROM fos_queries WHERE project = @project AND wing IS NOT NULL
//       `);
//     const wings = result.recordset.map((r) => r.wing);
//     res.status(200).json(wings);
//   } catch (err) {
//     console.error('Error fetching wings:', err);
//     res.status(500).json({ error: 'Failed to fetch wings' });
//   }
// };

// export const getFosUnitsByWing = async (req, res) => {
//   const { project, wing } = req.body;

//   if (!project || !wing) {
//     return res.status(400).json({ error: 'Project and Wing are required' });
//   }

//   try {
//     const pool = await connectToFosDatabase();
//     const result = await pool
//       .request()
//       .input('project', sql.VarChar, project)
//       .input('wing', sql.VarChar, wing).query(`
//         SELECT DISTINCT unit AS unit_no FROM fos_queries WHERE project = @project AND wing = @wing AND unit IS NOT NULL
//       `);
//     res.status(200).json(result.recordset); // Returns array of { unit_no: '...' }
//   } catch (err) {
//     console.error('Error fetching units:', err);
//     res.status(500).json({ error: 'Failed to fetch units' });
//   }
// };

export const getFosBankDetails = async (req, res) => {
  try {
    const pool = await connectToFosDatabase();

    const { search = '', page = 1, pageSize = 10 } = req.body;
    const offset = (page - 1) * pageSize;

    const query = `
      SELECT
        [log_id],
        [fos_user_id],
        [user_name],
        [bank_upi_user_name],
        [request_type],
        [request_details],
        [verification_status],
        [attempt_count],
        [created_at],
        [updated_at]
      FROM [fos_transaction_audit_logs]
      WHERE verification_status = 'FAIL'
        AND (user_name LIKE @search OR fos_user_id LIKE @search OR bank_upi_user_name LIKE @search)
      ORDER BY created_at DESC
      OFFSET @offset ROWS FETCH NEXT @pageSize ROWS ONLY
    `;

    const result = await pool
      .request()
      .input('search', `%${search}%`)
      .input('offset', offset)
      .input('pageSize', pageSize)
      .query(query);

    // Counting total matching records from the same table for consistency
    const countQuery = `
      SELECT COUNT(*) AS totalRecords
      FROM [fos_transaction_audit_logs]
      WHERE verification_status = 'FAIL'
        AND (user_name LIKE @search OR fos_user_id LIKE @search OR bank_upi_user_name LIKE @search)
    `;

    const countResult = await pool.request().input('search', `%${search}%`).query(countQuery);

    const totalRecords = countResult.recordset[0].totalRecords;

    return res.status(200).json({
      success: true,
      data: result.recordset,
      totalRecords,
      totalPages: Math.ceil(totalRecords / pageSize),
    });
  } catch (error) {
    console.error('(fos) Error fetching FOS bank details:', error);
    return res.status(500).json({
      success: false,
      message: 'Error fetching FOS bank details',
      error: error.message || error,
    });
  }
};

export const getFosAllotments = async (req, res) => {
  try {
    const pool = await connectToFosDatabase();

    const transaction = pool;
    const inventoryTable =
      process.env.NODE_ENV === 'production'
        ? 'RefferalAndLoyalty.dbo.Inventory'
        : 'RefferalAndLoyaltyNewOne.dbo.Inventory';
    const { search = '', page = 1, pageSize = 10 } = req.body;
    const offset = (page - 1) * pageSize;

    const query = `
      SELECT
        fla.id,
        fla.fos_lead_id,
        fla.sales_app_lead_id,
        fla.fos_sales_app_id,
        fla.allotmentId,
        fla.status,
        fla.total,
        fla.unitNo,
        fla.wingName,
        fla.projectName,
        fla.farvisionUnitId,
        fla.date_created,
        fla.date_modified,
        fla.sales_app_project_id,
        fla.farvisionBuId,
        fla.booking_id,
        fla.fos_user_id,
        fla.farvision_check_datetime,
        fl.name AS lead_name,
        fl.email AS lead_email,
        fl.mobile AS lead_mobile,

        f.name AS fosname,
            rnl_Inv.Level4 AS unitType

      FROM fos_lead_allotments fla
      LEFT JOIN fos_leads fl ON fla.fos_lead_id = fl.id
      LEFT JOIN fos f ON fla.fos_user_id = f.id
       LEFT JOIN ${inventoryTable} rnl_Inv ON fla.farvisionUnitId=rnl_Inv.UnitId

      WHERE  LOWER(f.approval_status) = 'approved' AND 
      fla.status = 'Agreement Done' AND fla.credit_count < 1 AND fla.booking_id IS NOT NULL AND fla.fos_farvision_check = 1 AND fla.farvision_agreement_date < '2026-04-01' AND fla.fos_sales_app_id <> '7ac4a3e4-1dfd-40b5-87b4-b15216594019' AND
        NOT EXISTS (
          SELECT 1
          FROM fos_points_history fph
          WHERE fph.lead_allotment_relation_id = fla.id
        )
          AND NOT EXISTS (
    SELECT 1
    FROM blacklisted_fos bf
    WHERE bf.fos_user_id = fla.fos_user_id
      AND bf.is_blacklisted = 1
  )
 AND (
          fl.name LIKE @search OR
          fl.email LIKE @search OR
          fl.mobile LIKE @search OR
          f.name LIKE @search OR
          fla.allotmentId LIKE @search OR
          fla.wingName LIKE @search OR 
          fla.projectName LIKE @search OR
          fla.unitNo LIKE @search OR
          fla.status LIKE @search OR
          fla.farvision_check_datetime LIKE @search OR
          CAST(fla.fos_user_id AS NVARCHAR) LIKE @search
        )

      ORDER BY fla.date_created DESC
      OFFSET @offset ROWS FETCH NEXT @pageSize ROWS ONLY
    `;

    const result = await pool
      .request()
      .input('search', `%${search}%`)
      .input('offset', offset)
      .input('pageSize', pageSize)
      .query(query);

    const allotments = result.recordset;

    // Add reward amount to each allotment
    const allotmentsWithReward = await Promise.all(
      allotments.map(async (item) => {
        const rewardAmount = await getRewardAmountByFarvisionUnitId(
          item.farvisionUnitId,
          transaction
        );
        return {
          ...item,
          reward_amount: rewardAmount, // append reward amount
        };
      })
    );

    // Count query
    const countQuery = `
      SELECT COUNT(*) AS totalRecords
      FROM fos_lead_allotments fla
      LEFT JOIN fos_leads fl ON fla.fos_lead_id = fl.id
      LEFT JOIN fos f ON fla.fos_user_id = f.id

      WHERE LOWER(f.approval_status) = 'approved' AND fla.fos_sales_app_id <> '7ac4a3e4-1dfd-40b5-87b4-b15216594019' AND
       fla.status = 'Agreement Done' AND fla.credit_count < 1 AND fla.booking_id IS NOT NULL AND fla.fos_farvision_check = 1 AND fla.farvision_agreement_date < '2026-04-01' AND
        NOT EXISTS (
          SELECT 1
          FROM fos_points_history fph
          WHERE fph.lead_allotment_relation_id = fla.id
        ) 
           AND NOT EXISTS (
    SELECT 1
    FROM blacklisted_fos bf
    WHERE bf.fos_user_id = fla.fos_user_id
      AND bf.is_blacklisted = 1
  )
 AND  (
          fl.name LIKE @search OR
          fl.email LIKE @search OR
          fl.mobile LIKE @search OR
          f.name LIKE @search OR
          fla.allotmentId LIKE @search OR
          fla.wingName LIKE @search OR 
          fla.projectName LIKE @search OR
          fla.unitNo LIKE @search OR
          fla.status LIKE @search OR
          fla.farvision_check_datetime LIKE @search OR
          CAST(fla.fos_user_id AS NVARCHAR) LIKE @search
        )
    `;

    const countResult = await pool.request().input('search', `%${search}%`).query(countQuery);
    const totalRecords = countResult.recordset[0].totalRecords;

    return res.status(200).json({
      success: true,
      data: allotmentsWithReward,
      totalRecords,
      totalPages: Math.ceil(totalRecords / pageSize),
    });
  } catch (error) {
    console.error('(fos) Error fetching FOS lead allotments:', error);
    return res.status(500).json({
      success: false,
      message: 'Error fetching FOS lead allotments',
      error: error.message || error,
    });
  }
};

export const getFosAllotmentsApproved = async (req, res) => {
  try {
    const pool = await connectToFosDatabase();
    const inventoryTable =
      process.env.NODE_ENV === 'production'
        ? 'RefferalAndLoyalty.dbo.Inventory'
        : 'RefferalAndLoyaltyNewOne.dbo.Inventory';
    const { search = '', page = 1, pageSize = 10 } = req.body;
    const offset = (page - 1) * pageSize;

    const query = `
      SELECT
        fla.id,
        fla.fos_lead_id,
        fla.sales_app_lead_id,
        fla.fos_sales_app_id,
        fla.allotmentId,
        fla.status,
        fla.total,
        fla.unitNo,
        fla.wingName,
        fla.projectName,
        fla.farvisionUnitId,
        fla.date_created,
        fla.date_modified,
        fla.sales_app_project_id,
        fla.farvisionBuId,
        fla.booking_id,
        fla.fos_user_id,
        fla.last_credit_at,
        fl.name  AS lead_name,
        fl.email AS lead_email,
        fl.mobile AS lead_mobile,

        f.name   AS fosname,

        ISNULL(SUM(fph.points), 0) AS reward_amount,
        rnl_Inv.Level4 AS unitType
      FROM fos_lead_allotments fla
      LEFT JOIN fos_leads fl
        ON fla.fos_lead_id = fl.id
      LEFT JOIN ${inventoryTable} rnl_Inv
        ON fla.farvisionUnitId = rnl_Inv.UnitId
      LEFT JOIN fos f
        ON fla.fos_user_id = f.id
      LEFT JOIN fos_points_history fph
        ON fph.lead_allotment_relation_id = fla.id
      WHERE
        fla.status = 'Agreement Done'  and fph.type='credit'
        AND (
          fl.name LIKE @search OR
          fl.email LIKE @search OR
          fl.mobile LIKE @search OR
          f.name LIKE @search OR
          fla.allotmentId LIKE @search OR
          fla.wingName LIKE @search OR
          fla.projectName LIKE @search OR
          fla.unitNo LIKE @search OR
          fla.status LIKE @search OR
          fla.last_credit_at LIKE @search OR
          CAST(fla.fos_user_id AS NVARCHAR(50)) LIKE @search
        )
      GROUP BY
        fla.id,
        fla.fos_lead_id,
        fla.sales_app_lead_id,
        fla.fos_sales_app_id,
        fla.allotmentId,
        fla.status,
        fla.total,
        fla.unitNo,
        fla.wingName,
        fla.projectName,
        fla.farvisionUnitId,
        fla.date_created,
        fla.date_modified,
        fla.sales_app_project_id,
        fla.farvisionBuId,
        fla.booking_id,
        fla.fos_user_id,
        fla.last_credit_at,
        fl.name,
        fl.email,
        fl.mobile,
        f.name,
        rnl_Inv.Level4
      HAVING ISNULL(SUM(fph.points), 0) > 0
      ORDER BY fla.date_created DESC
      OFFSET @offset ROWS FETCH NEXT @pageSize ROWS ONLY;
    `;

    const result = await pool
      .request()
      .input('search', `%${search}%`)
      .input('offset', offset)
      .input('pageSize', pageSize)
      .query(query);

    // Count with same filters/joins, using HAVING to match the main query
    const countQuery = `
      SELECT COUNT(*) AS totalRecords
      FROM (
        SELECT fla.id
        FROM fos_lead_allotments fla
        LEFT JOIN fos_leads fl
          ON fla.fos_lead_id = fl.id
        LEFT JOIN ${inventoryTable} rnl_Inv
          ON fla.farvisionUnitId = rnl_Inv.UnitId
        LEFT JOIN fos f
          ON fla.fos_user_id = f.id
        LEFT JOIN fos_points_history fph
          ON fph.lead_allotment_relation_id = fla.id
        WHERE
          fla.status = 'Agreement Done'
          AND (
            fl.name LIKE @search OR
            fl.email LIKE @search OR
            fl.mobile LIKE @search OR
            f.name LIKE @search OR
            fla.allotmentId LIKE @search OR
            fla.wingName LIKE @search OR
            fla.projectName LIKE @search OR
            fla.unitNo LIKE @search OR
            fla.status LIKE @search OR
            fla.last_credit_at LIKE @search OR
            CAST(fla.fos_user_id AS NVARCHAR(50)) LIKE @search
          )
        GROUP BY
          fla.id
        HAVING ISNULL(SUM(fph.points), 0) > 0
      ) x;
    `;

    const countResult = await pool.request().input('search', `%${search}%`).query(countQuery);

    const totalRecords = countResult.recordset[0].totalRecords;

    return res.status(200).json({
      success: true,
      data: result.recordset,
      totalRecords,
      totalPages: Math.ceil(totalRecords / pageSize),
    });
  } catch (error) {
    console.error('(fos) Error fetching FOS lead allotments:', error);
    return res.status(500).json({
      success: false,
      message: 'Error fetching FOS lead allotments',
      error: error.message || error,
    });
  }
};

export const getPanAadhaarLinkStatus = async (req, res) => {
  try {
    const pool = await connectToFosDatabase();

    const result = await pool.request().query(`
        SELECT TOP (1000) [id],
                         [fos_user_id],
                         [fos_name],
                         [fos_pan],
                         [is_pan_adhaar_linked],
                         [tds],
                         [is_pan_valid]
        FROM [fos_pan_aadhaar_link_status]
      `);

    res.status(200).json({ data: result.recordset });
  } catch (err) {
    console.error('(fos) Error fetching PAN-Aadhaar link status:', err);
    res.status(500).json({ msg: 'Internal server error' });
  }
};

export const getFosLeadStatuses = async (req, res) => {
  try {
    const pool = await connectToFosDatabase();
    const result = await pool
      .request()
      .query(`SELECT DISTINCT status FROM fos_leads WHERE status IS NOT NULL AND status != ''`);

    const statuses = result.recordset.map((row) => row.status.trim());
    res.status(200).json({ success: true, statuses });
  } catch (error) {
    console.error('(fos) [getFosLeadStatuses] Error:', error);
    res.status(500).json({ success: false, message: 'Error fetching lead statuses' });
  }
};

// Get FOS Existing Bank Details By FOS User ID
export const getFosExistingBankDetailsByFosUserId = async (req, res) => {
  try {
    const { fos_user_id } = req.body;

    if (!fos_user_id) {
      return res.status(400).json({
        success: false,
        message: 'fos_user_id is required.',
      });
    }

    if (isNaN(fos_user_id)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid fos_user_id. It must be a number.',
      });
    }

    const pool = await connectToFosDatabase();

    const request = pool.request().input('fos_user_id', fos_user_id);

    // 1️⃣ Get bank verification details
    const bankResult = await request.query(`
    SELECT [id], [fos_user_id], [fos_bank_name], [fos_bank_proof_image],
           [rm_id], [rm_name], [created_at]
    FROM [fos_bank_verification]
    WHERE fos_user_id = @fos_user_id
  `);

    // 2️⃣ Get extra details from another table (e.g., fos table)
    const fosResult = await request.query(`
    SELECT [id], [name], [email], [fos_sales_app_display_id] as FOSDisplayId
    FROM [fos]
    WHERE id = @fos_user_id
  `);

    let fosDetails = fosResult.recordset?.[0] || null;

    if (fosDetails) {
      fosDetails.FOSDisplayId = `FOSID${fosDetails.FOSDisplayId}`; // ✅ Add prefix here
    }

    // 3️⃣ Combine the results
    const responseData = {
      bankDetails: bankResult.recordset,
      fosDetails: fosResult.recordset?.[0] || null,
    };

    // 4️⃣ Return with success message (always 200 OK)
    return res.status(200).json({
      success: true,
      message:
        bankResult.recordset.length > 0
          ? 'Existing FOS user bank details fetched successfully.'
          : 'No bank details found, but FOS details returned successfully.',
      data: responseData,
    });
  } catch (error) {
    console.error('(fos) ❌ Error fetching existing bank details:', error);

    //  Error handling
    return res.status(500).json({
      success: false,
      message: 'An error occurred while fetching FOS bank details.',
      error: error.message, // optional, omit in production if sensitive
    });
  }
};

// Save FOS Proof of Name Bank
export const saveFosProofOfNameBank = async (req, res) => {
  console.log('(fos) 📩 API called: saveFosProofOfNameBank', req.body);

  try {
    const { fos_user_id, newBankName, imageName, rm_id, rm_name } = req.body;

    if (!fos_user_id || !newBankName || !imageName || !rm_id || !rm_name) {
      return res.status(400).json({
        success: false,
        message:
          'Missing required fields. Please provide fos_user_id, newBankName, imageName, rm_id, and rm_name.',
      });
    }

    if (isNaN(fos_user_id) || isNaN(rm_id)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid input. fos_user_id and rm_id must be numeric values.',
      });
    }

    if (
      typeof newBankName !== 'string' ||
      typeof imageName !== 'string' ||
      typeof rm_name !== 'string'
    ) {
      return res.status(400).json({
        success: false,
        message: 'Invalid input type. newBankName, imageName, and rm_name must be strings.',
      });
    }

    const pool = await connectToFosDatabase();

    const insertQuery = `
      INSERT INTO [fos_bank_verification]
      (fos_user_id, fos_bank_name, fos_bank_proof_image, rm_id, rm_name, created_at)
      VALUES (@fos_user_id, @fos_bank_name, @fos_bank_proof_image, @rm_id, @rm_name, GETDATE());
    `;

    const result = await pool
      .request()
      .input('fos_user_id', fos_user_id)
      .input('fos_bank_name', newBankName.trim())
      .input('fos_bank_proof_image', imageName.trim())
      .input('rm_id', rm_id)
      .input('rm_name', rm_name.trim())
      .query(insertQuery);

    if (result.rowsAffected[0] === 0) {
      return res.status(500).json({
        success: false,
        message: 'Failed to insert bank verification record.',
      });
    }

    //  Send success response
    return res.status(201).json({
      success: true,
      message: 'FOS bank verification data saved successfully.',
    });
  } catch (error) {
    console.error('(fos) ❌ Error saving bank proof data:', error);

    //  error handling
    return res.status(500).json({
      success: false,
      message: 'An internal server error occurred while saving bank verification data.',
      error: error.message,
    });
  }
};

const makeSafeFileName = (fileName) => {
  const ext = fileName.substring(fileName.lastIndexOf('.')); // extract extension (e.g., .jpg)
  const name = fileName.substring(0, fileName.lastIndexOf('.')); // get name without extension

  const safeName = name
    ?.toLowerCase()
    .trim()
    .replace(/\s+/g, '-') // replace spaces with hyphens
    .replace(/[^a-z0-9-_]/g, '') // allow letters, numbers, hyphen, underscore
    .replace(/-+/g, '-'); // collapse multiple hyphens

  return `${safeName}${ext?.toLowerCase()}`; // reattach extension
};

// getS3UploadUrl
export const getFosS3UploadUrl = async (req, res) => {
  try {
    const { fileName, fileType, userName } = req.body;

    //console.log('(fos) req. body', req.body);

    // const safeFileName = fileName.replace(/\s+/g, '-');
    const safeFileName = makeSafeFileName(fileName);
    // console.log('(fos) safe file name', safeFileName);
    const fileKey = `FOS_Bank_Name_Docs/${userName}/${safeFileName}`;

    // Folder path in S3
    // const fileKey = `FOS_Bank_Name_Docs/${fileName}`;
    // console.log('(fos) file key ', fileKey);

    // Generate presigned URL (v2 method)
    const params = {
      Bucket: bucketName,
      Key: fileKey, //`FOS_Bank_Name_Docs/${fileName}`,
      Expires: 3600, // seconds (1 hour)
      ContentType: fileType || 'application/octet-stream',
    };

    const command = new PutObjectCommand(params);

    //console.log('(fos) before.....upload URL', params);
    const uploadUrl = await getSignedUrl(s3Client, command, { expiresIn: 3600 });

    // Construct the public file URL (after upload)
    const fileUrl = `${baseS3Url}${fileKey}`;
    // const fileUrl = `${process.env.baseS3Url}${params.Key}`;

    // console.log('(fos) uploadUrl', uploadUrl);
    // console.log('(fos) FILE URL', fileUrl);

    return res.status(200).json({
      success: true,
      uploadUrl,
      fileUrl,
      fileType,
    });
  } catch (error) {
    console.error('(fos) S3 Presigned URL Error:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to generate upload URL',
    });
  }
};
export const uploadFosBankProofDocument = async (req, res) => {
  const { files, fosuserId } = req.body;

  try {
    if (!files || !Array.isArray(files) || files.length === 0) {
      return res.status(400).json({ success: false, message: 'No files provided' });
    }

    // Call the helper once with the entire files array
    const uploadedFilesData = await uploadFosPhotoToS3WebpBank(files, fosuserId);

    if (uploadedFilesData.length === 0) {
      return res.status(500).json({ success: false, message: 'All uploads failed.' });
    }

    return res.json({
      success: true,
      count: uploadedFilesData.length,
      files: uploadedFilesData,
    });
  } catch (error) {
    console.error('(fos) Main Batch Upload Error:', error);
    res.status(500).json({ success: false, message: error.message });
  }
};
export const uploadFosPhotoToS3WebpBank = async (files, userId, customFolder = 'bank-images') => {
  // 1. Map each file to a processing + upload Promise
  const uploadPromises = files.map(async (file) => {
    try {
      const ext = path.extname(file.name)?.toLowerCase();
      const isImage = isImageExt(ext);
      const isPdf = isPdfExt(ext);
      //  console.log('(fos) file name', file.name, 'ext', ext, 'isImage', isImage, 'isPdf', isPdf);
      if (!isImage && !isPdf) throw new Error(`Unsupported type: ${ext}`);

      // Generate unique identifiers for this specific file
      const uniqueId = generateUniqueImageId();
      const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
      const baseIdentifier = `fosbankProof_${userId}_${timestamp}_${uniqueId}`;

      const fileBuffer = Buffer.from(file.data, 'base64');
      let s3Key, contentType, body;
      //  console.log('(fos) file buffer length', fileBuffer.length);
      if (isPdf) {
        s3Key = `${customFolder}/${baseIdentifier}.pdf`;
        contentType = 'application/pdf';
        body = fileBuffer;
      } else {
        s3Key = `${customFolder}/${baseIdentifier}.webp`;
        contentType = 'image/webp';
        // Convert image to WebP buffer in memory
        body = await sharp(fileBuffer).webp({ quality: 80 }).toBuffer();
      }
      //  console.log('(fos) s3Key', s3Key, 'contentType', contentType, 'body length', body.length);
      // Upload to S3
      await s3Client.send(
        new PutObjectCommand({
          Bucket: bucketName,
          Key: s3Key,
          Body: body,
          ContentType: contentType,
        })
      );
      // console.log(`(fos) Uploaded ${file.name} as ${s3Key}`);
      return {
        originalName: file.name,
        dbKey: path.basename(s3Key),
      };
    } catch (err) {
      //   console.log(`(fos) Error processing file ${file.name}:`, err);
      console.error(`(fos) File processing failed for ${file.name}:`, err.message);

      return null; // Return null so one failure doesn't stop the whole batch
    }
  });

  // 2. Execute all uploads in parallel
  const results = await Promise.all(uploadPromises);

  // 3. Filter out any that failed (nulls)
  return results.filter((result) => result !== null);
};

export const fetchFosBankImagesBykeys = async (req, res) => {
  try {
    const { key, type } = req.body; // 'type' will be 'view' or 'download'

    if (!key) return res.status(400).json({ error: 'Key is required' });

    const s3Path = `bank-images/${key}`;

    // If type is download, we use 'attachment', otherwise 'inline'
    const disposition = type === 'download' ? 'attachment' : 'inline';

    const url = await getFosBankImagesByKey(s3Path, disposition);

    return res.json({ success: true, url });
  } catch (err) {
    console.error('(fos) [fetch-bank-image] Error:', err);
    res.status(500).json({ error: 'Error fetching bank image' });
  }
};
export const getFosBankImagesByKey = async (key, disposition = 'inline') => {
  try {
    if (!key) throw new Error('Key is required');

    let normalizedKey = key.replace(/\\/g, '/').trim();
    const filename = normalizedKey.split('/').pop();

    const command = new GetObjectCommand({
      Bucket: bucketName,
      Key: normalizedKey,
      ResponseContentDisposition: `${disposition}; filename="${filename}"`,
    });

    const url = await getSignedUrl(s3Client, command, { expiresIn: 60 * 5 });

    return url;
  } catch (err) {
    console.error('(fos) [getPhotoByKey] Error:', err);
    throw err;
  }
};
