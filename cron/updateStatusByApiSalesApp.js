import connectToDatabase from '../db/dbConfig.js';
import cron from 'node-cron';
import winston from 'winston';
import axios from 'axios';
import https from 'https';
import {
  leadSiteVisitDoneWhatsAppMessage,
  leadTokenAllotmentWhatsAppMessage,
  // rnlAgreementDoneWhatsAppMessage,
  rnlLeadAllotmentDoneWhatsAppMessage,
} from '../apis/whatsAppApi.js';
import { getPronoun } from '../utils/relationship_pronoun.js';
import sql from 'mssql';
import {
  leadSiteVisitDoneEmail,
  leadTokenAllotmentEmail,
  // rnlAgreementDoneEmail,
  rnlLeadAllotmentDoneEmail,
} from '../services/emailService.js';
import { verifyAgreementDoneFromFarvision } from './verifyAgreementDoneAtFarvision.js';
import { validateRequiredFields } from '../utils/utils.js';
import { logGlobalEvent } from '../controllers/LogController/logController.js';

const httpsAgent = new https.Agent({
  rejectUnauthorized: false, // Disables SSL verification
});

let UpdatedLeadsCount = 0;
let UpdatedAllotement = 0;
let UpdatedTokencount = 0;

let insertedAllotementCount = 0;
let insertedTokenCount = 0;

const logger = winston.createLogger({
  level: 'info',
  format: winston.format.combine(
    winston.format.timestamp(),
    winston.format.printf(({ timestamp, level, message }) => `${timestamp} [${level}]: ${message}`)
  ),
  transports: [
    new winston.transports.File({
      filename: 'logs/successforstatusLog.log',
      level: 'info',
    }),
    new winston.transports.File({
      filename: 'logs/errorforstatusLog.log',
      level: 'error',
    }),
  ],
});

const processLeadStatus = async (pool, leadStatusFromSalesApp, sales_app_lead_id) => {
  const leadTableUpdateQuery = `
  UPDATE [leads]
  SET status = @leadStatusFromSalesApp
  WHERE sales_app_lead_id = @sales_app_lead_id
`;

  const updatedLead = await pool
    .request()
    .input('leadStatusFromSalesApp', leadStatusFromSalesApp)
    .input('sales_app_lead_id', sales_app_lead_id)
    .query(leadTableUpdateQuery);

  logger.info(`Updated lead status for Lead ID: ${updatedLead.id}`);
};

const sendSiteVisitDoneMessage = async (pool, salesAppLeadId) => {
  const getDataForWhatsAppMessage = await pool.request().input('salesAppLeadId', salesAppLeadId)
    .query(`
                  SELECT 
                      c.id AS customerId,
                      c.mobile AS customerMobile,
                      c.email AS customerEmail,
                      l.id AS leadId,
                      l.[name] as leadName,
                      l.mobile AS leadMobile,
                      l.location,
                      l.referred_projects,
                      l.[referred_by] as name,
                      l.leadRelationship
                  FROM 
                      [customers]  c
                  INNER JOIN 
                      [leads]  l
                  ON 
                      l.user_id = c.id
                  WHERE 
                      l.sales_app_lead_id =@salesAppLeadId
                  `);
  console.log('getDataForWhatsAppMessage', getDataForWhatsAppMessage.recordset);
  const name = getDataForWhatsAppMessage?.recordset[0].name || 'Not Available';
  const relationship = getDataForWhatsAppMessage?.recordset[0].leadRelationship || 'Not Available';
  const leadName = getDataForWhatsAppMessage?.recordset[0].leadName || 'Not Available';
  const mobile = getDataForWhatsAppMessage?.recordset[0].customerMobile || 'Not Available';
  const email = getDataForWhatsAppMessage?.recordset[0].customerEmail || 'Not Available';
  const object = getPronoun(relationship)?.object || 'Not Available';
  const possesive = getPronoun(relationship)?.possessive || 'Not Available';
  const location = getDataForWhatsAppMessage?.recordset[0].location || 'Not Available';
  const project = getDataForWhatsAppMessage?.recordset[0].referred_projects || 'Not Available';

  //name,  relationship, leadName, project, location , object, possesive, mobile
  const body = {
    name,
    relationship,
    leadName,
    project,
    location,
    object,
    possesive,
    mobile,
  };
  console.log('------------------>', body);
  if (relationship !== 'Self') {
    try {
      leadSiteVisitDoneWhatsAppMessage(body);

      leadSiteVisitDoneEmail({
        name,
        relationship,
        leadName,
        project,
        location,
        object,
        possesive,
        destination: email,
      });
      console.log('leadSiteVisitDoneWhatsAppMessage message sent Done');
    } catch (error) {
      console.log(`Error sending message leadSiteVisitDoneWhatsAppMessage: ${error}`);
    }
  }
};

