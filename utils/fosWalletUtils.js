import connectToFosDatabase from './../db/dbFOSConfig.js';
import { areNamesEquivalent } from '../utils/utils.js';
import sql from 'mssql';
import axios from 'axios';
import jwt from 'jsonwebtoken';
import { WALLET_CONSTANTS } from './constants.js';
const node_env = process.env.NODE_ENV;

export const insertFOSTransactionAuditLog = async (logDetails) => {
  const {
    userId,
    userName,
    bankUpiUserName,
    requestType,
    requestDetails,
    pointsManipulated,
    ipAddress,
    transactionMethod,
    verificationStatus,
    attemptCount,
    remarks,
  } = logDetails;
  console.log('(fos) log details', logDetails);
  console.log('(fos) log userId', userId);

  try {
    console.log('(fos) -----------------insertFOSTransactionAuditLog called...-------------------');

    let pool = await connectToFosDatabase();
    let result = await pool
      .request()
      .input('fos_user_id', sql.BigInt, userId)
      .input('user_name', sql.NVarChar(100), userName)
      .input('bank_upi_user_name', sql.NVarChar(100), bankUpiUserName)
      .input('request_type', sql.NVarChar(50), requestType)
      .input('request_details', sql.NVarChar(sql.MAX), requestDetails)
      .input('points_manipulated', sql.Bit, pointsManipulated)
      .input('ip_address', sql.NVarChar(45), ipAddress)
      .input('transaction_method', sql.NVarChar(50), transactionMethod)
      .input('verification_status', sql.NVarChar(20), verificationStatus)
      .input('attempt_count', sql.Int, attemptCount || 1)
      .input('remarks', sql.NVarChar(255), remarks).query(`
          INSERT INTO fos_transaction_audit_logs (
            fos_user_id,
            user_name,
            bank_upi_user_name,
            request_type,
            request_details,
            points_manipulated,
            ip_address,
            transaction_method,
            verification_status,
            attempt_count,
            remarks
          )
          VALUES (
            @fos_user_id,
            @user_name,
            @bank_upi_user_name,
            @request_type,
            @request_details,
            @points_manipulated,
            @ip_address,
            @transaction_method,
            @verification_status,
            @attempt_count,
            @remarks
          );
        `);

    // console.log("Insert result: ", result);
    return result.rowsAffected[0] > 0;
  } catch (error) {
    console.error('(fos) Error inserting transaction audit log:', error);
    throw error;
  }
};

export const getFOSNameFromDB = async (fosId, sqlTransactionObj) => {
  console.log('(fos) getFOSNameFromDB fosid', fosId);

  const fosNameInDBQuery = await sqlTransactionObj.request().input('id', sql.Int, fosId).query(`
          select Top 1 name
            from fos WITH (ROWLOCK, UPDLOCK)
            where
            id = @id
  `);

  console.log('(fos) FOS NameInDBQuery result: ', fosNameInDBQuery?.recordset[0]?.name);

  // Return true if a record exists, otherwise false
  return fosNameInDBQuery?.recordset[0]?.name || '';
};

export const verifyFosId = async (fosId, sqlTransactionObj) => {
  const userAndProjectIdExists = await sqlTransactionObj.request().input('id', sql.Int, fosId)
    .query(`
            select 1
            from fos WITH (ROWLOCK, UPDLOCK)
            where
            id = @id            
        `);

  // console.log('user Exists result: ', userAndProjectIdExists.recordset);

  // Return true if a record exists, otherwise false
  return userAndProjectIdExists.recordset.length > 0;
};

export const verifyFOSBankAndName = async (fosId, fosBankId, fosName, transaction) => {
  console.log('(fos) fosId', fosId, fosBankId, fosName);

  try {
    // let pool;
    // Get the bank Account number and IFSC code from received bankID
    // pool = await connectToDatabase();
    const bankDetailsQuery = await transaction.request().input('fosBankId', fosBankId).query(`
            SELECT account_number, IFSC_code
            FROM [fos_bank_details]
            WHERE 
            id=@fosBankId
        `);
    console.log('(fos) bankDetailsQuery: ', bankDetailsQuery);

    const beneAccNo = bankDetailsQuery?.recordset[0]?.account_number || 0;
    const beneIFSC = bankDetailsQuery?.recordset[0]?.IFSC_code || '';

    console.log('(fos) beneAccNo: ', beneAccNo);
    console.log('(fos) beneIFSC: ', beneIFSC);

    if (beneAccNo === 0 || beneIFSC === '') {
      throw new Error('Bank details are not correct.');
    }

    return {
      beneAccNo,
      beneIFSC,
    };
  } catch (error) {
    return false;
  }
};

export const hasManualZero = async (fosId, transaction) => {
  try {
    const result = await transaction.request().input('fos_user_id', sql.Int, fosId) // Add the input parameter
      .query(`
        SELECT 
            CAST(l.is_manual AS INT) AS is_manual
        FROM 
            fos_points_history ph
        JOIN 
            fos_lead_allotments la
            ON ph.lead_allotment_relation_id = la.id
        JOIN 
            fos_leads l
            ON la.fos_lead_id = l.id
        WHERE ph.fos_user_id = @fos_user_id;
      `);

    // console.log('isManualZero result.recordset', result.recordset);

    // Check if any row has is_manual = 0 or is_manual = 2
    const hasManualZero = result.recordset.some(
      (row) => row.is_manual === 0 || row.is_manual === 2
    );

    return hasManualZero;
  } catch (err) {
    console.error('(fos) Database query failed:', err);
    throw err;
  }
};

export const calculateFosFinalRedeemablePoints = async (fosId, transaction, tds) => {
  // This function will calculate redeemable lead points

  // Return empty array if fosId or projectId is null.
  if (!fosId) {
    return [];
  }
  console.log('(fos) calculateFosFinalRedeemablePoints FOS', fosId);

  try {
    // let calculatedUnitBonusPoints = [];
    // Check if the customer has a isManual 0 OR 2
    const isManualZero = await hasManualZero(fosId, transaction);
    console.log('(fos) isManualZero', isManualZero);

    const calculatedAgreementPoints = await calculateFosRedeemableLeadAgreementPoints(
      fosId,
      transaction
    );

    console.log('(fos) calculatedAgreementPoints: ', calculatedAgreementPoints);

    // const bonusTransactions = Object.entries(calculatedBonusPoints || {})
    //   // .filter(([rewardType]) => rewardType !== 'bonus' || leadAgreementDoneFound)
    //   .map(([rewardType, points]) => ({
    //     rewardType,
    //     points,
    //     transactionValue: 0,
    //     tds: 0,
    //     additionalDetails: {},
    //   }));

    // Combine all transactions into a single array
    const finalTransactions = [...calculatedAgreementPoints];

    // console.log("---------------------------------------finalTransactions------------------------------------------");
    console.log('(fos) finalTransactions: ', finalTransactions);
    // console.log("---------------------------------------finalTransactions ENDS HERE------------------------------------------");

    // Calculate Actual transaction value and TDS, then return the final array of transactions
    return getFosFinalTransactionValueAndTDS(
      finalTransactions,
      // WALLET_CONSTANTS.PAYMENT_TDS_PERCENTAGE || 10
      tds
    );
  } catch (error) {
    console.error('(fos) Error: ', error);
    return [];
  }
};

