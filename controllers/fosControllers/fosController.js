// import connectToDatabase from '../../db/dbConfig.js';
import connectToFosDatabase from '../../db/dbFOSConfig.js';
import sql from 'mssql';
import axios from 'axios';
import { areNamesEquivalent } from '../../utils/utils.js';
import {
  insertFOSTransactionAuditLog,
  getFOSNameFromDB,
  verifyFosId,
  verifyFOSBankAndName,
  calculateFosFinalRedeemablePoints,
  checkFosExistingTransaction,
  addFosTransactionPendingRecords,
  executeFosIMPSTransaction,
  verifyFosUPIandName,
  executeFosUPITransaction,
  findFOSIdByUUID,
  getFosNameUpdatedByAdminRm,
} from '../../utils/fosWalletUtils.js';
const node_env = process.env.NODE_ENV;

export const fosAddBankAccount = async (req, res) => {
  const { id_number, ifsc, bank_name, branch_name, upi_id, fos_id, user_name } = req.body;
  // console.log(req.body, '(fos) add bank details');

  // Step 1: Call the findFOSIdByUUID function to fetch the FOS ID from the database
  const fosIdFromDB = await findFOSIdByUUID(fos_id);
  if (!fosIdFromDB) {
    return res.status(404).json({
      success: false,
      message: 'FOS ID not found.',
    });
  }

  //  console.log('(fos) Found FOS ID in UPI: ', fosIdFromDB);

  if (!id_number || !ifsc) {
    return res.status(400).json({ msg: 'All fields are required' });
  }

  try {
    BigInt(id_number);
  } catch (e) {
    //    console.log('(fos) Invalid account number');
    return res.status(400).json({ msg: 'Invalid account number' });
  }

  try {
    let pool = await connectToFosDatabase();

    let checkResult = await pool
      .request()
      .input('account_number', sql.VarChar, id_number)
      .input('IFSC_code', sql.VarChar, ifsc).query(`
                SELECT COUNT(*) as count FROM [fos_bank_details]
                WHERE account_number = @account_number AND IFSC_code = @IFSC_code
              `);

    if (checkResult.recordset[0].count > 0) {
      console.log('(fos) Account already exists');
      return res.status(400).json({ msg: 'Account already exists' });
    }

    let fosPanNameResult = await pool.request().input('fos_id', sql.Int, fosIdFromDB).query(`
            SELECT name FROM FOS
            WHERE id = @fos_id;
          `);
    const fosPanName = fosPanNameResult.recordset[0].name;
    //   console.log('(fos) pan name', fosPanNameResult);

    if (fosPanName !== user_name) {
      //   console.log('(fos) fosPanName !== user_name');
      return res.status(400).json({ msg: 'FOS name not match with our DB.' });
    }

    const token = `eyJ0eXAiOiJKV1QiLCJhbGciOiJIUzI1NiJ9.eyJmcmVzaCI6ZmFsc2UsImlhdCI6MTY0NzEwNDcxNCwianRpIjoiOWNhMDViZTAtZTMwYS00NTc5LTk5MzEtYWY3MmVmYzg1ZGFhIiwidHlwZSI6ImFjY2VzcyIsImlkZW50aXR5IjoiZGV2LmphdmRla2Fyc0BhYWRoYWFyYXBpLmlvIiwibmJmIjoxNjQ3MTA0NzE0LCJleHAiOjE5NjI0NjQ3MTQsInVzZXJfY2xhaW1zIjp7InNjb3BlcyI6WyJyZWFkIl19fQ.cGYIaxfNm0BDCol5_7I1DaJFZE-jXSel2E63EHl2A4A`;

    const verificationResponse = await axios.post(
      'https://kyc-api.surepass.io/api/v1/bank-verification/pennyless',
      { id_number, ifsc, ifsc_details: true },
      {
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
      }
    );

    const verificationData = verificationResponse?.data;

    // // The code below is currently commented out because it may be needed in the future.

    let verifyName = false;
    verifyName = areNamesEquivalent(verificationData?.data?.full_name, fosPanName);
    if (!verifyName) {
      //   console.log('(fos) NAME VERIFICATION --- > NORMAL FLOW FAILED NOW LOOKING FOR UPDATED NAME.');
      const updatedNamesByRM = await getFosNameUpdatedByAdminRm(fosIdFromDB);
      //  console.log('(fos) updatedNamesByRM received ------------> ', updatedNamesByRM);
      //  console.log('(fos) NAME IN BANK ----------> ', verificationData?.data?.full_name);

      verifyName =
        Array.isArray(updatedNamesByRM) &&
        updatedNamesByRM.length > 0 &&
        updatedNamesByRM?.some((element) =>
          areNamesEquivalent(verificationData?.data?.full_name, element?.fos_bank_name)
        );
    }
    //  console.log('(fos) verifyName new value ------>', verifyName);

    // LOG VALUES OF NAME VERIFICATION BOTH - (SUCCESS and FAILED)
    const logValues = {
      userId: fosIdFromDB,
      userName: fosPanName,
      bankUpiUserName: verificationData?.data?.full_name || 'N.A.',
      requestType: 'NAME_VERIFICATION',
      requestDetails: JSON.stringify(req.body),
      pointsManipulated: 0,
      ipAddress: req.headers['x-forwarded-for'] || req.connection.remoteAddress,
      transactionMethod: 'IMPS',
      verificationStatus: verifyName ? 'PASS' : 'FAIL',
      attemptCount: 0,
      remarks: 'Name verification during add bank account.',
    };
    //  console.log('(fos) log values in fosAdd bank account', logValues);

    await insertFOSTransactionAuditLog(logValues);

    // Handle account name mismatch
    if (!verifyName) {
      return res.status(400).json({
        msg: 'Your bank account name does not match with VJ database',
        details: verificationData,
        customerName: fosPanName,
        nameAsPerBankUPI: verificationData?.data?.full_name || 'N.A.',
      });
    }

    // Handle specific cases like invalid account or IFSC code
    if (verificationData.status_code === 500 && verificationData.success === false) {
      // Check if the message is "Contact Support"
      if (verificationData.message === 'Contact Support.') {
        return res.status(400).json({
          msg: 'Invalid IFSC code & Account number',
          details: verificationData,
        });
      } else if (!verificationData.data.account_exists) {
        return res.status(400).json({
          msg: 'Invalid account number',
          details: verificationData.data,
        });
      }
    }

    if (!verificationData.data.ifsc_details.ifsc) {
      return res.status(400).json({
        msg: 'Invalid IFSC code',
        details: verificationData.data,
      });
    }

    if (!verificationData.data.ifsc_details.imps) {
      return res.status(400).json({
        msg: 'IMPS is disabled for your account',
        details: verificationData.data,
      });
    }

    // If all validations pass, insert into the database
    let result = await pool
      .request()
      .input('fos_user_id', sql.Int, fosIdFromDB)
      .input(
        'bank_name',
        sql.VarChar,
        bank_name || verificationData.data.bank_name || 'Unknown Bank'
      )
      .input('account_number', sql.VarChar, id_number)
      .input('IFSC_code', sql.VarChar, ifsc)
      .input(
        'branch_name',
        sql.VarChar,
        branch_name || verificationData.data.branch_name || 'Unknown Branch'
      )
      .input('upi_id', sql.VarChar, upi_id)
      .input('bank_account_holder_name', sql.VarChar, verificationData.data.full_name)

      .input('status', sql.VarChar, 'verified').query(`
             INSERT INTO [fos_bank_details]
             ([fos_user_id], [bank_name], [account_number], [IFSC_code], [branch_name], [upi_id], [status], [bank_account_holder_name])
             VALUES
             (@fos_user_id, @bank_name, @account_number, @IFSC_code, @branch_name, @upi_id, @status, @bank_account_holder_name)
           `);

    if (result.rowsAffected[0] > 0) {
      return res.status(200).json({
        msg: 'Account verified and added successfully',
        status: 'verified',
      });
    } else {
      return res.status(500).json({ msg: 'Failed to add account to the database' });
    }
  } catch (error) {
    // catch (error) {

    //   console.error("Error occurred", error);

    //   // Handle specific error from axios or fallback to a generic error
    //   if (error.response) {
    //     return res.status(error.response.status).json({ msg: error.response.data.message });
    //   } else {
    //     return res.status(500).json({ msg: "An unexpected error occurred. Please try again later." });
    //   }
    // }

    // Handle specific error from axios response if it exists
    if (error.response) {
      console.error('(fos) error.respone.data', error.response.data);
      // Return the entire response object for detailed debugging
      if (error.response.data.success === false) {
        // Check if the message is "Contact Support"
        if (
          error.response.data.data.account_exists == false &&
          !error.response.data.data.ifsc_details?.ifsc
        ) {
          return res.status(400).json({
            msg: 'Invalid IFSC code & Account number',
            details: error.response.data,
          });
        } else if (
          !error.response.data.data.account_exists &&
          error.response.data.data.ifsc_details?.ifsc
        ) {
          return res.status(400).json({
            msg: 'Invalid account number',
            details: error.response.data.data,
          });
        } else if (
          error.response.data.data.account_exists &&
          !error.response.data.data.ifsc_details?.ifsc
        ) {
          return res.status(400).json({
            msg: 'Invalid IFSC code',
            details: error.response.data.data,
          });
        }
      }
      return res.status(error.response.status).json({
        msg: 'Error occurred during verification',
        error: error.response.data, // Send the full error data received from the API
      });
    } else {
      // If there's no response (other types of errors), return the whole error object
      console.error('(fos) Error occurred:', error);
      return res.status(500).json({
        msg: 'An unexpected error occurred. Please try again later.',
        error: error.message || error, // Return the error message or the whole error object
      });
    }
  }
};

