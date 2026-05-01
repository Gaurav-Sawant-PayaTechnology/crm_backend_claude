import axios from 'axios';
import dotenv from 'dotenv';
import sql from 'mssql';
import cron from 'node-cron';
import winston from 'winston';
import connectToDatabase from '../db/dbConfig.js';
import connectToLiveDatabase from '../db/dbLiveConfig.js';
import addLeadToSalesApp from '../utils/addLeadToSalesApp.js';
import { logGlobalEvent } from '../controllers/LogController/logController.js';
import bcrypt from 'bcrypt';
import { normalizeMobileNumberWithlibPhoneNumber } from '../utils/validateMobileNumber.js';
import { parsePhoneNumberFromString } from 'libphonenumber-js';
dotenv.config();
import connectToFosDatabase from '../db/dbFOSConfig.js';
import {
  syncFOSFromSalesApp,
  syncFosLeadAllotmentsFromSalesApp,
  syncFosLeadsFromSalesApp,
} from '../controllers/fosControllers/fosSyncController.js';
import { calculateAsyncTotalRedeemablePointsForAllUsers } from '../controllers/customerControllers/walletController.js';

const logger = winston.createLogger({
  level: 'info',
  format: winston.format.combine(
    winston.format.timestamp(),
    winston.format.printf(({ timestamp, level, message }) => `${timestamp} [${level}]: ${message}`)
  ),
  transports: [
    new winston.transports.File({
      filename: 'logs/dailySyncCronSuccessLog.log',
      level: 'info',
    }),
    new winston.transports.File({
      filename: 'logs/dailySyncCronErrorLog.log',
      level: 'error',
    }),
  ],
});

export const updatePans = async (req, res) => {
  const { user_id, user_role, password, pans } = req.body;

  const hardcodedHash = process.env.LOCAL_FUNCTION_PASSWORD;
  let panNotFound;
  // Validate request input
  if (!user_id || !user_role || !password) {
    return res.status(400).json({
      success: false,
      message: 'user_id, user_role, and password are required.',
    });
  }

  if (!pans || typeof pans !== 'string') {
    return res.status(400).json({
      success: false,
      message:
        'Invalid request. Please provide a comma-separated string of PANs in the pans field.',
    });
  }

  const panList = pans
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);

  if (panList.length === 0) {
    return res.status(400).json({
      success: false,
      message: 'No valid PANs found in the request.',
    });
  }

  // Validate password using bcrypt
  const isPasswordValid = await bcrypt.compare(password, hardcodedHash);
  if (!isPasswordValid) {
    return res.status(401).json({
      success: false,
      message: 'Invalid password. Unauthorized access.',
    });
  }

  const sourcePool = await connectToLiveDatabase();
  const destinationPool = await connectToDatabase();
  // console.log('PAN update API called for PANs:', panList);
  // console.log('pans in query:', `${panList.map((p) => `'${p}'`).join(',')}`);

  const startTime = Date.now();
  let updatedId = null;
  let requestData = null;
  let responseData = null;
  const results = [];

  try {
    //Fetch PAN and Booking IDs from source DB
    const result = await sourcePool.request().query(`
      SELECT 
          BU.Id AS BookingId,
          COALESCE(C.PAN, C.UDF_16) AS PAN
      FROM crm.bookingcustomerdetail A WITH (NOLOCK)
      INNER JOIN (
          SELECT MAX(ID) ID, Tenantid, Buid, customerid, applicationid, CustomerType
          FROM crm.bookingcustomerdetail WITH (NOLOCK)
          WHERE tenantid = 75
          GROUP BY customerid, applicationid, CustomerType, TenantId, Buid
          HAVING SUM([Status]) = 1
      ) B ON B.ID = A.ID AND B.TenantId = A.Tenantid
      INNER JOIN CRM.Customer C WITH (NOLOCK) ON C.Id = A.CustomerId
      INNER JOIN CRM.Booking BU WITH (NOLOCK) ON BU.ApplicationId = A.ApplicationId
      INNER JOIN CRM.BookingApplication AP WITH (NOLOCK) ON AP.Id = A.ApplicationId
      INNER JOIN CRM.UnitAgreement AG ON AG.BookingId = BU.Id
      WHERE (BU.IsCancelled IS NULL OR BU.IsCancelled = 0)
        AND (AP.ApplicationCancelled IS NULL OR AP.ApplicationCancelled = 0)
        AND (AG.AgreementDate IS NOT NULL AND AG.AgreementDate != '')
        AND (AG.RegistrationNo IS NOT NULL AND AG.RegistrationNo != '')
        AND A.CustomerType = 'A'
        AND BU.PrimaryUnitId NOT IN (2299366, 2299935, 10371136)
        AND COALESCE(C.PAN, C.UDF_16) IN (${panList.map((p) => `'${p}'`).join(',')})
    `);

    const bookings = result?.recordset;

    const foundPANs = bookings.map((b) => b.PAN?.toUpperCase());

    panNotFound = panList.filter((pan) => !foundPANs.includes(pan?.toUpperCase()));

    // console.log('bookings----->', bookings);
    // console.log(`Found ${bookings?.length} bookings with PANs to update.`);

    // 2️⃣ Loop through each record and update destination DB
    for (const row of bookings) {
      const { BookingId, PAN } = row;

      const updateStartTime = Date.now();
      requestData = JSON.stringify(row) || null;
      try {
        // 1️⃣ Check if this PAN exists in the customers table
        const customerCheck = await destinationPool.request().input('PAN', sql.VarChar, PAN).query(`
          SELECT TOP 1 id AS customer_id
          FROM [customers]
          WHERE PAN = @PAN
        `);

        const customerRecord = customerCheck?.recordset[0];
        const customerId = customerRecord ? customerRecord?.customer_id : 23777;
        const isDefaultCustomer = !customerRecord ? true : false;

        // 2️⃣ Update both PAN and customer_id in the customer_bookings_units table
        const panUpdateResult = await destinationPool
          .request()
          .input('PAN', sql.VarChar, PAN)
          .input('BookingId', sql.Int, BookingId)
          .input('CustomerId', sql.Int, customerId).query(`
          UPDATE [customer_bookings_units]
          SET PAN = @PAN, customer_id = @CustomerId
          OUTPUT
            INSERTED.id as updated_id,
            DELETED.PAN AS old_pan,
            DELETED.customer_id AS old_customer_id,
            INSERTED.PAN AS new_pan,
            INSERTED.customer_id AS new_customer_id
          WHERE fv_booking_id = @BookingId  
        `);

        // console.log(` Updated BookingId ${BookingId} with PAN ${PAN} and CustomerId ${customerId}`);
        logger.info(` Updated BookingId ${BookingId} with PAN ${PAN} and CustomerId ${customerId}`);

        updatedId = panUpdateResult?.recordset?.[0]?.updated_id || null;
        responseData = JSON.stringify(panUpdateResult?.recordset?.[0]) || null;

        const loggerSuccessBody = {
          application: 'ReferralApp', //'InternalService' 'LocalSyncApp' 'LocalTask' ''
          environment: process.env.NODE_ENV || 'development',
          correlation_id: null,
          user_id: user_id,
          user_role: user_role,
          event_type: 'PAN_CORRECTION',
          entity_type: 'customer_bookings_units',
          entity_id: updatedId,
          action: 'UPDATE_PAN',
          request_data: requestData,
          response_data: responseData,
          old_values: JSON.stringify({
            PAN: panUpdateResult?.recordset?.[0]?.old_pan,
            customer_id: panUpdateResult?.recordset?.[0]?.old_customer_id,
          }),
          new_values: JSON.stringify({
            PAN: panUpdateResult?.recordset?.[0]?.new_pan,
            customer_id: panUpdateResult?.recordset?.[0]?.new_customer_id,
          }),
          status_code: 200,
          duration_ms: Date.now() - updateStartTime,
          remarks: isDefaultCustomer
            ? `Customer not found in the customer table for PAN: ${PAN}; updated with default Customer ID: 23777.`
            : 'PAN updated as per Farvision record.',
          severity: 'INFO',
          changed_by: 'system',
        };

        await logGlobalEvent(loggerSuccessBody);

        results.push({
          BookingId,
          PAN,
          customerId,
          status: 'success',
          remarks: loggerSuccessBody?.remarks,
          isDefaultCustomer,
        });
      } catch (innerErr) {
        console.error(` Error updating PAN for BookingId ${row.BookingId}:`, innerErr.message);

        const loggeErrorBody = {
          application: 'ReferralApp',
          environment: process.env.NODE_ENV || 'development',
          correlation_id: null,
          user_id: user_id,
          user_role: user_role,
          event_type: 'PAN_CORRECTION',
          entity_type: 'customer_bookings_units',
          entity_id: updatedId || null,
          action: 'UPDATE_PAN',
          request_data: requestData,
          response_data: responseData,
          status_code: 500,
          duration_ms: Date.now() - startTime,
          error_message: innerErr.message,
          remarks: 'Failed to update PAN as per Farvision record.',
          severity: 'ERROR',
          changed_by: 'system',
        };

        await logGlobalEvent(loggeErrorBody);

        results.push({
          BookingId: row.BookingId,
          PAN: row.PAN,
          status: 'failed',
          error: innerErr.message,
        });
      }
    }

    // console.log('✅ PAN update process completed successfully.');
    logger.info('✅ PAN update process completed successfully.');

    res.status(200).json({
      success: true,
      message: 'PAN update process completed.',
      total: results.length,
      panNotFound,
      updated: results.filter((r) => r.status === 'success').length,
      failed: results.filter((r) => r.status === 'failed').length,
      defaultCustomerCount: results.filter((r) => r.isDefaultCustomer === true).length,
      data: results,
      duration_ms: Date.now() - startTime,
    });
  } catch (err) {
    console.error(' Error updating PANs:', err);
    logger.error(' Error updating PANs:', err);

    const loggeFailedBody = {
      application: 'ReferralApp',
      environment: process.env.NODE_ENV || 'development',
      correlation_id: null,
      user_id: user_id,
      user_role: user_role,
      event_type: 'PAN_CORRECTION',
      entity_type: 'customer_bookings_units',
      entity_id: updatedId || null,
      action: 'UPDATE_PAN',
      request_data: requestData,
      response_data: responseData,
      status_code: 500,
      duration_ms: Date.now() - startTime,
      error_message: err.message,
      remarks: 'Failed to update PAN as per Farvision record.',
      severity: 'ERROR',
      changed_by: 'system',
    };

    await logGlobalEvent(loggeFailedBody);

    res.status(500).json({
      success: false,
      message: 'Error updating PANs.',
      error: err.message,
    });
  } // finally {
  //   await sourcePool.close();
  //   await destinationPool.close();
  // }
};

export const checkExistingPans = async (req, res) => {
  const { pans } = req.body;
  const comaSeparated = pans.split(',').map((pan) => pan.trim()?.toUpperCase());
  const panRegex = /^[A-Z]{5}[0-9]{4}[A-Z]{1}$/;
  const correctPans = comaSeparated.filter((pan) => panRegex.test(pan));

  if (correctPans.length === 0) {
    return res.status(400).json({ success: false, message: 'No valid PAN found' });
  }

  const queryPans = correctPans.map((pan) => `'${pan}'`).join(',');

  let pool;
  try {
    pool = await connectToDatabase();
    const panResult = await pool
      .request()
      .input('queryPans', sql.VarChar(), queryPans)
      .query(
        `select PAN, customer_id, fv_booking_id from customer_bookings_units where PAN in (${queryPans})`
      );

    if (panResult.recordset.length > 0) {
      const existingPans = panResult.recordset.map((row) => row.PAN);
      res.status(201).json({
        success: false,
        message: 'PAN already Exist',
        existingPans: existingPans,
        result: panResult.recordset,
      });
    }

    return res.status(200).json({ success: true, message: 'No Exist PAN found' });
  } catch (error) {
    console.error(error);
    res.status(400).json({ success: false, message: error.message, error });
  }
};

