import { Router } from 'express';
import {
  addAdminUserProjects,
  getAllProjects,
  getWingsByProjectId,
  getUnitsByWingId,
  getAllRmByAdminId,
  getAllLeadsByRmId,
  getAllLeadsByAdminId,
  doItleterMsgApi,
  getAllRmAndLeadsById,
  getAllLeads,
  getRmDetailsById,
  getAllLeadsCountByRmId,
  getAllLocationsCount,
  updatePaymentQueryStatus,
  createAdminWithFile,
  editAdminWithFile,
  updateRMProjects,
  RMProfileWithFile,
  updateRMPassword,
  // manualSyncDailyInventoriesAndCustomers,
  getLeadsByUserId,
  getAllEmployees,
} from '../../controllers/AdminControllers/adminLoginController.js';
import {
  getAllCustomers,
  getAllRecentLogins,
  getCustomerDetails,
  saveProofOfNameBank,
  getExistingBankDetailsByUserId,
  resetCustomerDetails,
  editCustomerDetails,
  getSingupCustomers,
  getSignupCustomerDetails,
  getQueriesAndDetails,
  getQueriesAndDetailsForRm,
  getAllSignupCountforRM,
  getQueriesCountForRm,
  getAllRmCountByAdminId,
  getQueriesById,
  getAllCustomerCounts,
  getSignupCustomersCount,
  getAllQueriesCount,
  getAllCronNotification,
  markNotificationAsRead,
  getAllRmCustomers,
  distinctApartmentTypeAndBudgets,
  getDistinctSalesMangers,
  getDistinctProjectsFromSalesApp,
  addNewLocations,
  getExistingSMForProject,
  toggleSMStatus,
  addSMForProjectId,
  deleteSM,
  distinctProjectsPreference,
  distinctProjectLocations,
  getAllCustomerCountsByRmId,
  sendOtpUpdateCustomerData,
  updateCustomerData,
  getAllCustomerProfilies,
  getCustomerFormDetails,
  getSingupCustomerWithRmId,
  getAllRewardConfig,
  createConfig,
  editConfig,
  deleteConfigById,
  getAllRewardConfigCount,
  editAllConfig,
  createBulkConfig,
  getAllLeadRewardConfig,
  createLeadConfig,
  getAllLeadRewardConfigCount,
  getAllRecentLoginCount,
  getBankDetailsCutomersCount,
  getBankDetailsCutomers,
  deleteLeadConfigByConfigKey,
  getCustomerDetailForQuery,
  AddReferralBonusPoints,
  EditReferralBonusPoints,
  getLeadDetailsById,
  editBonusConfig,
  getAllRms,
  getPanAdhaarLinkedCheck,
  getPanAdhaarlinkStatusCounts,
  getAllRecentLoginsForRm,
  getRecentLoginCountByRm,
  surepassBankVerificationAndSaveDetails,
  reAssignRm,
  reAssignRmBulk,
  uploadBankProofDocument,
  fetchBankImagesBykeys,
  getCoapplicantDetails,
  // showCustomerContactsToCRM,
  addCommentToShowCustomerContacts,
  showAllCustomerContactsHistoryToCRM,
  crmCommentHistoryByCustomerId,
  downloadCustomerQueriesReport,
} from '../../controllers/AdminControllers/customerDataController.js';

