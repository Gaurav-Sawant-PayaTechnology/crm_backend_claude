import connectToDatabase from '../../db/dbConfig.js';
import sql from 'mssql';
import multer from 'multer';
import path from 'path';
import axios from 'axios';
import xlsx from 'xlsx'; // 1 high severity vulnerability, replace with exceljs
import fs from 'fs';
import { join } from 'path';
import {
  rnlsignUpcustomerApproveWhatsAppMessage,
  rnlSignUpSuccessfulWhatsAppMessage,
} from '../../apis/whatsAppApi.js';
import {
  rnlsignUpcustomerApproveEmail,
  rnlSignUpSuccessfulSendEmail,
} from '../../services/emailService.js';
import { getCountryCallingCode, parsePhoneNumberFromString } from 'libphonenumber-js';
import winston from 'winston';
import { uploadPhotoToS3Webp } from '../../cron/uploadToS3.js';
import { validateRequiredFields } from '../../utils/utils.js';
import { registerLead } from '../customerControllers/leadsController.js';
import { normalizeMobileNumberWithlibPhoneNumber } from '../../utils/validateMobileNumber.js';
const filePath = path.join(process.cwd(), 'import_errors_excel.xlsx');
const logger = winston.createLogger({
  level: 'info',
  format: winston.format.combine(
    winston.format.timestamp(),
    winston.format.printf(({ timestamp, level, message }) => `${timestamp} [${level}]: ${message}`)
  ),
  transports: [
    new winston.transports.File({
      filename: 'logs/importLogs.log',
      level: 'info',
    }),
    new winston.transports.File({ filename: 'logs/error.log', level: 'error' }),
  ],
});

async function addToErrorExcel(row, reason) {
  const newRow = { ...row, error_reason: reason };

  let data = [];

  if (fs.existsSync(filePath)) {
    const workbook = xlsx.readFile(filePath);
    const sheetName = workbook.SheetNames[0];
    const sheet = workbook.Sheets[sheetName];
    data = xlsx.utils.sheet_to_json(sheet);
  }

  data.push(newRow);

  const newSheet = xlsx.utils.json_to_sheet(data);
  const newWorkbook = xlsx.utils.book_new();
  xlsx.utils.book_append_sheet(newWorkbook, newSheet, 'Errors');

  xlsx.writeFile(newWorkbook, filePath);
}

// const __filename = fileURLToPath(import.meta.url);
// const __dirname = dirname(__filename);

const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, 'uploads/');
  },
  filename: (req, file, cb) => {
    const currentDateTime = new Date()
      .toLocaleString('en-GB', { timeZone: 'Asia/Kolkata' })
      .replace(/,/, '')
      .replace(/\//g, '-')
      .replace(/:/g, '-')
      .replace(/\s+/g, '_');

    const documentType = file.fieldname;
    const extension = path.extname(file.originalname);

    cb(null, `${currentDateTime}_${documentType}${extension}`);
  },
});

const fileFilter = (req, file, cb) => {
  const allowedTypes = ['application/pdf', 'image/jpeg', 'image/jpg', 'image/png'];
  if (allowedTypes.includes(file.mimetype)) {
    cb(null, true);
  } else {
    cb(new Error('Invalid file type. Only PDF, JPG, JPEG, and PNG are allowed.'));
  }
};

const customLogicBuId = [
  {
    buId: 48,
    label: 'VJOA>>Y1H>>COMMERCIAL>>SHOPS / SHOWROOM',
    level: 'Level3',
  },
  { buId: 48, label: 'VJ ONE AVENUE>>Residential', level: 'Level4' },
  { buId: 62, label: 'Y1I-PH-2>>PUNAWALE>>COMMERCIAL>>SHOP', level: 'Level3' },
  { buId: 62, label: 'Y1I-PH-2>>PUNAWALE>>B1-B2', level: 'Level4' },
  { buId: 63, label: 'PH3>>Y1I>>MHADA', level: 'Level4' },
  { buId: 63, label: 'Y1I_MHADA>>PUNAWALE>>COMMERCIAL>>SHOP', level: 'Level3' },
  { buId: 142, label: 'YUC>>W122>>BUILDING A1-A2>>3 BHK XL', level: 'Level3' },
  { buId: 142, label: 'YUC>>W122>>IOD>>RESIDENTIAL / RETAIL', level: 'Level4' },
];

export const upload = multer({ storage, fileFilter });

// export const SignupUser = async (req, res) => {
//   const { name, mobile, email, project, wing, unit, dob, pan, unitId } = req.body;
//   // console.log("req.body : ", req.body);

//   const panDocument = req.files?.panDocument ? req.files.panDocument[0].path : null;
//   const index2Document = req.files?.index2Document ? req.files.index2Document[0].path : null;

//   // console.log("panDocument : ", panDocument);
//   // console.log("index2Document : ", index2Document);

//   try {
//     if (
//       !name ||
//       !mobile ||
//       !email ||
//       !project ||
//       !wing ||
//       !unit ||
//       !panDocument ||
//       // !index2Document ||
//       !unitId
//     ) {
//       return res.status(400).json({ message: 'All fields are mandatory, including documents.' });
//     }

//     let pool = await connectToDatabase();
//     let result = await pool
//       .request()
//       .input('name', name)
//       .input('mobile', mobile)
//       .input('email', email)
//       .input('project', project)
//       .input('wing', wing)
//       .input('unit', unit)
//       .input('panDocument', panDocument)
//       .input('index2Document', index2Document)
//       .input('dob', dob == 'null' ? null : dob)
//       .input('pan', pan)
//       .input('unitId', unitId)
//       .query(
//         `INSERT INTO [sign_up_customers]
//         (name, mobile, email, project, wing, unit, panDocument, index2Document, dob, pan, unit_id)
//         VALUES (@name, @mobile, @email, @project, @wing, @unit, @panDocument, @index2Document, @dob, @pan, @unitId)`
//       );

//     if (result.rowsAffected[0])
//       //--------->send whatsApp message here
//       try {
//         const body = { name, mobile };
//         // console.log('name', name);
//         // console.log('mobile', mobile);
//         rnlSignUpSuccessfulWhatsAppMessage(body);

//         rnlSignUpSuccessfulSendEmail({ destination: email, name });
//         console.log(`WhatsApp signup message sent successfully to ${mobile}!`);
//       } catch (error) {
//         console.error('Failed to send WhatsApp signup message:', error.message);
//       }

//     res.status(200).json({ message: 'User created successfully', success: true });
//   } catch (error) {
//     console.error('Error creating user : ', error);
//     res.status(500).json({ message: 'Error creating user', error });
//   }
// };

export const SignupUser = async (req, res) => {
  const { name, mobile, countryCode, email, project, wing, unit, dob, pan, unitId, role } =
    req.body;
  // console.log('req.body : ', req.body);

  let panDocument = req.files?.panDocument ? req.files.panDocument[0].path : null;
  let index2Document = req.files?.index2Document ? req.files.index2Document[0].path : null;
  let tenantRentAgreementDocument = req.files?.tenantRentAgreementDocument
    ? req.files.tenantRentAgreementDocument[0].path
    : null;

  try {
    if (
      !name ||
      !mobile ||
      !countryCode ||
      !email ||
      !panDocument ||
      // (role?.toLowerCase() !== 'tenant' && (
      !project ||
      !wing ||
      !unit ||
      !unitId
      // ))
    ) {
      return res.status(400).json({ message: 'All fields are mandatory, including documents.' });
    }

    // -------------------------
    // 1️⃣ Upload to S3
    // -------------------------
    // if (panDocument) {
    //   panDocument = await uploadFileToS3(panDocument); // returns S3 URL
    // }

    // if (index2Document) {
    //   index2Document = await uploadFileToS3(index2Document);
    // }
    let panUrl = null;
    let index2Url = null;
    let tenantRentAgreementUrl = null;

    if (panDocument) panUrl = await uploadPhotoToS3Webp(panDocument, pan);

    if (index2Document) index2Url = await uploadPhotoToS3Webp(index2Document, pan);

    if (tenantRentAgreementDocument)
      tenantRentAgreementUrl = await uploadPhotoToS3Webp(tenantRentAgreementDocument, pan);
    // -------------------------
    const phoneNumber = parsePhoneNumberFromString(`${mobile}`);
    if (!phoneNumber || !phoneNumber.isValid()) {
      return res
        .status(400)
        .json({ message: 'Invalid mobile number format. Please provide a valid mobile number.' });
    }
    let pool = await connectToDatabase();

    if (role?.toLowerCase() == 'tenant') {
      let result = await pool
        .request()
        .input('pan', pan)
        .query('select * from customers where pan= @pan and is_verified = 1');
      if (result.recordset.length !== 0) {
        return res.status(400).json({ success: false, message: 'PAN already exist' });
      }
    }

    let result = await pool
      .request()
      .input('name', name)
      .input('mobile', mobile)
      .input('country_code', countryCode)
      .input('email', email)
      .input('project', project || null)
      .input('wing', wing || null)
      .input('unit', unit || null)
      .input('panDocument', panUrl) // store S3 URL here
      .input('index2Document', index2Url) // store S3 URL here
      .input('tenantRentAgreementDocument', tenantRentAgreementUrl) // store S3 URL here
      .input('dob', dob == 'null' ? null : dob)
      .input('pan', pan)
      .input('unitId', unitId || null)
      .input('role', role?.toUpperCase())
      .query(
        `INSERT INTO [sign_up_customers] 
        (name, mobile, email, project, wing, unit, panDocument, index2Document, tenantRentAgreementDocument, dob, pan, unit_id,country_code, user_role) 
        VALUES (@name, @mobile, @email, @project, @wing, @unit, @panDocument, @index2Document, @tenantRentAgreementDocument, @dob, @pan, @unitId,@country_code, @role)`
      );

    if (result.rowsAffected[0]) {
      try {
        const body = { name, mobile };
        rnlSignUpSuccessfulWhatsAppMessage(body);
        rnlSignUpSuccessfulSendEmail({ destination: email, name });
      } catch (error) {
        console.error('Message sending failed:', error.message);
      }
    }

    res.status(200).json({ message: 'User created successfully', success: true });
  } catch (error) {
    console.error('Error creating user : ', error);
    res.status(500).json({ message: 'Error creating user', error });
  }
};