export const syncDailyInventories = async () => {
  let sourcePool, destinationPool, transaction;
  try {
    sourcePool = await connectToLiveDatabase();

    let inventoryResult = await sourcePool.request().query(`
      IF OBJECT_ID('VJDLIVE45..#provUnit') IS NOT NULL
      BEGIN          
    Drop Table #provUnit

    
      END
      BEGIN
    Select distinct UnitID into #provUnit from crm.UnitMovementDetail WITH(NOLOCK) where ProvisionalDocType is not null


      SELECT 																					  
          X.UnitId,X.UnitNo,					  
          X.BusinessUnitDescription  BusinessUnit,
          X.HierarchyLebel,X.PName Level4,X.P1Name Level3,X.P2Name Level2,X.P3Name Level1
          ,X.FloorId,X.Floor FloorDesc
          ,X.TypologyId,X.Typology 
          
          ,X.[UnitSubType]
          ,X.UnitTypeId,X.[UnitType]
          ,X.Area1,X.UOM1,X.Area2,X.UOM2,X.Area3,X.UOM3,X.Area4,X.UOM4
          

          ,X.ApplicationNo,X.ApplicationDate
          ,X.CustomerName,X.BookingNo,X.DocumentDate BookingDate
          ,X.IsProvisional
          ,X.IsCancelled
          
          ,X.[Status]
          ,X.CreatedOn,X.UserName, X.BookingId, X.BUId
      FROM
          (
              SELECT		
                  HI.Id As HierarchyID,HI.ParentId HirerchyParent,HI.P1HLevel,HI.PName,HI.P1Name,HI.P2Name,HI.P3Name,HI.HierarchyLebel--,PL.Ratelcy
                  ,A.Id UnitId,A.BUId,A.Code UnitNo, A.IsDeleted,A.TenantId,A.AppId,A.FloorId,A.TypologyId,A.FacingId,FM.Description Facing,A.CreatedOn
                  ,F.Id,F.FloorDescription Floor, E.[Description] BusinessUnitDescription
                  ,BK.[CustomerName],BK.[DocumentDate],BK.[DocumentNo] as BookingNo,IsNull(BK.[IsCancelled],0) IsCancelled,BA.[DocumentNo] as ApplicationNo,BA.[DocumentDate] as ApplicationDate
                  ,CASE WHEN ISNULL(BK.ProvisionalDocType,'') = '' then 'NO' ELSE 'YES' End IsProvisional
                  ,C1.id AS UnitTypeId,C1.[Description] AS UnitType,D1.id AS UnitSubTypeID,D1.[Description] AS UnitSubType
                  ,A.ParentId,E.Id as BusinessUnitid,E.ParentId BUParentID,B.[Description] Typology
                  ,C.ProjectHierarchyId,C.SecondArea1, C.SecondArea2,C.SecondArea3, C.SecondArea4--, PriceListName
                  ,case when C.Area1<0 then C.Area1*(-1) else C.Area1 end As Area1,
              case when C.Area2<0 then C.Area2*(-1) else C.Area2 end Area2,case when C.Area3<0 then C.Area3*(-1) else C.Area3 end Area3, case when C.Area4<0 then C.Area4*(-1) else C.Area4 end Area4 --,PL.RevenueHead--,CalculationModeId
                  ,CASE 
                      WHEN PR.UnitId is not null then 'Provisional'
                      WHEN ((H.Available>0) OR (H.Available<=0 AND H.ASONDATE>H.BlockedUpto)) and ISNULL(I.Booked,0)<=0 AND IsNull(c.IsUnitHold,0)=0 THEN 'Available'
                      WHEN ISNULL(I.Booked,0)>0  THEN 'Booked'
                      WHEN IsNull(c.IsUnitHold,0)=0 AND (H.Available<=0 AND H.ASONDATE<=H.BlockedUpto) THEN 'Blocked'
                      WHEN IsNull(c.IsUnitHold,0)=1 AND (H.Available<=0 AND c.IsUnitHold=1) THEN 'Hold'  
                  END [Status],CASE WHEN AC.CODE='Area1' THEN c.Area1 WHEN AC.CODE='Area2' THEN c.Area2 
                  WHEN AC.CODE='Area3' THEN c.Area3 WHEN AC.CODE='Area4' THEN c.Area4 ELSE c.Area1 END ChargebleArea 
                  ,HI.id Pid,HI.P1id,HI.P2id,HI.P3id,PU.Code ParentCode,G.[Description] UOM1,G1.[Description] UOM2,G2.[Description] UOM3, G3.[Description] UOM4
                  ,G11.[Description] SECUOM1,G12.[Description] SECUOM2,G13.[Description] SECUOM3, G14.[Description] SECUOM4,ISNULL(LU.USERNAME,'') USERNAME,pt.Description ParentTypology,
                  A.AllotedTo,A.TowardsEast,A.TowardsNorth,A.TowardsSouth,A.TowardsWest,BK.Id as BookingId
              FROM 
              CRM.Unit A WITH(NOLOCK)
              LEFT JOIN #provUnit PR ON PR.UnitId=a.Id
              LEFT JOIN CRM.Unit PU WITH(NOLOCK) ON PU.ID=A.PARENTID
              LEFT JOIN CRM.UnitType C1 WITH (NOLOCK) ON A.[UnitTypeId]=C1.Id AND A.TenantId=C1.TenantId
              LEFT JOIN CRM.UnitType D1 WITH (NOLOCK) ON A.[UnitSubTypeId]=D1.Id AND A.TenantId=D1.TenantId 
              LEFT JOIN CRM.TypologyMaster B WITH(NOLOCK) ON B.Id=A.TypologyId AND B.TenantId=A.TenantId
              INNER JOIN CRM.UnitMovementDetail C WITH(NOLOCK) ON C.UnitId=A.Id
              LEFT JOIN CRM.FacingMaster FM ON FM.Id=A.FacingId AND FM.TenantId=A.TenantId  
              LEFT JOIN Framework.LoginUser LU ON LU.Id=A.CREATEDBY AND LU.TenantId=A.TenantId 
              INNER JOIN 
              (
                  SELECT ROW_NUMBER() OVER(PARTITION BY [UnitId] ORDER BY [UnitId], Id DESC) RNUM, [Id] 
                  FROM [CRM].[UnitMovementDetail] WITH(NOLOCK) 
                  GROUP BY [UnitId], [Id]
              ) D ON D.ID=C.ID AND D.RNUM=1
              INNER JOIN Framework.BusinessUnit E WITH(NOLOCK) on A.BUId=E.Id
              LEFT JOIN [CRM].[FloorMaster] F WITH(NOLOCK) on A.[FloorId] = F.[Id]
              LEFT JOIN [CRM].CRMUOM G WITH(NOLOCK) on C.UOM1 = G.[Id]
              LEFT JOIN [CRM].CRMUOM G1 WITH(NOLOCK) on C.UOM2 = G1.[Id]
              LEFT JOIN [CRM].CRMUOM G2 WITH(NOLOCK) on C.UOM3 = G2.[Id]
              LEFT JOIN [CRM].CRMUOM G3 WITH(NOLOCK) on C.UOM4 = G3.[Id]
              LEFT JOIN [CRM].CRMUOM G11 WITH(NOLOCK) on C.SecondUOM1 = G11.[Id]
              LEFT JOIN [CRM].CRMUOM G12 WITH(NOLOCK) on C.SecondUOM2 = G12.[Id]
              LEFT JOIN [CRM].CRMUOM G13 WITH(NOLOCK) on C.SecondUOM3 = G13.[Id]
              LEFT JOIN [CRM].CRMUOM G14 WITH(NOLOCK) on C.SecondUOM4 = G14.[Id]
              INNER JOIN 
              ( 
                  SELECT A.TenantId, A.UnitId,a.buid, SUM(a.Quantity) Available,MAX(ISNULL(BlockedUpto,DATEADD(DAY, -1, convert(date,getdate())))) BlockedUpto,convert(date,getdate()) ASONDATE  
                  FROM CRM.UnitMovementDetail a WITH(NOLOCK)
                  INNER JOIN CRm.Unit b  WITH(NOLOCK) on  a.UnitId=b.Id 
                  where isnull(b.isdeleted,0)=0 AND A.ProvisionalDocType is null 
                  GROUP BY A.TenantId, a.UnitId,B.ParentId,a.buid
              ) H ON H.UnitId = A.[Id] AND H.TenantId=A.TenantId AND a.buid=h.buid
              LEFT JOIN 
              (
                  /*Sp Tunning against id 53120 when select Enterprise option */

                  SELECT b.TenantId,B.buid,b.UnitId,c.bookingid, COUNT(1) Booked 
                  FROM  
                  (
                      SELECT --ROW_NUMBER() OVER(PARTITION BY [UnitId] ORDER BY [UnitId], Id DESC) RNUM,
                      [UnitId],a.TenantId,a.buid,max(a.id) ID
                      FROM [CRM].[UnitMovementDetail] A WITH(NOLOCK) 
                      LEFT JOIN CRM.Booking b  WITH(NOLOCK) on isnull(a.BookingId,0)=b.Id
                      --B_116548
                      --where    A.ProvisionalDocType is null --and unitid=5192141 
                      GROUP BY a.[UnitId],a.TenantId,a.buid having sum(quantity)<=0
                      --order by isnull(b.DocumentDate,'1-1-2000') desc
                  ) b 
                  inner join [CRM].[UnitMovementDetail] C  WITH(NOLOCK) on C.id=b.id --and b.rnum=1
                  inner join crm.booking a  WITH(NOLOCK) on a.id=c.BookingId
                  WHERE ISNULL(IsCancelled,0)=0 --and b.quantity=-1 --and c.id is null
                  GROUP BY b.TenantId,b.UnitId,c.bookingid,b.buid				
              ) I ON   I.TenantId=A.TenantId AND I.Buid=A.BUid and  I.UnitId = CASE WHEN ISNULL(A.ParentId,0)=0 THEN A.[Id] ELSE A.ParentId END 
              LEFT JOIN [CRM].[Booking] BK WITH(NOLOCK)  ON BK.id=i.bookingid AND  BK.TenantId=A.TenantId  
              LEFT JOIN crm.BookingApplication   BA  WITH(NOLOCK) ON BA.Id=BK.ApplicationId AND  BA.TenantId=BK.TenantId
              LEFT JOIN CRM.UNIT PARENT  WITH(NOLOCK) ON PARENT.ID=BK.PrimaryUnitId
              LEFT JOIN CRM.TypologyMaster PT WITH(NOLOCK) ON PT.Id=PARENT.TypologyId AND PT.TenantId=PARENT.TenantId
              LEFT JOIN 
              (
                  SELECT
                      a.Id, a.HierarchyName As PName, A.ParentId,A.HierarchyLebel,A.TenantId,
                      B.Id AS P1id, b.HierarchyName AS P1Name, 
                      C.Id AS P2id, C.HierarchyName AS P2Name, 
                      D.Id AS P3id, D.HierarchyName AS P3Name,
                      B.HierarchyLebel AS P1HLevel
                  FROM
                      [CRM].[ProjectHierarchy] A WITH(NOLOCK)
                  LEFT JOIN [CRM].[ProjectHierarchy] B WITH(NOLOCK) ON A.ParentId = B.Id 
                  LEFT JOIN [CRM].[ProjectHierarchy] C WITH(NOLOCK) ON B.ParentId = C.Id 
                  LEFT JOIN [CRM].[ProjectHierarchy] D WITH(NOLOCK) ON C.ParentId = D.Id 
              ) HI ON HI.[Id]=C.ProjectHierarchyId AND  HI.TenantId=A.TenantId 
              LEFT JOIN CRM.AreaTypeConfigurator AC WITH(NOLOCK) ON AC.Tenantid=a.Tenantid AND AC.BUID=a.BUID AND AC.UnitTypeid=a.UnitSubTypeID AND AC.isChargeableArea=1

              where ISNULL(BK.[IsCancelled],0)=0 and ISNULL(AC.IsDeleted,0)=0 AND A.ProvisionalDocType IS NULL -- only show approve unit, git id : 45737
              
          ) As X 
          LEFT JOIN 
          (
              SELECT BL.ID,BL.UnitId,BL.Remarks,BL.BlockedUpto,BL.ContactNo,BL.BlockedBy,BL.TenantId,BL.BUId 
              FROM CRM.Unit A WITH(NOLOCK) 
              INNER JOIN CRM.BlockUnit BL WITH(NOLOCK) ON A.Id=BL.UnitId AND A.TenantId=BL.TenantId AND BL.EntryTypeId=298  AND BL.UnitNo=A.Code
              INNER JOIN 
              (
                  SELECT ROW_NUMBER() OVER(PARTITION BY [UnitId] ORDER BY [UnitId],  Id DESC) RNUM, [Id] 
                  FROM [CRM].[BlockUnit] WITH(NOLOCK)
                  GROUP BY [UnitId], [Id]
              ) FBLK ON FBLK.Id = BL.Id and FBLK.RNUM=1 
              WHERE  FBLK.RNUM=1 
          ) FBLK1 ON X.UnitId = FBLK1.UnitId 
          LEFT JOIN Framework.COMMONMASTER CM  WITH(NOLOCK) on CM.TenantId=x.TenantId AND CM.Id=x.AllotedTo AND CM.appid=12
          WHERE 
              X.TenantId =75 -- and x.UnitId in (2001645)
              AND isnull(X.IsDeleted,0)=0
              AND Isnull(X.AppId,0) in (0,12)

              AND X.CreatedOn<=getdate()
              AND Isnull(X.ParentId,0) = 0

          
      ORDER BY X.BUId,X.UnitNo ASC
      
      END`);

    destinationPool = await connectToDatabase();
    transaction = new sql.Transaction(destinationPool);
    await transaction.begin();

    let rnlInventoryResult = await transaction.request().query(`select * from Inventory`);

    let rnlInventory = rnlInventoryResult.recordset;

    const rnlInventoryMap = new Map();

    rnlInventory.forEach((dest) => {
      if (dest.UnitId) {
        return rnlInventoryMap.set(`${dest.UnitId}`, dest);
      } else {
        logger.error('Skipping inventory due to missing UnitId:', dest);
        return;
      }
    });

    const updates = [];
    const inserts = [];

    if (inventoryResult.recordset.length > 0) {
      for (let unit of inventoryResult.recordset) {
        const destKey = `${unit.UnitId}`;
        const dest = rnlInventoryMap.get(destKey);

        if (dest && unit.BookingNo === dest.BookingNo && unit.Status !== dest.Status) {
          updates.push({
            UnitId: unit.UnitId,
            Status: unit.Status,
          });
        } else if (dest && unit.BookingNo !== dest.BookingNo) {
          updates.push({
            UnitId: unit.UnitId,
            BookingNo: unit.BookingNo,
            Status: unit.Status,
            ApplicationNo: unit.ApplicationNo,
            ApplicationDate: unit.ApplicationDate,
            CustomerName: unit.CustomerName,
            BookingDate: unit.BookingDate,
            BUId: unit.BUId,
          });
        } else if (!dest) {
          inserts.push(unit);
        }
      }

      if (updates.length > 0) {
        for (let update of updates) {
          const destKey = `${update.UnitId}`;
          const dest = rnlInventoryMap.get(destKey);

          const request = transaction.request();
          request.input('unit_id', sql.Int, update.UnitId);
          request.input('status', sql.VarChar, update.Status);

          if (update.BookingNo) {
            request.input('booking_no', sql.VarChar, update.BookingNo);
            request.input('application_no', sql.VarChar, update.ApplicationNo);
            request.input('application_date', sql.Date, update.ApplicationDate);
            request.input('customer_name', sql.VarChar, update.CustomerName);
            request.input('booking_date', sql.DateTime, update.BookingDate);
            request.input('buId', sql.Int, update.BUId);
            // Test format commit

            await request.query(
              `UPDATE Inventory SET 
                      BookingNo = @booking_no, 
                      Status = @status,
                      ApplicationNo = @application_no,
                      ApplicationDate = @application_date,
                      CustomerName = @customer_name,
                      BookingDate = @booking_date,
                      buId = @buId
                   WHERE UnitId = @unit_id`
            );
            logger.info(
              `Old Inventory - UnitId: ${dest.UnitId}, BookingNo: ${dest.BookingNo}, Status: ${dest.Status}`
            );
            logger.info(
              `Updated Inventory - UnitId: ${update.UnitId}, BookingNo: ${update.BookingNo}, Status: ${update.Status}`
            );
            // console.log(
            //   `Old Inventory - UnitId: ${dest.UnitId}, BookingNo: ${dest.BookingNo}, Status: ${dest.Status}`
            // );
            // console.log(
            //   `Updated Inventory - UnitId: ${update.UnitId}, BookingNo: ${update.BookingNo}, Status: ${update.Status}`
            // );
          } else {
            await request.query(
              `UPDATE Inventory SET 
                      Status = @status 
                   WHERE UnitId = @unit_id`
            );
            logger.info(
              `Old Inventory Status - UnitId: ${dest.UnitId}, Old Status: ${dest.Status}`
            );
            logger.info(
              `Updated Inventory Status - UnitId: ${update.UnitId}, New Status: ${update.Status}`
            );
            // console.log(
            //   `Old Inventory Status - UnitId: ${dest.UnitId}, Old Status: ${dest.Status}`
            // );
            // console.log(
            //   `Updated Inventory Status - UnitId: ${update.UnitId}, New Status: ${update.Status}`
            // );
          }
        }
      }

      const sqlFieldTypes = {
        UnitId: sql.Int,
        UnitNo: sql.VarChar,
        BusinessUnit: sql.VarChar,
        HierarchyLebel: sql.VarChar,
        Level4: sql.VarChar,
        Level3: sql.VarChar,
        Level2: sql.VarChar,
        Level1: sql.VarChar,
        FloorId: sql.Int,
        FloorDesc: sql.VarChar,
        TypologyId: sql.Int,
        Typology: sql.VarChar,
        UnitSubType: sql.VarChar,
        UnitTypeId: sql.Int,
        UnitType: sql.VarChar,
        Area1: sql.Decimal,
        UOM1: sql.VarChar,
        Area2: sql.Decimal,
        UOM2: sql.VarChar,
        Area3: sql.Decimal,
        UOM3: sql.VarChar,
        Area4: sql.Decimal,
        UOM4: sql.VarChar,
        ApplicationNo: sql.VarChar,
        ApplicationDate: sql.Date,
        CustomerName: sql.VarChar,
        BookingNo: sql.VarChar,
        BookingDate: sql.DateTime,
        IsProvisional: sql.NChar,
        IsCancelled: sql.Int,
        Status: sql.VarChar,
        UserName: sql.VarChar,
        BUId: sql.Int,
      };

      if (inserts.length > 0) {
        for (let insert of inserts) {
          const request = transaction.request();
          Object.entries(insert).forEach(([key, value]) => {
            const sqlType = sqlFieldTypes[key];
            if (sqlType) {
              request.input(key, sqlType, value);
            }
          });

          await request.query(
            `INSERT INTO Inventory (
                UnitId, UnitNo, BusinessUnit, HierarchyLebel, Level4, Level3, Level2, Level1, 
                FloorId, FloorDesc, TypologyId, Typology, UnitSubType, UnitTypeId, UnitType, 
                Area1, UOM1, Area2, UOM2, Area3, UOM3, Area4, UOM4, ApplicationNo, 
                ApplicationDate, CustomerName, BookingNo, BookingDate, IsProvisional, 
                IsCancelled, Status, CreatedOn, UserName, buId
            ) VALUES (
                @UnitId, @UnitNo, @BusinessUnit, @HierarchyLebel, @Level4, @Level3, @Level2, @Level1, 
                @FloorId, @FloorDesc, @TypologyId, @Typology, @UnitSubType, @UnitTypeId, @UnitType, 
                @Area1, @UOM1, @Area2, @UOM2, @Area3, @UOM3, @Area4, @UOM4, @ApplicationNo, 
                @ApplicationDate, @CustomerName, @BookingNo, @BookingDate, @IsProvisional, 
                @IsCancelled, @Status, GETDATE(), @UserName, @BUId
            )`
          );

          logger.info(
            `Inserted Inventory - UnitId: ${insert.UnitId}, UnitNo: ${insert.UnitNo}, BookingNo: ${insert.BookingNo}, Status: ${insert.Status}`
          );
          // console.log(
          //   `Inserted Inventory - UnitId: ${insert.UnitId}, UnitNo: ${insert.UnitNo}, BookingNo: ${insert.BookingNo}, Status: ${insert.Status}`
          // );
        }
      }
      await transaction.commit();
    }
  } catch (e) {
    logger.error('Error syncing daily inventories:', e);
    if (transaction) {
      await transaction.rollback();
    }
  }
};

