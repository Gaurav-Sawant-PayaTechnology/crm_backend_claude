import sql from 'mssql';
import connectToFosDatabase from '../../db/dbFOSConfig.js';
import connectToDatabase from '../../db/dbConfig.js';

//From RefferalAndLoyalty DB in Inventory Table
async function getInventoryList(project_ids) {
  // console.log('Body in Inventory:', project_ids);
  let pool = await connectToDatabase(); // Connect to Inventory DB
  try {
    let query = `
    SELECT DISTINCT buId, BusinessUnit
    FROM [Inventory]
    WHERE buId IS NOT NULL
  `;

    // If project_ids is provided and is not empty, filter by project_ids using IN
    if (project_ids && project_ids.length > 0) {
      query += ` AND buId IN (${project_ids.join(', ')})`; // Using IN with project_ids array
    }

    // Execute the query
    const result = await pool.request().query(query);

    // console.log('Result INV:', result.recordset);

    return result.recordset;
    // Return the data directly
    // return { success: true, data: result.recordset };
  } catch (error) {
    console.error('Error fetching inventory:', error);
    return { success: false, message: 'Internal server error.' };
  }
}

// async function getRewardConfigs(project_ids) {
//   let pool = await connectToFosDatabase(); // Connect to FOS DB

//   try {
//     // Initialize the base query
//     let query = `
//       SELECT
//           RC.[id] AS rewardId,
//           RC.[project_id],
//           RC.[reward_type],
//           RC.[type],
//           FORMAT(RC.[reward_date], 'yyyy-MM-dd') AS reward_date, -- Format date
//           RC.[previous_referrals],
//           RC.[reward_percentage],
//           RC.[reward_amount],
//           RC.[reward_start_date],
//           RC.[reward_end_date],
//           RC.[is_disabled],
//           RC.[createdAt],
//           RC.[updatedAt],
//           RC.[wing_name],
//           RC.[unit_type],
//           RC.[typology],
//           RC.[config_key],
//           RC.[refferal_bonus_point_id]
//       FROM [fos_reward_config] RC
//       WHERE RC.config_key IS NOT NULL
//         AND RC.type = 'lead_agreement_done'`;

//     // If project_ids is provided and is not empty, filter by project_ids using IN
//     if (project_ids && project_ids.length > 0) {
//       query += ` AND RC.project_id IN (${project_ids.join(', ')})`; // Using IN with project_ids array
//     }

//     // Execute the query
//     const result = await pool.request().query(query);

//     // Check if records are found
//     if (result.recordset.length === 0) {
//       return {
//         success: false,
//         message: 'No data found for the specified projects.',
//       };
//     }

//     console.log('reward result.recordset', result.recordset);

//     // Return the data
//     return {
//       success: true,
//       data: result.recordset,
//     };
//   } catch (err) {
//     console.error('Error fetching reward config:', err);
//     return {
//       success: false,
//       message: 'Internal server error.',
//     };
//   }
// }

export const getFosLeadRewardConfig = async (req, res) => {
  const {
    id,
    search,
    project,
    wingName,
    unit,
    startDate,
    endDate,
    status,
    page = 1,
    pageSize = 10,
  } = req.body;

  let pool = await connectToFosDatabase(); // Connect to FOS DB
  try {
    // Apply pagination (limit results)
    const offset = (page - 1) * pageSize;
    // Initialize the base query
    let query = `
      SELECT
          RC.[id] AS rewardId,
          RC.[project_id],
          RC.[reward_type],
          RC.[type],
          FORMAT(RC.[reward_date], 'yyyy-MM-dd') AS reward_date, -- Format date
          RC.[previous_referrals],
          RC.[reward_percentage],
          RC.[reward_amount],
          RC.[reward_start_date],
          RC.[reward_end_date],
          RC.[is_disabled],
          RC.[createdAt],
          RC.[updatedAt],
          RC.[wing_name],
          RC.[unit_type],
          RC.[typology],
          RC.[config_key],
          RC.[refferal_bonus_point_id]
      FROM [fos_reward_config] RC
      WHERE RC.config_key IS NOT NULL
        AND RC.type = 'lead_agreement_done'
        `;

    // Dynamically apply filters based on the request body parameters
    if (search) {
      query += ` AND (RC.project_id LIKE '%${search}%' OR 
                      RC.reward_type LIKE '%${search}%' OR 
                      RC.type LIKE '%${search}%' OR 
                      RC.reward_date LIKE '%${search}%' OR 
                      RC.reward_amount LIKE '%${search}%' OR 
                      RC.reward_percentage LIKE '%${search}%' OR 
                      RC.previous_referrals LIKE '%${search}%' OR 
                      RC.wing_name LIKE '%${search}%' OR 
                      RC.unit_type LIKE '%${search}%' OR 
                      RC.typology LIKE '%${search}%' OR 
                      RC.config_key LIKE '%${search}%')`;
    }

    if (project) {
      query += ` AND RC.project_id = ${project}`;
    }

    if (wingName) {
      query += ` AND RC.wing_name = '${wingName}'`;
    }

    if (unit) {
      query += ` AND RC.unit_type = '${unit}'`;
    }

    if (startDate) {
      query += ` AND RC.reward_start_date >= '${startDate}'`;
    }

    if (endDate) {
      query += ` AND RC.reward_end_date <= '${endDate}'`;
    }

    if (status) {
      query += ` AND RC.status = '${status}'`;
    }

    query += `
    GROUP BY 
          RC.[id], 
          RC.[project_id], 
          RC.[reward_type], 
          RC.[type], 
          RC.[reward_date], 
          RC.[previous_referrals], 
          RC.[reward_percentage], 
          RC.[reward_amount], 
          RC.[reward_start_date],
          RC.[reward_end_date],
          RC.[is_disabled],
          RC.[createdAt], 
          RC.[updatedAt],
          RC.[wing_name],
          RC.[unit_type],
          RC.[typology],
          RC.[config_key],
          RC.[refferal_bonus_point_id]
    `;

    // Apply pagination (limit results)
    query += `
      ORDER BY RC.createdAt DESC
      OFFSET ${offset} ROWS FETCH NEXT ${pageSize} ROWS ONLY`;

    // Execute the query
    const result = await pool.request().query(query);
    // console.log('result of reward_config', result);

    // Variable to store project_ids (buId)
    let project_ids = [];

    // Multiple records, collect all buIds
    project_ids = result.recordset.map((item) => item.project_id);

    // console.log('project ids', project_ids);

    // Fetch corresponding business unit names from Inventory table using the project_ids
    const inventoryList = await getInventoryList(project_ids); // Pass project_ids array to the function
    // console.log('inventoryList', inventoryList);

    // Check if inventoryList is available
    if (!inventoryList || inventoryList.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'No inventory data found.',
      });
    }

    // console.log('reward result.recordset', result.recordset);
    const finalData = result.recordset.map((reward) => {
      // Find the matching business unit name from inventoryList
      const inventory = inventoryList.find((inv) => inv.buId === reward.project_id);

      return {
        ...reward,
        businessUnit: inventory ? inventory.BusinessUnit : null, // Add BusinessUnit name if found
      };
    });
    // console.log('reward finalData', finalData);

    // Count query to get the total number of records
    let totalCountQuery = `
      SELECT COUNT(*) AS total
      FROM [fos_reward_config] RC
      WHERE 1=1 AND RC.[config_key] IS NOT NULL AND type = 'lead_agreement_done'
    `;

    // Apply the same filters to the count query
    if (search) {
      totalCountQuery += ` AND (RC.type LIKE @search 
      OR RC.reward_type LIKE @search 
      OR RC.project_id LIKE @search 
      OR RC.reward_amount LIKE @search 
      OR RC.reward_percentage LIKE @search 
      OR RC.reward_start_date LIKE @search
      OR RC.reward_end_date LIKE @search
      OR RC.previous_referrals LIKE @search
      OR RC.wing_name LIKE @search 
      OR RC.unit_type LIKE @search
      OR RC.is_disabled LIKE @search)`;
    }
    if (project) {
      totalCountQuery += ` AND RC.project_id = @project`;
    }
    if (wingName) {
      totalCountQuery += ` AND RC.wing_name = @wingName`;
    }
    if (unit) {
      totalCountQuery += ` AND RC.unit_type = @unit`;
    }
    if (startDate) {
      totalCountQuery += ` AND RC.reward_date >= @startDate`;
    }
    if (endDate) {
      totalCountQuery += ` AND RC.reward_date <= @endDate`;
    }
    if (status) {
      totalCountQuery += ` AND RC.[type] = @status`;
    }

    // Execute the count query
    const totalCountResult = await pool
      .request()
      .input('search', `%${search}%`)
      .input('project', project)
      .input('wingName', wingName)
      .input('unit', unit)
      .input('startDate', startDate)
      .input('endDate', endDate)
      .input('status', status)
      .query(totalCountQuery);

    const totalRecords = totalCountResult.recordset[0].total;

    // Check if records are found
    if (result.recordset.length === 0) {
      return res.status(200).json({
        success: false,
        data: [],
        totalRecords: 0,
        message: 'No data found for the specified filters.',
      });
    }

    // Return the data
    return res.status(200).json({
      success: true,
      data: finalData,
      totalRecords: totalRecords, // Adjust based on total count query if needed
    });
  } catch (err) {
    console.error('(fos) Error fetching reward config:', err);

    return res.status(500).json({
      success: false,
      message: 'Internal server error.',
    });
  }
};