export const fosRedeemPointsIMPSTransaction = async ({
  fosId,
  fosName: fosNameFromFrontEnd,
  fosMobile,
  points,
  fosBankId,
  tds,
  req,
}) => {
  if (points && points > 1000000) {
    throw {
      status: 400,
      success: false,
      message: 'To redeem an amount greater than 10 lakhs, please contact your Sales Manager.',
    };
  }

  if (!fosId || !fosNameFromFrontEnd || !fosMobile || !points || !fosBankId || !tds) {
    throw {
      status: 400,
      success: false,
      message: 'All fields are required .',
    };
  }

  // Step 1: Call the findFOSIdByUUID function to fetch the FOS ID from the database
  const fosIdFromDB = await findFOSIdByUUID(fosId);
  if (!fosIdFromDB) {
    throw {
      status: 404,
      success: false,
      message: 'FOS ID not found.',
    };
  }

  console.log('(fos) Found FOS ID in UPI: ', fosIdFromDB);
  // // Validate specific field types and values
  // if (typeof fosId !== 'number' || fosId <= 0) {
  //   return res.status(400).json({
  //     success: false,
  //     message: 'All fields are mandatory and must be in the correct format. fos id',
  //   });
  // }

  //---------------------------------- RATE LIMITING STARTS LOGIC----------------------------------------------------
  // In-memory store to track requests
  if (!global.customerRateLimits) {
    global.customerRateLimits = new Map();
  }

  const currentTime = Date.now();
  const windowMs = 5 * 60 * 1000; // 5 minutes
  const maxRequests = 3; // Maximum requests allowed in the time window

  // Retrieve or initialize the request timestamps for the FOS
  let customerRequests = global.customerRateLimits.get(fosId) || [];

  // Filter out timestamps older than the rate-limiting window
  customerRequests = customerRequests.filter((timestamp) => currentTime - timestamp < windowMs);

  // Check if the number of requests exceeds the limit
  if (customerRequests.length >= maxRequests) {
    throw {
      status: 429,
      success: false,
      message: 'Too many requests. Please wait 5 minutes before trying again.',
    };
  }

  // Add the current request timestamp
  customerRequests.push(currentTime);

  // Update the Map with the new timestamps for this FOS
  global.customerRateLimits.set(fosId, customerRequests);

  // Calculate the current attempt count
  const attemptCount = customerRequests.length;

  //---------------------------------- RATE LIMITING LOGIC ENDS HERE----------------------------------------------------

  // Extract IP address
  const ipAddress = req.headers['x-forwarded-for'] || req.connection.remoteAddress;

  if (typeof fosNameFromFrontEnd !== 'string' || fosNameFromFrontEnd.trim() === '') {
    throw {
      status: 400,
      success: false,
      message: 'All fields are mandatory and must be in the correct format. name',
    };
  }

  if (typeof points !== 'number' || points <= 0) {
    throw {
      status: 400,
      success: false,
      message: 'All fields are mandatory and must be in the correct format. points',
    };
  }

  // If all validations pass
  //  console.log('(fos) Input validation passed.');

  // Data base connection

  const pool = await connectToFosDatabase(); // Establish DB connection
  const transactionOne = new sql.Transaction(pool); // Initialize the first transaction
  let fosName = ''; // Customer Name to be used accross transaction
  try {
    // Start the first transaction
    await transactionOne.begin();
    //  console.log('(fos) Transaction One started...');

    fosName = await getFOSNameFromDB(fosIdFromDB, transactionOne);
    //  console.log('(fos) fosName change ----> ', fosName);

    if (!fosName || fosName == '') {
      console.log('(fos) -1. Transaction One rollback called...');
      await transactionOne.rollback();
      throw new Error('Invalid FOS Name.');
    }

    // Step 0: Verify USER_ID and PROJECT_ID
    const isValidFOSId = await verifyFosId(fosIdFromDB, transactionOne);
    if (!isValidFOSId) {
      console.log('(fos) 0. Transaction One rollback called...');
      await transactionOne.rollback();
      throw new Error('Invalid FOSID.');
    }
    // Step 1: Verify Bank Details and name
    const bankDetails = await verifyFOSBankAndName(fosIdFromDB, fosBankId, fosName, transactionOne);
    console.log('(fos) verifyFOSBankAndName result --> ', bankDetails);
    if (!bankDetails) {
      console.log('(fos) 1. Transaction One rollback called...');
      await transactionOne.rollback();
      throw new Error('Bank Details or Name Verification Failed.');
    }

    // Destructure Account number and IFSC for further use.
    const { beneAccNo, beneIFSC } = bankDetails;

    // Step 2: Calculate redeemable points
    let finalRedeemablePointsWithTDS = await calculateFosFinalRedeemablePoints(
      fosIdFromDB,
      transactionOne,
      tds
    );
    console.log('(fos) finalRedeemablePointsWithTDS --> ', finalRedeemablePointsWithTDS);
    if (!Array.isArray(finalRedeemablePointsWithTDS) || finalRedeemablePointsWithTDS.length <= 0) {
      console.log('(fos) 2. Transaction One rollback called...');
      await transactionOne.rollback();
      throw new Error('No redeemable points found in our records.');
    }

    // Remove negative and zero values
    finalRedeemablePointsWithTDS = finalRedeemablePointsWithTDS.filter(
      ({ transactionValue }) => transactionValue > 0
    );
    console.log(
      '(fos) After filtering out 0 and negative values --> ',
      finalRedeemablePointsWithTDS
    );

    // Check if calculated points and points from FE are equal
    const areFEandBEPointsEqual =
      finalRedeemablePointsWithTDS.reduce((sum, item) => sum + (item.points || 0), 0) === points;
    // const areFEandBEPointsEqual = true;
    console.log('(fos) areFEandBEPointsEqual', areFEandBEPointsEqual);

    if (!areFEandBEPointsEqual) {
      console.log('(fos) FE and BE points not equal');
      console.log('(fos) 3. Transaction One rollback called...');
      await transactionOne.rollback();
      throw new Error('Invalid user points.');
    }

    if (Array.isArray(finalRedeemablePointsWithTDS) && finalRedeemablePointsWithTDS.length <= 0) {
      console.log('(fos) 3. Transaction One rollback called...');
      await transactionOne.rollback();
      throw new Error('No redeemable points found in our records.');
    }

    const isSimilarTransactionExist = await checkFosExistingTransaction(
      fosIdFromDB,
      finalRedeemablePointsWithTDS,
      transactionOne
    );
    if (isSimilarTransactionExist) {
      await transactionOne.rollback();
      throw new Error(
        'A similar transaction has already been processed. Please contact Relationship Manager.'
      );
    }

    // Step 4: Add pending records
    const pendingRecordsAdded = await addFosTransactionPendingRecords(
      fosIdFromDB,
      fosName,
      'IMPS',
      beneAccNo,
      beneIFSC,
      '',
      finalRedeemablePointsWithTDS,
      transactionOne
    );
    console.log('(fos) pendingRecordsAdded: ', pendingRecordsAdded);
    // Commit the first transaction
    if (pendingRecordsAdded) {
      console.log('(fos) Committing first transaction...');
      await transactionOne.commit();
      console.log('(fos) First transaction committed successfully.');
    } else {
      // Rollback the first transaction
      console.log('(fos) 4. Rollback first transaction...');
      await transactionOne.rollback();
      throw new Error('Something went wrong. Please try again.');
    }

    //-----------------------------------------------------------------------------------------------------------------------
    // 2nd TRANSACTION STARTS HERE
    //-----------------------------------------------------------------------------------------------------------------------

    // Create the second transaction using the same pool
    // const transactionTwo = new sql.Transaction(pool);
    // await transactionTwo.begin();
    console.log('(fos) executeUPITransaction started...');

    try {
      // Step 5: Execute IMPS transactions and update pending records
      const finalArrayOfTransactionsExecuted = await executeFosIMPSTransaction(
        fosIdFromDB,
        fosName,
        beneAccNo,
        beneIFSC,
        finalRedeemablePointsWithTDS,
        pool
      );

      console.log('(fos) finalArrayOfTransactionsExecuted: ', finalArrayOfTransactionsExecuted);
      if (!finalArrayOfTransactionsExecuted || finalArrayOfTransactionsExecuted.length === 0) {
        throw new Error('Transaction failed! For help, visit the Redeem section to raise a query.');
      }

      // SEND WHATSAPP MESSAGES FOR SUCCESSFULL TRANSACTIONS
      // try {
      //   console.log('Executing Whatsapp logic...');
      //   await processRedeemPointsWhatsappMessages(
      //     customerName,
      //     customerMobile,
      //     finalArrayOfTransactionsExecuted
      //   );
      // } catch (error) {
      //   console.error('ERROR OCCURED WHILE SENDING WHATSAPP MESSAGE: ', error.message);
      // }

      // Commit the second transaction
      // console.log("Committing second transaction...");
      // await transactionTwo.commit();
      console.log('(fos) Second transaction committed successfully.');

      // Return success response
      return {
        status: 200,
        body: {
          success: true,
          message: 'IMPS Transaction Completed.',
          transactions: finalArrayOfTransactionsExecuted,
        },
      };
    } catch (secondError) {
      console.error('(fos) Error in second transaction: ', secondError);

      // Rollback the second transaction
      console.log('(fos) Rollback second transaction...');
      // await transactionTwo.rollback();

      throw secondError; // Rethrow to the outer catch
    }
  } catch (error) {
    console.error('(fos) Error in fosRedeemPointsIMPSTransaction: ', error);

    // Rollback the first transaction if it wasn't committed
    if (transactionOne._rollbackOnError) {
      console.log('(fos) Rollback first transaction...');
      await transactionOne.rollback();
    }

    // Return error response
    return {
      success: false,
      message: error.message,
    };
  } finally {
    // Release the database connection
    // if (pool) {
    //   pool.close();
    //   console.log("Database connection released.");
    // }
  }
};

