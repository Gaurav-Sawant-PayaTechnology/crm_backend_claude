import connectToDatabase from '../../db/dbConfig.js';
import sql from 'mssql';

export const getAllDistinctProjectsData = async (req, res) => {
  try {
    let pool = await connectToDatabase();

    let result = await pool.request().query(
      `SELECT DISTINCT project FROM customer_bookings_units WHERE project IS NOT NULL ORDER BY project; 
        SELECT DISTINCT wing FROM customer_bookings_units WHERE wing IS NOT NULL ORDER BY wing;
        SELECT DISTINCT unit_type FROM customer_bookings_units WHERE unit_type IS NOT NULL ORDER BY unit_type;`
    );
    // console.log(result.recordsets);

    if (result.recordsets.length === 0) {
      res.status(400).send('No projects Found');
    } else {
      res.status(200).json({
        projects: result.recordsets[0],
        wings: result.recordsets[1],
        unitTypes: result.recordsets[2],
      });
    }
  } catch (error) {
    console.error('Error fetching projects:', error);
    res.status(500).send('Error fetching projects');
  }
};

export const getDistinctProjectsForRm = async (req, res) => {
  try {
    let pool = await connectToDatabase();

    let result = await pool
      .request()
      //Query to fetch only those Projects which are not assigned to any RM.
      //Note: We are not fetching any Projects whoes all wings are already assigned to an RM.
      .query(
        `SELECT DISTINCT cbu.project, cbu.BUId as id
            FROM customer_bookings_units cbu
            WHERE cbu.BUId NOT IN (
                SELECT cb.BUId
                FROM customer_bookings_units cb
                JOIN admin_users_projects aup
                ON cb.BUId = aup.project_id AND cb.wing = aup.wing_name
                GROUP BY cb.BUId
                HAVING COUNT(DISTINCT cb.wing) = (
                    SELECT COUNT(DISTINCT wing)
                    FROM customer_bookings_units
                    WHERE BUId = cb.BUId
                )
            )
            AND cbu.project IS NOT NULL
            ORDER BY cbu.project;`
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

export const getDistinctProjects = async (req, res) => {
  try {
    let pool = await connectToDatabase();

    let result = await pool
      .request()
      .query(
        `SELECT DISTINCT project FROM customer_bookings_units WHERE project IS NOT NULL ORDER BY project`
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

export const getDistinctWings = async (req, res) => {
  const { project } = req.body;

  try {
    let pool = await connectToDatabase();

    let result = await pool
      .request()
      .input('project', sql.VarChar, project)
      .query(
        `SELECT DISTINCT wing FROM customer_bookings_units WHERE project = @project AND wing IS NOT NULL ORDER BY wing`
      );

    if (result.recordset.length === 0) {
      res.status(400).send('No wings Found');
    } else {
      res.status(200).json(result.recordset);
    }
  } catch (error) {
    console.error('Error fetching wings:', error);
    res.status(500).send('Error fetching wings');
  }
};

export const getDistinctWingsAdmin = async (req, res) => {
  const { id } = req.body;

  try {
    let pool = await connectToDatabase();

    let result = await pool
      .request()
      .input('id', sql.Int, id)
      //Query to only fetch the wings which are not assigned to any RM till now.
      .query(
        `SELECT DISTINCT wing
        FROM customer_bookings_units
        WHERE BUId = @id
        AND wing IS NOT NULL 
        AND wing NOT IN (
            SELECT aup.wing_name
            FROM admin_users_projects aup
            WHERE aup.project_id = @id
        )
        ORDER BY wing;`
      );

    if (result.recordset.length === 0) {
      res.status(400).send('No wings Found');
    } else {
      res.status(200).json(result.recordset);
    }
  } catch (error) {
    console.error('Error fetching wings:', error);
    res.status(500).send('Error fetching wings');
  }
};

export const getDistinctUnitTypes = async (req, res) => {
  const { project, wing } = req.body;

  try {
    let pool = await connectToDatabase();

    let result = await pool
      .request()
      .input('project', sql.VarChar, project)
      .input('wing', sql.VarChar, wing).query(`
        SELECT unit_no
        FROM customer_bookings_units
	    WHERE project = @project AND wing = @wing
        ORDER BY 
        CASE 
            WHEN TRY_CONVERT(INT, unit_no) IS NOT NULL 
            THEN 0 -- Give priority to numeric values
            ELSE 1 -- Non-numeric values
        END,
        CASE 
            WHEN TRY_CONVERT(INT, unit_no) IS NOT NULL 
            THEN TRY_CONVERT(INT, unit_no)
            ELSE NULL
        END,
        unit_no;`);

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

// export const getDistinctProjectsAndWingsForEditRM = async (req, res) => {
//   // console.log("getDistinctProjectsAndWingsForEditRM controlled called...");
//   const { rmId } = req.params;
//   // console.log("rmId received in getDistinctProjectsAndWingsForEditRM: ", rmId);
//   try {
//     let pool = await connectToDatabase();
//     let result = await pool
//       .request()
//       .input("rmId", sql.Int, rmId)
//       //Query to only fetch the projects and wings which are not assigned to any RM till now.
//       .query(
//              `SELECT DISTINCT
//                   cbu.project,
//                   cbu.BUId AS project_id,
//                   cbu.wing,
//               CASE
//                   WHEN EXISTS (
//                       SELECT 1
//                       FROM admin_users_projects aup
//                       WHERE aup.project_id = cbu.BUId
//                         AND aup.wing_name = cbu.wing
//                         AND aup.admin_user_id = @rmId
//                   )
//                   THEN 'true'
//                   ELSE 'false'
//               END AS assigned
//               FROM
//                   customer_bookings_units cbu
//               WHERE
//                   cbu.project IS NOT NULL
//               AND cbu.wing IS NOT NULL
//               AND (
//                   NOT EXISTS (
//                       SELECT 1
//                       FROM admin_users_projects aup
//                       WHERE aup.project_id = cbu.BUId
//                         AND aup.wing_name = cbu.wing
//                   )
//                   OR EXISTS (
//                       SELECT 1
//                       FROM admin_users_projects aup
//                       WHERE aup.project_id = cbu.BUId
//                         AND aup.wing_name = cbu.wing
//                         AND aup.admin_user_id = @rmId
//                   )
//                )
//               ORDER BY
//                  assigned  DESC`
//       );
//     if (result.recordset.length === 0) {
//       res.status(400).send("No projects and wings Found");
//     } else {
//       res.status(200).json(result.recordset);
//     }
//   } catch (error) {
//     console.error("Error fetching pojects and wings:", error);
//     res.status(400).send("Error fetching project and wings");
//   }

// };

//new updated rm logic

export const getDistinctProjectsAndWingsForEditRM = async (req, res) => {
  // console.log("getDistinctProjectsAndWingsForEditRM controlled called...");
  const { rmId } = req.params;
  // console.log("rmId received in getDistinctProjectsAndWingsForEditRM: ", rmId);
  try {
    let pool = await connectToDatabase();
    let result = await pool
      .request()
      .input('rmId', sql.Int, rmId)
      //Query to only fetch the projects and wings which are not assigned to any RM till now.
      .query(
        `SELECT DISTINCT 
                          cbu.project, 
                          cbu.BUId AS project_id,
                          cbu.wing,
                      CASE 
                          WHEN EXISTS (
                              SELECT 1 
                              FROM admin_users_projects aup
                              WHERE aup.project_id = cbu.BUId
                                AND aup.wing_name = cbu.wing
                                AND aup.admin_user_id = @rmId
                          ) 
                          THEN 'true' 
                          ELSE 'false' 
                      END AS assigned
                      FROM 
                          customer_bookings_units cbu
                      WHERE 
                          cbu.project IS NOT NULL 
                      AND cbu.wing IS NOT NULL 
                      ORDER BY 
                         assigned  DESC`
      );
    if (result.recordset.length === 0) {
      res.status(400).send('No projects and wings Found');
    } else {
      res.status(200).json(result.recordset);
    }
  } catch (error) {
    console.error('Error fetching pojects and wings:', error);
    res.status(400).send('Error fetching project and wings');
  }
};

export const getDatesByProjectIdandTypeForBonus = async (req, res) => {
  const { project, type } = req.body;

  try {
    let pool = await connectToDatabase();
    let result = await pool
      .request()
      .input('project', sql.Int, project)
      .input('type', sql.VarChar, type)
      .query(
        `SELECT 
          MIN(I.buId) AS BUId,
          I.BusinessUnit AS project,
          RC.reward_start_date,
          RC.reward_end_date,
          RC.type,
          RC.is_disabled
      FROM 
          Inventory I
      LEFT JOIN 
          reward_config RC
      ON 
          I.BUId = RC.project_id
      WHERE 
          I.buId IS NOT NULL
          AND RC.project_id = @project
          AND RC.type = @type
      GROUP BY 
          I.BusinessUnit, 
          RC.reward_start_date,
          RC.reward_end_date,
          RC.type,
          RC.is_disabled
      ORDER BY 
          I.BusinessUnit;
`
      );
    // here in this above query we don't use DISTINCT beacause we use this API for Disabled date check functionality in frontend
    if (result.recordset.length === 0) {
      // res.status(400).send("No booked dates ...");
      res.status(200);
    } else {
      const totalCount = result.recordset.length;
      // console.log("Total" ,totalCount);
      res.status(200).json({ result: result.recordset, totalCount: totalCount });
    }
  } catch (error) {
    console.error('Error fetching projects:', error);
    res.status(500).send('Error fetching projects');
  }
};

export const getDistinctTypes = async (req, res) => {
  try {
    let pool = await connectToDatabase();
    let result = await pool
      .request()
      .query(
        `SELECT MIN(type) AS type FROM reward_config WHERE type IS NOT NULL GROUP BY type ORDER BY type`
      );
    if (result.recordset.length === 0) {
      res.status(400).send('No Type Found...');
    } else {
      res.status(200).json(result.recordset);
    }
  } catch (error) {
    console.error('Error fetching types:', error);
    res.status(500).send('Error fetching types');
  }
};

//this API is use to get wings as per BUID/project selection = getInventoryHierarchyDataByProject(frontend Name)
export const getInventoryHierarchy = async (req, res) => {
  try {
    const { buId } = req.params;

    const buIdInt = parseInt(buId, 10);
    if (isNaN(buIdInt)) {
      return res.status(400).send('Valid buId is required');
    }

    let pool = await connectToDatabase();

    let result = await pool
      .request()
      .input('buId', sql.Int, buIdInt)
      .query(
        `SELECT DISTINCT 
         MIN(i.id) as InventoryId,
            i.BusinessUnit,
            i.UnitType,
            i.Typology,
            i.Level3,
            i.Level4,
            i.buId,
            h.BuName,
            h.BuildingLevel
         FROM 
            Inventory i
         JOIN 
            HierarchyLevelMapping h 
         ON  i.buId = h.BuId
         WHERE 
            i.buId = @buId
            AND i.buId IS NOT NULL
        GROUP BY 
          i.BusinessUnit,
            i.UnitType,
            i.Typology,
            i.Level3,
            i.Level4,
            i.buId,
            h.BuId,
            h.BuName,
            h.BuildingLevel`
      );

    if (result.recordset.length === 0) {
      return res.status(404).send('No records found for the provided buId');
    } else {
      res.status(200).json(result.recordset);
    }
  } catch (error) {
    console.error('Error fetching inventory hierarchy:', error);
    return res.status(500).send('Error fetching inventory hierarchy');
  }
};

//get  all combination of project-wing-unit type for specific projectid for bulk
export const getInventoryHierarchyCombination = async (req, res) => {
  try {
    const { buId } = req.params;

    // Validate and parse buId as an integer
    const buIdInt = parseInt(buId, 10);
    if (isNaN(buIdInt)) {
      return res.status(400).send('Valid buId is required');
    }

    // Establish a database connection
    let pool = await connectToDatabase();

    // Execute the query
    let result = await pool
      .request()
      .input('buId', sql.Int, buIdInt)
      .query(
        `SELECT DISTINCT 
    CASE 
        -- When BuildingLevel is 'Level3' and Typology is NULL
        WHEN h.BuildingLevel = 'Level3' AND i.Typology IS NULL THEN 
            CONCAT( i.buId, '>>', i.Level3, '>>', i.Level4, '>>', i.Level4)
        
        -- When BuildingLevel is 'Level4' and Typology is NULL
        WHEN h.BuildingLevel = 'Level4' AND i.Typology IS NULL THEN 
            CONCAT( i.buId, '>>', i.Level4, '>>', i.Level4, '>>', i.Level4)
        
        -- When BuildingLevel is 'Level3' and Typology is not NULL
        WHEN h.BuildingLevel = 'Level3' THEN 
            CONCAT( i.buId, '>>', i.Level3, '>>', i.Level4, '>>', i.Typology)
        
        -- When BuildingLevel is 'Level4' and Typology is not NULL
        WHEN h.BuildingLevel = 'Level4' THEN 
            CONCAT( i.buId, '>>', i.Level4, '>>', i.Typology, '>>', i.Typology)
        
        -- Default case (neither Level3 nor Level4)
        ELSE CONCAT( i.buId, '>>', i.UnitType, '>>', i.Typology)
    END AS Combination,
    MIN(i.id) as InventoryId,
    i.BusinessUnit,
    i.UnitType,
    i.Typology,
    i.Level3,
    i.Level4,
    i.buId,
    h.BuName,
    h.BuildingLevel
FROM 
    Inventory i
JOIN 
    HierarchyLevelMapping h 
    ON i.buId = h.BuId
WHERE 
    i.buId = @buId
    AND i.buId IS NOT NULL
   
GROUP BY 
    i.BusinessUnit,
    i.UnitType,
    i.Typology,
    i.Level3,
    i.Level4,
    i.buId,
    h.BuId,
    h.BuName,
    h.BuildingLevel
ORDER BY Level3
`
      );

    // Check if any records were found
    if (result.recordset.length === 0) {
      return res.status(404).send('No records found for the provided buId');
    } else {
      // Return the result if records are found
      res.status(200).json(result.recordset);
    }
  } catch (error) {
    console.error('Error fetching inventory hierarchy:', error);
    res.status(500).send('Error fetching inventory hierarchy');
  }
};

// for above 89 buid =  Lead pgae with inventory and reward config table dates
export const getDatesByConfigKeyandTypeForLead = async (req, res) => {
  const { config_key, type } = req.body;
  try {
    let pool = await connectToDatabase();

    let result = await pool
      .request()
      .input('config_key', sql.VarChar, config_key)
      .input('type', sql.VarChar, type)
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
          AND RC.type = @type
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
      res.status(400).send('No projects Found');
    } else {
      const totalCount = result.recordset.length;
      res.status(200).json({ result: result.recordset, totalCount: totalCount });
      // res.status(200).json(result.recordset);
    }
  } catch (error) {
    console.error('Error fetching projects:', error);
    res.status(500).send('Error fetching projects');
  }
};

export const getDistinctWingsFromInventory = async (req, res) => {
  const { project } = req.body;

  try {
    let pool = await connectToDatabase();

    let result = await pool
      .request()
      .input('project', sql.VarChar, project)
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
            WHERE BusinessUnit = @project AND Level3 IS NOT NULL AND Level4 is not null`
      );

    if (result.recordset.length === 0) {
      res.status(400).send('No wings Found');
    } else {
      res.status(200).json(result.recordset);
    }
  } catch (error) {
    console.error('Error fetching wings:', error);
    res.status(500).send('Error fetching wings');
  }
};

export const getDistinctUnitTypeByWingFromInventory = async (req, res) => {
  const { project, Level3, Level4 } = req.body;

  try {
    let pool = await connectToDatabase();

    let result = await pool
      .request()
      .input('project', sql.VarChar, project)
      .input('Level3', sql.NVarChar, Level3 || null)
      .input('Level4', sql.NVarChar, Level4 || null).query(`SELECT DISTINCT Level4
      FROM Inventory
      WHERE BusinessUnit = @project 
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
    console.error('Error fetching unit types:', error);
    res.status(500).send('Error fetching units');
  }
};

export const getDistinctProjectsInventoryForBonus = async (req, res) => {
  try {
    let pool = await connectToDatabase();

    let result = await pool.request().query(
      `SELECT 
    MIN(I.buId) AS BUId,
     I.BusinessUnit AS project
    FROM 
      Inventory I
    WHERE 
        I.buId IS NOT NULL
    GROUP BY 
        I.BusinessUnit
    ORDER BY 
        I.BusinessUnit`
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

//below API is to bind projects data to dropdown
export const getDistinctProjectsInventoryForLead = async (req, res) => {
  try {
    let pool = await connectToDatabase();

    let result = await pool.request().query(
      `SELECT 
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
        I.BusinessUnit`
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

// for above 89 buid =  Lead pgae with inventory and reward config table dates
export const getDatesForBulkConfig = async (req, res) => {
  try {
    let pool = await connectToDatabase();

    let result = await pool.request().query(
      `SELECT 
          MIN(I.buId) AS BUId,
          I.BusinessUnit AS project,
          RC.reward_start_date,
          RC.reward_end_date,
          RC.is_disabled 
      FROM 
          Inventory I
      LEFT JOIN 
          reward_config RC
      ON 
          I.BUId = RC.project_id
      WHERE 
          I.buId IS NOT NULL
          AND I.buId > 89
          AND RC.[config_key] IS NOT NULL
          AND RC.type = 'lead_agreement_done'
      GROUP BY 
          I.BusinessUnit, 
          RC.reward_start_date,
          RC.reward_end_date,
          RC.is_disabled
      ORDER BY 
          I.BusinessUnit`
    );

    if (result.recordset.length === 0) {
      res.status(400).send('No projects Found');
    } else {
      const totalCount = result.recordset.length;
      res.status(200).json({ result: result.recordset, totalCount: totalCount });
      // res.status(200).json(result.recordset);
    }
  } catch (error) {
    console.error('Error fetching projects:', error);
    res.status(500).send('Error fetching projects');
  }
};

export const getReferralBonusPointsPlansByUnitType = async (req, res) => {
  const { unit_type } = req.body; // Get unit type from request body

  try {
    let pool = await connectToDatabase(); // Connect to the database

    // Query the referral_level_bonus_points table to get the referral bonus data based on selected unit type
    const result = await pool.request().input('unit_type', sql.NVarChar, unit_type).query(`
        SELECT level1, level2, level3, level4, level5, set_option, id,unit_type
        FROM referral_level_bonus_points
        WHERE unit_type = @unit_type
      `);

    // Send the response with referral bonus points data
    res.status(200).json({
      success: true,
      referralBonusPoints: result.recordset, // Return the bonus points for the selected unit type
    });
  } catch (err) {
    console.error('Error fetching referral bonus points:', err);
    res.status(500).json({
      success: false,
      message: 'Error fetching referral bonus points',
    });
  }
};

export const getUnitTypeForReferralBonusPoints = async (req, res) => {
  try {
    let pool = await connectToDatabase();

    let result = await pool.request().query(
      `SELECT Level4 as unit_type 
          FROM 
       [Inventory] 
          WHERE 
       Level4 IS NOT NULL AND buId >= 89
          UNION
       SELECT Typology as unit_type 
          FROM 
       [Inventory] 
          WHERE 
       Typology IS NOT NULL AND buId >= 89

       ORDER BY unit_type ;`
      // `SELECT DISTINCT id, Unit_Type as unit_type FROM Unit_Type_Bonus_Amount WHERE Unit_Type IS NOT NULL ORDER BY Unit_Type`
    );

    if (result.recordset.length === 0) {
      res.status(400).send('No unit type Found');
    } else {
      res.status(200).json(result.recordset);
    }
  } catch (error) {
    console.error('Error fetching unit type:', error);
    res.status(500).send('Error fetching unit type');
  }
};

export const getReferralLevelBonusPoints = async (req, res) => {
  const { search, unit_type, set_option, page = 1, pageSize = 10 } = req.body;

  // console.log("req.body level bonus", req.body);
  let pool;
  try {
    pool = await connectToDatabase();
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
                    referral_level_bonus_points RLBP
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
          [referral_level_bonus_points] RLBP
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

    console.log(totalPointsData, 'totalPointsData');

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
    console.error('Error fetching referral_level_bonus_points:', error);
    res.status(500).send('Error fetching referral_level_bonus_points');
  }
};

export const getReferralBonusPointsPlansById = async (req, res) => {
  const { id } = req.body; // Get unit type from request body
  console.log(id, 'by Id');

  try {
    let pool = await connectToDatabase(); // Connect to the database

    // Query the referral_level_bonus_points table to get the referral bonus data based on selected unit type
    const result = await pool.request().input('id', sql.Int, id).query(`
        SELECT level1, level2, level3, level4, level5, set_option, id,unit_type
        FROM referral_level_bonus_points
        WHERE id = @id
      `);

    // Send the response with referral bonus points data
    res.status(200).json({
      success: true,
      referralBonusPoints: result.recordset, // Return the bonus points for the selected unit type
    });
  } catch (err) {
    console.error('Error fetching referral bonus points:', err);
    res.status(500).json({
      success: false,
      message: 'Error fetching referral bonus points',
    });
  }
};