export const getFosLeadDetailsById = async (req, res) => {
  const { id } = req.query;
  // console.log('(fos) params ', req.query);

  // const rewardIdInt = parseInt(id, 10);
  // console.log(rewardIdInt,'reward id int');

  if (!id) {
    console.error('(fos) All fields are required');
    return res.status(400).json({ msg: 'All fields are required' });
  }
  try {
    let pool = await connectToFosDatabase();
    const result = await pool.request().input('id', id).query(`
            SELECT * FROM [fos_reward_config]
            where id = ${id}
        `);
    if (!result) {
      console.error('(fos) reward config record not found');
      return res.status(404).json({ msg: 'reward config record not found' });
    }
    res.status(201).json({
      msg: 'reward config details fetched successfully',
      data: result.recordset[0],
    });
  } catch (err) {
    console.error('(fos) getFosLeadDetailsById err', err);
    res.status(500).json({ msg: 'Internal server error' });
  }
};

export const createFosLeadConfig = async (req, res) => {
  const {
    project_id,
    reward_type,
    type,
    reward_amount,
    previous_referrals,
    reward_percentage,
    reward_start_date,
    reward_end_date,
    reward_date,
    wing_name,
    unit_type,
    typology,
    config_key,
    levels,
    selectedPlan,
  } = req.body;
  //console.log(req.body, '(fos) create lead....');

  // Common validation logic
  if (
    !reward_type ||
    !type ||
    reward_amount === null ||
    reward_amount === undefined ||
    previous_referrals === null ||
    previous_referrals === undefined ||
    reward_percentage === null ||
    reward_percentage === undefined ||
    !reward_start_date ||
    !reward_end_date ||
    !reward_date ||
    !wing_name ||
    !unit_type ||
    !typology ||
    !config_key
  ) {
    console.error('(fos) Some fields are missing');
    return res.status(400).json({ msg: 'All required fields must be filled' });
  }

  // Validation for Start Date and End Date
  if (new Date(reward_start_date) > new Date(reward_end_date)) {
    console.error('(fos) Start date cannot be greater than end date');
    return res.status(400).json({ msg: 'Start date cannot be greater than end date' });
  }

  try {
    let pool = await connectToFosDatabase();
    // If a single project ID is selected, insert the reward config for that project
    let result;
    result = await insertFosLeadRewardConfig(pool, {
      project_id,
      reward_type,
      type,
      reward_amount,
      previous_referrals,
      reward_percentage,
      reward_start_date,
      reward_end_date,
      reward_date,
      wing_name,
      unit_type,
      typology,
      config_key,
      levels,
      selectedPlan,
    });

    if (result.error) {
      res.status(500).json({ message: 'Reward not created in fos', data: result });
    } else {
      res.status(200).json({ message: 'Reward created successfully for fos', data: result });
    }
    // }
  } catch (err) {
    console.error('(fos) Error:', err);
    res.status(500).json({ msg: 'Internal server error in fos' });
  }
};