export const fosRedeemPointsUPITransaction = async ({
  fosId,
  fosName: fosNameFromFE,
  fosMobile,
  points,
  upiId,
  tds,
  req,
}) => {
  console.log('(fos) FOS RedeemPointsUPITransaction controller called...');
  console.log(
    '(fos)  fos RedeemPointsUPITransaction req.body: ',
    fosId,
    fosNameFromFE,
    fosMobile,
    points,
    upiId,
    tds
  );

  // Validate required fields
  if (!fosId || !fosNameFromFE || !fosMobile || !points || !upiId || !tds) {
    throw {
      success: false,
      status: 400,
      message: 'All fields are required.',
    };
  }

  // Step 1: Call the findFOSIdByUUID function to fetch the FOS ID from the database
  const fosIdFromDB = await findFOSIdByUUID(fosId);
  if (!fosIdFromDB) {
    throw {
      success: false,
      status: 404,
      message: 'FOS ID not found.',
    };
  }

  console.log('(fos) Found FOS ID in UPI: ', fosIdFromDB);

  // --- NEW LOGIC ---
  //---------------------------------- RATE LIMITING STARTS LOGIC----------------------------------------------------
  // In-memory store to track requests
  if (!global.customerRateLimits) {
    global.customerRateLimits = new Map();
  }

  const currentTime = Date.now();
  const windowMs = 5 * 60 * 1000; // 5 minutes
  const maxRequests = 3; // Maximum requests allowed in the time window

  // Retrieve or initialize the request timestamps for the FOS
  let customerRequests = global.customerRateLimits.get(fosIdFromDB) || [];

  // Filter out timestamps older than the rate-limiting window
  customerRequests = customerRequests.filter((timestamp) => currentTime - timestamp < windowMs);

  // Check if the number of requests exceeds the limit
  // if (customerRequests.length >= maxRequests) {
  //   return res.status(429).json({
  //     success: false,
  //     message: 'Too many requests. Please wait 5 minutes before trying again.',
  //   });
  // }

  // Add the current request timestamp
  customerRequests.push(currentTime);

  // Update the Map with the new timestamps for this FOS
  global.customerRateLimits.set(fosIdFromDB, customerRequests);

  // Calculate the current attempt count
  const attemptCount = customerRequests.length;

  //---------------------------------- RATE LIMITING LOGIC ENDS HERE----------------------------------------------------

  // Extract IP address
  const ipAddress = req.headers['x-forwarded-for'] || req.connection.remoteAddress;

  // 17 Jan 2025 RNL launch check
  // if (points && points > 110000) {
  //   const upiLogValues = {
  //     fosId: fosIdFromDB,
  //     fosName: fosNameFromFE,
  //     bankUpiUserName: '',
  //     requestType: 'POINTS_VERIFICATION',
  //     requestDetails: JSON.stringify(req.body),
  //     pointsManipulated: 1,
  //     ipAddress: ipAddress,
  //     transactionMethod: 'UPI',
  //     verificationStatus: 'SUSPICIOUS',
  //     attemptCount: attemptCount,
  //     remarks: 'Points are manipulated.',
  //   };
  //   console.log(upiLogValues, 'upi log');

  //   // Insert log into transaction_audit_logs
  //   await insertFOSTransactionAuditLog(upiLogValues);
  //   throw {
  //     success: false,
  //     status: 400,
  //     message: 'You do not have sufficient points balance.',
  //   };
  // }

  if (typeof fosNameFromFE !== 'string' || fosNameFromFE.trim() === '') {
    throw {
      success: false,
      status: 400,
      message: 'All fields are mandatory and must be in the correct format.',
    };
  }

  if (typeof points !== 'number' || points <= 0) {
    throw {
      success: false,
      status: 400,
      message: 'All fields are mandatory and must be in the correct format.',
    };
  }

  // CHECK IF VALID UPI ID
  const upiRegex = /^[a-zA-Z0-9_.-]+@[a-zA-Z0-9.-]+$/;
  if (!upiRegex.test(upiId)) {
    throw {
      success: false,
      status: 400,
      message: 'Invalid UPI ID format.',
    };
  }

  // If all validations pass
  console.log('(fos) Input validation passed.');

  const pool = await connectToFosDatabase(); // Establish DB connection
  const transactionOne = new sql.Transaction(pool); // Initialize the first transaction
  let fosName = '';
  try {
    // Start the first transaction
    await transactionOne.begin();
    console.log('(fos) Transaction One started...');
    // console.log(
    //   "ransactionOne._rollbackOnError: ",
    //   transactionOne._rollbackOnError
    // );

    fosName = await getFOSNameFromDB(fosIdFromDB, transactionOne);
    console.log('(fos) fosName 16 JAN change ----> ', fosName);

    if (!fosName || fosName == '') {
      console.log('(fos) -1. Transaction One rollback called...');
      await transactionOne.rollback();
      throw new Error('Invalid FOS name.');
    }

    // Step 0: Verify USER_ID and PROJECT_ID
    const isValidUserAndProjectId = await verifyFosId(fosIdFromDB, transactionOne);
    if (!isValidUserAndProjectId) {
      console.log('(fos) 0. Transaction One rollback called...');
      await transactionOne.rollback();
      throw new Error('Invalid UserId .');
    }

    // Step 1: Verify UPI ID and name
    const upiIdandNameVerified = await verifyFosUPIandName(
      fosIdFromDB,
      upiId,
      fosName,
      transactionOne,
      req,
      ipAddress,
      attemptCount
    );
    console.log(
      '(fos) ----------------- upiIdandNameVerified --------------',
      upiIdandNameVerified
    );

    if (!upiIdandNameVerified?.verificationSuccess) {
      console.log('(fos) 1. Transaction One rollback called...');
      await transactionOne.rollback();
      // throw new Error("UPI ID or Name Verification Failed.");
      const errorDetails = {
        message: 'UPI ID or Name Verification Failed.',
        fosName: fosName, // Assuming you have `fosName` available in the context
        bankVerifiedName: upiIdandNameVerified?.nameAsPerBankUPI, // Assuming you have `nameAsPerBankUPI` available
      };

      console.log('(fos) -----------------throwing errorDetails --------------', errorDetails);
      // Pass the error details to the frontend
      throw errorDetails; // This can be caught and handled by your error middleware or frontend
    }

    // Step 2: Calculate redeemable points
    let finalRedeemablePointsWithTDS = await calculateFosFinalRedeemablePoints(
      fosIdFromDB,
      transactionOne,
      tds
    );
    console.log('(fos) finalRedeemablePointsWithTDS --> ', finalRedeemablePointsWithTDS);
    if (!Array.isArray(finalRedeemablePointsWithTDS) || finalRedeemablePointsWithTDS.length <= 0) {
      console.log('(fos) 2. Transaction One rollback called...');
      await transactionOne.rollback();
      throw new Error('No redeemable points found in our records.');
    }

    // Remove negative and zero values
    finalRedeemablePointsWithTDS = finalRedeemablePointsWithTDS.filter(
      ({ transactionValue }) => transactionValue > 0
    );
    console.log(
      '(fos) After filtering out 0 and negative values --> ',
      finalRedeemablePointsWithTDS
    );
    if (Array.isArray(finalRedeemablePointsWithTDS) && finalRedeemablePointsWithTDS.length <= 0) {
      console.log('3. Transaction One rollback called...');
      await transactionOne.rollback();
      throw new Error('No redeemable points found in our records.');
    }

    // Check if calculated points and points from FE are equal
    const areFEandBEPointsEqual =
      finalRedeemablePointsWithTDS.reduce((sum, item) => sum + (item.points || 0), 0) === points;
    if (!areFEandBEPointsEqual) {
      console.log('(fos) FE and BE points not equal');
      console.log('(fos) 3. Transaction One rollback called...');
      await transactionOne.rollback();
      throw new Error('Invalid user points.');
    }

    // Step 3: Check if already similar debit entry exists
    const isSimilarTransactionExist = await checkFosExistingTransaction(
      fosIdFromDB,
      finalRedeemablePointsWithTDS,
      transactionOne
    );
    if (isSimilarTransactionExist) {
      await transactionOne.rollback();
      throw new Error(
        'A similar transaction has already been processed. Please contact Relationship Manager.'
      );
    }

    // Step 4: Add pending records
    // const pendingRecordsAdded = await addTransactionPendingRecords(fosId, customerName, upiId, finalRedeemablePointsWithTDS, transactionOne);
    const pendingRecordsAdded = await addFosTransactionPendingRecords(
      fosIdFromDB,
      fosName,
      'UPI',
      null,
      null,
      upiId,
      finalRedeemablePointsWithTDS,
      transactionOne
    );
    console.log('(fos) pendingRecordsAdded: ', pendingRecordsAdded);

    // Commit the first transaction
    if (pendingRecordsAdded) {
      console.log('(fos) Committing first transaction...');
      await transactionOne.commit();
      console.log('(fos) First transaction committed successfully.');
    } else {
      // Rollback the first transaction
      console.log('(fos) 4. Rollback first transaction...');
      await transactionOne.rollback();
      throw new Error('Something went wrong. Please try again.');
    }

    //-----------------------------------------------------------------------------------------------------------------------
    // 2nd TRANSACTION STARTS HERE
    //-----------------------------------------------------------------------------------------------------------------------

    // Create the second transaction using the same pool
    // const transactionTwo = new sql.Transaction(pool);
    // await transactionTwo.begin();
    console.log('(fos) executeUPITransaction started...');

    try {
      // Step 5: Execute UPI transactions and update pending records
      const finalArrayOfTransactionsExecuted = await executeFosUPITransaction(
        fosIdFromDB,
        fosName,
        upiId,
        finalRedeemablePointsWithTDS,
        pool
      );

      console.log('(fos) finalArrayOfTransactionsExecuted: ', finalArrayOfTransactionsExecuted);
      if (!finalArrayOfTransactionsExecuted || finalArrayOfTransactionsExecuted.length === 0) {
        throw new Error('Transaction failed! For help, visit the Redeem section to raise a query.');
      }

      // SEND WHATSAPP MESSAGES FOR SUCCESSFULL TRANSACTIONS
      // try {
      //   console.log('Executing Whatsapp logic...');
      //   await processRedeemPointsWhatsappMessages(
      //     fosName,
      //     fosMobile,
      //     finalArrayOfTransactionsExecuted
      //   );
      // } catch (error) {
      //   console.error('ERROR OCCURED WHILE SENDING WHATSAPP MESSAGE: ', error.message);
      // }

      // Commit the second transaction
      // console.log("Committing second transaction...");
      // await transactionTwo.commit();
      console.log('(fos) Second transaction committed successfully.');

      // Return success response
      return {
        status: 200,
        body: {
          success: true,
          message: 'UPI Transaction Completed.',
          transactions: finalArrayOfTransactionsExecuted,
        },
      };
    } catch (secondError) {
      console.error('(fos) Error in second transaction: ', secondError);

      // Rollback the second transaction
      console.log('(fos) Rollback second transaction...');
      // await transactionTwo.rollback();

      throw secondError; // Rethrow to the outer catch
    }
  } catch (error) {
    console.error('(fos) Error in fos RedeemPointsUPITransaction: ', error);

    // Rollback the first transaction if it wasn't committed
    if (transactionOne._rollbackOnError) {
      console.log('(fos) Rollback first transaction...');
      await transactionOne.rollback();
    }

    // Return error response
    if (error.message === 'UPI ID or Name Verification Failed.') {
      throw {
        success: false,
        status: 404,
        message: error.message || 'Some error occured.',
        bankVerifiedName: error?.bankVerifiedName || 'N.A.',
      };
    } else {
      throw {
        status: 400,
        success: false,
        message: error.message,
      };
    }
  } finally {
    // Release the database connection
    // if (pool) {
    //   pool.close();
    //   console.log("Database connection released.");
    // }
  }
};