const allotmentPaymentPendingMessage = async (pool, sales_app_lead_id, projectName) => {
  try {
    if (
      !validateRequiredFields(
        { pool, sales_app_lead_id, projectName },
        ['pool', 'sales_app_lead_id', 'projectName'],
        '',
        'allotmentPaymentPendingMessage',
        logger
      )
    ) {
      return;
    }

    const startTime = Date.now();

    let getDataForWhatsAppMessage = await pool
      .request()
      .input('sales_app_lead_id', sales_app_lead_id || '').query(`
                                      SELECT 
                                          c.name,
                                          c.mobile,
                                           c.email
                                      FROM [lead_allotments] AS la
                                      INNER JOIN [customers] AS c
                                          ON la.rnl_user_id = c.id
                                      WHERE la.sales_app_lead_id = @sales_app_lead_id
                                  `);

    let getrelationShip = await pool.request().input('sales_app_lead_id', sales_app_lead_id).query(`
                                  SELECT  [id]
                                      ,[name]
                                      ,[leadRelationship]
                                  FROM [leads] where sales_app_lead_id=@sales_app_lead_id `);

    // send WhatsApp Message Here  ----->>>
    const name = getDataForWhatsAppMessage?.recordset[0]?.name;
    const mobile = getDataForWhatsAppMessage?.recordset[0]?.mobile;
    const email = getDataForWhatsAppMessage?.recordset[0]?.email;
    const project = projectName;
    const relationShip = getrelationShip?.recordset[0]?.leadRelationship;
    const referralName = getrelationShip?.recordset[0]?.name;
    const leadId = getrelationShip?.recordset[0]?.id;
    const body = {
      name,
      relationShip,
      referralName,
      project,
      mobile,
    };
    //name, relationShip, referralName  ,project , mobile

    if (
      !validateRequiredFields(
        body,
        ['name', 'relationShip', 'referralName', 'project'],
        `sales_app_lead_id: ${sales_app_lead_id}`,
        'allotmentPaymentPendingMessage',
        logger
      )
    ) {
      return;
    }

    if (relationShip !== 'Self') {
      try {
        // email
        if (
          !validateRequiredFields(
            { email },
            ['email'],
            `sales_app_lead_id: ${sales_app_lead_id}`,
            'allotmentPaymentPendingMessage',
            logger
          )
        ) {
          return;
        } else {
          rnlLeadAllotmentDoneEmail({
            name,
            relationShip,
            referralName,
            project,
            destination: email,
            leadId,
          });
        }

        // whatsApp
        if (
          !validateRequiredFields(
            { mobile },
            ['mobile'],
            `sales_app_lead_id: ${sales_app_lead_id}`,
            'allotmentPaymentPendingMessage',
            logger
          )
        ) {
          return;
        } else {
          const response = await rnlLeadAllotmentDoneWhatsAppMessage(body);

          if (response?.success) {
            console.log('✅ Lead Allotment Payment Pending WhatsApp message sent successfully');

            // Log success
            const loggerSuccessBody = {
              application: 'whatsAppService',
              correlation_id: null,
              event_type: 'WHATSAPP_NOTIFICATION',
              entity_type: 'leads',
              entity_id: leadId || null,
              action: 'SEND_WHATSAPP',
              request_data: JSON.stringify(body),
              response_data: JSON.stringify(response),
              status_code: 200,
              duration_ms: Date.now() - startTime,
              remarks: 'Lead Allotment Payment Pending WhatsApp message sent successfully',
              severity: 'INFO',
              changed_by: 'system',
            };
            await logGlobalEvent(loggerSuccessBody);
          } else {
            console.log('❌ Lead Allotment Payment Pending WhatsApp message failed to send');

            // Log failure
            const loggerFailedBody = {
              application: 'whatsAppService',
              correlation_id: null,
              event_type: 'WHATSAPP_NOTIFICATION',
              entity_type: 'leads',
              entity_id: leadId || null,
              action: 'SEND_WHATSAPP',
              request_data: JSON.stringify(body),
              response_data: JSON.stringify(response) || null,
              status_code: 500,
              duration_ms: Date.now() - startTime,
              error_message: response?.message || 'Unknown error',
              remarks: 'Lead Allotment Payment Pending WhatsApp message failed',
              severity: 'ERROR',
              changed_by: 'system',
            };
            await logGlobalEvent(loggerFailedBody);
          }
        }
      } catch (error) {
        console.error(
          'Error sending WhatsApp message for Lead Allotment  Payment Pending:',
          error.message
        );
      }
    } else {
      console.log(
        `Skipping message for sales_app_lead_id : ${sales_app_lead_id} because relationShip is not Self`
      );
    }
  } catch (error) {
    console.error(
      `Error in allotmentPaymentPendingMessage | Lead ID: ${sales_app_lead_id} | ${error.message}`
    );
  }
};

