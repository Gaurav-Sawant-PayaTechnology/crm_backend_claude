import { Router } from 'express';
import {
  getDistinctProjectsForRm,
  getDistinctProjectsAndWingsForEditRM,
  getDistinctUnitTypes,
  getDistinctProjects,
  getDistinctWings,
  getDistinctWingsAdmin,
  getDatesByProjectIdandTypeForBonus,
  getDistinctTypes,
  getInventoryHierarchy,
  getInventoryHierarchyCombination,
  getDatesByConfigKeyandTypeForLead,
  getDistinctWingsFromInventory,
  getDistinctUnitTypeByWingFromInventory,
  getDistinctProjectsInventoryForBonus,
  getDistinctProjectsInventoryForLead,
  getDatesForBulkConfig,
  getReferralBonusPointsPlansByUnitType,
  getUnitTypeForReferralBonusPoints,
  getReferralLevelBonusPoints,
  getReferralBonusPointsPlansById,
} from '../../controllers/customerControllers/projectsController.js';

const router = Router();
router.get('/unasynedProjectsForRm', getDistinctProjectsForRm);
router.get('/distinctProjects', getDistinctProjects);
router.post('/wings', getDistinctWings);
router.post('/units', getDistinctUnitTypes);
router.post('/getDistinctWingsAdmin', getDistinctWingsAdmin);
router.get('/getDistinctProjectsAndWingsForEditRM/:rmId', getDistinctProjectsAndWingsForEditRM);
router.post('/getDatesByProjectIdandTypeForBonus', getDatesByProjectIdandTypeForBonus);
router.get('/getDistinctTypes', getDistinctTypes);
router.get('/getInventoryHierarchy/:buId', getInventoryHierarchy);
router.get('/getInventoryHierarchyCombination/:buId', getInventoryHierarchyCombination);
router.post('/getDatesByConfigKeyandTypeForLead', getDatesByConfigKeyandTypeForLead);
router.post('/getDistinctWingsByProjectFromInventory', getDistinctWingsFromInventory);
router.post('/getDistinctUnitTypeByWingFromInventory', getDistinctUnitTypeByWingFromInventory);
router.post('/getDistinctProjectsInventoryForBonus', getDistinctProjectsInventoryForBonus);
router.post('/getDistinctProjectsInventoryForLead', getDistinctProjectsInventoryForLead);
router.get('/getDatesForBulkConfig', getDatesForBulkConfig);
router.post('/getReferralBonusPointsPlansByUnitType', getReferralBonusPointsPlansByUnitType);
router.get('/getUnitTypeForReferralBonusPoints', getUnitTypeForReferralBonusPoints);
router.post('/getReferralLevelBonusPoints', getReferralLevelBonusPoints);
router.post('/getReferralBonusPointsPlansById', getReferralBonusPointsPlansById);
export default router;