//----------------------------------------------------------------->

export const getLeadsById = async (req, res) => {
  const { userId, unitId } = req.body;

  try {
    // Check for missing fields
    if (!userId) {
      return res.status(400).json({ message: 'User id not found' });
    }

    let pool = await connectToDatabase();

    // Fetch leads
    const request = await pool.request();
    request.input('user_id', sql.Int, userId);
    if (unitId) {
      request.input('unit_id', sql.Int, unitId);
    }

    const leadsResult = await request.query(
      `SELECT  
            l.id,
            l.name,
            l.mobile,
            l.lead_name_asper_pan,
            l.status,
            l.IsKycDone,
            l.referred_by,
            l.sales_app_lead_display_id,
            l.leadRelationship,
            l.sm_name,
            l.created_at, 
            l.sales_app_lead_id, 
            l.referred_projects,
            ph.points AS Points,
            ph.reward_type AS RewardType,
            rm.first_name + ' ' + rm.last_name AS rm_full_name
        FROM leads l
        LEFT JOIN points_history ph
            ON l.id = ph.LeadID
              LEFT JOIN [admin_users] rm
      ON l.rm_id = rm.id
        WHERE 
            l.user_id = @user_id 
            ${unitId ? 'AND l.unit_id = @unit_id' : ''}
        ORDER BY 
            l.created_at DESC;
`
    );

    let leads = leadsResult.recordset;

    if (leads.length === 0) {
      return res.status(200).json({ message: 'No leads found', leads: [] });
    }

    // Fetch tokens for all sales_app_lead_id
    const salesAppLeadIds = leads.map((lead) => `'${lead.sales_app_lead_id}'`).join(',');

    let tokensResult = await pool.request().query(
      `SELECT * 
         FROM lead_tokens 
         WHERE sales_app_lead_id IN (${salesAppLeadIds});`
    );

    let tokens = tokensResult.recordset;

    // Fetch allotments for all sales_app_lead_id
    let allotmentsResult = await pool.request().query(
      `SELECT status, projectName, wingName, unitNo, sales_app_lead_id 
         FROM [lead_allotments]
         WHERE sales_app_lead_id IN (${salesAppLeadIds});`
    );

    let allotments = allotmentsResult.recordset;

    // Map tokens and allotments to respective leads
    let leadsWithDetails = leads.map((lead) => {
      const leadTokens = tokens.filter(
        (token) => token.sales_app_lead_id === lead.sales_app_lead_id
      );
      const leadAllotments = allotments.filter(
        (allotment) => allotment.sales_app_lead_id === lead.sales_app_lead_id
      );
      return {
        ...lead,
        tokens: leadTokens, // Add tokens as an array
        allotments: leadAllotments, // Add allotments as an array
      };
    });

    res.status(200).json(leadsWithDetails);
  } catch (error) {
    res.status(500).json({ message: 'Error fetching leads, tokens, and allotments', error });
    console.error(error);
  }
};

//-------------------------------------------> get Leads By Employee Id ///////////////
export const getLeadsByEmployeeId = async (req, res) => {
  const { employeeId } = req.body;

  try {
    if (!employeeId) {
      return res.status(400).json({ message: 'User id not found' });
    }

    let pool = await connectToDatabase();

    // Step 1: Fetch leads
    let leadsResult = await pool
      .request()
      .input('employee_id', sql.VarChar, employeeId)
      .query(
        `SELECT  
      l.id,
      l.name,
      l.mobile,
      l.lead_name_asper_pan,
      l.status,
      l.IsKycDone,
      l.referred_by,
      l.sales_app_lead_display_id,
      l.leadRelationship,
      l.sm_name,
      l.created_at, 
      l.user_id,
      l.type,
      l.sales_app_lead_id, 
      l.referred_projects,
      ph.points AS Points, 
      ph.reward_type AS RewardType,
      rm.first_name + ' ' + rm.last_name AS rm_full_name
  FROM leads l
  LEFT JOIN points_history ph
      ON l.id = ph.LeadID
  LEFT JOIN [admin_users] rm
      ON l.rm_id = rm.id
  WHERE 
      l.employee_id = @employee_id 
  ORDER BY 
      l.created_at DESC;`
      );

    const leads = leadsResult.recordset;
    // console.log('leads', leads);

    if (leads.length === 0) {
      return res.status(200).json({ message: 'No leads found', leads: [] });
    }

    // Step 2: Get all sales_app_lead_ids for tokens and allotments
    const salesAppLeadIds = leads
      .filter((lead) => lead.sales_app_lead_id)
      .map((lead) => `'${lead.sales_app_lead_id}'`)
      .join(',');

    // Step 3: Get all user_ids for customer booking data
    const userIds = leads
      .filter((lead) => lead.user_id)
      .map((lead) => lead.user_id)
      .join(',');

    // Step 4: Fetch tokens
    const tokensQuery = salesAppLeadIds
      ? `SELECT * FROM lead_tokens WHERE sales_app_lead_id IN (${salesAppLeadIds});`
      : null;
    const tokens = tokensQuery ? (await pool.request().query(tokensQuery)).recordset : [];

    // Step 5: Fetch allotments
    const allotmentsQuery = salesAppLeadIds
      ? `SELECT status, projectName, wingName, unitNo, sales_app_lead_id 
         FROM [lead_allotments]
         WHERE sales_app_lead_id IN (${salesAppLeadIds});`
      : null;
    const allotments = allotmentsQuery
      ? (await pool.request().query(allotmentsQuery)).recordset
      : [];

    // Step 6: Fetch customer booking details
    const customerBookingsQuery = userIds
      ? `SELECT customer_id, project, wing, unit_no 
         FROM customer_bookings_units 
         WHERE customer_id IN (${userIds});`
      : null;
    const customerBookings = customerBookingsQuery
      ? (await pool.request().query(customerBookingsQuery)).recordset
      : [];

    // Step 7: Map all data to leads
    const leadsWithDetails = leads.map((lead) => {
      const leadTokens = tokens.filter(
        (token) => token.sales_app_lead_id === lead.sales_app_lead_id
      );
      const leadAllotments = allotments.filter(
        (allotment) => allotment.sales_app_lead_id === lead.sales_app_lead_id
      );
      const customerDetails = customerBookings.find(
        (booking) => booking.customer_id === lead.user_id
      );

      return {
        ...lead,
        tokens: leadTokens,
        allotments: leadAllotments,
        customerDetails: customerDetails || null, // could be null if not found
      };
    });

    res.status(200).json(leadsWithDetails);
  } catch (error) {
    console.error('Error:', error);
    res.status(500).json({ message: 'Error fetching leads', error: error.message });
  }
};

export const getUserDocuments = async (req, res) => {
  const { id } = req.params;

  try {
    let pool = await connectToDatabase();
    let result = await pool
      .request()
      .input('id', id)
      .query(
        'SELECT panDocument, index2Document, tenantRentAgreementDocument FROM sign_up_customers WHERE id = @id'
      );

    if (result.recordset.length === 0) {
      return res.status(404).json({ message: 'User not found' });
    }

    const { panDocument, index2Document, tenantRentAgreementDocument } = result.recordset[0];

    // Construct URLs to access the files
    const panDocumentUrl = `${req.protocol}://${req.get('host')}/${panDocument}`;
    const index2DocumentUrl = `${req.protocol}://${req.get('host')}/${index2Document}`;
    const tenantRentAgreementUrl = `${req.protocol}://${req.get('host')}/${tenantRentAgreementDocument}`;

    res.json({
      panDocumentUrl,
      index2DocumentUrl,
      tenantRentAgreementUrl,
    });
  } catch (err) {
    console.error('Error fetching documents:', err);
    res.status(500).json({ message: 'Server error' });
  }
};

