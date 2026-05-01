import sql from 'mssql';
import axios from 'axios';
import https from 'https';
import connectToDatabase from '../../db/dbConfig.js';
import { getFinalTransactionValueAndTDS, hasManualZeroFE } from '../../utils/walletUtils.js';
import { WALLET_CONSTANTS } from '../../utils/constants.js';
import { rnlrmApproveWhatsAppMessage } from '../../apis/whatsAppApi.js';
import { rnlrmApproveEmail } from '../../services/emailService.js';
import { getProjectUnitConfigKey, validateRequiredFields } from '../../utils/utils.js';
import winston from 'winston';
import { logGlobalEvent } from '../LogController/logController.js';
import { leadAddUnitBonusPointCredit } from './leadsController.js';
// import bcrypt from "bcrypt";
// import generateToken from "../../utils/generateJwt.js";
// import nodemailer from "nodemailer";
const agent = new https.Agent({
  rejectUnauthorized: false,
});

const calculateReward = (config, baseValue) => {
  const { reward_type, reward_percentage, reward_amount } = config;

  // const referralMultiplier = 1 + previous_referrals * 0.05; // 5% increase per referral
  let calculatedReward = 0;

  if (reward_type === 'percentage') {
    // calculatedReward = baseValue * (reward_percentage / 100) * referralMultiplier;
    calculatedReward = baseValue * (reward_percentage / 100);
  } else if (reward_type === 'fixed') {
    // calculatedReward = reward_amount * referralMultiplier;
    calculatedReward = reward_amount;
  }

  return calculatedReward;
};

export const addWalletPointsOld = async (req, res) => {
  const { rm_id, rm_last_name, rm_first_name, user_id, reward_type } = req.body;
  const currentDate = new Date();
  // console.log(req.body);

  let pool = await connectToDatabase();
  try {
    // Check if entry already exists
    let checkResult = await pool
      .request()
      .input('user_id', user_id)
      .input('reward_type', reward_type)
      .query(
        'SELECT 1 FROM points_history WHERE user_id = @user_id AND reward_type = @reward_type'
      );
    // console.log("checkResult", checkResult.recordset);
    if (checkResult.recordset.length > 0) {
      // Entry already exists
      return res
        .status(409)
        .send(
          `Entry with the same user_id:${user_id} and reward_type:${reward_type} already exists`
        );
    }

    let customer_data = await pool
      .request()
      .input('user_id', user_id)
      .query('SELECT * FROM customers WHERE id = @user_id');

    let customer_details = customer_data.recordset[0];
    let customer_pan = customer_details.PAN;

    let customer_units_data = await pool
      .request()
      .input('PAN', customer_pan)
      .query('SELECT * FROM customer_bookings_units WHERE PAN = @PAN');

    let customer_units = customer_units_data.recordset;

    let points_history_count = 0;
    let addRewardTransaction;
    try {
      addRewardTransaction = new sql.Transaction(pool);
      await addRewardTransaction.begin();
      for (const element of customer_units) {
        const fetchRewardConfig = async () => {
          let reward_config_data = await pool
            .request()
            .input('project_id', element.BUId)
            .input('bonus', 'bonus')
            .query('SELECT * FROM reward_config WHERE project_id = @project_id AND type = @bonus');

          if (reward_config_data.rowsAffected[0] > 0) {
            return reward_config_data.recordset[0];
          } else {
            throw new Error(`Reward Config not present for project id: ${element.BUId}`);
          }
        };

        let reward_config = await fetchRewardConfig();
        let reward_value = calculateReward(reward_config, element.fv_agreement_value);

        let result = await addRewardTransaction
          .request()

          .input('user_id', sql.Int, user_id)
          .input('transaction_date', currentDate)
          .input('lead_allotment_relation_id', 0)
          .input('points', sql.BigInt, reward_value)
          .input('type', sql.VarChar, 'credit')
          .input('customer_booking_unit_id', element.id)
          .input('reward_type', 'bonus')
          .input('status', 'approved')
          .query(
            'INSERT INTO points_history (user_id, type, points, customer_booking_unit_id, reward_type, transaction_date, status, lead_allotment_relation_id) VALUES (@user_id, @type, @points, @customer_booking_unit_id, @reward_type, @transaction_date,  @status, @lead_allotment_relation_id)'
          );

        if (!result) {
          return res.status(404).send('Error inserting data');
        }
        points_history_count++;
      }
      await addRewardTransaction.commit();
    } catch (error) {
      if (addRewardTransaction) {
        await addRewardTransaction.rollback();
      }
      console.error('error:', error.message);
      return res.status(404).send(error.message);
    }

    let approve_customer;

    if (customer_units.length == points_history_count) {
      // Set rm_id and rm_display_name (concatenation of first and last name)
      const rm_display_name = `${rm_first_name} ${rm_last_name}`;

      approve_customer = await pool
        .request()
        .input('user_id', user_id)
        .input('rm_id', rm_id)
        .input('rm_display_name', rm_display_name)
        .query(
          'UPDATE customers SET is_verified = 1, rm_id = @rm_id, rm_display_name = @rm_display_name WHERE id = @user_id'
        );
    }

    if (approve_customer.rowsAffected[0] == 1) {
      return res.status(200).json({ msg: 'Success' });
    } else {
      throw new Error('Error occurred while approving customer');
    }
  } catch (err) {
    console.error(err);
    return res.status(500).send(err);
  }
};

export function formatId(id) {
  const prefix = 'VJ'; // Fixed prefix
  const datePart = id.substring(0, 8); // Extract date portion (YYYYMMDD)
  const numberPart = id.substring(8); // Extract sequential number portion

  // Format the sequential number with leading zeros (4 digits)
  const formattedNumber = numberPart.padStart(4, '0');

  // Combine into the desired format
  return `${prefix}${datePart}-${formattedNumber}`;
}

export const addWalletPoints = async (req, res) => {
  // console.log('funtion calling 1234567890---------------------------->');
  const { rm_id, rm_last_name, rm_first_name, user_id, reward_type, customer_units, role } =
    req.body;
  // console.log('req.body -------->0000------------------->', req.body);
  const currentDate = new Date();
  let getUnitSumAmount;
  let fv_booking_ids;
  let unitDetails;
  let insertAllLeadsFromSalesApp;
  let leadsInserted;

  const tenant = role?.toLowerCase() === 'tenant' ? true : false;
  console.log('tenant', tenant);
  // console.log(req.body, "customer_units body");
  if (!tenant) {
    unitDetails = await getUnitDetails(req, res);
    // console.log('unitDetails', unitDetails);
    getUnitSumAmount = unitDetails.unitTypeSum;
    fv_booking_ids = unitDetails.fv_booking_ids;
    // console.log('fv_booking_ids', fv_booking_ids);
    // console.log('getUnitSumAmount', getUnitSumAmount);

    // Check if getUnitSumAmount is undefined or 0
    if (
      typeof getUnitSumAmount === 'object' &&
      getUnitSumAmount !== null &&
      getUnitSumAmount.bonus === false
    ) {
      getUnitSumAmount = null;
    } else if (
      getUnitSumAmount === undefined ||
      getUnitSumAmount === null ||
      getUnitSumAmount === 0
    ) {
      return res
        .status(409) // Conflict status code to indicate some kind of expected conflict
        .send(
          `Customer unit sum not available for unit: ${customer_units.join(', ')}. Please contact Admin.`
        );
    }
  }

  let pool = await connectToDatabase();
  let addRewardTransaction;
  try {
    // Check if entry already exists
    let checkResult = await pool
      .request()
      .input('user_id', user_id)
      .input('reward_type', reward_type)
      .query(
        'SELECT 1 FROM points_history WHERE user_id = @user_id AND reward_type = @reward_type'
      );
    // console.log('checkResult', checkResult.recordset);
    if (checkResult.recordset.length > 0) {
      // Entry already exists
      return res
        .status(409)
        .send(
          `Entry with the same user_id: ${user_id} and reward_type: ${reward_type} already exists`
        );
    }

    let customer_data = await pool
      .request()
      .input('user_id', user_id)
      .query('SELECT * FROM customers WHERE id = @user_id');

    let customer_details = customer_data.recordset[0];
    let customer_pan = customer_details.PAN;

    if (customer_details.pan_verified === 0) {
      throw new Error('PAN is not verified for this customer');
    }

    // console.log('customer_details :', customer_details);
    const name = customer_details.name;
    const mobile = customer_details.mobile;
    const email = customer_details.email;

    let customer_units_data;
    if (!tenant) {
      customer_units_data = await pool
        .request()
        .input('PAN', customer_pan)
        .query('SELECT * FROM customer_bookings_units WHERE PAN = @PAN');
    }

    let customer_units = customer_units_data?.recordset || null;
    // console.log('customer_units------------------<<<<<<<<<<<<<<>>>>>>>>>>>>>', customer_units);

    // -------------------- ROLE CHECK LOGIC START --------------------
    let rmDetails = { id: rm_id, first_name: rm_first_name, last_name: rm_last_name };

    let rmData = await pool
      .request()
      .input('rm_id', rm_id)
      .query('SELECT id, role, first_name, last_name FROM admin_users WHERE id = @rm_id');

    if (rmData.recordset.length > 0 && rmData.recordset[0].role === 'CRM' && !tenant) {
      // If ERP, override RM details
      const project = customer_units[0].project;
      const BUId = customer_units[0].BUId;
      const wing = customer_units[0].wing;
      console.log(project, BUId, wing);
      let mapping = await pool
        .request()
        .input('project_id', BUId) // BUId from customer_units
        .input('project_name', project) // project from customer_units
        .input('wing_name', wing) // wing from customer_units
        .query(`
    SELECT admin_user_id 
    FROM admin_users_projects 
    WHERE project_id = @project_id 
      AND project_name = @project_name 
      AND wing_name = @wing_name
      ORDER BY id ASC
  `);

      if (mapping.recordset.length === 0) {
        return res
          .status(404)
          .send(
            `No admin_user mapping found for project: ${project}, BUId: ${BUId}, wing: ${wing}`
          );
      }

      const mappedAdminId = mapping.recordset[0].admin_user_id;

      let mappedRM = await pool
        .request()
        .input('id', mappedAdminId)
        .query('SELECT id, first_name, last_name FROM admin_users WHERE id = @id');

      if (mappedRM.recordset.length === 0) {
        return res.status(404).send(`Mapped RM with id ${mappedAdminId} not found`);
      }

      rmDetails = mappedRM.recordset[0];
      console.log(
        'rmDetails-----------------<<<<<<<<<<||||||||>>>>>>>>>>-------------------->',
        rmDetails
      );
    }
    console.log(' -------------------- ROLE CHECK LOGIC END --------------------');

    let reward_value = null;

    addRewardTransaction = new sql.Transaction(pool);
    await addRewardTransaction.begin();

    console.log('fv_booking_ids', fv_booking_ids);

    if (!tenant && fv_booking_ids && fv_booking_ids.length > 0) {
      insertAllLeadsFromSalesApp = await syncCustomerLeadsFromSalesApp(user_id, fv_booking_ids, {
        unitTypeBonusAmount: getUnitSumAmount,
        transaction: addRewardTransaction,
      });
      if (insertAllLeadsFromSalesApp.inserted > 0) {
        leadsInserted = insertAllLeadsFromSalesApp.inserted;
      }
    }

    if (!tenant && unitDetails.BUId !== 5013) {
      try {
        const fetchRewardConfig = async () => {
          const projectQuery = 'AND project_id = @project_id';
          const tenantCondition = tenant ? 'AND user_role = @role' : projectQuery;
          const tenantQuery = `SELECT * FROM reward_config WHERE type = @bonus ${tenantCondition}`;
          // console.log('tenantQuery : >>>>>>>>>>>>>>>>>>>>>>>>>>>>>>', tenantQuery);

          let request = await pool.request();
          if (!tenant) {
            request.input('project_id', customer_units[0]?.BUId);
          } else {
            request.input('role', role);
          }
          request.input('bonus', 'bonus');

          let reward_config_data = await request.query(tenantQuery);

          // console.log("customer_units[0].BUId", customer_units[0].BUId);
          // console.log('reward_config_data---------->', reward_config_data);

          if (reward_config_data.rowsAffected[0] > 0) {
            return reward_config_data.recordset[0];
          } else {
            throw new Error(`Reward Config not present for project id: ${customer_units[0].BUId}`);
          }
        };

        let reward_config = await fetchRewardConfig();
        reward_value = tenant
          ? reward_config?.reward_amount
          : calculateReward(reward_config, customer_units[0].fv_agreement_value);
        let customer_units_id = tenant ? 0 : customer_units[0].id;
        // console.log('value--->>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>?', reward_value);
        let result = await addRewardTransaction
          .request()
          .input('user_id', sql.Int, user_id)
          .input('transaction_date', currentDate)
          .input('lead_allotment_relation_id', 0)
          .input('points', sql.BigInt, reward_value)
          .input('type', sql.VarChar, 'credit')
          .input('customer_booking_unit_id', customer_units_id)
          .input('reward_type', 'bonus')
          .input('status', 'approved')
          .query(
            'INSERT INTO points_history (user_id, type, points, customer_booking_unit_id, reward_type, transaction_date, status, lead_allotment_relation_id) VALUES (@user_id, @type, @points, @customer_booking_unit_id, @reward_type, @transaction_date,  @status, @lead_allotment_relation_id)'
          );

        await logGlobalEvent({
          application: 'VJOP',
          environment: process.env.NODE_ENV || 'development',
          user_id: rm_id,
          user_role: rmData.recordset[0].role,
          event_type: 'INSERT',
          entity_type: 'points_history',
          entity_id: user_id,
          action: 'addWalletPoints',
          request_data: JSON.stringify(req.body),
          new_values: JSON.stringify({ user_id, reward_type, reward_value, status: 'approved' }),
          status_code: 200,
          remarks: 'Reward points (bonus)inserted successfully',
          source: 'API',
          severity: 'INFO',
        });

        if (!result) {
          return res.status(404).send('Error inserting data');
        }
      } catch (error) {
        console.error('error:', error);
        return res.status(404).send(error.message);
      }
    }

    const final_rm_id = rmDetails.id;
    const final_rm_display_name = `${rmDetails.first_name} ${rmDetails.last_name}`;
    getUnitSumAmount = tenant ? 0 : getUnitSumAmount;
    // console.log('getUnitSumAmount-------------->', getUnitSumAmount);
    let approve_customer = await addRewardTransaction
      .request()
      .input('user_id', user_id)
      .input('rm_id', final_rm_id)
      .input('rm_display_name', final_rm_display_name)
      .input('unit_type_bonus_amount', getUnitSumAmount)
      .query(
        'UPDATE customers SET is_verified = 1, rm_id = @rm_id, rm_display_name = @rm_display_name, unit_type_bonus_amount = @unit_type_bonus_amount WHERE id = @user_id'
      );

    // console.log('approve_customer>>>>>>>>>>>>>>>>>>>>>>>>>>>>>', approve_customer);

    if (approve_customer.rowsAffected[0] == 1) {
      // Log the RM assignment event
      await logGlobalEvent({
        application: 'VJOP',
        environment: process.env.NODE_ENV || 'development',
        user_id: rm_id,
        user_role: rmData.recordset[0]?.role || null,
        event_type: 'UPDATE',
        entity_type: 'customers',
        entity_id: user_id,
        action: 'assignRMToCustomer(addwalletPoints)',
        request_data: JSON.stringify(req.body),
        new_values: JSON.stringify({
          rm_id: final_rm_id,
          rm_display_name: final_rm_display_name,
          user_id,
          unit_type_bonus_amount: getUnitSumAmount,
        }),
        status_code: 200,
        remarks: `Relationship Manager (${final_rm_display_name}) assigned to customer successfully.`,
        source: 'API',
        severity: 'INFO',
      });

      // send WhatsApp Message Here
      if (reward_value !== null || reward_value !== 0) {
        let points = reward_value;
        const body = { rmName: final_rm_display_name, name, mobile, points };
        // console.log('Sending whatsApp Message Here ', rmName, name, mobile, points);
        try {
          rnlrmApproveWhatsAppMessage(body);
          rnlrmApproveEmail({ rmName: final_rm_display_name, name, destination: email, points });
        } catch (error) {
          console.error('Error sending WhatsApp message for RM approval:', error.message);
        }
      }

      // update existing leads with new rm_id
      const getExistingCutomerLead = await pool
        .request()
        .input('user_id', user_id)
        .query(`SELECT [sales_app_lead_display_id] FROM leads WHERE user_id = @user_id`);

      // const numberOfLeads = getExistingCutomerLead.recordset.length;
      // console.log("numberOfLeads   ----->", numberOfLeads);
      const allLeads = getExistingCutomerLead.recordset;

      // console.log("all Leads For This Cutomer :", allLeads);
      // Iterate through each lead and update `rm_id`
      for (const lead of allLeads) {
        console.log('lead----->', lead);
        const sales_app_lead_display_id = lead.sales_app_lead_display_id;

        try {
          await pool
            .request()
            .input('rm_id', final_rm_id)
            .input('sales_app_lead_display_id', sales_app_lead_display_id).query(`
              UPDATE leads 
              SET rm_id = @rm_id 
              WHERE sales_app_lead_display_id = @sales_app_lead_display_id
            `);
          // console.log(`Successfully Added Rm id in RNl to lead: ${sales_app_lead_display_id}`);

          const cuid = formatId(sales_app_lead_display_id);
          const relationshipManagerName = final_rm_display_name;
          console.log('relationshipManagerName', relationshipManagerName);
          console.log('cuid', cuid);
          const body = { cuid, relationshipManagerName };
          const httpsAgent = new https.Agent({ rejectUnauthorized: false });

          const response = await axios.post(
            `${process.env.SALES_APP_BASE_URL}/referral/updateRelationshipManagerName`,
            body,
            { httpsAgent }
          );
          console.log('Response----->', response.data);
        } catch (err) {
          console.error(`Failed to update lead with ID: ${sales_app_lead_display_id}`, err);
        }
      }

      addRewardTransaction.commit();
      return res.status(200).json({ msg: 'Success', ...(leadsInserted > 0 && { leadsInserted }) });
    } else {
      throw new Error('Error occurred while approving customer');
    }
  } catch (err) {
    if (addRewardTransaction) {
      addRewardTransaction.rollback();
    }
    await logGlobalEvent({
      application: 'VJOP',
      environment: process.env.NODE_ENV || 'development',
      user_id: rm_id,
      user_role: null,
      event_type: 'ERROR',
      entity_type: 'points_history',
      entity_id: user_id,
      action: 'addWalletPoints',
      request_data: JSON.stringify(req.body),
      error_message: err.message,
      status_code: 500,
      remarks: 'Error during addWalletPoints API execution',
      source: 'API',
      severity: 'ERROR',
    });

    console.error(err);
    return res.status(500).send(err);
  }
};