export const syncDailyCustomers = async () => {
  console.log('syncDailyCustomers started...');
  let sourcePool, destinationPool, transaction;
  try {
    sourcePool = await connectToLiveDatabase();

    let customerDataResult = await sourcePool.request().query(`
      SELECT A.Tenantid,A.Buid,BA.Description as BUName,A.customerid,A.ApplicationId,BU.PrimaryUnitId,U.Code as UnitNo,PH.HierarchyLebel,
              A.CustomerType, COALESCE(C.PAN, C.UDF_16) as PAN,C.FullName,C.Email,C.MObile,C.DOB,
              BU.DocumentNo,BU.Id as BookingId,AG.DocumentNo as AgreementNO
      FROM  crm.bookingcustomerdetail A With (Nolock)
      INNER JOIN (SELECT	
                  MAX(ID)ID,Tenantid,Buid,customerid,applicationid,CustomerType,null CoApplicants 
                  FROM	crm.bookingcustomerdetail WITH (NOLOCK) where tenantid=75
                  GROUP BY customerid,applicationid,CustomerType,TenantId,Buid 
                  HAVING sum([Status])=1
                  )B ON B.ID=A.ID AND B.TenantId=A.Tenantid
      INNER JOIN CRM.Customer C With (Nolock) on C.Id = A.CustomerId
      INNER JOIN CRM.Booking BU With (Nolock) on BU.ApplicationId = A.ApplicationId
      INNER JOIN CRM.BookingApplication AP With (Nolock) on AP.Id = A.ApplicationId
      INNER JOIN CRM.UnitAgreement AG on  AG.BookingId = BU.Id
      LEFT JOIN CRM.unit U on U.Id = BU.PrimaryUnitId
      LEFT join CRM.ProjectHierarchy PH on PH.Id = BU.ProjectHierarchyId
      LEFT JOIN Framework.businessUnit BA on BA.Id = A.BUId 

      Where  (BU.IsCancelled is null or BU.IsCancelled = 0)
      And (AP.ApplicationCancelled is null or AP.ApplicationCancelled = 0)
      AND (AG.AgreementDate is not null or AG.AgreementDate != '')
      AND (AG.RegistrationNo is not null or AG.RegistrationNo != '')     
      AND A.CustomerType = 'A'
      AND BU.PrimaryUnitId NOT IN (2299366, 2299935, 10371136)
      -- AND BU.Id = 2322394
      -- AND COALESCE(C.PAN, C.UDF_16) = 'BJQPD1813A'
      Order By A.Buid
      `);

    let inventoryResult = await sourcePool.request().query(`
        IF OBJECT_ID('VJDLIVE45..#provUnitN') IS NOT NULL
        BEGIN          
      Drop Table #provUnitN
        END
        BEGIN
      Select distinct UnitID into #provUnitN from crm.UnitMovementDetail WITH(NOLOCK) where ProvisionalDocType is not null


        SELECT 																					  
            X.UnitId,X.UnitNo,					  
            X.BusinessUnitDescription  BusinessUnit,
            X.HierarchyLebel,X.PName Level4,X.P1Name Level3,X.P2Name Level2,X.P3Name Level1
            ,X.FloorId,X.Floor FloorDesc
            ,X.TypologyId,X.Typology 
            
            ,X.[UnitSubType]
            ,X.UnitTypeId,X.[UnitType]
            ,X.Area1,X.UOM1,X.Area2,X.UOM2,X.Area3,X.UOM3,X.Area4,X.UOM4
            

            ,X.ApplicationNo,X.ApplicationDate
            ,X.CustomerName,X.BookingNo,X.DocumentDate BookingDate
            ,X.IsProvisional
            ,X.IsCancelled
            
            ,X.[Status]
            ,X.CreatedOn,X.UserName, X.BookingId, X.BUId
        FROM
            (
                SELECT		
                    HI.Id As HierarchyID,HI.ParentId HirerchyParent,HI.P1HLevel,HI.PName,HI.P1Name,HI.P2Name,HI.P3Name,HI.HierarchyLebel--,PL.Ratelcy
                    ,A.Id UnitId,A.BUId,A.Code UnitNo, A.IsDeleted,A.TenantId,A.AppId,A.FloorId,A.TypologyId,A.FacingId,FM.Description Facing,A.CreatedOn
                    ,F.Id,F.FloorDescription Floor, E.[Description] BusinessUnitDescription
                    ,BK.[CustomerName],BK.[DocumentDate],BK.[DocumentNo] as BookingNo,IsNull(BK.[IsCancelled],0) IsCancelled,BA.[DocumentNo] as ApplicationNo,BA.[DocumentDate] as ApplicationDate
                    ,CASE WHEN ISNULL(BK.ProvisionalDocType,'') = '' then 'NO' ELSE 'YES' End IsProvisional
                    ,C1.id AS UnitTypeId,C1.[Description] AS UnitType,D1.id AS UnitSubTypeID,D1.[Description] AS UnitSubType
                    ,A.ParentId,E.Id as BusinessUnitid,E.ParentId BUParentID,B.[Description] Typology
                    ,C.ProjectHierarchyId,C.SecondArea1, C.SecondArea2,C.SecondArea3, C.SecondArea4--, PriceListName
                    ,case when C.Area1<0 then C.Area1*(-1) else C.Area1 end As Area1,
                case when C.Area2<0 then C.Area2*(-1) else C.Area2 end Area2,case when C.Area3<0 then C.Area3*(-1) else C.Area3 end Area3, case when C.Area4<0 then C.Area4*(-1) else C.Area4 end Area4 --,PL.RevenueHead--,CalculationModeId
                    ,CASE 
                        WHEN PR.UnitId is not null then 'Provisional'
                        WHEN ((H.Available>0) OR (H.Available<=0 AND H.ASONDATE>H.BlockedUpto)) and ISNULL(I.Booked,0)<=0 AND IsNull(c.IsUnitHold,0)=0 THEN 'Available'
                        WHEN ISNULL(I.Booked,0)>0  THEN 'Booked'
                        WHEN IsNull(c.IsUnitHold,0)=0 AND (H.Available<=0 AND H.ASONDATE<=H.BlockedUpto) THEN 'Blocked'
                        WHEN IsNull(c.IsUnitHold,0)=1 AND (H.Available<=0 AND c.IsUnitHold=1) THEN 'Hold'  
                    END [Status],CASE WHEN AC.CODE='Area1' THEN c.Area1 WHEN AC.CODE='Area2' THEN c.Area2 
                    WHEN AC.CODE='Area3' THEN c.Area3 WHEN AC.CODE='Area4' THEN c.Area4 ELSE c.Area1 END ChargebleArea 
                    ,HI.id Pid,HI.P1id,HI.P2id,HI.P3id,PU.Code ParentCode,G.[Description] UOM1,G1.[Description] UOM2,G2.[Description] UOM3, G3.[Description] UOM4
                    ,G11.[Description] SECUOM1,G12.[Description] SECUOM2,G13.[Description] SECUOM3, G14.[Description] SECUOM4,ISNULL(LU.USERNAME,'') USERNAME,pt.Description ParentTypology,
                    A.AllotedTo,A.TowardsEast,A.TowardsNorth,A.TowardsSouth,A.TowardsWest,BK.Id as BookingId
                FROM 
                CRM.Unit A WITH(NOLOCK)
                LEFT JOIN #provUnitN PR ON PR.UnitId=a.Id
                LEFT JOIN CRM.Unit PU WITH(NOLOCK) ON PU.ID=A.PARENTID
                LEFT JOIN CRM.UnitType C1 WITH (NOLOCK) ON A.[UnitTypeId]=C1.Id AND A.TenantId=C1.TenantId
                LEFT JOIN CRM.UnitType D1 WITH (NOLOCK) ON A.[UnitSubTypeId]=D1.Id AND A.TenantId=D1.TenantId 
                LEFT JOIN CRM.TypologyMaster B WITH(NOLOCK) ON B.Id=A.TypologyId AND B.TenantId=A.TenantId
                INNER JOIN CRM.UnitMovementDetail C WITH(NOLOCK) ON C.UnitId=A.Id
                LEFT JOIN CRM.FacingMaster FM ON FM.Id=A.FacingId AND FM.TenantId=A.TenantId  
                LEFT JOIN Framework.LoginUser LU ON LU.Id=A.CREATEDBY AND LU.TenantId=A.TenantId 
                INNER JOIN 
                (
                    SELECT ROW_NUMBER() OVER(PARTITION BY [UnitId] ORDER BY [UnitId], Id DESC) RNUM, [Id] 
                    FROM [CRM].[UnitMovementDetail] WITH(NOLOCK) 
                    GROUP BY [UnitId], [Id]
                ) D ON D.ID=C.ID AND D.RNUM=1
                INNER JOIN Framework.BusinessUnit E WITH(NOLOCK) on A.BUId=E.Id
                LEFT JOIN [CRM].[FloorMaster] F WITH(NOLOCK) on A.[FloorId] = F.[Id]
                LEFT JOIN [CRM].CRMUOM G WITH(NOLOCK) on C.UOM1 = G.[Id]
                LEFT JOIN [CRM].CRMUOM G1 WITH(NOLOCK) on C.UOM2 = G1.[Id]
                LEFT JOIN [CRM].CRMUOM G2 WITH(NOLOCK) on C.UOM3 = G2.[Id]
                LEFT JOIN [CRM].CRMUOM G3 WITH(NOLOCK) on C.UOM4 = G3.[Id]
                LEFT JOIN [CRM].CRMUOM G11 WITH(NOLOCK) on C.SecondUOM1 = G11.[Id]
                LEFT JOIN [CRM].CRMUOM G12 WITH(NOLOCK) on C.SecondUOM2 = G12.[Id]
                LEFT JOIN [CRM].CRMUOM G13 WITH(NOLOCK) on C.SecondUOM3 = G13.[Id]
                LEFT JOIN [CRM].CRMUOM G14 WITH(NOLOCK) on C.SecondUOM4 = G14.[Id]
                INNER JOIN 
                ( 
                    SELECT A.TenantId, A.UnitId,a.buid, SUM(a.Quantity) Available,MAX(ISNULL(BlockedUpto,DATEADD(DAY, -1, convert(date,getdate())))) BlockedUpto,convert(date,getdate()) ASONDATE  
                    FROM CRM.UnitMovementDetail a WITH(NOLOCK)
                    INNER JOIN CRm.Unit b  WITH(NOLOCK) on  a.UnitId=b.Id 
                    where isnull(b.isdeleted,0)=0 AND A.ProvisionalDocType is null 
                    GROUP BY A.TenantId, a.UnitId,B.ParentId,a.buid
                ) H ON H.UnitId = A.[Id] AND H.TenantId=A.TenantId AND a.buid=h.buid
                LEFT JOIN 
                (
                    /*Sp Tunning against id 53120 when select Enterprise option */

                    SELECT b.TenantId,B.buid,b.UnitId,c.bookingid, COUNT(1) Booked 
                    FROM  
                    (
                        SELECT --ROW_NUMBER() OVER(PARTITION BY [UnitId] ORDER BY [UnitId], Id DESC) RNUM,
                        [UnitId],a.TenantId,a.buid,max(a.id) ID
                        FROM [CRM].[UnitMovementDetail] A WITH(NOLOCK) 
                        LEFT JOIN CRM.Booking b  WITH(NOLOCK) on isnull(a.BookingId,0)=b.Id
                        --B_116548
                        --where    A.ProvisionalDocType is null --and unitid=5192141 
                        GROUP BY a.[UnitId],a.TenantId,a.buid having sum(quantity)<=0
                        --order by isnull(b.DocumentDate,'1-1-2000') desc
                    ) b 
                    inner join [CRM].[UnitMovementDetail] C  WITH(NOLOCK) on C.id=b.id --and b.rnum=1
                    inner join crm.booking a  WITH(NOLOCK) on a.id=c.BookingId
                    WHERE ISNULL(IsCancelled,0)=0 --and b.quantity=-1 --and c.id is null
                    GROUP BY b.TenantId,b.UnitId,c.bookingid,b.buid				
                ) I ON   I.TenantId=A.TenantId AND I.Buid=A.BUid and  I.UnitId = CASE WHEN ISNULL(A.ParentId,0)=0 THEN A.[Id] ELSE A.ParentId END 
                LEFT JOIN [CRM].[Booking] BK WITH(NOLOCK)  ON BK.id=i.bookingid AND  BK.TenantId=A.TenantId  
                LEFT JOIN crm.BookingApplication   BA  WITH(NOLOCK) ON BA.Id=BK.ApplicationId AND  BA.TenantId=BK.TenantId
                LEFT JOIN CRM.UNIT PARENT  WITH(NOLOCK) ON PARENT.ID=BK.PrimaryUnitId
                LEFT JOIN CRM.TypologyMaster PT WITH(NOLOCK) ON PT.Id=PARENT.TypologyId AND PT.TenantId=PARENT.TenantId
                LEFT JOIN 
                (
                    SELECT
                        a.Id, a.HierarchyName As PName, A.ParentId,A.HierarchyLebel,A.TenantId,
                        B.Id AS P1id, b.HierarchyName AS P1Name, 
                        C.Id AS P2id, C.HierarchyName AS P2Name, 
                        D.Id AS P3id, D.HierarchyName AS P3Name,
                        B.HierarchyLebel AS P1HLevel
                    FROM
                        [CRM].[ProjectHierarchy] A WITH(NOLOCK)
                    LEFT JOIN [CRM].[ProjectHierarchy] B WITH(NOLOCK) ON A.ParentId = B.Id 
                    LEFT JOIN [CRM].[ProjectHierarchy] C WITH(NOLOCK) ON B.ParentId = C.Id 
                    LEFT JOIN [CRM].[ProjectHierarchy] D WITH(NOLOCK) ON C.ParentId = D.Id 
                ) HI ON HI.[Id]=C.ProjectHierarchyId AND  HI.TenantId=A.TenantId 
                LEFT JOIN CRM.AreaTypeConfigurator AC WITH(NOLOCK) ON AC.Tenantid=a.Tenantid AND AC.BUID=a.BUID AND AC.UnitTypeid=a.UnitSubTypeID AND AC.isChargeableArea=1

                where ISNULL(BK.[IsCancelled],0)=0 and ISNULL(AC.IsDeleted,0)=0 AND A.ProvisionalDocType IS NULL -- only show approve unit, git id : 45737
                
            ) As X 
            LEFT JOIN 
            (
                SELECT BL.ID,BL.UnitId,BL.Remarks,BL.BlockedUpto,BL.ContactNo,BL.BlockedBy,BL.TenantId,BL.BUId 
                FROM CRM.Unit A WITH(NOLOCK) 
                INNER JOIN CRM.BlockUnit BL WITH(NOLOCK) ON A.Id=BL.UnitId AND A.TenantId=BL.TenantId AND BL.EntryTypeId=298  AND BL.UnitNo=A.Code
                INNER JOIN 
                (
                    SELECT ROW_NUMBER() OVER(PARTITION BY [UnitId] ORDER BY [UnitId],  Id DESC) RNUM, [Id] 
                    FROM [CRM].[BlockUnit] WITH(NOLOCK)
                    GROUP BY [UnitId], [Id]
                ) FBLK ON FBLK.Id = BL.Id and FBLK.RNUM=1 
                WHERE  FBLK.RNUM=1 
            ) FBLK1 ON X.UnitId = FBLK1.UnitId 
            LEFT JOIN Framework.COMMONMASTER CM  WITH(NOLOCK) on CM.TenantId=x.TenantId AND CM.Id=x.AllotedTo AND CM.appid=12
            WHERE 
                X.TenantId =75 -- and x.UnitId in (2001645)
                AND isnull(X.IsDeleted,0)=0
                AND Isnull(X.AppId,0) in (0,12)

                AND X.CreatedOn<=getdate()
                AND Isnull(X.ParentId,0) = 0
				--and X.BUId = 141
				--and X.UnitId = 10389022
            
        ORDER BY X.BUId,X.UnitNo ASC
        
        END`);

    destinationPool = await connectToDatabase();

    const customLogicBuId = [
      {
        buId: 48,
        label: 'VJOA>>Y1H>>COMMERCIAL>>SHOPS / SHOWROOM',
        level: 'Level3',
      },
      { buId: 48, label: 'VJ ONE AVENUE>>Residential', level: 'Level4' },
      {
        buId: 62,
        label: 'Y1I-PH-2>>PUNAWALE>>COMMERCIAL>>SHOP',
        level: 'Level3',
      },
      { buId: 62, label: 'Y1I-PH-2>>PUNAWALE>>B1-B2', level: 'Level4' },
      { buId: 63, label: 'PH3>>Y1I>>MHADA', level: 'Level4' },
      {
        buId: 63,
        label: 'Y1I_MHADA>>PUNAWALE>>COMMERCIAL>>SHOP',
        level: 'Level3',
      },
      {
        buId: 142,
        label: 'YUC>>W122>>BUILDING A1-A2>>3 BHK XL',
        level: 'Level3',
      },
      {
        buId: 142,
        label: 'YUC>>W122>>IOD>>RESIDENTIAL / RETAIL',
        level: 'Level4',
      },
    ];

    let count = 0;
    let skippedCount = 0;

    const customerResult = await destinationPool.request().query(`SELECT * FROM customers`);

    const rnlCustomerMap = new Map();
    customerResult.recordset.forEach((dest) => {
      if (dest.PAN) {
        return rnlCustomerMap.set(`${dest.PAN}`, dest);
      } else {
        skippedCount++;
        return;
      }
    });

    let existingBooking = await destinationPool
      .request()
      .query(`SELECT * FROM customer_bookings_units`);

    const rnlExistingBookingMap = new Map();
    existingBooking.recordset.forEach((dest) => {
      if (dest.PAN || dest.fv_booking_id || dest.unit_id) {
        return rnlExistingBookingMap.set(`${dest.PAN}-${dest.fv_booking_id}-${dest.unit_id}`, dest);
      } else {
        logger.error('Skipping booking due to missing BookingId or PrimaryUnitId:', dest);
        return;
      }
    });

    // const uniquePANs = [
    //   ...new Set(
    //     customerDataResult.recordset.map((customer) =>
    //       customer.PAN ? customer.PAN.trim()?.toUpperCase() : null
    //     )
    //   ),
    // ].filter((pan) => pan); // Filter out null or empty PANs

    // const request = destinationPool.request();

    // uniquePANs.forEach((pan, index) => {
    //   request.input(`pan${index}`, sql.VarChar, pan);
    // });

    // const inClause = uniquePANs.map((_, index) => `@pan${index}`).join(', ');

    // const panVerificationCache = new Map();
    // let panVerificationCacheResult = { recordset: [] };
    // if (uniquePANs.length > 0) {
    //   panVerificationCacheResult = await request
    //     .query(
    //       `SELECT PAN, pan_verified, full_name FROM pan_verification_cache WHERE PAN IS NOT NULL AND PAN IN (${inClause})`
    //     );
    // }

    const panVerificationCache = new Map();
    let panVerificationCacheResult = { recordset: [] };
    panVerificationCacheResult = await destinationPool
      .request()
      .query(
        `SELECT PAN, pan_verified, full_name FROM pan_verification_cache WHERE PAN IS NOT NULL`
      );

    panVerificationCacheResult.recordset.forEach((row) => {
      if (row.PAN) {
        return panVerificationCache.set(row.PAN, {
          pan_verified: row.pan_verified,
          full_name: row.full_name,
        });
      }
    });

    customerResult.recordset.forEach((customer) => {
      if (customer.pan_verified) {
        panVerificationCache.set(customer.PAN, {
          pan_verified: customer.pan_verified,
          full_name: customer.name,
        });
      }
    });

    if (customerDataResult.recordset.length > 0) {
      const BATCH_SIZE = 100;
      for (let i = 0; i < customerDataResult.recordset.length; i += BATCH_SIZE) {
        const batch = customerDataResult.recordset.slice(i, i + BATCH_SIZE);

        for (const customer of batch) {
          const customerPAN = customer.PAN ? customer.PAN.trim()?.toUpperCase() : null;
          if (!customerPAN) {
            skippedCount++;
            continue;
          }
          try {
            if (customer.BookingId || customer.PrimaryUnitId) {
              const isValidFormat = /^[A-Z]{5}[0-9]{4}[A-Z]$/.test(customerPAN);
              if (!isValidFormat) continue;

              // ✅ Check cache first
              let pan_verified = false;
              let pan_name = null;

              if (panVerificationCache.has(customerPAN)) {
                const cached = panVerificationCache.get(customerPAN);

                if (!cached.pan_verified) {
                  // ❌ invalid PAN → skip API
                  skippedCount++;
                  continue;
                } else {
                  pan_verified = true;
                  pan_name = cached.full_name;
                }
              }

              const bookingKey = `${customerPAN}-${customer.BookingId}-${customer.PrimaryUnitId}`;
              const booking = rnlExistingBookingMap.get(bookingKey);

              let cust = rnlCustomerMap.get(customerPAN);

              // Convert mobile number to E.164 format and extract country code
              let countryCode = null;
              let normalizedMobileNumber = null;

              if (customer.MObile) {
                normalizedMobileNumber = normalizeMobileNumberWithlibPhoneNumber(
                  customer.MObile,
                  'IN'
                );
                if (normalizedMobileNumber) {
                  // Extract country code using libphonenumber
                  const phone = parsePhoneNumberFromString(normalizedMobileNumber, 'IN');
                  countryCode = phone ? phone.countryCallingCode : null; // Get the country code
                }
              }

              // If mobile number is invalid, set the country code to null
              if (!normalizedMobileNumber) {
                normalizedMobileNumber = null;
                countryCode = null;
              }

              if (cust) {
                if (cust.pan_verified) {
                  const contactResult = await destinationPool
                    .request()
                    .input('customerId', sql.Int, cust.id)
                    .input('unitId', sql.Int, customer.PrimaryUnitId)
                    .input('mobile', sql.VarChar, normalizedMobileNumber)
                    .input('email', sql.VarChar, customer.Email ? customer.Email : null)
                    .query(
                      `SELECT [id]
                              ,[customer_id]
                              ,[mobile]
                              ,[email]
                              ,[created_at]
                              ,[updated_at]
                              ,[PAN]
                              ,[unit_id] FROM customer_contacts WHERE customer_id = @customerId AND unit_id = @unitId AND (mobile = @mobile OR email = @email)` // if not found then proced
                    );

                  if (
                    contactResult.recordset.length === 0 &&
                    (normalizedMobileNumber || customer.Email)
                  ) {
                    console.log('Inserting new contact for customer:', customerPAN);
                    await destinationPool
                      .request()
                      .input('customerId', sql.Int, cust.id)
                      .input('mobile', sql.VarChar, normalizedMobileNumber)
                      .input('email', sql.VarChar, customer.Email ? customer.Email : null)
                      .input('PAN', sql.VarChar, customerPAN.substring(0, 10))
                      .input('unit_id', sql.Int, customer.PrimaryUnitId)
                      .input('country_code', sql.VarChar, countryCode)
                      .query(
                        'INSERT INTO customer_contacts (customer_id, mobile, email, PAN, unit_id, country_code) VALUES (@customerId, @mobile, @email, @PAN, @unit_id, @country_code)'
                      );
                    logger.info(
                      `Inserted Customer Contact - CustomerId: ${cust.id}, Mobile: ${customer.MObile}(${normalizedMobileNumber}), Email: ${customer.Email}`
                    );
                  } else if (contactResult.recordset.length > 0) {
                    for (let contact of contactResult.recordset) {
                      if (
                        (normalizedMobileNumber && contact.mobile !== normalizedMobileNumber) ||
                        (customer.Email && contact.email !== customer.Email)
                      ) {
                        console.log('Updating contact for customer:', customerPAN);
                        await destinationPool
                          .request()
                          .input('customerId', sql.Int, contact.customer_id)
                          .input('unitId', sql.Int, customer.PrimaryUnitId)
                          .input('mobile', sql.VarChar, normalizedMobileNumber)
                          .input('email', sql.VarChar, customer.Email ? customer.Email : null)
                          .input('country_code', sql.VarChar, countryCode)
                          .query(
                            'UPDATE customer_contacts SET mobile = @mobile, email = @email, country_code = @country_code where customer_id = @customerId AND unit_id = @unitId'
                          );
                        logger.info(normalizedMobileNumber);
                      }
                    }
                  }

                  // if (!cust.pan_verified) {
                  //   let pan_verification_body = JSON.stringify({
                  //     id_number: cust.PAN,
                  //   });

                  //   let response;
                  //   try {
                  //     response = await axios.post(
                  //       'https://kyc-api.surepass.io/api/v1/pan/pan',
                  //       pan_verification_body,
                  //       {
                  //         headers: {
                  //           'Content-Type': 'application/json',
                  //           Authorization: `Bearer ${process.env.PAN_TOKEN}`,
                  //         },
                  //       }
                  //     );
                  //   } catch (error) {
                  //     logger.error(
                  //       `PAN verification error for existing customer : ${customerPAN}, Error : `,
                  //       error.response.data
                  //     );
                  //     response = error.response;
                  //   }

                  //   let pan_response = response?.data;
                  //   let pan_verified = false;
                  //   let panName;
                  //   console.log('pan_response', pan_response);

                  //   if (
                  //     pan_response.status_code == 200 ||
                  //     pan_response.success == true ||
                  //     pan_response.data?.full_name != null
                  //   ) {
                  //     panName = pan_response.data?.full_name;
                  //     pan_verified = true;

                  //     let cleanedName = customer.FullName.replace(/^(Mr\.|Ms\.|Mrs\.)\s*/, '');

                  //     await destinationPool
                  //       .request()
                  //       .input('id', sql.Int, cust.id)
                  //       .input('pan_verified', sql.Bit, pan_verified ? 1 : 0)
                  //       .input('name', sql.NVarChar, panName ? panName : cleanedName)
                  //       .query(
                  //         'UPDATE customers SET pan_verified = @pan_verified, name = @name where id = @id'
                  //       );
                  //     logger.info(
                  //       `Updated Customers - CustomerId: ${cust.id}, Pan Verified: ${pan_verified}, Name: ${panName ? panName : cleanedName}`
                  //     );
                  //   }
                  // }

                  if (inventoryResult.recordset.length > 0) {
                    const matchedInventory = inventoryResult.recordset.find(
                      (unit) => unit.UnitId === customer.PrimaryUnitId
                    );

                    if (matchedInventory) {
                      //////////////////// customer_booking_units
                      if (!booking) {
                        const unitResult = await destinationPool
                          .request()
                          .input('unitId', sql.Int, customer.PrimaryUnitId)
                          .query('SELECT 1 FROM customer_bookings_units WHERE unit_id = @unitId');

                        if (unitResult.recordset.length === 0) {
                          const agreementValueData = await sourcePool
                            .request()
                            .input('BUId', sql.Int, customer.Buid)
                            .input('BookingId', sql.Int, customer.BookingId)
                            .query(
                              `Select Sum(BasicAmountLCY) as av_value From CRM.BookingScheduleDetail Where BUId = @BUId and BookingId = @BookingId And RevenueHeadId = 13`
                            );

                          const agreementValue = agreementValueData.recordset[0].av_value;

                          const heirarchyData = await destinationPool
                            .request()
                            .input('BuId', sql.Int, customer.Buid)
                            .query(
                              'SELECT BuildingLevel FROM HierarchyLevelMapping WHERE BuId = @BuId'
                            );

                          let buildingLevel = heirarchyData.recordset[0].BuildingLevel;

                          customLogicBuId.forEach((element) => {
                            if (
                              element.buId == customer.Buid &&
                              element.label == customer.HierarchyLebel
                            ) {
                              buildingLevel = element.level;
                            }
                          });

                          let unitTypeLevelNum = parseInt(buildingLevel.charAt(5)) + 1;
                          let unitTypeLevel = 'Level' + unitTypeLevelNum;

                          let customer_bookings_units_result = await destinationPool
                            .request()
                            .input('customerId', sql.Int, cust.id)
                            .input('fv_booking_id', sql.Int, customer.BookingId)
                            .input('unitId', sql.Int, customer.PrimaryUnitId)
                            .input('fv_agreement_value', sql.Decimal, agreementValue)
                            .input('BuId', sql.Int, customer.Buid)
                            .input('project', sql.VarChar, customer.BUName)
                            .input('wing', sql.VarChar, matchedInventory[buildingLevel])
                            .input(
                              'unit_type',
                              sql.VarChar,
                              unitTypeLevel === 'Level5'
                                ? matchedInventory.Typology
                                : matchedInventory[unitTypeLevel]
                            )
                            .input('unit_no', sql.VarChar, customer.UnitNo)
                            .input('floor_no', sql.VarChar, matchedInventory.FloorDesc)
                            .input('area', sql.Int, matchedInventory.Area3)
                            .input('PAN', sql.VarChar, customerPAN.substring(0, 10))
                            .query(
                              'INSERT INTO customer_bookings_units (customer_id,fv_booking_id, unit_id, fv_agreement_value, BuId, project, wing, unit_type, unit_no, floor, area,PAN) OUTPUT INSERTED.* VALUES (@customerId, @fv_booking_id, @unitId, @fv_agreement_value, @BuId, @project, @wing, @unit_type, @unit_no, @floor_no, @area,@PAN)'
                            );

                          rnlExistingBookingMap.set(
                            bookingKey,
                            customer_bookings_units_result.recordset[0]
                          );
                          logger.info(
                            `Inserted Customer Booking Unit - CustomerId: ${cust.id}, fv_booking_id: ${customer.BookingId}, unit_id: ${customer.PrimaryUnitId}`
                          );

                          let customer_bookings_units_id =
                            customer_bookings_units_result.recordset[0].id;

                          await destinationPool
                            .request()
                            .input('customerId', sql.Int, cust.id)
                            .input('customer_booking_unit_id', sql.Int, customer_bookings_units_id)
                            .query(
                              'UPDATE customers SET customer_booking_unit_id = @customer_booking_unit_id WHERE customer_id = @customerId'
                            );
                          logger.info(
                            `Updated Customer - CustomerId: ${cust.id}, customer_booking_unit_id: ${customer_bookings_units_id}`
                          );
                        }
                      } else if (booking && booking.fv_booking_id !== customer.BookingId) {
                        const unitResult = await destinationPool
                          .request()
                          .input('unitId', sql.Int, customer.PrimaryUnitId)
                          .query('SELECT 1 FROM customer_bookings_units WHERE unit_id = @unitId');

                        if (unitResult.recordset.length === 0) {
                          const agreementValueData = await sourcePool
                            .request()
                            .input('BUId', sql.Int, customer.Buid)
                            .input('BookingId', sql.Int, customer.BookingId)
                            .query(
                              `Select Sum(BasicAmountLCY) as av_value From CRM.BookingScheduleDetail Where BUId = @BUId and BookingId = @BookingId And RevenueHeadId = 13`
                            );

                          const agreementValue = agreementValueData.recordset[0].av_value;

                          const heirarchyData = await destinationPool
                            .request()
                            .input('BuId', sql.Int, customer.Buid)
                            .query(
                              'SELECT BuildingLevel FROM HierarchyLevelMapping WHERE BuId = @BuId'
                            );

                          let buildingLevel = heirarchyData.recordset[0].BuildingLevel;

                          customLogicBuId.forEach((element) => {
                            if (
                              element.buId == customer.Buid &&
                              element.label == customer.HierarchyLebel
                            ) {
                              buildingLevel = element.level;
                            }
                          });

                          let unitTypeLevelNum = parseInt(buildingLevel.charAt(5)) + 1;
                          let unitTypeLevel = 'Level' + unitTypeLevelNum;

                          let customer_bookings_units_result = await destinationPool
                            .request()
                            .input('customerId', sql.Int, cust.id)
                            .input('fv_booking_id', sql.Int, customer.BookingId)
                            .input('unitId', sql.Int, customer.PrimaryUnitId)
                            .input('fv_agreement_value', sql.Decimal, agreementValue)
                            .input('BuId', sql.Int, customer.Buid)
                            .input('project', sql.VarChar, customer.BUName)
                            .input('wing', sql.VarChar, matchedInventory[buildingLevel])
                            .input(
                              'unit_type',
                              sql.VarChar,
                              unitTypeLevel === 'Level5'
                                ? matchedInventory.Typology
                                : matchedInventory[unitTypeLevel]
                            )
                            .input('unit_no', sql.VarChar, customer.UnitNo)
                            .input('floor_no', sql.VarChar, matchedInventory.FloorDesc)
                            .input('area', sql.Int, matchedInventory.Area3)
                            .input('PAN', sql.VarChar, customerPAN.substring(0, 10))
                            .query(
                              'INSERT INTO customer_bookings_units (customer_id,fv_booking_id, unit_id, fv_agreement_value, BuId, project, wing, unit_type, unit_no, floor, area,PAN) OUTPUT INSERTED.* VALUES (@customerId, @fv_booking_id, @unitId, @fv_agreement_value, @BuId, @project, @wing, @unit_type, @unit_no, @floor_no, @area,@PAN)'
                            );

                          rnlExistingBookingMap.set(
                            bookingKey,
                            customer_bookings_units_result.recordset[0]
                          );
                          logger.info(
                            `Inserted Customer Booking Unit - CustomerId: ${cust.id}, fv_booking_id: ${customer.BookingId}, unit_id: ${customer.PrimaryUnitId}`
                          );
                          let customer_bookings_units_id =
                            customer_bookings_units_result.recordset[0].id;

                          await destinationPool
                            .request()
                            .input('customerId', sql.Int, cust.id)
                            .input('customer_booking_unit_id', sql.Int, customer_bookings_units_id)
                            .query(
                              'UPDATE customers SET customer_booking_unit_id = @customer_booking_unit_id WHERE customer_id = @customerId'
                            );
                          logger.info(
                            `Updated Customer - CustomerId: ${cust.id}, customer_booking_unit_id: ${customer_bookings_units_id}`
                          );
                        }
                      }
                    }
                  }
                }
              } else {
                let pan_verification_body = JSON.stringify({
                  id_number: customerPAN,
                });

                let response;
                let pan_response;

                if (!panVerificationCache.has(customerPAN)) {
                  try {
                    response = await axios.post(
                      'https://kyc-api.surepass.io/api/v1/pan/pan',
                      pan_verification_body,
                      {
                        headers: {
                          'Content-Type': 'application/json',
                          Authorization: `Bearer ${process.env.PAN_TOKEN}`,
                        },
                      }
                    );
                  } catch (error) {
                    logger.error('PAN verification error:', error.response?.data);
                    response = error.response;
                  }
                  pan_response = response?.data;
                  pan_verified = pan_response.data?.full_name != null ? true : false;
                  pan_name = pan_response.data?.full_name;

                  console.log('pan_response', pan_response);

                  await destinationPool
                    .request()
                    .input('PAN', sql.VarChar, customerPAN)
                    .input('pan_verified', sql.Bit, pan_verified ? 1 : 0)
                    .input('full_name', sql.NVarChar, pan_name ? pan_name : null)
                    .query(
                      `MERGE pan_verification_cache AS target
                          USING (SELECT @PAN AS PAN) AS source
                          ON target.PAN = source.PAN

                          WHEN MATCHED THEN
                              UPDATE SET 
                                  pan_verified = @pan_verified,
                                  full_name = @full_name,
                                  updated_at = GETDATE()

                          WHEN NOT MATCHED THEN
                              INSERT (PAN, pan_verified, full_name)
                              VALUES (@PAN, @pan_verified, @full_name);`
                    );
                  panVerificationCache.set(customerPAN, {
                    pan_verified,
                    full_name: pan_name,
                  });
                }

                if (pan_verified && pan_name) {
                  let cleanedName = customer.FullName.replace(/^(Mr\.|Ms\.|Mrs\.)\s*/, '');

                  const insertedCustomer = await destinationPool
                    .request()
                    .input('name', sql.NVarChar, pan_name ? pan_name : cleanedName)
                    .input('mobile', sql.NVarChar, normalizedMobileNumber)
                    .input('email', sql.NVarChar, customer.Email ? customer.Email : null)
                    .input('dob', sql.Date, customer.DOB)
                    .input('PAN', sql.VarChar, customerPAN ? customerPAN.substring(0, 10) : null)
                    .input('pan_verified', sql.Bit, pan_verified ? 1 : 0)
                    .input('country_code', sql.VarChar, countryCode)
                    .query(
                      "INSERT INTO customers (name, mobile, email, role, dob, PAN, pan_verified, country_code) OUTPUT INSERTED.* VALUES (@name, @mobile, @email, 'USER', @dob, @PAN, @pan_verified, @country_code)"
                    );
                  logger.info(
                    `Inserted Customer - Name: ${pan_name ? pan_name : cleanedName}, Mobile: ${customer.MObile}(${normalizedMobileNumber}), Email: ${customer.Email}, PAN: ${customerPAN}`
                  );

                  if (insertedCustomer.recordset.length > 0) {
                    rnlCustomerMap.set(`${customerPAN}`, insertedCustomer.recordset[0]);

                    await destinationPool
                      .request()
                      .input('PAN', sql.VarChar, customerPAN)
                      .input('customerId', sql.Int, insertedCustomer.recordset[0].id)
                      .query('UPDATE customers SET customer_id = @customerId WHERE PAN = @PAN');
                    logger.info(
                      `Updated Customer - PAN: ${customerPAN}, CustomerId: ${insertedCustomer.recordset[0].id}`
                    );
                    if (inventoryResult.recordset.length > 0) {
                      const matchedInventory = inventoryResult.recordset.find(
                        (unit) => unit.UnitId === customer.PrimaryUnitId
                      );

                      if (matchedInventory) {
                        if (!booking) {
                          const unitResult = await destinationPool
                            .request()
                            .input('unitId', sql.Int, customer.PrimaryUnitId)
                            .query('SELECT 1 FROM customer_bookings_units WHERE unit_id = @unitId');

                          if (unitResult.recordset.length === 0) {
                            const agreementValueData = await sourcePool
                              .request()
                              .input('BUId', sql.Int, customer.Buid)
                              .input('BookingId', sql.Int, customer.BookingId)
                              .query(
                                `Select Sum(BasicAmountLCY) as av_value From CRM.BookingScheduleDetail Where BUId = @BUId and BookingId = @BookingId And RevenueHeadId = 13`
                              );

                            const agreementValue = agreementValueData.recordset[0].av_value;

                            const heirarchyData = await destinationPool
                              .request()
                              .input('BuId', sql.Int, customer.Buid)
                              .query(
                                'SELECT BuildingLevel FROM HierarchyLevelMapping WHERE BuId = @BuId'
                              );

                            let buildingLevel = heirarchyData.recordset[0].BuildingLevel;

                            customLogicBuId.forEach((element) => {
                              if (
                                element.buId == customer.Buid &&
                                element.label == customer.HierarchyLebel
                              ) {
                                buildingLevel = element.level;
                              }
                            });

                            let unitTypeLevelNum = parseInt(buildingLevel.charAt(5)) + 1;
                            let unitTypeLevel = 'Level' + unitTypeLevelNum;

                            let customer_bookings_units_result = await destinationPool
                              .request()
                              .input('customerId', sql.Int, insertedCustomer.recordset[0].id)
                              .input('fv_booking_id', sql.Int, customer.BookingId)
                              .input('unitId', sql.Int, customer.PrimaryUnitId)
                              .input('fv_agreement_value', sql.Decimal, agreementValue)
                              .input('BuId', sql.Int, customer.Buid)
                              .input('project', sql.VarChar, customer.BUName)
                              .input('wing', sql.VarChar, matchedInventory[buildingLevel])
                              .input(
                                'unit_type',
                                sql.VarChar,
                                unitTypeLevel === 'Level5'
                                  ? matchedInventory.Typology
                                  : matchedInventory[unitTypeLevel]
                              )
                              .input('unit_no', sql.VarChar, customer.UnitNo)
                              .input('floor_no', sql.VarChar, matchedInventory.FloorDesc)
                              .input('area', sql.Int, matchedInventory.Area3)
                              .input(
                                'PAN',
                                sql.VarChar,
                                customerPAN ? customerPAN.substring(0, 10) : null
                              )
                              .query(
                                'INSERT INTO customer_bookings_units (customer_id,fv_booking_id, unit_id, fv_agreement_value, BuId, project, wing, unit_type, unit_no, floor, area,PAN) OUTPUT INSERTED.* VALUES (@customerId, @fv_booking_id, @unitId, @fv_agreement_value, @BuId, @project, @wing, @unit_type, @unit_no, @floor_no, @area,@PAN)'
                              );

                            rnlExistingBookingMap.set(
                              bookingKey,
                              customer_bookings_units_result.recordset[0]
                            );
                            logger.info(
                              `Inserted Customer Booking Unit - CustomerId: ${insertedCustomer.recordset[0].id}, fv_booking_id: ${customer.BookingId}, unit_id: ${customer.PrimaryUnitId}`
                            );
                            let customer_bookings_units_id =
                              customer_bookings_units_result.recordset[0].id;

                            await destinationPool
                              .request()
                              .input('customerId', sql.Int, insertedCustomer.recordset[0].id)
                              .input(
                                'customer_booking_unit_id',
                                sql.Int,
                                customer_bookings_units_id
                              )
                              .query(
                                'UPDATE customers SET customer_booking_unit_id = @customer_booking_unit_id WHERE customer_id = @customerId'
                              );

                            logger.info(
                              `Updated Customer - CustomerId: ${insertedCustomer.recordset[0].id}, customer_booking_unit_id: ${customer_bookings_units_id}`
                            );
                          }

                          const contactResult = await destinationPool
                            .request()
                            .input('customerId', sql.Int, insertedCustomer.recordset[0].id)
                            .input('mobile', sql.VarChar, normalizedMobileNumber)
                            .input('email', sql.VarChar, customer.Email ? customer.Email : null)
                            .query(
                              `SELECT 1 FROM customer_contacts 
                                  WHERE customer_id = @customerId 
                                  AND PAN = @PAN 
                                  AND (mobile = @mobile OR email = @email) 
                                  AND NOT (mobile IS NULL AND email IS NULL)`
                            );

                          if (contactResult.recordset.length === 0) {
                            await destinationPool
                              .request()
                              .input('customerId', sql.Int, insertedCustomer.recordset[0].id)
                              .input('mobile', sql.VarChar, normalizedMobileNumber)
                              .input('email', sql.VarChar, customer.Email ? customer.Email : null)
                              .input(
                                'PAN',
                                sql.VarChar,
                                customerPAN ? customerPAN.substring(0, 10) : null
                              )
                              .input('unit_id', sql.Int, customer.PrimaryUnitId)
                              .input('country_code', sql.VarChar, countryCode)
                              .query(
                                'INSERT INTO customer_contacts (customer_id, mobile, email, PAN, unit_id, country_code) VALUES (@customerId, @mobile, @email, @PAN, @unit_id, @country_code)'
                              );
                            logger.info(
                              `Inserted Customer Contact - CustomerId: ${insertedCustomer.recordset[0].id}, Mobile: ${customer.MObile}(${normalizedMobileNumber}), Email: ${customer.Email}`
                            );
                          }
                        }
                      }
                    }
                  }
                } else {
                  logger.error(
                    'PAN verification failed for customer with PAN:',
                    customerPAN,
                    'Response:',
                    pan_response
                  );
                }
              }
            } else {
              skippedCount++;
            }
          } catch (e) {
            logger.error(`Error processing customer: ${customerPAN}`, e);
          }

          count++;
        }
      }
      logger.info(`Processed ${count} customers`);
      logger.info(`Skipped ${skippedCount} customers`);
    }
    console.log('syncDailyCustomers ended...');
  } catch (e) {
    console.error(e);
    logger.error(e);
    if (transaction) {
      await transaction.rollback();
    }
  } finally {
    if (sourcePool) {
      // await sourcePool.close();
    }
    if (destinationPool) {
      // await destinationPool.close();
    }
  }
};