const processCustomerApproval = async (pool, inventory, customerDetails) => {
  console.log('customerDetails', customerDetails);
  const { name, mobile, email, dob, pan, role } = customerDetails;
  const tenant = role?.toLowerCase() === 'tenant' ? true : false;
  const phoneNumber = parsePhoneNumberFromString(mobile);

  if (!phoneNumber || !phoneNumber.isValid()) {
    throw new Error('Invalid mobile number format. Please provide a valid mobile number.');
  }

  const countryCode = getCountryCallingCode(phoneNumber.country);
  try {
    const inputRole = role?.toLowerCase() === 'tenant' ? 'TENANT' : 'CUSTOMER';
    // Insert into customers table
    const insertedCustomer = await pool
      .request()
      .input('name', sql.NVarChar, name)
      .input('mobile', sql.NVarChar, mobile)
      .input('email', sql.NVarChar, email)
      .input('dob', sql.Date, dob ? dob : null)
      .input('PAN', sql.VarChar, pan)
      .input('role', sql.VarChar, inputRole?.toUpperCase())
      .input('countryCode', sql.VarChar, countryCode.replace('+', '')) // Store country code without '+'
      .query(
        'INSERT INTO customers (name, mobile, email, role, dob, PAN, pan_verified, country_code, created_at) OUTPUT INSERTED.id VALUES (@name, @mobile, @email, @role, @dob, @PAN, 1, @countryCode, GETDATE())'
      );

    if (insertedCustomer.recordset.length > 0) {
      await pool
        .request()
        .input('PAN', sql.VarChar, pan)
        .input('customerId', sql.Int, insertedCustomer.recordset[0].id)
        .query('UPDATE customers SET customer_id = @customerId WHERE PAN = @PAN');

      if (!tenant) {
        // Get hierarchy data
        const heirarchyData = await pool
          .request()
          .input('BuId', sql.Int, inventory.buId)
          .query('SELECT BuildingLevel FROM HierarchyLevelMapping WHERE BuId = @BuId');
        // console.log('heirarchyData', heirarchyData.recordset);

        if (heirarchyData.recordset.length > 0) {
          let buildingLevel = heirarchyData.recordset[0].BuildingLevel;
          // console.log('buildingLevel', buildingLevel);

          // Custom logic for unit type level
          customLogicBuId.forEach((element) => {
            if (element.buId == inventory.buId && element.label == inventory.HierarchyLebel) {
              buildingLevel = element.level;
            }
          });

          let unitTypeLevelNum = parseInt(buildingLevel.charAt(5)) + 1;
          let unitTypeLevel = 'Level' + unitTypeLevelNum;

          // Insert into customer_bookings_units table
          const customer_bookings_units_result = await pool
            .request()
            .input('customerId', sql.Int, insertedCustomer.recordset[0].id)
            .input('unitId', sql.Int, inventory.UnitId)
            .input('BuId', sql.Int, inventory.buId)
            .input('project', sql.VarChar, inventory.BusinessUnit)
            .input('wing', sql.VarChar, inventory[buildingLevel])
            .input(
              'unit_type',
              sql.VarChar,
              unitTypeLevel === 'Level5' ? inventory.Typology : inventory[unitTypeLevel]
            )
            .input('unit_no', sql.VarChar, inventory.UnitNo)
            .input('PAN', sql.VarChar, pan)
            .query(
              'INSERT INTO customer_bookings_units (customer_id, unit_id, BuId, project, wing, unit_type, unit_no, PAN, created_at) OUTPUT INSERTED.id VALUES (@customerId, @unitId, @BuId, @project, @wing, @unit_type, @unit_no, @PAN, GETDATE())'
            );

          let customer_bookings_units_id = customer_bookings_units_result.recordset[0].id;

          // Update customers table with the new customer_booking_unit_id
          await pool
            .request()
            .input('customerId', sql.Int, insertedCustomer.recordset[0].id)
            .input('customer_booking_unit_id', sql.Int, customer_bookings_units_id)
            .query(
              'UPDATE customers SET customer_booking_unit_id = @customer_booking_unit_id WHERE customer_id = @customerId'
            );
        } else {
          console.error(`HierarchyLevelMapping not found for ${inventory.BusinessUnit}`);
          throw new Error(`HierarchyLevelMapping not found for ${inventory.BusinessUnit}`);
        }
      }
      // Insert into customer_contacts table
      await pool
        .request()
        .input('customerId', sql.Int, insertedCustomer.recordset[0].id)
        .input('mobile', sql.VarChar, mobile)
        .input('email', sql.VarChar, email)
        .input('PAN', sql.VarChar, pan)
        .input('unit_id', sql.Int, inventory?.UnitId || null)
        .input('country_code', sql.VarChar, countryCode.replace('+', ''))
        .query(
          'INSERT INTO customer_contacts (customer_id, mobile, email, PAN, unit_id, country_code, created_at) VALUES (@customerId, @mobile, @email, @PAN, @unit_id, @country_code, GETDATE())'
        );
    }

    console.log('proccess end');
    return { success: true, message: 'Customer approval processed successfully' };
  } catch (err) {
    console.error(`Error during inventory processing: ${err}`);
    throw err; // Let the caller handle the error
  }
};

export const approveSignUpCustomer = async (req, res) => {
  const { id, name, mobile, email, dob, pan, unitId, role } = req.body;

  // const requiredFieldsResponse = await validateRequiredFields(
  //   { id, name, mobile, email, dob, pan, unitId, role },
  //   ['id', 'name', 'mobile', 'email', 'dob', 'pan', 'unitId', 'role'],
  //   `sign_up_customers id: ${id}`,
  //   'approveSignUpCustomer'
  // );
  // if (!requiredFieldsResponse) {
  //    console.log(requiredFieldsResponse);
  //   return res.status(400).json(requiredFieldsResponse);
  // }

  const tenant = role?.toLowerCase() === 'tenant' ? true : false;

  let pool, transaction;

  try {
    pool = await connectToDatabase();

    transaction = new sql.Transaction(pool);
    await transaction.begin();

    const customerResult = await transaction
      .request()
      .input('pan', sql.VarChar, pan)
      .query('SELECT id FROM customers WHERE PAN = @pan');

    if (customerResult.recordset.length > 0 && !tenant) {
      // Fetch inventory data
      const inventoryResult = await getAllManualInventories(transaction);

      let isInventoryApproved = false;

      // Loop through inventory results and prepare operations
      for (let inventory of inventoryResult) {
        if (inventory.UnitId === unitId) {
          isInventoryApproved = true;

          const customerBooking = await transaction
            .request()
            .input('unitId', sql.Int, unitId)
            .query('SELECT 1 FROM customer_bookings_units WHERE unit_id = @unitId');

          if (customerBooking.recordset.length > 0) {
            await transaction.rollback();
            return res.status(400).json({
              success: false,
              message: 'Customer with unit booking already exists',
            });
          } else {
            // Get hierarchy data
            const heirarchyData = await transaction
              .request()
              .input('BuId', sql.Int, inventory.buId)
              .query('SELECT BuildingLevel FROM HierarchyLevelMapping WHERE BuId = @BuId');

            if (heirarchyData.recordset.length > 0) {
              let buildingLevel = heirarchyData.recordset[0].BuildingLevel;

              // Custom logic for unit type level
              customLogicBuId.forEach((element) => {
                if (element.buId == inventory.buId && element.label == inventory.HierarchyLebel) {
                  buildingLevel = element.level;
                }
              });

              let unitTypeLevelNum = parseInt(buildingLevel.charAt(5)) + 1;
              let unitTypeLevel = 'Level' + unitTypeLevelNum;

              await transaction
                .request()
                .input('customerId', sql.Int, customerResult.recordset[0].id)
                .input('unitId', sql.Int, inventory.UnitId)
                .input('BuId', sql.Int, inventory.buId)
                .input('project', sql.VarChar, inventory.BusinessUnit)
                .input('wing', sql.VarChar, inventory[buildingLevel])
                .input(
                  'unit_type',
                  sql.VarChar,
                  unitTypeLevel === 'Level5' ? inventory.Typology : inventory[unitTypeLevel]
                )
                .input('unit_no', sql.VarChar, inventory.UnitNo)
                .input('PAN', sql.VarChar, pan)
                .query(
                  'INSERT INTO customer_bookings_units (customer_id, unit_id, BuId, project, wing, unit_type, unit_no, PAN, created_at) OUTPUT INSERTED.id VALUES (@customerId, @unitId, @BuId, @project, @wing, @unit_type, @unit_no, @PAN, GETDATE())'
                );
            } else {
              await transaction.rollback();
              return res.status(400).json({
                success: false,
                message: `HierarchyLevelMapping not found for ${inventory.BusinessUnit}`,
              });
            }
          }
        }
      }

      // If no matching inventory found, send a response
      if (!isInventoryApproved) {
        await transaction.rollback();
        return res.status(400).json({ success: false, message: 'No matching inventory found' });
      }

      // Update the sign-up customers table after processing all inventory and set approved_date
      await transaction
        .request()
        .input('id', id)
        .query(
          'UPDATE sign_up_customers SET is_approved = 1, approved_date = GETDATE() WHERE id = @id'
        );

      try {
        const body = { name, mobile };
        rnlsignUpcustomerApproveWhatsAppMessage(body);
        rnlsignUpcustomerApproveEmail({ destination: email, name });
      } catch (error) {
        console.error('Error sending WhatsApp message:', error.message);
      }

      await transaction.commit();
      return res.status(200).json({
        success: true,
        message: 'Signup Customer approved successfully',
      });
    } else if (!tenant) {
      // Fetch inventory data
      const inventoryResult = await getAllManualInventories(transaction);
      let isInventoryApproved = false;

      // Loop through inventory results and prepare operations
      for (let inventory of inventoryResult) {
        if (inventory.UnitId === unitId) {
          isInventoryApproved = true;
          const customerBooking = await transaction
            .request()
            .input('unitId', sql.Int, unitId)
            .query('SELECT 1 FROM customer_bookings_units WHERE unit_id = @unitId');

          if (customerBooking.recordset.length > 0) {
            await transaction.rollback();
            return res.status(400).json({
              success: false,
              message: 'Unit booking already exists with customer',
            });
          } else {
            const processCustomerApprovalResult = await processCustomerApproval(
              transaction,
              inventory,
              {
                name,
                mobile,
                email,
                dob,
                pan,
                role,
              }
            );
            console.log('processCustomerApprovalResult', processCustomerApprovalResult);
          }
        }
      }

      // If no matching inventory found, send a response
      if (!isInventoryApproved && !tenant) {
        await transaction.rollback();
        return res.status(400).json({ success: false, message: 'No matching inventory found' });
      }
    } else {
      // console.log('condition satisfied--------------------<<<<<<<<<<>>>>>>>>>>>> 456');
      await processCustomerApproval(transaction, null, {
        name,
        mobile,
        email,
        dob,
        pan,
        role,
      });
    }

    // Update the sign-up customers table after processing all inventory and set approved_date
    await transaction
      .request()
      .input('id', id)
      .query(
        'UPDATE sign_up_customers SET is_approved = 1, approved_date = GETDATE() WHERE id = @id'
      );

    await transaction.commit();
    // Send success response
    return res.status(200).json({
      success: true,
      message: 'Signup Customer approved successfully',
    });
  } catch (error) {
    console.error('Error approving customer:', error);
    if (transaction) {
      await transaction.rollback();
    }
    if (!res.headersSent) {
      return res.status(500).json({ success: false, message: error.message });
    }
  }
};

