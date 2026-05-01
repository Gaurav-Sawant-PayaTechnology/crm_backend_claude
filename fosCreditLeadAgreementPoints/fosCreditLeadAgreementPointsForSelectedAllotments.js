import axios from 'axios';
import connectToLiveDatabase from '../db/dbLiveConfig.js';
import connectToFosDatabase from '../db/dbFOSConfig.js';
import { fos_creditPointsBySlabForAgreement } from './fosCreditLeadAgreementPoints.js';
import sql from 'mssql';
import connectToDatabase from '../db/dbConfig.js';

export const fos_verifyAgreementDoneFromFarvisionForSelectedAllotments = async (req, res) => {
  const { allotmentIds } = req.body;

  if (!Array.isArray(allotmentIds) || allotmentIds.length === 0) {
    return res.status(400).json({
      success: false,
      message: 'Invalid or missing allotmentIds in request body',
    });
  }
  const vjdLivePool = await connectToLiveDatabase();
  const pool = await connectToFosDatabase();
  console.log('(fos) CONNECTED FOS DB SUCCESS==========>');

  const processed = [];
  const failed = [];

  try {
    const formattedIds = allotmentIds.map((id) => `'${id}'`).join(',');
    const salesAppLeadIdCondition = `AND la.[allotmentId] IN (${formattedIds})`;

    const query = `
      SELECT la.[id],
        la.[fos_lead_id],
        la.[fos_user_id] as fos_user_id,
        la.[sales_app_lead_id],
        [farvisionUnitId],
        [farvisionBuId],
        [allotmentId],
        la.[booking_id],
        la.[agreement_id],
        [is_reward_added],
        [lead_allotment_relation_id]
      FROM [fos_lead_allotments] la
      LEFT JOIN fos_points_history ph ON ph.lead_allotment_relation_id = la.id
      LEFT JOIN fos_leads l ON l.id = la.fos_lead_id
      WHERE la.[status] = 'Agreement Done'
        AND (is_reward_added = 0 OR is_reward_added IS NULL)
        AND la.[booking_id] IS NOT NULL
        AND la.[booking_id] <> 0
        AND lead_allotment_relation_id IS NULL
        ${salesAppLeadIdCondition};
    `;

    console.log('Query to fetch allotments(fos): ', query);
    const result = await pool.request().query(query);
    const records = result.recordset;

    for (const record of records) {
      try {
        console.log('Processing record(fos):', record);

        if (!record.booking_id || record.booking_id === 0)
          throw new Error('Invalid booking ID(fos)');

        const bookingDocRes = await vjdLivePool
          .request()
          .input('bookingId', sql.Int, record.booking_id)
          .query(`SELECT DocumentNo FROM CRM.Booking WHERE id = @bookingId`);

        const bookingDocumentNo = bookingDocRes.recordset[0]?.DocumentNo;

        if (!bookingDocumentNo)
          throw new Error(
            'DocumentNo not found for booking ID in farvision for allotment ' + record.allotmentId
          );

        const getAgreementIdBody = {
          searchFilter: [
            { key: 'selected', value: '' },
            { key: 'businessUnit', value: '' },
            { key: 'documentNo', value: '' },
            { key: 'isProvisional', value: '' },
            { key: 'documentDate', value: '' },
            { key: 'bookingNo', value: bookingDocumentNo },
            { key: 'customerName', value: '' },
            { key: 'hierarchy', value: '' },
            { key: 'unitNo', value: '' },
            { key: 'agreementNo', value: '' },
            { key: 'agreementToSalesNo', value: '' },
            { key: 'registrationNo', value: '' },
            { key: 'brokerName', value: '' },
            { key: 'status', value: '' },
            { key: 'createdBy', value: '' },
            { key: 'userField16', value: '' },
            { key: 'userField17', value: '' },
            { key: 'toDate', value: '' },
          ],
          pageSize: 10,
          pageNo: 1,
          appId: 12,
          filterStatus: 0,
          reportServerDB: '',
          isReportServer: true,
          machineAddress: '"103.186.133.117"',
          approvalBaseUrl: 'https://vjerp.farvisioncloud.com',
          approvalToken: process.env.GET_AGREEMENTID_FROM_BOOKINGNO_API_APPROVAL_TOKEN,
        };

        const agreementIdRes = await axios.post(
          process.env.GET_AGREEMENTID_FROM_BOOKINGNO_API,
          getAgreementIdBody,
          {
            headers: {
              Authorization: `apikey ${process.env.GET_AGREEMENTID_FROM_BOOKINGNO_API_APPROVAL_API_KEY}`,
              'Content-Type': 'application/json',
            },
          }
        );

        const agreementNo = agreementIdRes?.data?.findData?.[0]?.id;
        if (!agreementNo)
          throw new Error(
            'Agreement No not found in farvision for allotment ' + record.allotmentId
          );

        const agreementDateRes = await axios.get(
          `${process.env.GET_AGREEMENTDATE_FROM_AGREEMENTID_API}/UnitAgreement(${agreementNo})`,
          {
            headers: {
              Authorization: `apikey ${process.env.GET_AGREEMENTID_FROM_BOOKINGNO_API_APPROVAL_API_KEY}`,
              'Content-Type': 'application/json',
            },
          }
        );

        const agreementDate = agreementDateRes?.data?.agreementDate;
        if (!agreementDate)
          throw new Error(
            `Agreement Date not found in farvision for allotment ${record.allotmentId}`
          );

        const creditSlabPoints = await fos_creditPointsBySlabForAgreementFOS(
          record.fos_user_id,
          allotmentIds
        );

        processed.push({
          allotmentId: record.allotmentId,
          agreementNo,
          agreementDate,
          creditSlabPoints,
        });
      } catch (innerErr) {
        console.error(`(fos) Failed for allotmentId ${record.allotmentId}:`, innerErr.message);
        failed.push({
          allotmentId: record.allotmentId,
          reason: innerErr.message,
        });
      }
    }

    // After processing loop
    if (processed.length === 0) {
      return res.status(200).json({
        success: false,
        message:
          'No valid allotments were processed. Please check eligibility or booking IDs(fos).',
        summary: {
          processed,
          failed,
        },
      });
    }

    return res.json({
      success: true,
      message: 'Processed allotments(fos)',
      summary: {
        processed,
        failed,
      },
    });
  } catch (error) {
    console.error('Main error(fos):', error);
    return res.status(500).json({
      success: false,
      error: error.message,
    });
  }
};
export const fos_creditPointsBySlabForAgreementFOS = async (user_id, selectedAllotmentIds = []) => {
  let transaction;
  let pointsCredited = false;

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

    const pool = await connectToFosDatabase();
    transaction = new sql.Transaction(pool);
    await transaction.begin();
    // 1) Find the last redemption date (i.e. last debit in points_history)
    const lastRedemptionDateResult = await transaction.request().input('user_id', sql.Int, user_id)
      .query(`
        SELECT TOP 1 created_at AS LastRedemptionDate
        FROM fos_points_history
        WHERE fos_user_id = @user_id
          AND type = 'debit'
          AND status IN ('success', 'processing')
        ORDER BY created_at DESC
      `);

    let lastRedemptionDate = new Date(0);
    if (
      lastRedemptionDateResult.recordset[0] &&
      lastRedemptionDateResult.recordset[0].LastRedemptionDate instanceof Date
    ) {
      lastRedemptionDate = lastRedemptionDateResult.recordset[0].LastRedemptionDate;
    } else {
      console.warn(
        '(fos)Invalid or missing LastRedemptionDate in query result. Defaulting to 1970-01-01.'
      );
      lastRedemptionDate = new Date(0); // Default to 1970-01-01
    }
    const formattedIds = selectedAllotmentIds.map((id) => `'${id}'`).join(',');
    const salesAppLeadIdCondition = `AND la.[allotmentId] IN (${formattedIds})`;

    console.log('(fos)lastRedemptionDateResult.recordset --->', lastRedemptionDateResult.recordset);
    console.log('(fos)lastRedemptionDate', lastRedemptionDate);
    console.log('(fos)user_id', user_id);
    // 4) Top up ALL leads since the last redemption date to the new slab
    const leadAllotmentsSinceLastRedemption = await transaction
      .request()
      .input('user_id', sql.Int, user_id)
      .input('LastRedemptionDate', sql.DateTime, lastRedemptionDate).query(`
        SELECT la.id as leadAllotmentId, farvisionUnitId, farvisionBuId
        FROM fos_lead_allotments la
        JOIN fos f
		    ON f.id = @user_id
        JOIN fos_leads
        ON la.fos_lead_id = fos_leads.id
        WHERE la.fos_user_id = @user_id
       -- AND date_modified >= @LastRedemptionDate
       AND LOWER(f.approval_status) = 'approved'
        AND la.status = 'Agreement Done'
        AND la.credit_count < 1
      --  AND la.date_modified > COALESCE(la.last_credit_at, '1900-01-01')
        AND la.[booking_id] IS NOT NULL
		    AND la.[booking_id] <> 0
         ${salesAppLeadIdCondition};
      `);

    const leadAllotmentRows = leadAllotmentsSinceLastRedemption.recordset;
    console.log('(fos)leadAllotmentRows --->', leadAllotmentsSinceLastRedemption.recordset);
    if (leadAllotmentRows.length === 0) {
      await transaction.rollback();
      return { success: false, message: '(fos)No eligible leads found for crediting.' };
    }
    const filteredLeadAllotmentRows = leadAllotmentRows.filter((row) =>
      selectedAllotmentIds.includes(row.leadAllotmentId)
    );

    for (const row of leadAllotmentRows) {
      const laAllotmentId = row.leadAllotmentId;

      // Check if the lead allotment is already debited
      const debitCheckResult = await transaction
        .request()
        .input('user_id', sql.Int, user_id)
        .input('LeadAllotmentID', sql.Int, laAllotmentId).query(`
        SELECT 1 
        FROM fos_points_history
        WHERE fos_user_id = @user_id
        AND lead_allotment_relation_id = @LeadAllotmentID
        AND type = 'debit'
      `);

      // If not found in points_history as debit, include in the filtered list
      if (debitCheckResult.recordset.length === 0) {
        filteredLeadAllotmentRows.push(row);
      }
    }
    if (filteredLeadAllotmentRows.length === 0) {
      await transaction.rollback();
      return { success: false, message: '(fos)No eligible leads found for crediting.' };
    }

    console.log('(fos)Filtered Lead Allotment Rows:', filteredLeadAllotmentRows);
    const leadAllotmentCount = filteredLeadAllotmentRows.length;

    // The current slab is min(leadAllotmentCount, 5)
    const newSlab = Math.min(leadAllotmentCount, 5);
    console.log('(fos)newSlab', newSlab);

    for (const row of filteredLeadAllotmentRows) {
      // const laUnitType = row.UnitType;
      const laAllotmentId = row.leadAllotmentId;
      console.log('(fos)laAllotmentId', laAllotmentId);
      console.log('(fos)row.farvisionUnitId', row.farvisionUnitId);

      const finalConfigKey = await getProjectUnitConfigKeyFOS(
        row.farvisionUnitId,
        row.farvisionBuId
      );
      //   const finalConfigKey = await getProjectUnitConfigKey(10395164);
      //    console.log('(fos)finalConfigKey', finalConfigKey);

      // If the configKey is 'pratik-nagar-config-key', credit 25000 points directly
      if (finalConfigKey === 'pratik-nagar-config-key') {
        const pointsToCredit = 25000;
        //  console.log(`(fos)Credit ${pointsToCredit} points for configKey 'pratik-nagar-config-key'`);
        //-----------------
        const alreadyCreditedResult = await transaction
          .request()
          .input('user_id', sql.Int, user_id)
          .input('LeadAllotmentID', sql.Int, laAllotmentId).query(`
        SELECT 1
        FROM fos_points_history
        WHERE fos_user_id = @user_id
        AND lead_allotment_relation_id = @LeadAllotmentID
        AND type = 'credit'
      `);

        if (alreadyCreditedResult?.recordset?.length > 0) {
          console.log(
            '(fos)Points already credited for this lead under pratik-nagar-config-key. Skipping further crediting.'
          );
          continue; // Skip further logic for this lead
        }

        //------------------
        await transaction
          .request()
          .input('user_id', sql.Int, user_id)
          .input('lead_allotment_relation_id', sql.Int, laAllotmentId)
          .input('points', sql.Int, pointsToCredit)
          .input('type', 'credit')
          .input('reward_type', 'lead_agreement_done')
          .input('status', 'approved')
          .input('description', sql.VarChar(255), `Points credited for slab ${newSlab}`).query(`
        INSERT INTO fos_points_history
          (fos_user_id, lead_allotment_relation_id, points, created_at,
            [type], reward_type, transaction_date, [status], description
          )
        VALUES (
          @user_id, @lead_allotment_relation_id, @points, GETDATE(), @type,
          @reward_type, GETDATE(), @status, @description
        );
      `);

        // Update allotment points credit count and credit_date
        await transaction.request().input('lead_allotment_id', sql.Int, laAllotmentId).query(`
      UPDATE fos_lead_allotments
      SET 
        credit_count   = credit_count + 1,
        last_credit_at = CURRENT_TIMESTAMP
      WHERE id = @lead_allotment_id;
    `);

        pointsCredited = true;
        continue; // Skip further logic for this iteration
      }

      if (finalConfigKey === 'pratik-nagar-indiworks-config-key') {
        const pointsToCredit = 10500;
        // console.log(
        //   `(fos)Credit ${pointsToCredit} points for configKey 'pratik-nagar-indiworks-config-key'`
        // );
        //-----------------
        const alreadyCreditedResult = await transaction
          .request()
          .input('user_id', sql.Int, user_id)
          .input('LeadAllotmentID', sql.Int, laAllotmentId).query(`
        SELECT 1
        FROM fos_points_history
        WHERE fos_user_id = @user_id
        AND lead_allotment_relation_id = @LeadAllotmentID
        AND type = 'credit'
      `);

        if (alreadyCreditedResult?.recordset?.length > 0) {
          // console.log(
          //   '(fos)Points already credited for this lead under pratik-nagar-indiworks-config-key. Skipping further crediting.'
          // );
          continue; // Skip further logic for this lead
        }

        //------------------
        await transaction
          .request()
          .input('user_id', sql.Int, user_id)
          .input('lead_allotment_relation_id', sql.Int, laAllotmentId)
          .input('points', sql.Int, pointsToCredit)
          .input('type', 'credit')
          .input('reward_type', 'lead_agreement_done')
          .input('status', 'approved')
          .input('description', sql.VarChar(255), `Points credited for slab ${newSlab}`).query(`
        INSERT INTO fos_points_history
          (fos_user_id, lead_allotment_relation_id, points, created_at,
            [type], reward_type, transaction_date, [status], description
          )
        VALUES (
          @user_id, @lead_allotment_relation_id, @points, GETDATE(), @type,
          @reward_type, GETDATE(), @status, @description
        );
      `);

        // Update allotment points credit count and credit_date
        await transaction.request().input('lead_allotment_id', sql.Int, laAllotmentId).query(`
      UPDATE fos_lead_allotments
      SET 
        credit_count   = credit_count + 1,
        last_credit_at = CURRENT_TIMESTAMP
      WHERE id = @lead_allotment_id;
    `);

        pointsCredited = true;
        continue; // Skip further logic for this iteration
      }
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
                fos_referral_level_bonus_points RLBP
            JOIN
                fos_reward_config RC
            ON
                RLBP.id = RC.refferal_bonus_point_id
            where
                config_key = @finalConfigKey
            AND reward_start_date <= GETDATE()
            AND reward_end_date >= GETDATE()
            AND is_disabled = 0
            `);
      console.log('(fos)configKey', finalConfigKey);
      if (rewardConfigSelectQuery.recordset.length === 0) {
        console.error('(fos)Slab level reward config not found!');
        throw new Error('(fos)Slab level reward config not found!');
      }
      // console.log(
      //   "rewardConfigSelectQuery: ",
      //   rewardConfigSelectQuery.recordset
      // );

      const unitTypeSlabRewardConfig = rewardConfigSelectQuery?.recordset[0];

      const slabLevel = `level${newSlab}`;

      // Fetch the points for this unitType at the new slab
      const slabPoints = unitTypeSlabRewardConfig[slabLevel];
      console.log('(fos)slabPoints', slabPoints);

      // If no config found for this slab or unit type, skip
      if (slabPoints == null) {
        console.log('------ (fos)Slab points are null in creditPointsBySlabForAgreement ------');
        continue;
      }

      console.log('(fos)before creditedSoFarResult');
      console.log('(fos)user_id', user_id);
      console.log('(fos)laAllotmentId', laAllotmentId);
      // Determine how many points have already been credited for this lead
      const creditedSoFarResult = await transaction
        .request()
        .input('user_id', sql.Int, user_id)
        .input('LeadAllotmentID', sql.Int, laAllotmentId).query(`
          SELECT COALESCE(SUM(Points), 0) AS credited
          FROM fos_points_history
          WHERE fos_user_id = @user_id
            AND lead_allotment_relation_id = @LeadAllotmentID
            AND type = 'credit';
        `);
      console.log('(fos)after creditedSoFarResult');

      const alreadyCredited = creditedSoFarResult.recordset[0].credited;
      console.log('(fos)alreadyCredited', alreadyCredited);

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

        console.log('(fos)laAllotmentId', laAllotmentId);
        console.log('(fos)difference', difference);
        console.log('(fos)subRewardType', subRewardType);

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
            INSERT INTO fos_points_history
              (fos_user_id, lead_allotment_relation_id, points, created_at,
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
            UPDATE fos_lead_allotments
            SET 
              credit_count   = credit_count + 1,
              last_credit_at = CURRENT_TIMESTAMP
            WHERE id = @lead_allotment_id;
          `);
        pointsCredited = true;
      }
    }
    if (!pointsCredited) {
      await transaction.rollback();
      throw new Error('(fos)No eligible allotments found for crediting points for fos.');
    }

    await transaction.commit();
    return { success: true, newSlab };
  } catch (error) {
    try {
      if (transaction && transaction._aborted !== true) {
        await transaction.rollback();
      }
    } catch (rollbackError) {
      console.error('(fos)Rollback failed:', rollbackError);
    }

    console.error('(fos)Error in creditPointsForNewLead:', error);
    throw error;
  }
};
export async function getProjectUnitConfigKeyFOS(farvisionUnitId) {
  try {
    // Pool for inventory DB
    const inventoryPool = await connectToDatabase();

    const inventoryResult = await inventoryPool.request().input('farvisionUnitId', farvisionUnitId)
      .query(`
        SELECT Level4, typology, buId, BusinessUnit
        FROM inventory
        WHERE unitId = @farvisionUnitId
      `);

    const record = inventoryResult?.recordset[0];
    if (!record) return '';

    const typology = record.typology?.trim()?.toLowerCase() || '';
    const level4 = record.Level4?.trim()?.toLowerCase() || '';
    const buId = record.buId;
    const BusinessUnit = record.BusinessUnit;
    // console.log('(fos)buId', buId, 'BusinessUnit', BusinessUnit);
    // If buId is 160, return a hardcoded for pratik nagar
    // if (buId === 160 && BusinessUnit === 'PRATIK NAGAR PALLADIO KOTHRUD CENTRAL') {
    //   return 'pratik-nagar-config-key'; // Replace with the actual hardcoded value
    // }
    //added special condition for level4 being 'indiworks' under pratik nagar business unit to return different config key
    if (buId === 160 && BusinessUnit === 'PRATIK NAGAR PALLADIO KOTHRUD CENTRAL') {
      if (level4?.toLowerCase() === 'Indiworks'?.toLowerCase()) {
        return 'pratik-nagar-indiworks-config-key'; // Special condition for level4 being 'indiworks'
      } else {
        return 'pratik-nagar-config-key'; // Default condition for all other pratik nagar business units
      }
    }
    // Pool for FOSWallet DB (unit_config_mappings)
    const configPool = await connectToFosDatabase();

    const fetchConfigKey = async (unitType) => {
      if (!unitType) return null;
      const result = await configPool.request().input('unit_type', unitType).query(`
          SELECT config_key
          FROM unit_config_mappings
          WHERE LOWER(unit_type) = @unit_type
        `);
      return result?.recordset[0]?.config_key || null;
    };

    // Try typology first
    let configKey = await fetchConfigKey(typology);

    // If not found, try level4
    if (!configKey) {
      configKey = await fetchConfigKey(level4);
    }

    return configKey || '';
  } catch (error) {
    console.error('(fos)Error while generating config key:', error.message);
    return '';
  }
}
// to insert into new unit config
export const insertUnitconfigforfos = async (req, res) => {
  const { unit_type, config_key } = req.body;

  if (!unit_type || !config_key) {
    return res.status(400).json({ error: '(fos)unit_type and config_key are required' });
  }

  try {
    const pool = await connectToFosDatabase();

    const insertQuery = `
      INSERT INTO unit_config_mappings
        (unit_type, config_key, createdAt)
      VALUES 
        (@unit_type, @config_key, GETDATE())
    `;

    await pool
      .request()
      .input('unit_type', unit_type)
      .input('config_key', config_key)
      .query(insertQuery);

    return res.status(201).json({ message: '(fos)Unit type and config key inserted successfully' });
  } catch (error) {
    console.error('(fos)Insert Error:', error.message);
    return res.status(500).json({ error: '(fos)Internal Server Error' });
  }
};

