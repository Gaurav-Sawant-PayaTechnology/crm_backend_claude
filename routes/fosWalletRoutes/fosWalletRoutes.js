import { Router } from 'express';
import {
  addFosTroubleInPaymentQuery,
  fosAddBankAccount,
  fosPreRedeemtionPanVerification,
  fosRedeemCaller,
  fosRedeemPointsIMPSTransaction,
  fosRedeemPointsUPITransaction,
  getFosBankAccountsByFosUUID,
} from '../../controllers/fosControllers/fosController.js';
import {
  getFosFinalRedeemableBalance,
  getTotalPointsByFosId,
  getWalletBalanceByFosId,
  getWalletTrasactionsByFosId,
} from '../../controllers/fosControllers/fosWalletController.js';
import { fosLogRequest, getFosLogger } from '../../middlewares/fosMiddlewares/fosLogger.js';
const fosLogger = getFosLogger('fos');

import fosEwalletSalesAppMiddleware from '../../middlewares/fosEwalletSalesAppMiddleware.js';
import {
  fosSyncLeadAllotment,
  fosSyncLeads,
  fosSyncLeadStatus,
  syncFos,
  syncFOSFromSalesApp,
  syncFosLeadAllotmentsFromSalesApp,
  syncFosLeadsFromSalesApp,
  syncSingleFosAllotmentFromSalesApp,
} from '../../controllers/fosControllers/fosSyncController.js';
import {
  fos_verifyAgreementDoneFromFarvisionForSelectedAllotments,
  getApprovedFosDropdown,
  getAvailableUnitTypes,
  getRewardAmountByFarvisionUnitId,
  insertUnitconfigforfos,
  transferFosCreditPoints,
  updateUnitconfigforfos,
} from '../../fosCreditLeadAgreementPoints/fosCreditLeadAgreementPointsForSelectedAllotments.js';

const fosWalletRoutes = Router();

fosWalletRoutes.post('/addFOSBankAccount', fosAddBankAccount);
fosWalletRoutes.post('/fosRedeemPointsIMPSTransaction', fosRedeemPointsIMPSTransaction);
fosWalletRoutes.post('/fosRedeemPointsUPITransaction', fosRedeemPointsUPITransaction);
fosWalletRoutes.get('/getFosFinalRedeemableBalance', getFosFinalRedeemableBalance);
fosWalletRoutes.get('/fosWalletBalance', getWalletBalanceByFosId);
fosWalletRoutes.get('/fosTotalPoints', getTotalPointsByFosId);
fosWalletRoutes.get('/fosWalletTransactions', getWalletTrasactionsByFosId);

//sync fos function to sync through salesapp function
fosWalletRoutes.post('/fos_sync', fosEwalletSalesAppMiddleware, syncFos); //syncfos from salesapp
// fosWalletRoutes.post('/sync/syncFosApprovalStatus',fosEwalletSalesAppMiddleware,syncFosApprovalStatus); //updated fos status
fosWalletRoutes.post('/sync/fosSyncLeads', fosEwalletSalesAppMiddleware, fosSyncLeads); //leads synced from salesapp
fosWalletRoutes.post(
  '/sync/fosSyncLeadAllotmentDetails',
  fosEwalletSalesAppMiddleware,
  fosSyncLeadAllotment
);
fosWalletRoutes.post('/sync/fosSyncLeadStatus', fosEwalletSalesAppMiddleware, fosSyncLeadStatus);

//sync fos,lead,lead allotments directly from salesapp pgadmin

// -----UNCOMMENT BELOW THREE ROUTES FOR MANUAL BULK SYNC FROM SALESAPP TO FOS-----
fosWalletRoutes.post('/sync/fosSyncSandboxFOS', syncFOSFromSalesApp);
fosWalletRoutes.post('/sync/fosSyncSandboxLead', syncFosLeadsFromSalesApp);
fosWalletRoutes.post('/sync/fosSyncSandboxLeadAllotment', syncFosLeadAllotmentsFromSalesApp);
fosWalletRoutes.post(
  '/sync/syncSingleFosAllotmentFromSalesApp',
  syncSingleFosAllotmentFromSalesApp
);
//to add points to selected allotments
fosWalletRoutes.post(
  '/addPointsToSelectedAllotments',
  fos_verifyAgreementDoneFromFarvisionForSelectedAllotments
);

fosWalletRoutes.post('/transferFosCreditPoints', transferFosCreditPoints);
fosWalletRoutes.get('/getApprovedFosDropdown', getApprovedFosDropdown);

//to insert for new unit_type with config_key
fosWalletRoutes.post('/insetUnitTypeForFOSConfigKey', insertUnitconfigforfos);
fosWalletRoutes.post('/updateUnitTypeForFOSConfigKey', updateUnitconfigforfos);
fosWalletRoutes.get('/getAvailableUnitTypes', getAvailableUnitTypes);
fosWalletRoutes.get('/getRewardAmountByFarvisionUnitId', getRewardAmountByFarvisionUnitId);

fosWalletRoutes.post('/addFosTroubleInPaymentQuery', addFosTroubleInPaymentQuery);
fosWalletRoutes.get('/getFosBankAccountsByFosUUID', getFosBankAccountsByFosUUID);

fosWalletRoutes.post(
  '/fosPreRedeemtionPanVerification',
  fosLogRequest(fosLogger),
  fosPreRedeemtionPanVerification
);
fosWalletRoutes.post('/fosRedeemPointsCaller', fosLogRequest(fosLogger), fosRedeemCaller);
//logRequest(adminLogger),
export default fosWalletRoutes;