export const addFosTroubleInPaymentQuery = async (req, res) => {
  try {
    // console.log("addFosTroubleInPaymentQuery controller called...");
    // console.log("req.body", req.body);
    const {
      id,
      name,
      mobile,
      email,
      project,
      wing,
      unit,
      query,
      status,
      payment_issue_type,
      payment_error_message,
    } = req.body; // Assuming data comes from the request body

    if (!id || !name || !mobile) {
      return res.status(400).json({
        message: 'ID, NAME, MOBILE is required.',
        success: false,
      });
    }

    // Step 1: Call the findFOSIdByUUID function to fetch the FOS ID from the database
    const fosIdFromDB = await findFOSIdByUUID(id);
    if (!fosIdFromDB) {
      return res.status(404).json({
        success: false,
        message: 'FOS ID not found.',
      });
    }

    console.log('(fos) Found FOS ID in UPI: ', fosIdFromDB);

    let pool = await connectToFosDatabase();
    let queryResult = await pool
      .request()
      .input('first_name', sql.VarChar, name) // Saving Full name in this column
      .input('last_name', sql.VarChar, '') // We don't have FName and LName separately.
      .input('mobile', sql.VarChar, mobile)
      .input('email', sql.VarChar, email)
      .input('project', sql.VarChar, project)
      .input('wing', sql.VarChar, wing)
      .input('unit', sql.VarChar, unit)
      .input('query', sql.VarChar, query)
      .input('fos_user_id', sql.Int, fosIdFromDB)
      .input('payment_issue_type', sql.VarChar, payment_issue_type || null) // Optional: default to null if not provided
      .input('status', sql.VarChar, 'open') // Default value for status
      .input('Created_at', sql.DateTime, new Date()) // Current timestamp
      .input('payment_error_message', sql.VarChar, payment_error_message || null).query(`
        INSERT INTO fos_queries
          (first_name, last_name, mobile, email, project, wing, unit, query, fos_user_id, payment_issue_type,  status, Created_at, payment_error_message)
        VALUES
          (@first_name, @last_name, @mobile, @email, @project, @wing, @unit, @query, @fos_user_id, @payment_issue_type,  @status, @Created_at, @payment_error_message)
      `);

    return res.status(200).json({
      message: 'Query added successfully',
      success: true,
    });
  } catch (error) {
    console.error('(fos) Error in addFosTroubleInPaymentQuery: ', error);
    return res.status(400).json({
      message: 'An error occurred while adding the query',
      success: false,
    });
  }
};