export async function syncLeadsToSalesApp() {
  let pool;
  try {
    //connection
    pool = await connectToDatabase();
    if (!pool) {
      throw new Error('Database connection failed.');
    }
    let leadsResult;
    //query execution for salesappleadid = null AND (kyc done =1 or relationship=self)
    try {
      leadsResult = await pool.request().query(`
      SELECT *
      FROM leads
      WHERE sales_app_lead_id IS NULL
      AND (IsKycDone = 1 OR leadRelationship ='Self');
      `);
    } catch (sqlError) {
      throw new Error(`SQL query execution failed: ${sqlError.message}`);
    }
    let leads = leadsResult.recordset;

    if (!leads || leads.length === 0) {
      // console.log('No new leads to sync.');
      return;
    }
    // console.log(`Found ${leads.length} leads to sync.`);
    // for each lead
    for (let lead of leads) {
      try {
        await addLeadToSalesApp(lead.user_id, lead.name, lead);
        // console.log(`Successfully added lead ID ${lead.id} to Sales App.`);
      } catch (apiError) {
        console.error(`Failed to add lead ID ${lead.id} to Sales App: ${apiError.message}`);
        continue;
      }
    }
    console.log('syncLeadsToSalesApp completed.');
  } catch (error) {
    console.error('Critical error in syncLeadsToSalesApp:', error.message);
    throw error;
  } finally {
    if (pool) {
      // try {
      //   await pool.close();
      // } catch (closeError) {
      //   console.error(
      //     "Error closing the database connection:",
      //     closeError.message
      //   );
      // }
    }
  }
}