// const allotmentAgreementDoneMessage = async (pool) => {
//   const agreementDoneWhatsAppMessage = await pool
//     .request()
//     .input('farvisionUnitId', farvisionUnitId).query(`
//                           SELECT
//                     la.[id] AS LeadAllotmentID,
//                     la.[rnl_lead_id],
//                     la.unitNo,
//                     la.wingName,
//                     la.projectName,
//                     la.farvisionBuId,
//                     la.farvisionUnitId,
//                     l.[id] AS LeadID,
//                     l.[name] AS LeadName,
//                     l.[mobile],
//                     l.[email],
//                     l.[referred_by],
//                     l.[lead_name_asper_pan],
//                     l.[leadRelationship],
//                     c.[id] AS customerId,
//                     c.[mobile] AS customerMobile,
//                     c.[email] AS customerEmail
//                 FROM
//                     [lead_allotments] la
//                 INNER JOIN
//                     [leads] l
//                 ON
//                     la.[rnl_lead_id] = l.[id]
//                 INNER JOIN
//                     [customers] c
//                 ON
//                     l.[referred_by] = c.[id]
//                 WHERE
//                     la.farvisionUnitId = @farvisionUnitId;
//                         `);

//   // points,
//   // project, wing , unit ,relationship, pronoun,mobile, name, referral_name,

//   const project = agreementDoneWhatsAppMessage?.recordset[0].projectName;
//   const wing = agreementDoneWhatsAppMessage?.recordset[0].wingName;
//   const unit = agreementDoneWhatsAppMessage?.recordset[0].unitNo;
//   const relationship =
//     agreementDoneWhatsAppMessage?.recordset[0].leadRelationship;
//   const mobile = agreementDoneWhatsAppMessage?.recordset[0].mobile;
//   const email = agreementDoneWhatsAppMessage?.recordset[0].customerEmail;
//   const name = agreementDoneWhatsAppMessage?.recordset[0].referred_by;
//   const referral_name = agreementDoneWhatsAppMessage?.recordset[0].LeadName;
//   const buid = agreementDoneWhatsAppMessage?.recordset[0].farvisionBuId;
//   const farvisionUnitId =
//     agreementDoneWhatsAppMessage?.recordset[0].farvisionUnitId;
//   const points = await getRewardAmountforAgreementDone(farvisionUnitId, buid);

//   const pronoun = getPronoun(relationship).possessive;
//   const body = {
//     mobile,
//     name,
//     referral_name,
//     project,
//     wing,
//     unit,
//     points,
//     relationship,
//     pronoun,
//   };
//   if (relationship !== 'Self') {
//     try {
//       // rnlAgreementDoneWhatsAppMessage(body);

//       // rnlAgreementDoneEmail({ destination: email, name, referral_name, project, wing, unit, points, relationship, pronoun })
//       console.log('message sent for rnlAgreementDoneWhatsAppMessage');
//     } catch (error) {
//       console.log(`Error Ending Message to the Lead: ${error}`);
//     }
//   }
// };