export const calculateFosRedeemableLeadAgreementPoints = async (fosId, transaction) => {
  console.log('(fos) calculateFosRedeemableLeadAgreementPoints fos ....', fosId);

  try {
    // 1) Sum of all "lead_agreement_done" credits (grouped by lead_allotment_relation_id)
    const creditQuery = await transaction.request().input('fosId', fosId).query(`
        SELECT
          lead_allotment_relation_id,
          SUM(points) AS total_credited
        FROM fos_points_history
        WHERE fos_user_id = @fosId
          AND [type] = 'credit'
          AND reward_type = 'lead_agreement_done'
          AND [status] = 'approved'
        GROUP BY lead_allotment_relation_id
      `);

    const creditRows = creditQuery.recordset || [];
    // console.log('creditQuery.recordset --> ', creditRows);

    // 2) Sum of all "lead_agreement_done" debits (grouped by lead_allotment_relation_id)
    const debitQuery = await transaction.request().input('fosId', fosId).query(`
        SELECT
          lead_allotment_relation_id,
          SUM(points + tds) AS total_debited
        FROM fos_points_history
        WHERE fos_user_id = @fosId
          AND [type] = 'debit'
          AND reward_type = 'lead_agreement_done'
          AND ([status] = 'success' OR [status] = 'processing')
        GROUP BY lead_allotment_relation_id
      `);

    const debitRows = debitQuery.recordset || [];
    // console.log('debitQuery.recordset --> ', debitRows);

    // 3) Check points_redeem_breakdown to ensure a lead allotment
    //    hasn't already been fully redeemed in a lumpsum DEBIT.
    // const breakdownQuery = await transaction.request().input('fosIdBreakdown', fosId)
    //   .query(`
    //     SELECT
    //       rbd.lead_allotment_id
    //     FROM points_redeem_breakdown rbd
    //     JOIN points_history ph ON ph.id = rbd.points_history_debit_id
    //     WHERE ph.user_id = @fosIdBreakdown
    //       AND ph.reward_type = 'lead_agreement_done'
    //       AND ph.[type] = 'debit'
    //       AND (ph.[status] = 'success' OR ph.[status] = 'processing')
    //   `);

    // const alreadyRedeemedSet = new Set(
    //   breakdownQuery.recordset.map((row) => row.lead_allotment_id)
    // );
    // console.log('alreadyRedeemedSet', alreadyRedeemedSet);

    // 4) For each lead allotment, figure out net = credited - debited
    //    Skip if it's already in points_redeem_breakdown with a lumpsum DEBIT
    // let totalRedeemable = 0;
    const redeemablePointsArray = [];

    for (const creditRow of creditRows) {
      const allotmentId = creditRow.lead_allotment_relation_id;

      // console.log("creditRow ---> ", creditRow?.lead_allotment_relation_id);
      // console.log("allotmentId in  LOOP ---> ", creditRow?.lead_allotment_relation_id);

      const credited = creditRow.total_credited || 0;

      // Match with debit row if present
      const matchingDebit = debitRows.find((d) => d.lead_allotment_relation_id === allotmentId);
      const debited = matchingDebit ? matchingDebit.total_debited : 0;

      const netPoints = credited - debited;

      console.log('(fos) netPoints', netPoints);

      // If netPoints > 0 and not in alreadyRedeemedSet, add to totalRedeemable
      if (netPoints > 0) {
        // totalRedeemable += netPoints;
        redeemablePointsArray.push({
          rewardType: 'lead_agreement_done',
          points: netPoints,
          transactionValue: 0,
          tds: 0,
          additionalDetails: { lead_allotment_relation_id: allotmentId },
        });
      }
    }

    // const minSlabValue = await getMinimumValueForSlabPoints(transaction);
    // console.log('minSlabValue received from function --------------------------> ', minSlabValue);

    // if (minSlabValue === undefined) {
    //   throw new Error('minSlabValue is undefined.');
    // }

    // const isAgreementPointsLessThanMinSlabFound = redeemablePointsArray.some(
    //   (agreementObj) => agreementObj.points < minSlabValue
    // );
    // if (isAgreementPointsLessThanMinSlabFound) {
    //   throw new Error('----ERROR----Agreement points less than MinSlab Value Found.----ERROR-----');
    // }
    // 5) Return final in a structured array
    // return [
    //   {
    //     rewardType: "lead_agreement_done",
    //     points: totalRedeemable,
    //     transactionValue: 0,
    //     tds: 0,
    //     additionalDetails: {},
    //   },
    // ];
    return redeemablePointsArray;
  } catch (error) {
    console.error('(fos) error in calculate Agreement Points: ', error?.message);
    return [];
  }
};
// This function calculates the final transaction value and TDS (Tax Deducted at Source) for each transaction.
export const getFosFinalTransactionValueAndTDS = async (finalTransactions, TDS_PERCENTAGE) => {
  // Validate inputs
  if (!Array.isArray(finalTransactions) || finalTransactions.length === 0) {
    return finalTransactions;
  }

  if (!TDS_PERCENTAGE || isNaN(TDS_PERCENTAGE)) {
    throw new Error('Invalid TDS percentage');
  }

  // Calculate transactionValue and TDS for each transaction
  const transactionValuesWithTDS = finalTransactions.map((transaction) => {
    const tds = (transaction.points * TDS_PERCENTAGE) / 100; // Calculate TDS
    const transactionValue = transaction.points - tds; // Calculate transaction value after TDS deduction

    return {
      ...transaction,
      transactionValue: parseFloat(transactionValue.toFixed(2)), // Keep as number with two decimals
      tds: parseFloat(tds.toFixed(2)), // Keep as number with two decimals
    };
  });

  return transactionValuesWithTDS;
};

export const checkFosExistingTransaction = async (
  fosId,
  RedeemablePointsArray,
  sqlTransactionObj
) => {
  console.log(RedeemablePointsArray, '(fos) points array');
  console.log(fosId, '(fos) points array fosid');

  try {
    for (const transaction of RedeemablePointsArray) {
      if (transaction.rewardType === 'lead_agreement_done') {
        // For lead_agreement_done, check if the same lead_allotment_relation_id already exists 5 times.
        const countQuery = await sqlTransactionObj
          .request()
          .input('fos_user_id', sql.Int, fosId)
          .input('rewardType', sql.VarChar, transaction.rewardType)
          .input('leadAllotmentId', sql.Int, transaction.leadAllotmentRelationId || 0).query(`
            SELECT COUNT(*) AS total_count
            FROM fos_points_history
            WHERE fos_user_id = @fos_user_id
              AND reward_type = @rewardType
              AND lead_allotment_relation_id = @leadAllotmentId
              AND (status = 'success' OR status = 'processing')
          `);

        const totalCount = countQuery.recordset[0].total_count;
        if (totalCount >= 5) {
          // Reached maximum allowed entries for this lead_allotment_relation_id.
          return true;
        }
      } else {
        // For all other reward types (assumed to be type = 'debit'),
        // perform the simple duplicate check.
        const pointsHistoryExistsQuery = await sqlTransactionObj
          .request()
          .input('fos_user_id', sql.Int, fosId)
          .input('amount', sql.Decimal(18, 2), transaction.transactionValue || 0)
          .input('rewardType', sql.VarChar, transaction.rewardType || '').query(`
            SELECT 1
            FROM fos_points_history
            WHERE
              fos_user_id = @fos_user_id
              AND points = @amount
              AND (status = 'success' OR status = 'processing')
              AND type = 'debit'
              AND reward_type = @rewardType;
          `);

        if (pointsHistoryExistsQuery.recordset && pointsHistoryExistsQuery.recordset.length > 0) {
          return true;
        }
      }
    }
    // No duplicate found for any transaction.
    return false;
  } catch (error) {
    console.error('(fos) Error in checkExistingTransaction: ', error);
    throw new Error('Failed to verify existing transactions.');
  }
};