export const rejectSignUpUser = async (req, res) => {
  const { reason } = req.body;
  const id = req.params.id;

  try {
    // Check for missing fields
    if (!id) {
      return res.status(400).json({ message: 'User id not found' });
    }

    let pool = await connectToDatabase();
    await pool
      .request()
      .input('id', id)
      .input('reason', reason)
      .query(`update sign_up_customers set is_approved = 0, reason = @reason where id = @id`);

    res.status(200).json({
      success: true,
      message: 'Signup Customer rejected successfully',
    });
  } catch (error) {
    res.status(500).json({ success: false, message: 'Error rejecting user', error });
    console.error(error);
  }
};

export const getManualInventory = async (req, res) => {
  const { role } = req.body;

  try {
    const roleCondition =
      role?.toLowerCase() != 'tenant'
        ? ` AND NOT EXISTS (
            SELECT 1
            FROM sign_up_customers suc
            WHERE inv.UnitId = suc.unit_id
            )`
        : '';
    let pool = await connectToDatabase();
    let inventoryResult = await pool.request().query(`
        SELECT DISTINCT BuId, BusinessUnit
        FROM inventory inv
        WHERE IsManual = 1
        AND BuId IS NOT NULL
        AND BusinessUnit IS NOT NULL
       ${roleCondition}
        ORDER BY BusinessUnit;`);

    const inventoryData = inventoryResult.recordset;

    if (inventoryData.length === 0) {
      return res.status(404).json({ message: 'Inventory not found' });
    }

    res.status(200).json(inventoryData);
    return inventoryData;
  } catch (err) {
    console.error('Error fetching Inventory:', err);
    res.status(500).json({ message: 'Server error' });
  }
};

export const getAllManualInventories = async (pool) => {
  try {
    let inventoryResult = await pool.request().query(`
        SELECT *
        FROM inventory inv
        WHERE IsManual = 1
        AND NOT EXISTS (
            SELECT 1
            FROM customer_bookings_units cb
            WHERE inv.UnitId = cb.unit_id
              );`);

    const inventoryData = inventoryResult.recordset;

    if (inventoryData.length === 0) {
      throw new Error('Inventory not found');
    }

    return inventoryData;
  } catch (err) {
    console.error('Error fetching Inventory:', err);
  }
};

export const verifySignUpCustomerPAN = async (req, res) => {
  const { pan, role } = req.body;

  let pool = await connectToDatabase();

  const roleCondition = role?.toLowerCase() != 'tenant' ? `and LOWER(role) = 'tenant'` : '';

  let result = await pool
    .request()
    .query(`SELECT * FROM customers WHERE pan = '${pan}' ${roleCondition}`);

  if (role?.toLowerCase() == 'tenant' && result?.recordset?.length !== 0) {
    return res.status(400).json({ success: false, message: 'PAN already exist' });
  } else if (role?.toLowerCase() !== 'tenant' && result?.recordset?.length !== 0) {
    return res.status(400).json({ success: false, message: 'PAN already exist for tenant' });
  }

  if (result.recordset.length === 0) {
    let pan_verification_body = JSON.stringify({ id_number: pan });
    let response;
    try {
      response = await axios.post(
        'https://kyc-api.surepass.io/api/v1/pan/pan-comprehensive',
        pan_verification_body,
        {
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${process.env.PAN_TOKEN}`,
          },
        }
      );

      if (
        response.data.status_code == 200 ||
        response.data.success == true ||
        response.data.data.full_name != null
      ) {
        return res.status(200).json(response.data);
      } else {
        return res.status(500).json({ success: false, message: 'Error verifying customer PAN' });
      }
    } catch (error) {
      return res.status(500).json({
        success: false,
        message: 'Error verifying customer PAN',
        error: error.message,
      });
    }
  } else {
    //PAN existing
    return res.status(200).json({ success: true, data: result.recordset[0] });
  }
};

export const checkContactExists = async (req, res) => {
  const { email, mobile, country_code } = req.body;

  try {
    let pool = await connectToDatabase();

    let query = '';
    let params = {
      Email: email,
      Mobile: mobile,
      CountryCode: country_code,
    };

    query = `
    SELECT email, mobile
    FROM customer_contacts
    WHERE email = @Email 
        OR mobile = @Mobile
  `;

    const request = pool.request();
    Object.entries(params).forEach(([key, value]) => request.input(key, value));

    const contactResult = await request.query(query);

    if (contactResult.recordset.length > 0) {
      const emailExists = contactResult.recordset.some((contact) => contact.email === email);
      const mobileExists = contactResult.recordset.some((contact) => contact.mobile === mobile);

      let message = '';
      if (emailExists && mobileExists) {
        message = 'Email and Mobile are already registered';
      } else if (emailExists) {
        message = 'Email is already registered';
      } else if (mobileExists) {
        message = 'Mobile is already registered';
      }

      return res.status(200).json({ success: true, message });
    }

    res.status(200).json({ success: false });
  } catch (err) {
    console.error('Error fetching Inventory:', err);
    res.status(500).json({ message: 'Server error' });
  }
};

// function readExcel(filePath) {
//   const workbook = xlsx.readFile(filePath);
//   const sheetName = workbook.SheetNames[0];
//   const worksheet = workbook.Sheets[sheetName];
//   return xlsx.utils.sheet_to_json(worksheet);
// }
function readExcel(filePath) {
  const workbook = xlsx.readFile(filePath);

  const allSheetsData = [];

  workbook.SheetNames.forEach((sheetName) => {
    const worksheet = workbook.Sheets[sheetName];
    const sheetData = xlsx.utils.sheet_to_json(worksheet);

    allSheetsData.push({
      sheetName,
      data: sheetData,
    });
  });

  return allSheetsData;
}

export async function insertDataToMSSQL(data) {
  try {
    let pool = await connectToDatabase();

    // Fetch max values for UnitId and buId
    const result = await pool.request().query(`
      SELECT 
        ISNULL(MAX(UnitId), 1000000000) AS maxUnitId,
        ISNULL(MAX(buId), 5000) AS maxBuId
      FROM Inventory
    `);

    let unitIdCounter = result.recordset[0].maxUnitId + 1;
    let buIdCounter = result.recordset[0].maxBuId + 1;

    // Fetch all existing business units from Inventory table
    const existingBUQuery = await pool.request().query(`
      SELECT DISTINCT BusinessUnit FROM Inventory
    `);
    const existingBusinessUnits = new Set(existingBUQuery.recordset.map((row) => row.BusinessUnit));

    const encounteredBusinessUnits = new Set();

    for (let row of data) {
      const {
        'Project name': businessUnit,
        Wing: level3,
        'Unit No': unitNo,
        'Unit type': level4,
        customerName,
      } = row;
      console.log('row', row);
      const validUnitNo = unitNo ? unitNo.toString() : '';

      let currentBuId;

      if (existingBusinessUnits.has(businessUnit)) {
        // Business Unit already exists in Inventory, fetch its buId
        const existingBuIdQuery = await pool
          .request()
          .input('businessUnit', sql.NVarChar, businessUnit)
          .query(`SELECT TOP 1 buId FROM Inventory WHERE BusinessUnit = @businessUnit`);

        currentBuId = existingBuIdQuery.recordset[0]?.buId || buIdCounter;
      } else {
        if (!encounteredBusinessUnits.has(businessUnit)) {
          // First time encountering this business unit in the batch
          currentBuId = buIdCounter;
          buIdCounter++; // Increment for the next unique business unit
          encounteredBusinessUnits.add(businessUnit);
        } else {
          // Already encountered in the current batch, use the same buId
          currentBuId =
            Array.from(encounteredBusinessUnits).indexOf(businessUnit) +
            result.recordset[0].maxBuId +
            1;
        }
      }

      const checkExistingUnitQuery = await pool
        .request()
        .input('businessUnit', sql.NVarChar, businessUnit)
        .input('level3', sql.NVarChar, level3)
        .input('unitNo', sql.NVarChar, validUnitNo)
        .query(
          `SELECT 1 FROM Inventory WHERE BusinessUnit = @businessUnit AND Level3 = @level3 AND UnitNo = @unitNo`
        );

      if (checkExistingUnitQuery.recordset.length > 0) {
        console.log(`Skipping duplicate unit: ${businessUnit} - ${level3} - ${validUnitNo}`);
        continue; // Skip inserting this duplicate unit
      }
      console.log(`new unit: ${businessUnit} - ${level3} - ${validUnitNo}`);

      const query = `
        INSERT INTO Inventory (UnitId, buId, BusinessUnit, Level3, UnitNo, Level4, IsManual, CustomerName, CreatedOn)
        VALUES (@unitId, @buId, @businessUnit, @level3, @unitNo, @level4, 1, @customerName, GETDATE());
      `;
      console.log('level4', level3, ':', level4);
      await pool
        .request()
        .input('unitId', sql.BigInt, unitIdCounter)
        .input('buId', sql.Int, currentBuId)
        .input('businessUnit', sql.NVarChar, businessUnit)
        .input('level3', sql.NVarChar, level3)
        .input('unitNo', sql.NVarChar, validUnitNo)
        .input('level4', sql.NVarChar, level4)
        .input('customerName', sql.NVarChar, customerName)
        .query(query);

      unitIdCounter++;
    }

    return 'Inventory Data imported successfully!';
  } catch (err) {
    console.error('Error inserting data:', err);
    throw new Error('Error inserting data into the database: ' + err.message);
  }
}

function cleanMobileNumber(mobile) {
  if (!mobile) return '';
  let primaryNumber = mobile.includes('/') ? mobile.split('/')[0].trim() : mobile.trim();

  if (primaryNumber.startsWith('+91')) {
    primaryNumber = primaryNumber.slice(3);
  }

  return primaryNumber;
}

export async function importSignUpCustomers(data) {
  try {
    let pool = await connectToDatabase();

    // Fetch max values for UnitId and buId
    const result = await pool.request().query(`
      SELECT 
        ISNULL(MAX(UnitId), 1000000000) AS maxUnitId,
        ISNULL(MAX(buId), 5000) AS maxBuId
      FROM Inventory
    `);

    let unitIdCounter = result.recordset[0].maxUnitId + 1;
    let buIdCounter = result.recordset[0].maxBuId + 1;

    // Fetch all existing business units, wings, and unit numbers
    const existingBUQuery = await pool.request().query(`
      SELECT buId, UnitId, BusinessUnit, Level3 AS Wing, UnitNo
      FROM Inventory
    `);

    const businessUnitMap = new Map();
    const unitMap = new Map();

    existingBUQuery.recordset.forEach((row) => {
      const key = `${row.BusinessUnit}_${row.Wing}_${row.UnitNo}`; // Unique key for lookup
      businessUnitMap.set(row.BusinessUnit, row.buId);
      unitMap.set(key, row.UnitId);
    });

    for (let row of data) {
      const { Name, Mobile, Email, Project, Wing, Unit, 'Unit Type': level4, PAN } = row;

      if (!Mobile || Mobile.toString().trim() === '' || !PAN || PAN.trim() === '') {
        logger.info(`Mobile or PAN not found for ${Name}`);
        continue;
      }

      // Check if customer already exists by PAN
      const existingCustomerQuery = await pool.request().input('PAN', sql.NVarChar, PAN).query(`
          SELECT TOP 1 PAN FROM sign_up_customers WHERE PAN = @PAN
        `);

      let buId;
      let unitId;
      const unitKey = `${Project}_${Wing}_${Unit}`;

      if (businessUnitMap.has(Project)) {
        buId = businessUnitMap.get(Project);

        if (unitMap.has(unitKey)) {
          // If the same Wing and UnitNo exist, use the existing unitId
          unitId = unitMap.get(unitKey);

          await pool
            .request()
            .input('unitId', sql.BigInt, unitId)
            .input('level4', sql.NVarChar, level4).query(`
              Update Inventory set Level4 = @level4
              WHERE UnitId = @unitId
            `);
        } else {
          // If the Wing and UnitNo do not exist, assign a new unitId
          unitId = unitIdCounter;
          unitIdCounter++;

          await pool
            .request()
            .input('unitId', sql.BigInt, unitId)
            .input('buId', sql.Int, buId)
            .input('businessUnit', sql.NVarChar, Project)
            .input('level3', sql.NVarChar, Wing)
            .input('unitNo', sql.NVarChar, Unit.toString())
            .input('level4', sql.NVarChar, level4).query(`
              INSERT INTO Inventory (UnitId, buId, BusinessUnit, Level3, UnitNo, Level4, IsManual)
              VALUES (@unitId, @buId, @businessUnit, @level3, @unitNo, @level4, 1)
            `);

          // Store newly added unit in map
          unitMap.set(unitKey, unitId);
        }
      } else {
        // If project doesn't exist, insert into Inventory and get new buId and unitId
        buId = buIdCounter;
        unitId = unitIdCounter;

        await pool
          .request()
          .input('unitId', sql.BigInt, unitId)
          .input('buId', sql.Int, buId)
          .input('businessUnit', sql.NVarChar, Project)
          .input('level3', sql.NVarChar, Wing)
          .input('unitNo', sql.NVarChar, Unit.toString())
          .input('level4', sql.NVarChar, level4).query(`
            INSERT INTO Inventory (UnitId, buId, BusinessUnit, Level3, UnitNo, Level4, IsManual)
            VALUES (@unitId, @buId, @businessUnit, @level3, @unitNo, @level4, 1)
          `);

        // Store new business unit and unit in maps
        businessUnitMap.set(Project, buId);
        unitMap.set(unitKey, unitId);

        buIdCounter++;
        unitIdCounter++;
      }

      if (existingCustomerQuery.recordset.length === 0) {
        let pan_verification_body = JSON.stringify({
          id_number: PAN,
        });

        let response;
        try {
          response = await axios.post(
            'https://kyc-api.surepass.io/api/v1/pan/pan',
            pan_verification_body,
            {
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${process.env.PAN_TOKEN}`,
              },
            }
          );
        } catch (error) {
          logger.error('PAN verification error for ', Name);
          logger.error('Error : ', error.response.data);
          response = error.response;
        }

        let pan_response = response?.data;
        let panName;

        if (
          pan_response.status_code == 200 ||
          pan_response.success == true ||
          pan_response.data?.full_name != null
        ) {
          panName = pan_response.data?.full_name;

          let cleanedName = Name.replace(/^(Mr\.|Ms\.|Mrs\.)\s*/, '');

          await pool
            .request()
            .input('Name', sql.VarChar, panName ? panName : cleanedName)
            .input('Mobile', sql.VarChar, cleanMobileNumber(Mobile.toString()))
            .input('Email', sql.VarChar, Email)
            .input('Project', sql.VarChar, Project)
            .input('Wing', sql.VarChar, Wing)
            .input('Unit', sql.VarChar, Unit.toString())
            .input('PAN', sql.NVarChar, PAN)
            .input('unitId', sql.Int, unitId).query(`
            INSERT INTO sign_up_customers ([name]
            ,[mobile]
            ,[email]
            ,[project]
            ,[wing]
            ,[unit]
            ,[created_at]
            ,[pan]
            ,[unit_id])
            VALUES (@Name, @Mobile, @Email, @Project, @Wing, @Unit, GETDATE(), @PAN, @unitId)
          `);
        }
      }
    }

    logger.info(`Customers imported successfully!`);
    return 'Customers imported successfully!';
  } catch (err) {
    logger.error('Error inserting data:', err);
  }
}