import { getLogger, logRequest } from '../../middlewares/logger.js';
import {
  addUpcomingProject,
  deleteUpcomingProject,
  editUpcomingProject,
  getUpcomingProjectCount,
  toggleProjectStatus,
  uploadProjectImage,
} from '../../controllers/AdminControllers/upcomingProjectsController.js';
import {
  //AddEarlyRewardSlab,
  addNewPlanForEarlyRewardPlan,
  addPlanWithSlabs,
  createBulkLeadConfigsForEarlyReward,
  createLeadConfigForEarlyReward,
  editPlanWithSlabs,
  //editEarlyRewardSlab,
  getAllEarlyRewardConfig,
  //getAllEarlyRewardSlabs,
  getAllPlansInEarlyRewardPlan,
  getBulkDatesForEarlyRewardConfig,
  getDatesByConfigKeyandTypeForEarlyRewardConfig,
  getDistinctProjectsForEarlyReward,
  getDistinctUnitTypesbyBuId,
  getDistinctUnitTypesbyProjectName,
  getEarlyRewardConfigById,
  getInventoryHierarchyCombinationforEarlyReward,
  getSlabsByPlanId,
  toggleLeadConfigForEarlyReward,
  togglePlanStatus,
  updateLeadConfigForEarlyReward,
  //toggleEarlyRewardSlab,
} from '../../controllers/EarlyRewardControllers/earlyRewardController.js';
import {
  getGlobalLogsByTableAndId,
  getGlobalLogsByTable,
} from '../../controllers/LogController/logController.js';
import {
  addLeadsAndCreditPointsFromExcel,
  addLeadsFromExcelWithUnitBonus,
  // downloadSpecialInitialRedeemBonusTemplate,
  insertPointsFromExcel,
  sampleTemplate,
  searchInitialRedeemBonusFromExcel,
  searchLeadExcelForCreditPoints,
  updateLeadIds,
} from '../../utils/addLeadsFromExcel.js';
import { checkExistingPans, updatePans } from '../../cron/cron.js';
import { getEarlyPaymentRewardSummaryData } from '../../cron/demandInvoices.js';
// import { uploadAllLogsAsArchive } from '../../cron/uploadToS3.js';
import { syncCustomerLeadsFromSalesApp } from '../../controllers/customerControllers/walletController.js';
const adminLogger = getLogger('admin');
import multer from 'multer';
import { uploadAllLogsAsArchive } from '../../cron/uploadToS3.js';
import {
  addBenefitsStructure,
  addBonusStructure,
  deleteBenefits,
  deleteBonusStucture,
  editBenefits,
  editBonusStructure,
  getBenefitsByIdAndRole,
  getBonusStructureByIdAndRole,
  toggleBenefits,
  toggleBonusStructure,
  uploadBonusImage,
} from '../../controllers/AdminControllers/DynamicDocumentController.js';

const storage = multer.memoryStorage();
const upload = multer({ storage });

const router = Router();

router.post('/createAdmin', createAdminWithFile);

router.post('/getAllCustomerProfiles', getAllCustomerProfilies);
router.post('/updateRMDetails', logRequest(adminLogger), editAdminWithFile);
router.post('/uploadAllLogsAsArchive', logRequest(adminLogger), uploadAllLogsAsArchive);
router.post('/addProjects', addAdminUserProjects);
router.post('/getAllCustomers', getAllCustomers);
router.post('/updateRMProfile', logRequest(adminLogger), RMProfileWithFile);
router.post('/updateRMProject', logRequest(adminLogger), updateRMProjects);
router.post('/updateRMPassword', logRequest(adminLogger), updateRMPassword);
router.post('/getAllRecentLogins', getAllRecentLogins);
router.post('/getAllRecentLoginsForRm', getAllRecentLoginsForRm);
router.post('/getSignupCustomers', getSingupCustomers);
router.post('/getSingupCustomerWithRmId', getSingupCustomerWithRmId);
router.post('/getCustomerDetails', getCustomerDetails);
router.post('/getCoApplicantDetails', getCoapplicantDetails);
router.post('/saveProofOfNameBank', saveProofOfNameBank);
router.post('/getExistingBankDetailsByUserId', getExistingBankDetailsByUserId);
router.post('/resetCustomerDetails', resetCustomerDetails);
router.post('/sendOtpUpdateCustomerData', sendOtpUpdateCustomerData);
router.post('/updateCustomerData', updateCustomerData);
router.post('/getSignupCustomerDetails', getSignupCustomerDetails);
router.post('/editCustomerDetails', editCustomerDetails);
router.post('/fetchQueriesAndDetails', getQueriesAndDetails);
router.post('/getQueriesAndDetailsForRm', getQueriesAndDetailsForRm);
router.post('/getAllRewardConfig', getAllRewardConfig);
router.post('/createConfig', createConfig);
router.post('/editConfig', editConfig);
router.post('/editAllConfig', editAllConfig);
router.delete('/deleteConfigById/:rewardId', deleteConfigById);
router.delete('/deleteLeadConfigByConfigKey/:rewardId', deleteLeadConfigByConfigKey);
router.post('/createBulkConfig', createBulkConfig);
router.post('/getAllLeadRewardConfig', getAllLeadRewardConfig);
router.post('/createLeadConfig', createLeadConfig);