export const addFosTransactionPendingRecords = async (
  fosId,
  fosName,
  transactionMethod,
  beneAccNo,
  beneIFSC,
  upiId,
  finalRedeemablePointsWithTDS,
  sqlTransactionObj
) => {
  console.log('(fos) addFosTransactionPendingRecords called...');
  try {
    for (const transaction of finalRedeemablePointsWithTDS) {
      // Prepare values for the insert query
      const valuesForInsertQuery = {
        fosId,
        fosName,
        beneAccNo: beneAccNo,
        beneIFSC: beneIFSC,
        upiId: upiId,
        rewardType: transaction.rewardType,
        points: transaction.points,
        transactionValue: transaction.transactionValue,
        tds: transaction.tds,
        additionalDetails: transaction.additionalDetails,
        status: 'Pending', // Mark transaction as pending initially
        createdAt: new Date(),
      };

      //1. Add Pending Query for transaction.
      const { transactionTableRowId, pointsHistoryTableRowId } = await addFosTransacPendingRecord(
        valuesForInsertQuery,
        sqlTransactionObj,
        transactionMethod
      );
      console.log('(fos) transactionTableRowId received: ', transactionTableRowId);

      if (
        !transactionTableRowId ||
        !(transactionTableRowId > 0) ||
        !pointsHistoryTableRowId ||
        !(pointsHistoryTableRowId > 0)
      ) {
        throw new Error(
          'Something went wrong while Adding PENDING TRANSACTION or POINTS HISTORY RECORDS...'
        );
      }

      // if (transaction?.rewardType === 'lead_agreement_done') {
      //   const pointsRedeemBreakdownAdded = await addPointsRedeemBreakdownRecords(
      //     fosId,
      //     pointsHistoryTableRowId,
      //     valuesForInsertQuery?.additionalDetails,
      //     sqlTransactionObj
      //   );
      //   if (!pointsRedeemBreakdownAdded) {
      //     throw new Error('Something went wrong while addPointsRedeemBreakdownRecords...');
      //   }
      // }

      // Add transactionTableRowId to the current transaction object
      transaction.transactionTableRowId = transactionTableRowId;
    }
    // return true if all records inserted.
    return true;
  } catch (error) {
    console.log('(fos) error: ', error);
    return false;
  }
};

export const addFosTransacPendingRecord = async (
  valuesForInsertQuery,
  sqlTransactionObj,
  transactionMethod
) => {
  console.log('(fos) valuesForInsertQuery --> ', valuesForInsertQuery);
  console.log('(fos) transactionMethod --> ', transactionMethod);
  // //console.log("transaction: ", sqlTransactionObj); // Debugging step
  const {
    fosId,
    fosName,
    upiId,
    beneAccNo,
    beneIFSC,
    transactionValue,
    rewardType,
    tds,
    additionalDetails: { lead_allotment_relation_id },
  } = valuesForInsertQuery;
  console.log('(fos) tds --> ', tds);

  try {
    // Request for transaction table insert
    let requestForTransaction = sqlTransactionObj.request();

    // Insert into the transactions table
    let transactionsTableInsertPendingStatusQuery =
      await // .transaction(sqlTransactionObj)  // Bind transaction here
      requestForTransaction
        .input('fos_user_id', sql.Int, fosId)
        .input('transaction_type', transactionMethod)
        .input('payee_va', sql.VarChar, transactionMethod === 'UPI' ? upiId : null)
        .input('payee_name', sql.VarChar, fosName || 'NA')
        .input('amount', sql.Decimal(10, 2), transactionValue || 0)
        .input('account_number', transactionMethod === 'IMPS' ? beneAccNo : null)
        .input('ifsc', transactionMethod === 'IMPS' ? beneIFSC : null)
        .input('unique_id', 'NA')
        .input('icici_success', 'NA')
        .input('response_code', 'NA')
        .input('message', 'NA')
        .input('status', 'processing')
        .input('UTR', 'NA')
        .input('upi_trans_log_id', 'NA')
        .input('req_id', null)
        .input('error_code', null)
        .input('response_obj', '{}').query(`
                insert into fos_transactions
                    (fos_user_id, transaction_type, payee_va, payee_name, amount, account_number, ifsc, unique_id, icici_success,
                    response_code, message, status, UTR, upi_trans_log_id, req_id, error_code, response_obj, transaction_date)
                OUTPUT inserted.id, inserted.transaction_date
                VALUES
                    (@fos_user_id, @transaction_type, @payee_va, @payee_name, @amount, @account_number, @ifsc, @unique_id, @icici_success,
                    @response_code, @message, @status, @UTR, @upi_trans_log_id, @req_id, @error_code, @response_obj, GETDATE())
            `);
    //console.log("transactionsTableInsertPendingStatusQuery: ", transactionsTableInsertPendingStatusQuery);
    let pointsHistoryQueryResult;
    // Insert into points_history table (handling transaction for this insert too)
    if (transactionsTableInsertPendingStatusQuery?.rowsAffected[0] > 0) {
      // Create a new request for points_history insert (separate request)
      let requestForPointsHistory = sqlTransactionObj.request(); // Ensure it's part of the same transaction

      pointsHistoryQueryResult =
        await // .transaction(sqlTransactionObj)  // Bind transaction here as well
        requestForPointsHistory
          .input('fos_user_id', sql.Int, fosId)
          .input('lead_allotment_relation_id', sql.Int, lead_allotment_relation_id)
          .input('points', sql.Decimal(10, 2), transactionValue || 0)
          .input('bank_id', null)
          .input('customer_booking_unit_id', null)
          .input('type', 'debit')
          .input('reward_type', sql.VarChar, rewardType || '')
          .input('bonus_debited', null)
          .input('transaction_type', transactionMethod)
          .input(
            'transaction_date',
            transactionsTableInsertPendingStatusQuery?.recordset[0]?.transaction_date || new Date()
          )
          .input(
            'transaction_id',
            sql.Int,
            transactionsTableInsertPendingStatusQuery?.recordset[0]?.id || 0
          )
          .input('status', 'processing') // Temp logic, should ideally be 0
          .input('TDS', sql.Decimal(10, 2), tds).query(`
                    insert into fos_points_history 
                        (fos_user_id, lead_allotment_relation_id, points, bank_id, customer_booking_unit_id,
                        [type], reward_type, bonus_debited, transaction_type, transaction_date, transaction_id, [status],
                        TDS)
                    OUTPUT inserted.id
                    VALUES
                        (@fos_user_id, @lead_allotment_relation_id, @points, @bank_id, @customer_booking_unit_id,
                        @type, @reward_type, @bonus_debited, @transaction_type, GETDATE(), @transaction_id, @status,
                        @TDS)
                `);
      console.log(
        '(fos) Insert Query pointsHistoryQueryResult: ',
        pointsHistoryQueryResult.recordset[0]
      );
    }

    // If everything succeeded, return the transaction ID
    return {
      transactionTableRowId: transactionsTableInsertPendingStatusQuery?.recordset[0]?.id || 0,
      pointsHistoryTableRowId: pointsHistoryQueryResult?.recordset[0]?.id || 0,
    };
  } catch (error) {
    console.error('(fos) Pending record inserting Error: ', error);
    // Handle any errors and ensure that transaction is rolled back in the calling function (processRedeemPointsUPITransaction)
    return {
      transactionTableRowId: 0,
      pointsHistoryTableRowId: 0,
    };
  }
};

