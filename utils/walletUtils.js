import connectToDatabase from '../db/dbConfig.js';
import { WALLET_CONSTANTS } from './constants.js';
import jwt from 'jsonwebtoken';
import sql from 'mssql';
import axios from 'axios';
import { areNamesEquivalent, formatDateAddingFiveThirtyHoursBE } from './utils.js';
import {
  rnlRedeemPointsWhatsAppMessage,
  earlyPaymentPointsCreditWhatsapp,
  slabExpiryReminderWhatsapp,
  lastDayReminderWhatsapp,
  missedRewardNotificationWhatsapp,
  rewardAllocationSuccessWhatsapp,
  redemptionConfirmationWhatsapp,
} from '../apis/whatsAppApi.js';
import {
  earlyPaymentPointsCreditEmail,
  twoDaysBeforeInvoiceReminderEmail,
  dueDateInvoiceReminderEmail,
  rewardRedemptionEmail,
  rewardPointsNotCreditedEmail,
} from '../services/emailService.js';
import { logGlobalEvent } from '../controllers/LogController/logController.js';

const node_env = process.env.NODE_ENV;

export const calculateRedeemableBonusPoints = async (
  customerId,
  projectId,
  transaction,
  tds,
  user_role
) => {
  console.log('Inside calculateRedeemableBonusPoints....');
  // console.log("customerId, projectId, transaction --> ", customerId, projectId, transaction);
  //this function will calculate redeemable bonus points

  let initialRedeemBonus = 0;
  let profileCompleteBonus = 0;
  let welcomeBonus = 0;

  try {
    // let pool = await connectToDatabase();
    //Check points history to get bonus credited for the customer
    let QueryToGetCreditedBonus = await transaction.request().input('customerId', customerId || 0)
      .query(`
                SELECT
                    points
                FROM 
                    points_history WITH (ROWLOCK, UPDLOCK)
                WHERE
                    user_id = @customerId
                    and type = 'credit' 
                    and reward_type = 'bonus'
                    and status = 'approved';
            `);
    //console.log("QueryToGetCreditedBonus: ", QueryToGetCreditedBonus);

    const creditedBonus = QueryToGetCreditedBonus?.recordset[0]?.points || 0;

    //Check points history to check if initial_redeem_bonus is redeemed
    let pointsHistoryQuery = await transaction.request().input('customerId', customerId || 0)
      .query(`
                SELECT 1
                FROM points_history WITH (ROWLOCK, UPDLOCK)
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

    // console.log("initialRedeemBonusAlreadyRedeemed: ", initialRedeemBonusAlreadyRedeemed);

    //Check reward_config to check initial_redeem_bonus and Bonus configuration
    let initial_redeem_bonusQuery;

    if (['customer', 'dbo', 'user'].includes(user_role?.toLowerCase())) {
      initial_redeem_bonusQuery = await transaction.request().input('projectId', projectId || 0)
        .query(`
                    SELECT
                        project_id, reward_type, type, reward_percentage, reward_amount, is_disabled
                    FROM 
                        reward_config WITH (ROWLOCK, UPDLOCK)
                    WHERE
                        project_id = @projectId
                        AND type = 'initial_redeem_bonus'
                        AND is_disabled = 0
                        AND CAST(DATEADD(MINUTE, 330, GETDATE()) AS DATE) BETWEEN CAST(reward_start_date AS DATE) AND CAST(reward_end_date AS DATE);
                `);
    } else {
      initial_redeem_bonusQuery = await transaction
        .request()
        .input('projectId', projectId || 0)
        .input('user_role', user_role || '').query(`
                    SELECT
                        reward_type, type, reward_percentage, reward_amount, is_disabled
                    FROM 
                        reward_config WITH (ROWLOCK, UPDLOCK)
                    WHERE
                  
                         type = 'initial_redeem_bonus'
                        AND is_disabled = 0
                        AND CAST(DATEADD(MINUTE, 330, GETDATE()) AS DATE) BETWEEN CAST(reward_start_date AS DATE) AND CAST(reward_end_date AS DATE)
                        AND user_role = @user_role;
                `);
    }
    //console.log("initial_redeem_bonusQuery: ", initial_redeem_bonusQuery);

    const initialRedeemBonusRewardType = initial_redeem_bonusQuery?.recordset[0]?.reward_type;
    const initialRedeemBonusRewardPercentage =
      initial_redeem_bonusQuery?.recordset[0]?.reward_percentage;
    const initialRedeemBonusRewardAmount =
      initial_redeem_bonusQuery?.recordset[0]?.reward_amount || 0;
    //console.log("initialRedeemBonusRewardType: ", initialRedeemBonusRewardType);
    //console.log("initialRedeemBonusRewardType: ", initialRedeemBonusRewardPercentage);
    //console.log("initialRedeemBonusRewardType: ", initialRedeemBonusRewardAmount);

    //Calculate FIXED or PERCENTAGE initial_redeem_bonus
    if (initialRedeemBonusRewardType === 'fixed') {
      initialRedeemBonus = initialRedeemBonusRewardAmount;
    }
    if (initialRedeemBonusRewardType === 'percentage') {
      if (initialRedeemBonusRewardPercentage) {
        initialRedeemBonus = (initialRedeemBonusRewardPercentage / 100) * creditedBonus;
      } else {
        console.error(
          `Reward percentage not found for customerId: ${customerId}, projectId: ${projectId}`
        );
        initialRedeemBonus = 0; // Default value if percentage is missing.
      }
    }

    //console.log("initialRedeemBonus calculated from reward_config: ", initialRedeemBonus);

    //GET PROFILE COMPLETE BONUS CREDITED and DEBITED ENTRY FROM POINTS HISTORY
    // let QueryToGetProfileCompleteBonus = await transaction
    //     .request()
    //     .input("customerId", customerId || 0)
    //     .query(`
    //     SELECT
    //     SUM(CASE
    //             WHEN type = 'credit' AND status = 'approved'
    //             THEN points
    //             ELSE 0
    //         END) AS total_profile_complete_credit,
    //     SUM(CASE
    //             WHEN type = 'debit' AND (status = 'success' OR status = 'processing')
    //             THEN points
    //             ELSE 0
    //         END) AS total_profile_complete_debit
    //     FROM
    //     points_history WITH (ROWLOCK, UPDLOCK)
    //     WHERE
    //     user_id = @customerId
    //     AND reward_type = 'customer_profile_complete';
    //     `);
    // //console.log("QueryToGetProfileCompleteBonus: ", QueryToGetProfileCompleteBonus);

    // const profileCompleteBonusCredited = QueryToGetProfileCompleteBonus?.recordset[0].total_profile_complete_credit || 0;
    // const profileCompleteBonusDebited = QueryToGetProfileCompleteBonus?.recordset[0].total_profile_complete_debit || 0;
    // const redeemableProfileCompleteBonus = profileCompleteBonusCredited - profileCompleteBonusDebited;
    // profileCompleteBonus = redeemableProfileCompleteBonus;

    //GET WELCOME BONUS CREDITED and DEBITED ENTRY FROM POINTS HISTORY
    let QueryToGetWelcomeBonus = await transaction.request().input('customerId', customerId || 0)
      .query(`
            SELECT
            (SELECT MIN(points) as points
            FROM points_history WITH (ROWLOCK, UPDLOCK)
            WHERE user_id = @customerId 
              AND type = 'credit' 
              AND status = 'approved' 
              AND reward_type = 'bonus'
           ) AS total_bonus_credit,
        
            (SELECT MIN(points) as points
            FROM points_history WITH (ROWLOCK, UPDLOCK)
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
            points_history WITH (ROWLOCK, UPDLOCK)
        WHERE 
            user_id = @customerId;
            `);
    //console.log("QueryToGetWelcomeBonus: ", QueryToGetWelcomeBonus);

    const welcomeBonusCredited =
      (QueryToGetWelcomeBonus?.recordset[0].total_bonus_credit || 0) +
      (QueryToGetWelcomeBonus?.recordset[0].total_customer_profile_complete_credit || 0);
    const welcomeBonusDebited = QueryToGetWelcomeBonus?.recordset[0].total_welcome_bonus_debit || 0;
    const redeemableWelcomeBonus = welcomeBonusCredited - welcomeBonusDebited;
    welcomeBonus = redeemableWelcomeBonus;

    let finalBonus = 0;
    //Calculate final available bonus
    // if (initialRedeemBonusAlreadyRedeemed) {
    //console.log("initial already redeemed... Calculating final bonus...");
    finalBonus = welcomeBonus - initialRedeemBonus; // Always minus initialBonus value. As we are adding entries of bonus and initial bonus separately.
    console.log(`finalBonus = ${welcomeBonus} - ${initialRedeemBonus}`);
    // } else {
    // finalBonus = profileCompleteBonus + welcomeBonus - initialRedeemBonus; // Always minus initialBonus value. As we are adding entries of bonus and initial bonus separately.
    // //console.log(`finalBonus = ${profileCompleteBonus} + ${welcomeBonus} - ${initialRedeemBonus}`);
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
    console.error('error in calculate Bonus Points: ', error);
    //IF error occurs then return 0;
    return {
      bonus: 0,
    };
  }
};

// export const calculateRedeemableLeadAgreementPoints = async (
//   customerId,
//   transaction
// ) => {

//   // NEW LOGIC -------------------------
//   try {
//     // 1) Sum of all "lead_agreement_done" credits (grouped by lead_allotment_relation_id)
//     //    We might need them individually if we do a breakdown, or we can sum them up.
//     const creditQuery = await transaction
//       .request()
//       .input("customerId", customerId).query(`
//         SELECT
//             lead_allotment_relation_id,
//             SUM(points) AS total_credited
//         FROM points_history
//         WHERE user_id = @customerId
//           AND [type] = 'credit'
//           AND reward_type = 'lead_agreement_done'
//           AND [status] = 'approved'
//         GROUP BY lead_allotment_relation_id
//       `);

//     const creditRows = creditQuery.recordset;
//     console.log("creditQuery.recordset --> ", creditQuery.recordset);

//     // Example: [ { lead_allotment_relation_id: 87, total_credited: 75000 }, ... ]

//     // 2) Sum of all "lead_agreement_done" debits
//     //    We'll also note the TDS if needed.
//     //    Alternatively, you might store "points + TDS" in a single column.
//     const debitQuery = await transaction
//       .request()
//       .input("customerId", customerId).query(`
//         SELECT
//           lead_allotment_relation_id,
//           SUM(points) AS total_debited
//         FROM points_history
//         WHERE user_id = @customerId
//           AND [type] = 'debit'
//           AND reward_type = 'lead_agreement_done'
//           AND ([status] = 'success' OR [status] = 'processing')
//         GROUP BY lead_allotment_relation_id
//       `);

//     const debitRows = debitQuery.recordset;
//     console.log("debitQuery.recordset--> ", debitQuery.recordset);

//     // Example: [ { lead_allotment_relation_id: 87, total_debited: 75000 }, ... ]

//     // 3) Check the newly created points_redeem_breakdown to ensure a lead allotment
//     //    hasn't already been used for redemption. We only do this if you store
//     //    a row in points_redeem_breakdown for each lead allotment that was redeemed.
//     //
//     //    For example:
//     const breakdownQuery = await transaction
//       .request()
//       .input("customerId", customerId).query(`
//         SELECT
//           rbd.lead_allotment_id
//         FROM points_redeem_breakdown rbd
//         JOIN points_history ph ON ph.id = rbd.debit_transaction_id
//         WHERE ph.user_id = @customerId
//           AND ph.reward_type = 'lead_agreement_done'
//           AND ph.[type] = 'debit'
//           AND (ph.[status] = 'success' OR ph.[status] = 'processing')
//       `);

//     const alreadyRedeemedSet = new Set(
//       breakdownQuery.recordset.map((row) => row.lead_allotment_id)
//     );
//     // Now we have a set of lead_allotment IDs that have already been redeemed

//     // 4) Combine the logic:
//     //    For each lead_allotment_relation_id, figure out net = credited - debited
//     //    Then skip if lead_allotment_relation_id is in `alreadyRedeemedSet`.
//     let totalRedeemable = 0;

//     for (const creditRow of creditRows) {
//       const allotmentId = creditRow.lead_allotment_relation_id;
//       const credited = creditRow.total_credited || 0;

//       // Find matching debit row if present
//       const matchingDebit = debitRows.find(
//         (d) => d.lead_allotment_relation_id === allotmentId
//       );
//       const debited = matchingDebit ? matchingDebit.total_debited : 0;

//       // Net points for this lead allotment
//       const netPoints = credited - debited;

//       // If netPoints > 0 and it's not already fully redeemed in points_redeem_breakdown,
//       // we consider it available for redemption in a new lumpsum.
//       if (netPoints > 0 && !alreadyRedeemedSet.has(allotmentId)) {
//         totalRedeemable += netPoints;
//       }
//     }

//     // 5) Return final result as an array with one object
//     return [
//       {
//         rewardType: "lead_agreement_done",
//         points: totalRedeemable,
//         transactionValue: 0,
//         tds: 0,
//         additionalDetails: {},
//       },
//     ];
//   } catch (error) {
//     console.error("error in calculate Agreement Points: ", error?.message);
//     return [];
//   }
// };
export const calculateRedeemableLeadAgreementPoints = async (customerId, transaction) => {
  try {
    // 1) Sum of all "lead_agreement_done" credits (grouped by lead_allotment_relation_id)
    const creditQuery = await transaction.request().input('customerId', customerId).query(`
        SELECT
          lead_allotment_relation_id,
          SUM(points) AS total_credited
        FROM points_history
        WHERE user_id = @customerId
          AND [type] = 'credit'
          AND reward_type = 'lead_agreement_done'
          AND [status] = 'approved'
        GROUP BY lead_allotment_relation_id
      `);

    const creditRows = creditQuery.recordset || [];
    console.log('creditQuery.recordset --> ', creditRows);

    // 2) Sum of all "lead_agreement_done" debits (grouped by lead_allotment_relation_id)
    const debitQuery = await transaction.request().input('customerId', customerId).query(`
        SELECT
          rbd.lead_allotment_id AS lead_allotment_relation_id,
          SUM(rbd.points) AS total_redeemed
        FROM points_redeem_breakdown rbd
        JOIN points_history ph_debit
          ON ph_debit.id = rbd.points_history_debit_id
        WHERE ph_debit.user_id = @customerId
          AND ph_debit.reward_type = 'lead_agreement_done'
          AND ph_debit.[type] = 'debit'
          AND ph_debit.[status] IN ('success','processing')
        GROUP BY rbd.lead_allotment_id
      `);

    const debitRows = debitQuery.recordset || [];
    console.log('debitQuery.recordset --> ', debitRows);

    const redeemedMap = new Map(
      debitRows.map((r) => [r.lead_allotment_relation_id, Number(r.total_redeemed) || 0])
    );

    // 3) Check points_redeem_breakdown to ensure a lead allotment
    //    hasn't already been fully redeemed in a lumpsum DEBIT.
    // const breakdownQuery = await transaction.request().input('customerIdBreakdown', customerId)
    //   .query(`
    //     SELECT
    //       rbd.lead_allotment_id
    //     FROM points_redeem_breakdown rbd
    //     JOIN points_history ph ON ph.id = rbd.points_history_debit_id
    //     WHERE ph.user_id = @customerIdBreakdown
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

      const credited = Number(creditRow.total_credited) || 0;

      // Match with debit row if present
      // const matchingDebit = debitRows.find((d) => d.lead_allotment_relation_id === allotmentId);
      // const debited = matchingDebit ? matchingDebit.total_debited : 0;
      const debited = redeemedMap.get(allotmentId) || 0;

      const netPoints = credited - debited;

      console.log('netPoints', netPoints);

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

    const minSlabValue = await getMinimumValueForSlabPoints(transaction);
    console.log('minSlabValue received from function --------------------------> ', minSlabValue);

    if (minSlabValue === undefined) {
      throw new Error('minSlabValue is undefined.');
    }

    const isAgreementPointsLessThanMinSlabFound = redeemablePointsArray.some(
      (agreementObj) => agreementObj.points < minSlabValue
    );
    if (isAgreementPointsLessThanMinSlabFound) {
      throw new Error('----ERROR----Agreement points less than MinSlab Value Found.----ERROR-----');
    }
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
    console.error('error in calculate Agreement Points: ', error?.message);
    return [];
  }
};

export const calculatedRedeemableNewBuyerDiscountPoints = async (customerId, transaction) => {
  try {
    const exceptionCustomerIds = [
      21141, 14501, 22904, 22896, 34230, 23384, 14951, 14840, 14626, 22703,
    ];
    const request = transaction.request().input('customerId', customerId);

    // Check if this new customer has history of being someone's lead in past and has agreement done.
    if (exceptionCustomerIds.indexOf(customerId) === -1) {
      const customerHistoryQuery = await request.query(`
      select cbu.unit_id,cbu.PAN from customer_bookings_units cbu 
        left join lead_allotments la on la.farvisionUnitId = cbu.unit_id
      where
        cbu.customer_id = @customerId 
        and la.status = 'Agreement Done'
        and la.booking_id IS NOT NULL
        and la.booking_id <> 0
      `);
      console.log(
        'customerHistoryQuery Result -------------> ',
        customerHistoryQuery?.recordset[0]
      );

      if (customerHistoryQuery?.recordset?.length === 0) {
        console.error(
          "Customer has no history of being someone's lead in past and has agreement done."
        );
        throw new Error(
          "Customer has no history of being someone's lead in past and has agreement done."
        );
      }
    }

    // Fetch latest approved credit per lead_allotment_relation_id
    const creditedQuery = await request.query(`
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
    const debitedQuery = await request.query(`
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
      if (creditMap[row.lead_allotment_relation_id]) {
        creditMap[row.lead_allotment_relation_id].debitedPoints = row.total_debited || 0;
        creditMap[row.lead_allotment_relation_id].tds = row.total_tds || 0;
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

export const calculatedRedeemableExistingBuyerDiscountPoints = async (customerId, transaction) => {
  try {
    const request = transaction.request().input('customerId', customerId);

    // Fetch latest approved credit per lead_allotment_relation_id
    const creditedQuery = await request.query(`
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
    const debitedQuery = await request.query(`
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

export const calculateRedeemableUnitBonusPoints = async (customerId, transaction) => {
  try {
    let getBalanceOfUnitBonus = await transaction.request().input('customerId', customerId || 0)
      .query(`
                SELECT 
                    unit_type_bonus_amount
                FROM
                    customers
                WHERE
                    id = @customerId;
            `);
    console.log('getBalanceOfUnitBonus: ', getBalanceOfUnitBonus);
    const unit_type_bonus_amount = getBalanceOfUnitBonus?.recordset[0]?.unit_type_bonus_amount || 0;

    let CreditedUnitBonusPointsQuery = await transaction
      .request()
      .input('customerId', customerId || 0).query(`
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
    console.log('CreditedUnitBonusPointsQuery: ', CreditedUnitBonusPointsQuery);

    const total_credited_unit_bonus_points =
      CreditedUnitBonusPointsQuery?.recordset[0]?.total_credited_points || 0;
    const total_debited_unit_bonus_points =
      CreditedUnitBonusPointsQuery?.recordset[0]?.total_debited_points || 0;
    const finalRedeemableUnitBonusPoints =
      total_credited_unit_bonus_points - total_debited_unit_bonus_points;
    console.log('total_credited_unit_bonus_points: ', total_credited_unit_bonus_points);
    console.log('total_debited_unit_bonus_points: ', total_debited_unit_bonus_points);
    console.log('finalRedeemableUnitBonusPoints: ', finalRedeemableUnitBonusPoints);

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

export const calculateRedeemableEarlyPaymentRewardPoints = async (customerId, transaction) => {
  try {
    let earlyPaymentRewardPointsQuery = await transaction
      .request()
      .input('customerId', customerId || 0).query(`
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

export const calculateFinalRedeemablePoints = async (
  customerId,
  projectId,
  transaction,
  tds,
  user_role
) => {
  // This function will calculate redeemable lead points
  // console.log('tds in calculateFinalRedeemablePoints', tds);
  // Return empty array if customerId or projectId is null.
  if (['customer', 'dbo', 'user'].includes(user_role?.toLowerCase())) {
    if (!customerId || !projectId) {
      return [];
    }
  }
  try {
    let calculatedUnitBonusPoints = [];
    let earlyPaymentRewardPoints = [];

    // Check if the customer has a isManual 0 OR 2
    const isManualZero = await hasManualZero(customerId, transaction);
    console.log('isManualZero', isManualZero);
    const calculatedBonusPoints = await calculateRedeemableBonusPoints(
      customerId,
      projectId,
      transaction,
      tds,
      user_role
    );
    const calculatedAgreementPoints = await calculateRedeemableLeadAgreementPoints(
      customerId,
      transaction
    );
    const calculatedNewBuyerDiscountPoints = await calculatedRedeemableNewBuyerDiscountPoints(
      customerId,
      transaction
    );
    const calculatedExistingBuyerDiscountPoints =
      await calculatedRedeemableExistingBuyerDiscountPoints(customerId, transaction);
    console.log('calculatedAgreementPoints: ', calculatedAgreementPoints);
    console.log('calculatedNewBuyerDiscountPoints: ', calculatedNewBuyerDiscountPoints);
    console.log('calculatedExistingBuyerDiscountPoints: ', calculatedExistingBuyerDiscountPoints);

    if (
      Array.isArray(calculatedAgreementPoints) &&
      calculatedAgreementPoints.length > 0 &&
      calculatedAgreementPoints[0]?.points > 0 &&
      isManualZero
    ) {
      console.log('------Agreement Points Found... CALCULATING UNIT_BONUS------');
      calculatedUnitBonusPoints = await calculateRedeemableUnitBonusPoints(customerId, transaction);
    }

    if (
      Array.isArray(calculatedAgreementPoints) &&
      calculatedAgreementPoints.length > 0 &&
      calculatedAgreementPoints[0]?.points > 0
    ) {
      earlyPaymentRewardPoints = await calculateRedeemableEarlyPaymentRewardPoints(
        customerId,
        transaction
      );
    }
    console.log('calculatedBonusPoints: ', calculatedBonusPoints);

    // // Prepare the agreement transactions
    // const agreementTransactions = calculatedAgreementPoints.map((agreement) => ({
    //   rewardType: "lead_agreement_done",
    //   points: agreement.points,
    //   transactionValue: 0,
    //   tds: 0,
    //   additionalDetails: {
    //     lead_allotment_relation_id: agreement.lead_allotment_relation_id,
    //   },
    // }));

    // console.log("agreementTransactions: ", agreementTransactions);

    // Prepare the bonus transactions, but include only if there are agreement transactions
    let ifHasLeadWithAgreementDone = await transaction
      .request()
      .input('customerId', customerId || 0).query(`
                SELECT 1
                FROM 
                    points_history WITH (ROWLOCK, UPDLOCK)
                WHERE
                    user_id = @customerId
                    and type = 'credit' 
                    and reward_type = 'lead_agreement_done'
                    and status = 'approved'
            `);
    console.log('ifHasLeadWithAgreementDone: ', ifHasLeadWithAgreementDone);

    let leadAgreementDoneFound = false;
    if (ifHasLeadWithAgreementDone?.recordset?.length > 0) {
      leadAgreementDoneFound = true;
    }
    console.log('leadAgreementDoneFound: ', leadAgreementDoneFound);

    const bonusTransactions = Object.entries(calculatedBonusPoints || {})
      .filter(([rewardType]) => rewardType !== 'bonus' || leadAgreementDoneFound)
      .map(([rewardType, points]) => ({
        rewardType,
        points,
        transactionValue: 0,
        tds: 0,
        additionalDetails: {},
      }));

    // Combine all transactions into a single array
    const finalTransactions = [
      ...bonusTransactions,
      ...calculatedAgreementPoints,
      ...calculatedUnitBonusPoints,
      ...calculatedNewBuyerDiscountPoints,
      ...calculatedExistingBuyerDiscountPoints,
      ...earlyPaymentRewardPoints,
    ];

    // console.log("---------------------------------------finalTransactions------------------------------------------");
    // console.log("finalTransactions: ", finalTransactions);
    // console.log("---------------------------------------finalTransactions ENDS HERE------------------------------------------");

    // Calculate Actual transaction value and TDS, then return the final array of transactions
    return getFinalTransactionValueAndTDS(
      finalTransactions,
      // WALLET_CONSTANTS.PAYMENT_TDS_PERCENTAGE || 10
      tds
    );
  } catch (error) {
    console.error('Error: ', error);
    return [];
  }
};

// This function calculates the final transaction value and TDS (Tax Deducted at Source) for each transaction.
export const getFinalTransactionValueAndTDS = async (finalTransactions, TDS_PERCENTAGE) => {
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

// export const addPointsRedeemBreakdownRecords = async (
//   customerId,
//   debitTransactionId,
//   sqlTransactionObj
// ) => {
//   console.log("---------- INSIDE addPointsRedeemBreakdownRecords -----------");

//   try {
//     // 1) Summarize credited points for lead_agreement_done
//     const creditResult = await sqlTransactionObj
//       .request()
//       .input("customerId", sql.Int, customerId)
//       .query(`
//         SELECT
//           lead_allotment_relation_id,
//           SUM(points) AS total_credited
//         FROM points_history
//         WHERE user_id = @customerId
//           AND [type] = 'credit'
//           AND reward_type = 'lead_agreement_done'
//           AND [status] = 'approved'
//         GROUP BY lead_allotment_relation_id
//       `);

//     const creditRows = creditResult.recordset || [];
//   console.log("---------- creditRows ----------- ", creditRows);

//     // 2) Summarize debited points for lead_agreement_done
//     const debitResult = await sqlTransactionObj
//       .request()
//       .input("customerId", sql.Int, customerId)
//       .query(`
//         SELECT
//           lead_allotment_relation_id,
//           SUM(points) AS total_debited
//         FROM points_history
//         WHERE user_id = @customerId
//           AND [type] = 'debit'
//           AND reward_type = 'lead_agreement_done'
//           AND ([status] = 'success' OR [status] = 'processing')
//         GROUP BY lead_allotment_relation_id
//       `);

//     const debitRows = debitResult.recordset || [];
//     console.log("---------- debitRows ----------- ", debitRows);
//     // Convert into map for easy lookup if desired
//     // e.g. { [allotmentId]: total_credited }
//     // but we can also just find() it in an array

//     let breakdownCount = 0;
//     console.log("---------- STARTING LOOP ----------- ", debitRows);

//     // 3) For each credit row, find net = total_credited - total_debited
//     for (const cRow of creditRows) {
//       const allotmentId = cRow.lead_allotment_relation_id;
//       const credited = cRow.total_credited || 0;

//       // Find matching debit row
//       const dRow = debitRows.find(
//         (item) => item.lead_allotment_relation_id === allotmentId
//       );
//       const debited = dRow ? dRow.total_debited || 0 : 0;

//       const netPoints = credited - debited;

//       // If netPoints > 0, we still have points to redeem from this allotment
//       if (netPoints > 0) {
//         // 4) Insert into points_redeem_breakdown referencing the lumpsum debit
//         await sqlTransactionObj
//           .request()
//           .input("debit_transaction_id", sql.Int, debitTransactionId)
//           .input("lead_allotment_id", sql.Int, allotmentId)
//           .input("user_id", sql.Int, customerId)
//           .input("points", sql.Int, netPoints)
//           .input("reward_type", sql.VarChar(255), "lead_agreement_done")
//           .input("sub_reward_type", sql.VarChar(255), null)  // or 'difference' if partial
//           .query(`
//             INSERT INTO points_redeem_breakdown (
//               debit_transaction_id,
//               lead_allotment_id,
//               user_id,
//               points,
//               reward_type,
//               sub_reward_type
//             )
//             VALUES (
//               @debit_transaction_id,
//               @lead_allotment_id,
//               @user_id,
//               @points,
//               @reward_type,
//               @sub_reward_type
//             );
//           `);

//         breakdownCount++;
//       }
//     }

//     return {
//       success: true,
//       breakdownCount
//     };
//   } catch (error) {
//     console.error("Error in addPointsRedeemBreakdownRecords:", error);
//     throw error;
//   }
// };

export const addPointsRedeemBreakdownRecords = async (
  customerId,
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
      .input('customerId', sql.Int, customerId)
      .input('leadAllotmentId', sql.Int, lead_allotment_relation_id).query(`
        SELECT
          ph.id AS points_history_credit_id,
          ph.lead_allotment_relation_id,
          ph.points,
          ph.sub_reward_type,
          ph.user_id,
          ph.reward_type
        FROM points_history ph
        WHERE ph.user_id = @customerId
          AND ph.lead_allotment_relation_id = @leadAllotmentId
          AND ph.[type] = 'credit'
          AND ph.reward_type = 'lead_agreement_done'
          AND ph.[status] = 'approved';
      `);

    const creditRows = creditRowsResult.recordset || [];
    console.log('Found credit rows:', creditRows.length);

    // If no matching rows, just return
    if (creditRows.length === 0) {
      console.log('No credit rows found for this lead_allotment_relation_id. Skipping insertion.');
      return { success: true, breakdownCount: 0 };
    }

    // 3) Calculate total expected points for just this lead_allotment_relation_id
    const totalPointsExpectedResult = await sqlTransactionObj
      .request()
      .input('customerId', sql.Int, customerId)
      .input('leadAllotmentId', sql.Int, lead_allotment_relation_id).query(`
        SELECT SUM(points) AS totalExpectedPoints
        FROM points_history
        WHERE user_id = @customerId
          AND lead_allotment_relation_id = @leadAllotmentId
          AND [type] = 'credit'
          AND reward_type = 'lead_agreement_done'
          AND [status] = 'approved';
      `);

    const totalPointsExpected = totalPointsExpectedResult.recordset[0].totalExpectedPoints || 0;
    console.log(`Total Expected Points from points_history: ${totalPointsExpected}`);

    // 4) Calculate how many points have already been inserted for this lead_allotment_relation_id
    const totalPointsInsertedResult = await sqlTransactionObj
      .request()
      .input('customerId', sql.Int, customerId)
      .input('leadAllotmentId', sql.Int, lead_allotment_relation_id).query(`
        SELECT SUM(points) AS totalInsertedPoints
        FROM points_redeem_breakdown
        WHERE user_id = @customerId
          AND lead_allotment_id = @leadAllotmentId;
      `);

    const totalPointsInserted = totalPointsInsertedResult.recordset[0].totalInsertedPoints || 0;
    console.log(
      `Total Points Already Inserted for lead_allotment_relation_id=${lead_allotment_relation_id}: ${totalPointsInserted}`
    );

    // If we've already inserted enough points for this allotment ID, skip
    if (totalPointsInserted >= totalPointsExpected) {
      console.log(
        'All required points for this lead_allotment_relation_id are already inserted. Skipping insert.'
      );
      return { success: true, breakdownCount: 0 };
    }

    // 5) Insert only non-duplicate rows for this lead_allotment_relation_id using WHERE NOT EXISTS
    // const insertQuery = `
    //   INSERT INTO points_redeem_breakdown (
    //     points_history_debit_id,
    //     points_history_credit_id,
    //     lead_allotment_id,
    //     user_id,
    //     points,
    //     reward_type,
    //     sub_reward_type
    //   )
    //   SELECT
    //     @points_history_debit_id,
    //     ph.id,
    //     ph.lead_allotment_relation_id,
    //     ph.user_id,
    //     ph.points,
    //     ph.reward_type,
    //     ph.sub_reward_type
    //   FROM points_history ph
    //   WHERE ph.user_id = @customerId
    //     AND ph.lead_allotment_relation_id = @leadAllotmentId
    //     AND ph.[type] = 'credit'
    //     AND ph.reward_type = 'lead_agreement_done'
    //     AND ph.[status] = 'approved'
    //     AND NOT EXISTS (
    //       SELECT 1
    //       FROM points_redeem_breakdown prb
    //       WHERE prb.points_history_debit_id = @points_history_debit_id
    //         AND prb.lead_allotment_id = ph.lead_allotment_relation_id
    //     );
    // `;

    const insertQuery = `
  ;WITH credit_rows AS (
    SELECT
      ph.id AS credit_id,
      ph.lead_allotment_relation_id,
      ph.user_id,
      ph.points,
      ph.reward_type,
      ph.sub_reward_type
    FROM points_history ph
    WHERE ph.user_id = @customerId
      AND ph.lead_allotment_relation_id = @leadAllotmentId
      AND ph.[type] = 'credit'
      AND ph.reward_type = 'lead_agreement_done'
      AND ph.[status] = 'approved'
  ),
  redeemed_per_credit AS (
    SELECT
      prb.points_history_credit_id AS credit_id,
      SUM(prb.points) AS redeemed_points
    FROM points_redeem_breakdown prb
    WHERE prb.user_id = @customerId
    GROUP BY prb.points_history_credit_id
  )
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
    cr.credit_id,
    cr.lead_allotment_relation_id,
    cr.user_id,
    -- Insert only the remaining portion (usually equals cr.points unless partially redeemed earlier)
    (cr.points - ISNULL(rpc.redeemed_points, 0)) AS points,
    cr.reward_type,
    cr.sub_reward_type
  FROM credit_rows cr
  LEFT JOIN redeemed_per_credit rpc
         ON rpc.credit_id = cr.credit_id
  WHERE
    -- only credits that still have remaining > 0
    (cr.points - ISNULL(rpc.redeemed_points, 0)) > 0

    -- don't insert the same credit row again for THIS debit
    AND NOT EXISTS (
      SELECT 1
      FROM points_redeem_breakdown prb_same_debit
      WHERE prb_same_debit.points_history_debit_id = @points_history_debit_id
        AND prb_same_debit.points_history_credit_id = cr.credit_id
    );
`;

    const insertResult = await sqlTransactionObj
      .request()
      .input('points_history_debit_id', sql.Int, debitTransactionId)
      .input('customerId', sql.Int, customerId)
      .input('leadAllotmentId', sql.Int, lead_allotment_relation_id)
      .query(insertQuery);

    console.log(`Inserted ${insertResult.rowsAffected} rows into points_redeem_breakdown.`);

    return {
      success: true,
      breakdownCount: insertResult.rowsAffected[0] || 0,
    };
  } catch (error) {
    console.error('Error in addPointsRedeemBreakdownRecords:', error);
    throw error;
  }
};

// /////////////////////////////-->>>>>New Add Points Logic Starts Here<<<<<--//////////////////////////////////////

export const addTransactionPendingRecord = async (
  valuesForInsertQuery,
  sqlTransactionObj,
  transactionMethod
) => {
  console.log('valuesForInsertQuery --> ', valuesForInsertQuery);
  console.log('transactionMethod --> ', transactionMethod);
  // //console.log("transaction: ", sqlTransactionObj); // Debugging step
  const {
    customerId,
    customerName,
    upiId,
    beneAccNo,
    beneIFSC,
    transactionValue,
    rewardType,
    tds,
    additionalDetails: { lead_allotment_relation_id },
  } = valuesForInsertQuery;
  console.log('tds --> ', tds);

  // if (
  //   rewardType === "lead_agreement_done" &&
  //   !(lead_allotment_relation_id > 0)
  // ) {
  //   console.log("LEAD_ALLOTMENT_RELATION_ID NOT FOUND or INCORRECT");
  //   throw new Error(
  //     "Something went wrong while inserting pending transaction queries."
  //   );
  // }

  try {
    // Request for transaction table insert
    let requestForTransaction = sqlTransactionObj.request();

    // Insert into the transactions table
    let transactionsTableInsertPendingStatusQuery =
      await // .transaction(sqlTransactionObj)  // Bind transaction here
      requestForTransaction
        .input('user_id', sql.Int, customerId)
        .input('transaction_type', transactionMethod)
        .input('payee_va', sql.VarChar, transactionMethod === 'UPI' ? upiId : null)
        .input('payee_name', sql.VarChar, customerName || 'NA')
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
                insert into transactions
                    (user_id, transaction_type, payee_va, payee_name, amount, account_number, ifsc, unique_id, icici_success,
                    response_code, message, status, UTR, upi_trans_log_id, req_id, error_code, response_obj, transaction_date)
                OUTPUT inserted.id, inserted.transaction_date
                VALUES
                    (@user_id, @transaction_type, @payee_va, @payee_name, @amount, @account_number, @ifsc, @unique_id, @icici_success,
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
          .input('user_id', sql.Int, customerId)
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
                    insert into points_history 
                        (user_id, lead_allotment_relation_id, points, bank_id, customer_booking_unit_id,
                        [type], reward_type, bonus_debited, transaction_type, transaction_date, transaction_id, [status],
                        TDS)
                    OUTPUT inserted.id
                    VALUES
                        (@user_id, @lead_allotment_relation_id, @points, @bank_id, @customer_booking_unit_id,
                        @type, @reward_type, @bonus_debited, @transaction_type, GETDATE(), @transaction_id, @status,
                        @TDS)
                `);
      console.log('Insert Query pointsHistoryQueryResult: ', pointsHistoryQueryResult.recordset[0]);
    }

    // If everything succeeded, return the transaction ID
    return {
      transactionTableRowId: transactionsTableInsertPendingStatusQuery?.recordset[0]?.id || 0,
      pointsHistoryTableRowId: pointsHistoryQueryResult?.recordset[0]?.id || 0,
    };
  } catch (error) {
    console.log('Pending record inserting Error: ', error);
    // Handle any errors and ensure that transaction is rolled back in the calling function (processRedeemPointsUPITransaction)
    return {
      transactionTableRowId: 0,
      pointsHistoryTableRowId: 0,
    };
  }
};

export const getFinalTransactionStatus = async (upiTransactionResponse) => {
  let finalTransactionStatus = 'processing';
  if (node_env == 'sandbox' || node_env == 'development') {
    console.log(' upiTransactionResponse inside dev/sandbox --> ');
    finalTransactionStatus = 'success';
  } else if (upiTransactionResponse?.data?.data?.response == '0') {
    console.log(' upiTransactionResponse inside response 0 --> ');
    finalTransactionStatus = 'success';
  } else if (
    upiTransactionResponse?.data?.data?.response !== undefined &&
    upiTransactionResponse?.data?.data?.response !== null
  ) {
    console.log(' upiTransactionResponse inside response not 0 --> ');
    finalTransactionStatus = 'failed';
  }
  return finalTransactionStatus;
};

export const getFinalTransactionStatusIMPS = async (impsTransactionResponse) => {
  console.log('getFinalTransactionStatusIMPS  called....');
  console.log(
    ' impsTransactionResponse?.data?.data?.ActCode --> ',
    impsTransactionResponse?.data?.data?.ActCode
  );
  let finalTransactionStatus = 'processing';

  if (node_env == 'sandbox' || node_env == 'development') {
    console.log(' impsTransactionResponse inside dev/sandbox --> ');
    finalTransactionStatus = 'success';
  } else if (impsTransactionResponse?.data?.data?.ActCode == '0') {
    console.log(' impsTransactionResponse inside ActCode 0 --> ');
    finalTransactionStatus = 'success';
  } else if (
    impsTransactionResponse?.data?.data?.ActCode !== undefined &&
    impsTransactionResponse?.data?.data?.ActCode !== null
  ) {
    console.log(' impsTransactionResponse inside ActCode not 0 --> ');
    finalTransactionStatus = 'failed';
  }
  return finalTransactionStatus;
};

export const updateTransactionRecords = async (
  upiId,
  upiTransactionResponse,
  transaction,
  transactionResults,
  sqlTransactionObj
) => {
  let transactionsTableQueryResult, UpdatePointsHistoryQueryResult;

  try {
    const finalTransactionStatus = await getFinalTransactionStatus(upiTransactionResponse);
    console.log('finalTransactionStatus: ', finalTransactionStatus);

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
                UPDATE transactions 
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
                    UPDATE points_history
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
    console.error('Error in updateTransactionRecords:', error);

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

export const updateTransactionRecordsIMPS = async (
  customerName,
  beneAccNo,
  beneIFSC,
  impsTransactionResponse,
  transaction,
  transactionResults,
  sqlTransactionObj
) => {
  let transactionsTableQueryResult, UpdatePointsHistoryQueryResult;

  try {
    const finalTransactionStatus = await getFinalTransactionStatusIMPS(impsTransactionResponse);
    console.log('finalTransactionStatus: ', finalTransactionStatus);

    // Update imps transaction details in transactions table
    transactionsTableQueryResult = await sqlTransactionObj
      .request()
      // .input("user_id", sql.Int, customerId)
      .input('transaction_type', 'IMPS')
      .input('payee_va', null)
      .input('payee_name', impsTransactionResponse?.data?.data?.BeneName || customerName)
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
                UPDATE transactions 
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
                    UPDATE points_history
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
    console.error('Error in updateTransactionRecords:', error);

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

export const addTransactionPendingRecords = async (
  customerId,
  customerName,
  transactionMethod,
  beneAccNo,
  beneIFSC,
  upiId,
  finalRedeemablePointsWithTDS,
  sqlTransactionObj
) => {
  console.log('addTransactionPendingRecords called...');
  try {
    for (const transaction of finalRedeemablePointsWithTDS) {
      // Prepare values for the insert query
      const valuesForInsertQuery = {
        customerId,
        customerName,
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
      const { transactionTableRowId, pointsHistoryTableRowId } = await addTransactionPendingRecord(
        valuesForInsertQuery,
        sqlTransactionObj,
        transactionMethod
      );
      console.log('transactionTableRowId received: ', transactionTableRowId);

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

      if (transaction?.rewardType === 'lead_agreement_done') {
        const pointsRedeemBreakdownAdded = await addPointsRedeemBreakdownRecords(
          customerId,
          pointsHistoryTableRowId,
          valuesForInsertQuery?.additionalDetails,
          sqlTransactionObj
        );
        if (!pointsRedeemBreakdownAdded) {
          throw new Error('Something went wrong while addPointsRedeemBreakdownRecords...');
        }
      }

      // Add transactionTableRowId to the current transaction object
      transaction.transactionTableRowId = transactionTableRowId;
    }
    // return true if all records inserted.
    return true;
  } catch (error) {
    console.log('error: ', error);
    return false;
  }
};

export const getLeadAllotmentDetails = async (allotmentId, sqlTransactionObj) => {
  console.log('Inside getLeadAllotmentDetails...');
  console.log('allotmentId received: ', allotmentId);
  try {
    let leadAllotmentDetailsQuery = await sqlTransactionObj
      .request()
      .input('allotmentId', sql.Int, allotmentId || 0).query(`
                select 
                    farvisionUnitId, booking_id
                from
                    lead_allotments WITH (ROWLOCK, UPDLOCK)
                where
                    id = @allotmentId
            `);
    console.log('farvisionUnitId: ', leadAllotmentDetailsQuery?.recordset[0]?.farvisionUnitId);
    console.log('bookingId: ', leadAllotmentDetailsQuery?.recordset[0]?.booking_id);
    return {
      farvisionUnitId: leadAllotmentDetailsQuery?.recordset[0]?.farvisionUnitId || 0,
      bookingId: leadAllotmentDetailsQuery?.recordset[0]?.booking_id || 0,
    };
  } catch (error) {
    throw new Error(error.message);
  }
};

export const callIciciPayoutApi = async (
  customerId,
  customerName,
  upiId,
  leadAllotmentDetails,
  transaction
) => {
  console.log('Inside callIciciPayoutApi...');
  console.log('TRANSACTION OBJECT: ', transaction);

  try {
    // Prepare payload for token generation
    const payload = {
      customerId,
      customerName,
      upiId,
      permissions: 'upi_transaction',
    };

    // Create JWT token
    const jwttoken = jwt.sign(payload, process.env.JWT_PAYMENT_SECRET, {
      expiresIn: '1h',
    });

    // Prepare UPI transaction body
    const upiTransactionBody = JSON.stringify({
      'payee-va': upiId || '',
      amount: transaction.transactionValue || 0,
      'payee-name': customerName || '',
      remarks: 'none',
      customer_id: customerId || 0,
      reward_type: transaction.rewardType || 0,
      unit_id: leadAllotmentDetails.farvisionUnitId || 0,
      booking_id: leadAllotmentDetails.bookingId || 0,
      lead_allotment_id: transaction.additionalDetails.lead_allotment_relation_id || 0,
    });
    console.log('upiTransactionBody CREATEED: ', upiTransactionBody);

    // Call ICICI UPI Transaction API
    const upiTransactionResponse = await axios.post(
      process.env.ICICI_UPI_TRANSACTION_API_URL,
      upiTransactionBody,
      {
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${jwttoken}`,
        },
      }
    );

    console.log(
      `Transaction Response for Amount: ${transaction.transactionValue}`,
      upiTransactionResponse?.data
    );

    return upiTransactionResponse;
  } catch (error) {
    console.log('error.response: ', error.response);
    if (error.response.status === 503) {
      throw new Error('Transaction server is not responding.');
    }
    // console.error(`Error processing transaction for transaction:`, error.response ? error.response : error);
    // Optional: Continue with the next transaction or handle errors as needed
  }
};

export const callIciciPayoutIMPSApi = async (
  customerId,
  customerName,
  beneAccNo,
  beneIFSC,
  leadAllotmentDetails,
  transaction
) => {
  console.log('Inside callIciciPayoutIMPSApi...');
  console.log('TRANSACTION OBJECT: ', transaction);

  try {
    //Call ICICI IMPS TRANSACTION API
    const payload = {
      customerId,
      customerName,
      permissions: process.env.IMPS_PERMISSION,
    };
    // console.log("Came below payload...");
    const jwttoken = jwt.sign(payload, process.env.JWT_PAYMENT_SECRET, {
      expiresIn: '1h',
    });
    console.log('jwttoken', jwttoken);
    let impsTransactionBody = JSON.stringify({
      beneAccNo: beneAccNo,
      beneIFSC: beneIFSC,
      amount: transaction.transactionValue || 0,
      paymentRef: 'IMPSTransferP2A',
      customer_id: customerId || 0,
      reward_type: transaction.rewardType || 0,
      unit_id: leadAllotmentDetails.farvisionUnitId || 0,
      booking_id: leadAllotmentDetails.bookingId || 0,
      lead_allotment_id: transaction.additionalDetails.lead_allotment_relation_id || 0,
    });

    // console.log("came below impsTransactionBody");
    const impsTransactionResponse = await axios.post(
      process.env.ICICI_IMPS_TRANSACTION_API_URL,
      impsTransactionBody,
      {
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${jwttoken}`,
        },
      }
    );

    console.log('impsTransactionResponse: ', impsTransactionResponse?.data);

    return impsTransactionResponse;
  } catch (error) {
    console.log('error.response: ', error?.response);
    if (error?.response?.status === 503) {
      throw new Error('Transaction server is not responding.');
    }
    // console.error(`Error processing transaction for transaction:`, error.response ? error.response : error);
    // Optional: Continue with the next transaction or handle errors as needed
  }
};

// export const executeUPITransaction = async (customerId, customerName, upiId, finalRedeemablePointsWithTDS, pool) => {
//     let transactionResults = [];

//     // try {
//         for (const transaction of finalRedeemablePointsWithTDS) {
//             const sqlTransactionObj = new sql.Transaction(pool); // Create a new transaction object

//             try {
//                 await sqlTransactionObj.begin(); // Start the transaction
//                 console.log(`${transaction.transactionValue} points transaction begin...`);
//                 // 1. Call ICICI Payout API
//                 const upiTransactionResponse = await callIciciPayoutApi(
//                     customerId,
//                     customerName,
//                     upiId,
//                     transaction.transactionValue
//                 );

//                 // 2. Update the transactions and pointsHistory with the response
//                 transactionResults = await updateTransactionRecords(
//                     upiTransactionResponse,
//                     transaction,
//                     transactionResults,
//                     sqlTransactionObj // Pass the new transaction object
//                 );
//                 console.log(`${transaction.transactionValue} points transaction COMMITED...`);
//                 await sqlTransactionObj.commit(); // Commit the transaction if successful
//             } catch (innerError) {
//                 console.log("Error in transaction, rolling back:", innerError);
//                 await sqlTransactionObj.rollback(); // Rollback in case of an error
//                 transactionResults.push({
//                     transactionId: transaction.transactionId,
//                     status: "failed",
//                     error: innerError.message,
//                 });
//             }
//         }

//         // RETURN FINAL ARRAY OF TRANSACTIONS EXECUTED WITH STATUS
//         return transactionResults;
//     // } catch (error) {
//     //     console.log("Error in executeUPITransaction:", error);
//     //     return [];
//     // }
// };

export const executeUPITransaction = async (
  customerId,
  customerName,
  upiId,
  finalRedeemablePointsWithTDS,
  pool
) => {
  let transactionResults = [];
  console.log('NEW executeUPITransaction executing....');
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
          console.log('getLeadAllotmentDetails calling... ');
          leadAllotmentDetails = await getLeadAllotmentDetails(
            transaction?.additionalDetails?.lead_allotment_relation_id || 0,
            transactionTwo
          );
        }

        // 1. Call ICICI Payout API
        const upiTransactionResponse = await callIciciPayoutApi(
          customerId,
          customerName,
          upiId,
          leadAllotmentDetails,
          transaction
        );

        // 2. Update the transactions and pointsHistory with the response
        await updateTransactionRecords(
          upiId,
          upiTransactionResponse,
          transaction,
          transactionResults,
          transactionTwo // Pass the new transaction object
        );

        await transactionTwo.commit(); // Commit the transaction if successful
      } catch (innerError) {
        console.log('Error in transaction, rolling back:', innerError);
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
    console.log('Critical Error in executeUPITransaction:', error);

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

export const executeIMPSTransaction = async (
  customerId,
  customerName,
  beneAccNo,
  beneIFSC,
  finalRedeemablePointsWithTDS,
  pool
) => {
  let transactionResults = [];
  console.log('NEW executeIMPSTransaction executing....');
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
          console.log('getLeadAllotmentDetails calling... ');
          leadAllotmentDetails = await getLeadAllotmentDetails(
            transaction?.additionalDetails?.lead_allotment_relation_id || 0,
            transactionTwo
          );
        }

        // 1. Call ICICI Payout IMPS API
        const impsTransactionResponse = await callIciciPayoutIMPSApi(
          customerId,
          customerName,
          beneAccNo,
          beneIFSC,
          leadAllotmentDetails,
          transaction
        );

        // 2. Update the transactions and pointsHistory with the response
        await updateTransactionRecordsIMPS(
          customerName,
          beneAccNo,
          beneIFSC,
          impsTransactionResponse,
          transaction,
          transactionResults,
          transactionTwo // Pass the new transaction object
        );

        await transactionTwo.commit(); // Commit the transaction if successful
      } catch (innerError) {
        console.log('Error in transaction, rolling back:', innerError);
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
    console.log('Critical Error in executeIMPSTransaction:', error);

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

export const executeNEFTTransaction = async (transactionDetails) => {
  // Logic for executing NEFT transaction
};

export const executeRTGSTransaction = async (transactionDetails) => {
  // Logic for executing RTGS transaction
};

export const getRemainingWalletBalance = async () => {
  //this function will RETURN Final Remaining balance.
};

// export const verifyUPIandName = async (customerId, upiId, customerName, transaction, req, ipAddress, attemptCount) => {
//   console.log("verifyUPIandName called...");
//   console.log("customerId, upiId, customerName: ", customerId, upiId, customerName);
//   try {
//     // let pool;

//     // Check if UPI is already verified
//     // pool = await connectToDatabase();
//     // Verify NAME
//     const customerNameQuery = await transaction.request().input("user_id", sql.Int, customerId).query(`
//              select  name
//              from customers
//              where id = @user_id
//      `);
//     console.log("customerNameQuery Result: ", customerNameQuery.recordset);
//     const customerNameInBackend = customerNameQuery?.recordset[0]?.name || "";

//     console.log(`${customerNameInBackend} === ${customerName}`);
//     if (!areNamesEquivalent(customerNameInBackend, customerName)) {
//       console.log("------------NAME FE AND BE NOT MATCHED-------------");
//       throw new Error("Your name do not match with our records.");
//     }

//     const upiAlreadyVerifiedQuery = await transaction
//       .request()
//       .input("upi_id", sql.VarChar, upiId?.toLowerCase()) // Convert input to lowercase
//       .input("user_id", sql.Int, customerId).query(`
//                 SELECT TOP 1 *
//                 FROM
//                 bank_details WITH (ROWLOCK, UPDLOCK)
//                 WHERE
//                 LOWER(upi_id) = @upi_id AND  -- Compare upi_id in lowercase
//                 user_id = @user_id AND
//                 status = 'verified'
//             `);
//     console.log("upiAlreadyVerifiedQuery Result: ", upiAlreadyVerifiedQuery.recordset);

//     //---------------------------------------------------------

//     // Verify UPI Id if not already verified.
//     if (!(upiAlreadyVerifiedQuery?.recordset?.length > 0)) {
//       console.log("Verify UPI API calling...");
//       //console.log("process.env.UPI_VERIFICATION_API_URL: ", process.env.UPI_VERIFICATION_API_URL);
//       console.log("UPI ID sent for verification: ", upiId);
//       const verificationResponse = await axios.post(
//         process.env.UPI_VERIFICATION_API_URL,
//         { upi_id: upiId },
//         {
//           headers: {
//             "Content-Type": "application/json",
//             Authorization: `Bearer ${process.env.UPI_VERIFICATION_API_TOKEN}`,
//           },
//         }
//       );
//       //console.log("Verify UPI API call finished...");
//       console.log("verificationResponse: ", verificationResponse?.data);
//       if (!verificationResponse?.data?.success || !verificationResponse?.data?.data?.account_exists) {
//         throw new Error("The UPI ID entered is not a valid UPI ID.");
//         // return res.status(400).json({
//         //     success: false,
//         //     message: "The UPI ID entered is not a valid UPI ID.",
//         // });
//       }
//       //console.log("verificationResponse.data.data.full_name: ", verificationResponse?.data?.data?.full_name);
//       // //console.log("customerName: ", customerName);
//       const customerNameMatchedWithSurepass = areNamesEquivalent(verificationResponse?.data?.data?.full_name, customerName);
//       console.log("customerNameMatchedWithSurepass --->  ", customerNameMatchedWithSurepass);

//       const logValues = {
//         userId: customerId,
//         userName: customerName,
//         bankUpiUserName: verificationResponse?.data?.data?.full_name || "N.A.",
//         requestType: "NAME_VERIFICATION",
//         requestDetails: JSON.stringify(req.body),
//         pointsManipulated: 0,
//         ipAddress: ipAddress,
//         transactionMethod: "UPI",
//         verificationStatus: customerNameMatchedWithSurepass ? "PASS" : "FAIL",
//         attemptCount: attemptCount,
//         remarks: "",
//       };
//       console.log("logValues --> ", logValues);

//       console.log("<-- insertTransactionAuditLog called... --> ", );
//       // Insert log into transaction_audit_logs
//       await insertTransactionAuditLog(logValues);

//       if (!customerNameMatchedWithSurepass) {
//         console.log("-------------NAME NOT MATCHED in areNamesEquivalent-------------");
//         throw new Error("Your upi name do not match with your property details.");
//         // return "Your upi name do not match with your property details."
//       }

//       // Save verified UPI Details in bank_details table
//       let bankDetailsTableQueryResult = await // .transaction(transaction)
//       transaction.request().input("user_id", sql.Int, customerId).input("upi_id", upiId).input("status", "verified").query(`
//                 IF EXISTS (
//                     SELECT 1
//                     FROM bank_details WITH (ROWLOCK)
//                     WHERE LOWER(upi_id) = LOWER(@upi_id) AND status IS NULL
//                 )
//                 BEGIN
//                     -- Proceed with the UPDATE operation
//                     UPDATE bank_details
//                     SET status = @status
//                     WHERE LOWER(upi_id) = LOWER(@upi_id) AND status IS NULL;
//                 END
//                 ELSE IF NOT EXISTS (
//                     SELECT 1
//                     FROM bank_details WITH (ROWLOCK)
//                     WHERE LOWER(upi_id) = LOWER(@upi_id) AND status = 'verified'
//                 )
//                 BEGIN
//                     -- Proceed with the INSERT operation
//                     INSERT INTO bank_details (user_id, upi_id, status)
//                     VALUES (@user_id, @upi_id, @status);
//                 END
//           `);
//       // //console.log("bankDetailsTableQueryResult: ", bankDetailsTableQueryResult);
//     }
//     return { nameAsPerBankUPI: verificationResponse?.data?.data?.full_name, verificationSuccess: true};
//   } catch (error) {
//     return false;
//   }
// };
export const verifyUPIandName = async (
  customerId,
  upiId,
  customerName,
  transaction,
  // req,
  requestDetails,
  ipAddress,
  attemptCount
) => {
  console.log('verifyUPIandName called...');
  console.log('customerId, upiId, customerName: ', customerId, upiId, customerName);

  let nameAsPerBankUPI = null; // Declare the variable outside the try block

  try {
    const customerNameQuery = await transaction.request().input('user_id', sql.Int, customerId)
      .query(`
             select  name
             from customers 
             where id = @user_id
     `);
    const customerNameInBackend = customerNameQuery?.recordset[0]?.name || '';

    if (!areNamesEquivalent(customerNameInBackend, customerName)) {
      throw new Error('Your name does not match our records.');
    }

    const upiAlreadyVerifiedQuery = await transaction
      .request()
      .input('upi_id', sql.VarChar, upiId?.toLowerCase())
      .input('user_id', sql.Int, customerId).query(`
                SELECT TOP 1 *
                FROM bank_details WITH (ROWLOCK, UPDLOCK)
                WHERE 
                LOWER(upi_id) = @upi_id AND  
                user_id = @user_id AND 
                status = 'verified'
            `);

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

      if (
        !verificationResponse?.data?.success ||
        !verificationResponse?.data?.data?.account_exists
      ) {
        throw new Error('The UPI ID entered is not a valid UPI ID.');
      }
      let customerNameMatchedWithSurepass = false;
      customerNameMatchedWithSurepass = areNamesEquivalent(
        verificationResponse?.data?.data?.full_name,
        customerName
      );

      //---------------------
      customerNameMatchedWithSurepass = areNamesEquivalent(
        verificationResponse?.data?.data?.full_name,
        customerName
      );
      if (!customerNameMatchedWithSurepass) {
        console.log('NAME VERIFICATION --- > NORMAL FLOW FAILED NOW LOOKING FOR UPDATED NAME.');
        const updatedNamesByRM = await getCustomerNameUpdatedByAdminRm(customerId);
        console.log('updatedNamesByRM received ------------> ', updatedNamesByRM);
        // console.log("NAME IN BANK ----------> ",  verificationData?.data?.full_name);

        customerNameMatchedWithSurepass =
          Array.isArray(updatedNamesByRM) &&
          updatedNamesByRM.length > 0 &&
          updatedNamesByRM?.some((element) =>
            areNamesEquivalent(
              verificationResponse?.data?.data?.full_name,
              element?.customer_bank_name
            )
          );
      }
      //  console.log("verifyName new value ------>", verifyName);

      //---------------------

      const logValues = {
        userId: customerId,
        userName: customerName,
        bankUpiUserName: nameAsPerBankUPI || 'N.A.',
        requestType: 'NAME_VERIFICATION',
        // requestDetails: JSON.stringify(req.body),
        requestDetails: JSON.stringify(requestDetails),
        pointsManipulated: 0,
        ipAddress: ipAddress,
        transactionMethod: 'UPI',
        verificationStatus: customerNameMatchedWithSurepass ? 'PASS' : 'FAIL',
        attemptCount: attemptCount,
        remarks: '',
      };
      await insertTransactionAuditLog(logValues);

      if (!customerNameMatchedWithSurepass) {
        throw new Error('Your UPI name does not match your property details.');
      }

      await transaction
        .request()
        .input('user_id', sql.Int, customerId)
        .input('upi_id', upiId)
        .input('status', 'verified').query(`
                IF EXISTS (
                    SELECT 1
                    FROM bank_details WITH (ROWLOCK)
                    WHERE LOWER(upi_id) = LOWER(@upi_id) AND status IS NULL
                )
                BEGIN
                    UPDATE bank_details
                    SET status = @status
                    WHERE LOWER(upi_id) = LOWER(@upi_id) AND status IS NULL;
                END
                ELSE IF NOT EXISTS (
                    SELECT 1
                    FROM bank_details WITH (ROWLOCK)
                    WHERE LOWER(upi_id) = LOWER(@upi_id) AND status = 'verified'
                )
                BEGIN
                    INSERT INTO bank_details (user_id, upi_id, status)
                    VALUES (@user_id, @upi_id, @status);
                END
          `);
    }
    return { nameAsPerBankUPI, verificationSuccess: true };
  } catch (error) {
    console.error('Error in verifyUPIandName:', error.message);
    return {
      nameAsPerBankUPI, // Return the name captured before the error
      verificationSuccess: false,
      error: error.message || 'An unexpected error occurred.',
    };
  }
};

export const verifyBankAndName = async (customerId, bankId, customerName, transaction) => {
  try {
    // let pool;
    // Get the bank Account number and IFSC code from received bankID
    // pool = await connectToDatabase();
    const bankDetailsQuery = await transaction.request().input('bankId', bankId).query(`
            SELECT account_number, IFSC_code
            FROM [bank_details]
            WHERE 
            id=@bankId
        `);
    console.log('bankDetailsQuery: ', bankDetailsQuery);

    const beneAccNo = bankDetailsQuery?.recordset[0]?.account_number || 0;
    const beneIFSC = bankDetailsQuery?.recordset[0]?.IFSC_code || '';

    console.log('beneAccNo: ', beneAccNo);
    console.log('beneIFSC: ', beneIFSC);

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

// export const checkExistingTransaction = async (customerId, RedeemablePointsArray, sqlTransactionObj) => {
//   try {
//     for (const transaction of RedeemablePointsArray) {
//       const pointsHistoryExistsQuery = await sqlTransactionObj
//         .request()
//         // .input("upi_id", sql.VarChar, upiId?.toLowerCase()) // Convert UPI ID to lowercase
//         .input("user_id", sql.Int, customerId)
//         .input("amount", sql.Decimal(18, 2), transaction.transactionValue || 0) // Ensure precise decimal handling
//         .input("rewardType", sql.VarChar, transaction.rewardType || "").query(`
//                     SELECT 1
//                     FROM points_history
//                     WHERE
//                         user_id = @user_id
//                         AND points = @amount
//                         AND (status = 'success' OR status = 'processing')
//                         AND type = 'debit'
//                         AND reward_type = @rewardType;
//                 `);
//       // If any record is found, Return true.
//       if (pointsHistoryExistsQuery.recordset && pointsHistoryExistsQuery.recordset.length > 0) {
//         return true;
//       }
//     }

//     // IF no record found then return false.
//     return false;
//   } catch (error) {
//     console.error("Error in checkExistingTransaction: ", error);
//     throw new Error("Failed to verify existing transactions.");
//   }
// };

export const checkExistingTransaction = async (
  customerId,
  RedeemablePointsArray,
  sqlTransactionObj
) => {
  try {
    for (const transaction of RedeemablePointsArray) {
      if (transaction.rewardType === 'lead_agreement_done') {
        // For lead_agreement_done, check if the same lead_allotment_relation_id already exists 5 times.
        const countQuery = await sqlTransactionObj
          .request()
          .input('user_id', sql.Int, customerId)
          .input('rewardType', sql.VarChar, transaction.rewardType)
          .input('leadAllotmentId', sql.Int, transaction.leadAllotmentRelationId || 0).query(`
            SELECT COUNT(*) AS total_count
            FROM points_history
            WHERE user_id = @user_id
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
          .input('user_id', sql.Int, customerId)
          .input('amount', sql.Decimal(18, 2), transaction.transactionValue || 0)
          .input('leadAllotmentId', sql.Int, 537)
          .input('rewardType', sql.VarChar, transaction.rewardType || '').query(`
            SELECT 1
            FROM points_history
            WHERE
              user_id = @user_id
              AND points = @amount
              AND (status = 'success' OR status = 'processing')
              AND type = 'debit'
              AND reward_type = @rewardType
              AND lead_allotment_relation_id <> @leadAllotmentId;
          `);

        if (pointsHistoryExistsQuery.recordset && pointsHistoryExistsQuery.recordset.length > 0) {
          return true;
        }
      }
    }
    // No duplicate found for any transaction.
    return false;
  } catch (error) {
    console.error('Error in checkExistingTransaction: ', error);
    throw new Error('Failed to verify existing transactions.');
  }
};

export const getCustomerNameFromDB = async (customerId, sqlTransactionObj) => {
  const customerNameInDBQuery = await sqlTransactionObj
    .request()
    .input('customer_id', sql.Int, customerId).query(`
          select Top 1 name
            from customers WITH (ROWLOCK, UPDLOCK)
            where
            customer_id = @customer_id
  `);

  console.log('customerNameInDBQuery result: ', customerNameInDBQuery?.recordset[0]?.name);

  // Return true if a record exists, otherwise false
  return customerNameInDBQuery?.recordset[0]?.name || '';
};

export const verifyUserIdandProjectId = async (customerId, projectId, sqlTransactionObj) => {
  const userAndProjectIdExists = await sqlTransactionObj
    .request()
    .input('BUId', sql.Int, projectId)
    .input('user_id', sql.Int, customerId).query(`
            select 1
            from customer_bookings_units WITH (ROWLOCK, UPDLOCK)
            where
            customer_id = @user_id
            and BUId = @BUId
        `);

  console.log('userAndProjectIdExists result: ', userAndProjectIdExists.recordset);

  // Return true if a record exists, otherwise false
  return userAndProjectIdExists.recordset.length > 0;
};

export const processRedeemPointsWhatsappMessages = async (name, mobile, transactionsExecuted) => {
  try {
    // Regex to validate Indian mobile numbers
    // const isValidIndianMobile = (number) => {
    //     const regex = /^[6-9]\d{9}$/; // Starts with 6-9 and has 10 digits
    //     return regex.test(number);
    // };

    const isValidIndianMobile = (number) => {
      const regex = /^(?:\+91[-]?|91)?[6-9]\d{9}$/; // Optional +91, +91-, or 91, followed by 10 digits starting with 6-9
      return regex.test(number);
    };

    if (!isValidIndianMobile(mobile)) {
      console.error('Invalid mobile number:', mobile);
      return;
    }

    for (const transaction of transactionsExecuted) {
      // Check if the transaction status is 'success'
      if (
        transaction.transactionStatus === 'success' ||
        transaction.transactionStatus === 'processing'
      ) {
        const body = {
          name: name || '',
          mobile: mobile || '',
          utr: transaction.transactionUTR || 0,
          amount: transaction.transactionAmount || 0,
          tds: transaction.transactionTDS || 0,
          date: formatDateAddingFiveThirtyHoursBE(new Date().toISOString()), // Or use the appropriate transaction date if available
        };
        console.log('BODY FOR WHATSAPP: ', body);
        // Send WhatsApp message
        const isMessageSent = rnlRedeemPointsWhatsAppMessage(body);

        if (!isMessageSent) {
          console.error('Failed to send WhatsApp message for transaction:', transaction);
        }
      }
    }
  } catch (error) {
    console.log('ERROR IN WHATSPP MESSAGE --> ', error.message);
  }
};

export const earlyPaymentRewardPointCreditMessage = async (body) => {
  const {
    custId,
    customerName,
    invoiceNo,
    projectName,
    unitNo,
    amount,
    mobile,
    email,
    paymentDate,
  } = body;

  const requiredFields = [
    'custId',
    'customerName',
    'invoiceNo',
    'projectName',
    'unitNo',
    'amount',
    'paymentDate',
  ];

  const missingFields = requiredFields.filter((key) => !body[key] && body[key] !== 0);

  if (missingFields.length > 0) {
    console.error(
      `Missing fields in early Payment Points Credit Message: ${missingFields.join(', ')}`
    );
    return;
  }

  // email
  if (email) {
    earlyPaymentPointsCreditEmail({
      destination: email,
      name: customerName,
      invoiceNo,
      projectName,
      unitNo,
      amount,
      custId,
      paymentDate,
    });
  } else {
    console.error('Missing fields in early Payment Points Credit Message: email ');
  }

  // whatsapp message
  if (mobile) {
    const startTime = Date.now();

    try {
      // const response = await earlyPaymentPointsCreditWhatsapp(body);
      const messageBody = {
        customerName,
        point: amount,
        paymentDate,
        mobile,
      };
      const response = await rewardAllocationSuccessWhatsapp(messageBody);
      if (response?.success) {
        console.log('✅ Early payment WhatsApp message sent');

        // log success
        const loggerSuccessBody = {
          application: 'whatsAppService',
          correlation_id: null,
          event_type: 'WHATSAPP_NOTIFICATION',
          entity_type: 'customers',
          entity_id: custId,
          action: 'SEND_WHATSAPP',
          request_data: JSON.stringify(body),
          response_data: JSON.stringify(response),
          status_code: 200,
          duration_ms: Date.now() - startTime,
          remarks: 'Early Payment Bonus Point Credit WhatsApp sent successfully',
          severity: 'INFO',
          changed_by: 'system',
        };
        await logGlobalEvent(loggerSuccessBody);
      } else if (!response?.success) {
        console.log('❌ Early payment WhatsApp message failed to sent');

        // log failure
        const loggerFailedBody = {
          application: 'whatsAppService',
          correlation_id: null,
          event_type: 'WHATSAPP_NOTIFICATION',
          entity_type: 'customers',
          entity_id: custId,
          action: 'SEND_WHATSAPP',
          request_data: JSON.stringify(body),
          response_data: JSON.stringify(response) || null,
          status_code: 500,
          duration_ms: Date.now() - startTime,
          error_message: response.message,
          remarks: 'Early Payment Bonus Point Credit WhatsApp failed',
          severity: 'ERROR',
          changed_by: 'system',
        };
        await logGlobalEvent(loggerFailedBody);
      }
    } catch (error) {
      console.error('❌ Failed to send early payment WhatsApp message:', error);

      // log failure
      const loggerFailedBody = {
        application: 'whatsAppService',
        correlation_id: null,
        event_type: 'WHATSAPP_NOTIFICATION',
        entity_type: 'customers',
        entity_id: custId,
        action: 'SEND_WHATSAPP',
        request_data: JSON.stringify(body),
        response_data: JSON.stringify({ status: 'failed' }) || null,
        status_code: 500,
        duration_ms: Date.now() - startTime,
        error_message: error.message,
        remarks: 'Early Payment Bonus Point Credit WhatsApp failed',
        severity: 'ERROR',
        changed_by: 'system',
      };
      await logGlobalEvent(loggerFailedBody);
    }
  } else {
    console.error('Missing fields in early Payment Points Credit Message: mobile ');
  }
};

export const twoDaysBeforeInvoiceReminderMessage = async (body) => {
  const { custId, customerName, invoiceNo, projectName, unitNo, amount, mobile, email, endDate } =
    body;

  const now = new Date();
  const endDateMinusOne = (() => {
    const d = new Date(endDate);
    d.setDate(d.getDate() - 1);
    return d.toISOString().split('T')[0];
  })();

  const requiredFields = [
    'custId',
    'customerName',
    'invoiceNo',
    'projectName',
    'unitNo',
    'amount',
    'endDate',
  ];

  const missingFields = requiredFields.filter((key) => !body[key] && body[key] !== 0);
  if (missingFields.length > 0) {
    console.error(`Missing fields in 2-days-before invoice reminder: ${missingFields.join(', ')}`);
    return;
  }

  try {
    // const due = new Date(endDate);
    //enddate -1
    const due = new Date(endDate);
    // due.setDate(due.getDate() - 2);
    // Normalize both to local midnight so "date math" is stable
    const startOf = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
    const daysDiff = Math.round(
      (startOf(due).getTime() - startOf(now).getTime()) / (1000 * 60 * 60 * 24)
    );
    if (daysDiff !== 2) {
      console.log(
        `Skipping 2-days-before reminder for invoice ${invoiceNo}. daysDiff=${daysDiff} (needs 2).`
      );
      return;
    }
  } catch (e) {
    console.error('Failed to evaluate days difference for 2-days-before reminder:', e);
    return;
  }

  if (email) {
    await twoDaysBeforeInvoiceReminderEmail({
      destination: email,
      name: customerName,
      invoiceNo,
      projectName,
      unitNo,
      amount,
      custId,
      endDate: endDateMinusOne,
    });
  } else {
    console.error('Missing fields in 2-days-before invoice reminder: email');
  }

  // WHATSAPP
  if (mobile) {
    const startTime = Date.now();
    try {
      const messageBody = {
        customerName,
        project: projectName,
        slabEndDate: endDateMinusOne,
        points: amount,
        mobile,
      };

      const response = await slabExpiryReminderWhatsapp(messageBody);

      if (response?.success) {
        console.log('✅ 2-days-before WhatsApp reminder sent');

        const loggerSuccessBody = {
          application: 'whatsAppService',
          correlation_id: null,
          event_type: 'WHATSAPP_NOTIFICATION',
          entity_type: 'customers',
          entity_id: custId,
          action: 'slabExpiryReminderWhatsapp 2 days before',
          request_data: JSON.stringify(body),
          response_data: JSON.stringify(response),
          status_code: 200,
          duration_ms: Date.now() - startTime,
          remarks: '2-days-before invoice reminder WhatsApp sent successfully',
          severity: 'INFO',
          changed_by: 'system',
        };
        await logGlobalEvent(loggerSuccessBody);
      } else {
        console.log('❌ 2-days-before WhatsApp reminder failed to send');

        const loggerFailedBody = {
          application: 'whatsAppService',
          correlation_id: null,
          event_type: 'WHATSAPP_NOTIFICATION',
          entity_type: 'customers',
          entity_id: custId,
          action: 'slabExpiryReminderWhatsapp 2 days before',
          request_data: JSON.stringify(body),
          response_data: response ? JSON.stringify(response) : null,
          status_code: 500,
          duration_ms: Date.now() - startTime,
          error_message: response?.error?.message || 'Unknown error',
          remarks: '2-days-before invoice reminder WhatsApp failed',
          severity: 'ERROR',
          changed_by: 'system',
        };
        await logGlobalEvent(loggerFailedBody);
      }
    } catch (error) {
      console.error('❌ Failed to send 2-days-before WhatsApp reminder:', error);
      const loggerFailedBody = {
        application: 'whatsAppService',
        correlation_id: null,
        event_type: 'WHATSAPP_NOTIFICATION',
        entity_type: 'customers',
        entity_id: custId,
        action: 'slabExpiryReminderWhatsapp 2 days before',
        request_data: JSON.stringify(body),
        response_data: JSON.stringify({ status: 'failed' }),
        status_code: 500,
        duration_ms: Date.now() - startTime,
        error_message: error.message,
        remarks: '2-days-before invoice reminder WhatsApp failed',
        severity: 'ERROR',
        changed_by: 'system',
      };
      await logGlobalEvent(loggerFailedBody);
    }
  } else {
    console.error('Missing fields in 2-days-before invoice reminder: mobile');
  }
};

export const dueDateInvoiceReminderMessage = async (body) => {
  const {
    custId,
    customerName,
    invoiceNo,
    projectName,
    unitNo,
    amount,
    mobile,
    email,
    endDate, // required
  } = body;

  const now = new Date();

  const requiredFields = [
    'custId',
    'customerName',
    'invoiceNo',
    'projectName',
    'unitNo',
    'amount',
    'endDate',
  ];

  const missingFields = requiredFields.filter((key) => !body[key] && body[key] !== 0);
  if (missingFields.length > 0) {
    console.error(`Missing fields in due-date invoice reminder: ${missingFields.join(', ')}`);
    return;
  }

  try {
    const due = new Date(endDate);
    const startOf = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
    const daysDiff = Math.round(
      (startOf(due).getTime() - startOf(now).getTime()) / (1000 * 60 * 60 * 24)
    );

    if (daysDiff !== 1) {
      console.log(
        `Skipping due-date reminder for invoice ${invoiceNo}. daysDiff=${daysDiff} (needs 0).`
      );
      return;
    }
  } catch (e) {
    console.error('Failed to evaluate days difference for due-date reminder:', e);
    return;
  }

  if (email) {
    await dueDateInvoiceReminderEmail({
      destination: email,
      name: customerName,
      invoiceNo,
      projectName,
      unitNo,
      amount,
      custId,
      endDate,
    });
  } else {
    console.error('Missing fields in due-date invoice reminder: email');
  }

  // WHATSAPP
  if (mobile) {
    const startTime = Date.now();
    try {
      const messageBody = {
        customerName,
        project: projectName,
        points: amount,
        mobile,
      };
      const response = await lastDayReminderWhatsapp(messageBody);

      if (response?.success) {
        console.log('✅ Due-date invoice WhatsApp reminder sent');

        const loggerSuccessBody = {
          application: 'whatsAppService',
          correlation_id: null,
          event_type: 'WHATSAPP_NOTIFICATION',
          entity_type: 'customers',
          entity_id: custId,
          action: 'lastDayReminderWhatsapp on last day',
          request_data: JSON.stringify(body),
          response_data: JSON.stringify(response),
          status_code: 200,
          duration_ms: Date.now() - startTime,
          remarks: 'Due-date invoice reminder WhatsApp sent successfully',
          severity: 'INFO',
          changed_by: 'system',
        };
        await logGlobalEvent(loggerSuccessBody);
      } else {
        console.log('❌ Due-date invoice reminder WhatsApp  failed to send');

        const loggerFailedBody = {
          application: 'whatsAppService',
          correlation_id: null,
          event_type: 'WHATSAPP_NOTIFICATION',
          entity_type: 'customers',
          entity_id: custId,
          action: 'lastDayReminderWhatsapp on last day',
          request_data: JSON.stringify(body),
          response_data: response ? JSON.stringify(response) : null,
          status_code: 500,
          duration_ms: Date.now() - startTime,
          error_message: response?.error?.message || 'Unknown error',
          remarks: 'Due-date invoice reminder WhatsApp failed',
          severity: 'ERROR',
          changed_by: 'system',
        };
        await logGlobalEvent(loggerFailedBody);
      }
    } catch (error) {
      console.error('❌ Failed to send Due-date invoice WhatsApp reminder:', error);
      const loggerFailedBody = {
        application: 'whatsAppService',
        correlation_id: null,
        event_type: 'WHATSAPP_NOTIFICATION',
        entity_type: 'customers',
        entity_id: custId,
        action: 'lastDayReminderWhatsapp on last day',
        request_data: JSON.stringify(body),
        response_data: JSON.stringify({ status: 'failed' }),
        status_code: 500,
        duration_ms: Date.now() - startTime,
        error_message: error.message,
        remarks: 'Due-date invoice reminder WhatsApp failed',
        severity: 'ERROR',
        changed_by: 'system',
      };
      await logGlobalEvent(loggerFailedBody);
    }
  } else {
    console.error('Missing fields in Due-date invoice reminder: mobile');
  }
};

export const rewardPointsNotCreditedMessage = async (body) => {
  const { custId, customerName, paymentDate, email, mobile, projectName } = body;

  const requiredFields = ['custId', 'customerName', 'paymentDate'];

  const missingFields = requiredFields.filter((key) => !body[key] && body[key] !== 0);

  if (missingFields.length > 0) {
    console.error(
      `Missing fields in reward points not credited message: ${missingFields.join(', ')}`
    );
    return;
  }

  // Email Trigger
  if (email) {
    await rewardPointsNotCreditedEmail({
      destination: email,
      name: customerName,
      paymentDate,
      custId,
    });
  } else {
    console.error('Missing email in reward points not credited message.');
  }

  // WhatsApp Trigger
  if (mobile) {
    const startTime = Date.now();

    try {
      const messageBody = {
        customerName,
        paymentDate,
        mobile,
      };
      const response = await missedRewardNotificationWhatsapp(messageBody); // Assuming this sends WhatsApp message
      if (response?.success) {
        console.log('✅ Reward Points Not Credited WhatsApp message sent');

        // Log success
        const loggerSuccessBody = {
          application: 'whatsAppService',
          event_type: 'WHATSAPP_NOTIFICATION',
          entity_type: 'customers',
          entity_id: custId,
          action: 'missedRewardNotificationWhatsapp',
          request_data: JSON.stringify(body),
          response_data: JSON.stringify(response),
          status_code: 200,
          duration_ms: Date.now() - startTime,
          remarks: 'Reward Points Not Credited WhatsApp sent successfully',
          severity: 'INFO',
          changed_by: 'system',
        };
        await logGlobalEvent(loggerSuccessBody);
      } else {
        console.log('❌ Reward Points Not Credited WhatsApp message failed to send');

        // Log failure
        const loggerFailedBody = {
          application: 'whatsAppService',
          event_type: 'WHATSAPP_NOTIFICATION',
          entity_type: 'customers',
          entity_id: custId,
          action: 'missedRewardNotificationWhatsapp',
          request_data: JSON.stringify(body),
          response_data: JSON.stringify(response),
          status_code: 500,
          duration_ms: Date.now() - startTime,
          remarks: 'Reward Points Not Credited WhatsApp failed',
          severity: 'ERROR',
          changed_by: 'system',
        };
        await logGlobalEvent(loggerFailedBody);
      }
    } catch (error) {
      console.error('❌ Failed to send Reward Points Not Credited WhatsApp message:', error);

      // Log failure
      const loggerFailedBody = {
        application: 'whatsAppService',
        event_type: 'WHATSAPP_NOTIFICATION',
        entity_type: 'customers',
        entity_id: custId,
        action: 'missedRewardNotificationWhatsapp',
        request_data: JSON.stringify(body),
        response_data: JSON.stringify({ status: 'failed' }),
        status_code: 500,
        duration_ms: Date.now() - startTime,
        error_message: error.message,
        remarks: 'Reward Points Not Credited WhatsApp failed',
        severity: 'ERROR',
        changed_by: 'system',
      };
      await logGlobalEvent(loggerFailedBody);
    }
  } else {
    console.error('Missing mobile number in reward points not credited message.');
  }
};

export const rewardRedemptionMessage = async (body) => {
  const { custId, customerName, amount, walletBalance, email, mobile } = body;

  const requiredFields = ['custId', 'customerName', 'amount', 'walletBalance', 'paymentDate'];

  const missingFields = requiredFields.filter((key) => !body[key] && body[key] !== 0);

  if (missingFields.length > 0) {
    console.error(`Missing fields in reward redemption message: ${missingFields.join(', ')}`);
    return;
  }

  // Email Trigger
  if (email) {
    await rewardRedemptionEmail({
      destination: email,
      name: customerName,
      points: amount,
      walletBalance,
      custId,
    });
  } else {
    console.error('Missing email in reward redemption message.');
  }

  // WhatsApp Message
  if (mobile) {
    const startTime = Date.now();

    try {
      const messageBody = {
        customerName,
        points: amount,
        balance: walletBalance,
        mobile,
      };
      const response = await redemptionConfirmationWhatsapp(messageBody);
      if (response?.success) {
        console.log('✅ Reward Redemption WhatsApp message sent');

        // Log success
        const loggerSuccessBody = {
          application: 'whatsAppService',
          event_type: 'WHATSAPP_NOTIFICATION',
          entity_type: 'customers',
          entity_id: custId,
          action: 'SEND_WHATSAPP',
          request_data: JSON.stringify(body),
          response_data: JSON.stringify(response),
          status_code: 200,
          duration_ms: Date.now() - startTime,
          remarks: 'Reward Redemption WhatsApp sent successfully',
          severity: 'INFO',
          changed_by: 'system',
        };
        await logGlobalEvent(loggerSuccessBody);
      } else {
        console.log('❌ Reward Redemption WhatsApp message failed to send');

        // Log failure
        const loggerFailedBody = {
          application: 'whatsAppService',
          event_type: 'WHATSAPP_NOTIFICATION',
          entity_type: 'customers',
          entity_id: custId,
          action: 'SEND_WHATSAPP',
          request_data: JSON.stringify(body),
          response_data: JSON.stringify(response),
          status_code: 500,
          duration_ms: Date.now() - startTime,
          remarks: 'Reward Redemption WhatsApp failed',
          severity: 'ERROR',
          changed_by: 'system',
        };
        await logGlobalEvent(loggerFailedBody);
      }
    } catch (error) {
      console.error('❌ Failed to send Reward Redemption WhatsApp message:', error);

      // Log failure
      const loggerFailedBody = {
        application: 'whatsAppService',
        event_type: 'WHATSAPP_NOTIFICATION',
        entity_type: 'customers',
        entity_id: custId,
        action: 'SEND_WHATSAPP',
        request_data: JSON.stringify(body),
        response_data: JSON.stringify({ status: 'failed' }),
        status_code: 500,
        duration_ms: Date.now() - startTime,
        error_message: error.message,
        remarks: 'Reward Redemption WhatsApp failed',
        severity: 'ERROR',
        changed_by: 'system',
      };
      await logGlobalEvent(loggerFailedBody);
    }
  } else {
    console.error('Missing mobile number in reward redemption message.');
  }
};

export const insertTransactionAuditLog = async (logDetails) => {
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

  try {
    console.log('-----------------insertTransactionAuditLog called...-------------------');

    let pool = await connectToDatabase();
    let result = await pool
      .request()
      .input('user_id', sql.BigInt, userId)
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
        INSERT INTO transaction_audit_logs (
          user_id,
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
          @user_id,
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
    console.error('Error inserting transaction audit log:', error);
    throw error;
  }
};

export const hasManualZeroFE = async (customerId) => {
  try {
    const pool = await connectToDatabase();
    const result = await pool.request().input('customer_id', sql.Int, customerId) // Add the input parameter
      .query(`
        SELECT 
            CAST(l.is_manual AS INT) AS is_manual
        FROM 
            points_history ph
        JOIN 
            lead_allotments la
            ON ph.lead_allotment_relation_id = la.id
        JOIN 
            leads l
            ON la.rnl_lead_id = l.id
        WHERE ph.user_id = @customer_id;
      `);

    // console.log('isManualZero result.recordset', result.recordset)

    // Check if any row has is_manual = 0
    const hasManualZero = result.recordset.some(
      (row) => row.is_manual === 0 || row.is_manual === 2
    );

    return hasManualZero;
  } catch (err) {
    console.error('Database query failed:', err);
    throw err;
  }
};

export const hasManualZero = async (customerId, transaction) => {
  try {
    const result = await transaction.request().input('customer_id', sql.Int, customerId) // Add the input parameter
      .query(`
        SELECT 
            CAST(l.is_manual AS INT) AS is_manual
        FROM 
            points_history ph
        JOIN 
            lead_allotments la
            ON ph.lead_allotment_relation_id = la.id
        JOIN 
            leads l
            ON la.rnl_lead_id = l.id
        WHERE ph.user_id = @customer_id;
      `);

    console.log('isManualZero result.recordset', result.recordset);

    // Check if any row has is_manual = 0 or is_manual = 2
    const hasManualZero = result.recordset.some(
      (row) => row.is_manual === 0 || row.is_manual === 2
    );

    return hasManualZero;
  } catch (err) {
    console.error('Database query failed:', err);
    throw err;
  }
};

export const getCustomerNameUpdatedByAdminRm = async (customerId) => {
  try {
    let updatedNames;
    const pool = await connectToDatabase();
    const result = await pool.request().input('customerId', sql.Int, customerId) // Add the input parameter
      .query(`
        select distinct customer_bank_name from customer_bank_verification where user_id = @customerId;
      `);

    console.log('UPDATED NAMES ---> ', result.recordset);
    updatedNames = result.recordset;

    // RETURN SINGLE OR MULTIPLE NAMES IN ARRAY
    return updatedNames;
  } catch (err) {
    console.log('Error occured while fetching updated names: ', err);
    return [];
  }
};

export const getMinimumValueForSlabPoints = async (transaction) => {
  try {
    const result = await transaction
      .request()
      .query(`select MIN(level1) as min_slab_value from referral_level_bonus_points `);

    console.log('getMinimumValueForSlabPoints result.recordset', result.recordset);

    // Get minimum points form referral_level_bonus_points Level 1
    const min_slab_value = result?.recordset[0]?.min_slab_value;

    return min_slab_value;
  } catch (err) {
    console.error('getMinimumValueForSlabPoints query failed:', err);
    throw err;
  }
};

export function formatIndianNumber(number) {
  if (isNaN(number)) return number;

  const [integerPart, decimalPart] = number.toString().split('.');

  // Add commas according to the Indian numbering system
  const formattedInteger = integerPart
    .replace(/(\d)(?=(\d\d)+\d$)/g, '$1,')
    .replace(/^(\d{1,2}),/, '$1,'); // Adjust for the first two digits

  return decimalPart ? `${formattedInteger}.${decimalPart}` : formattedInteger;
}
