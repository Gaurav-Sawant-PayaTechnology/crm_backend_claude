import { Router } from 'express';
import {
  getLeadsById,
  SignupUser,
  upload,
  getUserDocuments,
  rejectSignUpUser,
  approveSignUpCustomer,
  verifySignUpCustomerPAN,
  getManualInventory,
  getAllLocationsPreferences,
  getAllProjectPreferences,
  getAllAppratmentTypeOfLocation,
  toggleProjectDisabledStatus,
  toggleApartmentDisabledStatus,
  DeleteApratmentType,
  getAllApartmentAndBudget,
  getInventoryWings,
  getInventoryUnit,
  checkContactExists,
} from '../../controllers/AdminControllers/signUpController.js';

import { getLogger, logRequest } from '../../middlewares/logger.js';
const customerLogger = getLogger('customer');
const adminLogger = getLogger('admin');

import {
  getWalletBalanceByUserId,
  getWalletTrasactionsByUserId,
  getWalletDetails,
  addWalletPoints,
  getTotalPointsByUserId,
  getFinalRedeemableBalance,
  addWalletPointsOnCustomerProfiling,
  getUnitDetails,
} from '../../controllers/customerControllers/walletController.js';
import {
  getUnits,
  AddAccount,
  getBankDetails,
  addTroubleInPaymentQuery,
  // editProfile,
  getCustomerIsVerifiedStatus,
  processRedeemCaller,
  preRedeemtionPanVerification,
  getCustomerByAddress,
  postTdsCertificatesByPan,
  downloadTdsCertificate,
  getSystemConfig,
} from '../../controllers/customerControllers/customerController.js';
import multer from 'multer';
import {
  getAllUpcomingProjects,
  getUpcomingProjectById,
} from '../../controllers/AdminControllers/upcomingProjectsController.js';

// const uploadExcel = multer({ dest: 'uploads/' });

const router = Router();
router.get('/getSystemConfig', getSystemConfig);
router.post('/certificates', postTdsCertificatesByPan);
router.post('/download', downloadTdsCertificate);

router.post('/signupUser', (req, res) => {
  upload.fields([
    { name: 'panDocument' },
    { name: 'index2Document' },
    { name: 'tenantRentAgreementDocument' },
  ])(req, res, function (err) {
    if (err instanceof multer.MulterError) {
      return res.status(400).json({ message: err.message });
    } else if (err) {
      return res.status(500).json({ message: err.message });
    }
    // If everything is fine, proceed to the controller function
    SignupUser(req, res);
  });
});
router.put('/reject/:id', logRequest(adminLogger), rejectSignUpUser);
router.post('/approve', logRequest(adminLogger), approveSignUpCustomer);
router.post(
  '/preRedeemtionPanVerification',
  logRequest(customerLogger),
  preRedeemtionPanVerification
);
router.get('/user/:id/documents', getUserDocuments);
router.post('/leads', getLeadsById);
router.post('/units', getUnits);
//** WALLET
router.post('/addWalletPoints', logRequest(adminLogger), addWalletPoints);
router.post('/getUnitDetails', getUnitDetails);
router.post(
  '/addWalletPointsOnFormSubmit',
  logRequest(adminLogger),
  addWalletPointsOnCustomerProfiling
);
// router.get("/customerBanks", getWalletBanksByUserId);
router.get('/walletBalance', getWalletBalanceByUserId);
router.get('/totalPoints', getTotalPointsByUserId);
router.get('/walletTransactions', getWalletTrasactionsByUserId);
router.post('/getWalletDetails', getWalletDetails);
// router.patch('/profile', logRequest(customerLogger), editProfile);
router.post('/AddBankAcount', logRequest(customerLogger), AddAccount);
// router.post(
//   '/redeemPointsUPITransaction',
//   logRequest(customerLogger),
//   processRedeemPointsUPITransaction
// );
router.post('/bankDetails', getBankDetails);
router.post(
  '/redeemPointsCaller',
  logRequest(customerLogger),
  // processRedeemPointsIMPSTransactionNew
  processRedeemCaller
);

// router.post('/redeemPointsIMPSCaller', logRequest(customerLogger), processRedeemIMPSCaller);
router.post('/verifyPan', verifySignUpCustomerPAN);
// router.post('/upload', uploadExcel.single('file'), uploadFile);
router.post('/inventory', getManualInventory);
router.post('/getAllLocationsPreferences', getAllLocationsPreferences);
router.post('/getAllProjectPreferences', getAllProjectPreferences);
router.post('/getAllAppratmentTypeOfLocation', getAllAppratmentTypeOfLocation);
router.post('/toggleProjectDisabledStatus', toggleProjectDisabledStatus);
router.post('/toggleApartmentDisabledStatus', toggleApartmentDisabledStatus);
router.put('/DeleteApratmentType', DeleteApratmentType);
router.post('/getAllApartmentAndBudget', getAllApartmentAndBudget);

router.post('/wings', getInventoryWings);
router.post('/getUnits', getInventoryUnit);
router.post('/checkContact', checkContactExists);

router.post('/addTroubleInPaymentQuery', addTroubleInPaymentQuery);
router.get('/getFinalRedeemableBalance', getFinalRedeemableBalance);
router.get('/getCustomerIsVerifiedStatus/:id', getCustomerIsVerifiedStatus);
router.get('/getAllUpcomingProjects', getAllUpcomingProjects);
router.get('/getUpcomingProjectById/:id', getUpcomingProjectById);

router.get('/getCustomerByAddress', getCustomerByAddress);

export default router;
