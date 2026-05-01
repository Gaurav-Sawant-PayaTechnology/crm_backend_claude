import sql from 'mssql';
import connectToDatabase from '../../db/dbConfig.js';

import dotenv from 'dotenv';
import { logGlobalEvent } from '../LogController/logController.js';
dotenv.config();

//get all early reward config table
export const getAllEarlyRewardConfig = async (req, res) => {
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

  let pool;

  try {
    pool = await connectToDatabase();

    // Calculate offset for pagination
    const offset = (page - 1) * pageSize;

    // Base query with LEFT JOIN and GROUP BY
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
          RC.[refferal_bonus_point_id],
          MAX(HLM.[BuId]) AS BuId,
          MAX(HLM.[BuName]) AS BuName
      FROM 
          [reward_config] RC
      LEFT JOIN 
          [HierarchyLevelMapping] HLM
      ON 
          RC.project_id = HLM.BuId
      WHERE 1=1 
      AND RC.[config_key] IS NOT NULL
      AND type = 'early_payment_reward'
    `;

    // Dynamically add filters to the query
    if (search) {
      query += ` AND (RC.type LIKE @search 
      OR RC.reward_type LIKE @search 
      OR RC.project_id LIKE @search 
      OR RC.reward_amount LIKE @search 
      OR RC.reward_percentage LIKE @search 
      OR RC.reward_start_date LIKE @search
      OR RC.reward_end_date LIKE @search
      OR RC.previous_referrals LIKE @search
      OR RC.is_disabled LIKE @search 
      OR RC.wing_name LIKE @search 
      OR RC.unit_type LIKE @search
      OR HLM.BuName LIKE @search)`;
    }
    if (project) {
      query += ` AND HLM.[BuName] = @project`;
    }
    if (wingName) {
      query += ` AND RC.wing_name = @wingName`;
    }
    if (unit) {
      query += ` AND RC.unit_type = @unit`;
    }
    if (startDate) {
      query += ` AND RC.reward_start_date >= @startDate`;
    }
    if (endDate) {
      query += ` AND RC.reward_end_date <= @endDate`;
    }
    if (status) {
      query += ` AND RC.[type] = @status`;
    }

    // Add GROUP BY clause to avoid duplicate rows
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
      ORDER BY 
          RC.[createdAt] DESC
      OFFSET @offset ROWS FETCH NEXT @pageSize ROWS ONLY;
    `;

    // Count query to get the total number of records
    let totalCountQuery = `
      SELECT COUNT(*) AS total
      FROM [reward_config] RC
      LEFT JOIN [HierarchyLevelMapping] HLM
      ON RC.project_id = HLM.BuId
      WHERE 1=1 AND RC.[config_key] IS NOT NULL AND type = 'early_payment_reward'
    `;

    // Apply the same filters to the count query
    if (search) {
      totalCountQuery += ` AND (RC.type LIKE @search 
      OR HLM.BuName LIKE @search 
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
      totalCountQuery += ` AND HLM.[BuName] = @project`;
    }
    if (wingName) {
      totalCountQuery += ` AND RC.wing_name = @wingName`;
    }
    if (unit) {
      totalCountQuery += ` AND RC.unit_type = @unit`;
    }
    if (startDate) {
      totalCountQuery += ` AND RC.reward_start_date >= @startDate`;
    }
    if (endDate) {
      totalCountQuery += ` AND RC.reward_end_date <= @endDate`;
    }
    if (status) {
      totalCountQuery += ` AND RC.[type] = @status`;
    }

    const request = pool.request();

    // Bind input parameters to prevent SQL injection
    if (id) request.input('id', id);
    if (search) request.input('search', `%${search}%`);
    if (project) request.input('project', project);
    if (wingName) request.input('wingName', wingName);
    if (unit) request.input('unit', unit);
    if (startDate) request.input('startDate', startDate);
    if (endDate) request.input('endDate', endDate);
    if (status) request.input('status', status);
    request.input('offset', offset);
    request.input('pageSize', pageSize);

    // Execute the main query
    const result = await request.query(query);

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

    // Send the response
    res.status(200).json({
      rewards: result.recordset,
      totalRecords,
    });
  } catch (error) {
    console.error('Error fetching reward config:', error);
    res.status(500).json({ message: 'Error fetching reward config', error });
  }
};

//get project for add config dropdown
export const getDistinctProjectsForEarlyReward = async (req, res) => {
  try {
    let pool = await connectToDatabase();

    let result = await pool
      .request()
      .query(
        `SELECT DISTINCT project,BUId FROM customer_bookings_units WHERE project IS NOT NULL ORDER BY project`
      );

    if (result.recordset.length === 0) {
      res.status(400).send('No projects Found');
    } else {
      res.status(200).json(result.recordset);
    }
  } catch (error) {
    console.error('Error fetching projects:', error);
    res.status(500).send('Error fetching projects');
  }
};

//get unittype for add config key wise dropdown by project name
export const getDistinctUnitTypesbyProjectName = async (req, res) => {
  const { project } = req.body;

  try {
    let pool = await connectToDatabase();

    let result = await pool.request().input('project', sql.VarChar, project).query(`
        SELECT DISTINCT unit_type
        FROM customer_bookings_units
        WHERE project = @project
        AND unit_type IS NOT NULL 
        ORDER BY unit_type;`);

    if (result.recordset.length === 0) {
      res.status(400).send('No units Found');
    } else {
      res.status(200).json(result.recordset);
    }
  } catch (error) {
    console.error('Error fetching units:', error);
    res.status(500).send('Error fetching units');
  }
};
//get unittype for add config key wise dropdown by project buId
export const getDistinctUnitTypesbyBuId = async (req, res) => {
  const { BUId } = req.body;

  try {
    let pool = await connectToDatabase();

    let result = await pool.request().input('BUId', sql.Int, BUId).query(`
             SELECT  DISTINCT Level4
        FROM Inventory 
        WHERE buId = @BUId
        GROUP BY buId, BusinessUnit, Level4
        ORDER BY Level4`);

    if (result.recordset.length === 0) {
      res.status(400).send('No units Found');
    } else {
      res.status(200).json(result.recordset);
    }
  } catch (error) {
    console.error('Error fetching units:', error);
    res.status(500).send('Error fetching units');
  }
};

// 1. GET slabs with filters, plan, search, pagination
export const getAllEarlyRewardSlabs = async (req, res) => {
  const { search, setOption, page = 1, pageSize = 10, status } = req.body;

  try {
    const pool = await connectToDatabase();
    const offset = (page - 1) * pageSize;

    let query = `
      SELECT id, slab_name, start_day, end_day, plan_name, is_disabled, created_at, updated_at
      FROM early_reward_slab
      WHERE 1=1
    `;

    if (status !== undefined) query += ` AND is_disabled = @status`;
    if (setOption) query += ` AND plan_name = @setOption`;
    if (search) query += ` AND slab_name LIKE @search`;

    query += `
      ORDER BY created_at DESC
      OFFSET @offset ROWS FETCH NEXT @pageSize ROWS ONLY;
    `;

    let countQuery = `
      SELECT COUNT(*) AS total FROM early_reward_slab WHERE 1=1
    `;
    if (status !== undefined) countQuery += ` AND is_disabled = @status`;
    if (setOption) countQuery += ` AND plan_name = @setOption`;
    if (search) countQuery += ` AND slab_name LIKE @search`;

    const request = pool.request();
    if (status !== undefined) request.input('status', status);
    if (setOption) request.input('setOption', setOption);
    if (search) request.input('search', `%${search}%`);
    request.input('offset', offset);
    request.input('pageSize', pageSize);

    const result = await request.query(query);

    const totalCountResult = await pool
      .request()
      .input('status', status)
      .input('setOption', setOption)
      .input('search', search ? `%${search}%` : null)
      .query(countQuery);

    res
      .status(200)
      .json({ slabs: result.recordset, totalRecords: totalCountResult.recordset[0].total });
  } catch (error) {
    console.error('Error fetching slabs:', error);
    res.status(500).json({ message: 'Error fetching slabs', error });
  }
};

// 2. ADD slab with overlap check within plan
// export const AddEarlyRewardSlab = async (req, res) => {
//   const { slab_name, start_day, end_day, plan_name } = req.body;

//   try {
//     if (start_day > end_day) return res.status(400).json({ success: false, message: 'Start Day cannot be greater than End Day' });

//     const pool = await connectToDatabase();

//     // Check overlap within same plan
//     const overlapCheck = await pool.request()
//       .input('start_day', start_day)
//       .input('end_day', end_day)
//       .input('slab_name', slab_name)
//       .input('plan_name', plan_name)
//       .query(`
//         SELECT * FROM early_reward_slab
//         WHERE is_disabled = 0
//           AND plan_name = @plan_name
//           AND (slab_name = @slab_name OR (start_day <= @end_day AND end_day >= @start_day))
//       `);

//     if (overlapCheck.recordset.length > 0) {
//       return res.status(200).json({ success: false, message: 'Slab name or days overlap within the same plan' });
//     }

//     await pool.request()
//       .input('slab_name', slab_name)
//       .input('start_day', start_day)
//       .input('end_day', end_day)
//       .input('plan_name', plan_name)
//       .query(`
//         INSERT INTO early_reward_slab (slab_name, start_day, end_day, plan_name)
//         VALUES (@slab_name, @start_day, @end_day, @plan_name)
//       `);

//     res.status(200).json({ success: true, message: 'Slab added successfully' });
//   } catch (error) {
//     console.error('Error adding slab:', error);
//     res.status(500).json({ message: 'Error adding slab', error });
//   }
// };

export const AddEarlyRewardSlab = async (req, res) => {
  const startTime = Date.now();
  const {
    slab_name,
    start_day,
    end_day,
    plan_name,
    user_id,
    user_role,
    correlation_id,
    session_id,
    device_info,
  } = req.body;

  try {
    if (start_day > end_day)
      return res
        .status(400)
        .json({ success: false, message: 'Start Day cannot be greater than End Day' });

    const pool = await connectToDatabase();

    // Check overlap within same plan
    const overlap = await pool
      .request()
      .input('start_day', start_day)
      .input('end_day', end_day)
      .input('slab_name', slab_name)
      .input('plan_name', plan_name).query(`
        SELECT * FROM early_reward_slab
        WHERE is_disabled=0 AND plan_name=@plan_name
          AND (slab_name=@slab_name OR (start_day<=@end_day AND end_day>=@start_day))
      `);

    if (overlap.recordset.length > 0) {
      return res
        .status(400)
        .json({ success: false, message: 'Slab name or days overlap in the same plan' });
    }

    // Insert slab
    const result = await pool
      .request()
      .input('slab_name', slab_name)
      .input('start_day', start_day)
      .input('end_day', end_day)
      .input('plan_name', plan_name).query(`
        INSERT INTO early_reward_slab(slab_name,start_day,end_day,plan_name)
        VALUES(@slab_name,@start_day,@end_day,@plan_name);
        SELECT SCOPE_IDENTITY() AS id;
      `);

    const newSlabId = result.recordset[0].id;
    const duration = Date.now() - startTime;

    // Log event
    await logGlobalEvent({
      application: 'ReferralApp',
      environment: process.env.NODE_ENV,
      correlation_id,
      session_id,
      user_id,
      user_role,
      ip_address: req.ip,
      device_info,
      event_type: 'CREATE',
      entity_type: 'early_reward_slab',
      entity_id: newSlabId,
      action: `Added slab: ${slab_name} (${plan_name})`,
      request_data: JSON.stringify(req.body),
      response_data: JSON.stringify(result.recordset),
      status_code: 201,
      duration_ms: duration,
      severity: 'INFO',
      source: 'API',
    });

    res.status(201).json({ success: true, message: 'Slab added', data: { id: newSlabId } });
  } catch (error) {
    res.status(500).json({ success: false, message: 'Error adding slab', error });
  }
};

// 3. EDIT slab with overlap check within plan
// export const editEarlyRewardSlab = async (req, res) => {
//   const { id, slab_name, start_day, end_day, plan_name } = req.body;

//   try {
//     if (start_day > end_day) return res.status(200).json({ success: false, message: 'Start Day cannot be greater than End Day' });

//     const pool = await connectToDatabase();

//     // Overlap check within same plan excluding current slab
//     const overlapCheck = await pool.request()
//       .input('id', id)
//       .input('start_day', start_day)
//       .input('end_day', end_day)
//       .input('slab_name', slab_name)
//       .input('plan_name', plan_name)
//       .query(`
//         SELECT * FROM early_reward_slab
//         WHERE is_disabled = 0
//           AND plan_name = @plan_name
//           AND id <> @id
//           AND (slab_name = @slab_name OR (start_day <= @end_day AND end_day >= @start_day))
//       `);

//     if (overlapCheck.recordset.length > 0) {
//       return res.status(200).json({ success: false, message: 'Slab name or days overlap within the same plan' });
//     }

//     await pool.request()
//       .input('id', id)
//       .input('slab_name', slab_name)
//       .input('start_day', start_day)
//       .input('end_day', end_day)
//       .input('plan_name', plan_name)
//       .query(`
//         UPDATE early_reward_slab
//         SET slab_name = @slab_name, start_day = @start_day, end_day = @end_day, plan_name = @plan_name, updatedAt = GETDATE()
//         WHERE id = @id
//       `);

//     res.status(200).json({ success: true, message: 'Slab updated successfully' });
//   } catch (error) {
//     console.error('Error editing slab:', error);
//     res.status(500).json({ message: 'Error editing slab', error });
//   }
// };

export const editEarlyRewardSlab = async (req, res) => {
  const startTime = Date.now();
  const {
    id,
    slab_name,
    start_day,
    end_day,
    plan_name,
    user_id,
    user_role,
    correlation_id,
    session_id,
    device_info,
  } = req.body;

  try {
    if (start_day > end_day)
      return res
        .status(400)
        .json({ success: false, message: 'Start Day cannot be greater than End Day' });

    const pool = await connectToDatabase();
    const oldSlab = await pool
      .request()
      .input('id', id)
      .query(`SELECT * FROM early_reward_slab WHERE id=@id`);

    // Overlap check in same plan
    const overlap = await pool
      .request()
      .input('id', id)
      .input('start_day', start_day)
      .input('end_day', end_day)
      .input('slab_name', slab_name)
      .input('plan_name', plan_name).query(`
        SELECT * FROM early_reward_slab
        WHERE is_disabled=0 AND plan_name=@plan_name AND id<>@id
          AND (slab_name=@slab_name OR (start_day<=@end_day AND end_day>=@start_day))
      `);

    if (overlap.recordset.length > 0)
      return res
        .status(400)
        .json({ success: false, message: 'Slab name or days overlap in the same plan' });

    // Update slab
    await pool
      .request()
      .input('id', id)
      .input('slab_name', slab_name)
      .input('start_day', start_day)
      .input('end_day', end_day)
      .input('plan_name', plan_name).query(`
        UPDATE early_reward_slab
        SET slab_name=@slab_name, start_day=@start_day, end_day=@end_day, plan_name=@plan_name, updatedAt=GETDATE()
        WHERE id=@id
      `);

    const duration = Date.now() - startTime;

    await logGlobalEvent({
      application: 'ReferralApp',
      environment: process.env.NODE_ENV,
      correlation_id,
      session_id,
      user_id,
      user_role,
      ip_address: req.ip,
      device_info,
      event_type: 'UPDATE',
      entity_type: 'early_reward_slab',
      entity_id: id,
      action: `Edited slab: ${slab_name} (${plan_name})`,
      request_data: JSON.stringify(req.body),
      response_data: null,
      status_code: 200,
      old_values: JSON.stringify(oldSlab.recordset[0]),
      new_values: JSON.stringify({ slab_name, start_day, end_day, plan_name }),
      severity: 'INFO',
      source: 'API',
    });

    res.status(200).json({ success: true, message: 'Slab updated' });
  } catch (error) {
    res.status(500).json({ success: false, message: 'Error editing slab', error });
  }
};

// 4. Toggle enable/disable with overlap check within plan
// export const toggleEarlyRewardSlab = async (req, res) => {
//   const { id } = req.body;

//   try {
//     const pool = await connectToDatabase();

//     const slab = await pool.request().input('id', id).query(`
//       SELECT id, start_day, end_day, is_disabled, plan_name
//       FROM early_reward_slab
//       WHERE id = @id
//     `);

//     if (slab.recordset.length === 0) return res.status(400).json({ message: 'Slab does not exist.' });

//     const { start_day, end_day, is_disabled, plan_name } = slab.recordset[0];

//     if (is_disabled) {
//       // Enabling: check overlap within plan
//       const overlapCheck = await pool.request()
//         .input('start_day', start_day)
//         .input('end_day', end_day)
//         .input('id', id)
//         .input('plan_name', plan_name)
//         .query(`
//           SELECT * FROM early_reward_slab
//           WHERE is_disabled = 0
//             AND plan_name = @plan_name
//             AND id <> @id
//             AND (start_day <= @end_day AND end_day >= @start_day)
//         `);

//       if (overlapCheck.recordset.length > 0) {
//         return res.status(200).json({
//           success: false,
//           message: 'Slab days overlap with existing slabs in the same plan. Cannot enable.'
//         });
//       }

//       await pool.request().input('id', id).query(`
//         UPDATE early_reward_slab
//         SET is_disabled = 0, updatedAt = GETDATE()
//         WHERE id = @id
//       `);

//       return res.status(200).json({ success: true, message: 'Slab enabled successfully' });
//     }

//     // Disable
//     await pool.request().input('id', id).query(`
//       UPDATE early_reward_slab
//       SET is_disabled = 1, updatedAt = GETDATE()
//       WHERE id = @id
//     `);

//     res.status(200).json({ success: true, message: 'Slab disabled successfully' });
//   } catch (error) {
//     console.error('Error toggling slab:', error);
//     res.status(500).json({ message: 'Error toggling slab', error });
//   }
// };

export const toggleEarlyRewardSlab = async (req, res) => {
  const startTime = Date.now();
  const { id, user_id, user_role, correlation_id, session_id, device_info } = req.body;

  try {
    const pool = await connectToDatabase();
    const slab = await pool
      .request()
      .input('id', id)
      .query(`SELECT * FROM early_reward_slab WHERE id=@id`);

    if (!slab.recordset.length) return res.status(400).json({ message: 'Slab not found' });

    const oldSlab = slab.recordset[0];

    if (oldSlab.is_disabled) {
      // Enable
      const overlap = await pool
        .request()
        .input('id', id)
        .input('start_day', oldSlab.start_day)
        .input('end_day', oldSlab.end_day)
        .input('plan_name', oldSlab.plan_name).query(`
          SELECT * FROM early_reward_slab
          WHERE is_disabled=0 AND plan_name=@plan_name AND id<>@id
            AND (start_day<=@end_day AND end_day>=@start_day)
        `);
      if (overlap.recordset.length > 0)
        return res
          .status(400)
          .json({ success: false, message: 'Overlap in same plan, cannot enable' });

      await pool
        .request()
        .input('id', id)
        .query(`UPDATE early_reward_slab SET is_disabled=0, updatedAt=GETDATE() WHERE id=@id`);

      await logGlobalEvent({
        application: 'ReferralApp',
        environment: process.env.NODE_ENV,
        correlation_id,
        session_id,
        user_id,
        user_role,
        ip_address: req.ip,
        device_info,
        event_type: 'UPDATE',
        entity_type: 'early_reward_slab',
        entity_id: id,
        action: `Enabled slab ${oldSlab.slab_name} (${oldSlab.plan_name})`,
        request_data: JSON.stringify(req.body),
        response_data: null,
        old_values: JSON.stringify(oldSlab),
        new_values: JSON.stringify({ ...oldSlab, is_disabled: 0 }),
        status_code: 200,
        duration_ms: Date.now() - startTime,
        severity: 'INFO',
        source: 'API',
      });

      return res.status(200).json({ success: true, message: 'Slab enabled' });
    }

    // Disable
    await pool
      .request()
      .input('id', id)
      .query(`UPDATE early_reward_slab SET is_disabled=1, updatedAt=GETDATE() WHERE id=@id`);

    await logGlobalEvent({
      application: 'ReferralApp',
      environment: process.env.NODE_ENV,
      correlation_id,
      session_id,
      user_id,
      user_role,
      ip_address: req.ip,
      device_info,
      event_type: 'UPDATE',
      entity_type: 'early_reward_slab',
      entity_id: id,
      action: `Disabled slab ${oldSlab.slab_name} (${oldSlab.plan_name})`,
      request_data: JSON.stringify(req.body),
      response_data: null,
      old_values: JSON.stringify(oldSlab),
      new_values: JSON.stringify({ ...oldSlab, is_disabled: 1 }),
      status_code: 200,
      duration_ms: Date.now() - startTime,
      severity: 'INFO',
      source: 'API',
    });

    res.status(200).json({ success: true, message: 'Slab disabled' });
  } catch (error) {
    res.status(500).json({ success: false, message: 'Error toggling slab', error });
  }
};
//5. Get all plans for slab
export const getAllPlansInEarlyRewardPlan = async (req, res) => {
  try {
    const pool = await connectToDatabase();
    const result = await pool.request().query(`
      SELECT id AS plan_id, plan_name, is_disabled, created_at, updated_at
      FROM early_reward_plans
      ORDER BY plan_name
    `);

    res.status(200).json({ success: true, plans: result.recordset });
  } catch (error) {
    console.error('Error fetching plans:', error);
    res.status(500).json({ success: false, message: 'Error fetching plans', error });
  }
};

//6. Get all slab by plan
export const getSlabsByPlanId = async (req, res) => {
  const { plan_id } = req.body;

  if (!plan_id) {
    return res.status(400).json({ success: false, message: 'plan_id is required' });
  }

  try {
    const pool = await connectToDatabase();

    const result = await pool.request().input('plan_id', plan_id).query(`
        SELECT 
          id, 
          slab_name, 
          start_day, 
          end_day, 
          plan_id, 
          is_disabled, 
          created_at, 
          updated_at
        FROM early_reward_slab
        WHERE plan_id = @plan_id
        ORDER BY start_day
      `);

    res.status(200).json({ success: true, slabs: result.recordset });
  } catch (error) {
    console.error('Error fetching slabs by plan ID:', error);
    res.status(500).json({ success: false, message: 'Error fetching slabs', error });
  }
};

export const addNewPlanForEarlyRewardPlan = async (req, res) => {
  const { plan_name } = req.body;

  if (!plan_name) {
    return res.status(201).json({ success: false, message: 'plan_name is required' });
  }

  try {
    const pool = await connectToDatabase();

    // Check if plan already exists
    const existingPlan = await pool
      .request()
      .input('plan_name', plan_name)
      .query(`SELECT * FROM early_reward_plans WHERE plan_name=@plan_name`);

    if (existingPlan.recordset.length > 0) {
      return res
        .status(201)
        .json({ success: false, message: `Plan "${plan_name}" already exists` });
    }

    // Insert new plan
    const result = await pool.request().input('plan_name', plan_name).query(`
        INSERT INTO early_reward_plans(plan_name)
        VALUES(@plan_name);
        SELECT SCOPE_IDENTITY() AS plan_id;
      `);

    const plan_id = result.recordset[0].plan_id;

    res.status(200).json({
      success: true,
      message: 'Plan created successfully',
      data: { plan_id, plan_name },
    });
  } catch (error) {
    console.error('Error creating plan:', error);
    res.status(500).json({ success: false, message: 'Error creating plan', error });
  }
};

//bulk add slabs by plan
export const addPlanWithSlabs = async (req, res) => {
  const startTime = Date.now();
  const { plan_name, slabs, user_id, user_role, correlation_id, session_id, device_info } =
    req.body;

  if (!plan_name || !slabs || !slabs.length) {
    return res.status(201).json({ success: false, message: 'plan_name and slabs are required' });
  }

  const pool = await connectToDatabase();

  try {
    //  Check duplicate slab names in request
    const slabNames = slabs.map((s) => s.slab_name);
    const duplicateNames = slabNames.filter((v, i, a) => a.indexOf(v) !== i);
    if (duplicateNames.length) {
      return res.status(201).json({
        success: false,
        message: `Duplicate slab names in request: ${duplicateNames.join(', ')}`,
      });
    }

    //  Check overlaps among slabs in request
    for (let i = 0; i < slabs.length; i++) {
      for (let j = i + 1; j < slabs.length; j++) {
        const a = slabs[i],
          b = slabs[j];
        if (a.start_day <= b.end_day && a.end_day >= b.start_day) {
          return res.status(201).json({
            success: false,
            message: `Slabs ${a.slab_name} and ${b.slab_name} overlap in request`,
          });
        }
      }
    }

    //  Insert the plan into early_reward_plans if it doesn't exist
    let planId;
    const existingPlan = await pool
      .request()
      .input('plan_name', plan_name)
      .query(`SELECT id FROM early_reward_plans WHERE plan_name=@plan_name`);

    if (existingPlan.recordset.length > 0) {
      planId = existingPlan.recordset[0].id; // Use existing plan_id
    } else {
      const planResult = await pool.request().input('plan_name', plan_name).query(`
          INSERT INTO early_reward_plans(plan_name)
          VALUES(@plan_name);
          SELECT SCOPE_IDENTITY() AS plan_id;
        `);
      planId = planResult.recordset[0].plan_id;
    }

    //  Check overlaps with existing slabs in DB for this plan_id
    for (const slab of slabs) {
      const { slab_name, start_day, end_day } = slab;
      if (start_day > end_day) {
        return res.status(201).json({
          success: false,
          message: `Start day cannot be greater than end day for ${slab_name}`,
        });
      }

      const overlap = await pool
        .request()
        .input('plan_id', planId)
        .input('slab_name', slab_name)
        .input('start_day', start_day)
        .input('end_day', end_day).query(`
          SELECT * FROM early_reward_slab
          WHERE plan_id=@plan_id
            AND (slab_name=@slab_name OR (start_day < @end_day AND end_day > @start_day))
        `);

      if (overlap.recordset.length) {
        return res.status(201).json({
          success: false,
          message: `Slab ${slab_name} overlaps with existing slab in plan ${plan_name}`,
        });
      }
    }

    //  Insert all slabs with the obtained plan_id
    const insertedSlabs = [];
    for (const slab of slabs) {
      const { slab_name, start_day, end_day } = slab;
      const result = await pool
        .request()
        .input('slab_name', slab_name)
        .input('start_day', start_day)
        .input('end_day', end_day)
        .input('plan_id', planId).query(`
          INSERT INTO early_reward_slab(slab_name, start_day, end_day, plan_id)
          VALUES(@slab_name, @start_day, @end_day, @plan_id);
          SELECT SCOPE_IDENTITY() AS id;
        `);
      const newSlabId = result.recordset[0].id;
      insertedSlabs.push({ id: newSlabId, slab_name, start_day, end_day, plan_id: planId });
    }
    await logGlobalEvent({
      application: 'ReferralApp',
      environment: process.env.NODE_ENV,
      correlation_id,
      session_id,
      user_id,
      user_role,
      ip_address: req.ip,
      device_info,
      event_type: 'CREATE',
      entity_type: 'early_reward_plans',
      entity_id: planId,
      action: `Added plan ${plan_name} (plan_id: ${planId}) with slabs: ${slabs}`,
      request_data: JSON.stringify(slabs),
      response_data: JSON.stringify(insertedSlabs),
      status_code: 201,
      duration_ms: Date.now() - startTime,
      severity: 'INFO',
      source: 'API',
    });
    res.status(200).json({
      success: true,
      message: 'All slabs added for plan',
      plan_id: planId,
      data: insertedSlabs,
    });
  } catch (error) {
    console.error('Error adding plan with slabs:', error);
    res.status(500).json({ success: false, message: 'Error adding plan with slabs', error });
  }
};

//bulk edit slab by plan
export const editPlanWithSlabs = async (req, res) => {
  const startTime = Date.now();
  const { plan_id, slabs, user_id, user_role, correlation_id, session_id, device_info } = req.body;

  //  Validate request body
  if (!plan_id || !slabs || !slabs.length)
    return res.status(201).json({ success: false, message: 'plan_id and slabs are required' });

  const pool = await connectToDatabase();

  try {
    const enabledSlabs = slabs.filter((sb) => !sb.is_disabled); // check for only enabled slab
    //  Check for duplicate slab names in the request payload
    const slabNames = enabledSlabs.map((s) => s.slab_name);
    const duplicateNames = slabNames.filter((v, i, a) => a.indexOf(v) !== i);
    if (duplicateNames.length)
      return res.status(201).json({
        success: false,
        message: `Duplicate slab names in request: ${duplicateNames.join(', ')}`,
      });

    //  Check for overlaps among enabled slabs in the request payload
    for (let i = 0; i < slabs.length; i++) {
      if (slabs[i].is_disabled) continue; // skip disabled slabs in request
      for (let j = i + 1; j < slabs.length; j++) {
        if (slabs[j].is_disabled) continue; // skip disabled slabs in request
        const a = slabs[i],
          b = slabs[j];
        if (a.start_day <= b.end_day && a.end_day >= b.start_day) {
          return res.status(400).json({
            success: false,
            message: `Slabs ${a.slab_name} and ${b.slab_name} overlap in request`,
          });
        }
      }
    }

    //  Collect IDs of slabs being disabled in the request
    const requestDisabledIds = slabs
      .filter((s) => s.is_disabled)
      .map((s) => s.id)
      .filter(Boolean);
    const oldValues = [];
    const newValues = [];

    //  Check overlaps with existing enabled slabs in DB, excluding slabs being disabled
    for (const slab of slabs) {
      const { id, slab_name, start_day, end_day } = slab;

      if (start_day > end_day)
        return res.status(201).json({
          success: false,
          message: `Start day cannot be greater than end day for ${slab_name}`,
        });

      // Only check overlap with enabled DB slabs, exclude ones being disabled in this request
      const overlap = await pool
        .request()
        .input('plan_id', plan_id)
        .input('id', id || 0)
        .input('start_day', start_day)
        .input('end_day', end_day)
        .input('disabledIds', sql.VarChar, requestDisabledIds.join(',')).query(`
          SELECT * FROM early_reward_slab
          WHERE plan_id=@plan_id
            AND is_disabled = 0
            AND (@id = 0 OR id<>@id)
            AND (CHARINDEX(CAST(id AS VARCHAR), @disabledIds) = 0)
            AND (start_day < @end_day AND end_day > @start_day)
        `);

      if (overlap.recordset.length)
        return res.status(201).json({
          success: false,
          message: `Slab ${slab_name} overlaps with another enabled slab in this plan`,
        });
    }

    //  Insert new slabs or update existing slabs
    const resultSlabs = [];
    for (const slab of slabs) {
      const { id, slab_name, start_day, end_day, is_disabled = 0 } = slab;

      if (id) {
        // Updating an existing slab
        const oldSlab = await pool
          .request()
          .input('id', id)
          .query(`SELECT * FROM early_reward_slab WHERE id=@id`);

        await pool
          .request()
          .input('id', id)
          .input('slab_name', slab_name)
          .input('start_day', start_day)
          .input('end_day', end_day)
          .input('plan_id', plan_id)
          .input('is_disabled', is_disabled).query(`
            UPDATE early_reward_slab
            SET slab_name=@slab_name, start_day=@start_day, end_day=@end_day, 
                plan_id=@plan_id, is_disabled=@is_disabled, updated_at=GETDATE()
            WHERE id=@id
          `);

        resultSlabs.push({ id, slab_name, start_day, end_day, plan_id, is_disabled });
        oldValues.push(oldSlab.recordset[0]); // for updates
        newValues.push({ id, slab_name, start_day, end_day, plan_id, is_disabled });
      } else {
        // Insert new slab
        const insertResult = await pool
          .request()
          .input('slab_name', slab_name)
          .input('start_day', start_day)
          .input('end_day', end_day)
          .input('plan_id', plan_id)
          .input('is_disabled', is_disabled).query(`
            INSERT INTO early_reward_slab(slab_name, start_day, end_day, plan_id, is_disabled)
            VALUES(@slab_name, @start_day, @end_day, @plan_id, @is_disabled);
            SELECT SCOPE_IDENTITY() AS id;
          `);

        const newId = insertResult.recordset[0].id;
        resultSlabs.push({ id: newId, slab_name, start_day, end_day, plan_id, is_disabled });

        // for inserts
        oldValues.push(null);
        newValues.push({ id: newId, slab_name, start_day, end_day, plan_id, is_disabled });
      }
    }
    await logGlobalEvent({
      application: 'ReferralApp',
      environment: process.env.NODE_ENV,
      correlation_id,
      session_id,
      user_id,
      user_role,
      ip_address: req.ip,
      device_info,
      event_type: 'UPDATE',
      entity_type: 'early_reward_plans',
      entity_id: plan_id,
      action: `Edited slabs for plan_id ${plan_id}`,
      request_data: JSON.stringify(slabs),
      response_data: JSON.stringify(resultSlabs),
      old_values: JSON.stringify(oldValues),
      new_values: JSON.stringify(newValues),
      status_code: 200,
      duration_ms: Date.now() - startTime,
      severity: 'INFO',
      source: 'API',
    });

    // Respond with all inserted/updated slabs
    res.status(200).json({
      success: true,
      message: 'All slabs processed for plan',
      data: resultSlabs,
    });
  } catch (error) {
    console.error('Error processing slabs:', error);
    res.status(500).json({ success: false, message: 'Error processing slabs', error });
  }
};

//toggle(enable/disable) all slab in a plan
export const togglePlanStatus = async (req, res) => {
  const startTime = Date.now();
  const { plan_id, action, user_id, user_role, correlation_id, session_id, device_info } = req.body;

  if (!plan_id) return res.status(201).json({ success: false, message: 'plan_id is required' });

  if (!['enable', 'disable'].includes(action))
    return res
      .status(201)
      .json({ success: false, message: 'action must be "enable" or "disable"' });

  try {
    const pool = await connectToDatabase();

    // Fetch the plan
    const planResult = await pool
      .request()
      .input('plan_id', sql.Int, plan_id)
      .query(`SELECT * FROM early_reward_plans WHERE id=@plan_id`);

    if (!planResult.recordset.length)
      return res.status(201).json({ success: false, message: 'Plan not found' });

    const plan = planResult.recordset[0];

    // Determine new status
    const newStatus = action === 'enable' ? 0 : 1;
    if (plan.is_disabled === newStatus) {
      return res.status(200).json({
        success: false,
        message: `Plan is already ${action}d`,
      });
    }

    // Update plan
    await pool
      .request()
      .input('plan_id', sql.Int, plan_id)
      .input('newStatus', sql.Bit, newStatus)
      .query(
        `UPDATE early_reward_plans SET is_disabled=@newStatus, updated_at=GETDATE() WHERE id=@plan_id`
      );

    // Log the action
    await logGlobalEvent({
      application: 'ReferralApp',
      environment: process.env.NODE_ENV,
      correlation_id,
      session_id,
      user_id,
      user_role,
      ip_address: req.ip,
      device_info,
      event_type: 'UPDATE',
      entity_type: 'early_reward_plans',
      entity_id: plan_id,
      action: `${action === 'enable' ? 'Enabled' : 'Disabled'} plan ${plan.plan_name}`,
      request_data: JSON.stringify(req.body),
      old_values: JSON.stringify(plan),
      new_values: JSON.stringify({ ...plan, is_disabled: newStatus }),
      status_code: 200,
      duration_ms: Date.now() - startTime,
      severity: 'INFO',
      source: 'API',
    });

    res.status(200).json({
      success: true,
      message: `Plan ${action}d successfully`,
      plan_id,
      new_status: newStatus,
    });
  } catch (error) {
    console.error('Error toggling plan status:', error);
    res.status(500).json({ success: false, message: 'Error toggling plan', error });
  }
};

//
//get  all combination of project-unit type for specific projectid for bulk
export const getInventoryHierarchyCombinationforEarlyReward = async (req, res) => {
  try {
    const { buId } = req.params;

    // Validate and parse buId
    const buIdInt = parseInt(buId, 10);
    if (isNaN(buIdInt)) {
      return res.status(400).send('Valid buId is required');
    }

    // Establish DB connection
    let pool = await connectToDatabase();

    // Execute query
    let result = await pool.request().input('buId', sql.Int, buIdInt).query(`
        SELECT 
            CONCAT(buId, '>>', Level4) AS config_key,
            MIN(id) AS InventoryId,
            BusinessUnit,
            Level4,
            buId
        FROM Inventory 
        WHERE buId = @buId
        GROUP BY buId, BusinessUnit, Level4
        ORDER BY Level4
      `);

    // Handle empty results
    if (result.recordset.length === 0) {
      return res.status(404).send('No records found for the provided buId');
    }

    // Success
    res.status(200).json(result.recordset);
  } catch (error) {
    console.error('Error fetching config keys:', error);
    res.status(500).send('Error fetching inventory config keys');
  }
};

//Insert into reward config
export const createLeadConfigForEarlyReward = async (req, res) => {
  const {
    buId,
    reward_start_date,
    reward_end_date,
    unit_type,
    plan_id,
    slabs, // array of {slab_id, amount}
    user_id,
    user_role,
    correlation_id,
    session_id,
    device_info,
  } = req.body;

  console.log(req.body, 'create lead....');

  // Common validation logic
  if (!buId || !reward_start_date || !reward_end_date || !unit_type || !plan_id || !slabs) {
    console.error('Some fields are missing');
    return res.status(201).json({ success: false, message: 'All required fields must be filled' });
  }

  // Validation for Start Date and End Date
  if (new Date(reward_start_date) > new Date(reward_end_date)) {
    console.error('Start date cannot be greater than end date');
    return res
      .status(201)
      .json({ success: false, message: 'Start date cannot be greater than end date' });
  }

  try {
    let pool = await connectToDatabase();

    // Generate config_key from buId and unit_type
    const config_key = `${buId}>>${unit_type}`;

    // Insert reward config
    let result = await insertLeadRewardConfigForEarlyReward(pool, {
      project_id: buId, // Using buId as project_id
      reward_start_date,
      reward_end_date,
      unit_type,
      config_key,
      early_reward_plan_id: plan_id, // Add plan_id from request
    });

    if (result.error) {
      return res.status(201).json({ success: false, message: 'Reward not created ', data: result });
    }
    // Log reward config creation
    await logGlobalEvent({
      application: 'ReferralApp',
      environment: process.env.NODE_ENV,
      correlation_id: correlation_id,
      session_id: session_id,
      user_id: user_id,
      user_role: user_role,
      ip_address: req.ip,
      device_info: device_info,
      event_type: 'CREATE',
      entity_type: 'reward_config',
      entity_id: result.id,
      action: `Created reward config for BU ${buId} and plan ${plan_id}`,
      request_data: JSON.stringify(req.body),
      response_data: JSON.stringify(result),
      status_code: 201,
      duration_ms: 0,
      severity: 'INFO',
      source: 'API',
    });
    // After inserting the reward config, insert slabs into early_reward_config_points
    const insertSlabsResult = await insertSlabs(pool, slabs, result.id);

    if (insertSlabsResult.error) {
      return res.status(201).json({
        message: 'Reward creation failed. An error occurred while processing the slabs.',
        data: insertSlabsResult,
      });
    }

    res.status(200).json({ success: true, message: 'Reward created successfully', data: result });
  } catch (err) {
    console.error('Error:', err);
    res.status(500).json({ success: false, message: 'Internal server error' });
  }
};

const insertLeadRewardConfigForEarlyReward = async (pool, config) => {
  const {
    project_id,
    reward_start_date,
    reward_end_date,
    unit_type,
    config_key,
    early_reward_plan_id,
    slabs, // This will be used to insert into early_reward_config_points
  } = config;

  const reward_type = 'fixed'; // Hardcoded as "fixed"
  const type = 'early_payment_reward'; // Hardcoded as "early payment reward"
  const reward_amount = null; // Hardcoded as null
  const previous_referrals = 0; // Hardcoded as 0
  const reward_percentage = 0.0; // Hardcoded as 0.00
  const reward_date = null; // Hardcoded as null
  const wing_name = null; // Hardcoded as null
  const typology = null; // Hardcoded as null
  const refferal_bonus_point_id = null; // Hardcoded as null

  // Check for existing reward config with the same project_id, dates, and type
  const checkQuery = `
 SELECT is_disabled
FROM reward_config
WHERE config_key = @config_key
AND (
    (@reward_start_date BETWEEN reward_start_date AND reward_end_date) OR
    (@reward_end_date BETWEEN reward_start_date AND reward_end_date) OR
    (reward_start_date BETWEEN @reward_start_date AND @reward_end_date) OR
    (reward_end_date BETWEEN @reward_start_date AND @reward_end_date)
)
AND type = @type and is_disabled = 0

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
    console.log(isDisabled);
    // If the existing record is not disabled, prevent insertion
    if (!isDisabled) {
      return {
        error:
          'This project with the same dates and type is already active and cannot be added again.',
      };
    } else {
      // If the existing record is disabled, allow adding the same date range and type
      console.log('Allowing record insertion as the existing record is disabled.');
    }
    return { error: `Conflicting date range for project ID ${project_id}` };
  }

  // Check for different types but same project and date range
  const checkDifferentTypeQuery = `
    SELECT 1
    FROM reward_config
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
  const insertQuery = `
    INSERT INTO reward_config 
    (project_id, reward_type, type, reward_amount, previous_referrals, reward_percentage, reward_start_date, reward_end_date, reward_date, wing_name, unit_type, typology, config_key, early_reward_plan_id, refferal_bonus_point_id) 
    OUTPUT INSERTED.id, INSERTED.project_id
    VALUES 
    (@project_id, @reward_type, @type, @reward_amount, @previous_referrals, @reward_percentage, @reward_start_date, @reward_end_date, @reward_date, @wing_name, @unit_type, @typology, @config_key, @early_reward_plan_id, @refferal_bonus_point_id)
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
    .input('early_reward_plan_id', sql.Int, early_reward_plan_id)
    .input('refferal_bonus_point_id', sql.Int, refferal_bonus_point_id)
    .query(insertQuery);

  // Insert slabs into early_reward_config_points after inserting the reward config
  // const reward_config_id = result.recordset[0].id;
  // await insertSlabs(pool, slabs, reward_config_id);

  const insertedData = result.recordset[0];
  return insertedData;
};

// Helper function to insert slabs into early_reward_config_points
const insertSlabs = async (pool, slabs, reward_config_id) => {
  try {
    for (let slab of slabs) {
      const { slab_id, amount } = slab;

      const insertQuery = `
         INSERT INTO early_reward_config_points 
          (reward_config_id, slab_id, points, created_at, updated_at)
        VALUES 
          (@reward_config_id, @slab_id, @points, GETDATE(), GETDATE())
      `;

      await pool
        .request()
        .input('reward_config_id', sql.Int, reward_config_id)
        .input('slab_id', sql.Int, slab_id)
        .input('points', sql.Decimal(10, 2), amount) // Now referencing 'points' instead of 'amount'
        .query(insertQuery);
    }

    console.log('Slabs inserted successfully.');
    return { success: true };
  } catch (err) {
    console.error('Error inserting slabs:', err);
    return { error: 'Failed to insert slabs into early_reward_config_points.' };
  }
};

//get reward_config_by id
export const getEarlyRewardConfigById = async (req, res) => {
  const { reward_config_id } = req.params;

  try {
    const pool = await connectToDatabase();

    // SQL Query to fetch the data
    const query = `
      SELECT
          rc.id AS reward_config_id,
          rc.reward_start_date,
          rc.reward_end_date,
          rc.unit_type,
          rc.config_key,
          rp.plan_name,
          rc.project_id,
          i.BusinessUnit AS project_name,
          (
              SELECT
                  es.id AS slab_id,
                  es.is_disabled,
                  es.slab_name,es.start_day,es.end_day,
                  COALESCE(ercp.points, NULL) AS points
              FROM
                  early_reward_slab es
              LEFT JOIN early_reward_config_points ercp
                  ON ercp.reward_config_id = rc.id
                  AND ercp.slab_id = es.id
              WHERE
                  es.plan_id = rc.early_reward_plan_id
              FOR JSON PATH
          ) AS slabs
      FROM
          reward_config rc
      LEFT JOIN early_reward_plans rp
          ON rc.early_reward_plan_id = rp.id
       JOIN inventory i
          ON rc.project_id = i.buId
      WHERE
          rc.id = @reward_config_id
    `;

    // Execute the query
    const result = await pool
      .request()
      .input('reward_config_id', sql.Int, reward_config_id)
      .query(query);

    if (result.recordset.length === 0) {
      return res.status(201).json({ success: false, message: 'Reward config not found' });
    }

    // Parse slabs string into a proper JSON array
    const rewardConfig = result.recordset[0];
    rewardConfig.slabs = JSON.parse(rewardConfig.slabs);

    res.status(200).json({
      success: true,
      message: 'Reward config retrieved successfully',
      data: rewardConfig,
    });
  } catch (err) {
    console.error('Error retrieving reward config:', err);
    res.status(500).json({ success: false, message: `Internal server error:${err.message}` });
  }
};

//get dates for config key and type
export const getDatesByConfigKeyandTypeForEarlyRewardConfig = async (req, res) => {
  const { config_key } = req.body;
  try {
    let pool = await connectToDatabase();

    let result = await pool
      .request()
      .input('config_key', sql.VarChar, config_key)
      .query(
        `
      SELECT 
          MIN(I.buId) AS BUId,
          I.BusinessUnit AS project,
          RC.reward_start_date,
          RC.reward_end_date,
		      RC.type,
          RC.is_disabled,
		      RC.config_key
      FROM 
          Inventory I
      LEFT JOIN 
          reward_config RC
      ON 
          I.BUId = RC.project_id
      WHERE 
          I.buId IS NOT NULL
          AND I.buId > 89
			    AND RC.config_key = @config_key
          AND RC.type = 'early_payment_reward'
          AND RC.is_disabled = 0
      GROUP BY 
          I.BusinessUnit, 
          RC.reward_start_date,
          RC.reward_end_date,
		      RC.type,
          RC.is_disabled,
		      RC.config_key
      ORDER BY 
          I.BusinessUnit`
      );

    if (result.recordset.length === 0) {
      res.status(201).send({ success: false, message: 'No projects Found' });
    } else {
      const totalCount = result.recordset.length;
      res.status(200).json({ success: true, result: result.recordset, totalCount: totalCount });
      // res.status(200).json(result.recordset);
    }
  } catch (error) {
    console.error('Error fetching projects:', error);
    res.status(500).send({ success: false, message: 'Error fetching projects', error: error });
  }
};

//Edit early reward config
// Edit Reward Config API
export const updateLeadConfigForEarlyReward = async (req, res) => {
  const {
    config_id, // The ID of the reward config to update
    reward_start_date, // New start date
    reward_end_date, // New end date
    slabs, // New slabs (array of {slab_id, amount})
    user_id, // The user making the request
    user_role, // The role of the user
    correlation_id, // Correlation ID for tracking
    session_id, // Session ID for tracking
    device_info, // Device info for tracking
  } = req.body;

  console.log(req.body, 'update lead...');

  // Common validation logic
  if (!config_id || !reward_start_date || !reward_end_date || !slabs) {
    console.error('Some fields are missing');
    return res.status(201).json({ success: false, message: 'All required fields must be filled' });
  }

  // Validation for Start Date and End Date
  if (new Date(reward_start_date) > new Date(reward_end_date)) {
    console.error('Start date cannot be greater than end date');
    return res
      .status(201)
      .json({ success: false, message: 'Start date cannot be greater than end date' });
  }

  try {
    let pool = await connectToDatabase();

    // Generate config_key from existing reward config's project_id and unit_type
    const checkConfigQuery = `
      SELECT project_id, unit_type, reward_start_date, reward_end_date 
      FROM reward_config 
      WHERE id = @config_id
    `;

    const checkConfigRequest = pool.request().input('config_id', sql.Int, config_id);

    const existingConfig = await checkConfigRequest.query(checkConfigQuery);

    if (existingConfig.recordset.length === 0) {
      return res.status(201).json({ success: false, message: 'Reward config not found' });
    }

    const {
      project_id,
      unit_type,
      reward_start_date: old_start_date,
      reward_end_date: old_end_date,
    } = existingConfig.recordset[0];
    const config_key = `${project_id}>>${unit_type}`;

    // Check for overlapping date ranges with other reward configurations
    const overlapCheckQuery = `
      SELECT is_disabled
      FROM reward_config
      WHERE config_key = @config_key
      AND id != @config_id
      AND (
        (@reward_start_date BETWEEN reward_start_date AND reward_end_date) OR
        (@reward_end_date BETWEEN reward_start_date AND reward_end_date) OR
        (reward_start_date BETWEEN @reward_start_date AND @reward_end_date) OR
        (reward_end_date BETWEEN @reward_start_date AND @reward_end_date)
      ) AND is_disabled = 0
    `;

    const overlapCheckRequest = pool
      .request()
      .input('config_key', sql.VarChar, config_key)
      .input('reward_start_date', sql.Date, reward_start_date)
      .input('reward_end_date', sql.Date, reward_end_date)
      .input('config_id', sql.Int, config_id);

    const overlappingConfig = await overlapCheckRequest.query(overlapCheckQuery);

    if (overlappingConfig.recordset.length > 0) {
      return res.status(201).json({
        success: false,
        message: 'overlapping dates',
        error: 'There is an overlapping reward configuration with the same dates.',
      });
    }

    // Update the reward config with the new dates
    const updateConfigQuery = `
      UPDATE reward_config
      SET reward_start_date = @reward_start_date, reward_end_date = @reward_end_date
      WHERE id = @config_id
    `;

    await pool
      .request()
      .input('reward_start_date', sql.Date, reward_start_date)
      .input('reward_end_date', sql.Date, reward_end_date)
      .input('config_id', sql.Int, config_id)
      .query(updateConfigQuery);

    // Capture old and new values for reward config
    const oldValues = {
      reward_start_date: old_start_date,
      reward_end_date: old_end_date,
    };

    const newValues = {
      reward_start_date: reward_start_date,
      reward_end_date: reward_end_date,
    };

    // Fetch old slab values
    const fetchSlabsQuery = `
      SELECT slab_id, points
      FROM early_reward_config_points
      WHERE reward_config_id = @reward_config_id
    `;

    const fetchSlabsRequest = pool.request().input('reward_config_id', sql.Int, config_id);

    const existingSlabs = await fetchSlabsRequest.query(fetchSlabsQuery);

    const oldSlabs = existingSlabs.recordset.reduce((acc, slab) => {
      acc[slab.slab_id] = slab.points;
      return acc;
    }, {});

    const newSlabs = slabs.reduce((acc, slab) => {
      acc[slab.slab_id] = slab.amount;
      return acc;
    }, {});

    // Log the update event for reward config and slabs
    await logGlobalEvent({
      application: 'ReferralApp',
      environment: process.env.NODE_ENV,
      correlation_id,
      session_id,
      user_id,
      user_role,
      ip_address: req.ip,
      device_info,
      event_type: 'UPDATE',
      entity_type: 'reward_config',
      entity_id: config_id,
      action: `Updated reward config for BU ${project_id} and Unit type ${unit_type}`,
      old_values: JSON.stringify({ ...oldValues, slabs: oldSlabs }),
      new_values: JSON.stringify({ ...newValues, slabs: newSlabs }),
      request_data: JSON.stringify(req.body),
      response_data: JSON.stringify({ message: 'Reward config updated successfully' }),
      status_code: 200,
      duration_ms: 0,
      severity: 'INFO',
      source: 'API',
    });

    // Now, update slabs or add missing slabs in the early_reward_config_points table
    const updateSlabResults = await updateOrAddSlabs(pool, slabs, config_id);

    if (updateSlabResults.error) {
      return res.status(400).json({
        message: 'Failed to update slabs.',
        data: updateSlabResults,
      });
    }

    res
      .status(200)
      .json({ success: true, message: 'Reward config and slabs updated successfully' });
  } catch (err) {
    console.error('Error:', err);
    res.status(500).json({ success: false, message: 'Internal server error' });
  }
};

// Helper function to update or add slabs in early_reward_config_points
const updateOrAddSlabs = async (pool, slabs, config_id) => {
  try {
    for (let slab of slabs) {
      const { slab_id, amount } = slab;

      // Check if the slab already exists in the table for this reward config
      const checkSlabQuery = `
        SELECT 1
        FROM early_reward_config_points
        WHERE reward_config_id = @reward_config_id AND slab_id = @slab_id
      `;

      const checkSlabRequest = pool
        .request()
        .input('reward_config_id', sql.Int, config_id)
        .input('slab_id', sql.Int, slab_id);

      const slabExists = await checkSlabRequest.query(checkSlabQuery);

      if (slabExists.recordset.length > 0) {
        // Update the existing slab amount if it already exists
        const updateSlabQuery = `
          UPDATE early_reward_config_points
          SET points = @points,
             updated_at = GETDATE()
          WHERE reward_config_id = @reward_config_id AND slab_id = @slab_id
        `;

        await pool
          .request()
          .input('reward_config_id', sql.Int, config_id)
          .input('slab_id', sql.Int, slab_id)
          .input('points', sql.Decimal(10, 2), amount)
          .query(updateSlabQuery);
      } else {
        // If the slab doesn't exist, insert it
        const insertSlabQuery = `
         INSERT INTO early_reward_config_points 
            (reward_config_id, slab_id, points, created_at, updated_at)
          VALUES 
            (@reward_config_id, @slab_id, @points, GETDATE(), GETDATE())
        `;

        await pool
          .request()
          .input('reward_config_id', sql.Int, config_id)
          .input('slab_id', sql.Int, slab_id)
          .input('points', sql.Decimal(10, 2), amount)
          .query(insertSlabQuery);
      }
    }

    console.log('Slabs updated/added successfully.');
    return { success: true };
  } catch (err) {
    console.error('Error updating or adding slabs:', err);
    return { error: 'Failed to update or add slabs in early_reward_config_points.' };
  }
};

//Enable or disable early reward
// Toggle Reward Config API (Enable or Disable)
export const toggleLeadConfigForEarlyReward = async (req, res) => {
  const {
    config_id, // The ID of the reward config to toggle
    user_id, // The user making the request
    user_role, // The role of the user
    correlation_id, // Correlation ID for tracking
    session_id, // Session ID for tracking
    device_info, // Device info for tracking
  } = req.body;

  console.log(req.body, 'toggle lead...');

  // Common validation logic
  if (!config_id) {
    console.error('Config ID is required');
    return res.status(201).json({ success: false, message: 'Config ID is required' });
  }

  try {
    let pool = await connectToDatabase();

    // Fetch the current state of the reward config (is_disabled and dates)
    const checkConfigQuery = `
      SELECT project_id, unit_type, is_disabled, reward_start_date, reward_end_date
      FROM reward_config 
      WHERE id = @config_id
    `;

    const checkConfigRequest = pool.request().input('config_id', sql.Int, config_id);

    const existingConfig = await checkConfigRequest.query(checkConfigQuery);

    if (existingConfig.recordset.length === 0) {
      return res.status(404).json({ success: false, message: 'Reward config not found' });
    }

    const { project_id, unit_type, is_disabled, reward_start_date, reward_end_date } =
      existingConfig.recordset[0];

    const config_key = `${project_id}>>${unit_type}`;

    // Toggle logic:
    // 1. If already disabled, enable it, but check for date overlap first
    if (is_disabled) {
      const overlapCheckQuery = `
        SELECT 1
        FROM reward_config
        WHERE config_key = @config_key
        AND is_disabled = 0
        AND (
          (@reward_start_date BETWEEN reward_start_date AND reward_end_date) OR
          (@reward_end_date BETWEEN reward_start_date AND reward_end_date) OR
          (reward_start_date BETWEEN @reward_start_date AND @reward_end_date) OR
          (reward_end_date BETWEEN @reward_start_date AND @reward_end_date)
        )
      `;

      const overlapCheckRequest = pool
        .request()
        .input('config_key', sql.VarChar, config_key)
        .input('reward_start_date', sql.Date, reward_start_date)
        .input('reward_end_date', sql.Date, reward_end_date);

      const overlappingConfig = await overlapCheckRequest.query(overlapCheckQuery);

      if (overlappingConfig.recordset.length > 0) {
        return res.status(201).json({
          success: false,
          message: 'Overlapping dates',
          error: 'Cannot enable. There is an overlapping reward configuration with the same dates.',
        });
      }

      // If no overlap, enable the reward config (set is_disabled = 0)
      const updateEnableQuery = `
        UPDATE reward_config
        SET is_disabled = 0
        WHERE id = @config_id
      `;

      await pool.request().input('config_id', sql.Int, config_id).query(updateEnableQuery);

      // Log the enable action
      await logGlobalEvent({
        application: 'ReferralApp',
        environment: process.env.NODE_ENV,
        correlation_id,
        session_id,
        user_id,
        user_role,
        ip_address: req.ip,
        device_info,
        event_type: 'UPDATE',
        entity_type: 'reward_config',
        entity_id: config_id,
        action: `Enabled reward config for BU ${project_id} and Unit type ${unit_type}`,
        old_values: JSON.stringify({ is_disabled: 1 }),
        new_values: JSON.stringify({ is_disabled: 0 }),
        request_data: JSON.stringify(req.body),
        response_data: JSON.stringify({ message: 'Reward config enabled successfully' }),
        status_code: 200,
        duration_ms: 0,
        severity: 'INFO',
        source: 'API',
      });

      return res.status(200).json({ success: true, message: 'Config enabled successfully' });
    }

    // 2. If already enabled, disable it (set is_disabled = 1)
    const updateDisableQuery = `
      UPDATE reward_config
      SET is_disabled = 1
      WHERE id = @config_id
    `;

    await pool.request().input('config_id', sql.Int, config_id).query(updateDisableQuery);

    // Log the disable action
    await logGlobalEvent({
      application: 'ReferralApp',
      environment: process.env.NODE_ENV,
      correlation_id,
      session_id,
      user_id,
      user_role,
      ip_address: req.ip,
      device_info,
      event_type: 'UPDATE',
      entity_type: 'reward_config',
      entity_id: config_id,
      action: `Disabled reward config for BU ${project_id} and Unit type ${unit_type}`,
      old_values: JSON.stringify({ is_disabled: 0 }),
      new_values: JSON.stringify({ is_disabled: 1 }),
      request_data: JSON.stringify(req.body),
      response_data: JSON.stringify({ message: 'Reward config disabled successfully' }),
      status_code: 200,
      duration_ms: 0,
      severity: 'INFO',
      source: 'API',
    });

    return res.status(200).json({ success: true, message: 'Config disabled successfully' });
  } catch (err) {
    console.error('Error:', err);
    res.status(500).json({ success: false, message: 'Internal server error' });
  }
};

//Bulk add reward config
// BULK INSERT API
export const createBulkLeadConfigsForEarlyReward = async (req, res) => {
  const {
    buId,
    configs, // array of { reward_start_date, reward_end_date, unit_type, plan_id, slabs }
    user_id,
    user_role,
    correlation_id,
    session_id,
    device_info,
  } = req.body;

  if (!buId || !configs || !Array.isArray(configs) || configs.length === 0) {
    return res.status(201).json({ success: false, message: 'Project ID and configs are required' });
  }

  try {
    const pool = await connectToDatabase();
    const type = 'early_payment_reward';

    // ---------- STEP 1: Pre-validation + Conflict check ----------
    for (let config of configs) {
      const { reward_start_date, reward_end_date, unit_type, plan_id, slabs } = config;

      if (!reward_start_date || !reward_end_date || !unit_type || !plan_id || !slabs) {
        return res
          .status(201)
          .json({ success: false, message: 'Missing required fields in one of the configs' });
      }

      if (new Date(reward_start_date) > new Date(reward_end_date)) {
        return res
          .status(201)
          .json({ success: false, message: 'Start date cannot be greater than end date' });
      }

      const config_key = `${buId}>>${unit_type}`;

      // Strict overlap check (only active records matter)
      const overlapQuery = `
        SELECT TOP 1 id 
        FROM reward_config
        WHERE config_key = @config_key
          AND type = @type
          AND is_disabled = 0
          AND (
            (@reward_start_date BETWEEN reward_start_date AND reward_end_date)
            OR (@reward_end_date BETWEEN reward_start_date AND reward_end_date)
            OR (reward_start_date BETWEEN @reward_start_date AND @reward_end_date)
            OR (reward_end_date BETWEEN @reward_start_date AND @reward_end_date)
          )
      `;

      const overlapCheck = await pool
        .request()
        .input('config_key', sql.VarChar, config_key)
        .input('type', sql.VarChar, type)
        .input('reward_start_date', sql.Date, reward_start_date)
        .input('reward_end_date', sql.Date, reward_end_date)
        .query(overlapQuery);

      if (overlapCheck.recordset.length > 0) {
        return res.status(201).json({
          success: false,
          message: `Conflict: Active reward config already exists for unit type ${unit_type} between ${reward_start_date} and ${reward_end_date}. No configs were inserted.`,
        });
      }
    }

    // ---------- STEP 2: Begin transaction ----------
    const transaction = pool.transaction();
    await transaction.begin();

    try {
      const inserted = [];

      for (let config of configs) {
        const { reward_start_date, reward_end_date, unit_type, plan_id, slabs } = config;
        const config_key = `${buId}>>${unit_type}`;

        // Insert reward config
        const insertConfigQuery = `
          INSERT INTO reward_config 
          (project_id, reward_type, type, reward_amount, previous_referrals, reward_percentage,
           reward_start_date, reward_end_date, reward_date, wing_name, unit_type, typology, 
           config_key, early_reward_plan_id, refferal_bonus_point_id) 
          OUTPUT INSERTED.id
          VALUES 
          (@project_id, 'fixed', @type, NULL, 0, 0.00, 
           @reward_start_date, @reward_end_date, NULL, NULL, @unit_type, NULL,
           @config_key, @early_reward_plan_id, NULL)
        `;

        const insertResult = await transaction
          .request()
          .input('project_id', sql.Int, buId)
          .input('type', sql.VarChar, type)
          .input('reward_start_date', sql.Date, reward_start_date)
          .input('reward_end_date', sql.Date, reward_end_date)
          .input('unit_type', sql.VarChar, unit_type)
          .input('config_key', sql.VarChar, config_key)
          .input('early_reward_plan_id', sql.Int, plan_id)
          .query(insertConfigQuery);

        const reward_config_id = insertResult.recordset[0].id;

        // Insert slabs
        for (let slab of slabs) {
          const { slab_id, amount } = slab;
          const insertSlabQuery = `
           INSERT INTO early_reward_config_points 
            (reward_config_id, slab_id, points, created_at, updated_at)
          VALUES 
            (@reward_config_id, @slab_id, @points, GETDATE(), GETDATE())
          `;
          await transaction
            .request()
            .input('reward_config_id', sql.Int, reward_config_id)
            .input('slab_id', sql.Int, slab_id)
            .input('points', sql.Decimal(10, 2), amount)
            .query(insertSlabQuery);
        }

        inserted.push({ ...config, reward_config_id });

        // ---------- KEEPING YOUR LOG ----------
        await logGlobalEvent({
          application: 'ReferralApp',
          environment: process.env.NODE_ENV,
          correlation_id,
          session_id,
          user_id,
          user_role,
          ip_address: req.ip,
          device_info,
          event_type: 'CREATE',
          entity_type: 'reward_config',
          entity_id: reward_config_id,
          action: `Created bulk reward config for BU ${buId}, plan ${plan_id}`,
          request_data: JSON.stringify(config),
          response_data: JSON.stringify({ reward_config_id }),
          status_code: 201,
          duration_ms: 0,
          severity: 'INFO',
          source: 'API',
        });
      }

      await transaction.commit();
      return res.status(200).json({
        success: true,
        message: 'All reward configs inserted successfully',
        inserted,
      });
    } catch (err) {
      await transaction.rollback();
      throw err;
    }
  } catch (err) {
    console.error('Bulk Insert Error:', err);
    return res.status(500).json({ success: false, message: 'Bulk Insert Error' });
  }
};

//get dates for bulk config of early payment reward
// get all config keys & dates (if available) for a given projectId (BUId)
export const getBulkDatesForEarlyRewardConfig = async (req, res) => {
  const { projectId } = req.body; // buId
  try {
    let pool = await connectToDatabase();

    let result = await pool
      .request()
      .input('projectId', sql.Int, projectId)
      .query(
        `
        SELECT distinct
            RC.config_key,
            RC.type,
            RC.reward_start_date,
            RC.reward_end_date,
            RC.is_disabled,
            I.BusinessUnit AS project,
            RC.unit_type AS Level4
        FROM 
            reward_config RC
        INNER JOIN 
            Inventory I ON I.BUId = RC.project_id
        WHERE 
            RC.project_id = @projectId
            AND RC.type = 'early_payment_reward'
        ORDER BY 
            RC.config_key, RC.reward_start_date
        `
      );

    if (result.recordset.length === 0) {
      res.status(201).send({ success: false, message: 'No reward configs found for this project' });
    } else {
      const totalCount = result.recordset.length;
      res.status(200).json({
        success: true,
        result: result.recordset, // will include config_keys even if dates are null
        totalCount: totalCount,
      });
    }
  } catch (error) {
    console.error('Error fetching bulk reward config dates:', error);
    res
      .status(500)
      .send({ success: false, message: 'Error fetching reward configs', error: error });
  }
};
