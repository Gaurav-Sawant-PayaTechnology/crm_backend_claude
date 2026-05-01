const { sql, poolPromise } = require('../config/dbConfig');

class CustomerFormModel {
  async saveCustomerForm(formData) {
    try {
      const pool = await poolPromise;

      // Define your survey questions and their corresponding SQL types
      const surveyQuestions = [
        { question: 'First Name', key: 'firstName', questionType: 'text' },
        { question: 'Middle Name', key: 'middleName', questionType: 'text' },
        { question: 'Last Name', key: 'lastName', questionType: 'text' },
        { question: 'Mobile Number', key: 'mobileNumber', questionType: 'text' },
        { question: 'Is WhatsApp Available?', key: 'whatsappAvailable', questionType: 'text' },
        { question: 'WhatsApp Number', key: 'whatsappNumber', questionType: 'text' },
        { question: 'Gender', key: 'gender', questionType: 'text' },
        { question: 'Occupation', key: 'occupation', questionType: 'text' },
        { question: 'Industry', key: 'industry', questionType: 'text' },
        { question: 'VJ Project Name', key: 'vjProjectName', questionType: 'text' },
        { question: 'Building Name', key: 'buildingName', questionType: 'text' },
        { question: 'Unit Number', key: 'unitNumber', questionType: 'text' },
        { question: 'Residing In Unit?', key: 'residingInUnit', questionType: 'text' },
        { question: 'Flat No.', key: 'flatNo', questionType: 'text' },
        { question: 'Floor', key: 'floor', questionType: 'text' },
        { question: 'Street Name', key: 'streetName', questionType: 'text' },
        { question: 'Area', key: 'area', questionType: 'text' },
        { question: 'City', key: 'city', questionType: 'text' },
        { question: 'State', key: 'state', questionType: 'text' },
        { question: 'Pin Code', key: 'pinCode', questionType: 'text' },
        { question: 'Birth Date', key: 'birthDate', questionType: 'date' },
        { question: 'Marital Status', key: 'maritalStatus', questionType: 'text' },
        { question: 'Spouse First Name', key: 'spouseFirstName', questionType: 'text' },
        { question: 'Spouse Middle Name', key: 'spouseMiddleName', questionType: 'text' },
        { question: 'Spouse Last Name', key: 'spouseLastName', questionType: 'text' },
        { question: 'Spouse Mobile', key: 'spouseMobile', questionType: 'text' },
        {
          question: 'Is Spouse WhatsApp Available?',
          key: 'spouseWhatsappAvailable',
          questionType: 'text',
        },
        { question: 'Spouse WhatsApp Number', key: 'spouseWhatsappNumber', questionType: 'text' },
        { question: 'Spouse DOB', key: 'spouseDOB', questionType: 'date' },
        { question: 'Spouse Occupation', key: 'spouseOccupation', questionType: 'text' },
        { question: 'Have Kids?', key: 'haveKids', questionType: 'text' },
        { question: 'Kid 1 First Name', key: 'kid1FirstName', questionType: 'text' },
        { question: 'Kid 1 Middle Name', key: 'kid1MiddleName', questionType: 'text' },
        { question: 'Kid 1 Last Name', key: 'kid1LastName', questionType: 'text' },
        { question: 'Kid 1 DOB', key: 'kid1DOB', questionType: 'date' },
        { question: 'Kid 1 School', key: 'kid1School', questionType: 'text' },
        { question: 'Kid 2 First Name', key: 'kid2FirstName', questionType: 'text' },
        { question: 'Kid 2 Middle Name', key: 'kid2MiddleName', questionType: 'text' },
        { question: 'Kid 2 Last Name', key: 'kid2LastName', questionType: 'text' },
        { question: 'Kid 2 DOB', key: 'kid2DOB', questionType: 'date' },
        { question: 'Kid 2 School', key: 'kid2School', questionType: 'text' },
        { question: 'Anniversary Date', key: 'anniversaryDate', questionType: 'date' },
        { question: 'Hometown', key: 'hometown', questionType: 'text' },
        { question: 'Visit Hometown?', key: 'visitHometown', questionType: 'text' },
        { question: 'Mother Tongue', key: 'motherTongue', questionType: 'text' },
        { question: 'Communication Language', key: 'communicationLanguage', questionType: 'text' },
        { question: 'Family Income', key: 'familyIncome', questionType: 'text' },
        { question: 'Have Pets?', key: 'havePets', questionType: 'text' },
        { question: 'Pet Type', key: 'petType', questionType: 'text' },
        { question: 'Pet Count', key: 'petCount', questionType: 'number' },
        { question: 'VJ Properties', key: 'vjProperties', questionType: 'number' },
        {
          question: 'Any specific criteria that you looked for before taking a buying decision?',
          key: 'chooseHomeReason',
          questionType: 'text',
        },
        {
          question: 'Which space of your home is used the most?',
          key: 'homeSpaceUsedMost',
          questionType: 'text',
        },
        { question: 'Why is that space used the most?', key: 'homeSpaceWhy', questionType: 'text' },
        {
          question: 'Which space of your society is used the most?',
          key: 'societySpaceUsedMost',
          questionType: 'text',
        },
        {
          question: 'Why is that space used the most?',
          key: 'societySpaceWhy',
          questionType: 'text',
        },
        {
          question: 'How often do you connect with your neighbours?',
          key: 'connectWithNeighbours',
          questionType: 'text',
        },
        {
          question: 'Which are the instances of differences between you and your neighbours?',
          key: 'neighbourDifferences',
          questionType: 'text',
        },
        {
          question: 'How often do you use the amenities provided in society?',
          key: 'useAmenities',
          questionType: 'text',
        },
        {
          question: 'Which amenities are used most by you and your family?',
          key: 'amenitiesUsedMost',
          questionType: 'text',
        },
        {
          question: 'What are the top 5 features of your home that you love?',
          key: 'top5HomeFeatures',
          questionType: 'text',
        },
        {
          question: 'Have you availed of any of our services?',
          key: 'availedServices',
          questionType: 'text',
        },
        {
          question: 'How was your experience with these services?',
          key: 'servicesExperience',
          questionType: 'text',
        },
        { question: 'Rate VJ Unit Plan', key: 'rateVJunitPlan', questionType: 'number' },
        { question: 'Rate VJ Locations', key: 'rateVJlocations', questionType: 'number' },
        {
          question: 'Rate VJ Project Amenities',
          key: 'rateVJprojectAmenities',
          questionType: 'number',
        },
        {
          question: 'Rate VJ Neighborhood Development',
          key: 'rateVJneighborhoodDevelopment',
          questionType: 'number',
        },
        {
          question: 'Rate VJ Brand Philosophy',
          key: 'rateVJbrandPhilosophy',
          questionType: 'number',
        },
        {
          question: 'Rate VJ Project Delivery',
          key: 'rateVJprojectDelivery',
          questionType: 'number',
        },
        {
          question: 'Rate VJ Quality Of Construction',
          key: 'rateVJqualityOfConstruction',
          questionType: 'number',
        },
        {
          question: 'Rate VJ Problem Solving',
          key: 'rateVJproblemSolving',
          questionType: 'number',
        },
        {
          question: 'Rate VJ Ease Of Home Buying',
          key: 'rateVJeaseOfHomeBuying',
          questionType: 'number',
        },
        {
          question: 'Rate VJ Engineering Expertise',
          key: 'rateVJengineeringExpertise',
          questionType: 'number',
        },
        {
          question: 'Rate VJ Handover Process',
          key: 'rateVJhandoverProcess',
          questionType: 'number',
        },
        {
          question: 'Rate VJ Community Connect Initiatives',
          key: 'rateVJcommunityConnectInitiatives',
          questionType: 'number',
        },
        { question: 'Rate VJ Services', key: 'rateVJservices', questionType: 'number' },
        { question: 'Rate VJ Staff', key: 'rateVJstaff', questionType: 'number' },
        {
          question: 'Would you recommend VJ to your friends and family?',
          key: 'recommendVJ',
          questionType: 'text',
        },
        { question: 'Why would you recommend VJ?', key: 'recommendVJReason', questionType: 'text' },
        {
          question: 'What makes you feel connected with VJ Parivaar?',
          key: 'connectedWithVJ',
          questionType: 'text',
        },
        {
          question: 'Is there any area of work in which you feel VJ should improve?',
          key: 'improveVJ',
          questionType: 'text',
        },
        {
          question:
            'Any other initiatives that you would like VJ to take up as a part of neighborhood development?',
          key: 'neighborhoodInitiatives',
          questionType: 'text',
        },
        {
          question: 'Any other thoughts you would like to share?',
          key: 'otherThoughts',
          questionType: 'text',
        },
      ];

      // Create the SQL request and dynamically add inputs
      const request = pool.request();

      // Dynamically add inputs based on survey questions
      surveyQuestions.forEach(({ key, questionType }) => {
        let value = formData[key] !== undefined ? formData[key] : null;

        // If the field is a date and the value is not a valid date, set it to null
        if (questionType === 'date') {
          if (!value || isNaN(new Date(value))) {
            value = null;
          }
        }

        const sqlType =
          questionType === 'number' ? sql.Int : questionType === 'date' ? sql.Date : sql.NVarChar;
        request.input(key, sqlType, value);
      });

      // Build the INSERT query dynamically
      const fields = surveyQuestions.map(({ key }) => key).join(', ');
      const values = surveyQuestions.map(({ key }) => `@${key}`).join(', ');

      // Insert user into customer_data table and get the new user_id
      const userInsertResult = await request.query(`
          INSERT INTO customer_data (${fields})
          OUTPUT INSERTED.id
          VALUES (${values});
      `);

      const newUserId = userInsertResult.recordset[0].id;
      // console.log('New User ID:', newUserId); // Log the new user_id

      // Insert or verify survey questions first
      await this.insertSurveyQuestions();

      // Proceed with inserting answers into survey_answers table
      for (let question of surveyQuestions) {
        const questionResult = await pool
          .request()
          .input('question', sql.NVarChar, question.question)
          .query('SELECT id FROM survey_questions WHERE question = @question');

        if (questionResult.recordset.length > 0) {
          const questionId = questionResult.recordset[0].id;
          const answer = formData[question.key] || null; // Ensure the value is retrieved correctly

          // console.log(`Saving entry - User ID: ${newUserId}, Question: ${question.question}, Answer: ${answer}`);

          await pool
            .request()
            .input('user_id', sql.Int, newUserId)
            .input('question_id', sql.Int, questionId)
            .input('answer', sql[question.questionType === 'number' ? 'Int' : 'NVarChar'], answer)
            .input('createdAt', sql.DateTime, new Date()) // Set current date and time for createdAt
            .query(`
              INSERT INTO survey_answers (user_id, question_id, answer, createdAt)
              VALUES (@user_id, @question_id, @answer, @createdAt);
            `);
        }
      }

      return { message: 'Form data saved successfully' };
    } catch (error) {
      console.error('Error saving form data:', error);
      throw new Error('An error occurred while saving the form data');
    }
  }

