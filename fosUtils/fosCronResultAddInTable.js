import connectToFosDatabase from '../db/dbFOSConfig';

export async function addfosNotificationInTable(description, type, status, statusCode) {
  const db = await connectToFosDatabase();
  const query = `
        INSERT INTO fosNotification (description, type, status, statusCode, createdAt)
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
    console.error('(fos) Error inserting cron log:', error);
    throw error;
  }
}

// await addfosNotificationInTable(
//     "read unread test 7 ", // description
//     "CronJob", // type
//     "Failed", // status
//     400 // statusCode
// )