//takes 5 min
// export const syncDailyCoapplicants = async () => {
//   console.log('syncDailyCoapplicants started...');
//   let sourcePool, destinationPool;

//   try {
//     // 1️⃣ CRM DB
//     sourcePool = await connectToLiveDatabase();

//     const coapplicantDataResult = await sourcePool.request().query(`
//       SELECT
//         A.Tenantid,
//         A.Buid,
//         BA.Description AS BUName,
//         A.ApplicationId,
//         BU.PrimaryUnitId,
//         U.Code AS UnitNo,
//         PH.HierarchyLebel,
//         A.CustomerType,
//         C.UDF_16 AS PAN,
//         C.FullName,
//         C.Email,
//         C.Mobile,
//         C.DOB,
//         BU.DocumentNo AS BookingNo,
//         BU.Id AS BookingId,
//         AG.DocumentNo AS AgreementNO
//       FROM crm.bookingcustomerdetail A WITH (NOLOCK)
//       INNER JOIN (
//         SELECT MAX(ID) ID, Tenantid, Buid, customerid, applicationid, CustomerType
//         FROM crm.bookingcustomerdetail WITH (NOLOCK)
//         WHERE tenantid = 75
//         GROUP BY customerid, applicationid, CustomerType, TenantId, Buid
//         HAVING SUM([Status]) = 1
//       ) B ON B.ID = A.ID AND B.TenantId = A.Tenantid
//       INNER JOIN CRM.Customer C WITH (NOLOCK) ON C.Id = A.CustomerId
//       INNER JOIN CRM.Booking BU WITH (NOLOCK) ON BU.ApplicationId = A.ApplicationId
//       INNER JOIN CRM.BookingApplication AP WITH (NOLOCK) ON AP.Id = A.ApplicationId
//       INNER JOIN CRM.UnitAgreement AG ON AG.BookingId = BU.Id
//       LEFT JOIN CRM.Unit U ON U.Id = BU.PrimaryUnitId
//       LEFT JOIN CRM.ProjectHierarchy PH ON PH.Id = BU.ProjectHierarchyId
//       LEFT JOIN Framework.BusinessUnit BA ON BA.Id = A.BUId
//       WHERE
//         (BU.IsCancelled IS NULL OR BU.IsCancelled = 0)
//         AND (AP.ApplicationCancelled IS NULL OR AP.ApplicationCancelled = 0)
//         AND AG.AgreementDate IS NOT NULL
//         AND AG.RegistrationNo IS NOT NULL
//         AND A.CustomerType = 'C'
//     `);