  async insertSurveyQuestions() {
    try {
      const pool = await poolPromise;

      const surveyQuestions = [
        { question: 'First Name', key: 'firstName', questionType: 'text' },
        { question: 'Middle Name', key: 'middleName', questionType: 'text' },
        { question: 'Last Name', key: 'lastName', questionType: 'text' },
        { question: 'Mobile Number', key: 'mobileNumber', questionType: 'text' },
        { question: 'Is WhatsApp Available?', key: 'whatsappAvailable', questionType: 'text' },
        { question: 'WhatsApp Number', key: 'whatsappNumber', questionType: 'text' },
        { question: 'Gender', key: 'gender', questionType: 'text' },
        { question: 'Occupation', key: 'occupation', questionType: 'text' },
        { question: 'Industry', key: 'industry', questionType: 'text' },
        { question: 'VJ Project Name', key: 'vjProjectName', questionType: 'text' },
        { question: 'Building Name', key: 'buildingName', questionType: 'text' },
        { question: 'Unit Number', key: 'unitNumber', questionType: 'text' },
        { question: 'Residing In Unit?', key: 'residingInUnit', questionType: 'text' },
        { question: 'Flat No.', key: 'flatNo', questionType: 'text' },
        { question: 'Floor', key: 'floor', questionType: 'text' },
        { question: 'Street Name', key: 'streetName', questionType: 'text' },
        { question: 'Area', key: 'area', questionType: 'text' },
        { question: 'City', key: 'city', questionType: 'text' },
        { question: 'State', key: 'state', questionType: 'text' },
        { question: 'Pin Code', key: 'pinCode', questionType: 'text' },
        { question: 'Birth Date', key: 'birthDate', questionType: 'date' },
        { question: 'Marital Status', key: 'maritalStatus', questionType: 'text' },
        { question: 'Spouse First Name', key: 'spouseFirstName', questionType: 'text' },
        { question: 'Spouse Middle Name', key: 'spouseMiddleName', questionType: 'text' },
        { question: 'Spouse Last Name', key: 'spouseLastName', questionType: 'text' },
        { question: 'Spouse Mobile', key: 'spouseMobile', questionType: 'text' },
        {
          question: 'Is Spouse WhatsApp Available?',
          key: 'spouseWhatsappAvailable',
          questionType: 'text',
        },
        { question: 'Spouse WhatsApp Number', key: 'spouseWhatsappNumber', questionType: 'text' },
        { question: 'Spouse DOB', key: 'spouseDOB', questionType: 'date' },
        { question: 'Spouse Occupation', key: 'spouseOccupation', questionType: 'text' },
        { question: 'Have Kids?', key: 'haveKids', questionType: 'text' },
        { question: 'Kid 1 First Name', key: 'kid1FirstName', questionType: 'text' },
        { question: 'Kid 1 Middle Name', key: 'kid1MiddleName', questionType: 'text' },
        { question: 'Kid 1 Last Name', key: 'kid1LastName', questionType: 'text' },
        { question: 'Kid 1 DOB', key: 'kid1DOB', questionType: 'date' },
        { question: 'Kid 1 School', key: 'kid1School', questionType: 'text' },
        { question: 'Kid 2 First Name', key: 'kid2FirstName', questionType: 'text' },
        { question: 'Kid 2 Middle Name', key: 'kid2MiddleName', questionType: 'text' },
        { question: 'Kid 2 Last Name', key: 'kid2LastName', questionType: 'text' },
        { question: 'Kid 2 DOB', key: 'kid2DOB', questionType: 'date' },
        { question: 'Kid 2 School', key: 'kid2School', questionType: 'text' },
        { question: 'Anniversary Date', key: 'anniversaryDate', questionType: 'date' },
        { question: 'Hometown', key: 'hometown', questionType: 'text' },
        { question: 'Visit Hometown?', key: 'visitHometown', questionType: 'text' },
        { question: 'Mother Tongue', key: 'motherTongue', questionType: 'text' },
        { question: 'Communication Language', key: 'communicationLanguage', questionType: 'text' },
        { question: 'Family Income', key: 'familyIncome', questionType: 'text' },
        { question: 'Have Pets?', key: 'havePets', questionType: 'text' },
        { question: 'Pet Type', key: 'petType', questionType: 'text' },
        { question: 'Pet Count', key: 'petCount', questionType: 'number' },
        { question: 'VJ Properties', key: 'vjProperties', questionType: 'number' },
        {
          question: 'Any specific criteria that you looked for before taking a buying decision?',
          key: 'chooseHomeReason',
          questionType: 'text',
        },
        {
          question: 'Which space of your home is used the most?',
          key: 'homeSpaceUsedMost',
          questionType: 'text',
        },
        { question: 'Why is that space used the most?', key: 'homeSpaceWhy', questionType: 'text' },
        {
          question: 'Which space of your society is used the most?',
          key: 'societySpaceUsedMost',
          questionType: 'text',
        },
        {
          question: 'Why is that space used the most?',
          key: 'societySpaceWhy',
          questionType: 'text',
        },
        {
          question: 'How often do you connect with your neighbours?',
          key: 'connectWithNeighbours',
          questionType: 'text',
        },
        {
          question: 'Which are the instances of differences between you and your neighbours?',
          key: 'neighbourDifferences',
          questionType: 'text',
        },
        {
          question: 'How often do you use the amenities provided in society?',
          key: 'useAmenities',
          questionType: 'text',
        },
        {
          question: 'Which amenities are used most by you and your family?',
          key: 'amenitiesUsedMost',
          questionType: 'text',
        },
        {
          question: 'What are the top 5 features of your home that you love?',
          key: 'top5HomeFeatures',
          questionType: 'text',
        },
        {
          question: 'Have you availed of any of our services?',
          key: 'availedServices',
          questionType: 'text',
        },
        {
          question: 'How was your experience with these services?',
          key: 'servicesExperience',
          questionType: 'text',
        },
        { question: 'Rate VJ Unit Plan', key: 'rateVJunitPlan', questionType: 'number' },
        { question: 'Rate VJ Locations', key: 'rateVJlocations', questionType: 'number' },
        {
          question: 'Rate VJ Project Amenities',
          key: 'rateVJprojectAmenities',
          questionType: 'number',
        },
        {
          question: 'Rate VJ Neighborhood Development',
          key: 'rateVJneighborhoodDevelopment',
          questionType: 'number',
        },
        {
          question: 'Rate VJ Brand Philosophy',
          key: 'rateVJbrandPhilosophy',
          questionType: 'number',
        },
        {
          question: 'Rate VJ Project Delivery',
          key: 'rateVJprojectDelivery',
          questionType: 'number',
        },
        {
          question: 'Rate VJ Quality Of Construction',
          key: 'rateVJqualityOfConstruction',
          questionType: 'number',
        },
        {
          question: 'Rate VJ Problem Solving',
          key: 'rateVJproblemSolving',
          questionType: 'number',
        },
        {
          question: 'Rate VJ Ease Of Home Buying',
          key: 'rateVJeaseOfHomeBuying',
          questionType: 'number',
        },
        {
          question: 'Rate VJ Engineering Expertise',
          key: 'rateVJengineeringExpertise',
          questionType: 'number',
        },
        {
          question: 'Rate VJ Handover Process',
          key: 'rateVJhandoverProcess',
          questionType: 'number',
        },
        {
          question: 'Rate VJ Community Connect Initiatives',
          key: 'rateVJcommunityConnectInitiatives',
          questionType: 'number',
        },
        { question: 'Rate VJ Services', key: 'rateVJservices', questionType: 'number' },
        { question: 'Rate VJ Staff', key: 'rateVJstaff', questionType: 'number' },
        {
          question: 'Would you recommend VJ to your friends and family?',
          key: 'recommendVJ',
          questionType: 'text',
        },
        { question: 'Why would you recommend VJ?', key: 'recommendVJReason', questionType: 'text' },
        {
          question: 'What makes you feel connected with VJ Parivaar?',
          key: 'connectedWithVJ',
          questionType: 'text',
        },
        {
          question: 'Is there any area of work in which you feel VJ should improve?',
          key: 'improveVJ',
          questionType: 'text',
        },
        {
          question:
            'Any other initiatives that you would like VJ to take up as a part of neighborhood development?',
          key: 'neighborhoodInitiatives',
          questionType: 'text',
        },
        {
          question: 'Any other thoughts you would like to share?',
          key: 'otherThoughts',
          questionType: 'text',
        },
      ];

      for (let question of surveyQuestions) {
        const existingQuestion = await pool
          .request()
          .input('question', sql.NVarChar, question.question)
          .query('SELECT id FROM survey_questions WHERE question = @question');

        if (existingQuestion.recordset.length === 0) {
          await pool
            .request()
            .input('question', sql.NVarChar, question.question)
            .input('questionType', sql.NVarChar, question.questionType).query(`
              INSERT INTO survey_questions (question, questionType)
              VALUES (@question, @questionType);
            `);
        }
      }

      return { message: 'Survey questions inserted/verified successfully' };
    } catch (error) {
      console.error('Error inserting survey questions:', error);
      throw new Error('An error occurred while inserting survey questions');
    }
  }
}