// export const uploadFile = async (req, res) => {
//   try {
//     // Get file path
//     // const filePath = path.join(__dirname, '../uploads', req.file.path);
//     // const filePath = join(__dirname, '../uploads', req.file.filename);
//     const filePath = "C:/Users/Gaurav.Swant/Downloads/H2O2_Inventory_Import.xlsx";
//     // console.log("File path:", filePath);
//     // Read Excel file data
//     const excelData = readExcel(filePath);

//     // Insert data into MSSQL
//     const result = await insertDataToMSSQL(excelData);
//     // const result = await importCustomersWithBookingAndLead(excelData);

//     // const result = await importSignUpCustomers(excelData);
//     // Delete file after processing
//     // fs.unlinkSync(filePath);
//     console.log('result', result);
//     // res.status(200).send(result);
//   } catch (error) {
//     console.error(error);
//     res.status(500).send('Failed to upload file or insert data.');
//   }
// };

export const uploadFile = async (req, res) => {
  try {
    const filePath = 'C:/Users/VJ/Downloads/H2O2 Inventory Import.xlsx';

    const allSheets = readExcel(filePath);

    for (let sheet of allSheets) {
      console.log(`📄 Processing sheet: ${sheet.sheetName}`);

      if (!sheet.data || sheet.data.length === 0) {
        console.log(`⚠️ Skipping empty sheet: ${sheet.sheetName}`);
        continue;
      }

      // const result = await insertDataToMSSQL(sheet.data);
      const result = await importCustomersWithBookingAndLead(sheet.data);

      console.log(`✅ Sheet ${sheet.sheetName} done:`, result);
    }

    console.log('🎉 All sheets processed successfully');
    // res.status(200).send('All sheets imported successfully');
  } catch (error) {
    console.error(error);
    // res.status(500).send('Failed to upload file or insert data.');
  }
};

export const getInventoryUnit = async (req, res) => {
  const { wing } = req.body;

  try {
    let pool = await connectToDatabase();

    let result = await pool.request().input('wing', sql.VarChar, wing).query(`
        SELECT DISTINCT UnitNo, UnitId
        FROM Inventory inv
	    WHERE Level3 = @wing and IsManual = 1
      AND NOT EXISTS (
    SELECT 1
    FROM sign_up_customers suc
    WHERE  inv.BusinessUnit = suc.project
      AND inv.Level3 = suc.wing
	AND	inv.UnitNo = suc.unit
  AND (suc.is_approved = 1 OR suc.is_approved IS NULL)
)
        ORDER BY        
        UnitId ASC;`);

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

export const getInventoryWings = async (req, res) => {
  const { buId, role } = req.body;
  try {
    let pool = await connectToDatabase();
    // console.log('buId', buId)
    const roleCondition =
      role?.toLowerCase() == 'tenant'
        ? `and LOWER(suc.user_role) = 'tenant'`
        : `and LOWER(suc.user_role) <> 'tenant'`;

    const bookedUnitCondition =
      role?.toLowerCase() != 'tenant'
        ? `AND UnitId NOT IN (
          SELECT unit_id
          FROM customer_bookings_units cbu
           )`
        : ``;
    // Get level from Heirarchy
    const heirarchyData = await pool
      .request()
      .input('BuId', sql.Int, buId)
      .query('SELECT BuildingLevel FROM HierarchyLevelMapping WHERE BuId = @BuId');

    const buildingLevel = heirarchyData.recordset[0].BuildingLevel;

    // Validate building level dynamically
    if (!buildingLevel) {
      return res.status(400).send('Invalid building level');
    }

    // Fetch wings dynamically based on the building level
    let wingsResult = await pool
      .request()
      .input('buId', sql.Int, buId)
      .query(
        `SELECT DISTINCT ${buildingLevel}
       FROM Inventory 
       WHERE buId = @buId AND buId IS NOT NULL AND IsManual = 1;`
      );

    // console.log('wingsResult', wingsResult)

    if (!wingsResult.recordset.length) {
      return res.status(400).send('No wings found');
    }

    const wingsWithUnits = [];

    // Check if units exist for each wing
    for (const wing of wingsResult.recordset) {
      const wingName = wing[buildingLevel];
      // console.log("wingName", wingName);

      // Fetch units for the current wing
      let unitsResult = await pool
        .request()
        .input('wing', sql.VarChar, wingName)
        .input('buId', sql.Int, buId)
        .query(
          `SELECT DISTINCT UnitNo, UnitId
         FROM Inventory inv
         WHERE ${buildingLevel} = @wing
         AND buId = @buId 
         AND buId IS NOT NULL
         AND IsManual = 1
           AND NOT EXISTS (
          SELECT 1
          FROM sign_up_customers suc
          WHERE inv.UnitId = suc.unit_id
          AND (suc.is_approved = 1)
          ${roleCondition}
           )
          ${bookedUnitCondition}
         ORDER BY UnitNo ASC`
        );

      // Add the wing to the result if units are found
      if (unitsResult.recordset.length > 0) {
        // **Sort the units using natural sorting in JavaScript**
        const sortedUnits = unitsResult.recordset.sort((a, b) =>
          a.UnitNo.localeCompare(b.UnitNo, undefined, {
            numeric: true,
            sensitivity: 'base',
          })
        );

        wingsWithUnits.push({
          wing: wingName,
          units: sortedUnits,
        });
      }
    }

    if (wingsWithUnits.length === 0) {
      return res.status(400).send('No wings with units found');
    }

    res.status(200).json(wingsWithUnits);
  } catch (error) {
    console.error('Error fetching wings:', error);
    res.status(500).send('Error fetching wings');
  }
};
// --------------------------------------------------------------------------->

export const getAllLocationsPreferences = async (req, res) => {
  try {
    let pool = await connectToDatabase();
    // console.log("hitted")
    const query = `
      SELECT * FROM Location
      where is_disabled = 0;
    `;

    const result = await pool.query(query);

    res.status(200).json({
      success: true,
      data: result.recordset, // Returning all locations
    });
  } catch (error) {
    console.error('Error retrieving locations:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to retrieve locations',
      error: error.message,
    });
  }
};

export const getAllProjectPreferences = async (req, res) => {
  try {
    const { locationIds } = req.body;
    // console.log('readExcel.body',req.body )
    let pool = await connectToDatabase();

    if (!Array.isArray(locationIds) || locationIds.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'Please provide an array of locationIds.',
      });
    }

    const placeholders = locationIds.map((_, index) => `@locationId${index}`).join(', ');
    const query = `
      SELECT 
        P.project_id,
        P.project_name, 
        L.location_name,
        P.location_id,
        P.is_Disabled ,
        P.pre_rera_start_date,
        P.pre_rera_end_date,
        P.rnl_display_name
      FROM 
        Project P
      JOIN 
        Location L ON P.location_id = L.location_id
      --JOIN 
        --[projectSalesManagerRelationship] psr ON P.project_id =psr.project_id
      WHERE 
        P.location_id IN (${placeholders})
    `;

    const request = pool.request();
    locationIds.forEach((id, index) => {
      request.input(`locationId${index}`, id);
    });

    const result = await request.query(query);
    // console.log(result.recordset)
    res.status(200).json({
      success: true,
      data: result.recordset,
    });
  } catch (error) {
    console.error('Error retrieving project preferences:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to retrieve project preferences',
      error: error.message,
    });
  }
};