export const syncCustomerLeadsFromSalesApp = async (
  user_id,
  fv_booking_ids,
  { unitTypeBonusAmount = null, transaction: externalTransaction = null } = {}
) => {
  const ownTransaction = !externalTransaction;
  let transaction = externalTransaction;

  if (ownTransaction) {
    const pool = await connectToDatabase();
    transaction = new sql.Transaction(pool);
  }

  let leadsInserted = 0;
  let leadsSkipped = 0;
  let failedLeads = [];

  try {
    if (!Array.isArray(fv_booking_ids) || fv_booking_ids.length === 0) {
      console.log(`No valid booking IDs provided`);
      return { success: false, inserted: 0, skipped: 0, message: 'No booking IDs provided' };
    }

    if (ownTransaction) await transaction.begin();

    // Fetch existing leads once
    const requestForExisting = transaction.request();
    const existingLeads = new Set(
      (await requestForExisting.query('SELECT sales_app_lead_id FROM leads')).recordset.map(
        (r) => r.sales_app_lead_id
      )
    );

    for (const bookingId of fv_booking_ids) {
      try {
        let fetchPreAgreementLeadsUrl;
        let fetchPreAgreementLeadsBody;

        if (process.env.NODE_ENV === 'production') {
          fetchPreAgreementLeadsUrl = `${process.env.SALES_APP_BASE_URL}/units/getReferrerPreAgreementLeads`;
          fetchPreAgreementLeadsBody = { referrerBookingId: bookingId };
        } else {
          fetchPreAgreementLeadsUrl = `${process.env.SALES_APP_BASE_URL}/units/fetchReferralLeads`;
          fetchPreAgreementLeadsBody = { bookingId: bookingId };
        }

        const response = await axios.post(fetchPreAgreementLeadsUrl, fetchPreAgreementLeadsBody, {
          httpsAgent: agent,
          headers: {
            'Content-Type': 'application/json',
          },
        });
        const salesData = response.data;

        if (
          !salesData ||
          !salesData.success ||
          !Array.isArray(salesData.data) ||
          salesData.data.length === 0
        ) {
          console.log(`No valid leads found for bookingId: ${bookingId}`);
          continue;
        }

        let customerUnitId = null;
        try {
          const unitRes = await transaction
            .request()
            .input('user_id', sql.Int, user_id)
            .query(
              `SELECT TOP 1 unit_id FROM customer_bookings_units WHERE customer_id = @user_id`
            );
          if (unitRes.recordset.length > 0) {
            customerUnitId = unitRes.recordset[0].unit_id;
          }
        } catch (unitError) {
          console.error(`Error fetching fallback unit_id for user ${user_id}:`, unitError.message);
        }

        for (const lead of salesData.data) {
          try {
            if (!lead.relationship) throw new Error('Lead relationship is null or undefined');

            if (existingLeads.has(lead.salesAppLeadId)) {
              console.log(`Lead ${lead.salesAppLeadId} already exists — skipping`);
              leadsSkipped++;
              continue;
            }

            const finalUnitId = customerUnitId || lead.unitId;
            // const finalUnitId = lead.unitId || customerUnitId;
            if (!finalUnitId) throw new Error(`No valid unit_id found for ${lead.salesAppLeadId}`);

            const insertRequest = transaction.request();
            const result = await insertRequest
              .input('user_id', sql.Int, user_id)
              .input('sales_app_lead_id', sql.VarChar, lead.salesAppLeadId)
              .input('sales_app_lead_display_id', sql.VarChar, lead.salesAppLeadDisplayId)
              .input('name', sql.NVarChar, lead.name)
              .input('mobile', sql.NVarChar, String(lead.mobile))
              .input('email', sql.NVarChar, lead.email)
              .input('unit_id', sql.Int, finalUnitId)
              .input('project_id', sql.VarChar, lead.projectId)
              .input('unit_type', sql.NVarChar, lead.unitType)
              .input('location', sql.NVarChar, lead.location)
              .input('budget', sql.VarChar, lead.budget)
              .input('referred_by', sql.VarChar, lead.referredBy)
              .input('status', sql.VarChar, lead.status || 'Referral Sent')
              .input('lead_relationship', sql.VarChar, lead.relationship)
              .input('is_kyc_done', sql.Bit, lead.isKycDone || 1)
              .input('lead_pan', sql.VarChar, lead.leadPan)
              .input('lead_name_asper_pan', sql.VarChar, lead.leadNameAsperPan)
              .input('sm_relationship_table_id', sql.VarChar, lead.smRelationshipTableId)
              .input('sm_name', sql.VarChar, lead.smName)
              .input('type', sql.NVarChar, lead.type)
              .input('employee_id', sql.VarChar, lead.employeeId).query(`
                INSERT INTO leads (
                  user_id, sales_app_lead_id, sales_app_lead_display_id, name, mobile, email, unit_id, created_at,
                  project_id, unit_type, location, budget, referred_by, status, leadRelationship, IsKycDone,
                  lead_pan, lead_name_asper_pan, sm_relationship_table_id, sm_name, type, employee_id
                )
                OUTPUT INSERTED.id
                VALUES (
                  @user_id, @sales_app_lead_id, @sales_app_lead_display_id, @name, @mobile, @email, @unit_id, GETDATE(),
                  @project_id, @unit_type, @location, @budget, @referred_by, @status, @lead_relationship, @is_kyc_done,
                  @lead_pan, @lead_name_asper_pan, @sm_relationship_table_id, @sm_name, @type, @employee_id
                )
              `);

            const insertedLeadId = result.recordset[0].id;
            console.log(`Lead ${lead.salesAppLeadId} inserted successfully (id=${insertedLeadId})`);
            leadsInserted++;

            //  Call leadAddUnitBonusPointCredit for each inserted lead
            const rewardResponse = await leadAddUnitBonusPointCredit(
              {
                customerId: user_id,
                leadId: insertedLeadId,
                leadRelationship: lead?.relationship,
                unitTypeBonusAmount,
              },
              transaction
            );

            if (
              !rewardResponse.success &&
              rewardResponse?.reason &&
              rewardResponse?.reason !== 'Self referral'
            ) {
              console.warn(
                `Reward not credited for LeadID ${insertedLeadId}:`,
                rewardResponse.message
              );
              throw new Error(rewardResponse.message);
            } else {
              console.log(
                ` Reward credited successfully for LeadID ${insertedLeadId}: ${rewardResponse.pointsCredited}`
              );
            }
          } catch (leadError) {
            failedLeads.push({ leadId: lead.salesAppLeadId, error: leadError.message });
            console.error(`Error inserting lead ${lead.salesAppLeadId}:`, leadError.message);
            throw leadError; // rollback entire transaction
          }
        }
      } catch (batchError) {
        console.error(`Error processing bookingId ${bookingId}:`, batchError.message);
        throw batchError;
      }
    }

    if (ownTransaction) await transaction.commit();

    console.log(` Transaction committed. Inserted: ${leadsInserted}, Skipped: ${leadsSkipped}`);
    return {
      success: true,
      inserted: leadsInserted,
      skipped: leadsSkipped,
      failed: failedLeads.length,
      failedLeads,
    };
  } catch (error) {
    console.error('Transaction failed:', error.message);
    if (ownTransaction) {
      try {
        await transaction.rollback();
        console.log('Transaction rolled back.');
      } catch (rollbackError) {
        console.error('Error rolling back transaction:', rollbackError.message);
      }
      return { success: false, message: error.message, failedLeads };
    }
    throw error; // let caller's transaction handle rollback
  }
};

export const getUnitDetails = async (req, res) => {
  try {
    const { customer_units } = req.body;
    console.log('customer_units', customer_units);
    // console.log('getUnit Details', req.body.customer_units);

    // Establish a database connection
    let pool = await connectToDatabase();

    // Ensure customer_units is an array and has values
    if (!Array.isArray(customer_units) || customer_units.length === 0) {
      return res.status(400).json({ message: 'No customer units provided' });
    }

    const Ids = customer_units.join(', ');
    // console.log('IDS', Ids);

    let customer_data = await pool
      .request()
      .input('id', Ids)
      .query(
        `SELECT id, unit_type, fv_booking_id, BUId 
     FROM customer_bookings_units 
     WHERE id IN (${Ids}) 
     AND unit_type IS NOT NULL`
      );

    // const uniqueUnitType = [...new Set(customer_details)];
    // console.log('uniqueUnitType', customer_data);
    let unitTypeSum = 0;

    // Create a set to store unique unit types
    const uniqueUnitTypes = [];
    const fv_booking_ids = [];

    for (const record of customer_data.recordset) {
      if ([5012, 5013, 160].includes(record.BUId)) {
        // No unit type bonus for BUID 5012 and 160 of Project 'PNPKC'
        console.log(
          `No unit type bonus for BUID: ${record?.BUId} and Unit Type: ${record?.unit_type} and customer_bookings_units: ${record?.id}`
        );
        continue;
      }
      try {
        if (record) {
          console.log('record :', record);
          const unitTypes = record.unit_type;
          const id = record.fv_booking_id;
          // Add each unit type to the array (no uniqueness check here)
          uniqueUnitTypes.push(unitTypes);
          if (id) {
            fv_booking_ids.push(id);
          }
        }
      } catch (error) {
        console.error('Error processing unit type: ', error.message);
      }
    }

    // Log the unit types (for debugging)
    // console.log('All Unit Types: ', uniqueUnitTypes);

    // Now, process each unique unit type and query the bonus amount
    for (const unitType of uniqueUnitTypes) {
      try {
        const amountQuery = `
          SELECT Amount
          FROM [Unit_Type_Bonus_Amount]
          WHERE Unit_Type = @unitType
        `;

        let amountResult = await pool
          .request()
          .input('unitType', sql.NVarChar, unitType)
          .query(amountQuery);

        // console.log('amountResult', amountResult);

        if (amountResult.recordset.length > 0) {
          const amount = amountResult.recordset[0].Amount;
          unitTypeSum = unitTypeSum + amount;
          // console.log(`Amount for ${unitType}:`, amount);
        }
      } catch (error) {
        console.error('Error processing unit type: ', error.message);
      }
    }
    return { unitTypeSum, fv_booking_ids, BUId: customer_data.recordset[0].BUId };
  } catch (error) {
    console.error('Error fetching inventory hierarchy:', error);
    return res.status(500).send('Error fetching inventory hierarchy');
  }
};

