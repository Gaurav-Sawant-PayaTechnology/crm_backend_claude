import { fosCreditPointsBySlabForAgreement } from '../controllers/fosWalletController/fosWalletController';
import connectToFosDatabase from '../db/dbFOSConfig';
import connectToLiveDatabase from '../db/dbLiveConfig';
//import { addrnlNotificationInTable } from "../utils/cronResultAddInTable";

import axios from 'axios';
import sql from 'mssql';
import { verifyAgreementDoneFromFarvision } from './verifyAgreementDoneFromFarvision';
import { addfosNotificationInTable } from '../utils/addfosNotificationInTable';

export const fosUpdateLeadStatusByCron = async (sales_app_lead_id = null) => {
  const pool = await connectToFosDatabase();

  let updatedLeadCount = 0;
  let updatedAllotmentCount = 0;
  let insertedAllotmentCount = 0;

  try {
    let salesAppLeadIdCondition = '';
    if (sales_app_lead_id) {
      salesAppLeadIdCondition = `AND [sales_app_lead_id] = '${sales_app_lead_id}'`;
    }

    const result = await pool.request().query(`
      SELECT * FROM [fos_leads]
      WHERE sales_app_lead_id IS NOT NULL
      ${salesAppLeadIdCondition};
    `);
    const leads = result.recordset;

    for (let lead of leads) {
      const sales_app_lead_id = lead.sales_app_lead_id;
      const apiUrl = `${process.env.UPDATE_LEAD_STATUS_SALESAPP_API}/${sales_app_lead_id}`;

      try {
        const response = await axios.get(apiUrl);

        if (!response.data || !response.data.data) continue;

        const leadStatusFromSalesApp = response.data.data.leadStatus;
        const allotmentStatusArray = Array.isArray(response.data.data.allotmentStatus)
          ? response.data.data.allotmentStatus
          : [];

        // Update lead status if different
        if (
          leadStatusFromSalesApp &&
          leadStatusFromSalesApp !== 'Lead Status not available' &&
          leadStatusFromSalesApp !== lead.status
        ) {
          await pool
            .request()
            .input('status', leadStatusFromSalesApp)
            .input('sales_app_lead_id', sales_app_lead_id).query(`
              UPDATE [fos_leads]
              SET status = @status
              WHERE sales_app_lead_id = @sales_app_lead_id;
            `);
          updatedLeadCount++;
        }

        // Update allotment status
        for (const allotment of allotmentStatusArray) {
          const {
            allotmentPaymentId,
            status,
            unitCost = {},
            unitNo,
            wingName,
            projectName,
            farvisionUnitId,
            bookingId,
          } = allotment;
          const { bsp, sdr, gst, total } = unitCost;

          const checkResult = await pool
            .request()
            .input('allotmentId', allotmentPaymentId)
            .query(
              `SELECT status, booking_id FROM fos_lead_allotments WHERE allotmentId = @allotmentId`
            );

          if (checkResult.recordset.length > 0) {
            const existing = checkResult.recordset[0];
            if (existing.status !== status || existing.booking_id !== bookingId) {
              await pool
                .request()
                .input('status', status)
                .input('bsp', bsp || null)
                .input('sdr', sdr || null)
                .input('gst', gst || null)
                .input('total', total || null)
                .input('unitNo', unitNo || null)
                .input('wingName', wingName || null)
                .input('projectName', projectName || null)
                .input('farvisionUnitId', farvisionUnitId || null)
                .input('booking_id', bookingId || null)
                .input('allotmentId', allotmentPaymentId).query(`
                  UPDATE fos_lead_allotments
                  SET status = @status, bsp = @bsp, sdr = @sdr, gst = @gst, total = @total,
                      unitNo = @unitNo, wingName = @wingName, projectName = @projectName,
                      farvisionUnitId = @farvisionUnitId, booking_id = @booking_id,
                      date_modified = GETDATE()
                  WHERE allotmentId = @allotmentId;
                `);
              updatedAllotmentCount++;

              if (status?.toLowerCase() === 'agreement done') {
                await verifyAgreementDoneFromFarvision(allotmentPaymentId);
              }
            }
          } else {
            await pool
              .request()
              .input('fos_lead_id', lead.id)
              .input('sales_app_lead_id', sales_app_lead_id)
              .input('fos_id', lead.fos_id)
              .input('allotmentId', allotmentPaymentId)
              .input('bsp', bsp || null)
              .input('sdr', sdr || null)
              .input('gst', gst || null)
              .input('total', total || null)
              .input('status', status)
              .input('unitNo', unitNo || null)
              .input('wingName', wingName || null)
              .input('projectName', projectName || null)
              .input('farvisionUnitId', farvisionUnitId || null)
              .input('booking_id', bookingId || null)
              .input('is_reward_added', sql.Bit, 0).query(`
                INSERT INTO fos_lead_allotments (
                  fos_lead_id, sales_app_lead_id, fos_id, allotmentId,
                  bsp, sdr, gst, total, status, unitNo, wingName, projectName,
                  farvisionUnitId, date_created, date_modified, booking_id, is_reward_added
                ) VALUES (
                  @fos_lead_id, @sales_app_lead_id, @fos_id, @allotmentId,
                  @bsp, @sdr, @gst, @total, @status, @unitNo, @wingName, @projectName,
                  @farvisionUnitId, GETDATE(), GETDATE(), @booking_id, @is_reward_added
                );
              `);
            insertedAllotmentCount++;

            if (status?.toLowerCase() === 'agreement done') {
              await verifyAgreementDoneFromFarvision(allotmentPaymentId);
            }
          }
        }
      } catch (err) {
        console.error(
          `(fos) ❌ Failed to process sales_app_lead_id ${sales_app_lead_id}: ${err.message}`
        );
      }
    }

    await addfosNotificationInTable(
      `FOS Cron Summary: Updated Leads: ${updatedLeadCount}, Updated Allotments: ${updatedAllotmentCount}, Inserted Allotments: ${insertedAllotmentCount}`,
      'FOS-Cron',
      'Success',
      200
    );
  } catch (err) {
    console.error('(fos) ❌ Fatal error in updateFosLeadStatusByCron:', err.message);
    await addfosNotificationInTable(`FOS Cron Error: ${err.message}`, 'FOS-Cron', 'Failed', 500);
  }
};