export const addPointsRedeemBreakdownRecords = async (
  fosId,
  debitTransactionId,
  additionalDetails,
  sqlTransactionObj
) => {
  try {
    // 1) Extract the lead_allotment_relation_id from additionalDetails
    const { lead_allotment_relation_id } = additionalDetails || {};

    // console.log(
    //   "----- addPointsRedeemBreakdownRecords ----- lead_allotment_relation_id: ",
    //   lead_allotment_relation_id
    // );

    // 2) Fetch credit rows from points_history for this specific lead_allotment_relation_id
    const creditRowsResult = await sqlTransactionObj
      .request()
      .input('fosId', sql.Int, fosId)
      .input('leadAllotmentId', sql.Int, lead_allotment_relation_id).query(`
        SELECT
          ph.id AS points_history_credit_id,
          ph.lead_allotment_relation_id,
          ph.points,
          ph.sub_reward_type,
          ph.fos_id,
          ph.reward_type
        FROM fos_points_history ph
        WHERE ph.fos_id = @fosId
          AND ph.lead_allotment_relation_id = @leadAllotmentId
          AND ph.[type] = 'credit'
          AND ph.reward_type = 'lead_agreement_done'
          AND ph.[status] = 'approved';
      `);

    const creditRows = creditRowsResult.recordset || [];
    console.log('(fos) Found credit rows:', creditRows.length);

    // If no matching rows, just return
    if (creditRows.length === 0) {
      console.log(
        '(fos) No credit rows found for this lead_allotment_relation_id. Skipping insertion.'
      );
      return { success: true, breakdownCount: 0 };
    }

    // 3) Calculate total expected points for just this lead_allotment_relation_id
    const totalPointsExpectedResult = await sqlTransactionObj
      .request()
      .input('fosId', sql.Int, fosId)
      .input('leadAllotmentId', sql.Int, lead_allotment_relation_id).query(`
        SELECT SUM(points) AS totalExpectedPoints
        FROM fos_points_history
        WHERE fos_id = @fosId
          AND lead_allotment_relation_id = @leadAllotmentId
          AND [type] = 'credit'
          AND reward_type = 'lead_agreement_done'
          AND [status] = 'approved';
      `);

    const totalPointsExpected = totalPointsExpectedResult.recordset[0].totalExpectedPoints || 0;
    console.log(`(fos) Total Expected Points from points_history: ${totalPointsExpected}`);

    // 4) Calculate how many points have already been inserted for this lead_allotment_relation_id
    const totalPointsInsertedResult = await sqlTransactionObj
      .request()
      .input('points_history_debit_id', sql.Int, debitTransactionId)
      .input('leadAllotmentId', sql.Int, lead_allotment_relation_id).query(`
        SELECT SUM(points) AS totalInsertedPoints
        FROM points_redeem_breakdown
        WHERE points_history_debit_id = @points_history_debit_id
          AND lead_allotment_id = @leadAllotmentId;
      `);

    const totalPointsInserted = totalPointsInsertedResult.recordset[0].totalInsertedPoints || 0;
    console.log(
      `(fos) Total Points Already Inserted for lead_allotment_relation_id=${lead_allotment_relation_id}: ${totalPointsInserted}`
    );

    // If we've already inserted enough points for this allotment ID, skip
    if (totalPointsInserted >= totalPointsExpected) {
      console.log(
        '(fos) All required points for this lead_allotment_relation_id are already inserted. Skipping insert.'
      );
      return { success: true, breakdownCount: 0 };
    }

    // 5) Insert only non-duplicate rows for this lead_allotment_relation_id using WHERE NOT EXISTS
    const insertQuery = `
      INSERT INTO points_redeem_breakdown (
        points_history_debit_id,
        points_history_credit_id,
        lead_allotment_id,
        user_id,
        points,
        reward_type,
        sub_reward_type
      )
      SELECT
        @points_history_debit_id,
        ph.id,
        ph.lead_allotment_relation_id,
        ph.user_id,
        ph.points,
        ph.reward_type,
        ph.sub_reward_type
      FROM points_history ph
      WHERE ph.user_id = @fosId
        AND ph.lead_allotment_relation_id = @leadAllotmentId
        AND ph.[type] = 'credit'
        AND ph.reward_type = 'lead_agreement_done'
        AND ph.[status] = 'approved'
        AND NOT EXISTS (
          SELECT 1
          FROM points_redeem_breakdown prb
          WHERE prb.points_history_debit_id = @points_history_debit_id
            AND prb.lead_allotment_id = ph.lead_allotment_relation_id
        );
    `;

    const insertResult = await sqlTransactionObj
      .request()
      .input('points_history_debit_id', sql.Int, debitTransactionId)
      .input('fosId', sql.Int, fosId)
      .input('leadAllotmentId', sql.Int, lead_allotment_relation_id)
      .query(insertQuery);

    console.log(`(fos) Inserted ${insertResult.rowsAffected} rows into points_redeem_breakdown.`);

    return {
      success: true,
      breakdownCount: insertResult.rowsAffected[0] || 0,
    };
  } catch (error) {
    console.error('(fos) Error in addPointsRedeemBreakdownRecords:', error);
    throw error;
  }
};

