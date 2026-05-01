import sql from 'mssql';
import connectToDatabase from '../../db/dbConfig.js';
import { decryptData } from '../../utils/encryptDecrypt.js';
import axios from 'axios';
import https from 'https';
import { leadAddUnitBonusPointCredit } from '../customerControllers/leadsController.js';
import {
  CustomerUnitBonusPointCreditdWhatsAppMessage,
  leadKycDoneMessageToRMWhatsAppMessage,
} from '../../apis/whatsAppApi.js';
import { log } from 'console';
import parsePhoneNumberFromString from 'libphonenumber-js';

const agent = new https.Agent({
  rejectUnauthorized: false,
});

export const fetchLeadDataById = async (req, res) => {
  try {
    const { encryptedLeadId } = req.body;
    if (!encryptedLeadId || typeof encryptedLeadId !== 'string') {
      return res.status(400).json({ message: 'Invalid or missing encryptedLeadId' });
    }
    console.log('Encrypted Lead ID:', encryptedLeadId);
    const lead_id = parseInt(decryptData(encryptedLeadId));
    console.log('lead_id decrypted', lead_id);
    let pool = await connectToDatabase();
    let result = await pool.request().input('id', sql.Int, lead_id).query(`
        SELECT 
          id,
          name,
          mobile,
          country_code,
          email,
          user_id,
          IsKycDone,
          lead_pan,
          lead_name_asper_pan,
          sm_relationship_table_id as sm_id
        FROM leads
        WHERE id = ${lead_id}
        `);

    if (result && result.recordset.length > 0) {
      return res.status(200).json({ data: result.recordset[0], success: true });
    } else {
      return res.status(404).json({ message: 'Lead not found' });
    }
  } catch (error) {
    console.error('Error fetching lead by ID:', error.message);
    return res.status(500).json({ message: 'Error fetching lead by ID' });
  }
};

