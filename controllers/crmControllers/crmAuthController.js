/**
 * crmAuthController.js
 *
 * POST /api/crm/register-head
 *   Creates a brand-new HEAD user in ONE call:
 *     1. Inserts into admin_users  (role = 'CRM_HEAD', bcrypt password)
 *     2. Inserts into crm_users    (role = 'HEAD',  admin_user_id = new id)
 *   Caller must be an existing admin (req.user.role === 'admin').
 *   Use this once (or whenever a new HEAD is needed).
 *
 * GET /api/crm/me
 *   Returns the crm_users profile for the currently logged-in admin.
 *   The frontend uses this to know: "Am I a CRM user? What is my CRM role?"
 *   Returns 404 if the admin user has no crm_users record.
 */

import sql from 'mssql';
import bcrypt from 'bcrypt';
import connectToDatabase from '../../db/dbConfig.js';
import { getCrmIdentity } from '../../utils/crmHierarchy.js';

// ── POST /api/crm/register-head ───────────────────────────────
export const registerHead = async (req, res) => {

  try {
    // Only existing admins (role = 'admin') can create a HEAD

    if (req.user.role !== 'Admin') {
      return res.status(403).json({
        success: false,
        message: "Only an 'admin' account can register a CRM HEAD",
      });
    }

    const { email, password, first_name, last_name, mobileNo, name } = req.body;

    console.log('Register HEAD request body:', req.body);

    if (!email || !password || !first_name || !last_name || !mobileNo) {
      return res.status(400).json({
        success: false,
        message: 'email, password, first_name, last_name, and mobileNo are all required',
      });
    }

    const pool = await connectToDatabase();

    // Guard: email or mobile must not already exist in admin_users
    const dupCheck = await pool
      .request()
      .input('email',    sql.NVarChar(150), email.trim())
      .input('mobileNo', sql.NVarChar(20),  String(mobileNo).trim())
      .query(`
        SELECT * FROM admin_users
        WHERE email = @email OR mobileNo = @mobileNo
      `);
      console.log('Dup check result:', dupCheck.recordset);

    if (dupCheck.recordset.length > 0) {
      return res.status(409).json({
        success: false,
        message: 'An admin user with this email or mobile already exists',
      });
    }

    // Hash password (bcrypt, same salt rounds as existing code)
    const passwordHash = await bcrypt.hash(password, 5);

    // Insert into admin_users with role = 'CRM_HEAD'
    const adminInsert = await pool
      .request()
      .input('email',      sql.NVarChar(150), email.trim())
      .input('password',   sql.NVarChar(255), passwordHash)
      .input('firstName',  sql.NVarChar(100), first_name.trim())
      .input('lastName',   sql.NVarChar(100), last_name.trim())
      .input('mobileNo',   sql.NVarChar(20),  String(mobileNo).trim())
      .query(`
        INSERT INTO admin_users
          (email, password, first_name, last_name, role, mobileNo, created_at)
        OUTPUT INSERTED.id, INSERTED.email, INSERTED.role,
               INSERTED.first_name, INSERTED.last_name
        VALUES
          (@email, @password, @firstName, @lastName, 'CRM_HEAD', @mobileNo, GETDATE())
      `);

    const adminUser = adminInsert.recordset[0];

    // Insert into crm_users with role = 'HEAD', linked to the new admin_users row
    const crmInsert = await pool
      .request()
      .input('name',        sql.NVarChar(100), (name || `${first_name} ${last_name}`).trim())
      .input('email',       sql.NVarChar(150), email.trim())
      .input('adminUserId', sql.Int,           adminUser.id)
      .query(`
        INSERT INTO crm_users (name, email, role, parent_id, admin_user_id)
        OUTPUT INSERTED.id
        VALUES (@name, @email, 'HEAD', NULL, @adminUserId)
      `);

    const crmUserId = crmInsert.recordset[0].id;

    return res.status(201).json({
      success: true,
      message: `HEAD user "${first_name} ${last_name}" created. They can now log in at /admin_login.`,
      data: {
        admin_user_id: adminUser.id,
        crm_user_id:   crmUserId,
        email:         adminUser.email,
        role:          'HEAD',
      },
    });
  } catch (err) {
    console.error('registerHead:', err);
    return res.status(500).json({ success: false, message: 'Internal server error' });
  }
};

// ── GET /api/crm/me ───────────────────────────────────────────
export const getCrmProfile = async (req, res) => {
  try {
    const crmUser = await getCrmIdentity(req);

    if (!crmUser) {
      return res.status(404).json({
        success: false,
        message: 'No CRM profile found for this user',
      });
    }

    return res.json({ success: true, data: crmUser });
  } catch (err) {
    console.error('getCrmProfile:', err);
    return res.status(500).json({ success: false, message: 'Internal server error' });
  }
};