export const updateUnitconfigforfos = async (req, res) => {
  const { id, unit_type, config_key } = req.body;

  if (!id || !unit_type || !config_key) {
    return res.status(400).json({ error: 'id, unit_type, and config_key are required' });
  }

  try {
    const pool = await connectToFosDatabase();

    const updateQuery = `
      UPDATE unit_config_mappings
      SET 
        unit_type = @unit_type,
        config_key = @config_key,
        updatedAt = GETDATE()
      WHERE id = @id
    `;

    const result = await pool
      .request()
      .input('id', id)
      .input('unit_type', unit_type)
      .input('config_key', config_key)
      .query(updateQuery);

    if (result.rowsAffected[0] === 0) {
      return res.status(404).json({ error: '(fos)Mapping not found or nothing changed' });
    }

    return res.status(200).json({ message: '(fos)Unit config updated successfully' });
  } catch (error) {
    console.error('(fos)Update Error:', error.message);
    return res.status(500).json({ error: '(fos)Internal Server Error' });
  }
};

export const getAvailableUnitTypes = async (req, res) => {
  try {
    const pool = await connectToDatabase(); // your DB connection function

    const result = await pool.request().query(`
      SELECT DISTINCT Level4 AS unit_type
      FROM Inventory
      WHERE 
        Level4 IS NOT NULL AND Level4 <> '' 
        --AND Typology IS NOT NULL AND Typology <> '' 
        --AND Level4 <> Typology
    `);

    return res.status(200).json({
      success: true,
      data: result.recordset.map((row) => row.unit_type),
    });
  } catch (error) {
    console.error('(fos)Error fetching available unit types:', error);
    return res.status(500).json({
      success: false,
      message: '(fos)Failed to fetch available unit types',
      error: error.message || error,
    });
  }
};