module.exports = new CustomerFormModel();

// const { sql, poolPromise } = require('../config/dbConfig');

// class CustomerFormModel {
//   async saveCustomerForm(formData) {
//     try {
//       const pool = await poolPromise;

//       // Insert or verify survey questions first
//       const getValue = (value) => (value === '' || value === undefined ? null : value);
//       const getIntValue = (value) => {
//         const intValue = value === '' || value === undefined ? null : parseInt(value, 10);
//         console.log(`Converted value for int input: ${intValue}`);  // Log converted values for debugging
//         return intValue;
//       };

//       console.log('Form data received:', formData);

//       // Insert user information into the customer_data table (if necessary)
//       const customerRequest = pool.request()
//       .input('firstName', sql.NVarChar, getValue(formData.firstName))
//       .input('middleName', sql.NVarChar, getValue(formData.middleName))
//       .input('lastName', sql.NVarChar, getValue(formData.lastName))
//       .input('mobileNumber', sql.NVarChar, getValue(formData.mobileNumber))
//       .input('whatsappAvailable', sql.NVarChar, getValue(formData.whatsappAvailable))
//       .input('whatsappNumber', sql.NVarChar, getValue(formData.whatsappNumber))
//       .input('gender', sql.NVarChar, getValue(formData.gender))
//       .input('occupation', sql.NVarChar, getValue(formData.occupation))
//       .input('industry', sql.NVarChar, getValue(formData.industry))
//       .input('vjProjectName', sql.NVarChar, getValue(formData.vjProjectName))
//       .input('buildingName', sql.NVarChar, getValue(formData.buildingName))
//       .input('unitNumber', sql.NVarChar, getValue(formData.unitNumber))
//       .input('residingInUnit', sql.NVarChar, getValue(formData.residingInUnit))
//       .input('flatNo', sql.NVarChar, getValue(formData.flatNo))
//       .input('floor', sql.NVarChar, getValue(formData.floor))
//       .input('streetName', sql.NVarChar, getValue(formData.streetName))
//       .input('area', sql.NVarChar, getValue(formData.area))
//       .input('city', sql.NVarChar, getValue(formData.city))
//       .input('state', sql.NVarChar, getValue(formData.state))
//       .input('pinCode', sql.NVarChar, getValue(formData.pinCode))
//       .input('birthDate', sql.Date, getValue(formData.birthDate))
//       .input('maritalStatus', sql.NVarChar, getValue(formData.maritalStatus))
//       .input('spouseFirstName', sql.NVarChar, getValue(formData.spouseFirstName))
//       .input('spouseMiddleName', sql.NVarChar, getValue(formData.spouseMiddleName))
//       .input('spouseLastName', sql.NVarChar, getValue(formData.spouseLastName))
//       .input('spouseMobile', sql.NVarChar, getValue(formData.spouseMobile))
//       .input('spouseWhatsappAvailable', sql.NVarChar, getValue(formData.spouseWhatsappAvailable))
//       .input('spouseWhatsappNumber', sql.NVarChar, getValue(formData.spouseWhatsappNumber))
//       .input('spouseDOB', sql.Date, getValue(formData.spouseDOB))
//       .input('spouseOccupation', sql.NVarChar, getValue(formData.spouseOccupation))
//       .input('haveKids', sql.NVarChar, getValue(formData.haveKids))
//       .input('kid1FirstName', sql.NVarChar, getValue(formData.kid1FirstName))
//       .input('kid1MiddleName', sql.NVarChar, getValue(formData.kid1MiddleName))
//       .input('kid1LastName', sql.NVarChar, getValue(formData.kid1LastName))
//       .input('kid1DOB', sql.Date, getValue(formData.kid1DOB))
//       .input('kid1School', sql.NVarChar, getValue(formData.kid1School))
//       .input('kid2FirstName', sql.NVarChar, getValue(formData.kid2FirstName))
//       .input('kid2MiddleName', sql.NVarChar, getValue(formData.kid2MiddleName))
//       .input('kid2LastName', sql.NVarChar, getValue(formData.kid2LastName))
//       .input('kid2DOB', sql.Date, getValue(formData.kid2DOB))
//       .input('kid2School', sql.NVarChar, getValue(formData.kid2School))
//       .input('anniversaryDate', sql.Date, getValue(formData.anniversaryDate))
//       .input('hometown', sql.NVarChar, getValue(formData.hometown))
//       .input('visitHometown', sql.NVarChar, getValue(formData.visitHometown))
//       .input('motherTongue', sql.NVarChar, getValue(formData.motherTongue))
//       .input('communicationLanguage', sql.NVarChar, getValue(formData.communicationLanguage))
//       .input('familyIncome', sql.NVarChar, getValue(formData.familyIncome))
//       .input('havePets', sql.NVarChar, getValue(formData.havePets))
//       .input('petType', sql.NVarChar, getValue(formData.petType))
//       .input('petCount', sql.Int, getIntValue(formData.petCount))
//       .input('vjProperties', sql.Int, getIntValue(formData.vjProperties))
//       .input('chooseHomeReason', sql.NVarChar, getValue(formData.chooseHomeReason))
//       .input('homeSpaceUsedMost', sql.NVarChar, getValue(formData.homeSpaceUsedMost))
//       .input('homeSpaceWhy', sql.NVarChar, getValue(formData.homeSpaceWhy))
//       .input('societySpaceUsedMost', sql.NVarChar, getValue(formData.societySpaceUsedMost))
//       .input('societySpaceWhy', sql.NVarChar, getValue(formData.societySpaceWhy))
//       .input('connectWithNeighbours', sql.NVarChar, getValue(formData.connectWithNeighbours))
//       .input('neighbourDifferences', sql.NVarChar, getValue(formData.neighbourDifferences))
//       .input('useAmenities', sql.NVarChar, getValue(formData.useAmenities))
//       .input('amenitiesUsedMost', sql.NVarChar, getValue(formData.amenitiesUsedMost))
//       .input('top5HomeFeatures', sql.NVarChar, getValue(formData.top5HomeFeatures))
//       .input('availedServices', sql.NVarChar, getValue(formData.availedServices))
//       .input('servicesExperience', sql.NVarChar, getValue(formData.servicesExperience))
//       .input('rateVJUnitPlan', sql.Int, getIntValue(formData.rateVJUnitPlan))  // Correct conversion for integer fields with logging
//       .input('rateVJLocations', sql.Int, getIntValue(formData.rateVJlocations))
//       .input('rateVJProjectAmenities', sql.Int, getIntValue(formData.rateVJprojectAmenities))
//       .input('rateVJNeighborhoodDevelopment', sql.Int, getIntValue(formData.rateVJneighborhoodDevelopment))
//       .input('rateVJBrandPhilosophy', sql.Int, getIntValue(formData.rateVJbrandPhilosophy))
//       .input('rateVJProjectDelivery', sql.Int, getIntValue(formData.rateVJprojectDelivery))
//       .input('rateVJQualityOfConstruction', sql.Int, getIntValue(formData.rateVJqualityOfConstruction))
//       .input('rateVJProblemSolving', sql.Int, getIntValue(formData.rateVJproblemSolving))
//       .input('rateVJEaseOfHomeBuying', sql.Int, getIntValue(formData.rateVJeaseOfHomeBuying))
//       .input('rateVJEngineeringExpertise', sql.Int, getIntValue(formData.rateVJengineeringExpertise))
//       .input('rateVJHandoverProcess', sql.Int, getIntValue(formData.rateVJhandoverProcess))
//       .input('rateVJCommunityConnectInitiatives', sql.Int, getIntValue(formData.rateVJcommunityConnectInitiatives))
//       .input('rateVJServices', sql.Int, getIntValue(formData.rateVJservices))
//       .input('rateVJStaff', sql.Int, getIntValue(formData.rateVJstaff))
//       .input('recommendVJ', sql.NVarChar, getValue(formData.recommendVJ))
//       .input('recommendVJReason', sql.NVarChar, getValue(formData.recommendVJReason))
//       .input('connectedWithVJ', sql.NVarChar, getValue(formData.connectedWithVJ))
//       .input('improveVJ', sql.NVarChar, getValue(formData.improveVJ))
//       .input('neighborhoodInitiatives', sql.NVarChar, getValue(formData.neighborhoodInitiatives))
//       .input('otherThoughts', sql.NVarChar, getValue(formData.otherThoughts))
//       const customerResult = await customerRequest.query(`
//           INSERT INTO customer_data (
//           firstName, middleName, lastName, mobileNumber, whatsappAvailable, whatsappNumber, gender, occupation, industry,
//           vjProjectName, buildingName, unitNumber, residingInUnit, flatNo, floor, streetName, area, city, state, pinCode,
//           birthDate, maritalStatus, spouseFirstName, spouseMiddleName, spouseLastName, spouseMobile, spouseWhatsappAvailable,
//           spouseWhatsappNumber, spouseDOB, spouseOccupation, haveKids, kid1FirstName, kid1MiddleName, kid1LastName, kid1DOB,
//           kid1School, kid2FirstName, kid2MiddleName, kid2LastName, kid2DOB, kid2School, anniversaryDate, hometown, visitHometown,
//           motherTongue, communicationLanguage, familyIncome, havePets, petType, petCount, vjProperties, chooseHomeReason,
//           homeSpaceUsedMost, homeSpaceWhy, societySpaceUsedMost, societySpaceWhy, connectWithNeighbours, neighbourDifferences,
//           useAmenities, amenitiesUsedMost, top5HomeFeatures, availedServices, servicesExperience, rateVJUnitPlan, rateVJLocations,
//           rateVJProjectAmenities, rateVJNeighborhoodDevelopment, rateVJBrandPhilosophy, rateVJProjectDelivery, rateVJQualityOfConstruction,
//           rateVJProblemSolving, rateVJEaseOfHomeBuying, rateVJEngineeringExpertise, rateVJHandoverProcess, rateVJCommunityConnectInitiatives,
//           rateVJServices, rateVJStaff, recommendVJ, recommendVJReason, connectedWithVJ, improveVJ, neighborhoodInitiatives, otherThoughts
//         ) OUTPUT INSERTED.id
//         VALUES (
//           @firstName, @middleName, @lastName, @mobileNumber, @whatsappAvailable, @whatsappNumber, @gender, @occupation, @industry,
//           @vjProjectName, @buildingName, @unitNumber, @residingInUnit, @flatNo, @floor, @streetName, @area, @city, @state, @pinCode,
//           @birthDate, @maritalStatus, @spouseFirstName, @spouseMiddleName, @spouseLastName, @spouseMobile, @spouseWhatsappAvailable,
//           @spouseWhatsappNumber, @spouseDOB, @spouseOccupation, @haveKids, @kid1FirstName, @kid1MiddleName, @kid1LastName, @kid1DOB,
//           @kid1School, @kid2FirstName, @kid2MiddleName, @kid2LastName, @kid2DOB, @kid2School, @anniversaryDate, @hometown, @visitHometown,
//           @motherTongue, @communicationLanguage, @familyIncome, @havePets, @petType, @petCount, @vjProperties, @chooseHomeReason,
//           @homeSpaceUsedMost, @homeSpaceWhy, @societySpaceUsedMost, @societySpaceWhy, @connectWithNeighbours, @neighbourDifferences,
//           @useAmenities, @amenitiesUsedMost, @top5HomeFeatures, @availedServices, @servicesExperience, @rateVJUnitPlan, @rateVJLocations,
//           @rateVJProjectAmenities, @rateVJNeighborhoodDevelopment, @rateVJBrandPhilosophy, @rateVJProjectDelivery, @rateVJQualityOfConstruction,
//           @rateVJProblemSolving, @rateVJEaseOfHomeBuying, @rateVJEngineeringExpertise, @rateVJHandoverProcess, @rateVJCommunityConnectInitiatives,
//           @rateVJServices, @rateVJStaff, @recommendVJ, @recommendVJReason, @connectedWithVJ, @improveVJ, @neighborhoodInitiatives, @otherThoughts
//         );
//       `);

