import bcrypt from 'bcrypt';
import sql from 'mssql';
import connectToDatabase from './db/dbConfig.js';
export default async function updateEmployeePasswords() {
  console.log('function is calling ------------------->');
  try {
    const pool = await connectToDatabase();

    const result = await pool.request().query(`
      SELECT employee_id, first_name, date_of_birth
      FROM employee_details  WHERE password IS NULL`);
    console.log('result ------>', result);

    for (const row of result.recordset) {
      const name = row.first_name || '';
      const namePart =
        name.length >= 4
          ? name[0]?.toUpperCase() + name.slice(1, 4)?.toLowerCase()
          : name[0]?.toUpperCase() + name.slice(1)?.toLowerCase();

      const dob = new Date(row.date_of_birth);
      const datePart = dob.toLocaleDateString('en-GB').split('/').join(''); // ddMMyyyy
      const plainPassword = namePart + datePart;
      const hashedPassword = await bcrypt.hash(plainPassword, 10);

      await pool
        .request()
        .input('password', sql.NVarChar, hashedPassword)
        .input('id', sql.NVarChar, row.employee_id).query(`
          UPDATE employee_details
          SET password = @password
          WHERE employee_id = @id
        `);

      console.log(`🔒 Password saved for--------> ${row.employee_id} → ${plainPassword}`);
    }

    console.log('✅ All employee passwords generated and saved.');
    // await pool.close();
  } catch (err) {
    console.error('❌ Error:', err);
  }
}

// updateEmployeePasswords();