// Helper function to insert a reward config with date range conflict check
const insertFosLeadRewardConfig = async (pool, config) => {
  const {
    project_id,
    reward_type,
    type,
    reward_amount,
    previous_referrals,
    reward_percentage,
    reward_start_date,
    reward_end_date,
    reward_date,
    wing_name,
    unit_type,
    typology,
    config_key,
    selectedPlan,
  } = config;

  const selectedId = isNaN(selectedPlan.id) ? Number(selectedPlan.id) : selectedPlan.id;

  const checkQuery = `
    SELECT is_disabled
    FROM fos_reward_config
    WHERE config_key = @config_key
    AND reward_start_date = @reward_start_date
    AND reward_end_date = @reward_end_date
    AND type = @type
  `;

  const checkRequest = pool
    .request()
    .input('config_key', sql.VarChar, config_key)
    .input('reward_start_date', sql.Date, reward_start_date)
    .input('reward_end_date', sql.Date, reward_end_date)
    .input('type', sql.VarChar, type);
  const existingReward = await checkRequest.query(checkQuery);

  if (existingReward.recordset.length > 0) {
    const isDisabled = existingReward.recordset[0].is_disabled;

    // If the existing record is not disabled, prevent insertion
    if (isDisabled === 0) {
      return {
        error: `This project with the same dates and type is already active and cannot be added again.`,
      };
    } else {
      // If the existing record is disabled, allow adding the same date range and type
      //  console.log('(fos) Allowing record insertion as the existing record is disabled.');
    }
    return { error: `Conflicting date range for project ID ${project_id}` };
  }
  // Allow adding records with different types but same project and same date range
  const checkDifferentTypeQuery = `
    SELECT 1
    FROM fos_reward_config
    WHERE config_key = @config_key
    AND reward_start_date = @reward_start_date
    AND reward_end_date = @reward_end_date
    AND type != @type
`;

  const differentTypeRequest = pool
    .request()
    .input('config_key', sql.VarChar, config_key)
    .input('reward_start_date', sql.Date, reward_start_date)
    .input('reward_end_date', sql.Date, reward_end_date)
    .input('type', sql.VarChar, type);

  const differentTypeReward = await differentTypeRequest.query(checkDifferentTypeQuery);

  let result;
  /////////////
  if (differentTypeReward.recordset.length === 0) {
    const insertQuery = `
    INSERT INTO fos_reward_config 
    (project_id, reward_type, type, reward_amount, previous_referrals, reward_percentage, reward_start_date, reward_end_date, reward_date,wing_name,unit_type,typology,config_key,refferal_bonus_point_id) 
    OUTPUT INSERTED.id, INSERTED.project_id
    VALUES 
    (@project_id, @reward_type, @type, @reward_amount, @previous_referrals, @reward_percentage, @reward_start_date, @reward_end_date, @reward_date,@wing_name,@unit_type,@typology,@config_key,@refferal_bonus_point_id)
  `;

    result = await pool
      .request()
      .input('project_id', sql.Int, project_id)
      .input('reward_type', sql.VarChar, reward_type)
      .input('type', sql.VarChar, type)
      .input('reward_amount', sql.Decimal(10, 2), reward_amount)
      .input('previous_referrals', sql.Int, previous_referrals)
      .input('reward_percentage', sql.Decimal(5, 2), reward_percentage)
      .input('reward_start_date', sql.Date, reward_start_date)
      .input('reward_end_date', sql.Date, reward_end_date)
      .input('reward_date', sql.Date, reward_date)
      .input('wing_name', sql.VarChar, wing_name)
      .input('unit_type', sql.VarChar, unit_type)
      .input('typology', sql.VarChar, typology)
      .input('config_key', sql.VarChar, config_key)
      .input('refferal_bonus_point_id', sql.Int, selectedId)
      .query(insertQuery);
  } else {
    const insertQuery = `
    INSERT INTO fos_reward_config 
    (project_id, reward_type, type, reward_amount, previous_referrals, reward_percentage, reward_start_date, reward_end_date, reward_date,wing_name,unit_type,typology,config_key,refferal_bonus_point_id) 
    OUTPUT INSERTED.id, INSERTED.project_id
    VALUES 
    (@project_id, @reward_type, @type, @reward_amount, @previous_referrals, @reward_percentage, @reward_start_date, @reward_end_date, @reward_date,@wing_name,@unit_type,@typology,@config_key,@refferal_bonus_point_id)
  `;

    result = await pool
      .request()
      .input('project_id', sql.Int, project_id)
      .input('reward_type', sql.VarChar, reward_type)
      .input('type', sql.VarChar, type)
      .input('reward_amount', sql.Decimal(10, 2), reward_amount)
      .input('previous_referrals', sql.Int, previous_referrals)
      .input('reward_percentage', sql.Decimal(5, 2), reward_percentage)
      .input('reward_start_date', sql.Date, reward_start_date)
      .input('reward_end_date', sql.Date, reward_end_date)
      .input('reward_date', sql.Date, reward_date)
      .input('wing_name', sql.VarChar, wing_name)
      .input('unit_type', sql.VarChar, unit_type)
      .input('typology', sql.VarChar, typology)
      .input('config_key', sql.VarChar, config_key)
      .input('refferal_bonus_point_id', sql.Int, selectedId)
      .query(insertQuery);
  }
  const insertedData = result.recordset[0];

  return insertedData;
};