export const getAllApartmentAndBudget = async (req, res) => {
  try {
    const { projectIds } = req.body;
    let pool = await connectToDatabase();
    // console.log("projectIds:",projectIds)
    if (
      !Array.isArray(projectIds) ||
      projectIds.length === 0 ||
      (projectIds.length === 1 && Array.isArray(projectIds[0]) && projectIds[0].length === 0)
    ) {
      return res.status(200).json({
        success: true,
        message: 'Please provide projectId.',
      });
    }
    const query = `
      SELECT 
        A.apartment_type, 
        A.budget, 
        A.[apartment_id],
        P.project_name ,
        A.is_Disabled
      FROM 
        ApartmentPreferences A
      JOIN 
        Project P ON A.project_id = P.project_id
      WHERE 
        A.project_id IN (${projectIds.join(', ')})
    `;

    const result = await pool.request().query(query); // No need for `.input()` as we are directly injecting the IDs
    // console.log(result.recordset)
    res.status(200).json({
      success: true,
      data: result.recordset, // Returning apartments and budgets for the selected projects
    });
  } catch (error) {
    console.error('Error retrieving apartment and budget data:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to retrieve apartment and budget data',
      error: error.message,
    });
  }
};

export const getAllAppratmentTypeOfLocation = async (req, res) => {
  const { locationIds } = req.body;
  // console.log("Processing getAllAppratmentTypeOfLocation");
  // console.log("Request body:", req.body);

  if (!locationIds || !Array.isArray(locationIds) || locationIds.length === 0) {
    return res.send({
      message: 'Location IDs are required and must be an array',
      success: false,
    });
  }

  let pool = await connectToDatabase();
  try {
    const locationIdString = locationIds.map((id) => `'${id}'`).join(',');

    const query = `
      SELECT 
        A.apartment_id,
        A.apartment_type,
        A.budget,
        A.project_id,
        A.is_Disabled AS apartment_is_Disabled,
        P.project_id,
        P.project_name,
        P.location_id,
        P.is_Disabled AS project_is_Disabled
      FROM 
        Project P
      INNER JOIN 
        ApartmentPreferences A
      ON 
        P.project_id = A.project_id
      WHERE 
        P.location_id IN (${locationIdString})
        AND P.is_Disabled = 0
        AND A.is_Disabled = 0
    `;
    const result = await pool.request().query(query);
    res.send({ data: result.recordset, success: true });
  } catch (error) {
    console.error('Error fetching apartment types and budgets:', error);
    res.status(500).send({ message: 'Internal server error', success: false });
  }
};

export const DeleteApratmentType = async (req, res) => {
  const { apartmentId } = req.body;
  let pool = await connectToDatabase();
  if (!apartmentId) {
    return res.status(400).json({
      success: false,
      message: 'Apartment ID is required.',
    });
  }
  try {
    const query = `
      DELETE FROM [ApartmentPreferences]
      WHERE apartment_id = @apartmentId
    `;

    const request = pool.request();
    request.input('apartmentId', apartmentId);

    const result = await request.query(query);

    if (result.rowsAffected[0] > 0) {
      res.status(200).json({
        success: true,
        message: 'Apartment type deleted successfully.',
      });
    } else {
      res.status(404).json({
        success: false,
        message: 'Apartment type not found.',
      });
    }
  } catch (error) {
    console.error('Error deleting apartment type:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to delete apartment type.',
      error: error.message,
    });
  }
};

export const toggleProjectDisabledStatus = async (req, res) => {
  const { projectId, is_Disabled } = req.body;

  try {
    if (!projectId || is_Disabled === undefined) {
      return res.status(400).json({
        success: false,
        message: 'Please provide both projectId and is_Disabled value.',
      });
    }

    // Connect to the database
    let pool = await connectToDatabase();

    // Prepare the update query
    const query = `
      UPDATE [Project]
      SET [is_Disabled] = @is_Disabled
      WHERE project_id = @projectId;
    `;

    // Prepare the request and add parameters
    const request = pool.request();
    request.input('is_Disabled', is_Disabled ? 0 : 1);
    request.input('projectId', projectId);

    // Execute the update query
    const result = await request.query(query);

    // Check if any rows were affected
    // console.log(result)
    if (result.rowsAffected[0] === 0) {
      return res.status(404).json({
        success: false,
        message: 'Project not found.',
      });
    }

    res.status(200).json({
      success: true,
      message: 'Project status updated successfully.',
    });
  } catch (error) {
    console.error('Error updating project status:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to update project status',
      error: error.message,
    });
  }
};

export const toggleApartmentDisabledStatus = async (req, res) => {
  // console.log(req.body);
  const { apartmentId, is_Disabled } = req.body;

  try {
    // Ensure apartmentId and is_Disabled are provided
    if (!apartmentId || is_Disabled === undefined) {
      return res.status(400).json({
        success: false,
        message: 'Please provide both apartmentId and is_Disabled value.',
      });
    }

    // Connect to the database
    let pool = await connectToDatabase();

    // Prepare the update query
    const query = `
      UPDATE [ApartmentPreferences]
      SET [is_Disabled] = @is_Disabled
      WHERE [apartment_id] = @apartmentId;
    `;

    // Prepare the request and add parameters
    const request = pool.request();
    request.input('is_Disabled', is_Disabled ? 0 : 1); // Set to 1 if true, 0 if false
    request.input('apartmentId', apartmentId);

    // Execute the update query
    const result = await request.query(query);

    // Check if any rows were affected
    if (result.rowsAffected[0] === 0) {
      return res.status(404).json({
        success: false,
        message: 'Apartment not found.',
      });
    }

    res.status(200).json({
      success: true,
      message: 'Apartment status updated successfully.',
    });
  } catch (error) {
    console.error('Error updating apartment status:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to update apartment status',
      error: error.message,
    });
  }
};