//     // 2️⃣ Destination DB
//     destinationPool = await connectToDatabase();

//     // 3️⃣ Existing co-applicants (MAP with id)
//     const existingCoapplicantsResult = await destinationPool.request().query(`
//       SELECT id, PAN, fv_booking_id
//       FROM co_applicants
//     `);

//     const existingCoapplicantMap = new Map();
//     existingCoapplicantsResult.recordset.forEach(r => {
//       existingCoapplicantMap.set(`${r.PAN}-${r.fv_booking_id}`, r.id);
//     });

//     // 4️⃣ customer_booking_units
//     const customerBookingUnitResult = await destinationPool.request().query(`
//       SELECT id AS customer_booking_unit_id, customer_id, fv_booking_id, unit_id
//       FROM customer_bookings_units
//     `);

//     const bookingUnitMap = new Map();
//     customerBookingUnitResult.recordset.forEach(row => {
//       bookingUnitMap.set(
//         `${row.fv_booking_id}-${row.unit_id}`,
//         row
//       );
//     });

//     // 5️⃣ Batch processing
//     const BATCH_SIZE = 500;
//     let inserted = 0;
//     let updated = 0;
//     let skipped = 0;

//     for (let i = 0; i < coapplicantDataResult.recordset.length; i += BATCH_SIZE) {
//       const batch = coapplicantDataResult.recordset.slice(i, i + BATCH_SIZE);
//       console.log(`➡ Processing batch ${i / BATCH_SIZE + 1}`);