router.post('/getQueriesById', getQueriesById);
router.get('/getAllCustomerCounts', getAllCustomerCounts);
router.get('/getSignupCustomersCount', getSignupCustomersCount);
router.get('/getAllQueriesCount', getAllQueriesCount);
router.get('/getAllCronNotification', getAllCronNotification);
router.post('/markNotificationAsRead', markNotificationAsRead);
router.get('/getAllSignupCountforRM/:id', getAllSignupCountforRM);
router.get('/getQueriesCountForRm/:id', getQueriesCountForRm);
router.get('/getAllRmCountByAdminId/:id', getAllRmCountByAdminId);
router.get('/getAllProjects', getAllProjects);
router.get('/wings/:projectId', getWingsByProjectId);
router.get('/getAllRms', getAllRms);
router.get('/units/:wingId', getUnitsByWingId);
router.post('/reassign_rm', logRequest(adminLogger), reAssignRm);
router.post('/reassign_rm_bulk', logRequest(adminLogger), reAssignRmBulk);
router.post('/allrms', getAllRmByAdminId);
router.post('/all_leads', getAllLeadsByRmId);
router.post('/all_leads_For_Admin', getAllLeadsByAdminId);
router.post('/doItleterMsgApi', doItleterMsgApi);
router.get('/allrm_leads/:parentId', getAllRmAndLeadsById);
router.get('/all_leads', getAllLeads);
router.get('/rmdetails/:rmId', getRmDetailsById);
router.post('/distinctProjectLocations', distinctProjectLocations);
router.post('/distinctProjectsPreference', distinctProjectsPreference);
router.post('/distinctApartmentTypeAndBudgets', distinctApartmentTypeAndBudgets);
router.post('/addNewLocations', addNewLocations);
router.post('/getExistingSMForProject', getExistingSMForProject);
router.post('/toggleSMStatus', toggleSMStatus);
router.post('/addSMForProjectId', addSMForProjectId);
router.post('/deleteSM', deleteSM);
router.post('/getDistinctSalesMangers', getDistinctSalesMangers);
router.post('/getDistinctProjectsFromSalesApp', getDistinctProjectsFromSalesApp);
router.post('/getAllRmCustomers', getAllRmCustomers);
router.get('/rmcustcounts/:id', getAllCustomerCountsByRmId);
router.get('/all_leads_count/:rmId', getAllLeadsCountByRmId);
router.get('/getAllLocationsCount', getAllLocationsCount);
router.post('/customerProfilingDetails', getCustomerFormDetails);
router.get('/getAllRewardConfigCount', getAllRewardConfigCount);
router.get('/getAllLeadRewardConfigCount', getAllLeadRewardConfigCount);
router.get('/getAllRecentLoginCount', getAllRecentLoginCount);
router.get('/getBankDetailsCutomersCount', getBankDetailsCutomersCount);
router.post('/getBankDetailsCutomers', getBankDetailsCutomers);
router.post('/getCustomerDetailForQuery', getCustomerDetailForQuery);
router.post('/updatePaymentQueryStatus', logRequest(adminLogger), updatePaymentQueryStatus);
router.post('/AddReferralBonusPoints', AddReferralBonusPoints);
router.post('/EditReferralBonusPoints', EditReferralBonusPoints);
router.post('/getLeadDetailsById', getLeadDetailsById);
router.post('/editBonusConfig', editBonusConfig);
router.get('/getAllRecentLoginCountByRm', getRecentLoginCountByRm);
router.get('/pan-aadhaar-link-status', getPanAdhaarLinkedCheck);
router.get('/getAllEmployees', getAllEmployees);
// router.post('/manual-sync-daily', manualSyncDailyInventoriesAndCustomers); // Change the URI from '/admin' to '/api/cron' to increase the execution timeout.
// Upcoming Projects APIs for Admin
router.post('/addUpcomingProject', uploadProjectImage, addUpcomingProject);
router.put('/editUpcomingProject', uploadProjectImage, editUpcomingProject);
router.delete('/deleteUpcomingProject/:id', deleteUpcomingProject);
router.get('/getUpcomingProjectCount', getUpcomingProjectCount);
router.patch('/toggleUpcomingProjectStatus/:id', toggleProjectStatus);
router.get('/getPanAdhaarlinkStatusCounts', getPanAdhaarlinkStatusCounts);
router.post('/getUserLeads', getLeadsByUserId);
router.post('/surepassBankVerificationAndSaveDetails', surepassBankVerificationAndSaveDetails);

//Early Reward Config Routes
router.post('/getAllEarlyRewardConfig', getAllEarlyRewardConfig);
router.get('/getDistinctProjectsForEarlyReward', getDistinctProjectsForEarlyReward);
router.get('/getDistinctUnitTypesbyProjectName', getDistinctUnitTypesbyProjectName);
router.post('/getDistinctUnitTypesbyBuId', getDistinctUnitTypesbyBuId);
// router.post('/getAllEarlyRewardSlabs', getAllEarlyRewardSlabs);
// router.post('/addEarlyRewardSlab', AddEarlyRewardSlab);
// router.post('/editEarlyRewardSlab', editEarlyRewardSlab);
// router.post('/toggleEarlyRewardSlab', toggleEarlyRewardSlab);
router.get('/getAllPlansInEarlyRewardPlan', getAllPlansInEarlyRewardPlan);
router.post('/getSlabsByPlanId', getSlabsByPlanId);

