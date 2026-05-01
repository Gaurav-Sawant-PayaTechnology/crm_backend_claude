import connectToDatabase from '../db/dbConfig.js';

export async function addrnlNotificationInTable(description, type, status, statusCode) {
  const db = await connectToDatabase();
  const query = `
        INSERT INTO rnlNotification (description, type, status, statusCode, createdAt)
        VALUES (@description, @type, @status, @statusCode, GETDATE())
    `;
  try {
    const request = db.request();
    request.input('description', description);
    request.input('type', type);
    request.input('status', status);
    request.input('statusCode', statusCode);

    const result = await request.query(query);
    // console.log("Log inserted successfully:", result);
    // console.log("Log inserted successfully:");
    return result; // Optionally return the result for further use
  } catch (error) {
    console.error('Error inserting cron log:', error);
    throw error;
  }
}
// await addrnlNotificationInTable(
//     "read unread test 7 ", // description
//     "CronJob", // type
//     "Failed", // status
//     400 // statusCode
// )