//         if (!customerResult.recordset || customerResult.recordset.length === 0) {
//           throw new Error('Failed to insert customer data.');
//         }

//       const userId = customerResult.recordset[0].id;

//       // Store answers in the survey_answers table
//       const surveyQuestions = [
//         { question: 'First Name', key: 'firstName', questionType: 'text' },
//         { question: 'Middle Name', key: 'middleName', questionType: 'text' },
//         { question: 'Last Name', key: 'lastName', questionType: 'text' },
//         { question: 'Mobile Number', key: 'mobileNumber', questionType: 'text' },
//         { question: 'Is WhatsApp Available?', key: 'whatsappAvailable', questionType: 'text' },
//         { question: 'WhatsApp Number', key: 'whatsappNumber', questionType: 'text' },
//         { question: 'Gender', key: 'gender', questionType: 'text' },
//         { question: 'Occupation', key: 'occupation', questionType: 'text' },
//         { question: 'Industry', key: 'industry', questionType: 'text' },
//         { question: 'VJ Project Name', key: 'vjProjectName', questionType: 'text' },
//         { question: 'Building Name', key: 'buildingName', questionType: 'text' },
//         { question: 'Unit Number', key: 'unitNumber', questionType: 'text' },
//         { question: 'Residing In Unit?', key: 'residingInUnit', questionType: 'text' },
//         { question: 'Flat No.', key: 'flatNo', questionType: 'text' },
//         { question: 'Floor', key: 'floor', questionType: 'text' },
//         { question: 'Street Name', key: 'streetName', questionType: 'text' },
//         { question: 'Area', key: 'area', questionType: 'text' },
//         { question: 'City', key: 'city', questionType: 'text' },
//         { question: 'State', key: 'state', questionType: 'text' },
//         { question: 'Pin Code', key: 'pinCode', questionType: 'text' },
//         { question: 'Birth Date', key: 'birthDate', questionType: 'date' },
//         { question: 'Marital Status', key: 'maritalStatus', questionType: 'text' },
//         { question: 'Spouse First Name', key: 'spouseFirstName', questionType: 'text' },
//         { question: 'Spouse Middle Name', key: 'spouseMiddleName', questionType: 'text' },
//         { question: 'Spouse Last Name', key: 'spouseLastName', questionType: 'text' },
//         { question: 'Spouse Mobile', key: 'spouseMobile', questionType: 'text' },
//         { question: 'Is Spouse WhatsApp Available?', key: 'spouseWhatsappAvailable', questionType: 'text' },
//         { question: 'Spouse WhatsApp Number', key: 'spouseWhatsappNumber', questionType: 'text' },
//         { question: 'Spouse DOB', key: 'spouseDOB', questionType: 'date' },
//         { question: 'Spouse Occupation', key: 'spouseOccupation', questionType: 'text' },
//         { question: 'Have Kids?', key: 'haveKids', questionType: 'text' },
//         { question: 'Kid 1 First Name', key: 'kid1FirstName', questionType: 'text' },
//         { question: 'Kid 1 Middle Name', key: 'kid1MiddleName', questionType: 'text' },
//         { question: 'Kid 1 Last Name', key: 'kid1LastName', questionType: 'text' },
//         { question: 'Kid 1 DOB', key: 'kid1DOB', questionType: 'date' },
//         { question: 'Kid 1 School', key: 'kid1School', questionType: 'text' },
//         { question: 'Kid 2 First Name', key: 'kid2FirstName', questionType: 'text' },
//         { question: 'Kid 2 Middle Name', key: 'kid2MiddleName', questionType: 'text' },
//         { question: 'Kid 2 Last Name', key: 'kid2LastName', questionType: 'text' },
//         { question: 'Kid 2 DOB', key: 'kid2DOB', questionType: 'date' },
//         { question: 'Kid 2 School', key: 'kid2School', questionType: 'text' },
//         { question: 'Anniversary Date', key: 'anniversaryDate', questionType: 'date' },
//         { question: 'Hometown', key: 'hometown', questionType: 'text' },
//         { question: 'Visit Hometown?', key: 'visitHometown', questionType: 'text' },
//         { question: 'Mother Tongue', key: 'motherTongue', questionType: 'text' },
//         { question: 'Communication Language', key: 'communicationLanguage', questionType: 'text' },
//         { question: 'Family Income', key: 'familyIncome', questionType: 'text' },
//         { question: 'Have Pets?', key: 'havePets', questionType: 'text' },
//         { question: 'Pet Type', key: 'petType', questionType: 'text' },
//         { question: 'Pet Count', key: 'petCount', questionType: 'number' },
//         { question: 'VJ Properties', key: 'vjProperties', questionType: 'number' },
//         { question: 'Any specific criteria that you looked for before taking a buying decision?', key: 'chooseHomeReason', questionType: 'text' },
//         { question: 'Which space of your home is used the most?', key: 'homeSpaceUsedMost', questionType: 'text' },
//         { question: 'Why is that space used the most?', key: 'homeSpaceWhy', questionType: 'text' },
//         { question: 'Which space of your society is used the most?', key: 'societySpaceUsedMost', questionType: 'text' },
//         { question: 'Why is that space used the most?', key: 'societySpaceWhy', questionType: 'text' },
//         { question: 'How often do you connect with your neighbours?', key: 'connectWithNeighbours', questionType: 'text' },
//         { question: 'Which are the instances of differences between you and your neighbours?', key: 'neighbourDifferences', questionType: 'text' },
//         { question: 'How often do you use the amenities provided in society?', key: 'useAmenities', questionType: 'text' },
//         { question: 'Which amenities are used most by you and your family?', key: 'amenitiesUsedMost', questionType: 'text' },
//         { question: 'What are the top 5 features of your home that you love?', key: 'top5HomeFeatures', questionType: 'text' },
//         { question: 'Have you availed of any of our services?', key: 'availedServices', questionType: 'text' },
//         { question: 'How was your experience with these services?', key: 'servicesExperience', questionType: 'text' },
//         { question: 'Rate VJ Unit Plan', key: 'rateVJUnitPlan', questionType: 'number' },
//         { question: 'Rate VJ Locations', key: 'rateVJLocations', questionType: 'number' },
//         { question: 'Rate VJ Project Amenities', key: 'rateVJProjectAmenities', questionType: 'number' },
//         { question: 'Rate VJ Neighborhood Development', key: 'rateVJNeighborhoodDevelopment', questionType: 'number' },
//         { question: 'Rate VJ Brand Philosophy', key: 'rateVJBrandPhilosophy', questionType: 'number' },
//         { question: 'Rate VJ Project Delivery', key: 'rateVJProjectDelivery', questionType: 'number' },
//         { question: 'Rate VJ Quality Of Construction', key: 'rateVJQualityOfConstruction', questionType: 'number' },
//         { question: 'Rate VJ Problem Solving', key: 'rateVJProblemSolving', questionType: 'number' },
//         { question: 'Rate VJ Ease Of Home Buying', key: 'rateVJEaseOfHomeBuying', questionType: 'number' },
//         { question: 'Rate VJ Engineering Expertise', key: 'rateVJEngineeringExpertise', questionType: 'number' },
//         { question: 'Rate VJ Handover Process', key: 'rateVJHandoverProcess', questionType: 'number' },
//         { question: 'Rate VJ Community Connect Initiatives', key: 'rateVJCommunityConnectInitiatives', questionType: 'number' },
//         { question: 'Rate VJ Services', key: 'rateVJServices', questionType: 'number' },
//         { question: 'Rate VJ Staff', key: 'rateVJStaff', questionType: 'number' },
//         { question: 'Would you recommend VJ to your friends and family?', key: 'recommendVJ', questionType: 'text' },
//         { question: 'Why would you recommend VJ?', key: 'recommendVJReason', questionType: 'text' },
//         { question: 'What makes you feel connected with VJ Parivaar?', key: 'connectedWithVJ', questionType: 'text' },
//         { question: 'Is there any area of work in which you feel VJ should improve?', key: 'improveVJ', questionType: 'text' },
//         { question: 'Any other initiatives that you would like VJ to take up as a part of neighborhood development?', key: 'neighborhoodInitiatives', questionType: 'text' },
//         { question: 'Any other thoughts you would like to share?', key: 'otherThoughts', questionType: 'text' }
//       ];

