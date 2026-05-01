import sql from 'mssql';
import winston from 'winston';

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

// import  {addrnlNotificationInTable}  from './cronResultAddInTable.js'; // Replace with the actual path
//OLD LOGIC MATCHING DEEPA === DIPA
// export function areNamesEquivalent(name1, name2) {
//   console.log("ARE NAMES EQUIVALENT CALLED --> ", name1, " === ",  name2);

//   // List of common salutations to ignore (without dots)
//   const salutations = ["mr", "mrs", "ms", "dr", "prof", "miss", "shri", "smt"];

//   // Helper function to normalize names
//   function normalizeName(name) {
//     return name
//       .trim()
//       ?.toLowerCase()
//       .split(/\s+/)
//       .filter(word => {
//         // Remove salutations and their variations with dots
//         const normalizedWord = word.replace(/\./g, ""); // Remove dots from the word
//         return !salutations.includes(normalizedWord);
//       });
//   }

//   // Normalize both names
//   const nameArray1 = normalizeName(name1);
//   const nameArray2 = normalizeName(name2);

//   // Use Sets to store the unique words from both names
//   const nameSet1 = new Set(nameArray1);
//   const nameSet2 = new Set(nameArray2);

//   // Find the intersection of the two sets
//   const intersection = Array.from(nameSet1).filter(word => nameSet2.has(word));

//   // Names are equivalent if at least two words match
//   return intersection.length >= 2;
// }
import connectToDatabase from '../db/dbConfig.js';
import { logGlobalEvent } from '../controllers/LogController/logController.js';
/**
 * Utility function to validate required fields in an object.
 * @param {Object} obj  - The object to check.
 * @param {Array<string>} requiredFields - The list of required field names.
 * @param {string} [context=""] - Optional context info (e.g., sales_app_lead_id or function name).
 * @returns {boolean} true if all fields exist, false if missing.
 */
// export function areNamesEquivalent(name1, name2) {
//   console.log("ARE NAMES EQUIVALENT CALLED --> ", name1, " === ", name2);

//   // List of common salutations to ignore (without dots)
//   const salutations = ["mr", "mrs", "ms", "dr", "prof", "miss", "shri", "smt"];

//   // Helper function to normalize names and split into parts
//   function normalizeName(name) {
//     return name
//       .trim()
//       ?.toLowerCase()
//       .split(/\s+/)
//       .filter((word) => {
//         // Remove salutations and their variations with dots
//         const normalizedWord = word.replace(/\./g, ""); // Remove dots from the word
//         return !salutations.includes(normalizedWord);
//       });
//   }

//   // Helper function to extract firstname, middlename, and lastname
//   function extractNameParts(nameArray) {
//     const [firstname, middlename, ...rest] = nameArray;
//     const lastname = rest.length > 0 ? rest.join(" ") : null;
//     return { firstname, middlename, lastname };
//   }

//   // Normalize both names
//   const nameArray1 = normalizeName(name1);
//   const nameArray2 = normalizeName(name2);

//   // Extract name parts
//   const parts1 = extractNameParts(nameArray1);
//   const parts2 = extractNameParts(nameArray2);

//   // Strict check for firstname
//   if (!nameArray1.includes(parts2.firstname)) {
//     return false;
//   }

//   // Check for middlename or lastname match
//   const { middlename: middle2, lastname: last2 } = parts2;

//   // Match middlename or lastname
//   const hasMiddleMatch = middle2 && nameArray1.includes(middle2);
//   const hasLastMatch = last2 && nameArray1.includes(last2);

//   // At least one of middlename or lastname must match
//   return hasMiddleMatch || hasLastMatch;
// }

function normalizeName(name) {
  console.log('NAME RECEIVED IN normalizeName ----> ', name);

  const salutations = ['mr', 'mrs', 'ms', 'dr', 'prof', 'miss', 'shri', 'smt'];
  return name
    .trim()
    ?.toLowerCase()
    .split(/\s+/)
    .filter((word) => {
      // Remove salutations and their variations with dots
      const normalizedWord = word.replace(/\./g, ''); // Remove dots from the word
      return !salutations.includes(normalizedWord);
    });
}

export function areNamesEquivalent(name1, name2) {
  // Normalize both names
  const nameArray1 = normalizeName(name1);
  const nameArray2 = normalizeName(name2);

  // Convert arrays to sets for easy comparison
  const nameSet1 = new Set(nameArray1);
  const nameSet2 = new Set(nameArray2);

  // Ensure both sets are exactly the same (no missing or extra names)
  return nameSet1.size === nameSet2.size && [...nameSet1].every((name) => nameSet2.has(name));
}

export function formatDateAddingFiveThirtyHoursBE(isoDateString) {
  const date = new Date(isoDateString);

  // Add +5:30 hours (5 hours and 30 minutes in milliseconds)
  const offsetMilliseconds = (5 * 60 + 30) * 60 * 1000;
  const adjustedDate = new Date(date.getTime() + offsetMilliseconds);

  // Define options for formatting time and date
  const timeOptions = { hour: 'numeric', minute: 'numeric', hour12: true };
  const dateOptions = { day: 'numeric', month: 'long', year: 'numeric' };

  // Format time and date
  const formattedTime = new Intl.DateTimeFormat('en-US', timeOptions).format(adjustedDate);
  const formattedDate = new Intl.DateTimeFormat('en-US', dateOptions).format(adjustedDate);

  // Format day with suffix
  const dayOfMonth = adjustedDate.getDate();
  const suffix = (dayOfMonth) =>
    dayOfMonth % 10 <= 3 && Math.floor(dayOfMonth / 10) !== 1
      ? ['th', 'st', 'nd', 'rd'][dayOfMonth % 10]
      : 'th';
  const formattedDateWithSuffix = `${dayOfMonth}${suffix(dayOfMonth)}`;

  return `${formattedDate.replace(/\d+/, formattedDateWithSuffix)} • ${formattedTime}`;
}

