import bcrypt from 'bcrypt';
import empgeneratejwt from '../../utils/generateJwt.js';
import connectToDatabase from '../../db/dbConfig.js';

export const employeeLogin = async (req, res) => {
  const { employee_id, password } = req.body;

  if (!employee_id || !password) {
    return res.status(400).json({ message: 'Employee ID and Password are required' });
  }

  try {
    let pool = await connectToDatabase();
    let result = await pool
      .request()
      .input('employee_id', employee_id)
      .query('SELECT * FROM employee_details WHERE employee_id = @employee_id');

    if (result.recordset.length === 0) {
      return res.status(404).json({ message: 'Invalid Employee ID' });
    }
    const user = result.recordset[0];

    // console.log('user info', user.is_approved);

    const isPasswordValid = await bcrypt.compare(password, user.password);
    if (!isPasswordValid) {
      return res.status(401).json({ message: 'Invalid Password' });
    }

    const token = empgeneratejwt(user.id, user.employee_id);
    return res.status(200).json({
      token,
      message: 'Login successful',
      data: {
        id: user.id,
        employee_id: user.employee_id,
        name: user?.first_name + ' ' + user?.last_name,
        email: user?.company_email_id,
        officeMobile: user.office_mobile_no?.replace(/'/g, ''),
        personalMobile: user.personal_mobile_no?.replace(/'/g, ''),
        is_approved: user.is_approved,
        role: 'employee',
        department: user.group_name,
      },
    });
  } catch (error) {
    console.error('Login error:', error);
    res.status(500).json({ message: 'Server error', error });
  }
};