//       for (let question of surveyQuestions) {
//         const questionResult = await pool.request()
//           .input('question', sql.NVarChar, question.question)
//           .query('SELECT id FROM survey_questions WHERE question = @question');

//         if (questionResult.recordset.length > 0) {
//           const questionId = questionResult.recordset[0].id;

//           // Convert answer to string for database
//           const answer = getValue(formData[question.key]);
//           const answerAsString = answer !== null ? String(answer) : null;

//           console.log(`Saving answer for question '${question.question}' with value: ${answerAsString}`);

//           // Insert the answer into the survey_answers table
//           await pool.request()
//             .input('user_id', sql.Int, userId)
//             .input('question_id', sql.Int, questionId)
//             .input('answer', sql.NVarChar, answerAsString)
//             .input('createdAt', sql.DateTime, new Date())  // Set current date and time for createdAt
//             .query(`
//               INSERT INTO survey_answers (user_id, question_id, answer, createdAt)
//               VALUES (@user_id, @question_id, @answer, @createdAt);
//             `);
//         }
//       }

//       return { message: 'Form data saved successfully' };
//     } catch (error) {
//       console.error('Error saving form data:', error);
//       throw new Error('An error occurred while saving the form data');
//     }
//   }

//   async insertSurveyQuestions() {
//     try {
//       const pool = await poolPromise;