export const calculateUnitBonusSum = async (user_id) => {
  try {
    if (!user_id) {
      throw new Error('User ID is required');
    }

    // console.log('Fetching unit details for user:', user_id);

    // Establish a database connection
    let pool = await connectToDatabase();

    // Fetch customer units for the given user_id
    const customerUnitsResult = await pool
      .request()
      .input('customer_id', sql.Int, user_id)
      .query(`SELECT * FROM customer_bookings_units WHERE customer_id = @customer_id`);

    const customerUnits = customerUnitsResult.recordset;
    console.log('customerUnits', customerUnitsResult);

    if (!customerUnits || customerUnits.length === 0) {
      throw new Error('No customer units found for the provided user ID');
    }

    // Extract unit IDs
    const customer_unit_ids = customerUnits.map((unit) => unit.id);
    // console.log('Customer Unit IDs:', customer_unit_ids);

    // Fetch unit types for the retrieved unit IDs
    const Ids = customer_unit_ids.join(', ');
    let customer_data = await pool
      .request()
      .query(
        `SELECT unit_type FROM customer_bookings_units WHERE id IN (${Ids}) AND unit_type IS NOT NULL`
      );

    // console.log('Fetched unit types:', customer_data);

    let unitTypeSum = 0;
    const uniqueUnitTypes = [];

    for (const record of customer_data.recordset) {
      try {
        if (record) {
          const unitType = record.unit_type;
          uniqueUnitTypes.push(unitType);
        }
      } catch (error) {
        console.error('Error processing unit type:', error.message);
      }
    }

    // console.log('All Unit Types:', uniqueUnitTypes);

    // Fetch and sum the bonus amounts for unit types
    for (const unitType of uniqueUnitTypes) {
      try {
        const amountQuery = `
          SELECT Amount
          FROM [Unit_Type_Bonus_Amount]
          WHERE Unit_Type = @unitType
        `;

        let amountResult = await pool
          .request()
          .input('unitType', sql.NVarChar, unitType)
          .query(amountQuery);

        // console.log('Amount result:', amountResult);

        if (amountResult.recordset.length > 0) {
          const amount = amountResult.recordset[0].Amount;
          unitTypeSum += amount;
          // console.log(`Amount for ${unitType}:`, amount);
        }
      } catch (error) {
        console.error('Error processing unit type:', error.message);
      }
    }

    return unitTypeSum;
  } catch (error) {
    console.error('Error calculating unit bonus sum:', error);
    throw error;
  }
};

// export const addWalletPointsOnCustomerProfiling = async (body) => {
//   console.log("addWalletPointsOnCustomerProfiling req.body",body);

//   const { customer_id: user_id, reward_type } = body;
//   // rm_id, rm_last_name, rm_first_name,
//   const currentDate = new Date();

//   let pool = await connectToDatabase();
//   let addRewardTransaction;
//   try {
//     // Check if entry already exists
//     let checkResult = await pool
//       .request()
//       .input("user_id", user_id)
//       .input("reward_type", reward_type)
//       .query(
//         "SELECT 1 FROM points_history WHERE user_id = @user_id AND reward_type = @reward_type"
//       ); //this above query returs 1 if row exists
//     // console.log("checkResult", checkResult.recordset);
//     if (checkResult.recordset.length > 0) {
//       // Entry already exists
//       return res
//         .status(409)
//         .send(
//           `Entry with the same user_id:${user_id} and reward_type:${reward_type} already exists`
//         );
//     }

//     let customer_data = await pool
//       .request()
//       .input("user_id", user_id)
//       .query("SELECT * FROM customers WHERE customer_id = @user_id");

//     let customer_details = customer_data.recordset[0];
//     // console.log('customer_data', customer_data)
//     // console.log('customer_details', customer_details)
//     let customer_pan = customer_details.PAN;

//     let customer_units_data = await pool
//       .request()
//       .input("PAN", customer_pan)
//       .query("SELECT * FROM customer_bookings_units WHERE PAN = @PAN");

//     let customer_units = customer_units_data.recordset;

//     // console.log('customer_units', customer_units)

//     addRewardTransaction = new sql.Transaction(pool);
//     await addRewardTransaction.begin();
//     let result;
//     try {
//       const fetchRewardConfig = async () => {
//         let reward_config_data = await pool
//           .request()
//           .input("project_id", customer_units[0].BUId)
//           .input("bonus", reward_type )
//           .query(
//             "SELECT * FROM reward_config WHERE project_id = @project_id AND type = @bonus"
//           );

//         // console.log("customer_units[0].BUId", customer_units[0].BUId);
//         // console.log("reward_config_data", reward_config_data);

//         if (reward_config_data.rowsAffected[0] > 0) {
//           return reward_config_data.recordset[0];
//         } else {
//           throw new Error(
//             `Reward Config not present for project id: ${customer_units[0].BUId}`
//           );
//         }
//       };

//       let reward_config = await fetchRewardConfig();
//       // let reward_value = calculateReward(
//       //   reward_config,
//       //   customer_units[0].fv_agreement_value
//       // );
//       let reward_value = reward_config.reward_amount;

//       // console.log('reward_config', reward_config)
//       console.log('reward_value', reward_value)

//        result = await addRewardTransaction
//         .request()
//         .input("user_id", sql.Int, user_id)
//         .input("transaction_date", currentDate)
//         .input("lead_allotment_relation_id", 0)
//         .input("points", sql.BigInt, reward_value)
//         .input("type", sql.VarChar, "credit")
//         .input("customer_booking_unit_id", customer_units[0].id)
//         .input("reward_type", reward_type)
//         .input("status", "approved")
//         .query(
//           "INSERT INTO points_history (user_id, type, points, customer_booking_unit_id, reward_type, transaction_date, status, lead_allotment_relation_id) VALUES (@user_id, @type, @points, @customer_booking_unit_id, @reward_type, @transaction_date,  @status, @lead_allotment_relation_id)"
//         );

//       if (!result) {
//         // return res.status(404).send("Error inserting data");
//       }
//     } catch (error) {
//       console.error("error:", error.message);
//       return res.status(404).send(error.message);
//     }

//     // let approve_customer;
//     // // Set rm_id and rm_display_name (concatenation of first and last name)
//     // const rm_display_name = `${rm_first_name} ${rm_last_name}`;

//     // approve_customer = await addRewardTransaction
//     //   .request()
//     //   .input("user_id", user_id)
//     //   .input("rm_id", rm_id)
//     //   .input("rm_display_name", rm_display_name)
//     //   .query(
//     //     "UPDATE customers SET is_verified = 1, rm_id = @rm_id, rm_display_name = @rm_display_name WHERE id = @user_id"
//     //   );

//     if (result.rowsAffected[0] == 1) {
//       addRewardTransaction.commit();
//       // return res.status(200).json({ msg: "Success" });
//     } else {
//       throw new Error("Error occurred while approving customer");
//     }
//   } catch (err) {
//     if (addRewardTransaction) {
//       addRewardTransaction.rollback();
//     }
//     console.error(err);
//     // res.status(500).send(err);
//   }
// };

// export const addWalletPointsOnCustomerProfiling = async ({
//   customer_id,
//   rewardValue: rewardValue,
//   customerUnitId,
//   reward_type,
// }) => {

//   const currentDate = new Date();
//   let pool = await connectToDatabase();
//   console.log('pool', pool)
//   let addRewardTransaction;
//   if (!pool) {
//     throw new Error("Database connection failed");
//   }

//   try {
//     addRewardTransaction = new sql.Transaction(pool);
//     console.log("Starting transaction...");
//     await addRewardTransaction.begin();
//     console.log("Transaction started successfully");

//     let result = await addRewardTransaction
//       .request()
//       .input("user_id", sql.Int, customer_id)
//       .input("transaction_date", currentDate)
//       .input("lead_allotment_relation_id", 0)
//       .input("points", sql.BigInt, rewardValue)
//       .input("type", sql.VarChar, "credit")
//       // .input("customer_booking_unit_id", customerUnits[0].id)
//       .input("customer_booking_unit_id", customerUnitId)
//       .input("reward_type", reward_type)
//       .input("status", "approved")
//       .query(
//         "INSERT INTO points_history (user_id, type, points, customer_booking_unit_id, reward_type, transaction_date, status, lead_allotment_relation_id) VALUES (@user_id, @type, @points, @customer_booking_unit_id, @reward_type, @transaction_date, @status, @lead_allotment_relation_id)"
//       );

//     if (result.rowsAffected[0] === 1) {
//       await addRewardTransaction.commit();
//       console.log("Transaction committed successfully");
//       return {
//         message: "Success",
//         points: rewardValue,
//         is_verified: customerData.is_verified,
//       };
//     }
//      else {
//       throw new Error("Error occurred while inserting reward transaction");
//     }
//   }
//    catch (error) {
//     if (addRewardTransaction) {
//       console.log("Rolling back transaction...");
//       await addRewardTransaction.rollback();
//       console.log("Transaction rolled back");
//     }
//     console.error("Error in addWalletPointsOnCustomerProfiling:", error.message);
//     throw error;
//   }
// };
export const addWalletPointsOnCustomerProfiling = async ({
  customer_id,
  rewardValue,
  customerUnitId,
  reward_type,
}) => {
  console.log('body', {
    customer_id,
    rewardValue,
    customerUnitId,
    reward_type,
  });
  const currentDate = new Date();
  let pool = await connectToDatabase();

  if (!pool) {
    throw new Error('Database connection failed');
  }

  let transaction;

  try {
    // Initialize transaction
    transaction = new sql.Transaction(pool);

    // Begin transaction
    console.log('Starting transaction...');
    await transaction.begin();
    console.log('Transaction started successfully');

    // Insert reward transaction
    const result = await transaction
      .request()
      .input('user_id', sql.Int, customer_id)
      .input('transaction_date', sql.DateTime, currentDate)
      .input('lead_allotment_relation_id', sql.Int, 0)
      .input('points', sql.BigInt, rewardValue)
      .input('type', sql.VarChar, 'credit')
      .input('customer_booking_unit_id', sql.Int, customerUnitId)
      .input('reward_type', sql.VarChar, reward_type)
      .input('status', sql.VarChar, 'approved')
      .query(
        `INSERT INTO points_history 
        (user_id, type, points, customer_booking_unit_id, reward_type, transaction_date, status, lead_allotment_relation_id) 
        VALUES 
        (@user_id, @type, @points, @customer_booking_unit_id, @reward_type, @transaction_date, @status, @lead_allotment_relation_id)`
      );

    // Check if rows were affected
    if (result.rowsAffected[0] === 1) {
      await transaction.commit();
      console.log('Transaction committed successfully');
      return {
        message: 'Success',
        points: rewardValue,
        is_verified: true, // Replace with actual logic if necessary
      };
    } else {
      throw new Error('Failed to insert reward transaction');
    }
  } catch (error) {
    if (transaction) {
      console.log('Rolling back transaction...');
      await transaction.rollback();
      console.log('Transaction rolled back');
    }
    console.error('Error in addWalletPointsOnCustomerProfiling:', error.message);
    throw error;
  }
};

// Check if entry already exists
// let checkResult = await pool
//   .request()
//   .input("user_id", customer_id)
//   .input("reward_type", reward_type)
//   .query(
//     "SELECT 1 FROM points_history WHERE user_id = @user_id AND reward_type = @reward_type"
//   );

// if (checkResult.recordset.length > 0) {
//   throw new Error(
//     `Entry with the same user_id:${customer_id} and reward_type:${reward_type} already exists`
//   );
// }

// let customerData = await pool
//   .request()
//   .input("user_id", customer_id)
//   .query("SELECT * FROM customers WHERE customer_id = @user_id");

// let customerDetails = customerData.recordset[0];
// if (!customerDetails) {
//   throw new Error(`Customer with ID ${customer_id} not found`);
// }

// let customerPan = customerDetails.PAN;

// let customerUnitsData = await pool
//   .request()
//   .input("PAN", customerPan)
//   .query("SELECT * FROM customer_bookings_units WHERE PAN = @PAN");

// let customerUnits = customerUnitsData.recordset;
// if (customerUnits.length === 0) {
//   throw new Error(`No booking units found for PAN ${customerPan}`);
// }
// const fetchRewardConfig = async () => {
//   let rewardConfigData = await pool
//     .request()
//     .input("project_id", customerUnits[0].BUId)
//     .input("type", reward_type)
//     .query(
//       "SELECT * FROM reward_config WHERE project_id = @project_id AND type = @type  AND CAST(DATEADD(MINUTE, 330, GETDATE()) AS DATE) BETWEEN CAST(reward_start_date AS DATE) AND CAST(reward_end_date AS DATE);"
//     );

//   if (rewardConfigData.rowsAffected[0] > 0) {
//     return rewardConfigData.recordset[0];
//   } else {
//     throw new Error(
//       `Reward Config not present for project id: ${customerUnits[0].BUId}`
//     );
//   }
// };

// let rewardConfig = await fetchRewardConfig();
// let rewardValue = rewardConfig.reward_amount;

export const getWalletBanksByUserId = async (req, res) => {
  const { user_id } = req.body;
  let pool = await connectToDatabase();
  try {
    const result = await pool.request().input('user_id', user_id).query(`
        SELECT * FROM bank_details where user_id= @user_id`);

    if (!result || result.recordset.length == 0) {
      return res.status(404).json({ msg: 'Customers bank details not found' });
    }
    return res.status(200).json({ msg: 'Success', data: result.recordset });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ msg: 'Internal server error' });
  }
};

export const getWalletBalanceByUserId = async (req, res) => {
  const { user_id } = req.query;
  // console.log("getWalletBanksByUserId", req.query);

  let pool = await connectToDatabase();
  try {
    const balanceQuery = await pool.request().input('customerId', user_id).query(`
        SELECT 
        SUM(CASE WHEN type = 'credit' AND (status = 'success' OR status = 'approved') THEN points ELSE 0 END) AS credited_points,
        SUM(CASE WHEN type = 'debit' AND (status = 'success' OR status = 'processing') THEN points ELSE 0 END) AS debited_points,
        SUM(CASE WHEN type = 'debit' AND (status = 'success' OR status = 'processing') THEN TDS ELSE 0 END) AS total_tds
        FROM [points_history]
        WHERE user_id = @customerId
    `);

    const creditPoints = balanceQuery.recordset[0].credited_points
      ? balanceQuery.recordset[0].credited_points
      : 0;
    const debitPoints = balanceQuery.recordset[0].debited_points
      ? balanceQuery.recordset[0].debited_points
      : 0;
    const totalTDSPpoints = balanceQuery.recordset[0].total_tds
      ? balanceQuery.recordset[0].total_tds
      : 0;

    const creditedBalance = parseFloat(creditPoints).toFixed(2);
    const debitedBalance = parseFloat(debitPoints).toFixed(2);
    const totalTDS = parseFloat(totalTDSPpoints).toFixed(2);
    let totalBalance = (creditedBalance - debitedBalance - totalTDS).toFixed(2);
    // If the sum is very close to zero, treat it as zero
    totalBalance = Math.abs(totalBalance) < 1e-10 ? 0 : totalBalance;

    // console.log("totalBalance", totalBalance);
    // console.log("debitPoints", debitPoints);
    // console.log("totalTDSPpoints", totalTDSPpoints);

    if (totalBalance == null) {
      return res.status(404).json({ message: 'Error fetching balance' });
    }
    return res.status(200).json({ message: 'Success', data: { totalBalance } });
  } catch (err) {
    console.log('Error fetching wallet balance:', err);
    return res.status(500).json({ message: 'Internal server error' });
  }
};

export const getTotalPointsByUserId = async (req, res) => {
  const { user_id } = req.query;

  let pool = await connectToDatabase();
  try {
    const totalPointsQuery = await pool.request().input('user_id', user_id).query(`
        SELECT SUM(points) AS totalPoints FROM points_history where user_id=${user_id} AND type = 'credit'`);
    let totalPoints = parseFloat(
      totalPointsQuery.recordset[0].totalPoints ? totalPointsQuery.recordset[0].totalPoints : 0
    ).toFixed(2);

    totalPoints = Math.abs(totalPoints) < 1e-10 ? 0 : totalPoints;

    if (!totalPoints) {
      return res.status(404).json({ msg: 'Error fetching balance' });
    }
    return res.status(200).json({ msg: 'Success', data: { totalPoints } });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ msg: 'Internal server error' });
  }
};

