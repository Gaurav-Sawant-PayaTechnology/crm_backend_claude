import sql from 'mssql';
import connectToDatabase from '../db/dbConfig.js';
import axios from 'axios';
import https from 'https';
const agent = new https.Agent({
  rejectUnauthorized: false,
});
const addLeadToSalesApp = async (userId, referralName, record) => {
  let pool = await connectToDatabase();
  let referrerType;
  let userDetailsQuery = await pool
    .request()
    .input('userId', sql.Int, userId)
    .query('SELECT name, rm_display_name, mobile,country_code FROM customers WHERE id = @userId');
  let userDetails = userDetailsQuery.recordset[0];
  // console.log("userDetails", userDetails);
  let unitDetailsQuery = await pool
    .request()
    .input('customerBookingUnitId', sql.Int, record.unit_id)
    .query(
      'SELECT unit_no, unit_type, project, wing FROM customer_bookings_units WHERE unit_id = @customerBookingUnitId'
    );
  let unitDetails = unitDetailsQuery.recordset[0];
  // console.log("unitDetails", unitDetails);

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

  console.log('getSmName', getSmName.recordset[0].sm_name);

  let sm_name, leadStatus;
  if (getSmName.recordset.length > 0) {
    sm_name = getSmName.recordset[0].sm_name;
    leadStatus = 'Claimed';
  } else {
    sm_name = 'SuperAdmin';
    leadStatus = 'Unclaimed';
  }

  let leadSubType = record?.leadRelationship?.toLowerCase() == 'self' ? 'Loyalty' : 'Reference';

  referrerType =
    record?.type == 'CUSTOMER'
      ? 'CUSTOMER'
      : record?.employee_id
        ? 'EMPLOYEE'
        : userDetails?.role?.toLowerCase() == 'tenant'
          ? 'TENANT'
          : 'CUSTOMER';

  let salesAppAddLeadResp;

  let salesAppAddLeadBody = {
    leads: [
      {
        leadName: referralName,
        leadContact: record.mobile.replace('+', ''),
        leadEmail: record.email,
        project: record.referred_projects,
        unitType: record.unit_type,
        leadRelationship: record.leadRelationship,
        native: 'Pune',
        nationality: 'India',
        profession: 'IT',
        note: 'Hello, This is test note',
        // Referral Details
        leadReferrerName: userDetails.name,
        leadReferrerUnitNo: unitDetails.unit_no,
        // unitType: unitDetails.unit_type,
        leadReferrerProject: unitDetails.project.split(',')[0],
        leadReferrerWing: unitDetails.wing,
        custId: record.user_id,
        relationshipManager: userDetails.rm_display_name || 'Default RM',
        leadReferrerUnitType: unitDetails.unit_type,
        leadStatus: leadStatus,
        salesManagerName: sm_name,
        leadReferrerMobile: userDetails.mobile.replace('+', ''),
        subType: leadSubType,
        brandambassador: 'test', // Yet to be merged
        referrertype: referrerType || 'N/A',
      },
    ],
  };

  console.log('salesAppAddLeadBody', salesAppAddLeadBody);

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
  console.log('salesAppAddLeadResp', salesAppAddLeadResp?.data);

  if (salesAppAddLeadResp.data.success == true) {
    let updateSalesAppLeadId = await pool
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
};

export default addLeadToSalesApp;