//allow for is_disabled = '0' AND type = 'lead_agreement_done'
export const createFosLeadBulkConfig = async (req, res) => {
  const { configs } = req.body; // Accept an array of configurations

  if (!Array.isArray(configs) || configs.length === 0) {
    return res.status(400).json({ msg: 'Configurations must be provided in an array' });
  }

  try {
    const pool = await connectToFosDatabase();

    // Build the values for bulk insert
    let values = '';
    let conflictCount = 0; // Track date conflicts

    // Iterate over each config and prepare values for the bulk insert
    for (const config of configs) {
      const {
        project_id,
        reward_type,
        type,
        reward_amount,
        previous_referrals,
        reward_start_date,
        reward_end_date,
        reward_date,
        reward_percentage,
        wing_name,
        unit_type,
        typology,
        config_key,
      } = config;

      // Common validation checks for each config
      if (
        !project_id ||
        !reward_type ||
        !type ||
        reward_amount === null ||
        reward_amount === undefined ||
        previous_referrals === null ||
        previous_referrals === undefined ||
        !reward_start_date ||
        !reward_end_date ||
        !reward_date ||
        reward_percentage === null ||
        reward_percentage === undefined ||
        !wing_name ||
        !unit_type ||
        !typology ||
        !config_key
      ) {
        console.error('(fos) Some fields are missing in one of the configurations');
        continue; // Skip this config if validation fails
      }

      // Append values for bulk insert
      values += `(
        ${project_id}, 
        '${reward_type}', 
        '${type}', 
        ${reward_amount}, 
        ${previous_referrals}, 
        ${reward_percentage}, 
        '${reward_start_date}', 
        '${reward_end_date}', 
        '${reward_date}', 
        '${wing_name}', 
        '${unit_type}', 
        '${typology}', 
        '${config_key}'
      ),`;

      // Check for date conflict with existing records in the database
      const dateConflictQuery = `
        SELECT COUNT(*) AS conflictCount
        FROM fos_reward_config
        WHERE project_id = @project_id
          AND (
            (reward_start_date <= @reward_end_date AND reward_end_date >= @reward_start_date)
          )
            AND is_disabled = '0'
            AND type = 'lead_agreement_done'
      `;

      const conflictResult = await pool
        .request()
        .input('project_id', sql.Int, project_id)
        .input('reward_start_date', sql.Date, reward_start_date)
        .input('reward_end_date', sql.Date, reward_end_date)
        .query(dateConflictQuery);

      let { conflictCount } = conflictResult.recordset[0];

      // If there's a date conflict, we can log it and skip this config
      if (conflictCount > 0) {
        console.log(
          `(fos) Skipped configuration for project_id ${project_id} due to date range conflict in fos`
        );
        // res.status(500).json({ msg: `Skipped configuration for project_id ${project_id} due to date range conflict`, error: err.message });
        conflictCount++; // Increment conflict count
      }
    }

    // Remove the trailing comma from the values string
    if (values.endsWith(',')) {
      values = values.slice(0, -1);
    }

    // If there are any valid configurations, perform the bulk insert
    if (values) {
      const insertQuery = `
        INSERT INTO fos_reward_config (
          project_id, reward_type, type, reward_amount, 
          previous_referrals, reward_percentage,
          reward_start_date, reward_end_date, reward_date,
          wing_name, unit_type, typology, config_key
        ) 
        VALUES ${values}
      `;

      await pool.query(insertQuery);
      console.log(
        `(fos) Inserted ${configs.length - conflictCount} configurations successfully for fos.`
      );
    }

    res.status(200).json({
      msg: `Bulk reward configurations processed successfully, ${configs.length - conflictCount} saved for fos`,
    });
  } catch (err) {
    console.error('(fos) Error:', err);
    res.status(500).json({ msg: 'Internal server error', error: err.message });
  }
};

export const editFosLeadConfig = async (req, res) => {
  const {
    project_id,
    reward_type,
    type,
    reward_amount,
    previous_referrals,
    reward_percentage,
    reward_start_date,
    reward_end_date,
    rewardId,
    selectedPlan,
    reward_date,
  } = req.body;

  // Validation for required fields
  if (
    !rewardId ||
    !project_id ||
    !reward_type ||
    !type ||
    reward_amount === null ||
    reward_amount === undefined ||
    previous_referrals === null ||
    previous_referrals === undefined ||
    reward_percentage === null ||
    reward_percentage === undefined ||
    !reward_start_date ||
    !reward_end_date
  ) {
    console.error('(fos) Some fields are missing');
    return res.status(400).json({ msg: 'All required fields must be filled' });
  }
  const selectedId = isNaN(selectedPlan.id) ? Number(selectedPlan.id) : selectedPlan.id;

  try {
    let pool = await connectToFosDatabase();
    const result = await pool
      .request()
      .input('rewardId', rewardId)
      .input('project_id', project_id)
      .input('reward_type', reward_type)
      .input('type', type)
      .input('reward_amount', reward_amount)
      .input('previous_referrals', previous_referrals)
      .input('reward_percentage', reward_percentage)
      .input('reward_start_date', sql.Date, reward_start_date)
      .input('reward_end_date', sql.Date, reward_end_date)
      .input('reward_date', sql.Date, reward_date)
      .input('refferal_bonus_point_id', sql.Int, selectedId).query(`update  [fos_reward_config] 
          set project_id = @project_id, 
          reward_type = @reward_type, 
          type = @type, 
          reward_amount = @reward_amount, 
          previous_referrals = @previous_referrals , 
          reward_percentage = @reward_percentage, 
          reward_start_date = @reward_start_date, 
          reward_end_date = @reward_end_date , 
          reward_date = @reward_date,
          refferal_bonus_point_id = @refferal_bonus_point_id
          where id = ${rewardId}`);

    if (!result) {
      console.error('(fos) Config data not found');
      return res.status(400).json({ msg: 'Config Data not found' });
    }
    res.status(201).json({ msg: 'FOS Lead Config details updated successfully', data: result });
  } catch (error) {
    console.error(`(fos) Error in FOS edit Lead Config: ${error}`);
  }
};