export const getWalletTrasactionsByUserId = async (req, res) => {
  const { user_id } = req.query;

  let pool = await connectToDatabase();
  try {
    // console.log("getWalletTrasactionsByUserId Called .............")
    const result = await pool.request().input('user_id', user_id).query(`
      SELECT 
    ph.status AS pointHistoryStatus,
    ph.id AS pointHistoryId,
    ph.*,
    t.*,
    la.*,
    l.id as leadId,
    l.name as leadName,
    i.level4
FROM 
    [points_history] ph
LEFT JOIN 
    [transactions] t ON ph.transaction_id = t.id
LEFT JOIN 
    [lead_allotments] la ON ph.lead_allotment_relation_id = la.id
LEFT JOIN 
    [Inventory] i ON i.UnitId= la.farvisionUnitId
LEFT JOIN 
    [leads] l ON l.id = la.rnl_lead_id
WHERE 
    ph.user_id=${user_id}
AND ph.points <> 0
ORDER BY ph.id desc`);

    if (!result) {
      return res.status(404).json({ msg: 'No tranctions Found ' });
    }

    return res.status(200).json({ msg: 'Success', data: result.recordset });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ msg: 'Internal server error' });
  }
};

export const getWalletDetails = async (req, res) => {
  // console.log("Request Body:", req.body);

  const { pointHistoryId } = req.body;

  if (!pointHistoryId) {
    return res.status(400).json({ success: false, message: 'PointHistoryId is required' });
  }

  try {
    // Connect to the database
    const pool = await connectToDatabase();
    const transaction = new sql.Transaction(pool);
    await transaction.begin();

    // Query the database for the given pointHistoryId with joins
    const result = await pool.request().input('pointHistoryId', sql.Int, pointHistoryId) // Assuming pointHistoryId is an integer
      .query(`
        SELECT 
          ph.id AS pointHistoryId,
          ph.user_id,
          ph.lead_allotment_relation_id,
          ph.points,
          ph.created_at,
          -- ph.bank_id,
          ph.customer_booking_unit_id,
          ph.type AS transactionType,
          ph.reward_type,
          -- ph.bonus_debited,
          ph.transaction_type,
          ph.transaction_date,
          ph.status,
          -- ph.transaction_id,
          ph.TDS,
          ph.Sub_reward_type,
          -- ph.LeadID,
          ph.description,
          ph.invoice_no,
          la.unitNo AS leadUnitNo,
          la.wingName AS leadWingName,
          la.projectName AS leadProjectName,
          -- la.bsp AS leadBSP,
          -- la.status AS leadAllotmentStatus,
          l.name AS leadName,
          l.mobile AS leadMobile,
          l.email AS leadEmail,
          l.lead_name_asper_pan AS leadNameAsPerPAN,
          l.project_id AS leadProjectId,
          l.unit_id AS leadUnitId
        FROM 
          [points_history] ph
        LEFT JOIN 
          [lead_allotments] la ON ph.lead_allotment_relation_id = la.id
        LEFT JOIN 
          [leads] l ON la.rnl_lead_id = l.id
        WHERE 
          ph.id = @pointHistoryId
      `);

    if (result.recordset.length === 0) {
      return res.status(404).json({
        success: false,
        message: 'No transaction found for the provided PointHistoryId',
      });
    }

    // Return the first result
    return res.status(200).json({ success: true, data: result.recordset[0] });
  } catch (error) {
    console.error('Error fetching wallet details:', error);
    return res.status(500).json({
      success: false,
      message: 'Internal Server Error',
      error: error.message,
    });
  }
};

export const getFinalRedeemableBalance = async (req, res) => {
  // console.log("getFinalRedeemableBalance running...");
  const { project_id, user_id } = req.query;

  try {
    const redeemablePointsArray = await calculateFinalRedeemablePointsFE(user_id, project_id);
    // console.log('redeemablePointsArray in getFinalRedeemableBalance: ', redeemablePointsArray);

    // Calculate the sum of points
    const finalRedeemableBalance = redeemablePointsArray.reduce((total, transaction) => {
      return total + (transaction.points || 0); // Ensure points is a number, default to 0 if undefined
    }, 0);

    let currentDayUPItransactionsTotal = 0;
    let pool = await connectToDatabase();
    // console.log("getWalletTrasactionsByUserId Called .............")
    const currentDayUPItransactionsTotalQuery = await pool.request().query(`
          SELECT SUM(points) AS sumOfCurrentDateUpiTransactions
              FROM points_history
          WHERE 
              type = 'debit'
              AND status IN ('success', 'processing')
              AND transaction_type in ('UPI','upi')
              AND CAST(created_at AS DATE) = CAST(GETDATE() AS DATE);
      `);

    currentDayUPItransactionsTotal =
      currentDayUPItransactionsTotalQuery?.recordset[0]?.sumOfCurrentDateUpiTransactions || 0;

    return res.status(200).json({
      success: true,
      finalRedeemableBalance,
      currentDayUPItransactionsTotal,
    });
  } catch (error) {
    console.error('Error in getFinalRedeemableBalance: ', error.message);
    if (error.message == 'NO REWARD CONFIG FOUND') {
      return res.status(400).json({
        success: false,
        message: 'Reward Config Not Found. Please Contact your RM.',
      });
    }
    return res.status(400).json({
      success: false,
      message: 'Something went wrong while fetching finalRedeemableBalance',
    });
  }
};

const calculateRedeemableBonusPointsFE = async (customerId, projectId, user_role) => {
  //this function will calculate redeemable bonus points

  let initialRedeemBonus = 0;
  // let profileCompleteBonus = 0;
  let welcomeBonus = 0;

  try {
    let pool = await connectToDatabase();
    //Check points history to get bonus credited for the customer
    let QueryToGetCreditedBonus = await pool.request().input('customerId', customerId || 0).query(`
              SELECT
                  points
              FROM 
                  points_history
              WHERE
                  user_id = @customerId
                  and type = 'credit' 
                  and reward_type = 'bonus'
                  and status = 'approved'
          `);
    // console.log("QueryToGetCreditedBonus: ", QueryToGetCreditedBonus);

    const creditedBonus = QueryToGetCreditedBonus?.recordset[0]?.points || 0;

    //Check points history to check if initial_redeem_bonus is redeemed
    let pointsHistoryQuery = await pool.request().input('customerId', customerId || 0).query(`
              SELECT 1
              FROM points_history
              WHERE 
                  reward_type = 'initial_redeem_bonus'
                  AND (status = 'success' OR status = 'processing')
                  AND type = 'debit'
                  AND user_id = @customerId;
           `);
    // console.log("pointsHistoryQuery: ", pointsHistoryQuery);

    let initialRedeemBonusAlreadyRedeemed = 0;

    if (pointsHistoryQuery.rowsAffected[0] > 0) {
      initialRedeemBonusAlreadyRedeemed = 1;
    }

    // console.log(
    //   "initialRedeemBonusAlreadyRedeemed: ",
    //   initialRedeemBonusAlreadyRedeemed
    // );

    //Check reward_config to check initial_redeem_bonus and Bonus configuration
    let initial_redeem_bonusQuery;

    if (['customer', 'dbo', 'user'].includes(user_role?.toLowerCase())) {
      initial_redeem_bonusQuery = await pool.request().input('projectId', projectId || 0).query(`
                  SELECT
                      project_id, reward_type, type, reward_percentage, reward_amount, is_disabled
                  FROM 
                      reward_config
                  WHERE
                      project_id = @projectId
                      AND type = 'initial_redeem_bonus'
                      AND is_disabled = 0
                      AND CAST(DATEADD(MINUTE, 330, GETDATE()) AS DATE) BETWEEN CAST(reward_start_date AS DATE) AND CAST(reward_end_date AS DATE);
              `);
    } else {
      initial_redeem_bonusQuery = await pool.request().input('user_role', user_role || 0).query(`
                  SELECT
                      project_id, reward_type, type, reward_percentage, reward_amount, is_disabled
                  FROM 
                      reward_config
                  WHERE
                     -- project_id = @projectId
                     user_role = @user_role
                      AND type = 'initial_redeem_bonus'
                      AND is_disabled = 0
                      AND CAST(DATEADD(MINUTE, 330, GETDATE()) AS DATE) BETWEEN CAST(reward_start_date AS DATE) AND CAST(reward_end_date AS DATE);
              `);
    }
    // console.log("initial_redeem_bonusQuery: ", initial_redeem_bonusQuery);

    // Check if the query returned any rows
    if (!initial_redeem_bonusQuery?.recordset?.length) {
      console.log('NO REWARD CONFIG FOUND... block executed...');
      throw new Error('NO REWARD CONFIG FOUND');
    }

    const initialRedeemBonusRewardType = initial_redeem_bonusQuery?.recordset[0]?.reward_type;
    const initialRedeemBonusRewardPercentage =
      initial_redeem_bonusQuery?.recordset[0]?.reward_percentage;
    const initialRedeemBonusRewardAmount =
      initial_redeem_bonusQuery?.recordset[0]?.reward_amount || 0;
    // console.log("initialRedeemBonusRewardType: ", initialRedeemBonusRewardType);
    // console.log(
    //   "initialRedeemBonusRewardType: ",
    //   initialRedeemBonusRewardPercentage
    // );
    // console.log(
    //   "initialRedeemBonusRewardType: ",
    //   initialRedeemBonusRewardAmount
    // );

    //Calculate FIXED or PERCENTAGE initial_redeem_bonus
    if (initialRedeemBonusRewardType === 'fixed') {
      initialRedeemBonus = initialRedeemBonusRewardAmount;
    }
    if (initialRedeemBonusRewardType === 'percentage') {
      if (initialRedeemBonusRewardPercentage) {
        initialRedeemBonus = (initialRedeemBonusRewardPercentage / 100) * creditedBonus;
      } else {
        console.error('Reward percentage not found');
        initialRedeemBonus = 0; // Default value if percentage is missing.
      }
    }

    // console.log(
    //   "initialRedeemBonus calculated from reward_config: ",
    //   initialRedeemBonus
    // );

    //GET PROFILE COMPLETE BONUS CREDITED and DEBITED ENTRY FROM POINTS HISTORY
    // let QueryToGetProfileCompleteBonus = await pool.request().input('customerId', customerId || 0)
    //   .query(`
    //       SELECT
    //       SUM(CASE
    //               WHEN type = 'credit' AND status = 'approved'
    //               THEN points
    //               ELSE 0
    //           END) AS total_profile_complete_credit,
    //       SUM(CASE
    //               WHEN type = 'debit' AND (status = 'success' OR status = 'processing')
    //               THEN points
    //               ELSE 0
    //           END) AS total_profile_complete_debit
    //       FROM
    //       points_history
    //       WHERE
    //       user_id = @customerId
    //       AND reward_type = 'customer_profile_complete';
    //       `);
    // console.log(
    //   "QueryToGetProfileCompleteBonus: ",
    //   QueryToGetProfileCompleteBonus
    // );

    // const profileCompleteBonusCredited =
    //   QueryToGetProfileCompleteBonus?.recordset[0].total_profile_complete_credit || 0;
    // const profileCompleteBonusDebited =
    //   QueryToGetProfileCompleteBonus?.recordset[0].total_profile_complete_debit || 0;
    // const redeemableProfileCompleteBonus =
    //   profileCompleteBonusCredited - profileCompleteBonusDebited;
    // profileCompleteBonus = redeemableProfileCompleteBonus;

    //GET WELCOME BONUS CREDITED and DEBITED ENTRY FROM POINTS HISTORY
    let QueryToGetWelcomeBonus = await pool.request().input('customerId', customerId || 0).query(`
          SELECT
          (SELECT MIN(points) AS points
          FROM points_history
          WHERE user_id = @customerId 
            AND type = 'credit' 
            AND status = 'approved' 
            AND reward_type = 'bonus'
          ) AS total_bonus_credit,
      
          (SELECT MIN(points) AS points
          FROM points_history
          WHERE user_id = @customerId 
            AND type = 'credit' 
            AND status = 'approved' 
            AND reward_type = 'customer_profile_complete'
          ) AS total_customer_profile_complete_credit,
      
          SUM(CASE 
                  WHEN type = 'debit' AND reward_type = 'bonus' AND (status = 'success' OR status = 'processing') 
                  THEN points + TDS
                  ELSE 0 
              END) AS total_welcome_bonus_debit
      FROM 
          points_history
      WHERE 
          user_id = @customerId;
      `);
    // console.log("QueryToGetWelcomeBonus: ", QueryToGetWelcomeBonus);

    const welcomeBonusCredited =
      (QueryToGetWelcomeBonus?.recordset[0].total_bonus_credit || 0) +
      (QueryToGetWelcomeBonus?.recordset[0].total_customer_profile_complete_credit || 0);
    const welcomeBonusDebited = QueryToGetWelcomeBonus?.recordset[0].total_welcome_bonus_debit || 0;
    const redeemableWelcomeBonus = welcomeBonusCredited - welcomeBonusDebited;
    welcomeBonus = redeemableWelcomeBonus;

    let finalBonus = 0;
    //Calculate final available bonus
    // if (initialRedeemBonusAlreadyRedeemed) {
    // console.log('initial already redeemed... Calculating final bonus...');
    finalBonus = welcomeBonus - initialRedeemBonus; // Always minus initialBonus value. As we are adding entries of bonus and initial bonus separately.
    // console.log(`finalBonus = ${welcomeBonus} - ${initialRedeemBonus}`);
    // } else {
    // finalBonus = profileCompleteBonus + welcomeBonus - initialRedeemBonus; // Always minus initialBonus value. As we are adding entries of bonus and initial bonus separately.
    // console.log(`finalBonus = ${profileCompleteBonus} + ${welcomeBonus} - ${initialRedeemBonus}`);
    // // } else {
    //     finalBonus = profileCompleteBonus + welcomeBonus;
    // }

    //RETURN FINAL BONUS VALUES
    if (initialRedeemBonusAlreadyRedeemed) {
      return {
        bonus: finalBonus,
      };
    } else {
      return {
        bonus: finalBonus,
        initial_redeem_bonus: initialRedeemBonus,
      };
    }
  } catch (error) {
    console.error('Error for REWARD_CONFIG SCENARIO --> ', error);
    if (error.message === 'NO REWARD CONFIG FOUND') {
      return { rewardConfigNotFound: true };
    } else {
      return {};
    }
  }
};