//       const surveyQuestions = [
//         { question: 'First Name', key: 'firstName', questionType: 'text' },
//         { question: 'Middle Name', key: 'middleName', questionType: 'text' },
//         { question: 'Last Name', key: 'lastName', questionType: 'text' },
//         { question: 'Mobile Number', key: 'mobileNumber', questionType: 'text' },
//         { question: 'Is WhatsApp Available?', key: 'whatsappAvailable', questionType: 'text' },
//         { question: 'WhatsApp Number', key: 'whatsappNumber', questionType: 'text' },
//         { question: 'Gender', key: 'gender', questionType: 'text' },
//         { question: 'Occupation', key: 'occupation', questionType: 'text' },
//         { question: 'Industry', key: 'industry', questionType: 'text' },
//         { question: 'VJ Project Name', key: 'vjProjectName', questionType: 'text' },
//         { question: 'Building Name', key: 'buildingName', questionType: 'text' },
//         { question: 'Unit Number', key: 'unitNumber', questionType: 'text' },
//         { question: 'Residing In Unit?', key: 'residingInUnit', questionType: 'text' },
//         { question: 'Flat No.', key: 'flatNo', questionType: 'text' },
//         { question: 'Floor', key: 'floor', questionType: 'text' },
//         { question: 'Street Name', key: 'streetName', questionType: 'text' },
//         { question: 'Area', key: 'area', questionType: 'text' },
//         { question: 'City', key: 'city', questionType: 'text' },
//         { question: 'State', key: 'state', questionType: 'text' },
//         { question: 'Pin Code', key: 'pinCode', questionType: 'text' },
//         { question: 'Birth Date', key: 'birthDate', questionType: 'date' },
//         { question: 'Marital Status', key: 'maritalStatus', questionType: 'text' },
//         { question: 'Spouse First Name', key: 'spouseFirstName', questionType: 'text' },
//         { question: 'Spouse Middle Name', key: 'spouseMiddleName', questionType: 'text' },
//         { question: 'Spouse Last Name', key: 'spouseLastName', questionType: 'text' },
//         { question: 'Spouse Mobile', key: 'spouseMobile', questionType: 'text' },
//         { question: 'Is Spouse WhatsApp Available?', key: 'spouseWhatsappAvailable', questionType: 'text' },
//         { question: 'Spouse WhatsApp Number', key: 'spouseWhatsappNumber', questionType: 'text' },
//         { question: 'Spouse DOB', key: 'spouseDOB', questionType: 'date' },
//         { question: 'Spouse Occupation', key: 'spouseOccupation', questionType: 'text' },
//         { question: 'Have Kids?', key: 'haveKids', questionType: 'text' },
//         { question: 'Kid 1 First Name', key: 'kid1FirstName', questionType: 'text' },
//         { question: 'Kid 1 Middle Name', key: 'kid1MiddleName', questionType: 'text' },
//         { question: 'Kid 1 Last Name', key: 'kid1LastName', questionType: 'text' },
//         { question: 'Kid 1 DOB', key: 'kid1DOB', questionType: 'date' },
//         { question: 'Kid 1 School', key: 'kid1School', questionType: 'text' },
//         { question: 'Kid 2 First Name', key: 'kid2FirstName', questionType: 'text' },
//         { question: 'Kid 2 Middle Name', key: 'kid2MiddleName', questionType: 'text' },
//         { question: 'Kid 2 Last Name', key: 'kid2LastName', questionType: 'text' },
//         { question: 'Kid 2 DOB', key: 'kid2DOB', questionType: 'date' },
//         { question: 'Kid 2 School', key: 'kid2School', questionType: 'text' },
//         { question: 'Anniversary Date', key: 'anniversaryDate', questionType: 'date' },
//         { question: 'Hometown', key: 'hometown', questionType: 'text' },
//         { question: 'Visit Hometown?', key: 'visitHometown', questionType: 'text' },
//         { question: 'Mother Tongue', key: 'motherTongue', questionType: 'text' },
//         { question: 'Communication Language', key: 'communicationLanguage', questionType: 'text' },
//         { question: 'Family Income', key: 'familyIncome', questionType: 'text' },
//         { question: 'Have Pets?', key: 'havePets', questionType: 'text' },
//         { question: 'Pet Type', key: 'petType', questionType: 'text' },
//         { question: 'Pet Count', key: 'petCount', questionType: 'number' },
//         { question: 'VJ Properties', key: 'vjProperties', questionType: 'number' },
//         { question: 'Any specific criteria that you looked for before taking a buying decision?', key: 'chooseHomeReason', questionType: 'text' },
//         { question: 'Which space of your home is used the most?', key: 'homeSpaceUsedMost', questionType: 'text' },
//         { question: 'Why is that space used the most?', key: 'homeSpaceWhy', questionType: 'text' },
//         { question: 'Which space of your society is used the most?', key: 'societySpaceUsedMost', questionType: 'text' },
//         { question: 'Why is that space used the most?', key: 'societySpaceWhy', questionType: 'text' },
//         { question: 'How often do you connect with your neighbours?', key: 'connectWithNeighbours', questionType: 'text' },
//         { question: 'Which are the instances of differences between you and your neighbours?', key: 'neighbourDifferences', questionType: 'text' },
//         { question: 'How often do you use the amenities provided in society?', key: 'useAmenities', questionType: 'text' },
//         { question: 'Which amenities are used most by you and your family?', key: 'amenitiesUsedMost', questionType: 'text' },
//         { question: 'What are the top 5 features of your home that you love?', key: 'top5HomeFeatures', questionType: 'text' },
//         { question: 'Have you availed of any of our services?', key: 'availedServices', questionType: 'text' },
//         { question: 'How was your experience with these services?', key: 'servicesExperience', questionType: 'text' },
//         { question: 'Rate VJ Unit Plan', key: 'rateVJUnitPlan', questionType: 'number' },
//         { question: 'Rate VJ Locations', key: 'rateVJLocations', questionType: 'number' },
//         { question: 'Rate VJ Project Amenities', key: 'rateVJProjectAmenities', questionType: 'number' },
//         { question: 'Rate VJ Neighborhood Development', key: 'rateVJNeighborhoodDevelopment', questionType: 'number' },
//         { question: 'Rate VJ Brand Philosophy', key: 'rateVJBrandPhilosophy', questionType: 'number' },
//         { question: 'Rate VJ Project Delivery', key: 'rateVJProjectDelivery', questionType: 'number' },
//         { question: 'Rate VJ Quality Of Construction', key: 'rateVJQualityOfConstruction', questionType: 'number' },
//         { question: 'Rate VJ Problem Solving', key: 'rateVJProblemSolving', questionType: 'number' },
//         { question: 'Rate VJ Ease Of Home Buying', key: 'rateVJEaseOfHomeBuying', questionType: 'number' },
//         { question: 'Rate VJ Engineering Expertise', key: 'rateVJEngineeringExpertise', questionType: 'number' },
//         { question: 'Rate VJ Handover Process', key: 'rateVJHandoverProcess', questionType: 'number' },
//         { question: 'Rate VJ Community Connect Initiatives', key: 'rateVJCommunityConnectInitiatives', questionType: 'number' },
//         { question: 'Rate VJ Services', key: 'rateVJServices', questionType: 'number' },
//         { question: 'Rate VJ Staff', key: 'rateVJStaff', questionType: 'number' },
//         { question: 'Would you recommend VJ to your friends and family?', key: 'recommendVJ', questionType: 'text' },
//         { question: 'Why would you recommend VJ?', key: 'recommendVJReason', questionType: 'text' },
//         { question: 'What makes you feel connected with VJ Parivaar?', key: 'connectedWithVJ', questionType: 'text' },
//         { question: 'Is there any area of work in which you feel VJ should improve?', key: 'improveVJ', questionType: 'text' },
//         { question: 'Any other initiatives that you would like VJ to take up as a part of neighborhood development?', key: 'neighborhoodInitiatives', questionType: 'text' },
//         { question: 'Any other thoughts you would like to share?', key: 'otherThoughts', questionType: 'text' }
//       ];