export const updateLeadDetails = async (req, res) => {
  try {
    const { encryptedLeadId, fullName, mobileNumber, email, panNumber, countryCode } = req.body; // Extract fields from the request body
    if (!encryptedLeadId || !fullName || !mobileNumber || !email || !panNumber || !countryCode) {
      return res.status(400).json({ message: 'All fields are required' });
    }
    //validate mobile number
    const phoneNumber = parsePhoneNumberFromString(mobileNumber);

    if (!phoneNumber || !phoneNumber.isValid()) {
      return res.status(400).json({ message: 'Invalid mobile number.' });
    }
    // Validate PAN number format
    const validatePanNumber = /^[A-Z]{5}[0-9]{4}[A-Z]{1}$/;
    if (!validatePanNumber.test(panNumber)) {
      return res.status(400).json({ message: 'Invalid PAN number' });
    }
    const lead_id = parseInt(decryptData(encryptedLeadId));
    let pool = await connectToDatabase();

    // Check if the PAN matches with the referral's PAN
    const panCheckResult = await pool
      .request()
      .input('lead_pan', sql.VarChar, panNumber)
      .input('lead_id', sql.Int, lead_id).query(`
        SELECT 1
        FROM [customers] c
        WHERE c.customer_id = (SELECT user_id FROM leads WHERE id = @lead_id)
          AND c.PAN = @lead_pan
      `);

    if (panCheckResult.recordset.length > 0) {
      throw new Error('Invalid PAN number! Please enter PAN of referral.');
    }

    // Update lead details
    let result = await pool
      .request()
      .input('mobile', sql.NVarChar, mobileNumber)
      .input('country_code', sql.VarChar, countryCode)
      .input('email', sql.VarChar, email)
      .input('lead_pan', sql.VarChar, panNumber)
      .input('lead_name_asper_pan', sql.VarChar, fullName).query(`
        UPDATE leads
        SET 
          mobile = @mobile,
          country_code = @country_code,
          email = @email,
          lead_pan = @lead_pan,
          lead_name_asper_pan = @lead_name_asper_pan,
          IsKycDone = 1
        OUTPUT inserted.*
        WHERE id = ${lead_id}
      `);

    const updatedRecords = result.recordset[0];
    console.log('updatedRecords----------------->', updatedRecords);
    if (result.rowsAffected > 0) {
      const record = updatedRecords;
      console.log('Updated Record: ', record.user_id);

      // Fetch RM ID and RM's details
      const rmQuery = await pool.request().input('lead_id', sql.Int, lead_id).query(`
          SELECT rm_id
          FROM [leads]
          WHERE id = @lead_id
        `);
      const rm_id = rmQuery.recordset[0]?.rm_id;
      console.log('RM ID: ', rm_id);

      if (rm_id) {
        const rmDetailsQuery = await pool.request().input('rm_id', sql.Int, rm_id).query(`
            SELECT first_name, last_name, mobileNo
            FROM [admin_users]
            WHERE id = @rm_id
          `);

        const rmDetails = rmDetailsQuery.recordset[0];
        console.log('RM Details:------------------> ', rmDetails);

        // Prepare the WhatsApp message payload
        const rmName = `${rmDetails.first_name} ${rmDetails.last_name}`;
        const rmMobile = rmDetails.mobileNo;
        const leadName = updatedRecords.lead_name_asper_pan; // Lead's name
        const leadId = updatedRecords.id;

        const messagePayload = {
          leadId,
          leadName,
          rmName,
          mobile: rmMobile, // Send RM's mobile number here
        };

        try {
          // Send the WhatsApp message to RM after KYC completion
          await leadKycDoneMessageToRMWhatsAppMessage(messagePayload);
          console.log('messagePayload sent to lead kyc wapp:', messagePayload);
          console.log('WhatsApp message sent successfully to RM!');
        } catch (error) {
          console.error('Error sending WhatsApp message to RM:', error.message);
        }
      }

      // Credit points for updated lead and send WhatsApp message to customer
      try {
        // Add bonus points
        const leadAddUnitBonusPointCreditresponse = await leadAddUnitBonusPointCredit({
          customerId: record.user_id,
          leadId: record.id,
          leadRelationship: updatedRecords?.leadRelationship,
        });
        const amount = leadAddUnitBonusPointCreditresponse.pointsCredited;

        if (amount) {
          // Fetch customer details to send WhatsApp message
          const dataforwhatsAppMessage = await pool
            .request()
            .input('customerId', sql.Int, record.user_id)
            .input('leadId', sql.Int, record.id).query(`
              SELECT leads.leadRelationship, 
                     leads.name AS LeadName, 
                     customers.name AS CustomerName, 
                     customers.mobile 
              FROM leads 
              LEFT JOIN customers ON customers.id = leads.user_id 
              WHERE customers.id = @customerId AND leads.id = @leadId;
            `);

          const { CustomerName, leadRelationship, mobile, LeadName } =
            dataforwhatsAppMessage.recordset[0];

          const body = {
            customerName: CustomerName,
            relationship: leadRelationship,
            leadName: LeadName,
            amount,
            mobile,
          };

          try {
            CustomerUnitBonusPointCreditdWhatsAppMessage(body);
            console.log('CustomerUnitBonusPointCreditdWhatsAppMessage executed successfully.');
          } catch (error) {
            console.error('Error in CustomerUnitBonusPointCreditdWhatsAppMessage:', error.message);
          }
        }

        // Add the lead to the Sales App
        if (leadAddUnitBonusPointCreditresponse) {
          addLeadToSalesApp(fullName, record);
        }

        // Now add the KYC Done notification
        const notificationMessage = `The KYC process for ${fullName} (Lead ID: ${lead_id}) has been successfully completed.`;

        // Fetch RM ID (if different from user_id)
        const rmIdResult = await pool
          .request()
          .input('customer_id', sql.Int, updatedRecords.user_id)
          .query(`SELECT rm_id FROM customers WHERE id = @customer_id`);
        const rm_id = rmIdResult.recordset[0]?.rm_id || updatedRecords.user_id; // Default to user_id if RM is the same

        try {
          // Insert the notification into rnlNotification table
          await pool
            .request()
            .input('user_id', sql.Int, updatedRecords.user_id)
            .input('description', sql.VarChar, notificationMessage)
            .input('type', sql.VarChar, 'KYC Done')
            .input('status', sql.VarChar, 'Success')
            .input('statusCode', sql.Int, 1)
            .input('createdAt', sql.DateTime, new Date()).query(`
              INSERT INTO [rnlNotification] ([user_id], [description], [type], [status], [statusCode], [createdAt])
              VALUES (@user_id, @description, @type, @status, @statusCode, @createdAt);
            `);
          console.log('KYC Done notification added successfully!');
        } catch (error) {
          console.error('Error adding KYC Done notification:', error.message);
        }

        return res.status(200).json({ message: 'KYC completed successfully', success: true });
      } catch (creditError) {
        console.error('Error adding points for updated lead:', creditError.message);
      }
    } else {
      return res.status(404).json({ message: 'Lead not updated.', success: false });
    }
  } catch (error) {
    console.error('Error updating lead details:', error);
    return res.status(500).json({ message: 'Error updating lead details.', error: error.message });
  }
};