export async function getRewardAmountByFarvisionUnitId(farvisionUnitId, transaction) {
  try {
    const configKey = await getProjectUnitConfigKeyFOS(farvisionUnitId);
    if (!configKey) {
      console.error('(fos)No configKey found for unit:', farvisionUnitId);
      return null;
    }
    // Hardcoded for pratik nagar to show in frontend
    if (configKey === 'pratik-nagar-config-key') {
      return 25000;
    }
    if (configKey === 'pratik-nagar-indiworks-config-key') {
      return 10500; // Assuming a different hardcoded value for the 'indiworks' condition
    }
    const rewardConfigResult = await transaction.request().input('configKey', configKey).query(`
        SELECT RC.reward_amount
        FROM fos_reward_config RC
        WHERE RC.config_key = @configKey
          AND RC.reward_start_date <= GETDATE()
          AND RC.reward_end_date >= GETDATE()
          AND RC.is_disabled = 0
      `);

    const record = rewardConfigResult.recordset[0];
    if (!record) {
      console.error('(fos)No reward config found for configKey:', configKey);
      return null;
    }

    return record.reward_amount;
  } catch (error) {
    console.error('(fos)Error fetching reward amount by Farvision unit ID:', error.message);
    return null;
  }
}

export const transferFosCreditPoints = async (req, res) => {
  const { allotmentId, newFosSalesAppId } = req.body; // Only receiving allotmentId and newFosSalesAppId
  let pool;
  let transaction;

  try {
    // Close any previous open connections before creating a new one
    // await sql.close();

    // Now create a new pool and transaction
    pool = await connectToFosDatabase();
    transaction = pool.transaction();
    await transaction.begin();

    // 1️⃣ GET relationId, newFosUserId, and leadId from fos_lead_allotments
    const relationResult = await transaction.request().input('allotmentId', allotmentId).query(`
        SELECT id, fos_user_id AS newFosUserId, fos_lead_id AS leadId 
        FROM fos_lead_allotments 
        WHERE allotmentId = @allotmentId
      `);

    if (relationResult.recordset.length === 0) {
      throw new Error('(fos)Invalid allotmentId — no matching relation found.');
    }

    const relationId = relationResult.recordset[0].id;
    const newFosUserId = relationResult.recordset[0].newFosUserId; // Fetched newFosUserId
    const leadId = relationResult.recordset[0].leadId; // Fetched leadId from fos_lead_id

    // 2️⃣ Check fos_sales_app_id and fetch fos_user_id from fos table (matching newFosSalesAppId)
    const fosUserResult = await transaction.request().input('newFosSalesAppId', newFosSalesAppId)
      .query(`
        SELECT id AS fos_user_id
        FROM fos
        WHERE fos_sales_app_id = @newFosSalesAppId
      `);

    if (fosUserResult.recordset.length === 0) {
      throw new Error('(fos)No matching fos_sales_app_id found in fos table.');
    }

    const fetchedFosUserId = fosUserResult.recordset[0].fos_user_id;

    // 3️⃣ FETCH CREDIT/DEBIT RECORDS
    const pointsQuery = await transaction.request().input('relationId', relationId).query(`
        SELECT *
        FROM fos_points_history
        WHERE lead_allotment_relation_id = @relationId
      `);

    const rows = pointsQuery.recordset;

    const creditRows = rows.filter((r) => r.type?.toLowerCase() === 'credit');
    const debitRows = rows.filter((r) => r.type?.toLowerCase() === 'debit');

    let warningMessage = null;

    // 4️⃣ Handle warning logic
    if (debitRows.length > 0) {
      warningMessage = 'Old FOS has already debited the reward points. Please contact him.';
    }

    // 5️⃣ UPDATE fos_leads (using fetched leadId and newFosUserId)
    if (leadId) {
      await transaction
        .request()
        .input('leadId', leadId)
        .input('newFosUserId', fetchedFosUserId)
        .input('newFosSalesAppId', newFosSalesAppId).query(`
        UPDATE fos_leads
        SET fos_user_id = @newFosUserId,
            fos_sales_app_id = @newFosSalesAppId
        WHERE id = @leadId
      `);
    }

    // 6️⃣ UPDATE fos_lead_allotments (using fetched newFosUserId)
    await transaction
      .request()
      .input('allotmentId', allotmentId)
      .input('newFosUserId', fetchedFosUserId) // Update using the fetched newFosUserId from fos table
      .input('newFosSalesAppId', newFosSalesAppId).query(`
        UPDATE fos_lead_allotments
        SET 
          fos_user_id = @newFosUserId,  
          fos_sales_app_id = @newFosSalesAppId
        WHERE allotmentId = @allotmentId
      `);

    // 7️⃣ UPDATE ONLY CREDIT RECORDS IN fos_points_history
    if (creditRows.length > 0) {
      await transaction
        .request()
        .input('relationId', relationId)
        .input('newFosUserId', fetchedFosUserId) // Use fetched newFosUserId for credit records update
        .query(`
          UPDATE fos_points_history
          SET fos_user_id = @newFosUserId
          WHERE lead_allotment_relation_id = @relationId
            AND type = 'credit'
        `);
    }

    // ❌ DO NOT UPDATE DEBIT RECORDS

    await transaction.commit(); // Only commit after all queries are successful
    return res.status(200).json({
      success: true,
      message: 'FOS updated successfully.',
      warning: warningMessage,
    });
  } catch (error) {
    // Ensure that if an error occurs, the transaction is rolled back safely
    if (transaction) {
      try {
        await transaction.rollback();
      } catch (rollbackError) {
        console.error('❌(fos) Rollback failed:', rollbackError.message);
      }
    }

    // Respond with the error message
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

export const getApprovedFosDropdown = async (req, res) => {
  try {
    const pool = await connectToFosDatabase();

    // Base select query for approved FOS with only name and fos_sales_app_display_id
    const approvedDataQuery = `
      SELECT 
      id,  name, fos_sales_app_id
      FROM fos
      WHERE approval_status = 'approved'
      ORDER BY name
    `;

    // Execute the query to get approved FOS for the dropdown
    const approvedDataReq = pool.request();
    const approvedData = await approvedDataReq.query(approvedDataQuery);

    // Respond with the data for dropdown
    res.status(200).json({
      approvedFos: approvedData.recordset,
    });
  } catch (error) {
    console.error('(fos) [getApprovedFosDropdown] Error:', error);
    res.status(500).json({ message: 'Error fetching approved FOS for dropdown', error });
  }
};