export const updateLeadStatusByCron = async (sales_app_lead_id = null) => {
  console.log('in updateLeadStatusByCron');
  const pool = await connectToDatabase();

  try {
    let salesAppLeadIdCondition = '';
    if (sales_app_lead_id) {
      salesAppLeadIdCondition = `AND [sales_app_lead_id] = '${sales_app_lead_id}'`;
    }

    const leadsQuery = `
      SELECT * FROM [leads] 
      WHERE sales_app_lead_id IS NOT NULL
      ${salesAppLeadIdCondition};
    `;
    const result = await pool.request().query(leadsQuery);
    const leads = result.recordset;

    logger.info(`Fetched ${leads.length} leads from the database.`);

    for (let lead of leads) {
      const sales_app_lead_id = lead.sales_app_lead_id;
      if (!sales_app_lead_id) {
        logger.warn(
          `Skipping lead with missing sales_app_lead_id. Lead ID: ${lead.id || 'unknown'}`
        );
        continue;
      }

      logger.info(`Processing lead ID: ${lead.id}, Status: ${lead.status}`);

      try {
        const apiUrl = `${process.env.UPDATE_LEAD_STATUS_SALESAPP_API}/${sales_app_lead_id}`;
        const response = await axios.get(apiUrl, { httpsAgent });

        if (!response.data) {
          logger.error(`Invalid API response for Lead ID: ${lead.id}`);
          continue;
        }

        logger.info(`${JSON.stringify(response.data, null, 2)}`);
        // console.log('response', response.data.data);

        const leadStatusFromSalesApp = response.data.data.leadStatus;
        const allotmentStatusArray = Array.isArray(response.data.data.allotmentStatus)
          ? response.data.data.allotmentStatus
          : [];
        const lead_type = allotmentStatusArray[0]?.leadType;
        const tokenStatusArray = Array.isArray(response.data.data.tokenStatus)
          ? response.data.data.tokenStatus
          : [];

        // Update Lead Status
        logger.info('----------------> Processing Lead Status');
        if (
          leadStatusFromSalesApp &&
          leadStatusFromSalesApp !== 'Lead Status not available' &&
          leadStatusFromSalesApp !== lead.status
        ) {
          UpdatedLeadsCount++;
          await processLeadStatus(pool, leadStatusFromSalesApp, sales_app_lead_id);
          if (leadStatusFromSalesApp?.toLowerCase() === 'site visit done') {
            sendSiteVisitDoneMessage(pool, sales_app_lead_id);
          }
        } else {
          logger.info(`Skipping Already Correct status for Lead ID: ${lead.id}`);
        }

        // Update Allotment Status
        logger.info('----------------> Processing Allotment Status');
        for (const allotment of allotmentStatusArray) {
          const {
            allotmentPaymentId: allotmentIdFromSalesApp,
            status: allotmentStatusFromSalesApp,
            unitCost = {},
            unitNo,
            wingName,
            projectName,
            farvisionUnitId,
            bookingId,
            allotmentDate,
            agreement_date,
          } = allotment;
          const { bsp, sdr, gst, total } = unitCost;

          const getQueryToAllotmentTable = `
            SELECT status, booking_id FROM [lead_allotments]
            WHERE allotmentId = @allotmentIdFromSalesApp
          `;
          const responseForAllotment = await pool
            .request()
            .input('allotmentIdFromSalesApp', allotmentIdFromSalesApp)
            .query(getQueryToAllotmentTable);

          console.log('responseForAllotment', responseForAllotment.recordset);

          if (responseForAllotment.recordset.length > 0) {
            const existingAllotment = responseForAllotment.recordset[0];
            if (
              allotmentIdFromSalesApp &&
              (existingAllotment.status !== allotmentStatusFromSalesApp ||
                parseInt(existingAllotment.booking_id) !== parseInt(bookingId) ||
                existingAllotment.allotmentDate !== allotmentDate ||
                existingAllotment.agreement_date !== agreement_date)
            ) {
              UpdatedAllotement++;
              // const currentDate = new Date().toISOString().split('T')[0]; // Format as YYYY-MM-DD
              const updateQuery = `
                UPDATE [lead_allotments]
                SET bsp = @bsp, sdr = @sdr, gst = @gst, total = @total,
                    status = @status, unitNo = @unitNo, wingName = @wingName,
                    projectName = @projectName, farvisionUnitId = @farvisionUnitId,
                    booking_id = @bookingId, date_modified = GETDATE(),
                    agreement_date = @agreementDate, allotment_date = @allotmentDate, lead_type= @lead_type
                WHERE allotmentId = @allotmentId
              `;

              await pool
                .request()
                .input('bsp', bsp || null)
                .input('sdr', sdr || null)
                .input('gst', gst || null)
                .input('total', total || null)
                .input('status', allotmentStatusFromSalesApp)
                .input('unitNo', unitNo || null)
                .input('wingName', wingName || null)
                .input('projectName', projectName || null)
                .input('farvisionUnitId', farvisionUnitId || null)
                .input('allotmentId', allotmentIdFromSalesApp)
                .input('bookingId', bookingId)
                .input('agreementDate', agreement_date) // Add the current date here
                .input('allotmentDate', allotmentDate || null) // Add allotment date if available
                .input('lead_type', lead_type || null) // Add allotment date if available
                .query(updateQuery);

              logger.info(`Updated allotment ID: ${allotmentIdFromSalesApp} with agreement date`);

              if (
                allotmentStatusFromSalesApp?.toLowerCase() === 'allotment payment pending' ||
                allotmentStatusFromSalesApp?.toLowerCase() === 'payment pending'
              ) {
                allotmentPaymentPendingMessage(pool, sales_app_lead_id, projectName);
              }
              if (
                (allotmentStatusFromSalesApp?.toLowerCase() === 'allotment agreement done' ||
                  allotmentStatusFromSalesApp?.toLowerCase() === 'agreement done') &&
                bookingId &&
                bookingId !== '0' &&
                bookingId !== 'null' &&
                lead_type == 'R&L'
              ) {
                await verifyAgreementDoneFromFarvision(allotmentIdFromSalesApp);
              } else {
                logger.info(`Nothing to Update: ${allotmentIdFromSalesApp}`);
              }
            }
          } else {
            insertedAllotementCount++;
            const insertQuery = `
              INSERT INTO [lead_allotments] (
                [rnl_lead_id], [sales_app_lead_id], [rnl_user_id], allotmentId, bsp, sdr, gst, total, status, unitNo, wingName,
                projectName, farvisionUnitId, date_created, date_modified, booking_id, is_reward_added, agreement_date, allotment_date, lead_type
              ) VALUES (
                @rnl_lead_id, @sales_app_lead_id, @rnl_user_id, @allotmentId, @bsp, @sdr, @gst, @total, @status, @unitNo, @wingName,
                @projectName, @farvisionUnitId, GETDATE(), GETDATE(), @booking_id, @is_reward_added, @agreementDate, @allotmentDate, @lead_type
              )
            `;
            await pool
              .request()
              .input('rnl_lead_id', lead.id)
              .input('sales_app_lead_id', sales_app_lead_id)
              .input('rnl_user_id', lead.user_id)
              .input('allotmentId', allotmentIdFromSalesApp)
              .input('bsp', bsp || null)
              .input('sdr', sdr || null)
              .input('gst', gst || null)
              .input('total', total || null)
              .input('status', allotmentStatusFromSalesApp)
              .input('unitNo', unitNo || null)
              .input('wingName', wingName || null)
              .input('projectName', projectName || null)
              .input('farvisionUnitId', farvisionUnitId || null)
              .input('booking_id', bookingId)
              .input('is_reward_added', sql.Bit, 0)
              .input('agreementDate', agreement_date || null)
              .input('allotmentDate', allotmentDate || null)
              .input('lead_type', lead_type || null)
              .query(insertQuery);

            logger.info(`Inserted new allotment ID: ${allotmentIdFromSalesApp}`);

            if (
              allotmentStatusFromSalesApp?.toLowerCase() === 'allotment payment pending' ||
              allotmentStatusFromSalesApp?.toLowerCase() === 'payment pending'
            ) {
              // Handle WhatsApp message for payment pending
            }

            if (
              (allotmentStatusFromSalesApp?.toLowerCase() === 'allotment agreement done' ||
                allotmentStatusFromSalesApp?.toLowerCase() === 'agreement done') &&
              bookingId &&
              bookingId !== '0' &&
              bookingId !== 'null' &&
              lead_type == 'R&L'
            ) {
              await verifyAgreementDoneFromFarvision(allotmentIdFromSalesApp);
            }
          }
        }

        // Update Token Status
        logger.info('----------------> Processing Token Status');
        for (const token of tokenStatusArray) {
          const paymentId = token.paymentId;
          const status = token.status;

          const getQueryToTokenTable = `
            SELECT * FROM [lead_tokens]
            WHERE token_id = @paymentId
          `;
          const responseForToken = await pool
            .request()
            .input('paymentId', paymentId)
            .query(getQueryToTokenTable);

          if (responseForToken.recordset.length > 0) {
            const existingToken = responseForToken.recordset[0];
            if (existingToken.token_status !== status) {
              UpdatedTokencount++;
              const updateQuery = `
                UPDATE [lead_tokens]
                SET token_status = @status, date_modified = GETDATE()
                WHERE token_id = @paymentId
              `;
              await pool
                .request()
                .input('status', status)
                .input('paymentId', paymentId)
                .query(updateQuery);

              if (
                status?.toLowerCase() === 'pending' ||
                status?.toLowerCase() === 'token pending'
              ) {
                const getDataForWhatsAppMessage = await pool
                  .request()
                  .input('salesAppLeadId', sales_app_lead_id).query(`
                    SELECT 
                        leads.[id] AS LeadID,
                        leads.[user_id],
                        leads.[name] AS LeadName,
                        leads.[mobile],
                        leads.[referred_by],
                        leads.[referred_projects],
                        leads.[leadRelationship],
                        customers.[id] AS CustomerID,
                        customers.[name] AS CustomerName,
                        customers.[mobile] AS CustomerMobile,
                        customers.[email] AS CustomerEmail
                    FROM 
                        [leads]
                    INNER JOIN 
                        [customers] AS customers
                    ON 
                        leads.[user_id] = customers.[id]
                    WHERE 
                        leads.[sales_app_lead_id] = @salesAppLeadId
                  `);

                const name = getDataForWhatsAppMessage.recordset[0].CustomerName;
                const mobile = getDataForWhatsAppMessage.recordset[0].CustomerMobile;
                const email = getDataForWhatsAppMessage.recordset[0].CustomerEmail;
                const leadName = getDataForWhatsAppMessage.recordset[0].LeadName;
                const project = getDataForWhatsAppMessage.recordset[0].referred_projects;
                const relationship = getDataForWhatsAppMessage.recordset[0].leadRelationship;

                const body = {
                  name,
                  relationship,
                  leadName,
                  project,
                  mobile,
                  email,
                };

                if (relationship !== 'Self') {
                  try {
                    leadTokenAllotmentWhatsAppMessage(body);
                    leadTokenAllotmentEmail({
                      name,
                      relationship,
                      leadName,
                      project,
                      destination: email,
                    });
                  } catch (error) {
                    console.log(`Error sending leadToken Allotment WhatsAppMessage: ${error}`);
                  }
                }
              }

              logger.info(`Updated token ID: ${paymentId}`);
            }
          } else {
            insertedTokenCount++;
            const insertQuery = `
              INSERT INTO [lead_tokens] (
                sales_app_lead_id, token_id, token_status, date_created, date_modified
              ) VALUES (
                @sales_app_lead_id, @paymentId, @status, GETDATE(), GETDATE()
              )
            `;
            await pool
              .request()
              .input('sales_app_lead_id', sales_app_lead_id)
              .input('paymentId', paymentId)
              .input('status', status)
              .query(insertQuery);

            if (status?.toLowerCase() === 'pending' || status?.toLowerCase() === 'token pending') {
              const getDataForWhatsAppMessage = await pool
                .request()
                .input('salesAppLeadId', sales_app_lead_id).query(`
                  SELECT 
                      leads.[id] AS LeadID,
                      leads.[user_id],
                      leads.[name] AS LeadName,
                      leads.[mobile],
                      leads.[referred_by],
                      leads.[referred_projects],
                      leads.[leadRelationship],
                      customers.[id] AS CustomerID,
                      customers.[name] AS CustomerName,
                      customers.[mobile] AS CustomerMobile,
                      customers.[email] AS CustomerEmail
                  FROM 
                      [leads]
                  INNER JOIN 
                      [customers] AS customers
                  ON 
                      leads.[user_id] = customers.[id]
                  WHERE 
                      leads.[sales_app_lead_id] = @salesAppLeadId
                `);

              const name = getDataForWhatsAppMessage.recordset[0].CustomerName;
              const mobile = getDataForWhatsAppMessage.recordset[0].CustomerMobile;
              const email = getDataForWhatsAppMessage.recordset[0].CustomerEmail;
              const leadName = getDataForWhatsAppMessage.recordset[0].LeadName;
              const project = getDataForWhatsAppMessage.recordset[0].referred_projects;
              const relationship = getDataForWhatsAppMessage.recordset[0].leadRelationship;

              const body = {
                name,
                relationship,
                leadName,
                project,
                mobile,
                email,
              };

              if (relationship !== 'Self') {
                try {
                  leadTokenAllotmentWhatsAppMessage(body);
                  leadTokenAllotmentEmail({
                    name,
                    relationship,
                    leadName,
                    project,
                    destination: email,
                  });
                } catch (error) {
                  console.log(`Error sending leadToken Allotment WhatsAppMessage: ${error}`);
                }
              }
            }

            logger.info(`Inserted new token ID: ${paymentId}`);
          }
        }
      } catch (error) {
        logger.error(`Error processing Lead ID: ${lead.id}, ${error.message}`);
      }
    }

    // await addrnlNotificationInTable(
    //   `Updated Leads Count: ${UpdatedLeadsCount}, \n
    //   Updated Allotement Count: ${UpdatedAllotement},\n
    //   Updated Token Count: ${UpdatedTokencount}, \n
    //   Inserted Allotement Count: ${insertedAllotementCount},\n
    //   Inserted Token Count: ${insertedTokenCount}`,
    //   'CronJob',
    //   'Success',
    //   200
    // );
    logger.info('Cron job summary successfully logged.');
  } catch (error) {
    logger.error(`Error updating lead statuses: ${error.message}`);
  }
};

