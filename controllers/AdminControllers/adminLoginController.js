import sql from 'mssql';
import connectToDatabase from '../../db/dbConfig.js';
import { encryptData, decryptData } from '../../utils/encryptDecrypt.js';
import { sendResetPasswordEmail } from '../../services/emailService.js';
import bcrypt from 'bcrypt';
import generateToken from '../../utils/generateJwt.js';
import multer from 'multer';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { dirname } from 'path';
import { rnlProfilingFormSkipWhatsAppMessage } from '../../apis/whatsAppApi.js';
import { rnlProfilingFormSkipEmail } from '../../services/emailService.js';
import { syncDailyCustomers, syncDailyInventories } from '../../cron/cron.js';
import { logGlobalEvent } from '../LogController/logController.js';
const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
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
      return res.status(404).json({ message: 'Invalid Email' });
    }

    const user = result.recordset[0];

    const isPasswordValid = await bcrypt.compare(password, user.password);
    if (!isPasswordValid) {
      return res.status(401).json({ message: 'Invalid password' });
    }

    // Generate JWT token
    const token = generateToken(user.id, user.email, user.role);

    res.status(200).json({ token: token, message: 'success', data: user });
  } catch (error) {
    res.status(500).json({ message: 'Error logging in', error });
    console.error(error);
  }
};

//forgot password rm
export const forgotPassword = async (req, res) => {
  const { email } = req.body;

  if (!email) return res.status(400).json({ message: 'Email is required' });

  try {
    const pool = await connectToDatabase();
    const result = await pool
      .request()
      .input('email', email)
      .query('SELECT id, email, role FROM admin_users WHERE email = @email');

    if (result.recordset.length === 0) {
      return res.status(404).json({ message: 'No user found with this email' });
    }

    const user = result.recordset[0];

    if (user.role !== 'RM') {
      return res.status(403).json({
        message: 'Password reset allowed only for Relationship Managers (RM)',
      });
    }

    // Create reset link with encrypted user ID and email
    const encryptedData = encryptData(`${user.id}_${user.email}`);
    // const resetLink = `https://${process.env.DOMAIN_NAME}/reset-password/${encodeURIComponent(encryptedData)}`;
    const resetLink = `https://vjoneparivaar.com/reset-password/${encodeURIComponent(encryptedData)}`;
    // ✅ SEND EMAIL HERE
    await sendResetPasswordEmail({
      destination: user.email,
      name: user.email,
      resetLink,
    });

    return res.status(200).json({ message: 'Password reset link sent to email' });
  } catch (error) {
    console.error('Error in forgotPassword:', error);
    return res.status(500).json({ message: 'Internal Server Error', error: error.message });
  }
};

//reset password rm
export const resetPassword = async (req, res) => {
  const { encryptedId } = req.params;
  const { newPassword } = req.body;

  if (!encryptedId || !newPassword) {
    return res.status(400).json({ message: 'Invalid request' });
  }

  try {
    const decrypted = decryptData(decodeURIComponent(encryptedId)); // Format: "userId_email"
    const [id, email] = decrypted.split('_');

    const pool = await connectToDatabase();
    const result = await pool
      .request()
      .input('id', id)
      .query('SELECT id, email, role FROM admin_users WHERE id = @id');

    if (result.recordset.length === 0) {
      return res.status(404).json({ message: 'User not found' });
    }

    const user = result.recordset[0];

    if (user.role !== 'RM') {
      return res.status(403).json({ message: 'Admins are not allowed to reset via link' });
    }

    const hashedPassword = await bcrypt.hash(newPassword, 10);

    await pool
      .request()
      .input('id', id)
      .input('password', hashedPassword)
      .query('UPDATE admin_users SET password = @password WHERE id = @id');

    return res.status(200).json({ message: 'Password reset successful' });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ message: 'Error resetting password', error });
  }
};

const rootDir = path.dirname(path.dirname(__dirname));
const uploadDirectory = path.join(rootDir, 'uploads', 'profile_image');

// console.log("Root Directory:", rootDir);
// console.log("uploadDirectory", uploadDirectory);

// Ensure the directory exists
const ensureDirectoryExists = () => {
  if (!fs.existsSync(uploadDirectory)) {
    fs.mkdirSync(uploadDirectory, { recursive: true }); // Create the directory if it doesn't exist
  }
};
// Storage and file filter for multer
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    ensureDirectoryExists(); // Ensure directories exist before uploading
    cb(null, uploadDirectory); // Use the 'profile_image' directory
  },
  filename: (req, file, cb) => {
    const currentDate = new Date()
      .toLocaleDateString('en-GB', { timeZone: 'Asia/Kolkata' })
      .replace(/\//g, '-'); // Replaces '/' with '-' to make it a valid filename

    const extension = path.extname(file.originalname);
    const fileName = `_${currentDate}${extension}`;
    cb(null, fileName);
  },
});

const fileFilter = (req, file, cb) => {
  const allowedTypes = [
    // "application/pdf",
    'image/jpeg',
    'image/jpg',
    'image/png',
    'image/webp',
  ];
  if (allowedTypes.includes(file.mimetype)) {
    cb(null, true);
  } else {
    cb(new Error('Invalid file type. Only JPG, JPEG, WEBP and PNG are allowed.'));
  }
};

// Multer instance
const upload = multer({ storage, fileFilter }).fields([{ name: 'profileimage' }]);

export const createAdminWithFile = (req, res) => {
  upload(req, res, async (err) => {
    if (err instanceof multer.MulterError) {
      console.error('error uploading', err.message);
      return res.status(400).json({ message: err.message });
    } else if (err) {
      console.error('error uploading', err.message);
      return res.status(500).json({ message: err.message });
    }

    try {
      // Create the admin user
      const adminUser = await createAdminUser(req, res);

      // Update the file name with the newly created admin ID
      const files = req.files['profileimage'];
      if (files && files.length > 0) {
        const profileImage = files[0];
        const extension = path.extname(profileImage.originalname);

        const newFileName = `${adminUser.id}_${new Date().toLocaleDateString('en-GB', { timeZone: 'Asia/Kolkata' }).replace(/\//g, '-')}${extension}`;

        const oldPath = profileImage.path;
        const newPath = path.join(uploadDirectory, newFileName); //profile_image/uploadDirectory

        // Rename the file
        fs.renameSync(oldPath, newPath);
      }

      res.status(201).json({
        success: true,
        message: 'User created successfully',
        user: adminUser,
      });
    } catch (error) {
      return res.status(500).json({ message: 'Error creating admin user', error });
    }
  });
};

// Route for creating admin user

export const createAdminUser = async (req, res) => {
  const { email, password, first_name, last_name, role, parent_id, mobileNo } = req.body;

  // console.log("req.body", req.body);

  try {
    // Check for missing fields
    if (!email || !password || !first_name || !last_name || !role || !parent_id || !mobileNo) {
      return res.status(400).json({ success: false, message: 'All fields are mandatory' });
    }

    // Check if the email or mobile number already exists
    let pool = await connectToDatabase();
    let checkExisting = await pool
      .request()
      .input('email', email)
      .input('mobileNo', mobileNo)
      .query('SELECT * FROM admin_users WHERE email = @email OR mobileNo = @mobileNo');

    if (checkExisting.recordset.length > 0) {
      return res.status(400).json({
        success: false,
        message: 'RM with the same email or mobile number already exists.',
      });
    }

    // Hash the password
    const hashedPassword = await bcrypt.hash(password, 5);

    // Insert the user data (without profile image) into the database
    let result = await pool
      .request()
      .input('username', null)
      .input('email', email)
      .input('password', hashedPassword)
      .input('first_name', first_name)
      .input('last_name', last_name)
      .input('role', role)
      .input('parent_id', parent_id)
      .input('mobileNo', mobileNo).query(`
        INSERT INTO admin_users (username, email, password, first_name, last_name, role, parent_id, mobileNo, created_at) 
        OUTPUT INSERTED.* 
        VALUES (@username, @email, @password, @first_name, @last_name, @role, @parent_id, @mobileNo, CURRENT_TIMESTAMP)
      `);

    // The `result` will contain the inserted user
    const createdUser = result.recordset[0];

    // Handle the profile image if present
    const profileImageDocument = req.files.profileimage ? req.files.profileimage[0].filename : null;

    // If a profile image was uploaded, update the user with the image path
    if (profileImageDocument && createdUser) {
      const rmid = createdUser.id; // This is the rmid (user ID) we will use for the file name

      // Split the uploaded filename to extract the timestamp part (e.g., '03-12-2024_16-00-45.jpg')
      const fileExtension = path.extname(profileImageDocument); // Get file extension
      const fileNameWithoutExtension = path.basename(profileImageDocument, fileExtension); // Get filename without extension

      // Construct the new filename by replacing the old user ID with the new createdUser.id
      const newFileName = `${rmid}${fileNameWithoutExtension}${fileExtension}`;

      // Update the profile image filename in the database
      let updateResult = await pool
        .request()
        .input('profileimage', newFileName) // Use the newly generated filename
        .input('userId', rmid) // Update the profile image for the created user
        .query(`
        UPDATE admin_users 
        SET profile_image = @profileimage 
        WHERE id = @userId
      `);
      if (updateResult.rowsAffected[0] > 0) {
        // console.log('Profile image path updated successfully.');
      }
    }

    return createdUser;
  } catch (error) {
    console.error('Error creating user:', error);
    return res.status(500).json({
      success: false,
      message: 'Error creating user',
      error: error.message,
    });
  }
};

