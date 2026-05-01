import sql from 'mssql';
import axios from 'axios';
import https from 'https';
import connectToFosDatabase from '../../db/dbFOSConfig.js';
import {
  findFOSIdByUUID,
  getFosFinalTransactionValueAndTDS,
  hasManualZeroFE,
} from '../../utils/fosWalletUtils.js';
import { WALLET_CONSTANTS } from '../../utils/constants.js';

export const getFosFinalRedeemableBalance = async (req, res) => {
  console.log('getFinalRedeemableBalance running...');
  const { fos_id } = req.query;
  // console.log('fosid', fos_id);

  try {
    // Step 1: Call the findFOSIdByUUID function to fetch the FOS ID from the database
    const fosIdFromDB = await findFOSIdByUUID(fos_id);
    if (!fosIdFromDB) {
      return res.status(404).json({
        success: false,
        message: 'FOS ID not found.',
      });
    }

    console.log('Found FOS ID in UPI: ', fosIdFromDB);

    const redeemablePointsArray = await calculateFosFinalRedeemablePointsFE(fosIdFromDB);
    console.log('redeemablePointsArray in getFinalRedeemableBalance: ', redeemablePointsArray);

    // Calculate the sum of points
    const finalRedeemableBalance = redeemablePointsArray.reduce((total, transaction) => {
      return total + (transaction.points || 0); // Ensure points is a number, default to 0 if undefined
    }, 0);

    let currentDayUPItransactionsTotal = 0;
    let pool = await connectToFosDatabase();
    console.log('getWalletTrasactionsByUserId Called .............');
    const currentDayUPItransactionsTotalQuery = await pool.request().query(`
          SELECT SUM(points) AS sumOfCurrentDateUpiTransactions
              FROM fos_points_history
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
    console.log('Error in getFinalRedeemableBalance: ', error.message);
    if (error.message == 'NO REWARD CONFIG FOUND') {
      return res.status(400).json({
        success: false,
        message: 'Reward Config Not Found. Please Contact your Sales Manager.',
      });
    }
    return res.status(400).json({
      success: false,
      message: 'Something went wrong while fetching finalRedeemableBalance',
    });
  }
};

const calculateFosFinalRedeemablePointsFE = async (fosId) => {
  // This function will calculate redeemable lead points
  console.log('fosId FE', fosId);

  // Return empty array if fosId or projectId is null.
  if (!fosId) {
    return [];
  }

  try {
    const isManualZero = await hasManualZeroFE(fosId);
    console.log('isManualZero', isManualZero);

    const calculatedAgreementPoints = await calculateRedeemableLeadAgreementPointsFE(fosId);
    console.log('calculatedAgreementPoints: ', calculatedAgreementPoints);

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

    let pool = await connectToFosDatabase();
    let ifHasLeadWithAgreementDone = await pool.request().input('fos_id', fosId || 0).query(`
          SELECT 1
          FROM 
              fos_points_history WITH (ROWLOCK, UPDLOCK)
          WHERE
              fos_user_id = @fos_id
              and type = 'credit' 
              and reward_type = 'lead_agreement_done'
              and status = 'approved'
      `);
    // console.log("ifHasLeadWithAgreementDone: ", ifHasLeadWithAgreementDone);

    let leadAgreementDoneFound = false;
    if (ifHasLeadWithAgreementDone?.recordset?.length > 0) {
      leadAgreementDoneFound = true;
    }
    console.log('(fos) leadAgreementDoneFound: ', leadAgreementDoneFound);

    // Combine all transactions into a single array
    const finalTransactions = [...agreementTransactions];

    // Calculate Actual transaction value and TDS, then return the final array of transactions
    return getFosFinalTransactionValueAndTDS(
      finalTransactions,
      WALLET_CONSTANTS.PAYMENT_TDS_PERCENTAGE || 10
    );
  } catch (error) {
    console.log('(fos) Error 1269 line: ', error);
    console.log('(fos) Error.message 12670 line: ', error.message);
    if (error.message == 'NO REWARD CONFIG FOUND') {
      console.log('Throwing error from 1272 Line.');
      throw new Error(error.message);
    }
  }
};

//NEW LOGIC
export const calculateRedeemableLeadAgreementPointsFE = async (fosId) => {
  console.log('(fos) calc redeem points FE', fosId);

  try {
    let pool = await connectToFosDatabase();

    // 1) Sum all credits and debits grouped by lead_allotment_relation_id   sql.Int,
    const queryResult = await pool.request().input('fos_id', fosId || 0).query(`  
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
      FROM fos_points_history
      WHERE
        fos_user_id = @fos_id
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
    console.error('(fos) Error: ', error);
    return [];
  }
};

export const getWalletBalanceByFosId = async (req, res) => {
  const { fos_id } = req.query;
  console.log('(fos) getWalletBanksByUserId', req.query);

  let pool = await connectToFosDatabase();
  try {
    // Step 1: Call the findFOSIdByUUID function to fetch the FOS ID from the database
    const fosIdFromDB = await findFOSIdByUUID(fos_id);
    if (!fosIdFromDB) {
      return res.status(404).json({
        success: false,
        message: 'FOS ID not found.',
      });
    }

    console.log('(fos) Found FOS ID in UPI: ', fosIdFromDB);

    const balanceQuery = await pool.request().input('fos_id', fosIdFromDB).query(`
        SELECT 
        SUM(CASE WHEN type = 'credit' AND (status = 'success' OR status = 'approved') THEN points ELSE 0 END) AS credited_points,
        SUM(CASE WHEN type = 'debit' AND (status = 'success' OR status = 'processing') THEN points ELSE 0 END) AS debited_points,
        SUM(CASE WHEN type = 'debit' AND (status = 'success' OR status = 'processing') THEN TDS ELSE 0 END) AS total_tds
        FROM [fos_points_history]
        WHERE fos_user_id = @fos_id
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

    console.log('(fos) creditPoints', balanceQuery.recordset[0]);

    const creditedBalance = parseFloat(creditPoints).toFixed(2);
    const debitedBalance = parseFloat(debitPoints).toFixed(2);
    const totalTDS = parseFloat(totalTDSPpoints).toFixed(2);
    let totalBalance = (creditedBalance - debitedBalance - totalTDS).toFixed(2);
    // If the sum is very close to zero, treat it as zero
    totalBalance = Math.abs(totalBalance) < 1e-10 ? 0 : totalBalance;

    console.log('(fos) totalBalance', totalBalance);
    console.log('(fos) debitPoints', debitPoints);
    console.log('(fos) totalTDSPpoints', totalTDSPpoints);

    if (totalBalance == null) {
      return res.status(404).json({ message: 'Error fetching balance' });
    }
    return res.status(200).json({ message: 'Success', data: { totalBalance } });
  } catch (err) {
    console.log('(fos) Error fetching fos wallet balance:', err);
    return res.status(500).json({ message: 'Internal server error' });
  }
};

export const getTotalPointsByFosId = async (req, res) => {
  const { fos_id } = req.query;
  console.log('(fos) getTotalPointsByFosId', fos_id);

  let pool = await connectToFosDatabase();
  try {
    // Step 1: Call the findFOSIdByUUID function to fetch the FOS ID from the database
    const fosIdFromDB = await findFOSIdByUUID(fos_id);
    if (!fosIdFromDB) {
      return res.status(404).json({
        success: false,
        message: 'FOS ID not found.',
      });
    }

    console.log('(fos) Found FOS ID in UPI: ', fosIdFromDB);

    const totalPointsQuery = await pool.request().input('fos_id', fosIdFromDB).query(`
        SELECT SUM(points) AS totalPoints FROM fos_points_history where fos_user_id = @fos_id AND type = 'credit'`);
    console.log('(fos) totalPointsQuery ----> ', totalPointsQuery);
    let totalPoints = parseFloat(
      totalPointsQuery?.recordset[0]?.totalPoints ? totalPointsQuery?.recordset[0]?.totalPoints : 0
    ).toFixed(2);
    console.log('(fos) totalPoints --> ', totalPoints);
    totalPoints = Math.abs(totalPoints) < 1e-10 ? 0 : totalPoints;
    console.log('(fos) totalPoints aftee math.abs --> ', totalPoints);
    if (!totalPoints) {
      console.log('(fos) Inside 404 block --> ');
      return res.status(404).json({ msg: 'Error fetching balance' });
    }
    console.log('(fos) Sending 200 --> ');
    return res.status(200).json({ msg: 'Success', data: { totalPoints } });
  } catch (err) {
    console.error('(fos) getTotalPointsByFosId', err);
    return res.status(500).json({ msg: 'Internal server error' });
  }
};

export const getWalletTrasactionsByFosId = async (req, res) => {
  const { fos_id } = req.query;
  console.log('(fos) getWalletTrasactionsByFosId', fos_id);

  let pool = await connectToFosDatabase();
  try {
    // Step 1: Call the findFOSIdByUUID function to fetch the FOS ID from the database
    const fosIdFromDB = await findFOSIdByUUID(fos_id);
    if (!fosIdFromDB) {
      return res.status(404).json({
        success: false,
        message: 'FOS ID not found.',
      });
    }

    console.log('(fos) Found FOS ID in UPI: ', fosIdFromDB);

    console.log('(fos) getWalletTrasactionsByUserId Called .............');
    const result = await pool.request().input('fos_id', fosIdFromDB).query(`
      SELECT 
    fph.status AS pointHistoryStatus,
    fph.id AS pointHistoryId,
    fph.*,
    t.*,
    la.*,
    l.id as leadId,
    l.name as leadName,
	  l.sales_app_lead_display_id as leadDisplayId
FROM 
    [fos_points_history] fph
LEFT JOIN 
    [fos_transactions] t ON fph.transaction_id = t.id
LEFT JOIN 
    [fos_lead_allotments] la ON fph.lead_allotment_relation_id = la.id
LEFT JOIN 
    [fos_leads] l ON l.id = la.fos_lead_id
WHERE 
    fph.fos_user_id = @fos_id
ORDER BY fph.id desc`);
    //fph.fos_id=${fos_id}
    if (!result) {
      return res.status(404).json({ msg: 'No tranctions Found ' });
    }

    return res.status(200).json({ msg: 'Success', data: result.recordset });
  } catch (err) {
    console.error('(fos) getWalletTransactionsFosId err', err);
    return res.status(500).json({ msg: 'Internal server error' });
  }
};