//       for (let question of surveyQuestions) {
//         // Check if the question already exists in the survey_questions table
//         const existingQuestion = await pool.request()
//           .input('question', sql.NVarChar, question.question)
//           .query('SELECT id FROM survey_questions WHERE question = @question');

//         if (existingQuestion.recordset.length === 0) {
//           // Insert the question if it doesn't already exist
//           await pool.request()
//             .input('question', sql.NVarChar, question.question)
//             .input('questionType', sql.NVarChar, question.questionType)
//             .query(`
//               INSERT INTO survey_questions (question, questionType)
//               VALUES (@question, @questionType);
//             `);
//         }
//       }

//       return { message: 'Survey questions inserted/verified successfully' };
//     } catch (error) {
//       console.error('Error inserting survey questions:', error);
//       throw new Error('An error occurred while inserting survey questions');
//     }
//   }
// }

// module.exports = new CustomerFormModel();

// const { sql, poolPromise } = require('../config/dbConfig');

// // Function to insert or verify survey answers
// const insertSurveyAnswers = async (userId, formData) => {
//   try {
//     const pool = await poolPromise;

//     // Fetch all questions from the survey_questions table
//     const questionsResult = await pool.request()
//       .query('SELECT id, question, questionType FROM survey_questions');

//     const surveyQuestions = questionsResult.recordset;

//     for (let question of surveyQuestions) {
//       const answer = formData[question.question]; // Get the answer using the question as the key

//       // Insert the answer into the survey_answers table
//       await pool.request()
//         .input('user_id', sql.Int, userId)
//         .input('question_id', sql.Int, question.id)
//         .input('answer', sql.NVarChar, answer) // Adjust the type as needed based on questionType
//         .query(`
//           INSERT INTO survey_answers (user_id, question_id, answer)
//           VALUES (@user_id, @question_id, @answer);
//         `);
//     }
//   } catch (error) {
//     console.error('Error inserting survey answers:', error);
//     throw new Error('An error occurred while inserting survey answers');
//   }
// };

// // Function to save customer form data
// const saveCustomerForm = async (formData) => {
//   try {
//     const pool = await poolPromise;