export const executeFosIMPSTransaction = async (
  fosId,
  fosName,
  beneAccNo,
  beneIFSC,
  finalRedeemablePointsWithTDS,
  pool
) => {
  let transactionResults = [];
  console.log('(fos) NEW executeUPITransaction executing....');
  try {
    for (const transaction of finalRedeemablePointsWithTDS) {
      const transactionTwo = new sql.Transaction(pool); // Create a new transaction object

      try {
        await transactionTwo.begin(); // Start the transaction

        // get lead Allotment Details for lead_agreement reward.
        let leadAllotmentDetails = {
          farvisionUnitId: 0,
          bookingId: 0,
        };
        if (transaction.rewardType === 'lead_agreement_done') {
          console.log('(fos) getFosLeadAllotmentDetails calling... ');
          leadAllotmentDetails = await getFosLeadAllotmentDetails(
            transaction?.additionalDetails?.lead_allotment_relation_id || 0,
            transactionTwo
          );
        }

        // 1. Call ICICI Payout IMPS API
        const impsTransactionResponse = await callFosIciciPayoutIMPSApi(
          fosId,
          fosName,
          beneAccNo,
          beneIFSC,
          leadAllotmentDetails,
          transaction
        );

        // 2. Update the transactions and pointsHistory with the response
        await updateTransactionRecordsIMPS(
          fosName,
          beneAccNo,
          beneIFSC,
          impsTransactionResponse,
          transaction,
          transactionResults,
          transactionTwo // Pass the new transaction object
        );

        await transactionTwo.commit(); // Commit the transaction if successful
      } catch (innerError) {
        console.log('(fos) Error in transaction, rolling back:', innerError);
        await transactionTwo.rollback(); // Rollback in case of an error
        transactionResults.push({
          rewardType: transaction.rewardType,
          transactionAmount: transaction.transactionValue,
          transactionTDS: transaction.tds,
          transactionStatus: 'processing',
          transactionUTR: 'NA',
          transactionUPIID: beneAccNo,
          additionalDetails: {},
          error: innerError.message,
        });
      }
    }

    // RETURN FINAL ARRAY OF TRANSACTIONS EXECUTED WITH STATUS
    return transactionResults;
  } catch (error) {
    console.log('(fos) Critical Error in executeIMPSTransaction:', error);

    // Ensure any missed transactions are marked as failed
    finalRedeemablePointsWithTDS.forEach((transaction) => {
      if (
        !transactionResults.some(
          (result) => result.transactionAmount === transaction.transactionValue
        )
      ) {
        transactionResults.push({
          rewardType: transaction.rewardType,
          transactionAmount: transaction.transactionValue,
          transactionTDS: transaction.tds,
          transactionStatus: 'processing',
          transactionUTR: 'NA',
          transactionUPIID: beneAccNo,
          additionalDetails: {},
          error: 'Skipped due to critical failure.',
        });
      }
    });

    return transactionResults;
  }
};

export const getFosLeadAllotmentDetails = async (allotmentId, sqlTransactionObj) => {
  console.log('(fos) Inside getFosLeadAllotmentDetails...');
  console.log('(fos) allotmentId received: ', allotmentId);
  try {
    let leadAllotmentDetailsQuery = await sqlTransactionObj
      .request()
      .input('allotmentId', sql.Int, allotmentId || 0).query(`
                select 
                    farvisionUnitId, booking_id
                from
                    fos_lead_allotments WITH (ROWLOCK, UPDLOCK)
                where
                    id = @allotmentId
            `);
    console.log(
      '(fos) farvisionUnitId: ',
      leadAllotmentDetailsQuery?.recordset[0]?.farvisionUnitId
    );
    console.log('(fos) bookingId: ', leadAllotmentDetailsQuery?.recordset[0]?.booking_id);
    return {
      farvisionUnitId: leadAllotmentDetailsQuery?.recordset[0]?.farvisionUnitId || 0,
      bookingId: leadAllotmentDetailsQuery?.recordset[0]?.booking_id || 0,
    };
  } catch (error) {
    throw new Error(error.message);
  }
};