export const deleteFosLeadConfigByConfigKey = async (req, res) => {
  const { rewardId } = req.params;

  const rewardIdInt = parseInt(rewardId, 10);

  if (!rewardIdInt) {
    console.error('(fos) rewardId is missing');
    return res.status(400).json({ msg: 'rewardId must be provided' });
  }

  try {
    let pool = await connectToFosDatabase();

    // Fetch the reward_id record to get project_id and type for checking overlap
    const rewardRecord = await pool.request().input('rewardId', rewardIdInt).query(`
        SELECT project_id, type, reward_start_date, reward_end_date, config_key
        FROM [fos_reward_config]
        WHERE id = @rewardId
      `);

    if (rewardRecord.recordset.length === 0) {
      console.error('(fos) Reward record not found');
      return res.status(404).json({ msg: 'Reward data not found' });
    }

    const { type, reward_start_date, reward_end_date, config_key } = rewardRecord.recordset[0];

    // Check if there are any overlapping dates for the same project_id and type
    const dateConflictQuery = `
      SELECT COUNT(*) AS conflictCount
      FROM [fos_reward_config]
      WHERE config_key = @config_key
        AND type = @type
        AND is_disabled = '0'
        AND (
          (reward_start_date <= @reward_end_date AND reward_end_date >= @reward_start_date)
        )
        AND id != @rewardId 
    `;
    const conflictResult = await pool
      .request()
      .input('config_key', config_key)
      .input('type', type)
      .input('reward_start_date', reward_start_date)
      .input('reward_end_date', reward_end_date)
      .input('rewardId', rewardIdInt)
      .query(dateConflictQuery);

    const { conflictCount } = conflictResult.recordset[0];
    if (conflictCount > 0) {
      // If there is a date conflict, return a message
      return res.status(400).json({
        msg: 'There are overlapping dates for this project config_key and type.',
      });
    }

    // Proceed with updating the is_disabled field (toggle between 0 and 1)
    const result = await pool.request().input('rewardId', rewardIdInt).query(`
        UPDATE [fos_reward_config]
        SET is_disabled = CASE 
                            WHEN is_disabled = 1 THEN 0 
                            WHEN is_disabled = 0 THEN 1
                          END
        WHERE id = @rewardId;
      `);

    if (result.rowsAffected[0] === 0) {
      console.error('(fos) Config data not found');
      return res.status(404).json({ msg: 'Config Data not found' });
    }

    // Fetch the updated is_disabled status for the given rewardId
    const updatedStatus = await pool.request().input('rewardId', rewardIdInt).query(`
        SELECT is_disabled, id AS rewardId
        FROM [fos_reward_config]
        WHERE id = @rewardId
      `);

    // Return the updated status in the response
    res.status(200).json({
      msg: 'FOS Lead Config details changed successfully',
      is_disabled: updatedStatus.recordset[0]?.is_disabled,
    });
  } catch (error) {
    console.error('(fos) Error disabling config in fos:', error);
    res.status(500).json({ msg: 'Error disabling config in fos', error: error.message });
  }
};

export const getFosLeadRewardConfigCount = async (req, res) => {
  try {
    let pool = await connectToFosDatabase();
    const result = await pool.request().query(`
      SELECT 
        COUNT(*) AS totalRewardConfig
      FROM 
        [fos_reward_config] RC
      WHERE RC.[config_key] IS NOT NULL
    `);
    const totalLeadRewardConfig = result.recordset[0].totalRewardConfig;
    res.status(200).json({ totalLeadRewardConfig });
  } catch (err) {
    console.error('(fos) getFosLeadRewardConfigCount err', err);
    res.status(500).json({ msg: 'Internal server error' });
  }
};

//From RefferalAndLoyalty DB in Inventory Table
export const getDistinctProjectsForFos = async (req, res) => {
  try {
    let pool = await connectToDatabase();

    let result = await pool.request().query(`SELECT 
    MIN(I.buId) AS BUId,
     I.BusinessUnit AS project
    FROM 
      Inventory I
    WHERE 
        I.buId IS NOT NULL
        AND I.buId > 89
    GROUP BY 
        I.BusinessUnit
    ORDER BY 
        I.BusinessUnit`);

    if (result.recordset.length === 0) {
      res.status(400).send('No projects Found');
    } else {
      res.status(200).json(result.recordset);
    }
  } catch (error) {
    console.error('(fos) Error fetching projects in fos:', error);
    res.status(500).send('Error fetching projects in fos');
  }
};

//From RefferalAndLoyalty DB in Inventory Table
export const getWingsNameByProjectIdForFos = async (req, res) => {
  const { projectId } = req.query;

  try {
    let pool = await connectToDatabase();

    let result = await pool
      .request()
      .input('projectId', sql.Int, projectId)
      .query(
        `SELECT DISTINCT 
            Level3,
            Level4, 
              i.buId,
            h.BuName,
              h.BuildingLevel
            FROM Inventory i
            JOIN 
                  HierarchyLevelMapping h 
              ON  
            i.buId = h.BuId 
            WHERE i.buId = @projectId AND Level3 IS NOT NULL AND Level4 is not null`
      );

    if (result.recordset.length === 0) {
      res.status(400).send('No wings Found');
    } else {
      res.status(200).json(result.recordset);
    }
  } catch (error) {
    console.error('(fos) Error fetching wings in fos:', error);
    res.status(500).send('Error fetching wings in fos');
  }
};

//From RefferalAndLoyalty DB in Inventory Table
export const getDistinctUnitTypeByWingForFos = async (req, res) => {
  const { projectId, Level3, Level4 } = req.query;

  try {
    let pool = await connectToDatabase();

    let result = await pool
      .request()
      .input('projectId', sql.Int, projectId)
      .input('Level3', sql.NVarChar, Level3 || null)
      .input('Level4', sql.NVarChar, Level4 || null).query(`SELECT DISTINCT Level4
      FROM Inventory
      WHERE buid = @projectId 
        AND (
          (Level3 = @Level3 AND @Level3 IS NOT NULL)
          OR 
          (Level4 = @Level4 AND @Level4 IS NOT NULL)
        )
      ORDER BY Level4;`);

    if (result.recordset.length === 0) {
      res.status(400).send('No unit types Found');
    } else {
      res.status(200).json(result.recordset);
    }
  } catch (error) {
    console.error('(fos) Error fetching unit types in fos:', error);
    res.status(500).send('Error fetching units types in fos');
  }
};

//From FOSWallet DB in fos_reward_config
export const getDistinctTypesForFos = async (req, res) => {
  try {
    let pool = await connectToFosDatabase();
    let result = await pool
      .request()
      .query(
        `SELECT MIN(type) AS type FROM fos_reward_config WHERE type IS NOT NULL GROUP BY type ORDER BY type`
      );
    if (result.recordset.length === 0) {
      res.status(400).send('No Type Found...');
    } else {
      res.status(200).json(result.recordset);
    }
  } catch (error) {
    console.error('(fos) Error fetching types in fos:', error);
    res.status(500).send('Error fetching types in fos');
  }
};

