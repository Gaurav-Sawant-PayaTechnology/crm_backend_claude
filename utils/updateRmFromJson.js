import sql from 'mssql';
import fs from 'fs';
import ExcelJS from 'exceljs';
import connectToDatabase from '../db/dbConfig.js';

const data = JSON.parse(
  fs.readFileSync(
    'C:/Users/VJ/Downloads/C-UsersVJDocuments/admin_logs/customer_approved_rm.json',
    'utf8'
  )
);

async function updateCustomers() {
  try {
    const pool = await connectToDatabase();

    for (const entry of data) {
      const { user_id, rm_id, rm_first_name, rm_last_name } = entry;

      if (!user_id || !rm_id) continue; // Skip incomplete data

      const rm_name = `${rm_first_name || ''} ${rm_last_name || ''}`.trim();

      await pool
        .request()
        .input('rm_id', sql.Int, rm_id)
        .input('rm_name', sql.NVarChar, rm_name)
        .input('user_id', sql.Int, user_id).query(`
          UPDATE customers
          SET rm_id = @rm_id, rm_display_name = @rm_name
          WHERE id = @user_id
        `);

      console.log(`Updated user_id ${user_id}`);
    }

    console.log('✅ All updates completed.');
    // await pool.close();
  } catch (err) {
    console.error('❌ Error during update:', err);
  }
}

/**
 * Reads customer RM update data from an Excel file.
 * @param {string} filePath - Path to the Excel file.
 * @returns {Promise<Array>} Array of row objects.
 */
async function getDataFromExcel(filePath) {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(filePath);
  const worksheet = workbook.getWorksheet(1);
  const data = [];

  function getCellValue(cell) {
    if (cell && typeof cell === 'object' && cell.result !== undefined) {
      return cell.result;
    }
    return cell && cell.value !== undefined ? cell.value : cell;
  }

  worksheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
    if (rowNumber === 1) return; // Skip header

    data.push({
      user_id: getCellValue(row.getCell(1)),
      user_name: getCellValue(row.getCell(2)),
      project: getCellValue(row.getCell(3)),
      new_rm_display_name: getCellValue(row.getCell(4)),
      is_verified: getCellValue(row.getCell(5)),
      old_rm_display_name: getCellValue(row.getCell(6)),
      old_rm_id: getCellValue(row.getCell(7)),
      new_rm_id: getCellValue(row.getCell(8)),
    });
  });

  return data;
}

/**
 * Updates customers and their leads with new RM info from Excel.
 * @param {string} excelPath - Path to the Excel file.
 */
async function updateCustomersAndLeadsFromExcel(excelPath) {
  const data = await getDataFromExcel(excelPath);
  if (!Array.isArray(data) || data.length === 0) {
    console.error('❌ No data found in Excel.');
    return;
  }

  const pool = await connectToDatabase();

  const skippedEntries = [];
  const notFoundCustomers = [];
  const errorEntries = [];
  const rmMismatchEntries = [];

  for (const entry of data) {
    // Ensure we extract the primitive value if it's a formula result
    const user_id =
      entry.user_id && typeof entry.user_id === 'object' && entry.user_id.result !== undefined
        ? entry.user_id.result
        : entry.user_id;
    const new_rm_display_name =
      entry.new_rm_display_name &&
      typeof entry.new_rm_display_name === 'object' &&
      entry.new_rm_display_name.result !== undefined
        ? entry.new_rm_display_name.result
        : entry.new_rm_display_name;
    const new_rm_id =
      entry.new_rm_id && typeof entry.new_rm_id === 'object' && entry.new_rm_id.result !== undefined
        ? entry.new_rm_id.result
        : entry.new_rm_id;
    const old_rm_display_name =
      entry.old_rm_display_name &&
      typeof entry.old_rm_display_name === 'object' &&
      entry.old_rm_display_name.result !== undefined
        ? entry.old_rm_display_name.result
        : entry.old_rm_display_name;
    const old_rm_id =
      entry.old_rm_id && typeof entry.old_rm_id === 'object' && entry.old_rm_id.result !== undefined
        ? entry.old_rm_id.result
        : entry.old_rm_id;

    // Validation
    if (!user_id || !new_rm_id || !new_rm_display_name) {
      skippedEntries.push(entry);
      continue;
    }

    try {
      // Check old rm_id before updating
      const checkResult = await pool
        .request()
        .input('user_id', sql.Int, user_id)
        .query(`SELECT rm_id FROM customers WHERE id = @user_id`);

      if (!checkResult.recordset || checkResult.recordset.length === 0) {
        notFoundCustomers.push(entry);
        continue;
      }

      const currentRmId = checkResult.recordset[0].rm_id;
      if (
        old_rm_id !== undefined &&
        old_rm_id !== null &&
        Number(currentRmId) !== Number(old_rm_id)
      ) {
        rmMismatchEntries.push({
          ...entry,
          db_rm_id: currentRmId,
        });
        continue;
      }

      // Update customer
      const customerResult = await pool
        .request()
        .input('user_id', sql.Int, user_id)
        .input('rm_id', sql.Int, new_rm_id)
        .input('rm_display_name', sql.NVarChar, new_rm_display_name).query(`
          UPDATE customers
          SET rm_id = @rm_id, rm_display_name = @rm_display_name
          WHERE id = @user_id
        `);

      if (customerResult.rowsAffected[0] === 0) {
        notFoundCustomers.push(entry);
      } else {
        console.log(`✅ Updated customer id ${user_id}`);
      }

      // Update leads for this customer
      const leadsResult = await pool
        .request()
        .input('user_id', sql.Int, user_id)
        .input('rm_id', sql.Int, new_rm_id)
        .input('rm_display_name', sql.NVarChar, new_rm_display_name).query(`
          UPDATE leads
          SET rm_id = @rm_id
          WHERE user_id = @user_id
        `);

      console.log(`✅ Updated ${leadsResult.rowsAffected[0]} leads for customer id ${user_id}`);
    } catch (err) {
      errorEntries.push({ entry, error: err.message || err });
    }
  }

  // Log summary at the end
  if (skippedEntries.length > 0) {
    console.warn('⚠️ Entries with missing required data:', skippedEntries);
  }
  if (notFoundCustomers.length > 0) {
    console.warn('⚠️ Customers not found in DB:', notFoundCustomers);
  }
  if (rmMismatchEntries.length > 0) {
    console.error('❌ RM ID mismatch (DB vs Excel):', rmMismatchEntries);
  }
  if (errorEntries.length > 0) {
    console.error('❌ Errors during update:', errorEntries);
  }
}

export { updateCustomers, getDataFromExcel, updateCustomersAndLeadsFromExcel };