export const fosVerifyAgreementDoneFromFarvision = async (allotmentId = null) => {
  const pool = await connectToFosDatabase();

  try {
    let salesAppLeadIdCondition = '';
    if (allotmentId) {
      console.log('(fos) allotmentId', allotmentId);
      salesAppLeadIdCondition = `AND [allotmentId] = '${allotmentId}'`;
    }

    const query = `
        SELECT la.[id],
          [fos_lead_id],
          [fos_id],
          [sales_app_lead_id],
          [farvisionUnitId],
          [farvisionBuId],
          [allotmentId],
          [booking_id],
          [agreement_id],
          [is_reward_added],
          [lead_allotment_relation_id]
        FROM [lead_allotments] la
        LEFT JOIN fos_points_history ph ON ph.lead_allotment_relation_id = la.id
        WHERE la.[status] = 'Agreement Done'
          AND (is_reward_added = 0 OR is_reward_added IS NULL)
          AND [booking_id] IS NOT NULL
          AND [booking_id] <> 0
          AND ph.lead_allotment_relation_id IS NULL
          ${salesAppLeadIdCondition};
      `;

    const result1 = await pool.request().query(query);
    const records = result1.recordset;

    for (const record of records) {
      console.log('(fos) verifyAgreementDoneFromFarvisionFOS record', record);

      if (!record.booking_id || record.booking_id === 0) {
        throw new Error('Booking Id not found!');
      }

      const vjdLivePool = await connectToLiveDatabase();
      const bookingDocumentNoQuery = await vjdLivePool
        .request()
        .input('bookingId', sql.Int, record.booking_id)
        .query(`SELECT DocumentNo FROM CRM.Booking WHERE id = @bookingId`);

      const bookingDocumentNo = bookingDocumentNoQuery.recordset[0]?.DocumentNo;
      console.log('(fos) bookingDocumentNo', bookingDocumentNo);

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

      if (agreementDate) {
        const creditSlabPoints = await fosCreditPointsBySlabForAgreement(record.fos_id);

        const req = {
          query: { project_id: record.farvisionBuId, user_id: record.fos_id },
        };
        const res = {
          statusCode: 0,
          jsonData: null,
          status(code) {
            this.statusCode = code;
            return this;
          },
          json(data) {
            this.jsonData = data;
          },
        };
        // await fosGetFinalRedeemableBalance(req, res);

        // if (creditSlabPoints?.success && res.jsonData?.finalRedeemableBalance > 0) {
        //   // You can optionally log this or mark in DB — messaging removed
        //   console.log(`FOS reward credited: ${res.jsonData.finalRedeemableBalance} points`);
        // }
      }
    }
  } catch (error) {
    console.error('(fos) FOS verifyAgreementDoneFromFarvision failed:', error.message);
    //   await addrnlNotificationInTable(
    //     `FOS agreement sync error: ${error.message}`,
    //     'FOSAgreementSync',
    //     'Failed',
    //     500
    //   );
  }
};

cron.schedule('0 8 * * *', async () => {
  logger.info('⏰ Running FOS scheduled job to update lead/allotment statuses (8:00 AM).');
  try {
    // await fosUpdateLeadStatusByCron();
    logger.info('✅ FOS lead/allotment sync completed successfully.');
  } catch (err) {
    logger.error('❌ FOS cron job failed:', err.message);
  }
});