const addLeadToSalesApp = async (fullName, record) => {
  let userDetailsQuery;
  let employeeDetailsQuery;
  let pool = await connectToDatabase();
  const userId = record?.user_id;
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
    if (record?.type != 'CUSTOMER') {
      userDetailsQuery = await pool.request().input('rmId', sql.Int, record?.rm_id).query(`SELECT 
                            first_name AS rm_first_name,
                            last_name AS rm_last_name
                            FROM admin_users 
                            WHERE id = @rmId
                        `);
    }

    employeeDetailsQuery = await pool
      .request()
      .input('employeeId', sql.VarChar(), record?.employee_id)
      .query(`select CONCAT(first_name , ' ',  last_name )  as employee_name,
                          COALESCE( office_mobile_no, personal_mobile_no) as mobile_number
                          FROM employee_details 
                          WHERE employee_id = @employeeId
                      `);
  }

  if (userId) {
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
  } else if (!userId && !record?.employee_id) {
    return console.log('userId and Employee ID  missing in addLeadToSalesApp function.');
  }

  let userDetails = userDetailsQuery?.recordset[0];
  let employeeDetails = employeeDetailsQuery?.recordset[0];
  // console.log('userDetailsQuery?.recordset[0]', userDetailsQuery?.recordset[0]);
  // console.log('employeeDetails', employeeDetails);

  referrerType =
    record?.type == 'CUSTOMER'
      ? 'CUSTOMER'
      : record?.employee_id
        ? 'EMPLOYEE'
        : userDetails?.role?.toLowerCase() == 'tenant'
          ? 'TENANT'
          : 'CUSTOMER';

  // console.log('referrerType', referrerType)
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
    LEFT JOIN [project] p 
        ON p.project_id = psr.project_id
    WHERE psr.sm_id = @sm_id
    ORDER BY psr.created_at DESC;
    `);

  console.log('getSmName', getSmName);

  let sm_name, leadStatus;

  if (getSmName.recordset.length > 0) {
    sm_name = getSmName.recordset[0].sm_name;
    leadStatus = 'Claimed';
  } else {
    sm_name = 'SuperAdmin';
    leadStatus = 'Unclaimed';
  }

  let leadSubType = record?.leadRelationship?.toLowerCase() === 'self' ? 'loyalty' : 'referral';

  let finalLeadReferrerName =
    record?.employee_id && record?.type != 'CUSTOMER'
      ? employeeDetails?.employee_name
      : userDetails?.name;

  let finalLeadReferrerMobile =
    record?.employee_id && record?.type != 'CUSTOMER'
      ? employeeDetails?.mobile_number
      : userDetails?.mobile?.replace('+', '');

  let salesAppAddLeadBody = {
    leads: [
      {
        leadName: fullName,
        leadContact: record?.mobile.replace('+', ''),
        leadEmail: record?.email,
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
        brandambassador: employeeDetails?.employee_name || 'N/A',
        referrerType: referrerType || 'N/A',
      },
    ],
  };

  // console.log("salesAppAddLeadBody", salesAppAddLeadBody);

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
    // console.log('updateSalesAppLeadId', updateSalesAppLeadId);
    // if (updateSalesAppLeadId.rowsAffected[0] == 1) {
    //   return res.status(200).json({ message: "Lead added successfully", success: true });
    // } else {
    //   return res.status(404).json({ message: "Lead not added in sales app.", success: false });
    // }
  } else {
    console.error('Error adding lead to sales app');
  }
};

export const checkLeadPan = async (req, res) => {
  const { encryptedLeadId, panNumber } = req.body;
  const leadId = parseInt(decryptData(encryptedLeadId));
  console.log('leadId', leadId);
  try {
    const pool = await connectToDatabase();
    const panCheckResult = await pool
      .request()
      .input('lead_pan', sql.VarChar, panNumber)
      .input('lead_id', sql.Int, leadId).query(`
        SELECT 1
        FROM [customers] c
        WHERE c.customer_id = (SELECT user_id FROM leads WHERE id = @lead_id)
          AND c.PAN = @lead_pan
      `);

    if (panCheckResult.recordset.length > 0) {
      // PAN already exists for the customer
      return res.status(400).json({
        message: 'PAN already exists for the customer. Please enter PAN of referral',
        success: false,
      });
    }

    // PAN does not exist for the customer
    return res.status(200).json({ message: 'PAN does not exist for the customer', success: true });
  } catch (error) {
    console.error('Error checking PAN existence:', error.message);
    return res.status(500).json({ message: 'Internal Server Error', success: false });
  }
};