export async function importCustomersWithBookingAndLead(data) {
  try {
    logger.info('Starting importCustomersWithBookingAndLead');

    let pool = await connectToDatabase();

    // // Get max counters
    // const result = await pool.request().query(`
    //   SELECT
    //     ISNULL(MAX(UnitId), 1000000000) AS maxUnitId,
    //     ISNULL(MAX(buId), 5000) AS maxBuId
    //   FROM Inventory
    // `);

    // let unitIdCounter = result.recordset[0].maxUnitId + 1;
    // let buIdCounter = result.recordset[0].maxBuId + 1;
    // logger.info(`Initial Counters, ${(unitIdCounter, buIdCounter)}`);

    // // Fetch inventory
    // const inventoryData = await pool.request().query(`
    //   SELECT buId, UnitId, BusinessUnit, Level3 AS Wing, UnitNo
    //   FROM Inventory
    // `);

    // const businessUnitMap = new Map();

    // ===== LOAD INVENTORY =====
    const inventoryData = await pool.request().query(`
      SELECT buId, UnitId, BusinessUnit, Level3 AS Wing, UnitNo, Level4
      FROM Inventory
    `);

    const unitMap = new Map();

    inventoryData.recordset.forEach((row) => {
      const key = `${row.BusinessUnit?.trim()}_${row.Wing?.trim()}_${String(row.UnitNo).trim()}`;
      unitMap.set(key, {
        unitId: row.UnitId,
        buId: row.buId,
        unitType: row.Level4,
      });
    });

    // console.log('data', data);
    logger.info(`Inventory loaded. Total units: ${inventoryData.recordset.length}`);

    for (let row of data) {
      const transaction = new sql.Transaction(pool);
      try {
        // Begin transaction
        await transaction.begin();
        logger.info('Transaction started');
        const errorRows = [];
        const {
          Name,
          Contact: Mobile,
          Email,
          'Project name': Project,
          Wing,
          'Unit No': Unit,
          'Unit type': level4,
          PAN,
        } = row;
        logger.info(`Processing row, ${(Name, Mobile, Email, Project, Wing, Unit, level4, PAN)}`);
        // console.log('{ Name, Mobile, Email, Project, Wing, Unit, level4, PAN }', {
        //   Name,
        //   Mobile,
        //   Email,
        //   Project,
        //   Wing,
        //   Unit,
        //   level4,
        //   PAN,
        // });

        // let finalName = Name?.trim() || 'NA';

        const missingFields = [];

        if (!Mobile) missingFields.push('Mobile');
        if (!Project) missingFields.push('Project');
        if (!Wing) missingFields.push('Wing');
        if (!Unit) missingFields.push('Unit');

        if (missingFields.length > 0) {
          const reason = `Missing required fields: ${missingFields.join(', ')}`;

          logger.error(`❌ ${reason}`);

          errorRows.push({
            ...row,
            Error: reason,
          });

          continue; // skip this row
        }

        if (!Mobile) {
          logger.error(`❌ Skipping row - Mobile missing, ${row}`);
          continue;
        }

        let cleanedMobile;
        if (Mobile) {
          cleanedMobile = normalizeMobileNumberWithlibPhoneNumber(String(Mobile), 'IN');
        }
        logger.info(`Mobile normalized, ${(Mobile, cleanedMobile)}`);
        const phoneNumberObj = parsePhoneNumberFromString(cleanedMobile);

        const countryCode = phoneNumberObj?.countryCallingCode
          ? `+${phoneNumberObj.countryCallingCode}`
          : '+91'; // fallback

        let floor;

        // If Unit exists, process the floor logic
        if (Unit) {
          // Extract the numeric part of the Unit (removing non-numeric characters)
          const unitNumeric = String(Unit)?.replace(/\D/g, ''); // Removes all non-numeric characters

          // If the numeric part of the Unit is valid and has more than 2 digits
          if (unitNumeric.length > 2) {
            const numericFloor = unitNumeric.slice(0, -2); // Remove the last two digits

            // Set the floor value as "FLOOR {numericFloor}"
            floor = `FLOOR ${Math.floor(parseInt(numericFloor, 10))}`;
          } else {
            // If the unit number is less than 100, use it as is
            floor = 'NA';
          }
        }
        logger.info(`Floor calculated, ${(Unit, floor)}`);

        let fetchedPAN = PAN;
        if (!fetchedPAN) {
          try {
            fetchedPAN = await getPANFromMobile(phoneNumberObj.nationalNumber); // Call SurePass API function
            console.log('Fetched PAN:', fetchedPAN);
          } catch (error) {
            console.error('Error fetching PAN:', error);
            // Add this row to error Excel (implement this function accordingly)
            await addToErrorExcel(row, 'PAN fetch failed');
            throw new Error('PAN fetch failed');
          }
        }

        let buId;
        let unitId;
        const unitKey = `${Project}_${Wing}_${Unit}`;

        // ===== GET INVENTORY FROM MAP =====
        if (!unitMap.has(unitKey)) {
          logger.error(`❌ Inventory not found for key: ${unitKey}`);
          await transaction.rollback();
          continue;
        }

        const inventory = unitMap.get(unitKey);

        unitId = inventory.unitId;
        buId = inventory.buId;

        // Optional: override unit type from inventory (recommended)
        const unitTypeFromInventory = inventory.unitType;

        logger.info(`✅ Inventory matched → unitId: ${unitId}, buId: ${buId}`);

        // ===== INVENTORY HANDLING =====
        // if (businessUnitMap.has(Project)) {
        //   buId = businessUnitMap.get(Project);

        //   if (unitMap.has(unitKey)) {
        //     unitId = unitMap.get(unitKey);
        //     logger.info(`Existing unit found ${(unitKey, unitId)}`);
        //   } else {
        //     unitId = unitIdCounter++;
        //     logger.info(`Creating new unit', ${(unitKey, unitId)}`);

        //     await transaction
        //       .request()
        //       .input('unitId', sql.BigInt, unitId)
        //       .input('buId', sql.Int, buId)
        //       .input('businessUnit', sql.NVarChar, Project)
        //       .input('wing', sql.NVarChar, Wing)
        //       .input('unitNo', sql.NVarChar, Unit?.toString())
        //       .input('unitType', sql.NVarChar, level4).query(`
        //         INSERT INTO Inventory (UnitId, buId, BusinessUnit, Level3, UnitNo, Level4, IsManual)
        //         VALUES (@unitId, @buId, @businessUnit, @wing, @unitNo, @unitType, 1)
        //       `);
        //     logger.info(`Unit inserted successfully, ${unitId}`);

        //     unitMap.set(unitKey, unitId);
        //   }
        // } else {
        //   buId = buIdCounter++;
        //   unitId = unitIdCounter++;
        //   logger.info(`Creating new business unit + unit, ${(Project, buId, unitId)}`);

        //   await transaction
        //     .request()
        //     .input('unitId', sql.BigInt, unitId)
        //     .input('buId', sql.Int, buId)
        //     .input('businessUnit', sql.NVarChar, Project)
        //     .input('wing', sql.NVarChar, Wing)
        //     .input('unitNo', sql.NVarChar, Unit?.toString())
        //     .input('unitType', sql.NVarChar, level4).query(`
        //       INSERT INTO Inventory (UnitId, buId, BusinessUnit, Level3, UnitNo, Level4, IsManual)
        //       VALUES (@unitId, @buId, @businessUnit, @wing, @unitNo, @unitType, 1)
        //     `);
        //   logger.info(`Business unit + unit inserted, ${(buId, unitId)}`);

        //   businessUnitMap.set(Project, buId);
        //   unitMap.set(unitKey, unitId);
        // }

        // ===== CHECK EXISTING CUSTOMER =====
        const existingCustomer = await transaction
          .request()
          .input('PAN', sql.NVarChar, fetchedPAN)
          .query(`SELECT TOP 1 id FROM customers WHERE PAN = @PAN`);

        let customerId;

        const rmMapping = {
          B1: { rm_id: 79, rm_name: 'Sanket Bhor' },
          B3: { rm_id: 79, rm_name: 'Sanket Bhor' },
          C1: { rm_id: 79, rm_name: 'Sanket Bhor' },

          D2: { rm_id: 82, rm_name: 'Kahmira Yadav' },
          D3: { rm_id: 82, rm_name: 'Kahmira Yadav' },
          J1: { rm_id: 82, rm_name: 'Kahmira Yadav' },
          J2: { rm_id: 82, rm_name: 'Kahmira Yadav' },
        };

        const rmDetails = rmMapping[Wing] || {
          rm_id: 97,
          rm_name: 'Default RM',
        };

        const rm_id = rmDetails.rm_id;
        const rm_display_name = rmDetails.rm_name;

        let panName;

        if (existingCustomer.recordset.length === 0) {
          // ===== CREATE CUSTOMER =====

          let pan_verification_body = JSON.stringify({
            id_number: fetchedPAN,
          });

          let response;
          try {
            response = await axios.post(
              'https://kyc-api.surepass.io/api/v1/pan/pan',
              pan_verification_body,
              {
                headers: {
                  'Content-Type': 'application/json',
                  Authorization: `Bearer ${process.env.PAN_TOKEN}`,
                },
              }
            );
          } catch (error) {
            logger.error('PAN verification error:', error.response.data);
            response = error.response;
          }

          let pan_response = response?.data;
          let pan_verified = false;

          // console.log('pan_response', pan_response)

          if (
            pan_response.status_code == 200 ||
            pan_response.success == true ||
            pan_response.data?.full_name != null
          ) {
            panName = pan_response.data?.full_name;
            pan_verified = true;

            const customerInsert = await transaction
              .request()
              .input('name', sql.NVarChar, panName)
              .input('mobile', sql.NVarChar, cleanedMobile)
              .input('email', sql.NVarChar, Email || '')
              .input('rm_id', sql.Int, rm_id)
              .input('rm_display_name', sql.NVarChar, rm_display_name)
              .input('country_code', sql.NVarChar, countryCode.replace('+', ''))
              .input('PAN', sql.NVarChar, fetchedPAN)
              .input('pan_verified', sql.Int, pan_verified).query(`
              INSERT INTO customers (
                name, mobile, email, PAN, pan_verified,
                created_at, is_verified, approved_by_rm,
                is_bonus_availed, country_code, role, rm_id, rm_display_name
              )
              OUTPUT INSERTED.id
              VALUES (
                @name, @mobile, @email, @PAN, @pan_verified,
                GETDATE(), 1, @rm_id, 0, @country_code, 'CUSTOMER', @rm_id, @rm_display_name
              )
            `);
            logger.info(`Creating new customer, ${(panName, fetchedPAN)}`);

            customerId = customerInsert.recordset[0].id;
            logger.info(`Customer created', ${customerId}`);

            // Check if a customer contact with the same PAN and Mobile exists
            const existingContact = await transaction
              .request()
              .input('mobile', sql.NVarChar, cleanedMobile).query(`
                    SELECT TOP 1 id 
                    FROM customer_contacts 
                    WHERE  mobile = @mobile
                  `);
            // If no contact exists for this PAN and Mobile, insert a new contact
            if (existingContact.recordset.length === 0) {
              await transaction
                .request()
                .input('customer_id', sql.Int, customerId)
                .input('mobile', sql.NVarChar, cleanedMobile)
                .input('email', sql.NVarChar, Email || '')
                .input('PAN', sql.NVarChar, fetchedPAN)
                .input('country_code', sql.NVarChar, countryCode.replace('+', ''))
                .input('unit_id', sql.Int, unitId).query(`
              INSERT INTO customer_contacts (
                customer_id, mobile, email, PAN, unit_id, created_at, country_code
              )
              VALUES (@customer_id, @mobile, @email, @PAN, @unit_id, GETDATE(), @country_code)
            `);
            } else {
              const reason = `mobile already assigned for customer: ${cleanedMobile}`;

              logger.error(`❌ ${reason}`);

              await addToErrorExcel(row, reason);
            }
            // ===== GLOBAL BOOKING DUPLICATE CHECK =====
            const existingBookingGlobal = await transaction
              .request()
              .input('project', sql.NVarChar, Project)
              .input('wing', sql.NVarChar, Wing)
              .input('unit_no', sql.NVarChar, String(Unit)).query(`
                    SELECT TOP 1 id 
                    FROM customer_bookings_units 
                    WHERE project = @project 
                      AND wing = @wing 
                      AND unit_no = @unit_no
                  `);

            if (existingBookingGlobal.recordset.length > 0) {
              const reason = `Unit already booked for Project: ${Project}, Wing: ${Wing}, Unit: ${Unit}`;

              logger.error(`❌ ${reason}`);

              await addToErrorExcel(row, reason);

              await transaction.rollback();
              continue;
            }

            // ===== CUSTOMER BOOKING UNIT =====
            const bookingInsert = await transaction
              .request()
              .input('customer_id', sql.Int, customerId)
              .input('unit_id', sql.Int, unitId)
              .input('buId', sql.Int, buId)
              .input('project', sql.NVarChar, Project)
              .input('wing', sql.NVarChar, Wing)
              .input('unit_no', sql.NVarChar, String(Unit))
              .input('unit_type', sql.NVarChar, unitTypeFromInventory)
              .input('wing_column', sql.NVarChar, Wing)
              .input('floor', sql.NVarChar, floor)
              .input('PAN', sql.NVarChar, fetchedPAN).query(`
              INSERT INTO customer_bookings_units (
                customer_id, unit_id, BUId, project, wing, unit_no, unit_type, PAN, created_at, floor
              )
              OUTPUT INSERTED.id
              VALUES (
                @customer_id, @unit_id, @buId, @project, @wing_column, @unit_no, @unit_type, @PAN, GETDATE(), @floor
              )
            `);

            const customerBookingUnitId = bookingInsert.recordset[0].id;

            await transaction
              .request()
              .input('customerBookingUnitId', sql.Int, customerBookingUnitId)
              .input('customer_id', sql.Int, customerId)
              .query(
                `update customers set customer_id = @customer_id , customer_booking_unit_id = @customerBookingUnitId where id = @customer_id`
              );
          } else {
            const reason = `PAN verification failed for mobile: ${cleanedMobile}`;

            logger.error(`❌ ${reason}`);
            await addToErrorExcel(row, reason);
            await transaction.rollback();
            continue;
          }
        } else {
          console.log('Existing customer found with PAN, ID:', existingCustomer.recordset[0].id);
          customerId = existingCustomer.recordset[0].id;
          // Check if a customer contact with the same PAN and Mobile exists
          const existingContact = await transaction
            .request()
            .input('mobile', sql.NVarChar, cleanedMobile)
            .input('PAN', sql.NVarChar, fetchedPAN).query(`
                    SELECT TOP 1 id 
                    FROM customer_contacts 
                    WHERE PAN = @PAN AND mobile = @mobile
                  `);
          // If no contact exists for this PAN and Mobile, insert a new contact
          if (existingContact.recordset.length === 0) {
            await transaction
              .request()
              .input('customer_id', sql.Int, customerId)
              .input('mobile', sql.NVarChar, cleanedMobile)
              .input('email', sql.NVarChar, Email || '')
              .input('PAN', sql.NVarChar, fetchedPAN)
              .input('country_code', sql.NVarChar, countryCode.replace('+', ''))
              .input('unit_id', sql.Int, unitId).query(`
                      INSERT INTO customer_contacts (
                        customer_id, mobile, email, PAN, unit_id, created_at, country_code
                        )
                      VALUES (@customer_id, @mobile, @email, @PAN, @unit_id, GETDATE(), @countryCode)
                    `);
            logger.info(
              `New customer contacts inserted for the exiasting customer mobile: ${cleanedMobile}, customer id: ${customerId}`
            );
          }

          // ===== GLOBAL BOOKING DUPLICATE CHECK =====
          const existingBookingGlobal = await transaction
            .request()
            .input('project', sql.NVarChar, Project)
            .input('wing', sql.NVarChar, Wing)
            .input('unit_no', sql.NVarChar, String(Unit)).query(`
                    SELECT TOP 1 id 
                    FROM customer_bookings_units 
                    WHERE project = @project 
                      AND wing = @wing 
                      AND unit_no = @unit_no
                  `);

          if (existingBookingGlobal.recordset.length > 0) {
            const reason = `Unit already booked for Project: ${Project}, Wing: ${Wing}, Unit: ${Unit}`;

            logger.error(`❌ ${reason}`);

            await addToErrorExcel(row, reason);

            await transaction.rollback();
            continue;
          }

          // If no matching booking exists, insert a new booking for the customer
          if (existingBookingGlobal.recordset.length === 0) {
            await transaction
              .request()
              .input('customer_id', sql.Int, customerId)
              .input('unit_id', sql.Int, unitId)
              .input('buId', sql.Int, buId)
              .input('project', sql.NVarChar, Project)
              .input('wing', sql.NVarChar, Wing)
              .input('unit_no', sql.NVarChar, String(Unit))
              .input('unit_type', sql.NVarChar, unitTypeFromInventory)
              .input('floor', sql.NVarChar, floor)
              .input('PAN', sql.NVarChar, fetchedPAN).query(`
                      INSERT INTO customer_bookings_units (
                        customer_id, unit_id, BUId, project, wing, unit_no, unit_type, PAN, created_at, floor
                      )
                      VALUES (
                        @customer_id, @unit_id, @buId, @project, @wing, @unit_no, @unit_type, @PAN, GETDATE(), @floor
                      )
                    `);

            logger.info(
              `New customer bookings units inserted for the exiasting customer, customer id: ${customerId}`
            );
          }
          // ===== INSERT INTO CUSTOMER BOOKING UNITS (EXISTING CUSTOMER) =====
        }

        // Commit the transaction after all inserts/updates
        await transaction.commit();

        try {
          console.log('Adding lead to sales app for customer:', panName);
          // ===== SELF LEAD (H2O2 PROJECT) =====
          const leadResult = await addH2O2SelfLeadToSalesApp({
            referralName: panName || Name,
            email: Email || '',
            countryCode: countryCode,
            mobileNo: cleanedMobile,
            userId: customerId,
            unitId: unitId,
            referredBy: panName,
            referredByMobile: cleanedMobile.replace('+', ''),
            referredByEmail: Email || '',
            referredByCountryCode: countryCode,
            projectName: 'H 202', //Project, //'H 202', // IMPORTANT share correct name and project ID ACCORDING TO THE PROJECT TABLE
            projectId: buId, //buId, //35,
            apartmentPreference: '3 BHK',
            locationPreference: 'Hadapsar',
            budget: '1.50 CR TO 2.25 CR',
            rmId: rm_id,
            leadRelationship: 'Self',
            type: 'CUSTOMER',
            customerBookingUnitId: unitId,
          });

          if (!leadResult || leadResult.error) {
            logger.error(`❌ Lead creation failed, ${panName}`);
            // throw new Error(`Failed to add lead for ${Name}`);
          } else {
            logger.info(`Lead created successfully', ${customerId}`);
          }
        } catch (leadError) {
          // if (!leadError?.message?.includes('Request failed to complete in 30000ms')) {
          console.error(`Error processing lead for ${panName}: ${leadError.message}`);
          // }
          // await transaction.rollback(); // Rollback the transaction if lead registration fails
          // continue; // Skip this row and continue with the next
        }
      } catch (rowError) {
        console.error(`Error processing row: ${JSON.stringify(row)} - Error: ${rowError.message}`);
        await addToErrorExcel(row, rowError.message);
        await transaction.rollback(); // Rollback the transaction if any error occurs
        continue; // Skip to the next row
      }
    }

    return 'Customers imported successfully with booking & self-leads';
  } catch (err) {
    logger.error(`🔥 Fatal error in importCustomersWithBookingAndLead', ${err.message}`);
    console.error('Error:', err);
  }
}

