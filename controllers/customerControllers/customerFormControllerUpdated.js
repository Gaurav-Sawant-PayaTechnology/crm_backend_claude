const CustomerFormModel = require('../models/customerFormModel');

class CustomerFormController {
  async saveCustomerForm(req, res) {
    try {
      const formData = req.body;

      // Insert or verify survey questions first
      await CustomerFormModel.insertSurveyQuestions();

      // Save the customer form data
      const result = await CustomerFormModel.saveCustomerForm(formData);

      res.status(200).json(result);
    } catch (err) {
      console.error('Error saving form data:', err);
      res.status(500).json({ error: 'Failed to save form data' });
    }
  }

  async insertSurveyQuestions(req, res) {
    try {
      const result = await CustomerFormModel.insertSurveyQuestions();
      res.status(200).json(result);
    } catch (err) {
      console.error('Error inserting survey questions:', err);
      res.status(500).json({ error: 'Failed to insert survey questions' });
    }
  }
}

module.exports = new CustomerFormController();

// const { saveCustomerForm } = require('../models/customerFormModel');

// const saveCustomerFormHandler = async (req, res) => {
//   try {
//     const formData = req.body;

//     // Save the customer form data
//     const result = await saveCustomerForm(formData);

//     res.status(200).json(result);
//   } catch (err) {
//     console.error('Error saving form data:', err);
//     res.status(500).json({ error: 'Failed to save form data' });
//   }
// };

// module.exports = { saveCustomerFormHandler };

// const CustomerFormModel = require('../models/customerFormModel');
// const { sql, poolPromise } = require('../config/dbConfig');

// class CustomerFormController {
//   async saveCustomerForm(req, res) {
//     try {
//       const formData = req.body;
//       const result = await CustomerFormModel.saveCustomerForm(formData);
//       res.status(200).json(result);
//     } catch (err) {
//       console.error('Error saving form data:', err);
//       res.status(500).json({ error: 'Failed to save form data' });
//     }
//   }

//   async insertSurveyQuestions(req, res) {
//     try {
//       const pool = await poolPromise;

//       await pool.request().query(`
//         INSERT INTO survey_questions (question, questionType) VALUES
//         ('Any specific criteria that you looked for before taking a buying decision?', 'text'),
//         ('Which space of your home is used the most?', 'text'),
//         ('Why is that space used the most?', 'text'),
//         ('Which space of your society is used the most?', 'text'),
//         ('Why is that space used the most?', 'text'),
//         ('How often do you connect with your neighbours?', 'text'),
//         ('Which are the instances of differences between you and your neighbours?', 'text'),
//         ('How often do you use the amenities provided in society?', 'text'),
//         ('Which amenities are used most by you and your family?', 'text'),
//         ('What are the top 5 features of your home that you love?', 'text'),
//         ('Have you availed of any of our services?', 'text'),
//         ('How was your experience with these services?', 'text'),
//         ('Would you recommend VJ to your friends and family?', 'text'),
//         ('Why would you recommend VJ?', 'text'),
//         ('What makes you feel connected with VJ Parivaar?', 'text'),
//         ('Is there any area of work in which you feel VJ should improve?', 'text'),
//         ('Any other initiatives that you would like VJ to take up as a part of neighborhood development?', 'text'),
//         ('Any other thoughts you would like to share?', 'text');
//       `);

//       res.status(200).json({ message: 'Survey questions inserted successfully' });
//     } catch (err) {
//       console.error('Error inserting survey questions:', err);
//       res.status(500).json({ error: 'Failed to insert survey questions' });
//     }
//   }
// }

// module.exports = new CustomerFormController();