export const calculatedRedeemableNewBuyerDiscountPointsFE = async (customerId) => {
  try {
    let pool = await connectToDatabase();

    // Fetch latest approved credit per lead_allotment_relation_id
    const creditedQuery = await pool.request().input('customerId', sql.Int, customerId || 0).query(`
        SELECT
    lead_allotment_relation_id,
    SUM(points) AS points
  FROM points_history WITH (NOLOCK)
  WHERE user_id = @customerId
    AND [type] = 'credit'
    AND reward_type = 'special_initial_redeem_bonus'
    AND [status] = 'approved'
  GROUP BY lead_allotment_relation_id;
    `);

    // Fetch latest approved debit per lead_allotment_relation_id
    const debitedQuery = await pool.request().input('customerId', sql.Int, customerId || 0).query(`
      SELECT
        lead_allotment_relation_id,
        SUM(points + ISNULL(tds, 0)) AS total_debited,
        SUM(ISNULL(tds, 0)) AS total_tds
      FROM points_history WITH (NOLOCK)
      WHERE user_id = @customerId
        AND [type] = 'debit'
        AND reward_type = 'special_initial_redeem_bonus'
        AND ([status] = 'success' OR [status] = 'processing')
      GROUP BY lead_allotment_relation_id;
    `);

    const creditMap = {};
    for (const row of creditedQuery.recordset) {
      creditMap[row.lead_allotment_relation_id] = {
        creditedPoints: row.points,
      };
    }

    for (const row of debitedQuery.recordset) {
      const allotmentId = row.lead_allotment_relation_id;
      if (creditMap[allotmentId]) {
        creditMap[allotmentId].debitedPoints = row.total_debited || 0;
        creditMap[allotmentId].tds = row.total_tds || 0;
      }
    }

    const result = Object.entries(creditMap).map(
      ([leadAllotmentRelationId, { creditedPoints, debitedPoints = 0, tds = 0 }]) => ({
        rewardType: 'special_initial_redeem_bonus',
        points: creditedPoints - debitedPoints,
        transactionValue: 0,
        tds,
        additionalDetails: {
          lead_allotment_relation_id: leadAllotmentRelationId,
        },
      })
    );

    return result;
  } catch (error) {
    console.error('Error in calculateNewBuyerDiscountPoints: ', error?.message);
    return [];
  }
};

export const calculatedRedeemableExistingBuyerDiscountPointsFE = async (customerId) => {
  //this function will calculate redeemable existing buyer discount points
  // console.log("customerId: ", customerId);
  try {
    let pool = await connectToDatabase();

    // Fetch latest approved credit per lead_allotment_relation_id
    const creditedQuery = await pool.request().input('customerId', sql.Int, customerId || 0).query(`
      WITH RankedCredits AS (
        SELECT
          lead_allotment_relation_id,
          points,
          ROW_NUMBER() OVER (
            PARTITION BY lead_allotment_relation_id
            ORDER BY created_at DESC
          ) AS rn
        FROM points_history WITH (NOLOCK)
        WHERE user_id = @customerId
          AND [type] = 'credit'
          AND reward_type = 'existing_buyer_discount'
          AND [status] = 'approved'
      )
      SELECT lead_allotment_relation_id, points
      FROM RankedCredits
      WHERE rn = 1;
    `);

    // Fetch latest approved debit per lead_allotment_relation_id
    const debitedQuery = await pool.request().input('customerId', sql.Int, customerId || 0).query(`
      SELECT
        lead_allotment_relation_id,
        SUM(points + ISNULL(tds, 0)) AS total_debited,
        SUM(ISNULL(tds, 0)) AS total_tds
      FROM points_history WITH (NOLOCK)
      WHERE user_id = @customerId
        AND [type] = 'debit'
        AND reward_type = 'existing_buyer_discount'
        AND ([status] = 'success' OR [status] = 'processing')
      GROUP BY lead_allotment_relation_id;
    `);

    const creditMap = {};
    for (const row of creditedQuery.recordset) {
      creditMap[row.lead_allotment_relation_id] = {
        creditedPoints: row.points,
      };
    }

    for (const row of debitedQuery.recordset) {
      if (creditMap[row.lead_allotment_relation_id]) {
        creditMap[row.lead_allotment_relation_id].debitedPoints = row.total_debited || 0;
        creditMap[row.lead_allotment_relation_id].tds = row.total_tds || 0;
      }
    }

    // console.log('creditMap -----------> ', creditMap);
    const result = Object.entries(creditMap).map(
      ([leadAllotmentRelationId, { creditedPoints, debitedPoints = 0, tds = 0 }]) => ({
        rewardType: 'existing_buyer_discount',
        points: creditedPoints - debitedPoints,
        transactionValue: 0,
        tds,
        additionalDetails: {
          lead_allotment_relation_id: leadAllotmentRelationId,
        },
      })
    );

    return result;
  } catch (error) {
    console.error('Error in calculateNewBuyerDiscountPoints: ', error?.message);
    return [];
  }
};

//OLD LOGIC
// const calculateRedeemableLeadAgreementPointsFE = async (customerId) => {
//   //this function will calculate redeemable lead points
//   try {
//     let pool = await connectToDatabase();
//     //Check points history to get lead_agreemnet_bonus credited for the customer
//     let CreditedLeadAgreementPointsQuery = await pool
//       .request()
//       .input("customerId", customerId || 0).query(`
//         SELECT
//             MIN(points) AS points,
//             lead_allotment_relation_id
//         FROM
//             points_history
//         WHERE
//             user_id = @customerId
//             AND type = 'credit'
//             AND reward_type = 'lead_agreement_done'
//             AND status = 'approved'
//         GROUP BY
//             lead_allotment_relation_id;
//       `);
//     console.log(
//       "CreditedLeadAgreementPointsQuery: ",
//       CreditedLeadAgreementPointsQuery
//     );

//     const creditedleadAgreementPointsArray =
//       CreditedLeadAgreementPointsQuery?.recordset;
//     console.log({ creditedleadAgreementPointsArray });
//     //Check points history to get lead_agreemnet_bonus credited for the customer
//     let DebitedLeadAgreementPointsQuery = await pool
//       .request()
//       .input("customerId", customerId || 0).query(`
//               SELECT
//                   points, TDS, lead_allotment_relation_id
//               FROM
//                   points_history
//               WHERE
//                   user_id = @customerId
//                   and type = 'debit'
//                   and reward_type = 'lead_agreement_done'
//                   and (status = 'success' or status = 'processing')
//           `);
//     console.log(
//       "DebitedLeadAgreementPointsQuery: ",
//       DebitedLeadAgreementPointsQuery
//     );

//     const debitedleadAgreementPointsArray =
//       DebitedLeadAgreementPointsQuery?.recordset?.map((item) => ({
//         ...item,
//         totalpoints: item.points + item.TDS,
//       }));

//     console.log({ debitedleadAgreementPointsArray });

//     const notDebitedArray = creditedleadAgreementPointsArray.filter(
//       (creditedItem) => {
//         const debitedItem = debitedleadAgreementPointsArray.find(
//           (debitedItem) =>
//             debitedItem.lead_allotment_relation_id ===
//               creditedItem.lead_allotment_relation_id &&
//             debitedItem.totalpoints === creditedItem.points
//         );

//         // Include in final result if no matching debited item is found
//         return !debitedItem;
//       }
//     );

//     console.log("notDebitedArray: ", notDebitedArray);
//     return notDebitedArray;
//   } catch (error) {
//     console.log("Error: ", error);
//     return [];
//   }
// };

//NEW LOGIC
export const calculateRedeemableLeadAgreementPointsFE = async (customerId) => {
  try {
    let pool = await connectToDatabase();

    // 1) Sum all credits and debits grouped by lead_allotment_relation_id
    const queryResult = await pool.request().input('customerId', sql.Int, customerId || 0).query(`
       SELECT
          lead_allotment_relation_id,
          COALESCE(
            SUM(
              CASE WHEN [type] = 'credit'
                        AND status = 'approved'
                        AND reward_type = 'lead_agreement_done'
                  THEN points
                  ELSE 0 
              END
            ), 0
          ) AS total_credited,
          COALESCE(
            SUM(
              CASE WHEN [type] = 'debit'
                        AND status IN ('success','processing')
                        AND reward_type = 'lead_agreement_done'
                  THEN (points + TDS)
                  ELSE 0
              END
            ), 0
          ) AS total_debited
      FROM points_history
      WHERE
        user_id = @customerId
        -- Filter out rows that are NOT for lead_agreement_done
        AND reward_type = 'lead_agreement_done'
      GROUP BY lead_allotment_relation_id;

      `);

    // 1) Summation
    const recordset = queryResult.recordset || [];

    const totalCredited = recordset.reduce((sum, row) => sum + (row.total_credited || 0), 0);
    const totalDebited = recordset.reduce((sum, row) => sum + (row.total_debited || 0), 0);

    // 2) Compute net for ALL leads combined
    const netPoints = totalCredited - totalDebited;

    // 3) Return an array with a single object
    return [
      {
        rewardType: 'lead_agreement_done',
        points: netPoints,
        transactionValue: 0,
        tds: 0,
        additionalDetails: {},
      },
    ];
  } catch (error) {
    console.error('Error: ', error);
    return [];
  }
};
const getUserRoleById = async (customerId) => {
  let pool = await connectToDatabase();
  const userRoleQuery = await pool.request().input('customerId', sql.Int, customerId || 0).query(`  
      SELECT role
      FROM customers
      WHERE id = @customerId;
    `);
  return userRoleQuery?.recordset[0]?.role || null;
};
export const calculateFinalRedeemablePointsFE = async (customerId, projectId) => {
  // This function will calculate redeemable lead points
  const user_role = await getUserRoleById(customerId);
  const isUserRoleCustomer = ['customer', 'dbo', 'user'].includes(user_role?.toLowerCase());

  // Return empty array if customerId or projectId is null.
  if (isUserRoleCustomer) {
    if (!customerId || !projectId) {
      return [];
    }
  }

  try {
    let calculatedUnitBonusPoints = [];
    let earlyPaymentRewardPoints = [];

    const calculatedBonusPoints = await calculateRedeemableBonusPointsFE(
      customerId,
      projectId,
      user_role
    );

    // Check if rewardConfigNotFound key exists and its value is true
    if (calculatedBonusPoints?.rewardConfigNotFound === true) {
      throw new Error('NO REWARD CONFIG FOUND');
    }

    const isManualZero = await hasManualZeroFE(customerId);
    // New and Existing Buyer Discount Starts here
    const calculatedExistingBuyerDiscountPoints =
      await calculatedRedeemableExistingBuyerDiscountPointsFE(customerId);
    const calculatedNewBuyerDiscountPoints =
      await calculatedRedeemableNewBuyerDiscountPointsFE(customerId);
    // console.log('calculatedExistingBuyerDiscountPoints: ', calculatedExistingBuyerDiscountPoints);
    // console.log('calculatedNewBuyerDiscountPoints: ', calculatedNewBuyerDiscountPoints);
    // Ends Here
    const calculatedAgreementPoints = await calculateRedeemableLeadAgreementPointsFE(customerId);
    // console.log('calculatedAgreementPoints: ', calculatedAgreementPoints);

    if (
      Array.isArray(calculatedAgreementPoints) &&
      calculatedAgreementPoints.length > 0 &&
      calculatedAgreementPoints[0]?.points > 0 &&
      isManualZero
    ) {
      // console.log('------Agreement Points Found... CALCULATING UNIT_BONUS------');
      // Calculate unit_bonus only if there are agreement points and isManualZero is true
      calculatedUnitBonusPoints = await calculateRedeemableUnitBonusPointsFE(customerId);
    }

    if (
      Array.isArray(calculatedAgreementPoints) &&
      calculatedAgreementPoints.length > 0 &&
      calculatedAgreementPoints[0]?.points > 0
    ) {
      // console.log('------Agreement Points Found... CALCULATING UNIT_BONUS------');
      // Calculate unit_bonus only if there are agreement points and isManualZero is true
      earlyPaymentRewardPoints = await calculateRedeemableEarlyPaymentRewardPointsFE(customerId);
    }
    // console.log('calculatedBonusPoints: ', calculatedBonusPoints);

    // Prepare the agreement transactions
    const agreementTransactions = calculatedAgreementPoints.map((agreement) => ({
      rewardType: 'lead_agreement_done',
      points: agreement.points,
      transactionValue: 0,
      tds: 0,
      additionalDetails: {
        lead_allotment_relation_id: agreement.lead_allotment_relation_id,
      },
    }));

    // Prepare the bonus transactions, but include only if there are agreement transactions

    let pool = await connectToDatabase();
    let ifHasLeadWithAgreementDone = await pool.request().input('customerId', customerId || 0)
      .query(`
          SELECT 1
          FROM 
              points_history WITH (ROWLOCK, UPDLOCK)
          WHERE
              user_id = @customerId
              and type = 'credit' 
              and reward_type = 'lead_agreement_done'
              and status = 'approved'
      `);
    // console.log("ifHasLeadWithAgreementDone: ", ifHasLeadWithAgreementDone);

    let leadAgreementDoneFound = false;
    if (ifHasLeadWithAgreementDone?.recordset?.length > 0) {
      leadAgreementDoneFound = true;
    }
    // console.log('leadAgreementDoneFound: ', leadAgreementDoneFound);
    // const bonusTransactions = Object.entries(calculatedBonusPoints)
    //   .filter(
    //     ([rewardType]) => rewardType !== "bonus" || leadAgreementDoneFound
    //   )
    //   .map(([rewardType, points]) => ({
    //     rewardType,
    //     points,
    //     transactionValue: 0,
    //     tds: 0,
    //     additionalDetails: {},
    //   }));

    const bonusTransactions = Object.entries(calculatedBonusPoints || {})
      .filter(([rewardType]) => {
        // Include "unit_bonus" and "bonus" only if leadAgreementDoneFound is true
        if ((rewardType === 'unit_bonus' || rewardType === 'bonus') && !leadAgreementDoneFound)
          return false;
        return true; // Include everything else
      })
      .map(([rewardType, points]) => ({
        rewardType,
        points,
        transactionValue: 0,
        tds: 0,
        additionalDetails: {},
      }));

    // console.log("bonusTransactions --> ", bonusTransactions);
    // console.log("agreementTransactions --> ", bonusTransactions);
    // console.log("calculatedUnitBonusPoints --> ", bonusTransactions);

    // Combine all transactions into a single array
    const finalTransactions = [
      ...bonusTransactions,
      ...agreementTransactions,
      ...calculatedUnitBonusPoints,
      ...calculatedExistingBuyerDiscountPoints,
      ...calculatedNewBuyerDiscountPoints,
      ...earlyPaymentRewardPoints,
    ];
    // console.log('finalTransactions', finalTransactions)

    // Calculate Actual transaction value and TDS, then return the final array of transactions
    return getFinalTransactionValueAndTDS(
      finalTransactions,
      WALLET_CONSTANTS.PAYMENT_TDS_PERCENTAGE || 10
    );
  } catch (error) {
    console.error('Error 1269 line: ', error);
    console.error('Error.message 12670 line: ', error.message);
    if (error.message == 'NO REWARD CONFIG FOUND') {
      console.error('Throwing error from 1272 Line.');
      throw new Error(error.message);
    }
  }
};

