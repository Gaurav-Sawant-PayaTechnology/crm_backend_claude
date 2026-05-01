import jwt from 'jsonwebtoken';
import connectToDatabase from '../db/dbConfig.js';
import cron from 'node-cron';
import winston from 'winston';
// import fetch from "node-fetch";
import sql from 'mssql';
import axios from 'axios';
import { addrnlNotificationInTable } from '../utils/cronResultAddInTable.js';
import { rnlAgreementDonePointsCreditWhatsAppMessage } from '../apis/whatsAppApi.js';
import { rnlAgreementDonePointsCreditEmail } from '../services/emailService.js';
import connectToLiveDatabase from '../db/dbLiveConfig.js';
import {
  creditPointsBySlabForAgreement,
  getFinalRedeemableBalance,
  NewcCreditPointsBySlabForAgreementJun25,
} from '../controllers/customerControllers/walletController.js';
import { formatIndianNumber } from '../utils/walletUtils.js';
import { checkRewardBlacklist } from '../utils/utils.js';
import { logGlobalEvent } from '../controllers/LogController/logController.js';

const logger = winston.createLogger({
  level: 'info',
  format: winston.format.combine(
    winston.format.timestamp(),
    winston.format.printf(({ timestamp, level, message }) => `${timestamp} [${level}]: ${message}`)
  ),
  transports: [
    new winston.transports.File({
      filename: 'logs/success.log',
      level: 'info',
    }),
    new winston.transports.File({ filename: 'logs/error.log', level: 'error' }),
  ],
});

const createToken = (unitId, bookingId) => {
  return jwt.sign({ unitId, bookingId }, process.env.JWT_SECRET, {
    expiresIn: '1h',
  });
};

