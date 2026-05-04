import express, { urlencoded } from 'express';
import cors from 'cors';
import loginRoutes from './routes/loginRoutes.js';
import adminLoginRoutes from './routes/AdminRoutes/adminLoginRoutes.js';
import questionnaireRoutes from './routes/customersRoutes/questionnaireRoutes.js';
import globalSearchRoutes from './routes/AdminRoutes/globalSearchRoutes.js';
import fosAdminRoutes from './routes/fosRoutes/fosAdminRoutes.js';
import projectRoutes from './routes/customersRoutes/projectRoutes.js';
import leadsRoutes from './routes/leadsRoutes.js'; //user routes
import AdminRoutes from './routes/AdminRoutes/AdminRoutes.js'; //admin routes
import customerRoutes from './routes/customersRoutes/CustomerRoutes.js';
import employeeRoutes from './routes/EmployeeRoutes/EmployeeRoutes.js'; // employee Route
import kycRoutes from './routes/kycRoutes/kycRoutes.js';
// import globalSearchRoutes from './routes/AdminRoutes/globalSearchRoutes.js';
import salesAppMiddleware from './middlewares/salesAppMiddleware.js';
import bodyParser from 'body-parser';
import errorHandler from './middlewares/errorMiddleware.js';
import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';
import salesAppRoutes from './routes/salesAppRoutes/SalesAppRoutes.js';
import './cron/cron.js';
import './cron/updateStatusByApiSalesApp.js';
import fosWalletRoutes from './routes/fosWalletRoutes/fosWalletRoutes.js';
import EmployeeRoutes from './routes/EmployeeRoutes/employeeLoginRoutes.js';
import './cron/demandInvoices.js';
import cronRoutes from './routes/AdminRoutes/cronRoutes.js';
import './cron/demandInvoices.js';
import AssetRoutes from './routes/s3Routes/assetRoutes.js';
import crmRoutes from './routes/crmRoutes/crmRoutes.js';
// import {
//   calculateAsyncTotalRedeemablePointsForAllUsers,
//   calculateTotalRedeemablePointsForAllUsers,
// } from './controllers/customerControllers/walletController.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = 5000;
const app = express();
dotenv.config();

const allowedOrigins = process.env.ALLOWED_ORIGIN.split(',');
// const allowedOrigins = "http://localhost:3000";

app.use(
  cors({
    origin: allowedOrigins,
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'], // Specify the allowed methods
    credentials: true, // Enable cookies and other credentials
    // allowedHeaders: ['Content-Type', 'Authorization'] // Optional: specify allowed headers
  })
);

app.use(express.json({ limit: '10mb' }));
app.use(bodyParser.json());
app.use(urlencoded({ limit: '10mb', extended: true }));
app.use(errorHandler);
app.use('/uploads', express.static(path.join(__dirname, 'uploads')));

app.use('/api/global-search-dashboard', globalSearchRoutes);
app.use('/api/login', loginRoutes);
app.use('/api/questionnaire', questionnaireRoutes);
app.use('/api/projects', projectRoutes);
app.use('/api/lead', leadsRoutes);
app.use('/api/adminLogin', adminLoginRoutes);
app.use('/api/Admin', AdminRoutes); //admin routes
app.use('/api/customer', customerRoutes); //customer routes
app.use('/api/uploads', express.static(path.join(__dirname, 'uploads')));
app.use('/api/kyc', kycRoutes);
app.use('/api/assets', AssetRoutes);

app.use('/api/emplogin', EmployeeRoutes);

// FOS Admin routes
app.use('/api/foswallet', fosAdminRoutes);
//Sales App Routes
app.use('/api/salesapp', salesAppMiddleware, salesAppRoutes);
// FOS Wallet routes
app.use('/api/fosWallet', fosWalletRoutes);
app.use('/api/employee', employeeRoutes);

// api cron route
app.use('/api/cron', cronRoutes);

// CRM hierarchy + leads
app.use('/api/crm', crmRoutes);

// Is manual 2
// const filePath = "C:/Users/VJ/Downloads/Import M2 (1).xlsx"
// await addLeadsFromExcelWithUnitBonus(filePath)

// special_inital_redeeem_bonus
// const filePath = "C:/Users/VJ/Downloads/New Buyers Discount (1).xlsx"
// await insertPointsFromExcel(filePath)

// Is manual 3
// const filePath = "C:/Users/Shantanu.Gumaste/Downloads/is_manual_3_23-05-25.xlsx"
// await addLeadsAndCreditPointsFromExcel(filePath)

// await syncDailyCustomers()
// await verifyAgreementDoneFromFarvision('abcdef')

// await updateLeadStatusByCron('abcdef')
// await NewcCreditPointsBySlabForAgreementJun25(28741)

// const record = {
//   id: 8921,
//   referralName: 'Akshay Patil',
//   mobile:'9359472855',
//   email: 'ap5751794@gmail.com',
//   user_id: 15243,
//   unit_id: 10371521,
//   unit_type: '2 BHK',
//   referred_projects: 'PALLADIO KHARADI CENTRAL PH-2',
//   leadRelationship: 'Friend',
//   sm_relationship_table_id: 'b6c7d86f-39ca-4f6b-a630-72966c36474e'
// }

// await addLeadToSalesApp(record.user_id, record.referralName, record)

// await demandInvoices();
// await updateInvoiceDetails();
// await migratePhotos();
// await triggerAlertMessages();

// Calculate total redeemable points for all user
// await calculateTotalRedeemablePointsForAllUsers();
// await calculateAsyncTotalRedeemablePointsForAllUsers();

// Getting leads from salesapp
// await saveAllLeadsForCustomerFromSalesApp(12345, [1302512345])
//  await syncDailyCoapplicants();

const server = app.listen(PORT, () => {
  console.log(`Server running at port ${PORT}`);
});

// Handle Unhandled Promise Rejections
process.on('unhandledRejection', (reason, promise) => {
  console.error('Unhandled Rejection at:', promise, 'reason:', reason);
});

process.on('SIGINT', () => {
  server.close(() => {
    console.log('Server closed gracefully.');
    process.exit(0);
  });
});

process.on('SIGTERM', () => {
  server.close(() => {
    console.log('Server closed gracefully.');
    process.exit(0);
  });
});