export async function getProjectUnitConfigKey(farvisionUnitId) {
  try {
    // ------------------------------------------------------------>
    let pool = await connectToDatabase();

    let inventorySelectQuery = await pool.request().input('farvisionUnitId', farvisionUnitId)
      .query(`
                        select
                             Level1, Level2, Level3, Level4, typology, buId
                        from
                             inventory
                        where
                             unitId = @farvisionUnitId
                    `);
    // console.log("inventorySelectQuery: ", inventorySelectQuery);
    // console.log("After Inventory query...");

    // const Level1 = inventorySelectQuery?.recordset[0]?.Level1;
    // const Level2 = inventorySelectQuery?.recordset[0]?.Level2;
    const Level3 = inventorySelectQuery?.recordset[0]?.Level3;
    const Level4 = inventorySelectQuery?.recordset[0]?.Level4;
    const typology = inventorySelectQuery?.recordset[0]?.typology;
    const buId = inventorySelectQuery?.recordset[0]?.buId;

    // get the buildingLevel from HierarchyLevelMapping
    let hlMappingSelectQuery = await pool.request().input('buId', buId || 0).query(`
                    select 
                         BuildingLevel 
                    from 
                        hierarchylevelmapping
                    where 
                        BUId = @buId
                `);
    // console.log("hlMappingSelectQuery: ", hlMappingSelectQuery);

    //Got the buildingLevel Now CREATE FINAL COMBINATION
    const buildingLevel = hlMappingSelectQuery?.recordset[0]?.BuildingLevel;

    let FinalConfigKey = '';

    if (buildingLevel === 'Level3') {
      if (typology === null || typology === undefined || typology === '') {
        FinalConfigKey = `${buId}>>${Level3}>>${Level4}>>${Level4}`;
      } else {
        FinalConfigKey = `${buId}>>${Level3}>>${Level4}>>${typology}`;
      }
    } else if (buildingLevel === 'Level4') {
      if (typology === null || typology === undefined || typology === '') {
        FinalConfigKey = `${buId}>>${Level4}>>${Level4}>>${Level4}`;
      } else {
        FinalConfigKey = `${buId}>>${Level4}>>${typology}>>${typology}`;
      }
    }

    console.log('FinalConfigKey: ', FinalConfigKey);
    return FinalConfigKey || '';
  } catch (error) {
    console.log('error while generating config key: ', error.message);
    return '';
  }
}

export async function validateRequiredFields(
  obj,
  requiredFields = [],
  context = '',
  functionName = '',
  logger
) {
  const missing = requiredFields.filter(
    (field) => obj[field] === undefined || obj[field] === null || obj[field] === ''
  );

  if (missing.length > 0) {
    const message = `Missing Fields in ${functionName}: ${missing.join(', ')}${context ? ` | Context: ${context}` : ''}`;

    console.warn(message);

    // insert logs
    if (logger && typeof logger.error === 'function') {
      try {
        await logger.error(JSON.stringify(message));
      } catch (err) {
        console.error('Logger failed during error logging:', err);
      }
    }

    return { success: false, message: message };
  }

  return { success: true };
}

export const checkRewardBlacklist = async ({ pool, customerId, rewardType, unitId = null }) => {
  const startTime = Date.now();
  try {
    if (!customerId || !rewardType) {
      logger.error('customerId and rewardType are required');
      return {
        success: false,
        message: 'customerId and rewardType are required',
      };
    }

    let query = `
      SELECT *
      FROM customer_reward_blacklist
      WHERE customer_id = @customer_id
        AND reward_type = @reward_type
        AND is_blacklisted = 1
    `;

    if (!pool || typeof pool.request !== 'function') {
      pool = await connectToDatabase();
    }

    const request = pool.request();
    request.input('customer_id', sql.Int, customerId);
    request.input('reward_type', sql.VarChar, rewardType);

    if (unitId) {
      query += ` AND unit_id = @unit_id`;
      request.input('unit_id', sql.Int, unitId);
    }

    const result = await request.query(query);

    const isBlacklisted = result?.recordset?.length > 0;

    return {
      success: true,
      isBlacklisted,
      data: result?.recordset || [],
    };
  } catch (error) {
    logger.error('Error in checkRewardBlacklist:', error.message);

    await logGlobalEvent({
      application: 'RNL',
      event_type: 'BLACKLIST_CHECK',
      entity_type: 'customers',
      entity_id: customerId,
      action: 'Exception in checkRewardBlacklist',
      request_data: { customerId, rewardType, unitId },
      error_message: error,
      status_code: 500,
      duration_ms: Date.now() - startTime,
      severity: 'ERROR',
    });

    throw Error('Error in checkRewardBlacklist:', error.message);
  }
};