export const calculateTotalRedeemablePointsForAllUsers = async () => {
  try {
    let pool = await connectToDatabase();
    // Get all customer IDs with role 'CUSTOMER'
    const customersQuery = await pool
      .request()
      .query(`SELECT id FROM customers where is_verified = 1 ORDER BY id`);
    const customerIds = customersQuery.recordset.map((c) => c.id);

    const results = {};
    for (const customerId of customerIds) {
      // Get projectId for the customer (assuming from bookings)
      const customerUnitsQuery = await pool.request().input('customerId', customerId).query(`
        SELECT TOP 1 BUId AS projectId FROM customer_bookings_units WHERE PAN = (SELECT PAN FROM customers WHERE id = @customerId)
      `);
      const projectId = customerUnitsQuery.recordset[0]?.projectId;

      if (projectId) {
        const points = await calculateFinalRedeemablePointsFE(customerId, projectId);
        console.log(`Customer ID: ${customerId}`);
        results[customerId] = points;
      } else {
        results[customerId] = [];
      }
    }
    // Calculate the total sum of redeemable points by rewardType
    const totalSums = {};
    Object.values(results)
      .flat()
      .forEach((transaction) => {
        const type = transaction.rewardType;
        totalSums[type] = (totalSums[type] || 0) + (transaction.points || 0);
      });
    console.log('Total Redeemable Points by Reward Type: ', totalSums);
    return totalSums;
  } catch (error) {
    console.error('Error in calculateFinalRedeemablePointsForAllCustomers:', error);
    throw error;
  }
};

export const calculateAsyncTotalRedeemablePointsForAllUsers = async () => {
  try {
    // console.time('Total redeemable points calculation time');
    let pool = await connectToDatabase();
    // Get all customer IDs with role 'CUSTOMER'
    const customersQuery = await pool
      .request()
      .query(`SELECT id FROM customers where is_verified = 1 ORDER BY id`);
    const customerIds = customersQuery.recordset.map((c) => c.id);
    // console.log('Total customers:', customerIds.length);

    const results = {};
    const concurrencyLimit = 100; // Process 100 customers at a time to avoid overwhelming the DB

    for (let i = 0; i < customerIds.length; i += concurrencyLimit) {
      const chunk = customerIds.slice(i, i + concurrencyLimit);
      // console.log(
      //   `Processing chunk ${Math.floor(i / concurrencyLimit) + 1} with ${chunk.length} customers`
      // );

      const promises = chunk.map(async (customerId) => {
        // Get projectId for the customer (assuming from bookings)
        const customerUnitsQuery = await pool.request().input('customerId', customerId).query(`
          SELECT TOP 1 BUId AS projectId FROM customer_bookings_units WHERE PAN = (SELECT PAN FROM customers WHERE id = @customerId)
        `);
        const projectId = customerUnitsQuery.recordset[0]?.projectId;

        if (projectId) {
          const points = await calculateFinalRedeemablePointsFE(customerId, projectId);
          // console.log(`Customer ID: ${customerId}`);
          return { customerId, points };
        } else {
          return { customerId, points: [] };
        }
      });

      const chunkResults = await Promise.all(promises);
      chunkResults.forEach(({ customerId, points }) => {
        results[customerId] = points;
      });
    }

    // Calculate the total sum of redeemable points by rewardType
    const totalSums = {};

    Object.values(results)
      .flat()
      .forEach((transaction) => {
        const type = transaction.rewardType;
        totalSums[type] = (totalSums[type] || 0) + (transaction.points || 0);
      });
    const totalSum = Object.values(results)
      .flat()
      .reduce((sum, transaction) => {
        return sum + (transaction.points || 0);
      }, 0);
    console.log('Total Redeemable Points: ', totalSum);
    console.log('Total Redeemable Points by Reward Type: ', totalSums);
    // Upsert each reward type total into the database
    for (const [rewardType, totalPoints] of Object.entries(totalSums)) {
      await pool
        .request()
        .input('rewardType', sql.NVarChar, rewardType)
        .input('totalPoints', sql.Decimal(18, 2), totalPoints).query(`
          MERGE redeemable_points_summary AS target
          USING (SELECT @rewardType AS reward_type, @totalPoints AS total_redeemable_points) AS source
          ON target.reward_type = source.reward_type
          WHEN MATCHED THEN
            UPDATE SET total_redeemable_points = source.total_redeemable_points, updated_at = GETDATE()
          WHEN NOT MATCHED THEN
            INSERT (reward_type, total_redeemable_points) VALUES (source.reward_type, source.total_redeemable_points);
        `);
    }
    // console.timeEnd('Total redeemable points calculation time');
    return totalSums;
  } catch (error) {
    console.error('Error in calculateFinalRedeemablePointsForAllCustomers:', error);
    throw error;
  }
};

export const calculateRedeemableUnitBonusPointsFE = async (customerId) => {
  try {
    let pool = await connectToDatabase();
    let getBalanceOfUnitBonus = await pool.request().input('customerId', customerId || 0).query(`
              SELECT 
                  unit_type_bonus_amount
              FROM
                  customers
              WHERE
                  id = @customerId
          `);
    // console.log('getBalanceOfUnitBonus: ', getBalanceOfUnitBonus.recordset[0]);
    const unit_type_bonus_amount = getBalanceOfUnitBonus?.recordset[0]?.unit_type_bonus_amount;

    let CreditedUnitBonusPointsQuery = await pool.request().input('customerId', customerId || 0)
      .query(`
                WITH DistinctSubRewardTypes AS (
                  SELECT DISTINCT
                      user_id,
                      sub_reward_type,
                      type,
                      reward_type,
                      status,
                      points,
                      TDS
                  FROM 
                      points_history
                  WHERE 
                      user_id = @customerId
                      AND reward_type = 'unit_bonus'
              )
              SELECT 
                  SUM(CASE 
                          WHEN type = 'credit' AND status = 'approved' 
                              THEN points 
                          ELSE 0 
                      END) AS total_credited_points,
                  SUM(CASE 
                          WHEN type = 'debit' AND status IN ('success', 'processing') 
                              THEN points + TDS 
                          ELSE 0 
                      END) AS total_debited_points
              FROM 
                  DistinctSubRewardTypes;
          `);
    // console.log("CreditedUnitBonusPointsQuery: ", CreditedUnitBonusPointsQuery);

    const total_credited_unit_bonus_points =
      CreditedUnitBonusPointsQuery?.recordset[0]?.total_credited_points || 0;
    const total_debited_unit_bonus_points =
      CreditedUnitBonusPointsQuery?.recordset[0]?.total_debited_points || 0;
    const finalRedeemableUnitBonusPoints =
      total_credited_unit_bonus_points - total_debited_unit_bonus_points;
    // console.log('total_credited_unit_bonus_points: ', total_credited_unit_bonus_points);
    // console.log('total_debited_unit_bonus_points: ', total_debited_unit_bonus_points);
    // console.log('finalRedeemableUnitBonusPoints: ', finalRedeemableUnitBonusPoints);

    if (finalRedeemableUnitBonusPoints > unit_type_bonus_amount) {
      throw new Error('unit_bonus is greater than balance.');
    }

    return [
      {
        rewardType: 'unit_bonus',
        points: finalRedeemableUnitBonusPoints,
        transactionValue: 0,
        tds: 0,
        additionalDetails: {},
      },
    ];
  } catch (error) {
    throw new Error(error.message);
  }
};

export const calculateRedeemableEarlyPaymentRewardPointsFE = async (customerId) => {
  try {
    let pool = await connectToDatabase();

    let earlyPaymentRewardPointsQuery = await pool.request().input('customerId', customerId || 0)
      .query(`
                WITH DistinctSubRewardTypes AS (
                  SELECT DISTINCT
                      user_id,
                      type,
                      status,
                      points,
                      TDS
                  FROM 
                      points_history
                  WHERE 
                      user_id = @customerId
                      AND reward_type = 'early_payment_reward'
              )
              SELECT 
                  SUM(CASE 
                          WHEN type = 'credit' AND status = 'approved' 
                              THEN points 
                          ELSE 0 
                      END) AS total_credited_points,
                  SUM(CASE 
                          WHEN type = 'debit' AND status IN ('success', 'processing') 
                              THEN points + TDS 
                          ELSE 0 
                      END) AS total_debited_points
              FROM 
                  DistinctSubRewardTypes;
          `);
    // console.log("earlyPaymentRewardPointsQuery: ", earlyPaymentRewardPointsQuery);

    const total_credited_unit_bonus_points =
      earlyPaymentRewardPointsQuery?.recordset[0]?.total_credited_points || 0;
    const total_debited_unit_bonus_points =
      earlyPaymentRewardPointsQuery?.recordset[0]?.total_debited_points || 0;
    const finalRedeemableEarlyPaymentPoints =
      total_credited_unit_bonus_points - total_debited_unit_bonus_points;
    // console.log('total_credited_unit_bonus_points: ', total_credited_unit_bonus_points);
    // console.log('total_debited_unit_bonus_points: ', total_debited_unit_bonus_points);
    // console.log('finalRedeemableEarlyPaymentPoints: ', finalRedeemableEarlyPaymentPoints);

    return [
      {
        rewardType: 'early_payment_reward',
        points: finalRedeemableEarlyPaymentPoints,
        transactionValue: 0,
        tds: 0,
        additionalDetails: {},
      },
    ];
  } catch (error) {
    throw new Error(error.message);
  }
};

// export const calculateTotalSlabPointsIncludingDifference = async (user_id) => {
//   try {
//     const pool = await connectToDatabase();

//     // 1) Find the last redemption date (same logic as before)
//     const lastRedemptionDateResult = await pool.request().input('user_id', sql.Int, user_id).query(`
//         SELECT TOP 1 created_at AS LastRedemptionDate
//         FROM points_history
//         WHERE user_id = @user_id
//           AND type = 'debit'
//           AND status IN ('success', 'processing')
//         ORDER BY created_at DESC
//       `);

//     let lastRedemptionDate = new Date(0); // default to 1970-01-01
//     if (lastRedemptionDateResult.recordset.length > 0) {
//       lastRedemptionDate = lastRedemptionDateResult.recordset[0].LastRedemptionDate;
//     }

//     // 2) Get all lead allotments since last redemption date
//     const leadAllotmentsSinceLastRedemption = await pool
//       .request()
//       .input('user_id', sql.Int, user_id)
//       .input('LastRedemptionDate', sql.DateTime, lastRedemptionDate).query(`
//         SELECT lead_allotments.id as leadAllotmentId, farvisionUnitId, farvisionBuId
//         FROM lead_allotments
//         JOIN leads ON lead_allotments.rnl_lead_id = leads.id
//         WHERE rnl_user_id = @user_id
//           AND date_created >= @LastRedemptionDate
//           AND is_manual = 0
//           AND LOWER(leadRelationship) <> LOWER('Self')
//           AND lead_allotments.booking_id IS NOT NULL
//           AND lead_allotments.booking_id <> 0;
//       `);

//     const leadAllotmentRows = leadAllotmentsSinceLastRedemption.recordset;
//     console.log('leadAllotmentRows', leadAllotmentRows);
//     if (leadAllotmentRows.length === 0) {
//       return 0; // No lead allotments, return 0
//     }

//     const leadAllotmentCount = leadAllotmentRows.length;
//     const newSlab = Math.min(leadAllotmentCount, 5); // Slab level is capped at 5

//     let totalSlabPoints = 0;

//     for (const row of leadAllotmentRows) {
//       const finalConfigKey = await getProjectUnitConfigKey(row.farvisionUnitId, row.farvisionBuId);

//       // Fetch reward config for this unit type
//       const rewardConfigSelectQuery = await pool
//         .request()
//         .input('finalConfigKey', finalConfigKey || '').query(`
//           SELECT DISTINCT
//               RLBP.level1,
//               RLBP.level2,
//               RLBP.level3,
//               RLBP.level4,
//               RLBP.level5
//           FROM referral_level_bonus_points RLBP
//           JOIN reward_config RC ON RLBP.id = RC.refferal_bonus_point_id
//           WHERE config_key = @finalConfigKey
//           AND reward_start_date <= GETDATE()
//           AND reward_end_date >= GETDATE()
//           AND is_disabled = 0
//         `);

//       if (rewardConfigSelectQuery.recordset.length === 0) {
//         console.log('No reward config found for', finalConfigKey);
//         continue;
//       }

//       const unitTypeSlabRewardConfig = rewardConfigSelectQuery.recordset[0];
//       const slabLevel = `level${newSlab}`;
//       const slabPoints = unitTypeSlabRewardConfig[slabLevel];

//       if (slabPoints == null) {
//         console.log('Slab points are null for', row.leadAllotmentId);
//         continue;
//       }

//       // Fetch already credited points
//       const creditedSoFarResult = await pool
//         .request()
//         .input('user_id', sql.Int, user_id)
//         .input('LeadAllotmentID', sql.Int, row.leadAllotmentId).query(`
//           SELECT COALESCE(SUM(Points), 0) AS credited
//           FROM points_history
//           WHERE user_id = @user_id
//             AND lead_allotment_relation_id = @LeadAllotmentID
//             AND type = 'credit'
//         `);

//       const alreadyCredited = creditedSoFarResult.recordset[0].credited;

//       // Calculate the difference if not fully credited
//       const difference = slabPoints - alreadyCredited;

//       console.log('alreadyCredited', alreadyCredited);
//       console.log('difference', difference);

//       totalSlabPoints += difference;
//     }

//     return totalSlabPoints;
//   } catch (error) {
//     console.error('Error in calculateTotalSlabPointsIncludingDifference:', error);
//     throw error;
//   }
// };