export const getBulkLeadStatus = async () => {
  // console.log('in getBulkLeadStatus')
  const pool = await connectToDatabase();

  let successCount = 0;
  let FailureCount = 0;
  let failureMessages = [];

  try {
    const query = `
			SELECT [id],
				[rnl_lead_id],
				[rnl_user_id],
				[sales_app_lead_id],
				[farvisionUnitId],
				[booking_id],
				[agreement_id],
				[is_reward_added]
			FROM [lead_allotments]
			WHERE [status] = 'Agreement Done'
				AND (is_reward_added = 0 OR is_reward_added IS NULL)
				AND [booking_id] IS NOT NULL;
		`;

    const result1 = await pool.request().query(query);
    const records = result1.recordset;

    console.log('records', records);

    logger.info(`Data WE Got To Process: ${JSON.stringify(records, null, 2)}`);

    const agreementsToProcess = [];
    const agreements = [];

    for (const record of records) {
      const { farvisionUnitId, booking_id } = record;

      try {
        // Generate the token for the API call
        const token = createToken(farvisionUnitId, booking_id);

        // Make the API call
        const response = await axios.get('http://localhost:5001/v1/api/getLeadStatus', {
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
        });

        const apiResult = response.data;

        console.log('apiResult', apiResult);

        if (response.status === 200 && apiResult.agreementDone) {
          agreementsToProcess.push({
            ...record,
            agreementDone: true,
            data: apiResult.data,
            message: apiResult.message,
          });
        } else {
          agreements.push({
            ...record,
            agreementDone: false,
            message: apiResult.message || `Agreement not found for UnitId: ${farvisionUnitId}`,
          });

          failureMessages.push(`Agreement not found for UnitId: ${farvisionUnitId} in Farvision`);

          logger.warn(
            `Agreement not found for UnitId: ${farvisionUnitId}. Message: ${apiResult.message || 'No message provided.'}`
          );

          await addrnlNotificationInTable(
            `Agreement not found for UnitId: ${farvisionUnitId} in Farvision`,
            'CronJob',
            'Failed',
            400
          );
        }
      } catch (error) {
        console.error(error);
        logger.error(
          `Error during API call for UnitId: ${farvisionUnitId}, BookingId: ${booking_id}: ${error.message}`
        );

        agreements.push({
          ...record,
          agreementDone: false,
          message: `Error processing UnitId: ${farvisionUnitId}`,
        });

        failureMessages.push(
          `UnitId: ${farvisionUnitId} not Found in Farvision. Error: ${error.message}`
        );
      }
    }

    logger.info(
      `agreements not processing Further which are not Found in Farvision: ${JSON.stringify(agreements, null, 2)}`
    );

    // ---------------------------------------------------------------ADD Point Logic Starts Here

    for (const agreement of agreementsToProcess) {
      const {
        farvisionUnitId,
        booking_id,
        rnl_user_id,
        id: leadAllotmentsRowId,
        data, // Assuming data is present as per agreementsToProcess structure
      } = agreement;

      // console.log('agreement', agreement)
      logger.info(
        '--------------------------------------------------------------->ADD Point Logic Starts Here For this Record'
      );
      logger.info(`Processing agreement Data: ${JSON.stringify(agreement, null, 2)}`);

      try {
        // Fetch inventory data
        const inventorySelectQuery = await pool.request().input('farvisionUnitId', farvisionUnitId)
          .query(`
						SELECT Level1, Level2, Level3, Level4, typology
						FROM inventory
						WHERE unitId = @farvisionUnitId
					`);

        const inventoryData = inventorySelectQuery.recordset[0];
        logger.info(
          `Inventory Data for UnitId ${farvisionUnitId}: ${JSON.stringify(inventoryData, null, 2)}`
        );

        const { Level3, Level4, typology } = inventoryData || {};

        // Fetch hierarchy level mapping
        const hlMappingSelectQuery = await pool.request().input('buId', data.BUId || 0).query(`
						SELECT BuildingLevel
						FROM hierarchylevelmapping
						WHERE BUId = @buId
					`);

        const buildingLevel = hlMappingSelectQuery?.recordset[0]?.BuildingLevel;
        logger.info(`Building Level for BUId ${data.BUId}: ${buildingLevel}`);

        // Determine FinalConfigKey based on BuildingLevel
        let FinalConfigKey = '';
        if (buildingLevel === 'Level3') {
          FinalConfigKey = typology
            ? `${data.BUId}>>${Level3}>>${Level4}>>${typology}`
            : `${data.BUId}>>${Level3}>>${Level4}>>${Level4}`;
        } else if (buildingLevel === 'Level4') {
          FinalConfigKey = typology
            ? `${data.BUId}>>${Level4}>>${typology}>>${typology}`
            : `${data.BUId}>>${Level4}>>${Level4}>>${Level4}`;
        }

        logger.info(`FinalConfigKey For UnitId ${farvisionUnitId}: ${FinalConfigKey}`);

        console.log('FinalConfigKey', FinalConfigKey);

        // Fetch reward configuration
        const rewardConfigSelectQuery = await pool
          .request()
          .input('FinalConfigKey', sql.VarChar, FinalConfigKey).query(`
						SELECT reward_type, type, reward_percentage, reward_amount
						FROM reward_config
						WHERE config_key = @FinalConfigKey
							AND type = 'lead_agreement_done'
					`);

        const rewardData = rewardConfigSelectQuery?.recordset[0];
        console.log('rewardData', rewardData);
        logger.info(
          `Reward Data for UnitId ${farvisionUnitId}: ${JSON.stringify(rewardData, null, 2)}`
        );

        let rewardAmount;
        if (!rewardData) {
          // No reward config found, send notification
          const errorMsg = `Reward config not found for UnitId: ${farvisionUnitId}. ConfigKey: ${FinalConfigKey}`;
          logger.error(errorMsg);
          await addrnlNotificationInTable(errorMsg, 'CronJob', 'Failed', 404);
          failureMessages.push(errorMsg);
          FailureCount++;
          continue; // Skip to the next agreement
        }

        if (rewardData.reward_type === 'percentage') {
          logger.info(`Reward Type is Percentage for UnitId ${farvisionUnitId}`);
          const percent = rewardData.reward_percentage;

          try {
            const response = await axios.post(
              'http://localhost:5001/v1/api/calculatePercentage',
              {
                BUId: data.BUId, // Body payload
                BookingId: booking_id,
              },
              {
                headers: {
                  'Content-Type': 'application/json',
                },
              }
            );

            if (response.status === 200) {
              const { av_value } = response.data;
              rewardAmount = (percent / 100) * av_value;
              logger.info(
                `Calculated Reward Amount (Percentage) for UnitId ${farvisionUnitId}: ${rewardAmount}`
              );
            } else {
              const errorMsg = `Percentage calculation failed for UnitId: ${farvisionUnitId}. Reason: ${response.data?.message || 'Unknown error'}`;
              logger.error(errorMsg);
              rewardAmount = 0;
              failureMessages.push(errorMsg);
              FailureCount++;
            }
          } catch (error) {
            console.error(error);
            const errorMsg = `Error calling calculatePercentage API for UnitId: ${farvisionUnitId}: ${error.message}`;
            logger.error(errorMsg);
            rewardAmount = 0;
            failureMessages.push(errorMsg);
            FailureCount++;
          }
        } else {
          logger.info(
            `Reward Type is Amount for UnitId ${farvisionUnitId}. Amount: ${rewardData.reward_amount}`
          );
          rewardAmount = rewardData.reward_amount;
        }

        const rewardType = rewardData.type;

        // Check if the record already exists in points_history
        const existingRecord = await pool
          .request()
          .input('lead_allotment_relation_id', leadAllotmentsRowId)
          .input('type', sql.VarChar, 'credit')
          .input('reward_type', sql.VarChar, rewardType).query(`
						SELECT 1 
						FROM points_history 
						WHERE lead_allotment_relation_id = @lead_allotment_relation_id
							AND [type] = @type
							AND reward_type = @reward_type
					`);

        if (existingRecord.recordset.length > 0) {
          const msg = `Record already exists for leadAllotmentId: ${leadAllotmentsRowId}. Skipping insertion Updated in lead_allotments table.`;
          await pool
            .request()
            .input('allotmentId', sql.Int, agreement.id)
            .input('AgreementNo', sql.VarChar, agreement.data.AgreementNo).query(`
						UPDATE lead_allotments
						SET is_reward_added = 1, agreement_id = @AgreementNo
						WHERE id = @allotmentId
					`);
          logger.info(msg);
          await addrnlNotificationInTable(
            `Already exists in Point History for UnitId: ${farvisionUnitId}`,
            'CronJob',
            'Failed',
            400
          );
          failureMessages.push(`Duplicate point history for UnitId: ${farvisionUnitId}`);
          // FailureCount++;
          continue; // Skip to the next agreement
        }

        // Insert into points_history
        const pointsHistoryQueryResult = await pool
          .request()
          .input('user_id', rnl_user_id)
          .input('lead_allotment_relation_id', leadAllotmentsRowId)
          .input('points', rewardAmount) // Assuming points can be fractional
          .input('type', 'credit')
          .input('reward_type', rewardType)
          .input('transaction_date', new Date())
          .input('status', 'approved').query(`
						INSERT INTO points_history 
						(user_id, lead_allotment_relation_id, points, [type], reward_type, transaction_date, [status])
						VALUES
						(@user_id, @lead_allotment_relation_id, @points, @type, @reward_type, @transaction_date, @status)
					`);

        console.log(
          `Record inserted successfully into points_history for leadAllotmentId: ${leadAllotmentsRowId}, Points: ${rewardAmount}`
        );

        logger.info(
          `Record inserted successfully into points_history for leadAllotmentId: ${leadAllotmentsRowId}, Points: ${rewardAmount}`
        );

        if (pointsHistoryQueryResult.rowsAffected[0] > 0) {
          // Update lead_allotments to mark reward as added
          const updateLeadAllotment = await pool
            .request()
            .input('allotmentId', sql.Int, agreement.id).query(`
							UPDATE lead_allotments
							SET is_reward_added = 1
							WHERE id = @allotmentId
						`);

          if (updateLeadAllotment.rowsAffected > 0) {
            logger.info(`Updated is_reward_added for allotmentId: ${agreement.id}`);
            //send whatsApp Message Here ----->>>
            try {
              // console.log("Sending WhatsApp Message...");

              // Fetch customer details
              let getDataForWhatsAppMessage = await pool
                .request()
                .input('id', rnl_user_id || '')
                .query(`SELECT name, mobile, email FROM [customers] WHERE id = @id`);

              // Fetch lead name for referral
              let getLeadNameForWhatsApp = await pool
                .request()
                .input('allotmentID', sql.Int, agreement.id) // Match parameter name in the query
                .query(`
									SELECT leads.name 
									FROM [lead_allotments]
									LEFT JOIN [leads]
									ON lead_allotments.rnl_lead_id = leads.id
									WHERE lead_allotments.id = @allotmentID
								`);

              // Handle potential missing data
              let referral_name = 'Not Available'; // Default fallback
              if (getLeadNameForWhatsApp.recordset.length > 0) {
                referral_name = getLeadNameForWhatsApp.recordset[0]?.name || 'Not Available';
              }

              // Ensure customer data is available
              if (getDataForWhatsAppMessage.recordset.length === 0) {
                console.error('Customer data not found for the provided ID.');
                return;
              }

              const name = getDataForWhatsAppMessage.recordset[0]?.name || 'Unknown';
              const mobile = getDataForWhatsAppMessage.recordset[0]?.mobile || 'Unknown';
              const email = getDataForWhatsAppMessage.recordset[0]?.email || 'Unknown';
              const points = rewardAmount;

              // Prepare the message body
              const body = { name, mobile, points, referral_name };

              // Log the data for debugging
              // console.log("name:", name);
              // console.log("mobile:", mobile);
              // console.log("points:", points);
              // console.log("referral_name:", referral_name);

              // Send the WhatsApp message
              rnlAgreementDonePointsCreditWhatsAppMessage(body);

              rnlAgreementDonePointsCreditEmail({
                name,
                destination: email,
                points,
                referral_name,
              });
              // console.log("WhatsApp message sent successfully!");
            } catch (error) {
              console.error('Error during WhatsApp message sending:', error.message);
            }
          }

          successCount++;
        } else {
          const errorMsg = `Failed to insert record into points_history for leadAllotmentId: ${leadAllotmentsRowId} `;
          logger.error(errorMsg);
          failureMessages.push(errorMsg);
          FailureCount++;
        }
      } catch (error) {
        console.error(error);
        const errorMsg = `Error processing agreement for UnitId: ${error.message} `;
        logger.error(errorMsg);
        failureMessages.push(errorMsg);
        FailureCount++;
      }
    }

    const notInFarvision = agreements.length;
    // await addrnlNotificationInTable(
    //   `Successfully processed ${successCount} agreements, ${notInFarvision} not found in Farvision, and failure count is ${FailureCount}.`,
    //   'CronJob',
    //   'Success',
    //   200
    // );

    logger.info(
      `Processing completed.SuccessCount: ${successCount}, NotInFarvision: ${notInFarvision}, FailureCount: ${FailureCount} `
    );
  } catch (error) {
    console.error(error);
    logger.error(`Error executing bulk lead status processing: ${error.message} `);
    await addrnlNotificationInTable(
      `Error executing bulk lead status processing: ${error.message} `,
      'CronJob',
      'Failed',
      500
    );
  }
};

