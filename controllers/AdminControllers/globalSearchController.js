import {
  getAllRmCustomers,
  getAllRecentLogins,
  getAllLeadsByRmId,
  getAllCustomers,
  getAllLeadsByAdminId,
  getSingupCustomers,
  getQueriesAndDetails,
  getBankDetailsCustomers,
  getAllRmByAdminId,
  getSalesAppCustomers,
} from '../../services/searchService.js';
// ✅ use import, not require

export const globalSearch = async (req, res) => {
  const { searchTerm, user } = req.body;
  let results = [];

  try {
    if (!searchTerm || !user) {
      return res.status(400).json({ message: 'Missing searchTerm or user object' });
    }

    const normalizedTerm = searchTerm?.toLowerCase().trim();
    const role = user?.role?.toLowerCase();

    if (role === 'rm') {
      if (normalizedTerm.includes('customer')) {
        results = await getAllRmCustomers({ searchTerm: normalizedTerm, user });
      } else if (normalizedTerm.includes('login')) {
        results = await getAllRecentLogins({ searchTerm: normalizedTerm });
      } else if (normalizedTerm.includes('lead')) {
        results = await getAllLeadsByRmId({ id: user.id, searchTerm: normalizedTerm });
      }
    } else if (['admin', 'super admin'].includes(role)) {
      if (normalizedTerm.includes('customer')) {
        results = await getAllCustomers({ searchTerm: normalizedTerm });
      } else if (normalizedTerm.includes('login')) {
        results = await getAllRecentLogins({ searchTerm: normalizedTerm });
      } else if (normalizedTerm.includes('lead')) {
        results = await getAllLeadsByAdminId({ id: user.id, searchTerm: normalizedTerm });
      } else if (normalizedTerm.includes('signup')) {
        results = await getSingupCustomers({ searchTerm: normalizedTerm });
      } else if (normalizedTerm.includes('query')) {
        results = await getQueriesAndDetails({ searchTerm: normalizedTerm });
      } else if (normalizedTerm.includes('bank details')) {
        results = await getBankDetailsCustomers({ searchTerm: normalizedTerm });
      } else if (normalizedTerm.includes('rm')) {
        results = await getAllRmByAdminId({ searchTerm: normalizedTerm });
      }
    } else if (role === 'sales' || normalizedTerm.includes('sales')) {
      results = await getSalesAppCustomers({ searchTerm: normalizedTerm });
    } else {
      return res.status(403).json({ message: `Unauthorized or unsupported role: ${user.role}` });
    }

    return res.status(200).json(results);
  } catch (error) {
    console.error('🔴 Global Search Error:', error.stack || error.message);
    res.status(500).json({ message: 'Search failed', error: error.message });
  }
};
// import {
//   getAllRmCustomers,
//   getAllRecentLogins,
//   getAllLeadsByRmId,
//   getAllCustomers,
//   getAllLeadsByAdminId,
//   getSingupCustomers,
//   getQueriesAndDetails,
//   getBankDetailsCustomers,
//   getAllRmByAdminId,
//   getSalesAppCustomers,
// } from '../../services/searchService.js';
// // ✅ use import, not require

// export const globalSearch = async (req, res) => {
//   const { searchTerm, user } = req.body;
//   let results = [];

//   try {
//     if (!searchTerm || !user) {
//       return res.status(400).json({ message: 'Missing searchTerm or user object' });
//     }

//     const normalizedTerm = searchTerm?.toLowerCase().trim();
//     const role = user?.role?.toLowerCase();

//     if (role === 'rm') {
//       if (normalizedTerm.includes('customer')) {
//         results = await getAllRmCustomers({ searchTerm: normalizedTerm, user });
//       } else if (normalizedTerm.includes('login')) {
//         results = await getAllRecentLogins({ searchTerm: normalizedTerm });
//       } else if (normalizedTerm.includes('lead')) {
//         results = await getAllLeadsByRmId({ id: user.id, searchTerm: normalizedTerm });
//       }
//     } else if (['admin', 'super admin'].includes(role)) {
//       if (normalizedTerm.includes('customer')) {
//         results = await getAllCustomers({ searchTerm: normalizedTerm });
//       } else if (normalizedTerm.includes('login')) {
//         results = await getAllRecentLogins({ searchTerm: normalizedTerm });
//       } else if (normalizedTerm.includes('lead')) {
//         results = await getAllLeadsByAdminId({ id: user.id, searchTerm: normalizedTerm });
//       } else if (normalizedTerm.includes('signup')) {
//         results = await getSingupCustomers({ searchTerm: normalizedTerm });
//       } else if (normalizedTerm.includes('query')) {
//         results = await getQueriesAndDetails({ searchTerm: normalizedTerm });
//       } else if (normalizedTerm.includes('bank details')) {
//         results = await getBankDetailsCustomers({ searchTerm: normalizedTerm });
//       } else if (normalizedTerm.includes('rm')) {
//         results = await getAllRmByAdminId({ searchTerm: normalizedTerm });
//       }
//     } else if (role === 'sales' || normalizedTerm.includes('sales')) {
//       results = await getSalesAppCustomers({ searchTerm: normalizedTerm });
//     } else {
//       return res.status(403).json({ message: `Unauthorized or unsupported role: ${user.role}` });
//     }

//     return res.status(200).json(results);
//   } catch (error) {
//     console.error('🔴 Global Search Error:', error.stack || error.message);
//     res.status(500).json({ message: 'Search failed', error: error.message });
//   }
// };