export const getFosBankAccountsByFosUUID = async (req, res) => {
  const { fos_id } = req.query;
  console.log('(fos) getFosBankAccountsByFosUUID', req.query);

  try {
    // Step 1: Call the findFOSIdByUUID function to fetch the FOS ID from the database
    const fosIdFromDB = await findFOSIdByUUID(fos_id);
    if (!fosIdFromDB) {
      return res.status(404).json({
        success: false,
        message: 'FOS ID not found.',
      });
    }

    const pool = await connectToFosDatabase();

    const result = await pool.request().input('fosIdFromDB', fosIdFromDB).query(`
    SELECT account_number, IFSC_code, bank_name, branch_name, bank_account_holder_name, fos_user_id, upi_id , id
            FROM [fos_bank_details]
            WHERE 
            fos_user_id=@fosIdFromDB
    `);

    return res.status(200).send({ success: true, data: result.recordset });
  } catch (error) {
    console.log('(fos) Error fetching fos bank details:', error);
    return res.status(500).send('Error fetching bank details');
  }
};

// export const fosPreRedeemtionPanVerification = async (req, res) => {
//   const { fosBankId, fosId, fosMobile, fosNameFromFrontEnd, points, method, upiId } = req.body;

//   console.log('req body in PAN verification', req.body);