export const callFosIciciPayoutIMPSApi = async (
  fosId,
  fosName,
  beneAccNo,
  beneIFSC,
  leadAllotmentDetails,
  transaction
) => {
  console.log('(fos) Inside callFOSIciciPayoutIMPSApi...');
  console.log('(fos) TRANSACTION OBJECT: ', transaction);

  try {
    //Call ICICI IMPS TRANSACTION API
    const payload = {
      fosId,
      fosName,
      permissions: process.env.IMPS_PERMISSION,
    };
    // console.log("Came below payload...");
    const jwttoken = jwt.sign(payload, process.env.JWT_SECRET_FOS, {
      expiresIn: '1h',
    });
    let impsTransactionBody = JSON.stringify({
      beneAccNo: beneAccNo,
      beneIFSC: beneIFSC,
      amount: transaction.transactionValue || 0,
      paymentRef: 'IMPSTransferP2A',
      fos_id: fosId || 0,
      reward_type: transaction.rewardType || 0,
      unit_id: leadAllotmentDetails.farvisionUnitId || 0,
      booking_id: leadAllotmentDetails.bookingId || 0,
      lead_allotment_id: transaction.additionalDetails.lead_allotment_relation_id || 0,
    });

    // console.log("came below impsTransactionBody");
    const impsTransactionResponse = await axios.post(
      process.env.FOS_ICICI_IMPS_TRANSACTION_API_URL,
      impsTransactionBody,
      {
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${jwttoken}`,
        },
      }
    );

    console.log('(fos) impsTransactionResponse: ', impsTransactionResponse?.data);

    return impsTransactionResponse;
  } catch (error) {
    console.error('(fos) error.response.status: ', error);
    // if (error.response.status === 503) {
    //   throw new Error('Transaction server is not responding.');
    // }
    // console.error(`Error processing transaction for transaction:`, error.response ? error.response : error);
    // Optional: Continue with the next transaction or handle errors as needed
  }
};

export const updateTransactionRecordsIMPS = async (
  fosName,
  beneAccNo,
  beneIFSC,
  impsTransactionResponse,
  transaction,
  transactionResults,
  sqlTransactionObj
) => {
  let transactionsTableQueryResult, UpdatePointsHistoryQueryResult;
  // console.log('impsTransactionResponse',impsTransactionResponse);

  try {
    const finalTransactionStatus = await getFosFinalTransactionStatusIMPS(impsTransactionResponse);
    console.log('(fos) finalTransactionStatus: ', finalTransactionStatus);

    // Update imps transaction details in transactions table
    transactionsTableQueryResult = await sqlTransactionObj
      .request()
      // .input("user_id", sql.Int, fosId)
      .input('transaction_type', 'IMPS')
      .input('payee_va', null)
      .input('payee_name', impsTransactionResponse?.data?.data?.BeneName || fosName)
      .input(
        'amount',
        impsTransactionResponse?.data?.requestData?.amount || transaction?.transactionValue
      )
      .input(
        'account_number',
        sql.BigInt,
        impsTransactionResponse?.data?.requestData?.beneAccNo || beneAccNo
      )
      .input('ifsc', impsTransactionResponse?.data?.requestData?.beneIFSC || beneIFSC)
      .input('unique_id', impsTransactionResponse?.data?.data?.TransRefNo || 'NA')
      .input('icici_success', String(impsTransactionResponse?.data?.data?.success) || 'NA')
      .input('response_code', impsTransactionResponse?.data?.data?.ActCode || 'NA')
      .input('message', impsTransactionResponse?.data?.data?.Response || 'NA')
      .input('status', finalTransactionStatus)
      .input('UTR', impsTransactionResponse?.data?.data?.BankRRN || 'NA')
      .input('response_obj', JSON.stringify(impsTransactionResponse?.data) || '{}')
      .input('transaction_id', transaction.transactionTableRowId || 0).query(`
                UPDATE fos_transactions 
                SET
                    payee_va = COALESCE(@payee_va, payee_va),
                    payee_name = COALESCE(@payee_name, payee_name),
                    amount = COALESCE(@amount, amount),
                    icici_success = COALESCE(@icici_success, icici_success),
                    response_code = COALESCE(@response_code, response_code),
                    message = COALESCE(@message, message),
                    UTR = COALESCE(@UTR, UTR),
                    response_obj = @response_obj,
                    status = COALESCE(@status, status),
                    transaction_date = GETDATE()
                WHERE id = @transaction_id
            `);

    // Update points_history table
    // if (transactionsTableQueryResult?.rowsAffected[0] > 0) {
    UpdatePointsHistoryQueryResult = await sqlTransactionObj
      .request()
      .input('transaction_id', transaction.transactionTableRowId || 0)
      .input('status', finalTransactionStatus || 'processing').query(`
                    UPDATE fos_points_history
                    SET [status] = @status
                    WHERE transaction_id = @transaction_id
                `);
    // }

    // Add success to results
    transactionResults.push({
      rewardType: transaction.rewardType,
      transactionAmount: transaction.transactionValue || 0,
      transactionTDS: transaction.tds,
      transactionStatus: finalTransactionStatus,
      transactionUTR: impsTransactionResponse?.data?.data?.BankRRN || 'NA',
      transactionUPIID: beneAccNo || 'NA',
      additionalDetails: transaction.additionalDetails || {},
    });

    return transactionResults;
  } catch (error) {
    console.error('(fos) Error in updateTransactionRecords:', error);

    // Add failure to results
    transactionResults.push({
      rewardType: transaction.rewardType,
      transactionAmount: transaction.transactionValue || 0,
      transactionTDS: transaction.tds,
      transactionStatus: 'processing',
      transactionUTR: 'NA',
      transactionUPIID: beneAccNo,
      additionalDetails: transaction.additionalDetails || {},
      error: error.message,
    });

    // Return the updated results array
    return transactionResults;
  }
};

export const getFosFinalTransactionStatusIMPS = async (impsTransactionResponse) => {
  console.log('(fos) getFosFinalTransactionStatusIMPS  called....');
  console.log(
    '(fos)  impsTransactionResponse?.data?.data?.ActCode --> ',
    impsTransactionResponse?.data?.data?.ActCode
  );
  let finalTransactionStatus = 'processing';

  if (node_env == 'sandbox' || node_env == 'development') {
    finalTransactionStatus = 'success';
  } else if (impsTransactionResponse?.data?.data?.ActCode == '0') {
    finalTransactionStatus = 'success';
  } else {
    finalTransactionStatus = 'failed';
  }
  return finalTransactionStatus;
};

export const verifyFosUPIandName = async (
  fosId,
  upiId,
  fosName,
  transaction,
  req,
  ipAddress,
  attemptCount
) => {
  console.log('(fos) verifyFosUPIandName called...');
  console.log('(fos) fosId, upiId, fosName: ', fosId, upiId, fosName);

  let nameAsPerBankUPI = null; // Declare the variable outside the try block

  try {
    const fosNameQuery = await transaction.request().input('id', sql.Int, fosId).query(`
             select name
             from fos 
             where id = @id
     `);
    const fosNameInBackend = fosNameQuery?.recordset[0]?.name || '';

    if (!areNamesEquivalent(fosNameInBackend, fosName)) {
      throw new Error('Your name does not match our records.');
    }

    const upiAlreadyVerifiedQuery = await transaction
      .request()
      .input('upi_id', sql.VarChar, upiId?.toLowerCase())
      .input('fos_user_id', sql.Int, fosId).query(`
                SELECT TOP 1 *
                FROM fos_bank_details WITH (ROWLOCK, UPDLOCK)
                WHERE 
                LOWER(upi_id) = @upi_id AND  
                fos_user_id = @fos_user_id AND 
                status = 'verified'
            `);
    console.log('(fos) upiAlreadyVerifiedQuery======>', upiAlreadyVerifiedQuery);
    // const upiAlreadyVerifiedQuery = { recordset: []}  // used for testing purpose only

    if (!(upiAlreadyVerifiedQuery?.recordset?.length > 0)) {
      const verificationResponse = await axios.post(
        process.env.UPI_VERIFICATION_API_URL,
        { upi_id: upiId },
        {
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${process.env.UPI_VERIFICATION_API_TOKEN}`,
          },
        }
      );

      nameAsPerBankUPI = verificationResponse?.data?.data?.full_name || 'N.A.'; // Capture the name here
      console.log('(fos) nameAsPerBankUPI =====>', nameAsPerBankUPI);

      if (
        !verificationResponse?.data?.success ||
        !verificationResponse?.data?.data?.account_exists
      ) {
        throw new Error('The UPI ID entered is not a valid UPI ID.');
      }
      let fosNameMatchedWithSurepass = false;
      fosNameMatchedWithSurepass = areNamesEquivalent(
        verificationResponse?.data?.data?.full_name,
        fosName
      );
      console.log('(fos) fosNameMatchedWithSurepass old value ------>', fosNameMatchedWithSurepass);

      //---------------------
      // fosNameMatchedWithSurepass = areNamesEquivalent(
      //   verificationResponse?.data?.data?.full_name,
      //   fosName
      // );
      ////////
      if (!fosNameMatchedWithSurepass) {
        console.log(
          '(fos) NAME VERIFICATION --- > NORMAL FLOW FAILED NOW LOOKING FOR UPDATED NAME.'
        );
        const updatedNamesByRM = await getFosNameUpdatedByAdminRm(fosId);
        console.log('(fos) updatedNamesByRM received ------------> ', updatedNamesByRM);
        // console.log("NAME IN BANK ----------> ",  verificationData?.data?.full_name);

        fosNameMatchedWithSurepass =
          Array.isArray(updatedNamesByRM) &&
          updatedNamesByRM.length > 0 &&
          updatedNamesByRM?.some((element) =>
            areNamesEquivalent(verificationResponse?.data?.data?.full_name, element?.fos_bank_name)
          );
      }
      console.log('(fos) fosNameMatchedWithSurepass new value ------>', fosNameMatchedWithSurepass);

      //---------------------

      const logValues = {
        userId: fosId,
        userName: fosName,
        bankUpiUserName: nameAsPerBankUPI || 'N.A.',
        requestType: 'NAME_VERIFICATION',
        requestDetails: JSON.stringify(req.body),
        pointsManipulated: 0,
        ipAddress: ipAddress,
        transactionMethod: 'UPI',
        verificationStatus: fosNameMatchedWithSurepass ? 'PASS' : 'FAIL',
        attemptCount: attemptCount,
        remarks: '',
      };
      console.log('(fos) log values verify', logValues);

      await insertFOSTransactionAuditLog(logValues);

      if (!fosNameMatchedWithSurepass) {
        throw new Error('Your UPI name does not match with VJ database.');
      }

      await transaction
        .request()
        .input('fos_user_id', sql.Int, fosId)
        .input('upi_id', upiId)
        .input('status', 'verified').query(`
                IF EXISTS (
                    SELECT 1
                    FROM fos_bank_details WITH (ROWLOCK)
                    WHERE LOWER(upi_id) = LOWER(@upi_id) AND status IS NULL
                )
                BEGIN
                    UPDATE fos_bank_details
                    SET status = @status
                    WHERE LOWER(upi_id) = LOWER(@upi_id) AND status IS NULL;
                END
                ELSE IF NOT EXISTS (
                    SELECT 1
                    FROM fos_bank_details WITH (ROWLOCK)
                    WHERE LOWER(upi_id) = LOWER(@upi_id) AND status = 'verified'
                )
                BEGIN
                    INSERT INTO fos_bank_details (fos_user_id, upi_id, status)
                    VALUES (@fos_user_id, @upi_id, @status);
                END
          `);
    }
    return { nameAsPerBankUPI, verificationSuccess: true };
  } catch (error) {
    console.error('(fos) Error in verifyFosUPIandName:', error.message);
    return {
      nameAsPerBankUPI, // Return the name captured before the error
      verificationSuccess: false,
      error: error.message || 'An unexpected error occurred.',
    };
  }
};