async function getPANFromMobile(mobile) {
  if (!mobile) {
    throw new Error('Mobile number is required to fetch PAN');
  }
  let fetchPanByMobileBody = JSON.stringify({ mobile });
  let response;
  try {
    response = await axios.post(
      'https://kyc-api.aadhaarapi.io/api/v1/prefill/prefill-by-mobile',
      fetchPanByMobileBody,
      {
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${process.env.PAN_TOKEN}`,
        },
      }
    );

    if (
      response.data.status_code == 200 ||
      response.data.success == true ||
      response.data?.data?.details?.identity_info?.pan_number[0]?.id_number != null
    ) {
      return response.data?.data?.details?.identity_info?.pan_number[0]?.id_number;
    } else {
      throw new Error('PAN not found for the provided mobile number');
    }
  } catch (error) {
    throw new Error(
      `Error fetching PAN from mobile: ${error.response?.data?.message || error.message}`
    );
  }
}

function registerLeadAsync(body) {
  console.log('registerLeadAsync called');
  return new Promise((resolve, reject) => {
    try {
      registerLead(
        { body },
        {
          status: () => ({
            send: (response) => {
              console.log('Controller Response:', response);
              resolve(response);
            },
          }),
        }
      );
    } catch (err) {
      reject(err);
    }
  });
}

async function addH2O2SelfLeadToSalesApp(body) {
  // console.log('body: 123456', body);
  return await registerLeadAsync(body);
}