// for above 89 buid =  Lead pgae with inventory and reward config table dates
export const getDatesByConfigKeyandTypeForFosLead = async (req, res) => {
  const { config_key, type } = req.body;
  try {
    let pool = await connectToFosDatabase();

    let result = await pool
      .request()
      .input('config_key', sql.VarChar, config_key)
      .input('type', sql.VarChar, type)
      .query(
        `SELECT 
          RC.reward_start_date,
          RC.reward_end_date,
		      RC.type,
          RC.is_disabled,
		      RC.config_key,
		      RC.project_id
      FROM 
          fos_reward_config RC
      WHERE 
          RC.project_id IS NOT NULL
          AND RC.project_id > 89
		  AND RC.config_key = @config_key
          AND RC.type = @type
      GROUP BY 
		  RC.project_id,
          RC.reward_start_date,
          RC.reward_end_date,
		  RC.type,
          RC.is_disabled,
		  RC.config_key
	 ORDER BY 
		  RC.project_id`
      );

    //new code
    // Variable to store project_ids (buId)
    let project_ids = [];

    // Multiple records, collect all buIds
    project_ids = result.recordset.map((item) => item.project_id);

    // console.log('project ids', project_ids);

    // Fetch corresponding business unit names from Inventory table using the project_ids
    const inventoryList = await getInventoryList(project_ids); // Pass project_ids array to the function
    //  console.log('(fos) inventoryList', inventoryList);

    // Check if inventoryList is available
    if (!inventoryList || inventoryList.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'No inventory data found.',
      });
    }

    // Check if records are found
    if (result.recordset.length === 0) {
      return res.status(404).json({
        success: false,
        message: 'No data found for the specified filters.',
      });
    }

    // console.log('reward result.recordset', result.recordset);
    const finalData = result.recordset.map((reward) => {
      // Find the matching business unit name from inventoryList
      const inventory = inventoryList.find((inv) => inv.buId === reward.project_id);

      return {
        ...reward,
        project: inventory ? inventory.BusinessUnit : null, // Add BusinessUnit name if found
      };
    });
    //  console.log('(fos) get dates finalData', finalData);
    //new code ends

    if (result.recordset.length === 0) {
      res.status(400).send('No projects found for fos');
    } else {
      const totalCount = result.recordset.length;
      res.status(200).json({ result: finalData, totalCount: totalCount });
      // res.status(200).json(result.recordset);
    }
  } catch (error) {
    console.error('(fos) Error fetching fos projects:', error);
    res.status(500).send('Error fetching fos projects');
  }
};

// no need to create xtra function
//this API is use to get wings as per BUID/project selection = getInventoryHierarchyDataByProject(frontend Name)
// export const getInventoryHierarchyDataByProjectForFos = async (req, res) => {
//   try {
//     const { buId } = req.params;

//     const buIdInt = parseInt(buId, 10);
//     if (isNaN(buIdInt)) {
//       return res.status(400).send("Valid buId is required");
//     }

//     let pool = await connectToDatabase();

//     let result = await pool
//       .request()
//       .input("buId", sql.Int, buIdInt)
//       .query(
//         `SELECT DISTINCT
//          MIN(i.id) as InventoryId,
//             i.BusinessUnit,
//             i.UnitType,
//             i.Typology,
//             i.Level3,
//             i.Level4,
//             i.buId,
//             h.BuName,
//             h.BuildingLevel
//          FROM
//             Inventory i
//          JOIN
//             HierarchyLevelMapping h
//          ON  i.buId = h.BuId
//          WHERE
//             i.buId = @buId
//             AND i.buId IS NOT NULL
//         GROUP BY
//           i.BusinessUnit,
//             i.UnitType,
//             i.Typology,
//             i.Level3,
//             i.Level4,
//             i.buId,
//             h.BuId,
//             h.BuName,
//             h.BuildingLevel`
//       );

//     if (result.recordset.length === 0) {
//       return res.status(404).send("No records found for the provided buId");
//     } else {
//       res.status(200).json(result.recordset);
//     }
//   } catch (error) {
//     console.error("Error fetching inventory hierarchy:", error);
//     res.status(500).send("Error fetching inventory hierarchy");
//   }
// };

export const addFosReferralBonusPoints = async (req, res) => {
  try {
    const { unitType, level1, level2, level3, level4, level5 } = req.body;
    //  console.log('(fos) req.body==>', req.body);
    // Common validation logic
    if (!unitType || !level1 || !level2 || !level3 || !level4 || !level5) {
      console.error('(fos) Some fields are missing');
      return res.status(400).json({ msg: 'All required fields must be filled' });
    }

    // Step 1: Connect to the database
    const pool = await connectToFosDatabase();

    // Step 2: Check if an entry for the given `unitType` exists in referral_level_bonus_points
    const checkQuery = `
      SELECT TOP 1 set_option 
      FROM fos_referral_level_bonus_points 
      WHERE unit_type = @unitType 
      ORDER BY set_option DESC
    `;

    const checkRequest = pool.request().input('unitType', sql.NVarChar, unitType);

    const existingPlan = await checkRequest.query(checkQuery);

    if (existingPlan.recordset.length > 0) {
      // Step 3: If an entry exists, increment the `set_option`
      const lastSetOption = existingPlan.recordset[0].set_option;
      const lastPlanNumber = parseInt(lastSetOption.split('_')[1] || 0);
      const nextPlanNumber = lastPlanNumber + 1; // Increment the plan number
      const nextPlan = `Plan_${nextPlanNumber}`;

      // Step 4: Insert a new entry with the incremented `set_option`
      const insertQuery = `
        INSERT INTO fos_referral_level_bonus_points (unit_type, level1, level2, level3, level4, level5, set_option) 
        VALUES (@unitType, @level1, @level2, @level3, @level4, @level5, @setOption)
      `;

      await pool
        .request()
        .input('unitType', sql.NVarChar, unitType)
        .input('level1', sql.Decimal(10, 2), level1)
        .input('level2', sql.Decimal(10, 2), level2)
        .input('level3', sql.Decimal(10, 2), level3)
        .input('level4', sql.Decimal(10, 2), level4)
        .input('level5', sql.Decimal(10, 2), level5)
        .input('setOption', sql.NVarChar, nextPlan)
        .query(insertQuery);

      return res.status(200).json({
        msg: `FOS New referral bonus plan created: ${nextPlan}`,
      });
    } else {
      // Step 5: If no entry exists, insert the first entry with `Plan_1`
      const insertQuery = `
        INSERT INTO fos_referral_level_bonus_points (unit_type, level1, level2, level3, level4, level5, set_option) 
        VALUES (@unitType, @level1, @level2, @level3, @level4, @level5, 'Plan_1')
      `;

      await pool
        .request()
        .input('unitType', sql.NVarChar, unitType)
        .input('level1', sql.Decimal(10, 2), level1)
        .input('level2', sql.Decimal(10, 2), level2)
        .input('level3', sql.Decimal(10, 2), level3)
        .input('level4', sql.Decimal(10, 2), level4)
        .input('level5', sql.Decimal(10, 2), level5)
        .query(insertQuery);

      return res.status(200).json({
        msg: 'FOS First referral bonus plan created: Plan_1',
      });
    }
  } catch (error) {
    console.error('(fos) Error creating fos referral bonus points:', error);
    res.status(500).json({
      success: false,
      message: 'Error creating fos referral bonus points',
      error: error.message,
    });
  }
};