//   console.log('fosId', fosId);

//   if (!fosId) {
//     return res.status(400).json({
//       success: false,
//       message: 'All fields are rqeuired.',
//     });
//   }

//   try {
//     let pool = await connectToFosDatabase();

//     // Step 1: Call the findFOSIdByUUID function to fetch the FOS ID from the database
//     const fosIdFromDB = await findFOSIdByUUID(fosId);
//     if (!fosIdFromDB) {
//       return res.status(404).json({
//         success: false,
//         message: 'FOS ID not found.',
//       });
//     }

//     console.log('Found FOS ID in UPI: ', fosIdFromDB);

//     //  fetching the FOS pan from the db using fosId
//     const fosPanResult = await pool.request().input('fosId', sql.Int, fosIdFromDB).query(`
//       SELECT PAN FROM fos WHERE id = @fosId
//     `);
//     //  setting pan value
//     let pan = null;
//     if (fosPanResult.recordset.length > 0) {
//       pan = fosPanResult.recordset[0].PAN;
//     }
//     if (!pan) {
//       return res.status(400).json({
//         success: false,
//         message: 'PAN number not found for the given FOS ID.',
//       });
//     }

//     const verificationResponse = await axios.post(
//       process.env.PAN_VERIFICATION_API_URL,
//       { id_number: pan },
//       {
//         headers: {
//           'Content-Type': 'application/json',
//           Authorization: `Bearer ${process.env.PAN_TOKEN}`,
//         },
//       }
//     );

//     const responseData = verificationResponse?.data;
//     console.log('responseData for FOS', responseData);

//     //-handling invalid pan number
//     if (
//       (responseData?.status_code === 422 && responseData?.success === false) ||
//       responseData?.full_name === ''
//     ) {
//       return res.status(204).json({
//         success: false,
//         message: responseData.message || 'Invalid PAN',
//       });
//     }

//     //  if pan is valid, check if aadhaar is linked
//     if (
//       responseData?.status_code === 200 &&
//       responseData?.success &&
//       responseData?.data?.status === 'valid'
//     ) {
//       const isAadhaarLinked = responseData?.data.aadhaar_linked;
//       console.log(isAadhaarLinked, '===is aadhar linked');

//       //  adding below comment for testing purpose for no aadhaar linked flow
//       // if (isAadhaarLinked) {
//       //   console.log('Aadhaar is linked with this PAN.');
//       //   return res.status(200).json({
//       //     success: false,
//       //     message: 'Aadhaar is linked with this PAN.',
//       //     aadhaarLinked: false,
//       //   });
//       // }

//       // // uncomment this part for correct flow of redeem points transaction

//       if (isAadhaarLinked && method === 'bank') {
//         try {
//           const result = await fosRedeemPointsIMPSTransaction({
//             fosId,
//             fosName: fosNameFromFrontEnd,
//             fosMobile,
//             points,
//             fosBankId,
//             tds: 10,
//             req,
//             res,
//           });

//           // console.log('fos redeem points transaction', result);

//           return res.status(200).json({ data: result });
//         } catch (error) {
//           console.error('Error in fos RedeemPointsIMPSTransaction:', error);
//           return res.status(500).json({
//             success: false,
//             message: error.message || 'Something went wrong while processing the transaction.',
//           });

//         }

//       } else if (isAadhaarLinked && method === 'upi') {
//         try {
//           const result = await fosRedeemPointsUPITransaction({
//             fosIdFromDB,
//             fosName: fosNameFromFE,
//             fosMobile,
//             points,
//             upiId,
//             tds: 10,
//             req,
//           });
//           return res.status(200).json(result);
//         } catch (error) {
//           console.error('Error in processRedeemPointsUPITransaction:', error);
//           return res.status(500).json({
//             success: false,
//             message: error.message || 'Something went wrong while processing the transaction.',
//           });
//         }
//       } else if (!isAadhaarLinked) {
//         return res.status(200).json({
//           success: false,
//           message: 'Aadhaar is NOT linked with this PAN. TDS will be 20%.',
//           aadhaarLinked: false,
//         });
//       }
//     } else {
//       return res.status(500).json({
//         success: false,
//         message: 'PAN verification failed. Please try again later.',
//       });
//     }
//   } catch (error) {
//     console.error('PAN verification error:', error.message);
//     const errorMessage = error.message || 'Unknown error';
//     console.log('error.response', error.response, error.response?.status);
//     return res.status(error.response?.status || 500).json({
//       success: false,
//       message: errorMessage,
//     });
//     // if (!res.headersSent) {
//     //   return res.status(500).json({ error: 'Internal server error' });
//     // }
//   }
// };