export const executeFosUPITransaction = async (
  fosId,
  fosName,
  upiId,
  finalRedeemablePointsWithTDS,
  pool
) => {
  let transactionResults = [];
  console.log('(fos) NEW executeUPITransaction executing....');
  console.log('(fos) executeFosUPITransaction', fosId);

  try {
    for (const transaction of finalRedeemablePointsWithTDS) {
      const transactionTwo = new sql.Transaction(pool); // Create a new transaction object

      try {
        await transactionTwo.begin(); // Start the transaction

        // get lead Allotment Details for lead_agreement reward.
        let leadAllotmentDetails = {
          farvisionUnitId: 0,
          bookingId: 0,
        };
        if (transaction.rewardType === 'lead_agreement_done') {
          console.log('(fos) getLeadAllotmentDetails calling... ');
          leadAllotmentDetails = await getFosLeadAllotmentDetails(
            transaction?.additionalDetails?.lead_allotment_relation_id || 0,
            transactionTwo
          );
        }
        console.log('(fos) leadAllotmentDetails calling... ', leadAllotmentDetails);
        // 1. Call ICICI Payout API
        const upiTransactionResponse = await callFosIciciPayoutUPIApi(
          fosId,
          fosName,
          upiId,
          leadAllotmentDetails,
          transaction
        );
        console.log('(fos) upiTransactionResponse', upiTransactionResponse);

        // 2. Update the transactions and pointsHistory with the response
        await updateFosTransactionRecords(
          upiId,
          upiTransactionResponse,
          transaction,
          transactionResults,
          transactionTwo // Pass the new transaction object
        );

        await transactionTwo.commit(); // Commit the transaction if successful
      } catch (innerError) {
        console.error('(fos) Error in transaction, rolling back:', innerError);
        await transactionTwo.rollback(); // Rollback in case of an error
        transactionResults.push({
          rewardType: transaction.rewardType,
          transactionAmount: transaction.transactionValue,
          transactionTDS: transaction.tds,
          transactionStatus: 'processing',
          transactionUTR: 'NA',
          transactionUPIID: upiId,
          additionalDetails: {},
          error: innerError.message,
        });
      }
    }

    // RETURN FINAL ARRAY OF TRANSACTIONS EXECUTED WITH STATUS
    return transactionResults;
  } catch (error) {
    console.error('(fos) Critical Error in executeUPITransaction:', error);

    // Ensure any missed transactions are marked as failed
    finalRedeemablePointsWithTDS.forEach((transaction) => {
      if (
        !transactionResults.some(
          (result) => result.transactionAmount === transaction.transactionValue
        )
      ) {
        transactionResults.push({
          rewardType: transaction.rewardType,
          transactionAmount: transaction.transactionValue,
          transactionTDS: transaction.tds,
          transactionStatus: 'processing',
          transactionUTR: 'NA',
          transactionUPIID: upiId,
          additionalDetails: {},
          error: 'Skipped due to critical failure.',
        });
      }
    });

    return transactionResults;
  }
};

export const updateFosTransactionRecords = async (
  upiId,
  upiTransactionResponse,
  transaction,
  transactionResults,
  sqlTransactionObj
) => {
  let transactionsTableQueryResult, UpdatePointsHistoryQueryResult;
  console.log('(fos) upiTransactionResponse----->>>>', upiTransactionResponse);

  try {
    const finalTransactionStatus = await getFinalTransactionStatus(upiTransactionResponse);
    console.log('(fos) finalTransactionStatus: ', finalTransactionStatus);

    // Update upi transaction details in transactions table
    transactionsTableQueryResult = await sqlTransactionObj
      .request()
      .input('transaction_type', 'UPI')
      .input('payee_va', upiTransactionResponse?.data?.requestData['payee-va'] || null)
      .input('payee_name', upiTransactionResponse?.data?.requestData['payee-name'] || null)
      .input('amount', upiTransactionResponse?.data?.requestData.amount || null)
      // // ONLY FOR TESTING
      // .input("amount", upiTransactionResponse?.data?.requestData.amount === 900 ? abcd :  upiTransactionResponse?.data?.requestData.amount)
      // // ------------------
      .input('account_number', null)
      .input('ifsc', null)
      .input('unique_id', upiTransactionResponse?.data?.data?.SeqNo || null)
      .input('icici_success', String(upiTransactionResponse?.data?.data?.success) || null)
      .input('response_code', upiTransactionResponse?.data?.data?.response || null)
      .input('message', upiTransactionResponse?.data?.data?.message || null)
      .input('status', finalTransactionStatus)
      .input('UTR', upiTransactionResponse?.data?.data?.BankRRN || null)
      .input('upi_trans_log_id', upiTransactionResponse?.data?.data?.UpiTranlogId || null)
      .input('response_obj', JSON.stringify(upiTransactionResponse?.data || null)) // Fixed this line
      .input('transaction_id', transaction.transactionTableRowId || 0).query(`
                UPDATE fos_transactions 
                SET
                    payee_va = COALESCE(@payee_va, payee_va),
                    payee_name = COALESCE(@payee_name, payee_name),
                    amount = COALESCE(@amount, amount),
                    icici_success = COALESCE(@icici_success, icici_success),
                    response_code = COALESCE(@response_code, response_code),
                    message = COALESCE(@message, message),
                    UTR = COALESCE(@UTR, UTR),
                    upi_trans_log_id = COALESCE(@upi_trans_log_id, upi_trans_log_id),
                    response_obj = @response_obj,
                    status = COALESCE(@status, status),
                    transaction_date = GETDATE()
                WHERE id = @transaction_id
            `);

    // Update points_history table
    // if (transactionsTableQueryResult?.rowsAffected[0] > 0) {
    UpdatePointsHistoryQueryResult = await sqlTransactionObj
      .request()
      .input('transaction_id', transaction.transactionTableRowId || 0)
      .input('status', finalTransactionStatus || 'processing').query(`
                    UPDATE fos_points_history
                    SET [status] = @status
                    WHERE transaction_id = @transaction_id
                `);
    // }

    // Add success to results
    transactionResults.push({
      rewardType: transaction.rewardType,
      transactionAmount: transaction.transactionValue || 0,
      transactionTDS: transaction.tds,
      transactionStatus: finalTransactionStatus,
      transactionUTR: upiTransactionResponse?.data?.data?.BankRRN || 'NA',
      transactionUPIID: upiId || 'NA',
      additionalDetails: transaction.additionalDetails || {},
    });

    return transactionResults;
  } catch (error) {
    console.error('(fos) Error in updateTransactionRecords:', error);

    // Add failure to results
    transactionResults.push({
      rewardType: transaction.rewardType,
      transactionAmount: transaction.transactionValue || 0,
      transactionTDS: transaction.tds,
      transactionStatus: 'processing',
      transactionUTR: 'NA',
      transactionUPIID: upiId,
      additionalDetails: transaction.additionalDetails || {},
      error: error.message,
    });

    // Return the updated results array
    return transactionResults;
  }
};