//       for (const c of batch) {
//         if (!c.PAN || !c.BookingId || !c.PrimaryUnitId) {
//           skipped++;
//           continue;
//         }

//         const bookingKey = `${c.BookingId}-${c.PrimaryUnitId}`;
//         const bookingInfo = bookingUnitMap.get(bookingKey);
//         if (!bookingInfo) {
//           skipped++;
//           continue;
//         }

//         const key = `${c.PAN}-${bookingInfo.fv_booking_id}`;
//         const existingId = existingCoapplicantMap.get(key);

//         // 🔄 UPDATE
//         if (existingId) {
//           await destinationPool.request()
//             .input('id', sql.Int, existingId)
//             .input('mobile', sql.NVarChar, c.Mobile)
//             .input('email', sql.NVarChar, c.Email)
//             .query(`
//               UPDATE co_applicants
//               SET mobile = @mobile,
//                   email = @email,
//                   updated_at = GETDATE()
//               WHERE id = @id
//             `);

//           updated++;
//           continue;
//         }

//         // ➕ INSERT
//         await destinationPool.request()
//           .input('customer_id', sql.Int, bookingInfo.customer_id)
//           .input('fv_booking_id', sql.Int, bookingInfo.fv_booking_id)
//           .input('unit_id', sql.Int, bookingInfo.unit_id)
//           .input('primary_unit_id', sql.Int, c.PrimaryUnitId)
//           .input('hierarchy_level', sql.VarChar, c.HierarchyLebel)
//           .input('PAN', sql.VarChar, c.PAN)
//           .input('full_name', sql.NVarChar, c.FullName)
//           .input('email', sql.NVarChar, c.Email)
//           .input('mobile', sql.NVarChar, c.Mobile)
//           .input('dob', sql.Date, c.DOB)
//           .input('tenant_id', sql.Int, c.Tenantid)
//           .input('buid', sql.Int, c.Buid)
//           .input('unit_no', sql.VarChar, c.UnitNo)
//           .input('customer_type', sql.VarChar, c.CustomerType)
//           .input('agreement_no', sql.VarChar, c.AgreementNO)
//           .input('booking_no', sql.VarChar, c.BookingNo)
//           .input('application_id', sql.Int, c.ApplicationId)
//           .input('bu_name', sql.VarChar, c.BUName)
//           .input('customer_booking_unit_id', sql.Int, bookingInfo.customer_booking_unit_id)
//           .query(`
//             INSERT INTO co_applicants (
//               customer_id,
//               fv_booking_id,
//               unit_id_from_booking_unit,
//               primary_unit_id,
//               hierarchy_level,
//               PAN,
//               full_name,
//               email,
//               mobile,
//               dob,
//               tenant_id,
//               buid,
//               unit_no,
//               customer_type,
//               agreement_no,
//               booking_no,
//               application_id,
//               bu_name,
//               customer_booking_unit_id
//             ) VALUES (
//               @customer_id,
//               @fv_booking_id,
//               @unit_id,
//               @primary_unit_id,
//               @hierarchy_level,
//               @PAN,
//               @full_name,
//               @email,
//               @mobile,
//               @dob,
//               @tenant_id,
//               @buid,
//               @unit_no,
//               @customer_type,
//               @agreement_no,
//               @booking_no,
//               @application_id,
//               @bu_name,
//               @customer_booking_unit_id
//             )
//           `);

//         existingCoapplicantMap.set(key, true);
//         inserted++;
//       }
//     }

//     console.log(`✅ Sync Done | Inserted: ${inserted}, Updated: ${updated}, Skipped: ${skipped}`);