// export const createAdminUser = async (req, res) => {
//   const {
//     username,
//     email,
//     password,
//     first_name,
//     last_name,
//     role,
//     parent_id,
//     mobileNo,
//   } = req.body;

//   const profileImageDocument = req.files?.profileimage
//   ? req.files.profileimage[0].path
//   : null;

//   console.log("profileImageDocument req====>", req.files);
//   console.log("profileImageDocument====>", profileImageDocument);

//   try {
//     // Check for missing fields
//     if (
//       // !username ||
//       !email ||
//       !password ||
//       !first_name ||
//       !last_name ||
//       !role ||
//       !parent_id ||
//       !mobileNo
//     ) {
//       return res
//         .status(400)
//         .json({ success: false, message: "All fields are mandatory" });
//     }
//    // Connect to the database and insert the new admin user
//    let pool = await connectToDatabase();

//     let checkExisting = await pool
//       .request()
//       .input("email", email)
//       .input("mobileNo", mobileNo)
//       .query(
//         "SELECT * FROM admin_users WHERE email = @email OR mobileNo = @mobileNo"
//       );

//     // If a record exists with the same email or mobile number, return an error
//     if (checkExisting.recordset.length > 0) {
//       return res.status(400).json({
//         success: false,
//         message:
//           "RM with the same email or mobile number already exists.",
//       });
//     }
//     // Hash the password
//     const hashedPassword = await bcrypt.hash(password, 5);

//     let result = await pool
//       .request()
//       .input("username", null)
//       .input("email", email)
//       .input("password", hashedPassword)
//       .input("first_name", first_name)
//       .input("last_name", last_name)
//       .input("role", role)
//       .input("parent_id", parent_id)
//       .input("mobileNo", mobileNo)
//       .query(
//         "INSERT INTO admin_users (username, email, password, first_name, last_name, role, parent_id, mobileNo, created_at) OUTPUT INSERTED.* VALUES (@username, @email, @password, @first_name, @last_name, @role, @parent_id, @mobileNo, CURRENT_TIMESTAMP)"
//       );

//     // The `result` will contain the inserted user
//     const createdUser = result.recordset[0];

//     // Send success response
//     return res.status(201).json({
//       success: true,
//       message: "User created successfully",
//       user: createdUser,
//     });
//   } catch (error) {
//     console.error("Error creating user:", error); // Log the actual error
//     // Send error response
//     return res.status(500).json({
//       success: false,
//       message: "Error creating user",
//       error: error.message,
//     });
//   }
// };

export const addAdminUserProjects = async (req, res) => {
  const adminUsersProjectsData = req.body;
  const userId = adminUsersProjectsData[0].userId || null;
  const userRole = adminUsersProjectsData[0].userRole || null;

  console.log('adminUsersProjectsData', adminUsersProjectsData);
  const startTime = Date.now();
  let insertRmResult = null;
  // console.log("adminUsersProjectsData: ", adminUsersProjectsData);
  try {
    let pool = await connectToDatabase();

    const queries = adminUsersProjectsData
      .map((data) => {
        return `
          INSERT INTO admin_users_projects (admin_user_id, project_id, project_name, wing_name)
          OUTPUT
              inserted.id AS inserted_id,
              inserted.admin_user_id,
              inserted.project_id,
              inserted.project_name,
              inserted.wing_name
          VALUES (${data.admin_user_id}, ${data.project_id}, '${data.project_name}', '${data.wing_name}');
        `;
      })
      .join('');

    // console.log(queries);

    insertRmResult = await pool.request().query(queries);
    const insertedRecords = insertRmResult?.recordsets || [];
    // console.log('insertedRecords', insertedRecords);
    //---MAPPING RM ID TO CUSTOMER LOGIC STARTS HERE-------------------------------------

    // Extract unique project_ids
    const projectIds = [...new Set(adminUsersProjectsData.map((item) => item.project_id))];

    // Extract unique wing_names
    const wingNames = [...new Set(adminUsersProjectsData.map((item) => item.wing_name))];

    // console.log(projectIds); // [124, 118, 121]
    // console.log(wingNames); // ['TOWER 1', 'TOWER 2', 'BUILDING C1-C2', 'T5', 'T6']

    // Get all the pans of customers matching with BU_ID and WING_NAME
    const selectPANQuery = `
      SELECT DISTINCT PAN
      FROM customer_bookings_units
      WHERE BUId IN (${projectIds.join(',')})
      AND wing IN (${wingNames.map((wing) => `'${wing}'`).join(',')});
    `;

    // console.log("Select Query: ", selectPANQuery);
    const result = await pool.request().query(selectPANQuery);
    // console.log("PANs: ", result.recordset);

    // -------Update customer table for all the above PANs, Add RM_ID to them----------
    const adminUserId = adminUsersProjectsData[0].admin_user_id;
    const adminUserName = adminUsersProjectsData[0].admin_user_name;
    // console.log("Admin User ID: ", adminUserId);
    // console.log("Admin User Name: ", adminUserName);
    // Assuming you already have the PANs array from previous step
    const pans = result.recordset;
    const panList = pans.map((panObj) => panObj.PAN);

    // Fire update query to add rm_id and name
    // const updateQuery = `
    //   UPDATE customers
    //   SET rm_id = ${adminUserId}, rm_display_name = '${adminUserName}'
    //   WHERE PAN IN (${panList.map((pan) => `'${pan}'`).join(',')});
    // `;

    // console.log("Update Query: ", updateQuery);
    // await pool.request().query(updateQuery);

    //---ENDS HERE---------------------------------------------------------------------

    // GLOBAL LOGS  ----------------------------------
    // 🟩 Logger for success event
    // Log for each entry
    for (const record of insertedRecords) {
      const loggerSuccessBody = {
        application: 'ReferralApp',
        environment: process.env.NODE_ENV || 'development',
        correlation_id: null,
        user_id: userId || null,
        user_role: userRole || null,
        event_type: 'INSERT',
        entity_type: 'admin_users_projects',
        entity_id: record[0]?.inserted_id,
        action: 'INSERT_NEW_RM_PROJECT_MAPPING',
        request_data: JSON.stringify(record),
        response_data: JSON.stringify(record),
        old_values: null,
        new_values: JSON.stringify({ record }),
        status_code: 201,
        duration_ms: Date.now() - startTime,
        remarks: `RM (${adminUsersProjectsData[0].admin_user_name}) assigned to ${record[0]?.project_name} - ${record[0]?.wing_name}`,
        severity: 'INFO',
        changed_by: 'system',
      };

      await logGlobalEvent(loggerSuccessBody);
    }

    res.status(201).json({
      success: true,
      message: 'Projects and wings associated with user successfully.',
    });
  } catch (error) {
    console.error(error);

    const failedRecords = insertRmResult?.recordset || adminUsersProjectsData;
    await Promise.all(
      failedRecords.map(async (record) => {
        try {
          const loggerErrorBody = {
            application: 'ReferralApp',
            environment: process.env.NODE_ENV || 'development',
            correlation_id: null,
            user_id: userId || null,
            user_role: userRole || null,
            event_type: 'INSERT',
            entity_type: 'admin_users_projects',
            entity_id: record[0]?.inserted_id || null,
            action: 'INSERT_NEW_RM_PROJECT_MAPPING',
            request_data: JSON.stringify(record),
            response_data: null,
            status_code: 500,
            duration_ms: Date.now() - startTime,
            error_message: JSON.stringify(error.message),
            remarks: `Failed to insert RM mapping for project "${record[0]?.project_name}" and wing "${record[0]?.wing_name}".`,
            severity: 'ERROR',
            changed_by: 'system',
          };
          await logGlobalEvent(loggerErrorBody);
        } catch (logErr) {
          console.error('Error while logging failure event:', logErr.message);
        }
      })
    );
    res.status(500).json({ success: false, error: 'Failed to insert admin user projects' });
  }
};