// updateLeadStatusByCron();
// Uncomment to schedule the cron job
cron.schedule(
  '15 10 * * *',
  async () => {
    logger.info('Running scheduled job to update statuses.');
    await updateLeadStatusByCron();
  },
  {
    timezone: 'Asia/Kolkata', // Set the timezone to Asia/Kolkata
  }
);

export const getRewardAmountforAgreementDone = async (farvisionUnitId, buId) => {
  if (!farvisionUnitId || !buId) {
    throw new Error('Missing required parameters: farvisionUnitId or buId.');
  }

  try {
    const pool = await connectToDatabase();
    // Fetch inventory details
    const inventorySelectQuery = await pool
      .request()
      .input('farvisionUnitId', sql.Int, farvisionUnitId).query(`
        SELECT Level1, Level2, Level3, Level4, typology
        FROM inventory
        WHERE unitId = @farvisionUnitId
      `);

    const inventory = inventorySelectQuery?.recordset[0];
    if (!inventory) {
      throw new Error('No inventory data found for the provided unit ID.');
    }

    const { Level3, Level4, typology } = inventory;

    // Fetch buildingLevel from hierarchyLevelMapping
    const hlMappingSelectQuery = await pool.request().input('buId', sql.Int, buId).query(`
        SELECT BuildingLevel
        FROM hierarchylevelmapping
        WHERE BUId = @buId
      `);

    const buildingLevel = hlMappingSelectQuery?.recordset[0]?.BuildingLevel;
    if (!buildingLevel) {
      throw new Error('No hierarchy level mapping found for the provided BU ID.');
    }

    // Construct FinalConfigKey
    let FinalConfigKey;
    if (buildingLevel === 'Level3') {
      FinalConfigKey = typology
        ? `${buId}>>${Level3}>>${Level4}>>${typology}`
        : `${buId}>>${Level3}>>${Level4}>>${Level4}`;
    } else if (buildingLevel === 'Level4') {
      FinalConfigKey = typology
        ? `${buId}>>${Level4}>>${typology}>>${typology}`
        : `${buId}>>${Level4}>>${Level4}>>${Level4}`;
    } else {
      throw new Error('Invalid building level received.');
    }

    console.log('FinalConfigKey: ', FinalConfigKey);

    // Fetch reward configuration
    const rewardConfigSelectQuery = await pool
      .request()
      .input('FinalConfigKey', sql.NVarChar, FinalConfigKey).query(`
        SELECT reward_type, type, reward_percentage, reward_amount
        FROM reward_config
        WHERE config_key = @FinalConfigKey
          AND type = 'lead_agreement_done'
      `);

    const rewardConfig = rewardConfigSelectQuery?.recordset[0];
    if (!rewardConfig) {
      console.log('No reward configuration found for the provided config key.');
      return null; // Or return a default value
    }

    console.log('RewardConfig: ', rewardConfig);

    // Return the reward amount
    return rewardConfig.reward_amount || 0; // Default to 0 if no reward amount
  } catch (error) {
    console.error('Error in getRewardAmountforAgreementDone:', error.message);
    throw error; // Re-throw the error for the caller to handle
  }
};