export const editFosReferralBonusPoints = async (req, res) => {
  try {
    const { id, unitType, level1, level2, level3, level4, level5 } = req.body;
    // console.log('(fos) req.body FOS edit==>', req.body);

    // Common validation logic
    if (!unitType || !level1 || !level2 || !level3 || !level4 || !level5 || !id) {
      console.error('(fos) Some fields are missing');
      return res.status(400).json({ msg: 'All required fields must be filled, including the ID' });
    }

    // Step 1: Connect to the database
    const pool = await connectToFosDatabase();

    // Step 2: Check if the record with the provided ID exists
    const checkQuery = `
      SELECT * 
      FROM fos_referral_level_bonus_points 
      WHERE id = @id
    `;

    const checkRequest = pool.request().input('id', sql.Int, id); // Use the ID from the request body to find the record

    const existingRecord = await checkRequest.query(checkQuery);

    // Step 3: If the record does not exist, return an error
    if (existingRecord.recordset.length === 0) {
      return res.status(404).json({ msg: 'Record not found' });
    }

    // Step 4: Update the record with the new values
    const updateQuery = `
      UPDATE fos_referral_level_bonus_points
      SET 
        unit_type = @unitType,
        level1 = @level1,
        level2 = @level2,
        level3 = @level3,
        level4 = @level4,
        level5 = @level5
      WHERE id = @id
    `;

    await pool
      .request()
      .input('unitType', sql.NVarChar, unitType)
      .input('level1', sql.Decimal(10, 2), level1)
      .input('level2', sql.Decimal(10, 2), level2)
      .input('level3', sql.Decimal(10, 2), level3)
      .input('level4', sql.Decimal(10, 2), level4)
      .input('level5', sql.Decimal(10, 2), level5)
      .input('id', sql.Int, id) // The ID of the record to update
      .query(updateQuery);

    return res.status(200).json({
      msg: `FOS Referral bonus plan updated for ID: ${id}`,
    });
  } catch (error) {
    console.error('(fos) Error editing fos referral bonus points in fos:', error);
    return res.status(500).json({
      success: false,
      message: 'Error editing fos referral bonus points in fos',
      error: error.message,
    });
  }
};

export const getFosReferralLevelBonusPoints = async (req, res) => {
  const { search, unit_type, set_option, page = 1, pageSize = 10 } = req.body;

  // console.log("req.body level bonus", req.body);
  let pool;
  try {
    pool = await connectToFosDatabase();
    // Calculate offset for pagination
    const offset = (page - 1) * pageSize;

    let query = `SELECT DISTINCT 
                    RLBP.unit_type,
                    RLBP.set_option,
                    RLBP.level1,
                    RLBP.level2,
                    RLBP.level3,
                    RLBP.level4,
                    RLBP.level5,
                    RLBP.id 
                    FROM 
                    fos_referral_level_bonus_points RLBP
                    WHERE 1=1 
                    `;

    // Dynamically add filters to the query
    if (search) {
      query += ` AND (RLBP.unit_type LIKE @search 
      OR RLBP.set_option LIKE @search 
      OR RLBP.id LIKE @search 
      OR RLBP.level1 LIKE @search 
      OR RLBP.level2 LIKE @search 
      OR RLBP.level3 LIKE @search 
      OR RLBP.level4 LIKE @search 
      OR RLBP.level5 LIKE @search)`;
    }
    if (unit_type) {
      query += ` AND RLBP.unit_type = @unit_type`;
    }
    if (set_option) {
      query += ` AND RLBP.set_option = @set_option`;
    }

    query += ` GROUP BY
                    RLBP.unit_type,
                    RLBP.set_option,
                    RLBP.level1,
                    RLBP.level2,
                    RLBP.level3,
                    RLBP.level4,
                    RLBP.id,
                    RLBP.level5
             ORDER BY 
               RLBP.id DESC
               OFFSET @offset ROWS FETCH NEXT @pageSize ROWS ONLY;`;

    const result = await pool
      .request()
      .input('search', `%${search}%`)
      .input('unit_type', unit_type)
      .input('set_option', set_option)
      .input('offset', offset)
      .input('pageSize', pageSize)
      .query(query);

    let totalCountQuery = ` SELECT 
          COUNT(*) AS totalPoints
        FROM 
          [fos_referral_level_bonus_points] RLBP
          WHERE 1=1 `;

    if (search) {
      totalCountQuery += ` AND (RLBP.unit_type LIKE @search 
            OR RLBP.set_option LIKE @search 
            OR RLBP.id LIKE @search 
            OR RLBP.level1 LIKE @search 
            OR RLBP.level2 LIKE @search 
            OR RLBP.level3 LIKE @search 
            OR RLBP.level4 LIKE @search 
            OR RLBP.level5 LIKE @search) `;
    }
    if (unit_type) {
      totalCountQuery += ` AND RLBP.unit_type = @unit_type`;
    }
    if (set_option) {
      totalCountQuery += ` AND RLBP.set_option = @set_option`;
    }

    const totalPointsData = await pool
      .request()
      .input('search', `%${search}%`)
      .input('unit_type', unit_type)
      .input('set_option', set_option)
      .query(totalCountQuery);
    // Dynamically add filters to the query

    // console.log(totalPointsData, '(fos) totalPointsData');

    const totalRecords = totalPointsData.recordset[0].totalPoints;
    // if (result.recordset.length === 0) {
    //   res.status(400).send("No referral_level_bonus_points Found");
    // } else {
    res.status(200).json({
      levelPoints: result.recordset,
      totalRecords,
    });
    // }
  } catch (error) {
    console.error('(fos) Error fetching referral_level_bonus_points in fos:', error);
    res.status(500).send('Error fetching referral_level_bonus_points in fos');
  }
};
export const getUnitConfigMappings = async (req, res) => {
  const { search = '', unit_type = '', page = 1, pageSize = 10 } = req.body;

  try {
    const pool = await connectToFosDatabase();
    const offset = (page - 1) * pageSize;

    const query = `
      SELECT 
        id,
        unit_type,
        config_key,
        createdAt,
        updatedAt
      FROM unit_config_mappings
      WHERE 
        (@search = '' OR 
          unit_type LIKE @search OR 
          CAST(id AS NVARCHAR) LIKE @search
        )
        AND (@unit_type = '' OR unit_type = @unit_type)
      ORDER BY id ASC
      OFFSET @offset ROWS FETCH NEXT @pageSize ROWS ONLY;
    `;

    const result = await pool
      .request()
      .input('search', `%${search}%`)
      .input('unit_type', unit_type)
      .input('offset', offset)
      .input('pageSize', pageSize)
      .query(query);

    // Count query
    const countQuery = `
      SELECT COUNT(*) AS totalRecords
      FROM unit_config_mappings
      WHERE 
        (@search = '' OR 
          unit_type LIKE @search OR 
          CAST(id AS NVARCHAR) LIKE @search
        )
        AND (@unit_type = '' OR unit_type = @unit_type);
    `;

    const countResult = await pool
      .request()
      .input('search', `%${search}%`)
      .input('unit_type', unit_type)
      .query(countQuery);

    const totalRecords = countResult.recordset[0].totalRecords;

    res.status(200).json({
      success: true,
      data: result.recordset,
      totalRecords,
      totalPages: Math.ceil(totalRecords / pageSize),
    });
  } catch (error) {
    console.error('(fos) Error fetching unit_config_mappings:', error);
    res.status(500).json({
      success: false,
      message: 'Error fetching unit_config_mappings',
      error: error.message || error,
    });
  }
};