//OLD WORKING TESTED FUNCTION
export const creditPointsBySlabForAgreement = async (user_id) => {
  let transaction;
  try {
    /**
     * This function:
     *  1) Finds the customer's last redemption (debit) date from points_history.
     *  2) Inserts the new LeadAgreement (one lead).
     *  3) Counts how many leadAgreements exist since that last debit date => leadAllotmentCount.
     *  4) newSlab = min(leadAllotmentCount, 5).
     *  5) For each lead in this "current cycle," top up points so each is at newSlab’s point value.
     *
     * No CustomerSlabProgress table is used; everything is derived from points_history.
     *
     */

    const pool = await connectToDatabase();
    transaction = new sql.Transaction(pool);
    await transaction.begin();
    // 1) Find the last redemption date (i.e. last debit in points_history)
    const lastRedemptionDateResult = await pool.request().input('user_id', sql.Int, user_id).query(`
        SELECT TOP 1 created_at AS LastRedemptionDate
        FROM points_history
        WHERE user_id = @user_id
          AND type = 'debit'
          AND status IN ('success', 'processing')
        ORDER BY created_at DESC
      `);
    logger.info(
      'lastRedemptionDateResult --->',
      JSON.stringify(lastRedemptionDateResult.recordset, 3, 2)
    );
    let lastRedemptionDate = new Date(0);
    if (
      lastRedemptionDateResult.recordset[0] &&
      lastRedemptionDateResult.recordset[0].LastRedemptionDate instanceof Date
    ) {
      lastRedemptionDate = lastRedemptionDateResult.recordset[0].LastRedemptionDate;
    } else {
      console.warn(
        'Invalid or missing LastRedemptionDate in query result. Defaulting to 1970-01-01.'
      );
      lastRedemptionDate = new Date(0); // Default to 1970-01-01
    }

    // 4) Top up ALL leads since the last redemption date to the new slab
    const leadAllotmentsSinceLastRedemption = await pool
      .request()
      .input('user_id', sql.Int, user_id)
      .input('LastRedemptionDate', sql.DateTime, lastRedemptionDate).query(`
        SELECT la.id as leadAllotmentId, farvisionUnitId, farvisionBuId
        FROM lead_allotments la
        JOIN leads
        ON la.rnl_lead_id = leads.id
        WHERE rnl_user_id = @user_id
        AND date_modified >= @LastRedemptionDate
        AND is_manual IN (0, 2)
        AND LOWER(leadRelationship) <> LOWER('Self')
        AND la.status = 'Agreement Done'
        AND la.credit_count < 5
        AND la.date_modified > COALESCE(la.last_credit_at, '1900-01-01')
        AND la.[booking_id] IS NOT NULL
			  AND la.[booking_id] <> 0
        AND CONVERT(DATE, la.allotment_date) < '2025-07-01';
      `);

    const leadAllotmentRows = leadAllotmentsSinceLastRedemption.recordset;
    console.log('leadAllotmentRows --->', leadAllotmentsSinceLastRedemption.recordset);

    const filteredLeadAllotmentRows = [];
    for (const row of leadAllotmentRows) {
      const laAllotmentId = row.leadAllotmentId;

      // Check if the lead allotment is already debited
      const debitCheckResult = await pool
        .request()
        .input('user_id', sql.Int, user_id)
        .input('LeadAllotmentID', sql.Int, laAllotmentId).query(`
        SELECT 1 
        FROM points_history
        WHERE user_id = @user_id
        AND lead_allotment_relation_id = @LeadAllotmentID
        AND type = 'debit'
      `);

      // If not found in points_history as debit, include in the filtered list
      if (debitCheckResult.recordset.length === 0) {
        filteredLeadAllotmentRows.push(row);
      }
    }

    console.log('Filtered Lead Allotment Rows:', filteredLeadAllotmentRows);
    const leadAllotmentCount = filteredLeadAllotmentRows.length;

    // The current slab is min(leadAllotmentCount, 5)
    const newSlab = Math.min(leadAllotmentCount, 5);
    console.log('newSlab', newSlab);

    for (const row of filteredLeadAllotmentRows) {
      // const laUnitType = row.UnitType;
      const laAllotmentId = row.leadAllotmentId;
      console.log('laAllotmentId', laAllotmentId);
      console.log('row.farvisionUnitId', row.farvisionUnitId);

      const finalConfigKey = await getProjectUnitConfigKey(row.farvisionUnitId, row.farvisionBuId);
      // Now CHECK REWARD_CONFIG using finalConfigKey
      let rewardConfigSelectQuery = await transaction
        .request()
        .input('finalConfigKey', finalConfigKey || '').query(`
            SELECT DISTINCT
                RLBP.level1,
                RLBP.level2,
                RLBP.level3,
                RLBP.level4,
                RLBP.level5,
                RC.unit_type,
                RC.config_key
            FROM
                referral_level_bonus_points RLBP
            JOIN
                reward_config RC
            ON
                RLBP.id = RC.refferal_bonus_point_id
            where
                config_key = @finalConfigKey
            AND reward_start_date <= GETDATE()
                        AND reward_end_date >= GETDATE()
            AND is_disabled = 0
            `);

      if (rewardConfigSelectQuery.recordset.length === 0) {
        console.error('Slab level reward config not found!');
        throw new Error('Slab level reward config not found!');
      }
      // console.log(
      //   "rewardConfigSelectQuery: ",
      //   rewardConfigSelectQuery.recordset
      // );

      const unitTypeSlabRewardConfig = rewardConfigSelectQuery?.recordset[0];

      const slabLevel = `level${newSlab}`;

      // Fetch the points for this unitType at the new slab
      const slabPoints = unitTypeSlabRewardConfig[slabLevel];
      console.log('slabPoints', slabPoints);

      // If no config found for this slab or unit type, skip
      if (slabPoints == null) {
        console.log('------ Slab points are null in creditPointsBySlabForAgreement ------');
        continue;
      }

      console.log('before creditedSoFarResult');
      console.log('user_id', user_id);
      console.log('laAllotmentId', laAllotmentId);
      // Determine how many points have already been credited for this lead
      const creditedSoFarResult = await transaction
        .request()
        .input('user_id', sql.Int, user_id)
        .input('LeadAllotmentID', sql.Int, laAllotmentId).query(`
          SELECT COALESCE(SUM(Points), 0) AS credited
          FROM points_history
          WHERE user_id = @user_id
            AND lead_allotment_relation_id = @LeadAllotmentID
            AND type = 'credit';
        `);
      console.log('after creditedSoFarResult');

      const alreadyCredited = creditedSoFarResult.recordset[0].credited;
      console.log('alreadyCredited', alreadyCredited);

      // If the slab's total points are higher than what we've credited so far, credit the difference
      if (slabPoints > alreadyCredited) {
        const difference = slabPoints - alreadyCredited;

        let subRewardType = null;
        let description = '';
        if (difference < slabPoints) {
          // We’re only crediting the 'difference', so sub_reward_type = 'difference'
          subRewardType = 'difference';
          description = `Difference credited for slab ${newSlab} `;
        } else {
          description = `Points credited for slab ${newSlab}`;
        }

        console.log('laAllotmentId', laAllotmentId);
        console.log('difference', difference);
        console.log('subRewardType', subRewardType);
        await transaction
          .request()
          .input('user_id', sql.Int, user_id)
          .input('lead_allotment_relation_id', sql.Int, laAllotmentId)
          .input('points', sql.Int, difference)
          .input('type', 'credit')
          .input('reward_type', 'lead_agreement_done')
          .input('sub_reward_type', subRewardType)
          .input('status', 'approved')
          .input('description', sql.VarChar(255), description).query(`
            INSERT INTO points_history
              (user_id, lead_allotment_relation_id, points, created_at,
                [type], reward_type, transaction_date, [status], description,
                sub_reward_type 
              )
            VALUES (
              @user_id, @lead_allotment_relation_id, @points, GETDATE(), @type,
              @reward_type, GETDATE(), @status, @description,
              @sub_reward_type
            );
          `);

        //update allotment points credit count and credit_date
        await transaction.request().input('lead_allotment_id', sql.Int, laAllotmentId).query(`
            UPDATE lead_allotments
            SET 
              credit_count   = credit_count + 1,
              last_credit_at = CURRENT_TIMESTAMP
            WHERE id = @lead_allotment_id;
          `);
      }
    }
    await transaction.commit();
    return { success: true, newSlab };
  } catch (error) {
    await transaction.rollback();
    console.error('Error in creditPointsForNewLead:', error);
    throw error; // re-throw so caller can handle it
  }
};

// NEW CODE WITH SQL TRANSACTIONS
// export const creditPointsBySlabForAgreement = async (user_id) => {
//   let pool;
//   let transaction;

//   try {
//     pool = await connectToDatabase();
//     transaction = new sql.Transaction(pool);

//     // 1) BEGIN TRANSACTION
//     await transaction.begin();

//     /**
//      * 1) Find last redemption (debit) date
//      *    - We create a new Request for each query, tying it to 'transaction'
//      */
//     const lastRedemptionDateResult = await new sql.Request(transaction).input(
//       "user_id",
//       sql.Int,
//       user_id
//     ).query(`
//         SELECT TOP 1 created_at AS LastRedemptionDate
//         FROM points_history
//         WHERE user_id = @user_id
//           AND type = 'debit'
//           AND status IN ('success', 'processing')
//         ORDER BY created_at DESC
//       `);

//     let lastRedemptionDate = new Date(0); // default 1970-01-01 if no debit
//     if (lastRedemptionDateResult.recordset.length > 0) {
//       lastRedemptionDate =
//         lastRedemptionDateResult.recordset[0].LastRedemptionDate;
//     }

//     console.log("lastRedemptionDate =>", lastRedemptionDate);

//     /**
//      * 2) Fetch all lead allotments since last redemption date
//      */
//     const leadAllotmentsSinceLastRedemption = await new sql.Request(transaction)
//       .input("user_id", sql.Int, user_id)
//       .input("LastRedemptionDate", sql.DateTime, lastRedemptionDate).query(`
//         SELECT
//           id AS leadAllotmentId,
//           farvisionUnitId,
//           farvisionBuId,
//           date_created
//         FROM lead_allotments
//         WHERE rnl_user_id = @user_id
//           AND date_created >= @LastRedemptionDate
//       `);

//     const leadAllotmentRows = leadAllotmentsSinceLastRedemption.recordset;
//     console.log("leadAllotmentRows =>", leadAllotmentRows);

//     /**
//      * 3) Calculate new slab (1..5), based on total # of leads in this cycle
//      */
//     const leadAllotmentCount = leadAllotmentRows.length;
//     const newSlab = Math.min(leadAllotmentCount, 5);
//     console.log("newSlab =>", newSlab);

//     /**
//      * 4) For each lead, top up points to match the new slab
//      */
//     for (const row of leadAllotmentRows) {
//       const laAllotmentId = row.leadAllotmentId;
//       console.log("laAllotmentId =>", laAllotmentId);

//       // Figure out the config key for this unit
//       const finalConfigKey = await getProjectUnitConfigKey(
//         row.farvisionUnitId,
//         row.farvisionBuId
//       );

//       // Get the reward config for that config key
//       const rewardConfigSelectQuery = await new sql.Request(transaction).input(
//         "finalConfigKey",
//         finalConfigKey || ""
//       ).query(`
//           SELECT DISTINCT
//               RLBP.level1,
//               RLBP.level2,
//               RLBP.level3,
//               RLBP.level4,
//               RLBP.level5,
//               RC.unit_type,
//               RC.config_key
//           FROM referral_level_bonus_points RLBP
//           JOIN reward_config RC ON RLBP.id = RC.refferal_bonus_point_id
//           WHERE config_key = @finalConfigKey
//         `);

//       const unitTypeSlabRewardConfig = rewardConfigSelectQuery.recordset[0];
//       if (!unitTypeSlabRewardConfig) {
//         console.log("No reward config found for config_key =>", finalConfigKey);
//         continue; // skip if no config
//       }

//       const slabLevel = `level${newSlab}`;
//       const slabPoints = unitTypeSlabRewardConfig[slabLevel];
//       console.log("slabPoints =>", slabPoints);

//       if (slabPoints == null || slabPoints <= 0) {
//         console.log("Invalid or zero slabPoints; skipping...");
//         continue;
//       }

//       // 4a) How many points have we already credited for this lead?
//       const creditedSoFarResult = await new sql.Request(transaction)
//         .input("user_id", sql.Int, user_id)
//         .input("LeadAllotmentID", sql.Int, laAllotmentId).query(`
//           SELECT COALESCE(SUM(Points), 0) AS credited
//           FROM points_history
//           WHERE user_id = @user_id
//             AND lead_allotment_relation_id = @LeadAllotmentID
//             AND type = 'credit'
//         `);

//       const alreadyCredited = creditedSoFarResult.recordset[0].credited || 0;
//       console.log("alreadyCredited =>", alreadyCredited);

//       // 4b) If slabPoints > alreadyCredited, credit the difference
//       if (slabPoints > alreadyCredited) {
//         const difference = slabPoints - alreadyCredited;
//         console.log("difference --> ", difference);

//         /**
//          * Optional "already exists" check to avoid duplicates
//          * (Define your own logic for a "duplicate" entry)
//          */
//         // const duplicateCheck = await new sql.Request(transaction)
//         //   .input("user_id", sql.Int, user_id)
//         //   .input("difference", difference)
//         //   .input("lead_allotment_relation_id", sql.Int, laAllotmentId).query(`
//         //     SELECT 1 AS Found
//         //     FROM points_history
//         //     WHERE user_id = @user_id
//         //       AND lead_allotment_relation_id = @lead_allotment_relation_id
//         //       AND type = 'credit'
//         //       AND reward_type = 'lead_agreement_done'
//         //       AND status = 'approved'
//         //       AND points = @difference
//         //     -- Optionally compare points or description to confirm duplication
//         //   `);

//         // if (duplicateCheck.recordset.length > 0) {
//         //   console.log("---------------------------Skipping credit; duplicate record found.----------------------------");
//         //   continue;
//         // }

//         // Determine sub_reward_type based on whether this is a partial top-up or the entire slab
//         let subRewardType = null;
//         if (difference < slabPoints) {
//           // We’re only crediting the 'difference', so sub_reward_type = 'difference'
//           subRewardType = "difference";
//         }
//         // else if difference == slabPoints, subRewardType remains null

//         // 4c) Insert the points in points_history
//         await new sql.Request(transaction)
//           .input("user_id", sql.Int, user_id)
//           .input("lead_allotment_relation_id", sql.Int, laAllotmentId)
//           .input("points", sql.Int, difference)
//           .input("type", sql.VarChar(10), "credit")
//           .input("reward_type", sql.VarChar(50), "lead_agreement_done")
//           .input("sub_reward_type", sql.VarChar(50), subRewardType) // <--- new column
//           .input("status", sql.VarChar(50), "approved")
//           .input(
//             "description",
//             sql.VarChar(255),
//             subRewardType === 'difference'? `Difference to new slab ${newSlab}` : `Full Amount`
//           ).query(`
//             INSERT INTO points_history
//               (user_id, lead_allotment_relation_id, points, created_at,
//                [type], reward_type, sub_reward_type, transaction_date, [status], description)
//             VALUES (
//               @user_id,
//               @lead_allotment_relation_id,
//               @points,
//               GETDATE(),
//               @type,
//               @reward_type,
//               @sub_reward_type,
//               GETDATE(),
//               @status,
//               @description
//             );
//           `);
//       }
//     }

//     // 5) COMMIT if no errors
//     await transaction.commit();

//     return {
//       success: true,
//       newSlab,
//       message: `Credited points for slab ${newSlab}`,
//     };
//   } catch (error) {
//     // 6) ROLLBACK on error
//     console.error("Error in creditPointsBySlabForAgreement:", error);
//     if (transaction && transaction._aborted !== true) {
//       await transaction.rollback();
//     }
//     throw error; // re-throw so the caller can handle/log it
//   } finally {
//     // if (pool) {
//     //   pool.close(); // close the connection if needed
//     // }
//   }
// };