export const getAllProjects = async (req, res) => {
  try {
    let pool = await connectToDatabase();

    let result = await pool
      .request()
      .query(`select distinct  [project] as name, [BUId]  from [customer_bookings_units]`);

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

    let result = await pool.request().input('projectId', sql.Int, projectId)
      .query(`  SELECT distinct
      [wing]
  FROM [customer_bookings_units] where BUId=@projectId`);

    // console.log(result.recordset)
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

export const getAllRmByAdminId = async (req, res) => {
  const { id: parentId, project, wing, search, page = 1, pageSize = 10 } = req.body;

  try {
    let pool = await connectToDatabase();
    let baseQuery = `
      FROM 
        admin_users au
    `;
    if (project) {
      baseQuery += `
        INNER JOIN 
          admin_users_projects aup 
        ON 
          au.id = aup.admin_user_id 
        WHERE 
          aup.project_name = @project
      `;
      if (wing) {
        baseQuery += ` AND aup.wing_name = @wing`;
      }
    } else {
      baseQuery += `
        WHERE 
          au.role = 'RM' 
          or au.role = 'CRM'
          AND au.parent_id = @parentId
      `;
    }
    if (search && search.trim() !== '') {
      baseQuery += `
        AND (CONCAT(au.first_name, ' ', au.last_name) LIKE '%' + @search + '%' 
          OR au.first_name LIKE '%' + @search + '%' 
          OR au.last_name LIKE '%' + @search + '%' 
          OR au.email LIKE '%' + @search + '%')
      `;
    }

    // Get total count for pagination
    const countQuery = `
      SELECT COUNT(*) as totalCount
      ${baseQuery}
    `;
    // console.log(countQuery)

    let countRequest = pool
      .request()
      .input('parentId', sql.Int, parentId)
      .input('project', sql.VarChar, project || null)
      .input('wing', sql.VarChar, wing || null)
      .input('search', sql.VarChar, search || null);

    const countResult = await countRequest.query(countQuery);
    const totalCount = countResult.recordset[0].totalCount;
    const totalPages = Math.ceil(totalCount / pageSize);

    // Fetch paginated records
    const offset = (page - 1) * pageSize;
    const query = `
      SELECT 
        au.id,
        au.username,
        au.email,
        au.mobileNo,
        au.first_name,
        au.last_name,
        CONCAT(au.first_name, ' ', au.last_name) AS full_name,
        au.role,
        au.parent_id
      ${baseQuery}
       ORDER BY 
          au.id DESC
      OFFSET @offset ROWS 
      FETCH NEXT @pageSize ROWS ONLY
    `;

    let dataRequest = pool
      .request()
      .input('parentId', sql.Int, parentId)
      .input('project', sql.VarChar, project || null)
      .input('wing', sql.VarChar, wing || null)
      .input('search', sql.VarChar, search || null)
      .input('offset', sql.Int, offset)
      .input('pageSize', sql.Int, pageSize);

    const result = await dataRequest.query(query);
    if (result.recordset.length === 0) {
      return res.status(404).json({ message: 'No RMs Found' });
    }
    return res.status(200).json({
      rmlist: result.recordset,
      totalCount,
      totalPages,
    });
  } catch (error) {
    console.error('Error fetching RMs:', error);
    return res.status(500).send('Error fetching RMs');
  }
};

//Get Leads By Admin ID ---------->
export const getAllLeadsByAdminId = async (req, res) => {
  const {
    id: adminId,
    page = 1,
    pageSize = 10,
    rmID,
    search,
    startDate,
    endDate,
    status,
    employeeID,
  } = req.body;

  const offset = (page - 1) * pageSize;

  try {
    const pool = await connectToDatabase();

    let rmQuery = `
      SELECT [id], [first_name], [last_name]
      FROM [admin_users]
      WHERE parent_id = @adminId
    `;

    if (rmID) {
      rmQuery += ` AND id = @rmID`;
    }
    rmQuery += ` OR id = @adminId`;

    const adminResult = await pool
      .request()
      .input('adminId', sql.Int, adminId)
      .input('rmID', sql.Int, rmID || null)
      .query(rmQuery);

    if (adminResult.recordset.length === 0) {
      return res.status(200).send('No leads found for this Admin');
    }

    const rmIds = adminResult.recordset.map((record) => record.id);

    // -------------------
    // TOTAL COUNT QUERY
    // -------------------
    let countQuery = `
      SELECT COUNT(*) AS totalCount
      FROM [leads] l
      WHERE l.rm_id IN (${rmIds.join(',')})
    `;

    if (search) {
      countQuery += ` AND (l.name LIKE '%' + @search + '%' OR l.mobile LIKE '%' + @search + '%')`;
    }
    if (startDate) {
      countQuery += ` AND l.created_at >= @startDate`;
    }
    if (endDate) {
      countQuery += ` AND l.created_at <= @endDate`;
    }
    if (status) {
      if (status === 'kyc_done') {
        countQuery += ` AND l.IsKycDone = 1`;
      } else if (status === 'kyc_pending') {
        countQuery += ` AND (l.IsKycDone = 0 OR l.IsKycDone IS NULL)`;
      } else {
        countQuery += ` AND l.status = @status`;
      }
    }
    if (employeeID) {
      countQuery += ` AND l.employee_id = @employeeID`;
    }

    const countResult = await pool
      .request()
      .input('search', sql.VarChar, search || null)
      .input('startDate', sql.DateTime, startDate || null)
      .input('endDate', sql.DateTime, endDate || null)
      .input('status', sql.VarChar, status || null)
      .input('employeeID', sql.VarChar, employeeID || null)
      .query(countQuery);

    const totalCount = countResult.recordset[0]?.totalCount || 0;

    // --------- MAIN LEAD QUERY -------------
    let leadsQuery = `
      WITH DistinctCustomers AS (
        SELECT *, ROW_NUMBER() OVER (PARTITION BY customer_id ORDER BY created_at DESC) AS rn
        FROM [customers]
      ),
      DistinctBookings AS (
        SELECT *, ROW_NUMBER() OVER (PARTITION BY unit_id ORDER BY created_at DESC) AS rn
        FROM [customer_bookings_units]
      )
      SELECT DISTINCT
        l.[id] AS lead_id,
        l.[name] AS lead_name,
        l.[lead_name_asper_pan],
        l.[mobile],
        l.[email],
        l.[user_id],
        l.[unit_id],
        cbu.[BUId],
        cbu.[project] AS referred_by_project,
        cbu.[wing] AS referred_by_wing,
        cbu.[unit_no] AS referred_by_unit_no,
        cbu.[floor],
        cbu.[area],
        cbu.[PAN],
        CONVERT(varchar, l.[created_at], 126) AS lead_created_at,
        l.[project_id],
        l.[unit_type],
        l.[location],
        l.[budget],
        l.[referred_by] AS lead_referred_by,
        l.[status] AS lead_status,
        l.[sales_app_lead_id],
        l.[sales_app_lead_display_id],
        l.[booking_id],
        l.[agreement_id],
        l.[leadRelationship],
        l.[IsKycDone],
        l.[rm_id],
        l.employee_id,
        l.referred_projects,
        CAST(l.[is_manual] AS INT) AS is_manual,
        l.[sm_relationship_table_id],
        c.[customer_id],
        c.[name] AS customer_name,
        c.[parent_id] AS customer_parentId,
        c.[PAN] AS customer_pan,
        psr.[sm_name] AS sales_manager_name,
        -- Employee Name (from employee_details)
        ed.first_name + ' ' + ed.last_name AS employee_name,
        CONCAT(au.[first_name], ' ', au.[last_name]) AS rm_name,
        (
          SELECT 
              i.[level4] AS allotment_unit_type,
              la.[status] AS allotment_status,
              la.[unitNo] AS allotment_unit_no,
              la.[wingName] AS allotment_wing_name,
              la.[projectName] AS allotment_project_name,
              la.agreement_date AS allotment_agreement_date
          FROM [lead_allotments] la
                LEFT JOIN [Inventory] i ON i.UnitId = la.farvisionUnitId
          WHERE la.[rnl_lead_id] = l.[id]
          FOR JSON PATH
        ) AS allotments,
        (
          SELECT 
              lt.[token_id],
              lt.[token_name],
              lt.[token_status],
              CONVERT(varchar, lt.[date_created], 126) AS token_date_created,
              CONVERT(varchar, lt.[date_modified], 126) AS token_date_modified
          FROM [lead_tokens] lt
          WHERE lt.[sales_app_lead_id] = l.[sales_app_lead_id]
          FOR JSON PATH
        ) AS tokens
      FROM [leads] l
      LEFT JOIN DistinctCustomers c ON c.customer_id = l.user_id AND c.rn = 1
      LEFT JOIN DistinctBookings cbu ON l.unit_id = cbu.unit_id AND cbu.rn = 1
      LEFT JOIN [projectSalesManagerRelationship] psr ON l.sm_relationship_table_id = psr.sm_id
      LEFT JOIN [admin_users] au ON l.rm_id = au.id
      LEFT JOIN employee_details ed ON l.employee_id = ed.employee_id    -- Get employee name
      WHERE l.rm_id IN (${rmIds.join(',')})  -- Use IN to batch fetch leads for all RM IDs
    `;

    if (search) {
      leadsQuery += ` AND (l.name LIKE '%' + @search + '%' OR l.mobile LIKE '%' + @search + '%')`;
    }
    if (startDate) {
      leadsQuery += ` AND l.created_at >= @startDate`;
    }
    if (endDate) {
      leadsQuery += ` AND l.created_at <= @endDate`;
    }
    if (employeeID) {
      leadsQuery += ` AND l.employee_id = @employeeID`;
    }
    if (status) {
      if (status === 'kyc_done') {
        leadsQuery += ` AND l.IsKycDone = 1`;
      } else if (status === 'kyc_pending') {
        leadsQuery += ` AND (l.IsKycDone = 0 OR l.IsKycDone IS NULL)`;
      } else {
        leadsQuery += ` AND l.status = @status`;
      }
    }

    leadsQuery += `
      ORDER BY lead_created_at DESC
      OFFSET @offset ROWS FETCH NEXT @pageSize ROWS ONLY;
    `;

    const leadsResult = await pool
      .request()
      .input('offset', sql.Int, offset)
      .input('pageSize', sql.Int, pageSize)
      .input('search', sql.VarChar, search || null)
      .input('startDate', sql.DateTime, startDate || null)
      .input('endDate', sql.DateTime, endDate || null)
      .input('status', sql.VarChar, status || null)
      .input('employeeID', sql.VarChar, employeeID || null)
      .query(leadsQuery);

    const allLeads = leadsResult.recordset.map((lead) => {
      if (lead.allotments) {
        lead.allotments = JSON.parse(lead.allotments);
      }
      if (lead.tokens) {
        lead.tokens = JSON.parse(lead.tokens);
      }

      lead.sales_manager_name = lead.sales_manager_name || 'Not Assigned';
      lead.rm_name = lead.rm_name || 'Not Assigned';

      return lead;
    });

    return res.status(200).json({
      rms: adminResult.recordset,
      leads: allLeads,
      totalCount,
    });
  } catch (error) {
    console.error('Error fetching leads for admin:', error);
    return res.status(500).json({ message: 'Error fetching leads', error });
  }
};

const getCustomerUnits = async function (customer_id) {
  const pool = await connectToDatabase();
  const result = await pool
    .request()
    .input('customer_id', customer_id)
    .query('SELECT [BUId] FROM customer_bookings_units WHERE customer_id = @customer_id');
  return result.recordset[0]?.BUId; // Handle cases where no BUId is returned
};

const fetchRewardConfig = async function (project_id, role) {
  const pool = await connectToDatabase();
  const tenant = role?.toLowerCase() === 'tenant' ? true : false;
  const tenantCondition = tenant ? 'AND user_role = @role' : 'AND project_id = @project_id';
  const tenantQuery = `SELECT * FROM reward_config WHERE  type = 'customer_profile_complete' ${tenantCondition}`;

  // console.log("project_id:", project_id);
  let request = await pool.request();
  if (!tenant) {
    request.input('project_id', project_id);
  } else {
    request.input('role', role);
  }
  request.input('bonus', 'bonus');

  let result = await request.query(tenantQuery);
  // Check if result exists and return the reward amount
  return result?.recordset[0]?.reward_amount || null; // Return null if no reward amount is found
};

export const doItleterMsgApi = async (req, res) => {
  try {
    console.log('doItleterMsgApi');
    const pool = await connectToDatabase();
    const { customer_id } = req.body;
    const getCurrentStep = await pool.request().input('customer_id', customer_id).query(`
             SELECT TOP (1)
    COALESCE(sa.section, 0) AS section,
    c.name,
    c.mobile,
    c.email,
    c.role
FROM [customers] AS c
LEFT JOIN [survey_answers] AS sa
    ON sa.user_id = c.id
WHERE c.id = @customer_id
ORDER BY sa.section DESC;
      `);

    // console.log("getCurrentStep", getCurrentStep.recordset[0]);
    const name = getCurrentStep.recordset[0].name;
    const mobile = getCurrentStep.recordset[0].mobile;
    const email = getCurrentStep.recordset[0].email;
    const sections = 5 - getCurrentStep.recordset[0].section || 0;
    const role = getCurrentStep.recordset[0].role || 'USER';

    const projectId = await getCustomerUnits(customer_id);
    if (!projectId && role?.toLowerCase() !== 'tenant') {
      return res.status(404).send({ success: false, message: 'No project found for the customer' });
    }

    // Fetch the reward points
    const points = await fetchRewardConfig(projectId, role);
    if (points === null) {
      return res.status(404).send({ success: false, message: 'No reward configuration found' });
    }

    // console.log("points---------->", points);

    const body = { name, mobile, points, sections };
    try {
      rnlProfilingFormSkipWhatsAppMessage(body);

      rnlProfilingFormSkipEmail({ name, destination: email, points, sections });
      // console.log("msg Sent Successuly rnl Profiling Form Skip WhatsAppMessage");
    } catch (error) {
      console.error('error in rnl Profiling Form Skip WhatsAppMessage:' + error);
    }
    res.send({ success: true });
  } catch (error) {
    console.error('Error in doitlatermsg ', error);
    res.send(error);
  }
};

export const getAllEmployees = async (req, res) => {
  try {
    const pool = await connectToDatabase();
    const result = await pool.request().query(`
            select 
            first_name + ' ' +  last_name as employee_name,
            employee_id
            from employee_details
            where employee_id IS NOT NULL or  (first_name IS NOT NULL and last_name IS NOT NULL)
            order by first_name ASC
            `);
    if (result.recordset.length === 0) {
      res.status(400).json({ success: false, message: 'No Employees Found' });
    } else {
      res.status(200).json({ success: true, employees: result.recordset });
    }
  } catch (error) {
    console.error('Error fetching employees:', error);
    res.status(500).json({ success: false, message: 'Error fetching employees' });
  }
};

export const getAllLeadsByRmId = async (req, res) => {
  const {
    id: rmId,
    page = 1,
    pageSize = 10,
    search,
    startDate,
    endDate,
    status,
    employeeID,
  } = req.body;

  let pool;

  try {
    pool = await connectToDatabase();

    // Query to get RM details
    let rmQuery = `
      SELECT id, CONCAT(first_name, ' ', last_name) AS rm_name
      FROM admin_users
      WHERE id = @rmId
    `;

    const rmResult = await pool.request().input('rmId', sql.Int, rmId).query(rmQuery);

    if (rmResult.recordset.length === 0) {
      return res.status(404).json({ message: 'No RM found with this ID' });
    }

    const offset = (page - 1) * pageSize;

    // Leads Query
    let leadsQuery = `
      WITH DistinctCustomers AS (
        SELECT *, ROW_NUMBER() OVER (PARTITION BY customer_id ORDER BY created_at DESC) AS rn
        FROM customers
      ), 
      DistinctBookings AS (
        SELECT *, ROW_NUMBER() OVER (PARTITION BY unit_id ORDER BY created_at DESC) AS rn
        FROM customer_bookings_units
      )
      SELECT DISTINCT
          l.id AS lead_id,
          l.name AS lead_name,
          l.lead_name_asper_pan,
          l.mobile, 
          l.email,
          l.user_id,
          l.unit_id,
          l.leadRelationship,
          l.IsKycDone,
          cbu.BUId,
          cbu.project AS referred_by_project,
          cbu.wing AS referred_by_wing,
          cbu.unit_no AS referred_by_unit_no,
          cbu.floor,
          cbu.area,
          cbu.PAN,
          CONVERT(varchar, l.created_at, 126) AS lead_created_at,
          l.project_id,
          l.unit_type,
          l.location,
          l.budget,
          l.referred_by AS lead_referred_by,
          l.status AS lead_status,
          l.sales_app_lead_id,
          l.sales_app_lead_display_id,
          l.booking_id,
          l.agreement_id,
          l.rm_id,
          l.referred_projects,
          l.employee_id,
          CAST(l.[is_manual] AS INT) AS is_manual,
          c.customer_id,
          c.name AS customer_name,
          c.parent_id AS customer_parentId,
          c.PAN AS customer_pan,

          psr.sm_name AS sales_manager_name,
          au.first_name + ' ' + au.last_name AS rm_name,

          -- Employee Name (from employee_details)
          ed.first_name + ' ' + ed.last_name AS employee_name,

          (
              SELECT 
                  i.[level4] AS allotment_unit_type,
                  la.status AS allotment_status,
                  la.unitNo AS allotment_unit_no,
                  la.wingName AS allotment_wing_name,
                  la.projectName AS allotment_project_name,
                  la.agreement_date AS allotment_agreement_date
              FROM lead_allotments la
              LEFT JOIN Inventory i ON i.UnitId = la.farvisionUnitId
              WHERE la.rnl_lead_id = l.id
              FOR JSON PATH
          ) AS allotments
      FROM leads l
      LEFT JOIN DistinctCustomers c ON c.customer_id = l.user_id AND c.rn = 1
      LEFT JOIN DistinctBookings cbu ON l.unit_id = cbu.unit_id AND cbu.rn = 1
      LEFT JOIN projectSalesManagerRelationship psr ON l.sm_relationship_table_id = psr.sm_id -- Get SM Name
      LEFT JOIN admin_users au ON l.rm_id = au.id -- Get RM Name
      LEFT JOIN employee_details ed ON l.employee_id = ed.employee_id    -- Get employee name
      WHERE l.rm_id = @rmId
    `;

    // Apply filters
    if (search && search.trim() !== '') {
      leadsQuery += ` AND (l.name LIKE '%' + @search + '%' OR l.mobile LIKE '%' + @search + '%')`;
    }
    if (startDate && startDate.trim() !== '') {
      leadsQuery += ` AND l.created_at >= @startDate`;
    }
    if (endDate && endDate.trim() !== '') {
      leadsQuery += ` AND l.created_at <= @endDate`;
    }
    if (employeeID) {
      leadsQuery += ` AND l.employee_id = @employeeID`;
    }
    if (status && status.trim() !== '') {
      if (status === 'kyc_done') {
        leadsQuery += ` AND l.IsKycDone = 1`;
      } else if (status === 'kyc_pending') {
        leadsQuery += ` AND (l.IsKycDone = 0 OR l.IsKycDone IS NULL)`;
      } else {
        leadsQuery += ` AND l.status = @status`;
      }
    }
    // Add pagination
    leadsQuery += `
      ORDER BY lead_created_at DESC
      OFFSET @offset ROWS FETCH NEXT @pageSize ROWS ONLY;
    `;

    // Total Count Query (same filters, no OFFSET)
    let countQuery = `
      SELECT COUNT(*) AS totalCount
      FROM leads l
      WHERE l.rm_id = @rmId
    `;
    if (search && search.trim() !== '') {
      countQuery += ` AND (l.name LIKE '%' + @search + '%' OR l.mobile LIKE '%' + @search + '%')`;
    }
    if (startDate && startDate.trim() !== '') {
      countQuery += ` AND l.created_at >= @startDate`;
    }
    if (endDate && endDate.trim() !== '') {
      countQuery += ` AND l.created_at <= @endDate`;
    }
    if (employeeID) {
      countQuery += ` AND l.employee_id = @employeeID`;
    }
    if (status && status.trim() !== '') {
      if (status === 'kyc_done') {
        countQuery += ` AND l.IsKycDone = 1`;
      } else if (status === 'kyc_pending') {
        countQuery += ` AND (l.IsKycDone = 0 OR l.IsKycDone IS NULL)`;
      } else {
        countQuery += ` AND l.status = @status`;
      }
    }

    // Shared request with all parameters
    const request = pool
      .request()
      .input('rmId', sql.Int, rmId)
      .input('offset', sql.Int, offset)
      .input('pageSize', sql.Int, pageSize)
      .input('search', sql.VarChar, search || null)
      .input('startDate', sql.DateTime, startDate || null)
      .input('endDate', sql.DateTime, endDate || null)
      .input('status', sql.VarChar, status || null)
      .input('employeeID', sql.VarChar, employeeID || null);

    // Execute both queries
    const [leadsResult, countResult] = await Promise.all([
      request.query(leadsQuery),
      request.query(countQuery),
    ]);

    const totalCount = countResult.recordset[0]?.totalCount || 0;

    // Parse JSON allotments
    leadsResult.recordset.forEach((lead) => {
      if (lead.allotments) {
        lead.allotments = JSON.parse(lead.allotments);
      }
      if (lead.tokens) {
        lead.tokens = JSON.parse(lead.tokens);
      }

      lead.sales_manager_name = lead.sales_manager_name || 'Not Assigned';
      lead.rm_name = lead.rm_name || 'Not Assigned';
    });

    return res.status(200).json({
      rms: rmResult.recordset, // Return RM Data
      leads: leadsResult.recordset, // Return Leads Data
      totalCount,
    });
  } catch (error) {
    console.error('Error fetching leads for RM:', error);
    return res.status(500).json({ message: 'Error fetching leads', error });
  }
};

export const getAllRmAndLeadsById = async (req, res) => {
  const parentId = req.params.parentId;

  try {
    let pool = await connectToDatabase();
    // console.log(parentId)
    let result = await pool.request().input('parentId', sql.Int, parentId)
      .query(`SELECT [id], [first_name], [last_name]
      FROM  [admin_users]
      WHERE parent_id = @parentId`);
    // console.log(result.recordset.length)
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

export const getAllLeads = async (req, res) => {
  try {
    let pool = await connectToDatabase();
    let result = await pool.request().query(`SELECT COUNT(*) AS total_leads
FROM [leads];
`);

    // console.log("lenght",result.recordset.length)
    if (result.recordset) {
      res.status(200).json(result.recordset);
    }
  } catch (error) {
    console.error('Error fetching projects:', error);
    res.status(500).send('Error fetching projects');
  }
};

export const getRmDetailsById = async (req, res) => {
  const rmId = req.params.rmId;

  try {
    let pool = await connectToDatabase();

    let result = await pool.request().input('rmId', sql.Int, rmId).query(`
        SELECT 
          au.id,
          au.username,
          au.email,
          au.mobileNo,
          au.first_name,
          au.last_name,
          au.role,
          au.parent_id,
          au.profile_image,
          aup.project_name,
          aup.wing_name
    FROM 
         admin_users au
    LEFT JOIN admin_users_projects aup ON au.id = aup.admin_user_id
    WHERE 
     -- au.role = 'RM'  and
       au.id = @rmId;
`);

    // if (result.recordset.length === 0) {
    // res.status(400).send("No Projects Found");
    // } else {
    res.status(200).json(result.recordset);
    // }
  } catch (error) {
    console.error('Error fetching projects:', error);
    res.status(500).send('Error fetching projects');
  }
};

export const getAllCustomersByRmId = async (req, res) => {
  const rmId = req.params.rmId;

  try {
    let pool = await connectToDatabase();

    let result = await pool.request().input('rmId', sql.Int, rmId).query(`SELECT 
        c.*,
        cbu.*,
      FROM 
        customers c
      LEFT JOIN 
        customer_bookings_units cbu ON c.PAN = cbu.PAN
      INNER JOIN 
        admin_users_projects aup ON aup.project_id = cbu.BUId and aup.wing_name = cbu.wing
      WHERE 
        c.rm_id = @rmId 
        AND aup.admin_user_id = @rmId;
`);

    if (result.recordset.length === 0) {
      res.status(400).send('No Data Found');
    } else {
      res.status(200).json(result.recordset);
    }
  } catch (error) {
    console.error('Error fetching data:', error);
    res.status(500).send('Error fetching data');
  }
};

export const getAllLeadsCountByRmId = async (req, res) => {
  // console.log("req.params: ", req.params);
  const rmId = req.params.rmId;

  try {
    let pool = await connectToDatabase();
    // Query to get the total count of leads
    let totalResult = await pool.request().input('rmId', sql.Int, rmId)
      .query(`SELECT COUNT(*) AS total 
              FROM [leads]
              WHERE rm_id = @rmId`);

    const totalLeads = totalResult.recordset[0].total || 0;
    // console.log("totalLeads: ", totalLeads);
    res.status(200).json(totalLeads);
  } catch (error) {
    console.error('Error fetching leads count:', error);
    res.status(500).send('Error fetching leads count.');
  }
};

export const getAllLocationsCount = async (req, res) => {
  let pool = await connectToDatabase();
  try {
    const result = await pool.request().query('SELECT COUNT(*) AS total_count FROM Location');
    const count = result.recordset[0].total_count;
    res.status(200).json({ count, success: true });
  } catch (error) {
    console.error('Error fetching locations count:', error);
    res.status(500).json({
      message: 'An error occurred while fetching locations count',
      success: false,
    });
  }
};

// export const updateRMDetails = async (req, res) => {
//   // console.log("updateRMDetails controller called...");
//   try {
//     let pool;
//     // console.log("req.body: ", req.body);
//     const { rmId, formData, selectedRecords, unselectedRecords } = req.body;
//     if (!rmId) {
//       return res.status(400).json({
//         success: false,
//         message: "RM-ID is required."
//       });
//     }

//     pool = await connectToDatabase();

//     // Update the RM's name and contact details
//     let adminUsersUpdateQueryResult = await pool.request()
//       .input("rmId", sql.Int, rmId)
//       .input("first_name", formData.first_name || '')
//       .input("last_name", formData.last_name || '')
//       .input("email", formData.email || '')
//       .input("mobileNo", formData.mobileNo || '')
//       .query(`
//         UPDATE admin_users
//         SET
//           first_name = @first_name,
//           last_name = @last_name,
//           email = @email,
//           mobileNo = @mobileNo
//         WHERE id = @rmId
//       `);

//     // console.log("adminUsersUpdateQueryResult: ", adminUsersUpdateQueryResult);

//     //If no wings are assigned or unassigned then return from here only.

//     if (Array.isArray(selectedRecords) && Array.isArray(unselectedRecords)) {
//       if (selectedRecords.length === 0 && unselectedRecords.length === 0) {
//         console.error("Both selectedRecords and unselectedRecords are empty arrays.");
//         return res.status(200).json({
//           success: true,
//           message: "Name/Contact details updated. No new wings assigned/unassigned"
//         });
//       }
//     }

//     //------------------------------- Unassign wings based on unselectedRecords Starts here----------------------------------------------------------

//     if (Array.isArray(unselectedRecords) && unselectedRecords.length > 0) {
//       for (const record of unselectedRecords) {
//         await pool.request()
//           .input("projectId", sql.Int, record.project_id)
//           .input("project_name", sql.NVarChar, record.project)
//           .input("wing_name", sql.NVarChar, record.wing)
//           .query(`
//           DELETE FROM admin_users_projects
//           WHERE project_id = @projectId AND project_name = @project_name AND wing_name = @wing_name
//         `);
//       }

//       // console.log("Unassigned wings successfully.");

//       // Extract unique project_ids and wing_names from unselectedRecords
//       const projectIds = [...new Set(unselectedRecords.map(item => item.project_id))];
//       const wingNames = [...new Set(unselectedRecords.map(item => item.wing))];

//       // console.log("Project IDs for unassigned wings: ", projectIds);
//       // console.log("Wing Names for unassigned wings: ", wingNames);

//       // Get all the PANs of customers matching with the BU_ID and WING_NAME
//       const selectPANQuery = `
//       SELECT DISTINCT PAN
//       FROM customer_bookings_units
//       WHERE BUId IN (${projectIds.join(",")})
//       AND wing IN (${wingNames.map(wing => `'${wing}'`).join(",")});
//     `;

//       // console.log("Select PAN Query: ", selectPANQuery);
//       const result = await pool.request().query(selectPANQuery);
//       const pans = result.recordset.map(panObj => panObj.PAN);

//       if (pans.length > 0) {
//         // Update the customers table to set rm_id to NULL and rm_display_name to ''
//         const updateCustomersQuery = `
//         UPDATE customers
//         SET rm_id = NULL, rm_display_name = ''
//         WHERE PAN IN (${pans.map(pan => `'${pan}'`).join(",")});
//       `;

//         // console.log("Update Customers Query: ", updateCustomersQuery);
//         await pool.request().query(updateCustomersQuery);
//       }

//       // console.log("Customers updated successfully.");

//     }

//     //------------------------------- Unassign wings based on unselectedRecords Ends here----------------------------------------------------------

//     //------------------------------- Assign wings based on selectedRecords Starts here----------------------------------------------------------

//     // Insert selectedRecords into admin_users_projects if they don't exist
//     if (Array.isArray(selectedRecords) && selectedRecords.length > 0) {

//       for (const record of selectedRecords) {
//         const checkExistQuery = `
//         SELECT COUNT(*) as count
//         FROM admin_users_projects
//         WHERE project_id = ${record.project_id}
//         AND project_name = '${record.project}'
//         AND wing_name = '${record.wing}'
//       `;

//         const checkExistResult = await pool.request().query(checkExistQuery);
//         const count = checkExistResult.recordset[0].count;

//         if (count === 0) {
//           await pool.request()
//             .input("admin_user_id", sql.Int, rmId)
//             .input("project_id", sql.Int, record.project_id)
//             .input("project_name", sql.NVarChar, record.project)
//             .input("wing_name", sql.NVarChar, record.wing)
//             .query(`
//             INSERT INTO admin_users_projects (admin_user_id, project_id, project_name, wing_name)
//             VALUES (@admin_user_id, @project_id, @project_name, @wing_name);
//           `);

//           // console.log(`Inserted project: ${record.project}, wing: ${record.wing}`);

//           // After inserting into admin_users_projects, update the customers table with rm_id and rm_display_name
//           const selectPANForSelectedQuery = `
//           SELECT DISTINCT PAN
//           FROM customer_bookings_units
//           WHERE BUId = ${record.project_id}
//           AND wing = '${record.wing}';
//         `;
//           const resultPAN = await pool.request().query(selectPANForSelectedQuery);
//           const pansForSelected = resultPAN.recordset.map(panObj => panObj.PAN);

//           if (pansForSelected.length > 0) {
//             const updateCustomerRMQuery = `
//             UPDATE customers
//              SET rm_id = ${rmId}, rm_display_name = '${formData.first_name} ${formData.last_name}'
//             WHERE PAN IN (${pansForSelected.map(pan => `'${pan}'`).join(",")});
//           `;
//             await pool.request().query(updateCustomerRMQuery);
//             console.log("hiii")
//             console.log(`Updated customers with rm_id = ${rmId} for project: ${record.project}, wing: ${record.wing}`);
//           }
//         } else {
//           // console.log(`Record already exists for project: ${record.project}, wing: ${record.wing}`);
//         }
//       }
//       // console.log("Selected records processed and customers updated.");
//     }
//     //------------------------------- Assign wings based on selectedRecords Ends here----------------------------------------------------------

//     return res.status(200).json({
//       success: true,
//       message: "RM details, wings, and customers updated successfully."
//     });

//   } catch (error) {
//     console.error("error: ", error);
//     return res.status(400).json({
//       success: false,
//       message: "Something went wrong while updating RM."
//     });
//   }
// };

export const editAdminWithFile = (req, res) => {
  upload(req, res, async (err) => {
    if (err instanceof multer.MulterError) {
      console.error('error uploading', err.message);
      return res.status(400).json({ message: err.message });
    } else if (err) {
      console.error('error uploading', err.message);
      return res.status(500).json({ message: err.message });
    }

    try {
      // Create the admin user
      const editAdminUser = await updateRMDetails(req, res);
      // console.log("editAdminuser", editAdminUser);

      // Update the file name with the newly created admin ID
      const files = req.files['profileimage'];

      if (files && files.length > 0) {
        const profileImage = files[0];
        const extension = path.extname(profileImage.originalname);

        const newFileName = `${editAdminUser}_${new Date()
          .toLocaleDateString('en-GB', { timeZone: 'Asia/Kolkata' })
          .replace(/\//g, '-')}${extension}`;

        const oldPath = profileImage.path;
        const newPath = path.join(uploadDirectory, newFileName);

        // Rename the file
        fs.renameSync(oldPath, newPath);
      }

      return res.status(200).json({
        success: true,
        message: 'RM details, wings, and customers updated successfully.',
        rmId: editAdminUser,
      });
    } catch (error) {
      return res.status(500).json({ message: 'Error creating admin user', error });
    }
  });
};

export const updateRMDetails = async (req, res) => {
  try {
    let pool;
    const {
      rmId,
      first_name,
      last_name,
      email,
      mobileNo,
      selectedJsonRecords,
      unselectedJsonRecords,
    } = req.body;

    const selectedRecords = JSON.parse(selectedJsonRecords);
    const unselectedRecords = JSON.parse(unselectedJsonRecords);

    // console.log('selectedRecords', selectedRecords)

    if (!rmId) {
      return res.status(400).json({
        success: false,
        message: 'RM-ID is required.',
      });
    }

    // Check if profile image was uploaded
    let profileImageDocument = null;
    if (req.files?.profileimage) {
      profileImageDocument = req.files.profileimage[0].filename;
    } else if (req.body?.profileimage) {
      profileImageDocument = req.body.profileimage; // If using an existing image (path)
    }

    pool = await connectToDatabase();
    let checkExisting = await pool
      .request()
      .input('email', email)
      .input('mobileNo', mobileNo)
      .input('rmId', rmId)
      .query(
        `SELECT * 
          FROM admin_users 
          WHERE (email = @email OR mobileNo = @mobileNo)
            AND id <> @rmId;
`
      );

    if (checkExisting.recordset.length > 0) {
      return res.status(400).json({
        success: false,
        message: 'RM with the same email or mobile number already exists.',
      });
    }

    // If a profile image was uploaded, generate the new filename
    let newFileName = null;
    if (profileImageDocument) {
      if (req.files?.profileimage) {
        // Handle file upload
        const fileExtension = path.extname(profileImageDocument); // Get file extension
        const fileNameWithoutExtension = path.basename(profileImageDocument, fileExtension); // Get filename without extension

        // Construct the new filename using rmId
        newFileName = `${rmId}${fileNameWithoutExtension}${fileExtension}`;
      } else {
        // Existing image filename
        newFileName = profileImageDocument;
      }
    }

    // console.log("newFileName", newFileName);
    // console.log("rmId", rmId);

    // Update the RM's name and contact details
    let adminUsersUpdateQueryResult = await pool
      .request()
      .input('rmId', sql.Int, rmId)
      .input('first_name', first_name || '')
      .input('last_name', last_name || '')
      .input('email', email || '')
      .input('mobileNo', mobileNo || '')
      .input('profileimage', newFileName).query(`
          UPDATE admin_users
          SET
            first_name = @first_name,
            last_name = @last_name,
            email = @email,
            mobileNo = @mobileNo,
            profile_image = @profileimage 
          WHERE id = @rmId
        `);

    if (Array.isArray(selectedRecords) && Array.isArray(unselectedRecords)) {
      if (selectedRecords.length === 0 && unselectedRecords.length === 0) {
        return res.status(200).json({
          success: true,
          message: 'Name/Contact details updated. No new wings assigned/unassigned',
        });
      }
    }

    //------------------------------- Unassign wings based on unselectedRecords -------------------------------
    if (Array.isArray(unselectedRecords) && unselectedRecords.length > 0) {
      for (const record of unselectedRecords) {
        await pool
          .request()
          .input('admin_user_id', sql.Int, rmId)
          .input('projectId', sql.Int, record.project_id)
          .input('project_name', sql.NVarChar, record.project)
          .input('wing_name', sql.NVarChar, record.wing).query(`
              DELETE FROM admin_users_projects
              WHERE project_id = @projectId AND project_name = @project_name AND wing_name = @wing_name
              AND admin_user_id = @admin_user_id
            `);
      }
    }

    //------------------------------- Assign wings based on selectedRecords -------------------------------

    if (Array.isArray(selectedRecords) && selectedRecords.length > 0) {
      // Delete all records related to the admin_user_id before inserting new records
      await pool.request().input('admin_user_id', sql.Int, rmId).query(`
            DELETE FROM admin_users_projects
            WHERE admin_user_id = @admin_user_id
          `);

      // Insert new records
      for (const record of selectedRecords) {
        await pool
          .request()
          .input('admin_user_id', sql.Int, rmId)
          .input('project_id', sql.Int, record.project_id)
          .input('project_name', sql.NVarChar, record.project)
          .input('wing_name', sql.NVarChar, record.wing).query(`
              INSERT INTO admin_users_projects (admin_user_id, project_id, project_name, wing_name)
              VALUES (@admin_user_id, @project_id, @project_name, @wing_name);
            `);

        const selectPANForSelectedQuery = `
            SELECT DISTINCT PAN
            FROM customer_bookings_units
            WHERE BUId = ${record.project_id}
            AND wing = '${record.wing}';
          `;
        const resultPAN = await pool.request().query(selectPANForSelectedQuery);
        const pansForSelected = resultPAN.recordset.map((panObj) => panObj.PAN);

        if (pansForSelected.length > 0) {
          // Optionally, you can re-enable the update logic for the customers table here.
        }
      }
    }

    if (adminUsersUpdateQueryResult.rowsAffected[0] > 0) {
      // console.log("Profile image path updated successfully.");
      return rmId;
    }
  } catch (error) {
    console.error('error: ', error);
    return res.status(400).json({
      success: false,
      message: 'Something went wrong while updating RM.',
    });
  }
};
export const RMProfileWithFile = (req, res) => {
  upload(req, res, async (err) => {
    if (err instanceof multer.MulterError) {
      console.error('Error uploading file:', err.message);
      return res.status(400).json({ message: err.message });
    } else if (err) {
      console.error('Unexpected upload error:', err.message);
      return res.status(500).json({ message: err.message });
    }

    try {
      // Update RM profile in database
      const result = await updateRMProfile(req, res);
      const { rmId } = req.body;

      // Rename uploaded profile image to include rmId and timestamp
      const files = req.files?.['profileimage'];
      if (files && files.length > 0) {
        const profileImage = files[0];
        const ext = path.extname(profileImage.originalname);
        const timestamp = new Date()
          .toLocaleDateString('en-GB', { timeZone: 'Asia/Kolkata' })
          .replace(/\//g, '-');
        const newFileName = `${rmId}_${timestamp}${ext}`;
        const oldPath = profileImage.path;
        const newPath = path.join(uploadDirectory, newFileName);
        fs.renameSync(oldPath, newPath);
      }

      return res.status(200).json({
        success: true,
        message: 'RM profile and image updated successfully.',
        rmId,
      });
    } catch (error) {
      console.error('Error updating RM profile:', error);
      return res.status(500).json({ message: 'Failed to update RM profile.', error });
    }
  });
};

export const updateRMProfile = async (req, res) => {
  try {
    const { rmId, first_name, last_name, email, mobileNo } = req.body;
    // console.log('update RM profile:', req.body);
    if (!rmId) {
      return res.status(400).json({ success: false, message: 'RM-ID is required.' });
    }

    const pool = await connectToDatabase();

    const checkExisting = await pool
      .request()
      .input('email', email)
      .input('mobileNo', mobileNo)
      .input('rmId', rmId).query(`
        SELECT * FROM admin_users 
        WHERE (email = @email OR mobileNo = @mobileNo)
        AND id <> @rmId;
      `);

    if (checkExisting.recordset.length > 0) {
      return res.status(400).json({
        success: false,
        message: 'RM with the same email or mobile number already exists.',
      });
    }

    let newFileName = null;
    if (req.files?.profileimage) {
      const profileImage = req.files.profileimage[0];
      const extension = path.extname(profileImage.originalname);
      newFileName = `${rmId}${Date.now()}${extension}`;
      fs.renameSync(profileImage.path, path.join(uploadDirectory, newFileName));
    } else if (req.body?.profileimage) {
      newFileName = req.body.profileimage;
    }

    await pool
      .request()
      .input('rmId', sql.Int, rmId)
      .input('first_name', first_name || '')
      .input('last_name', last_name || '')
      .input('email', email || '')
      .input('mobileNo', mobileNo || '')
      .input('profileimage', newFileName).query(`
        UPDATE admin_users
        SET first_name = @first_name,
            last_name = @last_name,
            email = @email,
            mobileNo = @mobileNo,
            profile_image = @profileimage
        WHERE id = @rmId
      `);

    return res.status(200).json({ success: true, message: 'Profile updated successfully.' });
  } catch (error) {
    console.error('Update RM Profile error:', error);
    return res.status(500).json({ success: false, message: 'Failed to update profile.' });
  }
};
export const updateRMProjects = async (req, res) => {
  try {
    const { rmId, selectedJsonRecords, unselectedJsonRecords } = req.body;

    if (!rmId) {
      return res.status(400).json({ success: false, message: 'RM-ID is required.' });
    }

    const selectedRecords = JSON.parse(selectedJsonRecords || '[]');
    const unselectedRecords = JSON.parse(unselectedJsonRecords || '[]');

    const pool = await connectToDatabase();

    // Unassign Wings
    if (unselectedRecords.length > 0) {
      for (const record of unselectedRecords) {
        await pool
          .request()
          .input('admin_user_id', sql.Int, rmId)
          .input('projectId', sql.Int, record.project_id)
          .input('project_name', sql.NVarChar, record.project)
          .input('wing_name', sql.NVarChar, record.wing).query(`
            DELETE FROM admin_users_projects
            WHERE project_id = @projectId AND project_name = @project_name AND wing_name = @wing_name
            AND admin_user_id = @admin_user_id
          `);
      }
    }

    // Assign Wings
    if (selectedRecords.length > 0) {
      await pool.request().input('admin_user_id', sql.Int, rmId).query(`
        DELETE FROM admin_users_projects
        WHERE admin_user_id = @admin_user_id
      `);

      for (const record of selectedRecords) {
        await pool
          .request()
          .input('admin_user_id', sql.Int, rmId)
          .input('project_id', sql.Int, record.project_id)
          .input('project_name', sql.NVarChar, record.project)
          .input('wing_name', sql.NVarChar, record.wing).query(`
            INSERT INTO admin_users_projects (admin_user_id, project_id, project_name, wing_name)
            VALUES (@admin_user_id, @project_id, @project_name, @wing_name)
          `);

        const panQuery = `
          SELECT DISTINCT PAN FROM customer_bookings_units
          WHERE BUId = ${record.project_id} AND wing = '${record.wing}';
        `;
        const panResult = await pool.request().query(panQuery);
        // Do something with `panResult` if needed
      }
    }

    return res.status(200).json({
      success: true,
      message: 'Project wings assigned/unassigned successfully.',
    });
  } catch (error) {
    console.error('Update RM Projects error:', error);
    return res.status(500).json({ success: false, message: 'Failed to update projects.' });
  }
};

export const updateRMPassword = async (req, res) => {
  try {
    const { rmId, password } = req.body;
    // console.log('Password update payload:', req.body);

    // 1️⃣ Validate inputs
    if (!rmId) {
      return res.status(400).json({ success: false, message: 'RM-ID is required.' });
    }
    if (!password || password.length < 8) {
      return res.status(400).json({
        success: false,
        message: 'A new password of at least 8 characters is required.',
      });
    }

    // 2️⃣ Hash the incoming password
    const saltRounds = 10;
    const hashedPassword = await bcrypt.hash(password, saltRounds);

    // 3️⃣ Connect to the database
    const pool = await connectToDatabase();

    // 4️⃣ Update the password field
    await pool
      .request()
      .input('rmId', sql.Int, rmId)
      .input('password', sql.VarChar(255), hashedPassword).query(`
        UPDATE admin_users
        SET password = @password
        WHERE id = @rmId
      `);

    // 5️⃣ Response
    return res.status(200).json({
      success: true,
      message: 'Password updated successfully.',
    });
  } catch (error) {
    console.error('Update RM Password error:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to update password.',
    });
  }
};

export const updatePaymentQueryStatus = async (req, res) => {
  // console.log("updatePaymentQueryStatus controller called...");
  // console.log("req.body: ", req.body);

  // Destructure values from req.body
  const { newStatus, id } = req.body;

  try {
    // Connect to the database
    let pool = await connectToDatabase();

    // Execute the update query
    let updateQueryResult = await pool
      .request()
      .input('newStatus', sql.VarChar, newStatus) // Assuming the status is of type VARCHAR
      .input('id', sql.Int, id) // Assuming the id is of type INT
      .query(`
        UPDATE customer_queries
        SET status = @newStatus,
        Updated_at = GETDATE()
        WHERE id = @id;
      `);

    // console.log("updateQueryResult: ", updateQueryResult);
    // Respond with success if the update was successful
    res.status(200).json({
      message: 'Payment query status updated successfully',
      result: updateQueryResult,
    });
  } catch (error) {
    // Handle any errors
    console.error('Error updating payment query status: ', error);
    res.status(400).json({
      message: 'Error updating payment query status',
      error: error.message,
    });
  }
};

export const manualSyncDailyInventoriesAndCustomers = async (req, res) => {
  console.log('manualSyncDailyInventoriesAndCustomers function is calling !!!!!!!!');

  try {
    // console.log('Manual Sync (Inventory + Customers) Started...');
    await syncDailyInventories();
    // await syncDailyCustomers(); // Disabled customer sync till pan verification logic is fixed.
    // console.log('Manual Sync Completed.');

    res.status(200).json({ success: true, message: 'Manual sync completed successfully.' });
  } catch (error) {
    console.error('Manual Sync Failed:', error);
    res.status(500).json({
      success: false,
      message: 'Manual sync failed.',
      error: error.message,
    });
  }
};

export const getLeadsByUserId = async (req, res) => {
  const { userId, unitId } = req.body;

  try {
    if (!userId || !unitId) {
      return res.status(400).json({ message: 'User ID and Unit ID are required' });
    }

    const pool = await connectToDatabase();

    const leadsQuery = `
      ;WITH DistinctCustomers AS (
        SELECT *, ROW_NUMBER() OVER (PARTITION BY customer_id ORDER BY created_at DESC) AS rn
        FROM [dbo].[customers]
      ),
      DistinctBookings AS (
        SELECT *, ROW_NUMBER() OVER (PARTITION BY unit_id ORDER BY created_at DESC) AS rn
        FROM [dbo].[customer_bookings_units]
      )
      SELECT DISTINCT
          l.[id] AS lead_id,
          l.[name] AS lead_name,
          l.[lead_name_asper_pan],
          l.[mobile],
          l.[email],
          l.[user_id],
          l.[unit_id],
          cbu.[BUId],
          cbu.[project] AS referred_by_project,
          cbu.[wing] AS referred_by_wing,
          cbu.[unit_no] AS referred_by_unit_no,
          cbu.[floor],
          cbu.[area],
          cbu.[PAN],
          CONVERT(varchar, l.[created_at], 126) AS lead_created_at,
          l.[project_id],
          l.[unit_type],
          l.[location],
          l.[budget],
          l.[referred_by] AS lead_referred_by,
          l.[status] AS lead_status,
          l.[sales_app_lead_id],
          l.[sales_app_lead_display_id],
          l.[booking_id],
          l.[agreement_id],
          l.[leadRelationship],
          l.[IsKycDone],
          l.[rm_id],
          l.[sm_relationship_table_id],
          c.[customer_id],
          c.[name] AS customer_name,
          c.[parent_id] AS customer_parentId,
          c.[PAN] AS customer_pan,

          psr.[sm_name] AS sales_manager_name,
          CONCAT(au.[first_name], ' ', au.[last_name]) AS rm_name,

          (
              SELECT
                  la.[status] AS allotment_status,
                  la.[unitNo] AS allotment_unit_no,
                  la.[wingName] AS allotment_wing_name,
                  la.[projectName] AS allotment_project_name,
                  COALESCE(CAST(la.agreement_date AS VARCHAR), '-') AS allotment_agreement_date
              FROM [dbo].[lead_allotments] la
              WHERE la.[rnl_lead_id] = l.[id]
              FOR JSON PATH
          ) AS allotments,

          (
              SELECT
                  lt.[token_id],
                  lt.[token_name],
                  lt.[token_status],
                  CONVERT(varchar, lt.[date_created], 126) AS token_date_created,
                  CONVERT(varchar, lt.[date_modified], 126) AS token_date_modified
              FROM [dbo].[lead_tokens] lt
              WHERE lt.[sales_app_lead_id] = l.[sales_app_lead_id]
              FOR JSON PATH
          ) AS tokens

      FROM [dbo].[leads] l
      LEFT JOIN DistinctCustomers c ON c.customer_id = l.user_id AND c.rn = 1
      LEFT JOIN DistinctBookings cbu ON l.unit_id = cbu.unit_id AND cbu.rn = 1
      LEFT JOIN [projectSalesManagerRelationship] psr ON l.sm_relationship_table_id = psr.sm_id
      LEFT JOIN [dbo].[admin_users] au ON l.rm_id = au.id
      WHERE l.user_id = @user_id 
      AND l.unit_id = @unit_id
      ORDER BY l.id DESC;
    `;

    const request = pool
      .request()
      .input('user_id', sql.Int, userId)
      .input('unit_id', sql.Int, unitId);

    const result = await request.query(leadsQuery);

    const leads = result.recordset;

    // console.log('leads', leads);
    if (!leads.length) {
      return res.status(200).json({ message: 'No leads found', leads: [] });
    }

    return res.status(200).json(leads);
  } catch (error) {
    console.error('Error in getLeadsByUserId:', error);
    return res.status(500).json({ message: 'Internal server error', error });
  }
};
