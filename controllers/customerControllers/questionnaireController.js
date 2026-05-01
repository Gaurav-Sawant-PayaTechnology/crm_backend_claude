import connectToDatabase from '../../db/dbConfig.js';
import sql from 'mssql';
import dayjs from 'dayjs';
import { addWalletPointsOnCustomerProfiling } from './walletController.js';
import {
  rnlProfilingFormCompleteWhatsAppMessage,
  rnlProfilingFormSkipWhatsAppMessage,
  sendWhatsAppMessage,
} from '../../apis/whatsAppApi.js';
import { rnlProfilingFormCompleteEmail } from '../../services/emailService.js';

let newDate = dayjs();

export const submitQuestionnaire = async (customer_id) => {
  try {
    let pool = await connectToDatabase();
    let result = await pool
      .request()
      .input('customer_id', sql.Int, customer_id)
      .query(`UPDATE customers SET survey_completed = 1 WHERE id = @customer_id`);
    if (result) {
      return result.recordset;
    } else {
      throw new Error('Error submitting questionnaire');
    }
  } catch (error) {
    console.error('Error submitting questionnaire:', error);
    throw new Error('Error submitting questionnaire');
  }
};

// function removeUTF8Characters(input) {
//   if (typeof input === "string") {
//     return input.replace(/[^\x00-\x7F]/g, ""); // Removes all non-ASCII characters
//   }
//   return input; // Return as is if it's not a string
// }

// function sanitizeFormData(data) {
//   for (const key in data) {
//     if (data[key] && typeof data[key] === "object" && !Array.isArray(data[key])) {
//       // Recursive sanitization for nested objects
//       sanitizeFormData(data[key]);
//     } else if (Array.isArray(data[key])) {
//       // Sanitize each item in the array
//       data[key] = data[key].map((item) =>
//         typeof item === "string" ? removeUTF8Characters(item) : item
//       );
//     } else {
//       // Sanitize string fields
//       data[key] = removeUTF8Characters(data[key]);
//     }
//   }
// }

