import express from 'express';
import {
  fetchFosBankImagesBykeys,
  getAdhaarPanStatusCount,
  getAllFos,
  // getAllFosBankDetails,
  getAllLeads,
  getAllotmentsCount,
  getAllQueries,
  getFosAllotments,
  getFosAllotmentsApproved,
  getFosBankDetails,
  getFosBankDetailsCount,
  getFosCount,
  getFosDetailsById,
  getFosExistingBankDetailsByFosUserId,
  // getFosDetailsForQuery,
  // getFosDistinctProjects,
  getFosLeadsById,
  getFosLeadStatuses,
  getFosQueryById,
  getFosS3UploadUrl,
  // getFosUnitsByWing,
  // getFosWingsByProject,
  getLeadAllotmentsByFosLeadId,
  getLeadRewardConfigCount,
  getLeadsCount,
  getPanAadhaarLinkStatus,
  getQueriesCount,
  saveFosProofOfNameBank,
  updateFosPaymentQueryStatus,
  uploadFosBankProofDocument,
} from '../../controllers/fosAdminController/fosAdminController.js';
import {
  addFosReferralBonusPoints,
  blackListFOSById,
  createFosLeadBulkConfig,
  createFosLeadConfig,
  deleteFosLeadConfigByConfigKey,
  editFosLeadConfig,
  editFosReferralBonusPoints,
  getDatesByConfigKeyandTypeForFosLead,
  getDistinctProjectsForFos,
  getDistinctTypesForFos,
  getDistinctUnitTypeByWingForFos,
  getFosDatesForBulkConfig,
  getFosLeadDetailsById,
  getFosLeadRewardConfig,
  getFosLeadRewardConfigCount,
  getFosReferralLevelBonusPoints,
  getReferralBonusPointsPlansByUnitTypeForFos,
  getUnitConfigMappings,
  // getInventoryHierarchyDataByProjectForFos,
  getWingsNameByProjectIdForFos,
} from '../../controllers/fosAdminController/fosRewardConfigController.js';
import { syncDailyFosAllotmentsFromFarvision } from '../../cron/cron.js';

const router = express.Router();

// Route: POST /api/foswallet/getAllFos
// Description: Fetch paginated, filtered, searched list of FOS records (approved & not approved)
router.post('/getAllFos', getAllFos);
// router.post('/getAllFosBankDetails', getAllFosBankDetails);
router.get('/fosDetails/:fosId', getFosDetailsById);
router.get('/fosLeads/:fosId', getFosLeadsById);
router.get('/fosleads', getAllLeads);
router.get('/fosleads/:fosLeadId/allotments', getLeadAllotmentsByFosLeadId);
router.get('/getAllQueries', getAllQueries);
router.post('/getFosQueryById', getFosQueryById);
// router.post('/getFosDetailsForQuery', getFosDetailsForQuery);
router.post('/updateFosPaymentQueryStatus', updateFosPaymentQueryStatus);
// router.get('/getDistinctProjects', getFosDistinctProjects);
// router.post('/getWingsByProject', getFosWingsByProject);
// router.post('/getUnitsByWing', getFosUnitsByWing);
router.post('/fos-bank-details', getFosBankDetails);
router.post('/fos-allotments', getFosAllotments);
router.post('/fos-allotments-approved', getFosAllotmentsApproved);
router.get('/pan-aadhaar-link-status', getPanAadhaarLinkStatus);
router.get('/leads/statuses', getFosLeadStatuses);

// Count-only APIs
router.get('/count/fos', getFosCount);
router.get('/count/leads', getLeadsCount);
router.get('/count/lead-allotments', getAllotmentsCount);
router.get('/count/queries', getQueriesCount);
router.get('/count/fos-bank-details', getFosBankDetailsCount);
router.get('/count/lead-reward-config', getLeadRewardConfigCount);
router.get('/count/adhaar-pan-status', getAdhaarPanStatusCount);
router.post('/getFosLeadRewardConfig', getFosLeadRewardConfig);
router.post('/createFosLeadConfig', createFosLeadConfig);
router.post('/createFosLeadBulkConfig', createFosLeadBulkConfig);
router.get('/getFosDatesForBulkConfig', getFosDatesForBulkConfig);
router.post('/editFosLeadConfig', editFosLeadConfig);
router.delete('/deleteFosLeadConfigByConfigKey/:rewardId', deleteFosLeadConfigByConfigKey);
router.get('/count/getFosLeadRewardConfigCount', getFosLeadRewardConfigCount);
router.post('/addFosReferralBonusPoints', addFosReferralBonusPoints);
router.post('/editFosReferralBonusPoints', editFosReferralBonusPoints);
router.post('/getFosReferralLevelBonusPoints', getFosReferralLevelBonusPoints);
router.post('/getFosConfigKeyForUnit', getUnitConfigMappings);
router.get('/getDistinctProjectsForFos', getDistinctProjectsForFos);
router.get('/getDistinctTypesForFos', getDistinctTypesForFos);
router.get('/getWingsNameByProjectIdForFos', getWingsNameByProjectIdForFos);
router.get('/getDistinctUnitTypeByWingForFos', getDistinctUnitTypeByWingForFos);
router.post('/getDatesByConfigKeyandTypeForFosLead', getDatesByConfigKeyandTypeForFosLead);
router.post(
  '/getReferralBonusPointsPlansByUnitTypeForFos',
  getReferralBonusPointsPlansByUnitTypeForFos
);
router.get('/getFosLeadDetailsById', getFosLeadDetailsById);
router.delete('/deleteFosLeadConfigByConfigKey/:rewardId', deleteFosLeadConfigByConfigKey);
router.post('/getFosExistingBankDetailsByFosUserId', getFosExistingBankDetailsByFosUserId);
router.post('/saveFosProofOfNameBank', saveFosProofOfNameBank); //uploadFosBankProof
router.post('/getS3UploadUrl', getFosS3UploadUrl);
router.post('/uploadFosBankProofDocument', uploadFosBankProofDocument);
router.post('/sync-fos-allotments-from-farvision', syncDailyFosAllotmentsFromFarvision);
router.post('/fetchFosBankImagesBykeys', fetchFosBankImagesBykeys);
router.post('/blacklistFosById', blackListFOSById);
export default router;