//   } catch (err) {
//     console.error('❌ syncDailyCoapplicants failed:', err);
//   } finally {
//     if (sourcePool) await sourcePool.close();
//     if (destinationPool) await destinationPool.close();
//   }
// };
//takes 10 to 20 sec
export const syncDailyCoapplicants = async () => {
  console.log('syncDailyCoapplicants started...');
  let sourcePool, destinationPool;

  try {
    // 1️⃣ CRM DB
    sourcePool = await connectToLiveDatabase();

    const coapplicantDataResult = await sourcePool.request().query(`
      SELECT 
        A.Tenantid,
        A.Buid,
        BA.Description AS BUName,
        A.ApplicationId,
        BU.PrimaryUnitId,
        U.Code AS UnitNo,
        PH.HierarchyLebel,
        A.CustomerType,
        COALESCE(C.PAN, C.UDF_16) AS PAN,
        C.FullName,
        C.Email,
        C.Mobile,
        C.DOB,
        BU.DocumentNo AS BookingNo,
        BU.Id AS BookingId,
        AG.DocumentNo AS AgreementNO
      FROM crm.bookingcustomerdetail A WITH (NOLOCK)
      INNER JOIN (
        SELECT MAX(ID) ID, Tenantid, Buid, customerid, applicationid, CustomerType
        FROM crm.bookingcustomerdetail WITH (NOLOCK)
        WHERE tenantid = 75
        GROUP BY customerid, applicationid, CustomerType, TenantId, Buid
        HAVING SUM([Status]) = 1
      ) B ON B.ID = A.ID AND B.TenantId = A.Tenantid
      INNER JOIN CRM.Customer C WITH (NOLOCK) ON C.Id = A.CustomerId
      INNER JOIN CRM.Booking BU WITH (NOLOCK) ON BU.ApplicationId = A.ApplicationId
      INNER JOIN CRM.BookingApplication AP WITH (NOLOCK) ON AP.Id = A.ApplicationId
      INNER JOIN CRM.UnitAgreement AG ON AG.BookingId = BU.Id
      LEFT JOIN CRM.Unit U ON U.Id = BU.PrimaryUnitId
      LEFT JOIN CRM.ProjectHierarchy PH ON PH.Id = BU.ProjectHierarchyId
      LEFT JOIN Framework.BusinessUnit BA ON BA.Id = A.BUId
      WHERE 
        (BU.IsCancelled IS NULL OR BU.IsCancelled = 0)
        AND (AP.ApplicationCancelled IS NULL OR AP.ApplicationCancelled = 0)
        AND AG.AgreementDate IS NOT NULL
        AND AG.RegistrationNo IS NOT NULL
        AND A.CustomerType = 'C'
    `);

    // 2️⃣ Destination DB
    destinationPool = await connectToDatabase();

    // Existing co-applicants
    const existing = await destinationPool.request().query(`
      SELECT id, PAN, fv_booking_id FROM co_applicants
    `);

    const existingMap = new Map();
    existing.recordset.forEach((r) => {
      existingMap.set(`${r.PAN}-${r.fv_booking_id}`, r.id);
    });

    // customer_booking_units
    const bookings = await destinationPool.request().query(`
      SELECT id AS customer_booking_unit_id, customer_id, fv_booking_id, unit_id
      FROM customer_bookings_units
    `);

    const bookingMap = new Map();
    bookings.recordset.forEach((b) => {
      bookingMap.set(`${b.fv_booking_id}-${b.unit_id}`, b);
    });

    const BATCH_SIZE = 500;
    let inserted = 0;
    // let updated = 0;
    let skipped = 0;

    for (let i = 0; i < coapplicantDataResult.recordset.length; i += BATCH_SIZE) {
      const batch = coapplicantDataResult.recordset.slice(i, i + BATCH_SIZE);

      // const updates = [];
      const inserts = [];

      for (const coApplicant of batch) {
        if (!coApplicant.PAN || !coApplicant.BookingId || !coApplicant.PrimaryUnitId) {
          skipped++;
          continue;
        }

        const booking = bookingMap.get(`${coApplicant.BookingId}-${coApplicant.PrimaryUnitId}`);
        if (!booking) {
          skipped++;
          continue;
        }

        const key = `${coApplicant.PAN}-${booking.fv_booking_id}`;
        const existingId = existingMap.get(key);

        if (existingId) {
          // updates.push({
          //   id: existingId,
          //   mobile: c.Mobile,mobile: c.Mobile ? c.Mobile.replace(/^\+91[- ]?/, '') : null,
          //   email: c.Email
          // });
          // updated++;
          skipped++;
        } else {
          // 🔐 PAN verification (ENABLE LATER)
          let pan_verified = true; // default true for non-production
          // let panName = coApplicant.FullName;

          // 🔐 PAN verification only in production
          if (process.env.NODE_ENV === 'production') {
            pan_verified = false;

            if (coApplicant.PAN) {
              const pan_verification_body = {
                id_number: coApplicant.PAN,
              };

              let response;
              try {
                response = await axios.post(
                  'https://kyc-api.surepass.io/api/v1/pan/pan',
                  pan_verification_body,
                  {
                    headers: {
                      'Content-Type': 'application/json',
                      Authorization: `Bearer ${process.env.PAN_TOKEN}`,
                    },
                    timeout: 10000, // ⬅️ avoid hanging cron
                  }
                );
              } catch (error) {
                logger.error(
                  `PAN verification failed for PAN ${coApplicant.PAN}`,
                  error?.response?.data || error.message
                );
                response = null;
              }

              const pan_response = response?.data;

              if (
                pan_response?.status_code === 200 ||
                pan_response?.success === true ||
                pan_response?.data?.full_name
              ) {
                pan_verified = true;
                // panName = pan_response?.data?.full_name || coApplicant.FullName;
              }
            }
          }

          // ⛔ Skip insert if PAN invalid (ONLY in production)
          if (!pan_verified) {
            skipped++;
            continue;
          }

          inserts.push({
            customer_id: booking.customer_id,
            fv_booking_id: booking.fv_booking_id,
            primary_unit_id: coApplicant.PrimaryUnitId,
            hierarchy_level: coApplicant.HierarchyLebel,
            PAN: coApplicant.PAN,
            full_name: coApplicant.FullName,
            email: coApplicant.Email,
            mobile: coApplicant.Mobile ? coApplicant.Mobile.replace(/^\+91[- ]?/, '') : null,
            dob: coApplicant.DOB,
            tenant_id: coApplicant.Tenantid,
            buid: coApplicant.Buid,
            unit_no: coApplicant.UnitNo,
            customer_type: coApplicant.CustomerType,
            agreement_no: coApplicant.AgreementNO,
            booking_no: coApplicant.BookingNo,
            application_id: coApplicant.ApplicationId,
            bu_name: coApplicant.BUName,
            customer_booking_unit_id: booking.customer_booking_unit_id,
          });
          inserted++;
        }
      }

      // // 🔄 Batch UPDATE
      // if (updates.length) {
      //   await destinationPool.request()
      //     .input('updates', sql.NVarChar(sql.MAX), JSON.stringify(updates))
      //     .query(`
      //       UPDATE c
      //       SET
      //         c.mobile = u.mobile,
      //         c.email = u.email,
      //         c.updated_at = GETDATE()
      //       FROM co_applicants c
      //       INNER JOIN OPENJSON(@updates)
      //       WITH (
      //         id INT,
      //         mobile NVARCHAR(200),
      //         email NVARCHAR(200)
      //       ) u ON c.id = u.id
      //     `);
      // }

      // ➕ Batch INSERT
      if (inserts.length) {
        await destinationPool
          .request()
          .input('inserts', sql.NVarChar(sql.MAX), JSON.stringify(inserts)).query(`
            INSERT INTO co_applicants (
              customer_id,
              fv_booking_id,
              primary_unit_id,
              hierarchy_level,
              PAN,
              full_name,
              email,
              mobile,
              dob,
              tenant_id,
              buid,
              unit_no,
              customer_type,
              agreement_no,
              booking_no,
              application_id,
              bu_name,
              customer_booking_unit_id
            )
            SELECT
              customer_id,
              fv_booking_id,
              primary_unit_id,
              hierarchy_level,
              PAN,
              full_name,
              email,
              mobile,
              dob,
              tenant_id,
              buid,
              unit_no,
              customer_type,
              agreement_no,
              booking_no,
              application_id,
              bu_name,
              customer_booking_unit_id
            FROM OPENJSON(@inserts)
            WITH (
              customer_id INT,
              fv_booking_id INT,
              primary_unit_id INT,
              hierarchy_level NVARCHAR(100),
              PAN NVARCHAR(20),
              full_name NVARCHAR(200),
              email NVARCHAR(200),
              mobile NVARCHAR(200),
              dob DATE,
              tenant_id INT,
              buid INT,
              unit_no NVARCHAR(50),
              customer_type NVARCHAR(10),
              agreement_no NVARCHAR(100),
              booking_no NVARCHAR(100),
              application_id INT,
              bu_name NVARCHAR(200),
              customer_booking_unit_id INT
            )
          `);
      }
    }

    console.log(`✅ syncDailyCoapplicants Done | Inserted: ${inserted}, Skipped: ${skipped}`);
  } catch (err) {
    console.error('❌ syncDailyCoapplicants failed:', err);
  }
};

const getFarvisionCheck = async (bookingId) => {
  try {
    const vjdLivePool = await connectToLiveDatabase();

    // Query to get the DocumentNo for the given bookingId
    const bookingDocumentNoQuery = await vjdLivePool
      .request()
      .input('bookingId', sql.Int, bookingId).query(`
        SELECT DocumentNo 
        FROM CRM.Booking 
        WHERE id = @bookingId
      `);

    const bookingDocumentNo = bookingDocumentNoQuery.recordset[0]?.DocumentNo;

    if (!bookingDocumentNo) {
      console.error('No booking document found for bookingId:', bookingId);
      return { isValid: false, agreementDate: null }; // Return false and no date if no booking is found
    }

    // Now, verify the agreement using the DocumentNo
    const getAgreementIdBody = {
      searchFilter: [
        { key: 'bookingNo', value: bookingDocumentNo },
        // other required filters
      ],
      pageSize: 10,
      pageNo: 1,
      appId: 12,
      filterStatus: 0,
      isReportServer: true,
      approvalBaseUrl: 'https://vjerp.farvisioncloud.com',
      approvalToken: process.env.GET_AGREEMENTID_FROM_BOOKINGNO_API_APPROVAL_TOKEN,
    };

    const agreementIdQuery = await axios.post(
      process.env.GET_AGREEMENTID_FROM_BOOKINGNO_API,
      getAgreementIdBody,
      {
        headers: {
          Authorization: `apikey ${process.env.GET_AGREEMENTID_FROM_BOOKINGNO_API_APPROVAL_API_KEY}`,
          'Content-Type': 'application/json',
        },
      }
    );

    const agreementNo = agreementIdQuery?.data?.findData[0]?.id;

    if (!agreementNo) {
      console.error('Agreement ID not found for DocumentNo:', bookingDocumentNo);
      return { isValid: false, agreementDate: null }; // Return false and no date if agreement is not found
    }

    // Fetch the agreement date using the agreementNo
    const agreementDateQuery = await axios.get(
      `${process.env.GET_AGREEMENTDATE_FROM_AGREEMENTID_API}/UnitAgreement(${agreementNo})`,
      {
        headers: {
          Authorization: `apikey ${process.env.GET_AGREEMENTID_FROM_BOOKINGNO_API_APPROVAL_API_KEY}`,
          'Content-Type': 'application/json',
        },
      }
    );

    const agreementDate = agreementDateQuery?.data?.agreementDate;

    if (!agreementDate) {
      console.error('Agreement date not found for agreementNo:', agreementNo);
      return { isValid: false, agreementDate: null }; // Return false and no date if agreementDate is not found
    }

    // If agreement is found and agreementDate is valid, return true and the agreementDate
    return { isValid: true, agreementDate: agreementDate };
  } catch (error) {
    console.error('Error in Farvision check:', error.message);
    return { isValid: false, agreementDate: null }; // Return false and no date in case of an error
  }
};

export const syncDailyFosAllotmentsFromFarvision = async (req, res) => {
  console.log('syncDailyFosAllotmentsFromFarvision started...');
  try {
    const pool = await connectToFosDatabase();
    // Query to get all allotments where credit_count = 0, status = 'Agreement Done', and booking_id is not null

    const result = await pool.request().query(`
      SELECT id,booking_id 
      FROM fos_lead_allotments
      WHERE credit_count = 0 
        AND status = 'Agreement Done' 
        AND booking_id IS NOT NULL
        AND (fos_farvision_check IS NULL OR fos_farvision_check = 0)
    `);
    // console.log('Executing query to fetch allotments...', result.recordset);
    const allotments = result.recordset;
    // console.log(`Fetched ${allotments.length} allotments for processing.`);

    // Process each allotment
    for (const allotment of allotments) {
      const { booking_id, id } = allotment;

      // Check the validity of the allotment using getFarvisionCheck
      const { isValid, agreementDate } = await getFarvisionCheck(booking_id);

      const istDate = new Date(agreementDate).toLocaleString('en-IN', {
        timeZone: 'Asia/Kolkata',
        hour12: false,
      });

      // Convert to proper SQL format
      const formattedDate = new Date(agreementDate)
        .toLocaleString('sv-SE', { timeZone: 'Asia/Kolkata' })
        .replace('T', ' ');

      if (isValid && formattedDate) {
        // If the allotment is valid, update the fos_farvision_check column to 1
        const updateQuery = `
          UPDATE fos_lead_allotments
          SET fos_farvision_check = 1, farvision_check_datetime = GETDATE(), farvision_agreement_date = @formattedDate
          WHERE id = @id
        `;
        await pool
          .request()
          .input('id', sql.Int, id)
          .input('formattedDate', sql.Date, formattedDate)
          .query(updateQuery);
      }
    }

    console.log('syncDailyFosAllotmentsFromFarvision completed.');

    return res.status(200).json({
      success: true,
      message: 'Fos Allotments Sync completed',
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: 'Error syncing allotments',
      error: error.message,
    });
    console.error('Error syncing allotments:', error.message);
  }
};

//await syncDailyCoapplicants();
// await syncDailyCustomers();
// await syncDailyFosAllotmentsFromFarvision();

// Cron for testing
// cron.schedule(
//   '00 19 * * *',
//   async () => {
//     logger.info(`cron started at ${new Date().toLocaleString()}`);
//     if (process.env.DB_DATABASE === 'RefferalAndLoyalty') {
//       await syncDailyCustomers(); // Disabled customer sync till pan verification logic is fixed.
//       // await syncDailyCoapplicants();
//       // await calculateAsyncTotalRedeemablePointsForAllUsers();
//     }
//     logger.info(`cron ended at ${new Date().toLocaleString()}`);
//   },
//   {
//     timezone: 'Asia/Kolkata', // Set the timezone to Asia/Kolkata
//   }
// );

cron.schedule(
  '30 00 * * *',
  async () => {
    logger.info(`cron started at ${new Date().toLocaleString()}`);
    await syncDailyInventories();
    if (process.env.DB_DATABASE === 'RefferalAndLoyalty') {
      await syncDailyCustomers(); // Disabled customer sync till pan verification logic is fixed.
      // await syncDailyCoapplicants();
      await calculateAsyncTotalRedeemablePointsForAllUsers();
    }
    if (process.env.DB_DATABASE_FOS === 'FOSWalletLIVE') {
      await syncDailyFosAllotmentsFromFarvision();

      logger.info('Starting FOS sync...');
      await syncFOSFromSalesApp();
      logger.info('FOS sync completed.');

      // Sync Leads
      logger.info('Starting Leads sync...');
      await syncFosLeadsFromSalesApp();
      logger.info('Leads sync completed.');

      // Sync Allotments
      logger.info('Starting Allotments sync...');
      await syncFosLeadAllotmentsFromSalesApp();
      logger.info('Allotments sync completed.');
    }
    logger.info(`cron ended at ${new Date().toLocaleString()}`);
  },
  {
    timezone: 'Asia/Kolkata', // Set the timezone to Asia/Kolkata
  }
);