export const getFinalTransactionStatus = async (upiTransactionResponse) => {
  let finalTransactionStatus = 'processing';
  if (node_env == 'sandbox' || node_env == 'development') {
    finalTransactionStatus = 'success';
  } else if (upiTransactionResponse?.data?.data?.response == '0') {
    finalTransactionStatus = 'success';
  } else {
    finalTransactionStatus = 'failed';
  }
  return finalTransactionStatus;
};

export const callFosIciciPayoutUPIApi = async (
  fosId,
  fosName,
  upiId,
  leadAllotmentDetails,
  transaction
) => {
  console.log('(fos) Inside callFosIciciPayoutUPIApi...');
  console.log('(fos) TRANSACTION OBJECT: ', transaction);
  console.log('(fos) icici ===', fosId);

  try {
    // Prepare payload for token generation
    const payload = {
      fosId,
      fosName,
      upiId,
      permissions: 'upi_transaction',
    };
    console.log('(fos) payload', payload);

    // Create JWT token
    const jwttoken = jwt.sign(payload, process.env.JWT_SECRET_FOS, {
      expiresIn: '1h',
    });

    // Prepare UPI transaction body
    const upiTransactionBody = JSON.stringify({
      'payee-va': upiId || '',
      amount: transaction.transactionValue || 0,
      'payee-name': fosName || '',
      remarks: 'none',
      fos_id: fosId || 0,
      reward_type: transaction.rewardType || 0,
      unit_id: leadAllotmentDetails.farvisionUnitId || 0,
      booking_id: leadAllotmentDetails.bookingId || 0,
      lead_allotment_id: transaction.additionalDetails.lead_allotment_relation_id || 0,
    });
    console.log('(fos) upiTransactionBody CREATEED: ', upiTransactionBody);

    // Call ICICI UPI Transaction API
    const upiTransactionResponse = await axios.post(
      process.env.FOS_ICICI_UPI_TRANSACTION_API_URL,
      upiTransactionBody,
      {
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${jwttoken}`,
        },
      }
    );
    console.log('(fos) upiTransactionResponse', upiTransactionResponse);
    console.log(
      `(fos) Transaction Response for Amount: ${transaction.transactionValue}`,
      upiTransactionResponse?.data
    );

    return upiTransactionResponse;
  } catch (error) {
    console.log('(fos) error.response.status: ', error.response.status);
    if (error.response.status === 503) {
      throw new Error('Transaction server is not responding.');
    }
    // console.error(`Error processing transaction for transaction:`, error.response ? error.response : error);
    // Optional: Continue with the next transaction or handle errors as needed
  }
};

export const hasManualZeroFE = async (fosId) => {
  try {
    const pool = await connectToFosDatabase();
    const result = await pool.request().input('fos_id', fosId) // Add the input parameter sql.Int,
      .query(`
        SELECT 
            CAST(l.is_manual AS INT) AS is_manual
        FROM 
            fos_points_history ph
        JOIN 
            fos_lead_allotments la
            ON ph.lead_allotment_relation_id = la.id
        JOIN 
            fos_leads l
            ON la.fos_lead_id = l.id
        WHERE ph.fos_user_id = @fos_id;
      `);

    // console.log('isManualZero result.recordset', result.recordset)

    // Check if any row has is_manual = 0
    const hasManualZero = result.recordset.some(
      (row) => row.is_manual === 0 || row.is_manual === 2
    );

    return hasManualZero;
  } catch (err) {
    console.error('(fos) Database query failed:', err);
    throw err;
  }
};

export const findFOSIdByUUID = async (fosId) => {
  // Step 1: Validate the fosId is a string (checking length to avoid empty strings)
  if (typeof fosId !== 'string' || fosId.trim() === '') {
    throw new Error('fosId must be a valid non-empty string.');
  }
  console.log('(fos) findFOSIdByUUID called with fosId:', fosId);
  // Step 2: Query the database to find the ID associated with the fosId
  try {
    const pool = await connectToFosDatabase();
    const result = await pool.request().input('fosId', sql.NVarChar, fosId) // Use sql.NVarChar for string fosId
      .query(`
        SELECT id FROM fos WHERE fos_sales_app_id = @fosId
      `);

    console.log("(fos) First record's id:", result);

    // Step 3: Check if we found a matching record || Handle NO RECORD case
    if (
      !result ||
      !result.recordsets ||
      result.recordsets.length === 0 ||
      result.recordsets[0].length === 0
    ) {
      console.warn(`(fos) No FOS found for fosId: ${fosId}`);
      return null;
    }

    // Step 4: Safe access
    const row = result.recordsets[0][0];

    if (!row.id) {
      console.warn(`(fos) FOS record exists but id missing for fosId: ${fosId}`);
      return null;
    }

    // Step 5: Return the found ID
    console.log('(fos) Found FOS id:', row.id);
    return row.id;
  } catch (err) {
    console.error('(fos) Database query failed:', err);
    throw err;
  }
};

export const getFosNameUpdatedByAdminRm = async (fosId) => {
  console.log('(fos) fos ID --->', fosId);

  try {
    let updatedfosNames;
    const pool = await connectToFosDatabase();
    const result = await pool.request().input('fosId', sql.Int, fosId) // Add the input parameter
      .query(`
        select distinct fos_bank_name from fos_bank_verification where fos_user_id = @fosId;
      `);

    // console.log('UPDATED NAMES ---> ', result.recordset);
    updatedfosNames = result.recordset;

    // RETURN SINGLE OR MULTIPLE NAMES IN ARRAY
    return updatedfosNames;
  } catch (err) {
    console.error('(fos) Error occured while fetching updated names: ', err);
    return [];
  }
};