export const getReferralBonusPointsPlansByUnitTypeForFos = async (req, res) => {
  const { unit_type } = req.body; // Get unit type from request body

  try {
    let pool = await connectToFosDatabase(); // Connect to the database

    // Query the referral_level_bonus_points table to get the referral bonus data based on selected unit type
    const result = await pool.request().input('unit_type', sql.NVarChar, unit_type).query(`
        SELECT level1, level2, level3, level4, level5, set_option, id,unit_type
        FROM fos_referral_level_bonus_points
        WHERE unit_type = @unit_type
      `);

    // Send the response with referral bonus points data
    res.status(200).json({
      success: true,
      referralBonusPoints: result.recordset, // Return the bonus points for the selected unit type
    });
  } catch (err) {
    console.error('(fos) Fos Error fetching referral bonus points:', err);
    res.status(500).json({
      success: false,
      message: 'Fos Error fetching referral bonus points',
    });
  }
};

// for above 89 buid =  Lead pgae with inventory and reward config table dates
export const getFosDatesForBulkConfig = async (req, res) => {
  try {
    let pool = await connectToFosDatabase();

    let result = await pool.request().query(
      `SELECT 
          RC.project_id,
          RC.reward_start_date,
          RC.reward_end_date,
          RC.is_disabled 
      FROM 
          fos_reward_config RC
      WHERE 
          RC.project_id IS NOT NULL
          AND RC.project_id > 89
          AND RC.[config_key] IS NOT NULL
          AND RC.type = 'lead_agreement_done'
      GROUP BY 
          RC.project_id, 
          RC.reward_start_date,
          RC.reward_end_date,
          RC.is_disabled
      ORDER BY 
          RC.project_id`
    );

    // Variable to store project_ids (buId)
    let project_ids = [];

    // Multiple records, collect all buIds
    project_ids = result.recordset.map((item) => item.project_id);

    // console.log('project ids', project_ids);

    // Fetch corresponding business unit names from Inventory table using the project_ids
    const inventoryList = await getInventoryList(project_ids); // Pass project_ids array to the function
    //  console.log('(fos) inventoryList', inventoryList);

    // Check if inventoryList is available
    if (!inventoryList || inventoryList.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'No inventory data found in fos.',
      });
    }

    // Check if records are found
    if (result.recordset.length === 0) {
      return res.status(404).json({
        success: false,
        message: 'No data found for the specified filters in fos.',
      });
    }

    // console.log('reward result.recordset', result.recordset);
    const finalData = result.recordset.map((reward) => {
      // Find the matching business unit name from inventoryList
      const inventory = inventoryList.find((inv) => inv.buId === reward.project_id);

      return {
        ...reward,
        project: inventory ? inventory.BusinessUnit : null, // Add BusinessUnit name if found
      };
    });
    // console.log('reward finalData', finalData);

    if (result.recordset.length === 0) {
      res.status(400).send('No projects Found');
    } else {
      const totalCount = result.recordset.length;
      res.status(200).json({ result: result.recordset, totalCount: totalCount });
      // res.status(200).json(result.recordset);
    }
  } catch (error) {
    console.error('(fos) Error fetching fos projects:', error);
    res.status(500).send('Error fetching fos projects');
  }
};

export const blackListFOSById = async (req, res) => {
  const { fosId, reason } = req.body;
  //  console.log('(fos) blackListFOSById fosId, reason', fosId, reason);
  try {
    let pool = await connectToFosDatabase();

    //getfos details by id
    const fosResult = await pool.request().input('fosId', sql.VarChar, fosId).query(`
      SELECT id, name, fos_sales_app_id
      FROM fos
      WHERE fos_sales_app_id = @fosId
    `);
    if (fosResult.recordset.length === 0) {
      return res.status(404).json({
        success: false,
        message: 'FOS not found.',
      });
    }
    const { id: fosUserId, name, fos_sales_app_id } = fosResult.recordset[0];

    // Update the FOS record to mark it as blacklisted
    await pool
      .request()
      .input('fos_id', sql.Int, fosUserId)
      .input('name', sql.VarChar, name)
      .input('fos_sales_app_id', sql.VarChar, fos_sales_app_id)
      .input('reason', sql.VarChar, reason).query(`
      INSERT INTO blacklisted_fos (fos_user_id, name,fos_sales_app_id, is_blacklisted,reason,created_at)
      VALUES (@fos_id, @name, @fos_sales_app_id, 1, @reason, GETDATE())
    `);

    res.status(200).json({
      success: true,
      message: 'FOS successfully blacklisted.',
    });
  } catch (error) {
    console.error('(fos) Error blacklisting FOS:', error);
    res.status(500).json({
      success: false,
      message: 'Error blacklisting FOS.',
    });
  }
};
