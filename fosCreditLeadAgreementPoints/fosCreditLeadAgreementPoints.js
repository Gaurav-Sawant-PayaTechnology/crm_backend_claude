import axios from 'axios';
// import { connectToFosDatabase } from "../db/dbConfig.js";
import connectToLiveDatabase from '../db/dbLiveConfig.js';
import { getProjectUnitConfigKey } from '../utils/utils.js';
import sql from 'mssql';
import connectToFosDatabase from '../db/dbFOSConfig.js';

export const fos_verifyAgreementDoneFromFarvision = async (allotmentId = null) => {
  const pool = await connectToFosDatabase();
  console.log('(fos) CONNECTED FOS DB SUCCESS==========>');
  // let successCount = 0;
  // let FailureCount = 0;
  // let failureMessages = [];

  try {
    let salesAppLeadIdCondition = '';
    if (allotmentId) {
      console.log('(fos) allotmentId', allotmentId);
      salesAppLeadIdCondition = `AND [allotmentId] = '${allotmentId}'`;
    }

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
    console.log('(fos) 1st query created =======> ', query);
    const result1 = await pool.request().query(query);
    const records = result1.recordset;

    // logger.info(`Data WE Got To Process: ${JSON.stringify(records, null, 2)}`);

    // const agreementsToProcess = [];
    // const agreements = [];

    for (const record of records) {
      console.log('(fos) verifyAgreementDoneFromFarvision record', record);

      if (
        record.booking_id == 0 ||
        record.booking_id == null ||
        record.booking_id == undefined ||
        record.booking_id == ''
      ) {
        console.log('(fos) Booking Id not found!');
        throw new Error('Booking Id not found!');
      }

      const vjdLivePool = await connectToLiveDatabase();
      console.log('(fos) CONNECT TO FARVISION DB SUCCESS ========>');
      const bookingDocumentNoQuery = await vjdLivePool
        .request()
        .input('bookingId', sql.Int, record.booking_id)
        .query(`select DocumentNo from CRM.Booking where id = @bookingId`);

      const bookingDocumentNo = bookingDocumentNoQuery.recordset[0].DocumentNo;
      console.log('(fos) bookingDocumentNo', bookingDocumentNo);

      const getAgreementIdBody = {
        searchFilter: [
          {
            key: 'selected',
            value: '',
          },
          {
            key: 'businessUnit',
            value: '',
          },
          {
            key: 'documentNo',
            value: '',
          },
          {
            key: 'isProvisional',
            value: '',
          },
          {
            key: 'documentDate',
            value: '',
          },
          {
            key: 'bookingNo',
            value: bookingDocumentNo,
          },
          {
            key: 'customerName',
            value: '',
          },
          {
            key: 'hierarchy',
            value: '',
          },
          {
            key: 'unitNo',
            value: '',
          },
          {
            key: 'agreementNo',
            value: '',
          },
          {
            key: 'agreementToSalesNo',
            value: '',
          },
          {
            key: 'registrationNo',
            value: '',
          },
          {
            key: 'brokerName',
            value: '',
          },
          {
            key: 'status',
            value: '',
          },
          {
            key: 'createdBy',
            value: '',
          },
          {
            key: 'userField16',
            value: '',
          },
          {
            key: 'userField17',
            value: '',
          },
          {
            key: 'toDate',
            value: '',
          },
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

      const agreementIdQuery = await axios.post(
        process.env.GET_AGREEMENTID_FROM_BOOKINGNO_API,
        getAgreementIdBody,
        {
          headers: {
            Authorization: `apikey ${process.env.GET_AGREEMENTID_FROM_BOOKINGNO_API_APPROVAL_API_KEY}`,
            'Content-Type': 'application/json',
          },
        }
      );

      const agreementNo = agreementIdQuery.data.findData[0].id;
      if (!agreementNo) {
        throw new Error('Agreement No not found!');
      }
      console.log('(fos) agreementNo', agreementNo);

      const agreementDateQuery = await axios.get(
        `${process.env.GET_AGREEMENTDATE_FROM_AGREEMENTID_API}/UnitAgreement(${agreementNo})`,
        {
          headers: {
            Authorization: `apikey ${process.env.GET_AGREEMENTID_FROM_BOOKINGNO_API_APPROVAL_API_KEY}`,
            'Content-Type': 'application/json',
          },
        }
      );

      const agreementDate = agreementDateQuery?.data?.agreementDate;
      console.log('(fos) agreementDate', agreementDate);

      if (agreementDate && agreementDate !== null && agreementDate !== '') {
        console.log('(fos) CAALLING CREDIT POINTS FUNCTION=========>');
        const creditSlabPoints = await fos_creditPointsBySlabForAgreement(record.fos_user_id);
        console.log('(fos) RETURNED res from fos Credit : ', creditSlabPoints);
        // Function to get total redeemable balance with mock req
        const req = {
          query: { project_id: record.farvisionBuId, user_id: record.fos_user_id }, // Simulating req.query parameters
        };
        // Mock res object with a way to capture the output
        const res = {
          statusCode: 0,
          jsonData: null,
          status: function (code) {
            this.statusCode = code;
            return this; // Return `this` so it can be chained
          },
          json: function (data) {
            this.jsonData = data; // Store the returned data
          },
        };
        //await getFinalRedeemableBalance(req, res);

        // if (creditSlabPoints?.success && res.jsonData?.finalRedeemableBalance > 0) {
        //   //send whatsApp Message Here ----->>>
        //   try {
        //     // console.log("Sending WhatsApp Message...");

        //     // Fetch customer details
        //     let getDataForWhatsAppMessage = await pool
        //       .request()
        //       .input('id', record.rnl_user_id || '')
        //       .query(`SELECT name, mobile, email FROM [customers] WHERE id = @id`);

        //     // Fetch lead name for referral
        //     let getLeadNameForWhatsApp = await pool
        //       .request()
        //       .input('lead_allotments_id', sql.Int, record.id).query(`
        // 					SELECT leads.name
        // 					FROM [lead_allotments]
        // 					LEFT JOIN [leads]
        // 					ON lead_allotments.rnl_lead_id = leads.id
        // 					WHERE lead_allotments.id = @lead_allotments_id
        // 				`);

        //     // Handle potential missing data
        //     let referral_name = 'Not Available'; // Default fallback
        //     if (getLeadNameForWhatsApp.recordset.length > 0) {
        //       referral_name = getLeadNameForWhatsApp.recordset[0]?.name || 'Not Available';
        //     }

        //     // Ensure customer data is available
        //     if (getDataForWhatsAppMessage.recordset.length === 0) {
        //       console.error('Customer data not found for the provided ID.');
        //       return;
        //     }

        //     const name = getDataForWhatsAppMessage.recordset[0]?.name || 'Unknown';
        //     const mobile = getDataForWhatsAppMessage.recordset[0]?.mobile || 'Unknown';
        //     const email = getDataForWhatsAppMessage.recordset[0]?.email || 'Unknown';
        //     const points = formatIndianNumber(res.jsonData?.finalRedeemableBalance);

        //     // Prepare the message body
        //     const body = { name, mobile, points, referral_name };

        //     // Log the data for debugging
        //     // console.log("name:", name);
        //     // console.log("mobile:", mobile);
        //     // console.log("points:", points);
        //     // console.log("referral_name:", referral_name);

        //     // Send the WhatsApp message
        //     rnlAgreementDonePointsCreditWhatsAppMessage(body);

        //     rnlAgreementDonePointsCreditEmail({ name, destination: email, points, referral_name });
        //     // console.log("WhatsApp message sent successfully!");
        //   } catch (error) {
        //     console.error('Error during WhatsApp message sending:', error.message);
        //   }
        // }
      }
    }
  } catch (error) {
    if (error?.response) {
      console.error('(fos) Error in verifyAgreementDoneFromFarvision: ', error?.response);
    } else if (error?.data) {
      console.error('(fos) Error in verifyAgreementDoneFromFarvision: ', error?.data);
    } else {
      console.error('(fos) Error in verifyAgreementDoneFromFarvision: ', error);
    }
    // logger.error(`Error executing bulk lead status processing: ${error.message} `);
    // await addrnlNotificationInTable(
    //   `Error executing bulk lead status processing: ${error.message} `,
    //   'CronJob',
    //   'Failed',
    //   500
    // );
  }
};

export const fos_creditPointsBySlabForAgreement = async (user_id) => {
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
    // 1) Find the last redemption date (i.e. last debit in points_history)
    const lastRedemptionDateResult = await pool.request().input('user_id', sql.Int, user_id).query(`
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
        '(fos) Invalid or missing LastRedemptionDate in query result. Defaulting to 1970-01-01.'
      );
      lastRedemptionDate = new Date(0); // Default to 1970-01-01
    }

    console.log(
      '(fos) lastRedemptionDateResult.recordset --->',
      lastRedemptionDateResult.recordset
    );
    console.log('(fos) lastRedemptionDate', lastRedemptionDate);
    console.log('(fos) user_id', user_id);
    // 4) Top up ALL leads since the last redemption date to the new slab
    const leadAllotmentsSinceLastRedemption = await pool
      .request()
      .input('user_id', sql.Int, user_id)
      .input('LastRedemptionDate', sql.DateTime, lastRedemptionDate).query(`
        SELECT la.id as leadAllotmentId, farvisionUnitId, farvisionBuId
        FROM fos_lead_allotments la
        JOIN fos_leads
        ON la.fos_lead_id = fos_leads.id
        WHERE la.fos_user_id = @user_id
        AND date_modified >= @LastRedemptionDate
        AND la.status = 'Agreement Done'
        AND la.credit_count < 5
        AND la.date_modified > COALESCE(la.last_credit_at, '1900-01-01')
        --AND la.[booking_id] IS NOT NULL
		    --AND la.[booking_id] <> 0;
      `);

    const leadAllotmentRows = leadAllotmentsSinceLastRedemption.recordset;
    console.log('(fos) leadAllotmentRows --->', leadAllotmentsSinceLastRedemption.recordset);

    const filteredLeadAllotmentRows = [];
    for (const row of leadAllotmentRows) {
      const laAllotmentId = row.leadAllotmentId;

      // Check if the lead allotment is already debited
      const debitCheckResult = await pool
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

    console.log('(fos) Filtered Lead Allotment Rows:', filteredLeadAllotmentRows);
    const leadAllotmentCount = filteredLeadAllotmentRows.length;

    // The current slab is min(leadAllotmentCount, 5)
    const newSlab = Math.min(leadAllotmentCount, 5);
    console.log('(fos) newSlab', newSlab);

    for (const row of filteredLeadAllotmentRows) {
      // const laUnitType = row.UnitType;
      const laAllotmentId = row.leadAllotmentId;
      console.log('(fos) laAllotmentId', laAllotmentId);
      console.log('(fos) row.farvisionUnitId', row.farvisionUnitId);

      const finalConfigKey = await getProjectUnitConfigKey(row.farvisionUnitId, row.farvisionBuId);
      //   const finalConfigKey = await getProjectUnitConfigKey(10395164);
      console.log('(fos) finalConfigKey', finalConfigKey);
      // Now CHECK REWARD_CONFIG using finalConfigKey
      let rewardConfigSelectQuery = await pool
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

      if (rewardConfigSelectQuery.recordset.length === 0) {
        console.error('(fos) Slab level reward config not found!');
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
      console.log('(fos) slabPoints', slabPoints);

      // If no config found for this slab or unit type, skip
      if (slabPoints == null) {
        console.log('(fos) ------ Slab points are null in creditPointsBySlabForAgreement ------');
        continue;
      }

      console.log('(fos) before creditedSoFarResult');
      console.log('(fos) user_id', user_id);
      console.log('(fos) laAllotmentId', laAllotmentId);
      // Determine how many points have already been credited for this lead
      const creditedSoFarResult = await pool
        .request()
        .input('user_id', sql.Int, user_id)
        .input('LeadAllotmentID', sql.Int, laAllotmentId).query(`
          SELECT COALESCE(SUM(Points), 0) AS credited
          FROM fos_points_history
          WHERE fos_user_id = @user_id
            AND lead_allotment_relation_id = @LeadAllotmentID
            AND type = 'credit';
        `);
      console.log('(fos) after creditedSoFarResult');

      const alreadyCredited = creditedSoFarResult.recordset[0].credited;
      console.log('(fos) alreadyCredited', alreadyCredited);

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

        console.log('(fos) laAllotmentId', laAllotmentId);
        console.log('(fos) difference', difference);
        console.log('(fos) subRewardType', subRewardType);
        await pool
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
        await pool.request().input('lead_allotment_id', sql.Int, laAllotmentId).query(`
            UPDATE fos_lead_allotments
            SET 
              credit_count   = credit_count + 1,
              last_credit_at = CURRENT_TIMESTAMP
            WHERE id = @lead_allotment_id;
          `);
      }
    }
    return { success: true, newSlab };
  } catch (error) {
    console.error('(fos) Error in creditPointsForNewLead:', error);
    throw error; // re-throw so caller can handle it
  }
};