router.post('/addPlanWithSlabs', addPlanWithSlabs);
router.post('/editPlanWithSlabs', editPlanWithSlabs);
router.post('/toggleEarlyRewardPlanStatus', togglePlanStatus);
router.get(
  '/getInventoryHierarchyCombinationforEarlyReward/:buId',
  getInventoryHierarchyCombinationforEarlyReward
);
router.post('/addNewPlanForEarlyRewardPlan', addNewPlanForEarlyRewardPlan);
router.post('/createLeadConfigForEarlyReward', createLeadConfigForEarlyReward);
router.post('/updateLeadConfigForEarlyReward', updateLeadConfigForEarlyReward);
router.post('/toggleLeadConfigForEarlyReward', toggleLeadConfigForEarlyReward);
router.get('/getEarlyRewardConfigById/:reward_config_id', getEarlyRewardConfigById);
router.post(
  '/getDatesByConfigKeyandTypeForEarlyRewardConfig',
  getDatesByConfigKeyandTypeForEarlyRewardConfig
);
router.post('/createBulkLeadConfigsForEarlyReward', createBulkLeadConfigsForEarlyReward);

//get data from global log by table name and id
router.post('/getGlobalLogsByTableAndId', getGlobalLogsByTableAndId);
router.post('/getGlobalLogsByTable', getGlobalLogsByTable);
router.post('/getBulkDatesForEarlyRewardConfig', getBulkDatesForEarlyRewardConfig);

router.post('/updateLeadIds', logRequest(adminLogger), updateLeadIds);
router.post('/updatePans', logRequest(adminLogger), updatePans);
router.post('/checkExistingPans', checkExistingPans);

// special_inital_redeeem_bonus
router.post(
  '/insertPointsFromExcel',
  upload.single('file'),
  logRequest(adminLogger),
  insertPointsFromExcel
);

router.post(
  '/searchInitialRedeemBonus',
  upload.single('file'),
  logRequest(adminLogger),
  searchInitialRedeemBonusFromExcel
);

router.post('/sampleTemplate', logRequest(adminLogger), sampleTemplate);

// Is manual 2
router.post(
  '/addLeadsFromExcelWithUnitBonus',
  upload.single('file'),
  logRequest(adminLogger),
  addLeadsFromExcelWithUnitBonus
);

// Is manual 3
router.post(
  '/addLeadsAndCreditPointsFromExcel',
  upload.single('file'),
  logRequest(adminLogger),
  addLeadsAndCreditPointsFromExcel
);

router.post(
  '/searchLeadExcelForCreditPoints',
  upload.single('file'),
  logRequest(adminLogger),
  searchLeadExcelForCreditPoints
);

router.get('/getEarlyPaymentRewardSummary', getEarlyPaymentRewardSummaryData);

router.post('/addLeadsOnRmAppove', syncCustomerLeadsFromSalesApp);
router.post('/uploadBankProofDocument', uploadBankProofDocument);
router.post('/fetchBankImagesBykeys', fetchBankImagesBykeys);

//Dynamic Bonus Structure
router.post('/addBonusStructure', uploadBonusImage, addBonusStructure);
router.post('/getBonusStructureByIdAndRole', getBonusStructureByIdAndRole);
router.post('/editBonusStructure', uploadBonusImage, editBonusStructure);
router.post('/toggleBonusStructure', toggleBonusStructure);
router.delete('/deleteBonusStucture/:id', deleteBonusStucture);

//Dynamic Benefits
router.post('/addBenefits', uploadBonusImage, addBenefitsStructure);
router.post('/getBenefitsByIdAndRole', getBenefitsByIdAndRole);
router.post('/editBenefits', uploadBonusImage, editBenefits);
router.post('/toggleBenefits', toggleBenefits);
router.delete('/deleteBenefits/:id', deleteBenefits);

//CRM
// router.post('/showCustomerContactsToCRM', showCustomerContactsToCRM);
router.post('/crmCommentHistoryByCustomerId', crmCommentHistoryByCustomerId);
router.post('/addCommentToShowCustomerContacts', addCommentToShowCustomerContacts);
router.post('/showAllCustomerContactsHistoryToCRM', showAllCustomerContactsHistoryToCRM);
router.post('/downloadCustomerQueriesReport', downloadCustomerQueriesReport);
export default router;