async function saveCustomerForm(req, res) {
  try {
    const { customer_id, formData, step: currentStep, highestSection, name, mobile } = req.body;
    // console.log("req.body", req.body);
    // console.log("saveCustomerForm  called Here--------->")
    let pool = await connectToDatabase();
    // console.log('formData', formData)
    //  console.log("name--------->",name)
    //  console.log("mobile--------->",mobile)
    const surveyQuestions = [
      //step1
      {
        question: 'First Name',
        key: 'firstName',
        questionType: 'text',
        step: 1,
      },
      {
        question: 'Middle Name',
        key: 'middleName',
        questionType: 'text',
        step: 1,
      },
      { question: 'Last Name', key: 'lastName', questionType: 'text', step: 1 },
      {
        question: 'Mobile Number',
        key: 'mobileNumber',
        questionType: 'text',
        step: 1,
      },
      {
        question: 'Is WhatsApp Available?',
        key: 'whatsappAvailable',
        questionType: 'text',
        step: 1,
      },
      {
        question: 'WhatsApp Number',
        key: 'whatsappNumber',
        questionType: 'text',
        step: 1,
      },
      { question: 'Gender', key: 'gender', questionType: 'text', step: 1 },
      {
        question: 'Occupation',
        key: 'occupation',
        questionType: 'text',
        step: 1,
      },
      { question: 'Industry', key: 'industry', questionType: 'text', step: 1 },
      {
        question: 'VJ Project Name',
        key: 'vjProjectName',
        questionType: 'text',
        step: 1,
      },
      {
        question: 'Unit Number',
        key: 'unitNumber',
        questionType: 'text',
        step: 1,
      },
      {
        question: 'Building Name',
        key: 'buildingName',
        questionType: 'text',
        step: 1,
      },
      {
        question: 'Residing In Unit?',
        key: 'residingInUnit',
        questionType: 'text',
        step: 1,
      },
      { question: 'Pin Code', key: 'pinCode', questionType: 'text', step: 1 },
      { question: 'State', key: 'state', questionType: 'text', step: 1 },
      { question: 'City', key: 'city', questionType: 'text', step: 1 },
      { question: 'Area', key: 'area', questionType: 'text', step: 1 },
      {
        question: 'Street Name',
        key: 'streetName',
        questionType: 'text',
        step: 1,
      },
      { question: 'Flat No.', key: 'flatNo', questionType: 'text', step: 1 },
      { question: 'Floor', key: 'floor', questionType: 'text', step: 1 },
      {
        question: 'Birth Date',
        key: 'birthDate',
        questionType: 'date',
        step: 1,
      },
      {
        question: 'education',
        key: 'education',
        questionType: 'text',
        step: 1,
      },
      {
        question: 'Family Income',
        key: 'familyIncome',
        questionType: 'text',
        step: 1,
      },
      {
        question: 'Hobbies',
        key: 'hobbies',
        questionType: 'text',
        step: 1,
      },

      //step2

      {
        question: 'Kid1',
        key: 'Kid1',
        questionType: 'text',
        step: 2,
      },
      {
        question: 'Kid2',
        key: 'Kid2',
        questionType: 'text',
        step: 2,
      },
      {
        question: 'Kid3',
        key: 'Kid3',
        questionType: 'text',
        step: 2,
      },
      {
        question: 'Kid4',
        key: 'Kid4',
        questionType: 'text',
        step: 2,
      },
      {
        question: 'Kid5',
        key: 'Kid5',
        questionType: 'text',
        step: 2,
      },

      {
        question: 'Family1',
        key: 'Family1',
        questionType: 'text',
        step: 2,
      },
      {
        question: 'Family2',
        key: 'Family2',
        questionType: 'text',
        step: 2,
      },
      {
        question: 'Family3',
        key: 'Family3',
        questionType: 'text',
        step: 2,
      },
      {
        question: 'Family4',
        key: 'Family4',
        questionType: 'text',
        step: 2,
      },
      {
        question: 'Family5',
        key: 'Family5',
        questionType: 'text',
        step: 2,
      },
      {
        question: 'Marital Status',
        key: 'maritalStatus',
        questionType: 'text',
        step: 2,
      },
      {
        question: 'Anniversary Date',
        key: 'anniversaryDate',
        questionType: 'date',
        step: 2,
      },
      {
        question: 'Spouse First Name',
        key: 'spouseFirstName',
        questionType: 'text',
        step: 2,
      },
      {
        question: 'Spouse Middle Name',
        key: 'spouseMiddleName',
        questionType: 'text',
        step: 2,
      },
      {
        question: 'Spouse Last Name',
        key: 'spouseLastName',
        questionType: 'text',
        step: 2,
      },
      {
        question: 'Spouse Mobile',
        key: 'spouseMobile',
        questionType: 'text',
        step: 2,
      },
      {
        question: 'Is Spouse WhatsApp Available?',
        key: 'spouseWhatsappAvailable',
        questionType: 'text',
        step: 2,
      },
      {
        question: 'Spouse WhatsApp Number',
        key: 'spouseWhatsappNumber',
        questionType: 'text',
        step: 2,
      },
      {
        question: 'Spouse DOB',
        key: 'spouseDOB',
        questionType: 'date',
        step: 2,
      },
      {
        question: 'Spouse Occupation',
        key: 'spouseOccupation',
        questionType: 'text',
        step: 2,
      },
      {
        question: 'Have Kids?',
        key: 'haveKids',
        questionType: 'text',
        step: 2,
      },
      {
        question: 'How many kids do you have?',
        key: 'kids',
        questionType: 'text',
        step: 2,
      },
      // {
      //   question: "Kids Details",
      //   key: "kidsDetails",
      //   questionType: "text",step:2
      // },
      {
        question: 'Any other Family Members?',
        key: 'haveFamily',
        questionType: 'text',
        step: 2,
      },
      {
        question: 'How many other Family Members do you have?',
        key: 'numberOfFamilyMembers',
        questionType: 'text',
        step: 2,
      },

      // {
      //   question: "Family Members",
      //   key: "familyMembers",
      //   questionType: "text",
      //   step: 2,
      // },

      { question: 'Hometown', key: 'hometown', questionType: 'text', step: 2 },
      {
        question: 'Family Details State',
        key: 'hometownState',
        questionType: 'text',
        step: 2,
      },
      {
        question: 'Family Details District',
        key: 'hometownDistrict',
        questionType: 'text',
        step: 2,
      },
      {
        question: 'Family Details City',
        key: 'hometownCity',
        questionType: 'text',
        step: 2,
      },

      {
        question: 'Visit Hometown?',
        key: 'visitHometown',
        questionType: 'text',
        step: 2,
      },
      {
        question: 'Mother Tongue',
        key: 'motherTongue',
        questionType: 'text',
        step: 2,
      },
      {
        question: 'Communication Language',
        key: 'communicationLanguage',
        questionType: 'text',
        step: 2,
      },

      //step3
      {
        question: 'Pet Count',
        key: 'petCount',
        questionType: 'number',
        step: 3,
      },
      { question: 'Pet Type', key: 'petType', questionType: 'text', step: 3 },
      {
        question: 'What made you choose your home/property with VJ?',
        key: 'chooseHomeReason',
        questionType: 'text',
        step: 3,
      },
      {
        question: 'VJ Properties',
        key: 'vjProperties',
        questionType: 'number',
        step: 3,
      },
      {
        question: 'Any specific criteria that you looked for before taking a buying decision?',
        key: 'buyingCriteria',
        questionType: 'text',
        step: 3,
      },
      {
        question: 'Which space of your home is used the most?',
        key: 'homeSpaceUsedMost',
        questionType: 'text',
        step: 3,
      },
      {
        question: 'Why is that space used the most?',
        key: 'homeSpaceWhy',
        questionType: 'text',
        step: 3,
      },
      {
        question: 'Which space of your society is used the most?',
        key: 'societySpaceUsedMost',
        questionType: 'text',
        step: 3,
      },
      {
        question: 'Why is that space used the most?',
        key: 'societySpaceWhy',
        questionType: 'text',
        step: 3,
      },
      {
        question: 'How often do you connect with your neighbours?',
        key: 'connectWithNeighbours',
        questionType: 'text',
        step: 3,
      },
      {
        question: 'Which are the instances of differences between you and your neighbours?',
        key: 'neighbourDifferences',
        questionType: 'text',
        step: 3,
      },
      {
        question: 'How often do you use the amenities provided in society?',
        key: 'useAmenities',
        questionType: 'text',
        step: 3,
      },
      {
        question: 'Which amenities are used most by you and your family?',
        key: 'amenitiesUsedMost',
        questionType: 'text',
        step: 3,
      },
      {
        question: 'What are the top 5 features of your home that you love?',
        key: 'top5HomeFeatures',
        questionType: 'text',
        step: 3,
      },
      //step4
      {
        question: 'What factors influence your purchase decisions the most?',
        key: 'purchaseFactors',
        questionType: 'text',
        step: 4,
      },
      {
        question: 'How much do friends and family influence your purchasing decisions?',
        key: 'influenceOfFriendsFamily',
        questionType: 'text',
        step: 4,
      },
      {
        question: 'Do you prefer to shop online or in physical stores? Why?',
        key: 'shoppingPreference',
        questionType: 'text',
        step: 4,
      },
      {
        question: 'How comfortable are you with using technology?',
        key: 'comfortWithTech',
        questionType: 'text',
        step: 4,
      },
      {
        question: 'How do you usually get information about new real estate properties?',
        key: 'realEstateInfoSource',
        questionType: 'text',
        step: 4,
      },
      {
        question: 'Which social media platforms do you use most frequently?',
        key: 'socialMediaPlatforms',
        questionType: 'text',
        step: 4,
      },
      {
        question: 'How often do you engage with brands on social media?',
        key: 'socialMediaEngagement',
        questionType: 'text',
        step: 4,
      },
      {
        question: 'How do you feel about online advertising?',
        key: 'onlineAdvertisingOpinion',
        questionType: 'text',
        step: 4,
      },
      {
        question:
          'Are you a member of any loyalty programs? If so, what do you value most about them?',
        key: 'loyaltyPrograms',
        questionType: 'text',
        step: 4,
      },

      //step5
      {
        question: 'Can you write one word that shares your perception about brand VJ?',
        key: 'vjPerception',
        questionType: 'text',
        step: 5,
      },
      {
        question: 'Have you availed of any of our services?',
        key: 'availedServices',
        questionType: 'text',
        step: 5,
      },
      {
        question: 'How was your experience with these services?',
        key: 'servicesExperience',
        questionType: 'text',
        step: 5,
      },
      {
        question: 'Rate VJ Unit Plan',
        key: 'rateVJunitPlan',
        questionType: 'number',
        step: 5,
      },
      {
        question: 'Rate VJ Locations',
        key: 'rateVJlocations',
        questionType: 'number',
        step: 5,
      },
      {
        question: 'Rate VJ Project Amenities',
        key: 'rateVJprojectAmenities',
        questionType: 'number',
        step: 5,
      },
      {
        question: 'Rate VJ Neighborhood Development',
        key: 'rateVJneighborhoodDevelopment',
        questionType: 'number',
        step: 5,
      },
      {
        question: 'Rate VJ Brand Philosophy',
        key: 'rateVJbrandPhilosophy',
        questionType: 'number',
        step: 5,
      },
      {
        question: 'Rate VJ Project Delivery',
        key: 'rateVJprojectDelivery',
        questionType: 'number',
        step: 5,
      },
      {
        question: 'Rate VJ Quality Of Construction',
        key: 'rateVJqualityOfConstruction',
        questionType: 'number',
        step: 5,
      },
      {
        question: 'Rate VJ Problem Solving',
        key: 'rateVJproblemSolving',
        questionType: 'number',
        step: 5,
      },
      {
        question: 'Rate VJ Ease Of Home Buying',
        key: 'rateVJeaseOfHomeBuying',
        questionType: 'number',
        step: 5,
      },
      {
        question: 'Rate VJ Engineering Expertise',
        key: 'rateVJengineeringExpertise',
        questionType: 'number',
        step: 5,
      },
      {
        question: 'Rate VJ Handover Process',
        key: 'rateVJhandoverProcess',
        questionType: 'number',
        step: 5,
      },
      {
        question: 'Rate VJ Community Connect Initiatives',
        key: 'rateVJcommunityConnectInitiatives',
        questionType: 'number',
        step: 5,
      },
      {
        question: 'Rate VJ Services',
        key: 'rateVJservices',
        questionType: 'number',
        step: 5,
      },
      {
        question: 'Rate VJ Staff',
        key: 'rateVJstaff',
        questionType: 'number',
        step: 5,
      },
      {
        question: 'Rate VJ Sustainablity',
        key: 'sustainability',
        questionType: 'text',
        step: 5,
      },
      {
        question: 'Would you recommend VJ to your friends and family?',
        key: 'recommendVJ',
        questionType: 'text',
        step: 5,
      },
      {
        question: 'Why would you recommend VJ?',
        key: 'recommendVJReason',
        questionType: 'text',
        step: 5,
      },
      {
        question: 'What makes you feel connected with VJ Parivaar?',
        key: 'connectedWithVJ',
        questionType: 'text',
        step: 5,
      },
      {
        question: 'Is there any area of work in which you feel VJ should improve?',
        key: 'improveVJ',
        questionType: 'text',
        step: 5,
      },

      {
        question:
          'Any other initiatives that you would like VJ to take up as a part of neighborhood development?',
        key: 'neighborhoodInitiatives',
        questionType: 'text',
        step: 5,
      },
      {
        question: 'Any other thoughts you would like to share?',
        key: 'otherThoughts',
        questionType: 'text',
        step: 5,
      },
    ];

    const request = pool.request();

    const escapeSingleQuotes = (value) => {
      if (typeof value === 'string') {
        return value.replace(/'/g, "''"); // Replace single quote with two single quotes
      }
      return value;
    };
    if (formData.haveFamily === 'No') {
      // Delete family-related answers
      const familyQuestionIds = [192, 193, 194, 195, 196]; // Add all question IDs related to family
      const deleteQuery = `
        DELETE FROM survey_answers
        WHERE user_id = @family_customer_id AND question_id IN (${familyQuestionIds.join(', ')});
      `;
      request.input('family_customer_id', sql.Int, customer_id);
      await request.query(deleteQuery);
      // console.log("Family-related answers deleted for user_id:", customer_id);
    }

    if (formData.kids === 0) {
      // Delete family-related answers
      const kidsQuestionIds = [187, 188, 189, 190, 191]; // Add all question IDs related to family
      const deleteQuery = `
        DELETE FROM survey_answers
        WHERE user_id = @kids_customer_id AND question_id IN (${kidsQuestionIds.join(', ')});
      `;
      request.input('kids_customer_id', sql.Int, customer_id);
      await request.query(deleteQuery);
      // console.log("kids-related answers deleted for user_id:", customer_id);
    }
    surveyQuestions.forEach(({ key, questionType, step }) => {
      if (step === currentStep) {
        let value = formData[key];

        if (key === 'familyMembers' && Array.isArray(value)) {
          value = JSON.stringify(value);
        }

        if (key === 'kidsDetails' && Array.isArray(value)) {
          value = JSON.stringify(value);
        }

        // console.log(`Processing key: ${key}, value: ${value}`);

        if (key === 'kids') {
          value = JSON.stringify(value); // Converts 0 to "0"
        }

        // console.log(`Inserting ${key}:`, value);

        if (questionType === 'date') {
          if (!value || isNaN(Date.parse(value))) {
            value = null; // Set invalid or empty dates to null
          } else {
            value = new Date(value); // Ensure it's a valid date
          }
        }

        const sqlType =
          questionType === 'number' ? sql.Int : questionType === 'date' ? sql.Date : sql.NVarChar;

        request.input(key, sqlType, value);
      }
    });

    const questionResult = await pool.request().query('SELECT id, question FROM survey_questions');

    const allQuestions = questionResult.recordset;
    // console.log('allQuestions', allQuestions[104])
    const findQuestionId = (questionText) => {
      const found = allQuestions.find((q) => q.question === questionText);
      return found ? found.id : null;
    };

    const formatFamilyMembers = (questionId, familyMembers) => {
      return familyMembers
        .map(
          (member) =>
            `(${questionId}, ${customer_id}, N'${member.name}, ${member.relationship}, ${member.dob}')`
        )
        .join(', ');
    };

    const formatKidsDetails = (questionId, kidsDetails) => {
      return kidsDetails
        .map(
          (kid) =>
            `(${questionId}, ${customer_id}, N'${kid.kidFirstName}, N${kid.kidMiddleName}, N${kid.kidLastName}, ${kid.kidDOB}, N${kid.kidSchool}')`
        )
        .join(', ');
    };

    const formatPetsDetails = (questionId, petTypes) => {
      return petTypes.map((petType) => `(${questionId}, ${customer_id}, '${petType}')`).join(', ');
    };

    let values = surveyQuestions
      .map((map) => {
        if (map.step === currentStep) {
          const questionId = findQuestionId(map.question);
          if (map.key === 'kids') {
            const answer = escapeSingleQuotes(formData[map.key]);
            if (questionId !== null) {
              // console.log(`Adding kids question. ID: ${questionId}, answer: ${answer}`);
              return `(${questionId}, ${customer_id}, N'${answer}', '${currentStep}', '${new Date().toISOString()}', '${new Date().toISOString()}')`;
            }
          }
          if (map.key === 'familyMembers') {
            const familyMembers = escapeSingleQuotes(formData.familyMembers);
            // console.log("familyMembers", familyMembers);
            const formattedFamilyMembers = formatFamilyMembers(questionId, familyMembers); // Concatenate family members into a string
            // console.log("formattedFamilyMembers", formattedFamilyMembers);
            // console.log(`(${questionId}, ${customer_id}, '${formattedFamilyMembers}')`)
            return formattedFamilyMembers;
          } else if (map.key === 'kidsDetails') {
            // console.log("kidsDetails triggered .........");
            const kidsDetails = escapeSingleQuotes(formData.kidsDetails);
            const formattedKidsDetails = formatKidsDetails(questionId, kidsDetails);
            return formattedKidsDetails;
          } else if (map.key.startsWith('petType')) {
            const petTypes = [];
            for (let i = 1; i <= formData.petCount; i++) {
              const petType = formData[`petType${i}`];
              if (petType) petTypes.push(petType);
            }
            return formatPetsDetails(questionId, petTypes);
          } else {
            const answer = escapeSingleQuotes(formData[map.key]);
            if (questionId && answer) {
              return `(${questionId}, ${customer_id}, N'${answer}', '${currentStep}', '${new Date().toISOString()}' , '${new Date().toISOString()}' )`;
            }
          }
        }
      })
      .filter(Boolean)
      .join(', ');

    let bulkInsertQuery;
    try {
      // console.log("customer_id", customer_id);

      if (values) {
        bulkInsertQuery = `
    MERGE INTO survey_answers AS target
    USING (
      VALUES ${values}
    ) AS source (question_id, user_id, answer, section, createdDate, updatedDate)
    ON target.question_id = source.question_id AND target.user_id = source.user_id
    WHEN MATCHED THEN
      UPDATE SET 
        answer = source.answer,
        section = source.section,
        updatedDate = source.updatedDate
    WHEN NOT MATCHED THEN
      INSERT (question_id, user_id, answer, section, createdDate, updatedDate)
      VALUES (source.question_id, source.user_id, source.answer, source.section, source.createdDate, source.updatedDate);
  `;
      }
      // Bulk Insert Query
      // console.log('Generated bulkInsertQuery:', bulkInsertQuery);

      if (currentStep < 5) {
        await pool.request().query(bulkInsertQuery);

        // send WhatsApp Message Here
        // console.log("send WhatsApp Message Here--------->")
        // let sections = 5 - currentStep;
        // let points = 5000;
        // const body = { name, sections, points, mobile };
        // console.log('name-------->', name)
        // console.log('sections---------->', sections)
        // console.log('points---------->', points)
        // console.log('mobile---------->', mobile)
        // try {
        //   rnlProfilingFormSkipWhatsAppMessage(body);
        // } catch (error) {
        //     console.error("Error sending WhatsApp message for profiling form skip:", error.message);
        // }

        return res.status(200).json({ message: 'Section submitted successfully' });
      }

      // Handle the final step
      if (currentStep === 5) {
        const surveyCompleted = await checkSurveyCompleted(customer_id);
        if (surveyCompleted) {
          throw new Error('Survey already completed');
        }

        const customerDetails = await getCustomerDetails(customer_id);
        console.log('customerDetails>>>>>>>>>>>>>>>>>>>>>', customerDetails);
        if (!customerDetails) {
          throw new Error(`Customer with ID ${customer_id} not found`);
        }

        const customerUnits = await getCustomerUnits(customerDetails.PAN);
        if (customerDetails?.role?.toLowerCase() !== 'tenant' && !customerUnits.length) {
          console.log('condition satisfied---------------////////XXXXXXXXX 123');
          throw new Error(`No booking units found for PAN ${customerDetails.PAN}`);
        }

        let rewardConfig;
        if (customerDetails?.role?.toLowerCase() !== 'tenant') {
          rewardConfig = await fetchRewardConfig(customerUnits[0].BUId);
        } else {
          rewardConfig = await fetchRewardConfigByRole(customerDetails?.role);
        }
        console.log('rewardConfig', rewardConfig);
        if (!rewardConfig) {
          throw new Error(`Reward Config not present for project id: ${customerUnits[0].BUId}`);
        }

        const pointsHistoryExists = await checkPointsHistory(
          customer_id,
          'customer_profile_complete'
        );
        if (pointsHistoryExists) {
          throw new Error(`Reward already given for user ID: ${customer_id}`);
        }

        if (
          !pointsHistoryExists &&
          rewardConfig &&
          !surveyCompleted &&
          customerUnits &&
          customerDetails
        ) {
          // console.log("rewardConfig", rewardConfig);
          // console.log("surveyCompleted", surveyCompleted);
          // console.log("customerUnits", customerUnits);
          // console.log("customerDetails", customerDetails);
          const setSurveyCompletedFlag = await submitQuestionnaire(customer_id);
          // console.log("setSurveyCompletedFlag", setSurveyCompletedFlag);

          //send whatsApp Messgae Here
          let points = rewardConfig.reward_amount;
          const body = { name: customerDetails.name, mobile: customerDetails.mobile, points };
          try {
            rnlProfilingFormCompleteWhatsAppMessage(body);

            rnlProfilingFormCompleteEmail({
              name: customerDetails.name,
              destination: customerDetails.email,
              points,
            });
            console.log('WhatsApp message sent successfully for profiling form completion!');
          } catch (error) {
            console.error(
              'Error sending WhatsApp message for profiling form completion:',
              error.message
            );
          }

          const rewardResult = await addWalletPointsOnCustomerProfiling({
            customer_id,
            rewardValue: rewardConfig.reward_amount,
            customerUnitId: customerUnits[0]?.BUId || null,
            reward_type: 'customer_profile_complete',
          });
          if (!rewardResult) {
            throw new Error('Error during reward points addition');
          }
          await pool.request().query(bulkInsertQuery);

          return res.status(200).json({
            message: 'Questionnaire submitted successfully',
            customer_id,
            type: 'customer_profile_complete',
            result: rewardResult,
            surveyCompleted: 1,
          });
        }
        // Submit profiling form
      }
    } catch (error) {
      console.error('Error:', error);
      res.status(500).json({
        message: 'Error during operation',
        error: error.message,
      });
    }

    // Helper Functions
    async function checkSurveyCompleted(customer_id) {
      const result = await pool
        .request()
        .input('customer_id', customer_id)
        .query('SELECT survey_completed FROM customers WHERE id = @customer_id');
      return result.recordset[0]?.survey_completed === 1;
    }

    async function getCustomerDetails(customer_id) {
      const result = await pool
        .request()
        .input('user_id', customer_id)
        .query('SELECT * FROM customers WHERE id = @user_id');
      return result.recordset[0];
    }

    async function getCustomerUnits(PAN) {
      const result = await pool
        .request()
        .input('PAN', PAN)
        .query('SELECT * FROM customer_bookings_units WHERE PAN = @PAN');
      return result.recordset;
    }

    async function fetchRewardConfig(project_id) {
      console.log('project_id', project_id);
      const result = await pool.request().input('project_id', project_id).query(`
        SELECT * FROM [reward_config] 
        WHERE project_id = @project_id 
        AND type = 'customer_profile_complete'
        `);
      // AND CAST(GETDATE() AS DATE) BETWEEN CAST(reward_start_date AS DATE) AND CAST(reward_end_date AS DATE);
      return result.recordset[0];
    }

    async function fetchRewardConfigByRole(user_role) {
      console.log('fetchRewardConfigByRole >> user_role', user_role);
      const result = await pool.request().input('user_role', user_role).query(`
        SELECT * FROM [reward_config] 
        WHERE user_role = @user_role
        AND type = 'customer_profile_complete'
        `);
      // AND CAST(GETDATE() AS DATE) BETWEEN CAST(reward_start_date AS DATE) AND CAST(reward_end_date AS DATE);
      return result.recordset[0];
    }

    async function checkPointsHistory(customer_id, reward_type) {
      const result = await pool
        .request()
        .input('customer_id', customer_id)
        .query(
          "SELECT 1 FROM points_history WHERE user_id = @customer_id AND reward_type = 'customer_profile_complete' "
        );
      return result.recordset.length > 0;
    }
  } catch (error) {
    console.error('Error saving form data:', error);
    res.status(500).json({
      error: error.message,
    });
  }
}

//upon last catch
// const submitProfilingForm = await pool.request().query(bulkInsertQuery);
// if (currentStep < 5 && submitProfilingForm) {
//   res.status(200).json({
//     message: "section submitted successfully",
//   });
// } else if (currentStep === 5 && submitProfilingForm) {
//   console.log("comming to step 5");

//   // await addWalletPointsOnCustomerProfiling({
//   //   customer_id,
//   //   reward_type: "Customer Profile Complete",
//   // });

//   // res.status(200).json({
//   //   message: "questionnaire submitted successfully",
//   // });
//   try {
//      const result =await addWalletPointsOnCustomerProfiling({
//       customer_id,
//       reward_type: "customer_profile_complete",
//     });
//     if(result){
//       res.status(200).json({
//         message: "questionnaire submitted successfully",
//         customer_id: customer_id,
//         reward_type: "customer_profile_complete",
//       });
//     }
//   } catch (error) {
//     console.error("Error in addWalletPointsOnCustomerProfiling:", error);
//     throw error;
//   }
// }

const getSurveyAnswersBySection = async (req, res) => {
  try {
    const { user_id, currentStep } = req.body;

    if (!user_id || !section) {
      return res.status(400).json({ message: 'Missing user_id or section' });
    }

    let pool = await connectToDatabase();
    const result = await pool
      .request()
      .input('user_id', sql.Int, user_id)
      .input('section', sql.Int, currentStep)
      .query(`SELECT sa.question_id, sa.answer, sq.question, sq.questionType 
               FROM [survey_answers] sa
               JOIN [survey_questions] sq
               ON sa.question_id = sq.id
               WHERE sa.user_id = @user_id AND sa.section = @section`);

    if (!result) {
      res.status(400).json({ msg: 'No data found', data: 'No data found' });
    }
    res.status(200).json({ msg: 'success', data: result });
  } catch (error) {
    console.error('Error fetching survey answers:', error);
    res.status(500).json({ success: false, message: 'Internal Server Error' });
  }
};

const getProgress = async (req, res) => {
  const { customer_id, currentStep } = req.body;
  console.log('customer_id, currentStep', customer_id, currentStep);
  if (!customer_id) {
    // return res.status(400).json({ error: "customer_id is required" });
    return [];
  }

  if (!currentStep) {
    // return res.status(400).json({ error: "currentStep is required" });
    return [];
  }

  try {
    const pool = await connectToDatabase();

    if (currentStep) {
      // Fetch answers for the specific section
      const result = await pool
        .request()
        .input('customer_id', sql.Int, customer_id)
        .input('currentStep', sql.Int, currentStep)
        .query(
          `SELECT question_id, answer
           FROM [survey_answers]
           WHERE user_id = @customer_id AND section = @currentStep;`
        );

      return res.status(200).json(result.recordset);
    } else {
      // Fetch filled sections
      const result = await pool
        .request()
        .input('customer_id', sql.VarChar, customer_id)
        .query(
          `SELECT DISTINCT section
           FROM [survey_answers]
           WHERE user_id = @customer_id;`
        );

      const sections = result.recordset.map((row) => row.section);
      return res.status(200).json({ sections });
    }
  } catch (error) {
    console.error('Error fetching survey data:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
};

const getHighestSection = async (req, res) => {
  const { customer_id } = req.body;
  // console.log("customer_id", customer_id);

  if (!customer_id) {
    return res.status(400).json({ error: 'customer_id is required' });
  }
  try {
    const pool = await connectToDatabase();

    const result = await pool
      .request()
      .input('customer_id', sql.Int, customer_id)
      .query(
        `SELECT MAX(section) AS highest_section 
           FROM [survey_answers]
           WHERE user_id = @customer_id;`
      );

    if (result.recordset[0]?.highest_section == null) {
      return res.status(200).json({ section: 0 });
    }
    return res.status(200).json({ section: result.recordset[0]?.highest_section });
  } catch (error) {
    console.error('Error fetching survey data:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
};

export { saveCustomerForm, getSurveyAnswersBySection, getProgress, getHighestSection };

// console.log("before bulkINSERT");

// const bulkInsertQuery = `INSERT INTO survey_answers (question_id, user_id, answer, section, createdDate, updatedDate) VALUES ${values} ON DUPLICATE KEY UPDATE answer = VALUES(answer)`

//   let bulkInsertQuery
//   if(values){
//    bulkInsertQuery = `MERGE INTO survey_answers AS target
//                             USING (
//                                 VALUES
//                                 ${values}
//                             ) AS source (question_id, user_id, answer, section, createdDate, updatedDate)
//                             ON target.question_id = source.question_id AND target.user_id = source.user_id
//                             WHEN MATCHED THEN
//                                 UPDATE SET
//                                     answer = source.answer,
//                                     section = source.section,
//                                     updatedDate = source.updatedDate
//                             WHEN NOT MATCHED THEN
//                                 INSERT (question_id, user_id, answer, section, createdDate, updatedDate)
//                                 VALUES (source.question_id, source.user_id, source.answer, source.section, source.createdDate, source.updatedDate);
//   `;
// }
//  try {
//     console.log("customer_id", customer_id);
//     if (currentStep < 5) {

//       await pool.request().query(bulkInsertQuery);
//       res.status(200).json({
//         message: "Section submitted successfully",
//       });
//     } else if (currentStep === 5) {
//       // Handle the final step with reward logic
//       try {

//       // 1. survey completed should not be  1
//       // 2. reward config should be present for customer project id
//       // 3. points history   must not contain a single entry for customer_id and reward_type

//       // check 1
//       let checkSurveyCompleted = await pool
//       .request()
//       .input("customer_id", customer_id)
//       .query(
//         "SELECT survey_completed FROM [customers]  WHERE customer_id = @customer_id;"
//       );

//       let surveyCompleted = checkSurveyCompleted.recordset[0]?.survey_completed;
//       if (surveyCompleted === 1) {
//         throw new Error("Survey already completed");
//       }

//       // check 2
//       let customerData = await pool
//       .request()
//       .input("user_id", customer_id)
//       .query("SELECT * FROM customers WHERE customer_id = @user_id");

//       let customerDetails = customerData.recordset[0];
//       if (!customerDetails) {
//         throw new Error(`Customer with ID ${customer_id} not found`);
//       }
//       let customerPan = customerDetails.PAN;
//       let customerUnitsData = await pool
//       .request()
//       .input("PAN", customerPan)
//       .query("SELECT * FROM customer_bookings_units WHERE PAN = @PAN");

//       let customerUnits = customerUnitsData.recordset;
//        if (customerUnits.length === 0) {
//       throw new Error(`No booking units found for PAN ${customerPan}`);
//        }

//        const fetchRewardConfig = async () => {
//         let rewardConfigData = await pool
//           .request()
//           .input("project_id", customerUnits[0].BUId)
//           .query(
//             "SELECT * FROM reward_config WHERE project_id = @project_id AND type = 'customer_profile_complete'  AND CAST(DATEADD(MINUTE, 330, GETDATE()) AS DATE) BETWEEN CAST(reward_start_date AS DATE) AND CAST(reward_end_date AS DATE);"
//           );

//         if (rewardConfigData.rowsAffected[0] > 0) {
//           return rewardConfigData.recordset[0];
//         } else {
//           throw new Error(
//             `Reward Config not present for project id: ${customerUnits[0].BUId}`
//           );
//         }
//       };
//       let rewardConfig = await fetchRewardConfig();
//       let rewardValue = rewardConfig.reward_amount;

//       //check 3
//       let checkPointsHistory = await pool
//       .request()
//       .input("customer_id", customer_id)
//       .query(
//         "SELECT 1 FROM points_history WHERE user_id = @customer_id AND reward_type ='customer_profile_complete'"
//       );
//       if (checkPointsHistory.recordset.length > 0) {
//         throw new Error(
//           `Entry with the same user_id:${customer_id} and reward_type:${reward_type} already exists`
//         );
//       }

//       if (surveyCompleted===0 &&  rewardConfig  && checkPointsHistory===0 ){
//           const result = await addWalletPointsOnCustomerProfiling({
//           customer_id: customer_id,
//           rewardValue: rewardValue,
//           customerUnitId: customerUnits[0].BUId,
//           reward_type: "customer_profile_complete",
//         });
//         if (result) {
//           try {
//             const submitProfilingForm = await pool.request().query(bulkInsertQuery);

//             if (submitProfilingForm) {
//               res.status(200).json({
//                 message: "Questionnaire submitted successfully",
//                 customer_id: customer_id,
//                 type: "customer_profile_complete",
//                 result: result,
//               });
//             } else {
//               res.status(500).json({
//                 message: "Something went wrong during form submission",
//               });
//             }
//           } catch (error) {
//             console.error("Error in submitProfilingForm:", error);
//             res.status(500).json({
//               message: "Error during form submission",
//               error: error.message,
//             });
//           }
//         }
//       }
//       }
//       catch (error) {
//         console.error("Error in addWalletPointsOnCustomerProfiling:", error);
//         res.status(500).json({
//           message: "Error during reward points addition",
//           error: error.message,
//         });
//       }
//     }
//   }
//    catch (error) {
//     console.error("Error in bulkInsertQuery:", error);
//     res.status(500).json({
//       message: "Error during database operation",
//       error: error.message,
//     });
//   }

// async function insertSurveyQuestions(surveyQuestions) {
//   try {
//     let pool = await connectToDatabase();
//     for (let question of surveyQuestions) {
//       const existingQuestion = await pool
//         .request()
//         .input("question", sql.NVarChar, question.question)
//         .query("SELECT id FROM survey_questions WHERE question = @question");
//       if (existingQuestion.recordset.length === 0) {
//         await pool
//           .request()
//           .input("question", sql.NVarChar, question.question)
//           .input("questionType", sql.NVarChar, question.questionType)
//           .query(` INSERT INTO survey_questions (question, questionType) VALUES (@question, @questionType); `);
//       }
//     }
//   } catch (error) {
//     console.error("Error inserting survey questions:", error);
//     throw new Error("An error occurred while inserting survey questions");
//   }
// }

// const savePartialQuestionnaire = async (customer_id, formData) => {
//   try {
//     let pool = await connectToDatabase();
//     const request = pool.request();

//     // Add each key-value pair from formData to the request
//     Object.keys(formData).forEach((key) => {
//       request.input(key, formData[key] instanceof Date ? sql.Date : sql.NVarChar, formData[key]);
//     });

//     const query = `
//       UPDATE customers
//       SET ${Object.keys(formData)
//         .map((key) => `${key} = @${key}`)
//         .join(", ")}
//       WHERE id = @customer_id
//     `;

//     request.input("customer_id", sql.Int, customer_id);
//     let result = await request.query(query);

//     return result.recordset;
//   } catch (error) {
//     console.error("Error saving questionnaire step data:", error);
//     throw new Error("Error saving questionnaire step data");
//   }
// };