export const verifyAgreementDoneFromFarvision = async (allotmentId = null) => {
  const pool = await connectToDatabase();
  console.log('verifyAgreementDoneFromFarvision called');

  // let successCount = 0;
  // let FailureCount = 0;
  // let failureMessages = [];

  try {
    let salesAppLeadIdCondition = '';
    if (allotmentId) {
      // console.log('allotmentId', allotmentId);
      salesAppLeadIdCondition = `AND [allotmentId] = '${allotmentId}'`;
    }

    const query = `
			SELECT la.[id],
				[rnl_lead_id],
				[rnl_user_id],
				la.[sales_app_lead_id],
				[farvisionUnitId],
				[farvisionBuId],
				[allotmentId],
				la.[booking_id],
				la.[agreement_id],
				[is_reward_added],
        [lead_allotment_relation_id],
        [allotment_date],
        c.[PAN]
			FROM [lead_allotments] la
			LEFT JOIN points_history ph ON ph.lead_allotment_relation_id = la.id
      LEFT JOIN leads l ON l.id = la.rnl_lead_id
      LEFT JOIN customers c ON c.customer_id = la.rnl_user_id
			WHERE la.[status] = 'Agreement Done'
			AND (is_reward_added = 0 OR is_reward_added IS NULL)
			AND la.[booking_id] IS NOT NULL
			AND la.[booking_id] <> 0
			AND lead_allotment_relation_id IS NULL
      AND LOWER(l.leadRelationship) <> LOWER('Self')
      AND lead_type = 'R&L'
			${salesAppLeadIdCondition};
		`;

    const result1 = await pool.request().query(query);
    const records = result1.recordset;
    console.log('allotment records', records);

    logger.info(`Data WE Got To Process: ${JSON.stringify(records, null, 2)}`);

    // const agreementsToProcess = [];
    // const agreements = [];

    for (const record of records) {
      console.log('verifyAgreementDoneFromFarvision record', record);

      if (
        record.booking_id == 0 ||
        record.booking_id == null ||
        record.booking_id == undefined ||
        record.booking_id == ''
      ) {
        console.log('Booking Id not found!');
        throw new Error('Booking Id not found!');
      }
      const unitId = record?.farvisionUnitId;
      const customerId = record?.rnl_user_id;

      const blacklistCheck = await checkRewardBlacklist({
        pool,
        customerId,
        rewardType: 'lead_agreement_done',
        unitId,
      });

      if (!blacklistCheck.success) {
        return blacklistCheck;
      }

      if (blacklistCheck?.isBlacklisted) {
        logger.error(`Customer ${customerId} is blacklisted for reward_type: unit_bonus`);

        await logGlobalEvent({
          application: 'RNL',
          event_type: 'BLACKLIST_BLOCK',
          entity_type: 'customers',
          entity_id: customerId,
          action: 'Blocked due to blacklist',
          request_data: { rewardType: 'lead_agreement_done', customerId },
          status_code: 403,
          severity: 'WARN',
          source: 'SERVICE',
        });

        return {
          success: false,
          message: `Customer ${customerId} is blacklisted for reward_type: lead_agreement_done`,
        };
      }

      const vjdLivePool = await connectToLiveDatabase();

      const bookingDocumentNoQuery = await vjdLivePool
        .request()
        .input('bookingId', sql.Int, record.booking_id)
        .query(`select DocumentNo from CRM.Booking where id = @bookingId`);

      const bookingDocumentNo = bookingDocumentNoQuery?.recordset[0]?.DocumentNo;
      console.log('bookingDocumentNo', bookingDocumentNo);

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

      const agreementNo = agreementIdQuery?.data?.findData[0]?.id;
      if (!agreementNo) {
        throw new Error('Agreement No not found!');
      }
      console.log('agreementNo', agreementNo);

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
      console.log('agreementDate', agreementDate);

      console.log('record', record);
      if (!agreementDate) {
        console.log('Agreement Date not found!');
        throw new Error('Agreement Date not found!');
      }

      if (!record.allotment_date) {
        console.log('Allotment Date not found!');
        throw new Error('Allotment Date not found!');
      }

      if (
        (agreementDate &&
          agreementDate !== null &&
          agreementDate !== '' &&
          record.allotment_date) ||
        (process.env.NODE_ENV === 'development' &&
          process.env.DB_DATABASE === 'RefferalAndLoyaltyNewOne')
      ) {
        let creditSlabPoints;
        if (new Date(record.allotment_date) > new Date('2025-07-01')) {
          console.log('Using New Credit Points Slab for Agreement Jun25');
          creditSlabPoints = await NewcCreditPointsBySlabForAgreementJun25(record.rnl_user_id);
        } else {
          console.log('Using Old Credit Points Slab for Agreement');
          creditSlabPoints = await creditPointsBySlabForAgreement(record.rnl_user_id);
        }

        // Function to get total redeemable balance with mock req
        const req = {
          query: {
            project_id: record.farvisionBuId,
            user_id: record.rnl_user_id,
          }, // Simulating req.query parameters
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
        await getFinalRedeemableBalance(req, res);

        if (creditSlabPoints?.success && res.jsonData?.finalRedeemableBalance > 0) {
          //send whatsApp Message Here ----->>>
          try {
            // console.log("Sending WhatsApp Message...");

            // Fetch customer details
            let getDataForWhatsAppMessage = await pool
              .request()
              .input('id', record.rnl_user_id || '')
              .query(`SELECT name, mobile, email FROM [customers] WHERE id = @id`);

            // Fetch lead name for referral
            let getLeadNameForWhatsApp = await pool
              .request()
              .input('lead_allotments_id', sql.Int, record.id).query(`
									SELECT leads.name 
									FROM [lead_allotments]
									LEFT JOIN [leads]
									ON lead_allotments.rnl_lead_id = leads.id
									WHERE lead_allotments.id = @lead_allotments_id
								`);

            // Handle potential missing data
            let referral_name = 'Not Available'; // Default fallback
            if (getLeadNameForWhatsApp.recordset.length > 0) {
              referral_name = getLeadNameForWhatsApp.recordset[0]?.name || 'Not Available';
            }

            // Ensure customer data is available
            if (getDataForWhatsAppMessage.recordset.length === 0) {
              console.error('Customer data not found for the provided ID.');
              return;
            }

            const name = getDataForWhatsAppMessage.recordset[0]?.name || 'Unknown';
            const mobile = getDataForWhatsAppMessage.recordset[0]?.mobile || 'Unknown';
            const email = getDataForWhatsAppMessage.recordset[0]?.email || 'Unknown';
            const points = formatIndianNumber(res.jsonData?.finalRedeemableBalance);

            // Prepare the message body
            const body = { name, mobile, points, referral_name };

            // Log the data for debugging
            // console.log("name:", name);
            // console.log("mobile:", mobile);
            // console.log("points:", points);
            // console.log("referral_name:", referral_name);

            // Send the WhatsApp message
            rnlAgreementDonePointsCreditWhatsAppMessage(body);

            rnlAgreementDonePointsCreditEmail({
              name,
              destination: email,
              points,
              referral_name,
            });
            // console.log("WhatsApp message sent successfully!");
          } catch (error) {
            console.error('Error during WhatsApp message sending:', error.message);
          }
        }
      }
    }
  } catch (error) {
    if (error.response) {
      console.error('Error in verifyAgreementDoneFromFarvision: ', error.response);
    } else if (error.data) {
      console.error('Error in verifyAgreementDoneFromFarvision: ', error.data);
    } else {
      console.error('Error in verifyAgreementDoneFromFarvision: ', error);
    }
    logger.error(`Error executing bulk lead status processing: ${error.message} `);
    await addrnlNotificationInTable(
      `Error executing bulk lead status processing: ${error.message} `,
      'CronJob',
      'Failed',
      500
    );
  }
};

export const updateAgreementDateFromFarvision = async (allotmentId = null) => {
  const pool = await connectToDatabase();
  console.log('updateAgreementDateFromFarvision called');

  try {
    let allotmentIdCondition = '';
    if (allotmentId) {
      // console.log('allotmentId', allotmentId);
      allotmentIdCondition = `AND [allotmentId] = '${allotmentId}'`;
    }

    const query = `
			SELECT booking_id
			FROM [lead_allotments] la
			WHERE la.[status] = 'Agreement Done'
			AND la.[booking_id] IS NOT NULL
			AND la.[booking_id] <> 0
      AND la.[agreement_date] IS NULL
			${allotmentIdCondition};
		`;

    const result1 = await pool.request().query(query);
    const records = result1.recordset;

    for (const record of records) {
      console.log('updateAgreementDateFromFarvision record', record);

      if (
        record.booking_id == 0 ||
        record.booking_id == null ||
        record.booking_id == undefined ||
        record.booking_id == ''
      ) {
        console.log('Booking Id not found!');
        continue;
      }

      const vjdLivePool = await connectToLiveDatabase();

      const bookingDocumentNoQuery = await vjdLivePool
        .request()
        .input('bookingId', sql.Int, record.booking_id)
        .query(`select DocumentNo from CRM.Booking where id = @bookingId`);

      const bookingDocumentNo = bookingDocumentNoQuery?.recordset[0]?.DocumentNo;

      if (!bookingDocumentNo) {
        console.log('Booking Document No not found!');
        continue;
      }
      console.log('bookingDocumentNo', bookingDocumentNo);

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

      const agreementNo = agreementIdQuery?.data?.findData[0]?.id;
      if (!agreementNo) {
        console.log('Agreement No not found!');
        continue;
      }
      console.log('agreementNo', agreementNo);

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
      console.log('agreementDate', agreementDate);

      if (agreementDate) {
        await pool
          .request()
          .input('booking_id', sql.Int, record.booking_id)
          .input('agreement_date', sql.DateTime, new Date(agreementDate)).query(`
            UPDATE lead_allotments
            SET agreement_date = @agreement_date
            WHERE booking_id = @booking_id
          `);
        console.log('Agreement Date updated successfully');
      }
    }
  } catch (error) {
    if (error.response) {
      console.error('Error in verifyAgreementDoneFromFarvision: ', error.response);
    } else if (error.data) {
      console.error('Error in verifyAgreementDoneFromFarvision: ', error.data);
    } else {
      console.error('Error in verifyAgreementDoneFromFarvision: ', error);
    }
  }
};

// Schedule the cron job at 8 PM daily
cron.schedule('30 5 * * *', async () => {
  console.log('in updateAgreementDateFromFarvision cron --->');
  logger.info('Starting scheduled job for updateAgreementDateFromFarvision at 10 AM');
  // await updateAgreementDateFromFarvision();
});