const getPointToInsert = async (currentSlab, UnitType, user_id, farvisionUnitId, farvisionBuId) => {
  let pool = await connectToDatabase();

  // chech user type from  customers table
  const userRoleQuery = await pool.request().input('user_id', user_id || 0).query(`
        SELECT 
            role   
        FROM
            customers
        WHERE
            id = @user_id
    `);

  const user_role = userRoleQuery?.recordset[0]?.role || '';
  let rewardConfigSelectQuery;

  // Now CHECK REWARD_CONFIG using finalConfigKey
  if (['customer', 'dbo', 'user'].includes(user_role?.toLowerCase())) {
    rewardConfigSelectQuery = await pool.request().input('UnitType', UnitType || '').query(`
        SELECT DISTINCT
            RLBP.level1,
            RLBP.level2,
            RLBP.level3,
            RLBP.level4,
            RLBP.level5
        FROM referral_level_bonus_points RLBP
        WHERE unit_type = @UnitType
          AND set_option = 'Plan_2'
    `);
  } else {
    const finalConfigKey = await getProjectUnitConfigKey(farvisionUnitId, farvisionBuId);

    rewardConfigSelectQuery = await pool
      .request()
      .input('UnitType', UnitType || '')
      .input('user_role', user_role || '')
      .input('finalConfigKey', finalConfigKey || '').query(`
          SELECT DISTINCT
            RLBP.level1,
            RLBP.level2,
            RLBP.level3,
            RLBP.level4,
            RLBP.level5
        FROM referral_level_bonus_points RLBP
		join reward_config RC on RC.refferal_bonus_point_id = RLBP.id
        WHERE RLBP.unit_type = @UnitType
        AND RC.config_key = @finalConfigKey
       AND   RC.user_role = @user_role
       AND RC.reward_start_date <= GETDATE()
    AND RC.reward_end_date >= GETDATE()
    AND RC.is_disabled = 0

    `);
  }

  if (rewardConfigSelectQuery.recordset.length > 0) {
    let rewardConfig = rewardConfigSelectQuery.recordset[0];
    let pointsToInsert = 0;

    // Calculate points to insert based on the new slab
    if (currentSlab === 1) {
      pointsToInsert = rewardConfig.level1;
    } else if (currentSlab === 2) {
      pointsToInsert = rewardConfig.level2;
    } else if (currentSlab === 3) {
      pointsToInsert = rewardConfig.level3;
    } else if (currentSlab === 4) {
      pointsToInsert = rewardConfig.level4;
    } else if (currentSlab === 5) {
      pointsToInsert = rewardConfig.level5;
    }

    return pointsToInsert;
  }

  return 0;
};

const customUnitTypes = {
  indilife_group: [
    'INDISUITE',
    'SURE',
    'INDILIFE-XL',
    'RESIDENTIAL',
    'UNIT',
    'SIMPLEX',
    'SURE-XL',
    'OFFICE',
    'INDILIFE',
    'SOHO-XL',
    'SOHO',
    'INDIWORKS',
  ],
  '2bhk': ['2 BHK-L', '2 BHK', '2.5 BHK', '2 BHK XL', '2 BHK XR', '2.00BHK', '2 BHK GT', '2 BHK-M'],
  '3bhk': ['3 BHK XL', '3 BHK GT', '3 BHK XR', '3 BHK TH', '3 BHK XL GT', '3 BHK'],
  '4bhk': ['4 BHK GT', '4 BHK XL', '4 BHK', '4 BHK TH'],
  ground_floor_shops: ['SHOPS', 'SHOP', 'SHOWROOM', 'COMMERCIAL'],
};

const mapUnitType = (unitType, agreementValue) => {
  // Normalize unit type to lowercase to ensure case-insensitivity
  const normalizedUnitType = unitType?.toUpperCase();

  // Check for specific floor conditions first (for shops)
  if (agreementValue && ['SHOPS', 'SHOP', 'SHOWROOM', 'COMMERCIAL'].includes(normalizedUnitType)) {
    logger.info(`agreementValue ${agreementValue}`);
    if (agreementValue < 1_50_00_000) {
      logger.info('Returning ground_floor_shops for agreementValue < 1.5 Cr');
      return '3bhk'; // Return '3bhk' for these floor descriptions
    } else {
      logger.info('Returning ground_floor_shops for agreementValue >= 1.5 Cr');
      return 'ground_floor_shops'; // Return 'ground_floor_shops' for these floor descriptions
    }
  }

  // Loop through each group in customUnitTypes
  for (const group in customUnitTypes) {
    // If the unit type matches any of the values in the group, return the group name
    if (customUnitTypes[group].includes(normalizedUnitType)) {
      return group;
    }
  }

  // If no match is found, return 0 or any default category
  return 0;
};

export const NewcCreditPointsBySlabForAgreementJun25 = async (user_id) => {
  let transaction;
  let currentSlab;
  let currentCycle;

  try {
    /**
     * This function:
     *  1) Finds the customer's last redemption (debit) date from points_history.
     *  2) Inserts the new LeadAgreement (one lead).
     *  3) Counts how many leadAgreements exist since that last debit date => leadAllotmentCount.
     *  4) newSlab = min(leadAllotmentCount, 5).
     *  5) For each lead in this "current cycle," top up points so each is at newSlab’s point value.
     *
     * No CustomerSlabProgress table is used; everything is derived from points_history.
     *
     */
    if (
      !validateRequiredFields(
        { user_id },
        ['user_id'],
        '',
        'NewcCreditPointsBySlabForAgreementJun25',
        logger
      )
    ) {
      return;
    }

    const pool = await connectToDatabase();
    transaction = new sql.Transaction(pool);
    await transaction.begin();
    // 1) Find the last redemption date (i.e. last debit in points_history)
    const lastRedemptionDateResult = await pool.request().input('user_id', sql.Int, user_id).query(`
        SELECT TOP 1 created_at AS LastRedemptionDate
        FROM points_history
        WHERE user_id = @user_id
          AND type = 'debit'
          AND status IN ('success', 'processing')
        ORDER BY created_at DESC
      `);
    logger.info(
      `lastRedemptionDateResult.recordset --> ${JSON.stringify(lastRedemptionDateResult.recordset, getCircularReplacer(), 2)}`
    );

    // Check
    let lastRedemptionDate = new Date(0);
    if (
      lastRedemptionDateResult.recordset[0] &&
      lastRedemptionDateResult.recordset[0].LastRedemptionDate instanceof Date
    ) {
      lastRedemptionDate = lastRedemptionDateResult.recordset[0].LastRedemptionDate;
    } else {
      console.warn(
        'Invalid or missing LastRedemptionDate in query result. Defaulting to 1970-01-01.'
      );
      lastRedemptionDate = new Date(0); // Default to 1970-01-01
    }

    // 4) Top up ALL leads since the last redemption date to the new slab
    //add unit Type as Level4  In this Query
    const leadAllotmentsSinceLastRedemption = await pool
      .request()
      .input('user_id', sql.Int, user_id)
      .input('LastRedemptionDate', sql.DateTime, lastRedemptionDate).query(`
        SELECT la.id as leadAllotmentId, farvisionUnitId, farvisionBuId , 
                i.UnitId , i.FloorDesc , i.Level4 , la.total as agreementValue
        FROM lead_allotments la
        JOIN leads
        ON la.rnl_lead_id = leads.id
        left join [Inventory] i on la.farvisionUnitId = i.[UnitId]
        WHERE rnl_user_id = @user_id
        AND date_modified >= @LastRedemptionDate
        AND is_manual IN (0, 2)
        AND LOWER(leadRelationship) <> LOWER('Self')
        AND la.status = 'Agreement Done'
        AND la.credit_count < 1
        AND la.date_modified > COALESCE(la.last_credit_at, '1900-01-01')
        AND la.[booking_id] IS NOT NULL
			  AND la.[booking_id] <> 0
        AND CONVERT(DATE, la.allotment_date) > '2025-07-01'
        ;
      `);

    const leadAllotmentRows = leadAllotmentsSinceLastRedemption.recordset;
    logger.info(
      `leadAllotmentRows ---> ${JSON.stringify(leadAllotmentsSinceLastRedemption.recordset, getCircularReplacer(), 2)}`
    );

    const groupArrays = {
      indilife_group: [],
      '2bhk': [],
      '3bhk': [],
      '4bhk': [],
      ground_floor_shops: [],
    };

    const slabCounts = {
      indilife_group: 1,
      '2bhk': 1,
      '3bhk': 1,
      '4bhk': 1,
      ground_floor_shops: 1,
    };

    for (const row of leadAllotmentRows) {
      const laAllotmentId = row.leadAllotmentId;
      let unitType = (row.Level4 || '')?.toLowerCase();
      const agreementValue = row.agreementValue || 0;
      // Map unitType to custom unit types
      const mappedUnitType = mapUnitType(unitType, agreementValue);
      console.log('mappedUnitType', mappedUnitType);

      if (!mappedUnitType) {
        logger.error(
          `Invalid mappedUnitType (${mappedUnitType}) for leadAllotmentId: ${laAllotmentId}, skipping...`
        );
        continue;
      }

      // Skip if already debited
      const debitCheckResult = await pool
        .request()
        .input('user_id', sql.Int, user_id)
        .input('LeadAllotmentID', sql.Int, laAllotmentId).query(`
          SELECT 1 
          FROM points_history
          WHERE user_id = @user_id
          AND lead_allotment_relation_id = @LeadAllotmentID
          AND type = 'debit'
    `);

      if (debitCheckResult.recordset.length > 0) continue; // already debited

      //if this lead Allotment id Present in Point History then increment the slabCount for each unitType
      const creditedCheckResult = await pool
        .request()
        .input('user_id', sql.Int, user_id)
        .input('LeadAllotmentID', sql.Int, laAllotmentId).query(`
          SELECT 1 
          FROM points_history
          WHERE user_id = @user_id
          AND lead_allotment_relation_id = @LeadAllotmentID
          AND type = 'credit'
    `);

      if (creditedCheckResult.recordset.length > 0) {
        // Increment slab count based on the mapped unit type
        slabCounts[mappedUnitType]++;
      } else {
        // Grouping logic by mapped unit type and FloorDesc
        try {
          groupArrays[mappedUnitType].push(row);
        } catch (err) {
          console.log('Error pushing row to groupArrays for mappedUnitType:', err.message);
          logger.error(
            `Error pushing row to groupArrays for mappedUnitType=${mappedUnitType}, leadAllotmentId=${laAllotmentId}: ${err.message}`
          );
          continue;
        }
      }
    }

    logger.info(`Grouped Arrays : ${JSON.stringify(groupArrays, getCircularReplacer(), 2)}`);
    logger.info(
      `Slab Counts FOr Already Created: ${JSON.stringify(slabCounts, getCircularReplacer(), 2)}\n\n`
    );

    // Process each group
    for (const [groupName, rows] of Object.entries(groupArrays)) {
      logger.info(`Processing group: ${groupName}`);
      if (rows.length === 0) {
        logger.info(`No rows found for group: ${groupName}\n\n`);
        continue; // Skip empty groups
      }
      for (const row of rows) {
        const laAllotmentId = row.leadAllotmentId;
        const farvisionUnitId = row.farvisionUnitId;
        const farvisionBuId = row.farvisionBuId;
        let unitType = (row.Level4 || '')?.toLowerCase();
        // const FloorDesc = (row.FloorDesc || '')?.toLowerCase();
        const agreementValue = row.agreementValue || 0;
        // Map unitType to custom unit types
        const mappedUnitType = mapUnitType(unitType, agreementValue);
        logger.info(`laAllotmentId: ${laAllotmentId}`);
        logger.info(`mappedUnitType: ${mappedUnitType}`);

        currentSlab = 1;
        let PointsToInsert;

        currentSlab = ((slabCounts[mappedUnitType] - 1) % 3) + 1;
        currentCycle = Math.ceil(slabCounts[mappedUnitType] / 3);
        PointsToInsert = await getPointToInsert(
          currentSlab,
          mappedUnitType,
          user_id,
          farvisionUnitId,
          farvisionBuId
        );
        if (PointsToInsert || PointsToInsert > 0) {
          slabCounts[mappedUnitType]++;
        }

        logger.info(`PointsToInsert: ${PointsToInsert}`);

        if (!PointsToInsert || PointsToInsert <= 0) {
          logger.info(
            `Skipping row due to 0 points for slab ${currentSlab}, UnitType=${mappedUnitType}\n\n`
          );

          continue;
        }

        let description = `Points credited for JUN 25 Referral ${currentSlab} - Cycle ${currentCycle} for ${unitType} `;
        if (['SHOPS', 'SHOP', 'SHOWROOM', 'COMMERCIAL'].includes(unitType)) {
          if (agreementValue < 1_50_00_000) {
            description += ` with agreement value ${agreementValue} < 1.5 Cr`;
          } else {
            description += ` with agreement value ${agreementValue} >= 1.5 Cr`;
          }
        }

        const insertLogObject = {
          user_id,
          laAllotmentId,
          PointsToInsert,
          currentSlab,
          currentCycle,
          description,
          mappedUnitType,
        };

        logger.info(
          `Insert Log Object: ${JSON.stringify(insertLogObject, getCircularReplacer(), 2)}`
        );

        // Insert points into points_history
        await transaction
          .request()
          .input('user_id', sql.Int, user_id)
          .input('lead_allotment_relation_id', laAllotmentId)
          .input('points', PointsToInsert)
          .input('type', 'credit')
          .input('reward_type', 'lead_agreement_done')
          .input('sub_reward_type', null)
          .input('status', 'approved')
          .input('description', description).query(`
                  INSERT INTO points_history
                    (user_id, lead_allotment_relation_id, points, created_at,
                      [type], reward_type, transaction_date, [status], description,
                      sub_reward_type 
                    )
                  VALUES (
                    @user_id, @lead_allotment_relation_id, @points, GETDATE(), @type,
                    @reward_type, GETDATE(), @status, @description,
                    @sub_reward_type
                  );
            `);

        logger.info(
          `Points inserted successfully for user_id: ${user_id} --------> laAllotmentId: ${laAllotmentId}\n\n`
        );

        // Update allotment - Uncomment in production
        //   await transaction.request()
        //     .input('lead_allotment_id', sql.Int, laAllotmentId)
        //     .query(`
        //   UPDATE lead_allotments
        //   SET
        //     credit_count   = credit_count + 1,
        //     last_credit_at = CURRENT_TIMESTAMP
        //   WHERE id = @lead_allotment_id;
        // `);
      }
    }

    await transaction.commit();
    return { success: true, currentSlab };
  } catch (error) {
    console.error('Error in creditPointsForNewLead:', error);
    logger.error(`Error in NewcCreditPointsBySlabForAgreementJun25: ${error.message}`);

    if (transaction && transaction._aborted !== true) {
      await transaction.rollback();
    }
    throw error; // re-throw so caller can handle it
  }
};

const logger = winston.createLogger({
  level: 'info',
  format: winston.format.combine(
    winston.format.timestamp(),
    winston.format.printf(({ timestamp, level, message }) => `${timestamp} [${level}]: ${message}`)
  ),
  transports: [
    new winston.transports.File({
      filename: 'logs/logFileCreditPoints.log',
      level: 'info',
    }),
    new winston.transports.File({ filename: 'logs/logFileCreditPoints.log', level: 'error' }),
  ],
});

// NewcCreditPointsBySlabForAgreementJun25(23780);
// creditPointsBySlabForAgreement(23780);
function getCircularReplacer() {
  const seen = new WeakSet();
  return (key, value) => {
    if (typeof value === 'object' && value !== null) {
      if (seen.has(value)) return '[Circular]';
      seen.add(value);
    }
    return value;
  };
}