//     // Insert user information into the customer_data table (if necessary)
//     const customerResult = await pool.request()
//       // Add all the .input() methods here as in your original code
//       .input('firstName', sql.NVarChar, formData.firstName)
//       .input('middleName', sql.NVarChar, formData.middleName)
//       .input('lastName', sql.NVarChar, formData.lastName)
//       .input('mobileNumber', sql.NVarChar, formData.mobileNumber)
//       .input('whatsappAvailable', sql.NVarChar, formData.whatsappAvailable)
//       .input('whatsappNumber', sql.NVarChar, formData.whatsappNumber)
//       .input('gender', sql.NVarChar, formData.gender)
//       .input('occupation', sql.NVarChar, formData.occupation)
//       .input('industry', sql.NVarChar, formData.industry)
//       .input('vjProjectName', sql.NVarChar, formData.vjProjectName)
//       .input('buildingName', sql.NVarChar, formData.buildingName)
//       .input('unitNumber', sql.NVarChar, formData.unitNumber)
//       .input('residingInUnit', sql.NVarChar, formData.residingInUnit)
//       .input('flatNo', sql.NVarChar, formData.flatNo)
//       .input('floor', sql.NVarChar, formData.floor)
//       .input('streetName', sql.NVarChar, formData.streetName)
//       .input('area', sql.NVarChar, formData.area)
//       .input('city', sql.NVarChar, formData.city)
//       .input('state', sql.NVarChar, formData.state)
//       .input('pinCode', sql.NVarChar, formData.pinCode)
//       .input('birthDate', sql.Date, formData.birthDate)
//       .input('maritalStatus', sql.NVarChar, formData.maritalStatus)
//       .input('spouseFirstName', sql.NVarChar, formData.spouseFirstName)
//       .input('spouseMiddleName', sql.NVarChar, formData.spouseMiddleName)
//       .input('spouseLastName', sql.NVarChar, formData.spouseLastName)
//       .input('spouseMobile', sql.NVarChar, formData.spouseMobile)
//       .input('spouseWhatsappAvailable', sql.NVarChar, formData.spouseWhatsappAvailable)
//       .input('spouseWhatsappNumber', sql.NVarChar, formData.spouseWhatsappNumber)
//       .input('spouseDOB', sql.Date, formData.spouseDOB)
//       .input('spouseOccupation', sql.NVarChar, formData.spouseOccupation)
//       .input('haveKids', sql.NVarChar, formData.haveKids)
//       .input('kid1FirstName', sql.NVarChar, formData.kid1FirstName)
//       .input('kid1MiddleName', sql.NVarChar, formData.kid1MiddleName)
//       .input('kid1LastName', sql.NVarChar, formData.kid1LastName)
//       .input('kid1DOB', sql.Date, formData.kid1DOB)
//       .input('kid1School', sql.NVarChar, formData.kid1School)
//       .input('kid2FirstName', sql.NVarChar, formData.kid2FirstName)
//       .input('kid2MiddleName', sql.NVarChar, formData.kid2MiddleName)
//       .input('kid2LastName', sql.NVarChar, formData.kid2LastName)
//       .input('kid2DOB', sql.Date, formData.kid2DOB)
//       .input('kid2School', sql.NVarChar, formData.kid2School)
//       .input('anniversaryDate', sql.Date, formData.anniversaryDate)
//       .input('hometown', sql.NVarChar, formData.hometown)
//       .input('visitHometown', sql.NVarChar, formData.visitHometown)
//       .input('motherTongue', sql.NVarChar, formData.motherTongue)
//       .input('communicationLanguage', sql.NVarChar, formData.communicationLanguage)
//       .input('familyIncome', sql.NVarChar, formData.familyIncome)
//       .input('havePets', sql.NVarChar, formData.havePets)
//       .input('petType', sql.NVarChar, formData.petType)
//       .input('petCount', sql.Int, formData.petCount)
//       .input('vjProperties', sql.Int, formData.vjProperties)
//       .input('chooseHomeReason', sql.NVarChar, formData.chooseHomeReason)
//       .input('homeSpaceUsedMost', sql.NVarChar, formData.homeSpaceUsedMost)
//       .input('homeSpaceWhy', sql.NVarChar, formData.homeSpaceWhy)
//       .input('societySpaceUsedMost', sql.NVarChar, formData.societySpaceUsedMost)
//       .input('societySpaceWhy', sql.NVarChar, formData.societySpaceWhy)
//       .input('connectWithNeighbours', sql.NVarChar, formData.connectWithNeighbours)
//       .input('neighbourDifferences', sql.NVarChar, formData.neighbourDifferences)
//       .input('useAmenities', sql.NVarChar, formData.useAmenities)
//       .input('amenitiesUsedMost', sql.NVarChar, formData.amenitiesUsedMost)
//       .input('top5HomeFeatures', sql.NVarChar, formData.top5HomeFeatures)
//       .input('availedServices', sql.NVarChar, formData.availedServices)
//       .input('servicesExperience', sql.NVarChar, formData.servicesExperience)
//       .input('rateVJUnitPlan', sql.Int, formData.rateVJUnitPlan)
//       .input('rateVJLocations',sql.Int, formData.rateVJLocations)
//       .input('rateVJProjectAmenities', sql.Int, formData.rateVJProjectAmenities)
//       .input('rateVJNeighborhoodDevelopment',sql.Int,  formData.rateVJNeighborhoodDevelopment)
//       .input('rateVJBrandPhilosophy',sql.Int,  formData.rateVJBrandPhilosophy)
//       .input('rateVJProjectDelivery',sql.Int,  formData.rateVJProjectDelivery)
//       .input('rateVJQualityOfConstruction',sql.Int,  formData.rateVJQualityOfConstruction)
//       .input('rateVJProblemSolving',sql.Int, formData.rateVJProblemSolving)
//       .input('rateVJEaseOfHomeBuying', sql.Int, formData.rateVJEaseOfHomeBuying)
//       .input('rateVJEngineeringExpertise', sql.Int, formData.rateVJEngineeringExpertise)
//       .input('rateVJHandoverProcess',sql.Int,  formData.rateVJHandoverProcess)
//       .input('rateVJCommunityConnectInitiatives',sql.Int, formData.rateVJCommunityConnectInitiatives)
//       .input('rateVJServices', sql.Int, formData.rateVJServices)
//       .input('rateVJStaff',sql.Int,  formData.rateVJStaff)
//       .input('recommendVJ', sql.NVarChar, formData.recommendVJ)
//       .input('recommendVJReason', sql.NVarChar, formData.recommendVJReason)
//       .input('connectedWithVJ', sql.NVarChar, formData.connectedWithVJ)
//       .input('improveVJ', sql.NVarChar, formData.improveVJ)
//       .input('neighborhoodInitiatives', sql.NVarChar, formData.neighborhoodInitiatives)
//       .input('otherThoughts', sql.NVarChar, formData.otherThoughts)
//       .query(`
//         INSERT INTO customer_data (
//           firstName, middleName, lastName, mobileNumber, whatsappAvailable, whatsappNumber, gender, occupation, industry,
//           vjProjectName, buildingName, unitNumber, residingInUnit, flatNo, floor, streetName, area, city, state, pinCode,
//           birthDate, maritalStatus, spouseFirstName, spouseMiddleName, spouseLastName, spouseMobile, spouseWhatsappAvailable,
//           spouseWhatsappNumber, spouseDOB, spouseOccupation, haveKids, kid1FirstName, kid1MiddleName, kid1LastName, kid1DOB,
//           kid1School, kid2FirstName, kid2MiddleName, kid2LastName, kid2DOB, kid2School, anniversaryDate, hometown, visitHometown,
//           motherTongue, communicationLanguage, familyIncome, havePets, petType, petCount, vjProperties, chooseHomeReason,
//           homeSpaceUsedMost, homeSpaceWhy, societySpaceUsedMost, societySpaceWhy, connectWithNeighbours, neighbourDifferences,
//           useAmenities, amenitiesUsedMost, top5HomeFeatures, availedServices, servicesExperience, rateVJUnitPlan, rateVJLocations,
//           rateVJProjectAmenities, rateVJNeighborhoodDevelopment, rateVJBrandPhilosophy, rateVJProjectDelivery, rateVJQualityOfConstruction,
//           rateVJProblemSolving, rateVJEaseOfHomeBuying, rateVJEngineeringExpertise, rateVJHandoverProcess, rateVJCommunityConnectInitiatives,
//           rateVJServices, rateVJStaff, recommendVJ, recommendVJReason, connectedWithVJ, improveVJ, neighborhoodInitiatives, otherThoughts
//         ) OUTPUT INSERTED.id
//         VALUES (
//           @firstName, @middleName, @lastName, @mobileNumber, @whatsappAvailable, @whatsappNumber, @gender, @occupation, @industry,
//           @vjProjectName, @buildingName, @unitNumber, @residingInUnit, @flatNo, @floor, @streetName, @area, @city, @state, @pinCode,
//           @birthDate, @maritalStatus, @spouseFirstName, @spouseMiddleName, @spouseLastName, @spouseMobile, @spouseWhatsappAvailable,
//           @spouseWhatsappNumber, @spouseDOB, @spouseOccupation, @haveKids, @kid1FirstName, @kid1MiddleName, @kid1LastName, @kid1DOB,
//           @kid1School, @kid2FirstName, @kid2MiddleName, @kid2LastName, @kid2DOB, @kid2School, @anniversaryDate, @hometown, @visitHometown,
//           @motherTongue, @communicationLanguage, @familyIncome, @havePets, @petType, @petCount, @vjProperties, @chooseHomeReason,
//           @homeSpaceUsedMost, @homeSpaceWhy, @societySpaceUsedMost, @societySpaceWhy, @connectWithNeighbours, @neighbourDifferences,
//           @useAmenities, @amenitiesUsedMost, @top5HomeFeatures, @availedServices, @servicesExperience, @rateVJUnitPlan, @rateVJLocations,
//           @rateVJProjectAmenities, @rateVJNeighborhoodDevelopment, @rateVJBrandPhilosophy, @rateVJProjectDelivery, @rateVJQualityOfConstruction,
//           @rateVJProblemSolving, @rateVJEaseOfHomeBuying, @rateVJEngineeringExpertise, @rateVJHandoverProcess, @rateVJCommunityConnectInitiatives,
//           @rateVJServices, @rateVJStaff, @recommendVJ, @recommendVJReason, @connectedWithVJ, @improveVJ, @neighborhoodInitiatives, @otherThoughts
//         );
//       `);

//     const userId = customerResult.recordset[0].id;

//     // Insert survey answers based on fetched questions
//     await insertSurveyAnswers(userId, formData);

//     return { message: 'Form data saved successfully' };
//   } catch (error) {
//     console.error('Error saving form data:', error);
//     throw new Error('An error occurred while saving the form data');
//   }
// };

// module.exports = { saveCustomerForm };