export const fosPreRedeemtionPanVerification = async (req, res) => {
  const { fosBankId, fosId, fosMobile, fosNameFromFrontEnd, points, method, upiId } = req.body;
  const pool = await connectToFosDatabase();
  console.log('(fos) req body in PAN verification', req.body);
  console.log('(fos) fosId', fosId);

  if (!fosId) {
    return res.status(400).json({
      success: false,
      message: 'All fields are required.',
    });
  }

  //check if fos blacklisted for redeem points transaction

  const blacklistedResult = await pool.request().input('fosId', sql.VarChar, fosId).query(`
    SELECT top 1 is_blacklisted FROM blacklisted_fos WHERE fos_sales_app_id = @fosId
  `);
  console.log('(fos) blacklistedResult', blacklistedResult.recordset);
  if (blacklistedResult.recordset[0]?.is_blacklisted) {
    return res.status(400).json({
      success: false,
      message: 'You are not eligible to redeem points.',
    });
  }

  let pan = null;
  let fos_name = null;

  try {
    const pool = await connectToFosDatabase();
    const tds = 10;

    const fosIdFromDB = await findFOSIdByUUID(fosId);
    if (!fosIdFromDB) {
      return res.status(404).json({
        success: false,
        message: 'FOS ID not found.',
      });
    }

    console.log('(fos) Found FOS ID in UPI: ', fosIdFromDB);

    const fosPanResult = await pool.request().input('id_fos', sql.Int, fosIdFromDB).query(`
      SELECT PAN , name FROM fos WHERE id = @id_fos
    `);

    console.log('(fos) fosPanResult', fosPanResult.recordset);

    if (fosPanResult.recordset.length > 0) {
      pan = fosPanResult.recordset[0].PAN;
      console.log('(fos) pan :', pan);
    }

    if (fosPanResult.recordset.length > 0) {
      fos_name = fosPanResult.recordset[0].name;
      console.log('(fos) fos_name :', fos_name);
    }

    console.log('(fos) fos_name', fos_name);

    if (!pan || !fos_name) {
      return res.status(400).json({
        success: false,
        message: 'FOS Name of PAN not found for given FOS ID',
      });
    }

    const verificationResponse = await axios.post(
      process.env.PAN_VERIFICATION_API_URL,
      { id_number: pan },
      // { id_number: "AKVPU94874" },Add commentMore actions
      // test-check added to display invalid pan modal
      // { id_number:"AKVPU97463" },
      {
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${process.env.PAN_TOKEN}`,
        },
      }
    );

    const responseData = verificationResponse?.data;
    // console.log('responseData for FOS', responseData);

    const panStatus = responseData?.data?.status;
    const panAdhaarLinked = responseData?.data?.aadhaar_linked;

    console.log('(fos) panStatus', panStatus);
    console.log('(fos) panAdhaarLinked', panAdhaarLinked);

    if (
      responseData?.status_code === 200 &&
      responseData?.success &&
      responseData?.data?.status === 'valid'
    ) {
      const isAadhaarLinked = responseData?.data.aadhaar_linked;

      //check for aadhaar not linked with pan test

      // Comment below block again after sandbox testing
      //  if (isAadhaarLinked) {
      //   return res.status(200).json({
      //     body: {
      //       success: false,
      //       message: 'Aadhaar is NOT linked with this PAN. TDS will be 20%.',
      //       aadhaarLinked: false,
      //     },
      //   });
      // }

      if (isAadhaarLinked && method === 'bank') {
        try {
          const result = await fosRedeemPointsIMPSTransaction({
            fosId,
            fosName: fosNameFromFrontEnd,
            fosMobile,
            points,
            fosBankId,
            tds: 10,
            req,
          });

          try {
            await fosLogPanAdhaarRecord({
              panStatus,
              panAdhaarLinked,
              fos_name,
              fosIdFromDB,
              pan,
              tds,
            });
          } catch (logError) {
            console.error('(fos) Error logging PAN-Aadhaar record (imps):', logError.message);
          }

          return res.status(200).json(result);
        } catch (error) {
          console.error('(fos) Error in fos RedeemPointsIMPSTransaction:', error.message);
          return res.status(500).json({
            success: false,
            message: error.message || 'Something went wrong while processing the transaction.',
          });
        }
      } else if (isAadhaarLinked && method === 'upi') {
        try {
          const result = await fosRedeemPointsUPITransaction({
            fosId,
            fosName: fosNameFromFrontEnd,
            fosMobile,
            points,
            upiId,
            tds: 10,
            req,
          });

          try {
            await fosLogPanAdhaarRecord({
              panStatus,
              panAdhaarLinked,
              fos_name,
              fosIdFromDB,
              pan,
              tds,
            });
          } catch (logError) {
            console.error('(fos) Error logging PAN-Aadhaar record (upi):', logError.message);
          }

          return res.status(200).json(result);
        } catch (error) {
          console.error('(fos) Error in processRedeemPointsUPITransaction:', error.message);
          return res.status(500).json({
            success: false,
            message: error.message || 'Something went wrong while processing the transaction.',
          });
        }
      } else if (!isAadhaarLinked) {
        // return res.status(200).json({
        //   success: false,
        //   message: 'Aadhaar is NOT linked with this PAN. TDS will be 20%.',
        //   aadhaarLinked: false,
        // });
        return res.status(200).json({
          status: 200,
          body: {
            success: false,
            message: 'Aadhaar is NOT linked with this PAN. TDS will be 20%.',
            aadhaarLinked: false,
          },
        });
      }
    } else {
      return res.status(500).json({
        success: false,
        message: 'PAN verification failed. Please try again later.',
      });
    }
  } catch (error) {
    console.error('(fos) PAN verification error:', error.message);
    const status_code = error.response?.data?.status_code;
    const responseData = error.response?.data;
    if (status_code === 422 && responseData.message === 'Invalid PAN') {
      {
        const panStatus = responseData?.data?.status;
        const panAdhaarLinked = responseData?.data?.aadhaar_linked;

        await fosLogPanAdhaarRecord({
          panStatus,
          panAdhaarLinked,
          fos_name: fosNameFromFrontEnd,
          fosIdFromDB: fosId,
          pan,
          tds: 0,
        });
        return res.status(422).json({
          success: false,
          message: 'Invalid PAN',
          aadhaarLinked: false,
        });
      }
    }

    if (error.response?.data) {
      return res.status(error.response.status || 500).json({
        success: false,
        source: 'surepass',
        ...error.response.data,
      });
    }
    return res.status(500).json({
      success: false,
      message: error.message || 'Unknown error',
    });
  }
};

export const fosLogPanAdhaarRecord = async ({
  panStatus,
  panAdhaarLinked,
  fos_name: fosNameFromFrontEnd,
  fosIdFromDB,
  pan,
  tds,
  res,
}) => {
  try {
    let pool = await connectToFosDatabase();
    let fosPanResult = {};
    let fosDBID = null;

    if (!fosIdFromDB || fosIdFromDB === null) {
      return res.status(404).json({
        success: false,
        message: 'FOS ID not found.',
      });
    } else {
      fosPanResult = await pool.request().input('id_fos', sql.VarChar, fosIdFromDB).query(`
      SELECT PAN as pan, name ,id FROM fos WHERE fos_sales_app_id = @id_fos
    `);

      console.log('(fos) fosPanResult for invalid check ', fosPanResult.recordset);
      fosDBID = fosPanResult.recordset[0].id;

      console.log(fosDBID, '(fos) check fosdb id  .....');
    }

    if (!panAdhaarLinked || panAdhaarLinked === null) {
      panAdhaarLinked = false;
    }

    console.log('(fos) ----------------> INSIDE LOG CUSTOMER PAN ADHAAR RECORD');
    console.log('(fos) panStatus', panStatus);
    console.log('(fos) panAdhaarLinked', panAdhaarLinked);
    console.log('(fos) fos_name', fosNameFromFrontEnd);
    console.log('(fos) fosIdFromDB ===>', fosIdFromDB, 'fosDBid === >', fosDBID);
    console.log('(fos) pan', pan);
    console.log('(fos) tds :', tds);

    if (!pool) {
      throw new Error('Database connection failed.');
    }

    const query = ` INSERT INTO fos_pan_aadhaar_link_status (fos_user_id, fos_name, fos_pan, is_pan_valid, is_pan_adhaar_linked, tds)
        VALUES (@fos_user_id, @fos_name, @fos_pan, @is_pan_valid, @is_pan_adhaar_linked, @tds);`;
    const insertResult = await pool
      .request()
      .input('fos_user_id', sql.Int, Number.isInteger(fosIdFromDB) ? fosIdFromDB : fosDBID)
      .input('fos_name', sql.NVarChar, fosNameFromFrontEnd)
      .input('fos_pan', sql.VarChar, pan)
      .input('is_pan_valid', sql.NVarChar, panStatus)
      .input('is_pan_adhaar_linked', sql.Bit, panAdhaarLinked)
      .input('tds', sql.Int, tds)
      .query(query);

    // console.log(query)

    if (!insertResult) {
      throw new Error('Database connection failed.');
    }

    if (insertResult.rowsAffected[0] === 1) {
      //     console.log('(fos) ----------------------------> INSERT QUERY EXECUTED SUCCESSFULLY');
    }
  } catch (error) {
    console.error('(fos) error.message', error.message);
  }
};

//adhaar not linked flow
export const fosRedeemCaller = async (req, res) => {
  const { fosId, fosMobile, fosNameFromFrontEnd, points, fosBankId, upiId, method } = req.body;
  console.log('(fos)  fosRedeemCaller called with req.body:', req.body);

  console.log('(fos)  in fos RedeemCaller called with method:', method);
  if (!method) {
    return res.status(400).json({
      success: false,
      message: 'Payment Method is required.',
    });
  }
  const tds = 20;
  try {
    let pool = await connectToFosDatabase();
    const fosIdFromDB = await findFOSIdByUUID(fosId);
    if (!fosIdFromDB) {
      return res.status(404).json({
        success: false,
        message: 'FOS ID not found.',
      });
    }

    console.log('(fos) Found FOS ID in UPI: ', fosIdFromDB);
    const fos_pan = await pool
      .request()
      .input('fosId', sql.Int, fosIdFromDB)
      .query(`SELECT PAN as fos_pan , name FROM fos WHERE id = @fosId`);

    if (fos_pan.recordset.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'FOS PAN not found.',
      });
    }

    const pan = fos_pan.recordset[0].fos_pan;
    const fos_name = fos_pan.recordset[0].name;

    console.log('(fos) fos_pan', fos_pan);
    console.log('(fos) pan', pan);

    if (method === 'bank') {
      try {
        if (!fosId || !fosNameFromFrontEnd || !fosMobile || !points || !fosBankId) {
          return res.status(400).json({
            success: false,
            message: 'All fields are required.',
          });
        }
        const response = await fosRedeemPointsIMPSTransaction({
          fosId,
          fosName: fosNameFromFrontEnd,
          fosMobile,
          points,
          fosBankId,
          tds,
          req,
        });

        try {
          await fosLogPanAdhaarRecord({
            panStatus: 'valid',
            panAdhaarLinked: false,
            fos_name,
            fosIdFromDB,
            pan,
            tds,
          });
        } catch (logError) {
          console.error('(fos) Error logging PAN-Aadhaar record (imps):', logError.message);
        }

        return res.status(200).json(response);
      } catch (error) {
        console.error('(fos) Error in processRedeemIMPSCaller: ', error);
        return res.status(400).json({
          success: false,
          message: error.message,
        });
      }
    } else if (method === 'upi') {
      console.log('(fos) now in actual upi if else block');
      try {
        if (!fosId || !fosNameFromFrontEnd || !fosMobile || !points || !upiId) {
          return res.status(400).json({
            success: false,
            message: 'All fields are required.',
          });
        }
        const response = await fosRedeemPointsUPITransaction({
          fosId,
          fosName: fosNameFromFrontEnd,
          fosMobile,
          points,
          upiId,
          tds,
          req,
        });

        try {
          await fosLogPanAdhaarRecord({
            panStatus: 'valid',
            panAdhaarLinked: false,
            fos_name,
            fosIdFromDB,
            pan,
            tds,
          });
        } catch (logError) {
          console.error('(fos) Error logging PAN-Aadhaar record (upi):', logError.message);
        }

        return res.status(200).json(response);
      } catch (error) {
        console.error('(fos) Error in processRedeemUPICaller: ', error);
        return res.status(400).json({
          success: false,
          message: error.message,
        });
      }
    } else {
      return res.status(400).json({
        success: false,
        message: 'Something went wrong. Please try again later.',
      });
    }
  } catch (error) {
    console.error('(fos) Error in processRedeemCaller: ', error);
    return res.status(400).json({
      success: false,
      message: error.message,
    });
  }
};
