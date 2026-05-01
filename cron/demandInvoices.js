import sql from 'mssql';
import connectToLiveDatabase from '../db/dbLiveConfig.js';
import connectToDatabase from '../db/dbConfig.js';
import winston from 'winston';
import 'winston-daily-rotate-file';
import path from 'path';
import { fileURLToPath } from 'url';
import cron from 'node-cron';
// import { earlyPaymentRewardPointCreditMessage } from '../utils/walletUtils.js';
// import {
//   lastDayReminderWhatsapp,
//   missedRewardNotificationWhatsapp,
//   slabExpiryReminderWhatsapp,
// } from '../apis/whatsAppApi.js';

import {
  dueDateInvoiceReminderMessage,
  twoDaysBeforeInvoiceReminderMessage,
  rewardPointsNotCreditedMessage,
  earlyPaymentRewardPointCreditMessage,
} from '../utils/walletUtils.js';
import { logGlobalEvent } from '../controllers/LogController/logController.js';

// ES module fix for __dirname
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const LOG_DIR = path.resolve(__dirname, '..', 'demandInvoicesLogs');

const transport = new winston.transports.DailyRotateFile({
  filename: 'demandInvoiceCreation_%DATE%.log',
  dirname: LOG_DIR,
  datePattern: 'YYYY-MM-DD',
  zippedArchive: true,
  maxFiles: '7d',
  level: 'info',
});

export const logger = winston.createLogger({
  level: 'info',
  format: winston.format.combine(
    winston.format.timestamp({ format: 'YYYY-MM-DD HH:mm:ss' }),
    winston.format.printf(
      (info) => `[${info.timestamp}] ${info.level?.toUpperCase()}: ${info.message}`
    )
  ),
  transports: [transport],
});

//logger setup need to be added

// const getFormattedDateForYesterday = () => {
//   const currentDate = new Date();

//   // Calculate yesterday's date (1 day before today)
//   const yesterday = new Date(currentDate);
//   yesterday.setDate(currentDate.getDate() - 1);

//   // Format the date to 'yyyy-mm-dd' (same format as your query)
//   return yesterday.toISOString().split('T')[0]; // "2025-09-16" format
// };

// Declare the global formatted date for yesterday
// const formattedDate = getFormattedDateForYesterday();
// const startOfDay = `${formattedDate} 00:00:00`;
// const endOfDay = `${formattedDate} 23:59:59`;

const fetchInvoiceQuery = `
SELECT 
    C.ID as BUName,  
    C.[DESCRIPTION] as BusinessUnit, 
    GC.[DESCRIPTION] as CompanyName, 
    isnull(I.UDF_25,I.[DocumentNo]) [DocumentNo],  
    I.[DocumentDate],   
    CUST.FullName as CustomerName,   
    BA.[DocumentNo] as ApplicationNo,      
    F.[Code] AS UnitNo,    
    D.Id as BookingID,
    D.[DocumentNo] AS BookingNo,  
    B.[Description] as InvoiceType,  
    Sum(idtl.[AmountLCY]) as Amount,    
    Sum(idtl.[NetAmountLCY]) as NetAmount,   
    Sum(idtl.[NetAmountLCY]-idtl.[AmountLCY]) as Tax,
    idtl.[DueDate],  
    I.CreatedOn as CreatedOn,
    CASE WHEN D.IsCancelled=0 THEN 'Active' else 'Cancel' end AS Status
FROM 
    [CRM].[Invoice] I WITH (NOLOCK)  	
    INNER JOIN [Framework].[BusinessUnit] C WITH (NOLOCK) ON I.[BUId] = C.[Id]  AND  I.[TenantId] = C.[TenantId]
    INNER JOIN [Framework].[BusinessUnit] GC WITH(NOLOCK) ON C.[ParentId] = GC.[ID]        
    INNER JOIN [CRM].[InvoiceDetail] idtl WITH (NOLOCK) ON idtl.[BUId]= C.[Id] AND idtl.[TenantId]=C.[TenantId]  AND I.ID= IDTL.REFID 
    INNER JOIN [CRM].[Booking] D WITH (NOLOCK) On I.[BookingId] = D.[Id]   AND I.[TenantId]=D.[TenantId]
    LEFT JOIN [CRM].[Unit] F WITH (NOLOCK) On D.[PrimaryUnitId] = F.[Id] AND D.[TenantId]=F.[TenantId]
    LEFT JOIN [CRM].[RevenueHead] RH WITH (NOLOCK) ON RH.[Id]=idtl.[RevenueHeadId]   AND RH.[TenantId]=idtl.[TenantId]
    LEFT JOIN [CRM].[BookingScheduleDetail] BS WITH (NOLOCK) ON BS.[ID]= idtl.[ScheduleId]   AND BS.[TenantId]=idtl.[TenantId] 
    LEFT JOIN [Finance].[Ledger] L WITH (NOLOCK) ON L.Id=I.[LedgerId] AND L.[TenantId]=I.[TenantId]
    LEFT JOIN [CRM].[BookingApplication] BA WITH (NOLOCK) ON BA.[Id]= D.[ApplicationId] AND BA.[TenantId]=D.[TenantId]
    LEFT JOIN (
        select customerid,applicationid,CustomerType 
        from crm.bookingcustomerdetail 
        where tenantid=75
        group by customerid,applicationid,CustomerType 
        having sum([Status])=1
    ) ACTIVECUST ON BA.Id=ACTIVECUST.ApplicationId 
    LEFT JOIN CRM.Customer CUST WITH (NOLOCK) ON ACTIVECUST.CustomerId=CUST.Id 
    INNER JOIN [Framework].[Lookups] B WITH (NOLOCK) 
        ON I.[InvoiceType]=B.[LookupId] AND B.[LookupCategory]='INVOICE_TYPE'   
WHERE  
    I.EntryTypeId = 273  
    AND ACTIVECUST.CustomerType='A' 
    AND I.ProvisionalDocType IS NULL
    AND I.[TENANTID] = 75
    AND I.DocumentDate >= '2025-10-01'
    --AND I.DocumentDate >= DATEADD(DAY, DATEDIFF(DAY, 1, GETDATE()), 0)
    --AND I.DocumentDate <  DATEADD(DAY, DATEDIFF(DAY, 0, GETDATE()), 0)
    -- AND I.[id] IN ( 1171731388, 1171656431, 1171656492, 1179077112, 1173104560, 1178107683, 1178305203, 1178323303)
    AND B.[Description] != 'Late Payment Charges'
    AND B.[Description] != 'Adhoc'
    AND D.IsCancelled = 0
    And BS.scheduleId != 594
GROUP BY  
    C.ID, C.[DESCRIPTION], GC.[DESCRIPTION], 
    isnull(I.UDF_25,I.[DocumentNo]), I.[DocumentDate],   
    CUST.FullName, BA.[DocumentNo], F.[Code],    
    D.Id, D.[DocumentNo], B.[Description], idtl.[DueDate],  
    I.CreatedOn, CASE WHEN D.IsCancelled=0 THEN 'Active' else 'Cancel' end
    ORDER BY isnull(I.UDF_25,I.[DocumentNo]) ASC
    `;

const getInvoiceDetailsQuery = `

Select M.InvoiceNo,sum(M.Paid_Amount) As PaidAmt,MAX(M.InstrumentDate) As MaxInstrumentDate from ( 
SELECT    
            D.Description AS BusinessUnit, E.CustomerName, F.Code UnitNo, E.DocumentNo as BookingNo, E.DocumentDate as BookingDate,
            G.DocumentNo as ApplicantionNo, G.DocumentDate as ApplicationDate,
            ISNULL(A.DocumentNo,h.RefNo) as ReceiptNo, 
            ISNULL(A.DocumentDate,H.RefDocDate)ReceiptDate, A.Amount,
            C.Description as PaymentMode
            ,H.InvoiceNo, H.InvoiceDate, H.DueDate,
            I.ScheduleName Schedule,
            J.PrintSerialNo,
            RIGHT('00' + CAST(J.PrintSerialNo AS VARCHAR(2)),2) + '.' + J.Description as RevenueHead,
            CASE WHEN H.ComponentFlag = 0 THEN 'BASIC' ELSE 'TAX' END Component,
            H.DebitAmount as Bill_Amount,H.Paid_Amount,H.Due_Amount,H.Bill_OS,
            ISNULL(K.RefundableLCY,0) As AmountRefunded,
            RIGHT('00'+ISNULL(cast(month(ISNULL(A.DocumentDate,H.RefDocDate)) as varchar),''),2)+'-'+ cast( year(ISNULL(A.DocumentDate,H.RefDocDate)) as varchar) RecptMonYr,
            COUNT(1) OVER() TotalRecordNo,
            H.EntryTypeID,
            L.Description As EntryTypeDesc,
            CASE WHEN E.IsCancelled=0 THEN 'Active' else 'Cancel' end AS Status,
            PH.HierarchyLebel,PH.PName AS Level4,PH.P1Name AS Level3,PH.P2Name AS Level2,PH.P3Name AS Level1,
            /* Add Instrument No and date against usid 22698 */
           CASE 
        WHEN H.EntryTypeID = 137 
        THEN ISNULL(
        (
            SELECT  abc.InstrumentNo 
            FROM CRM.Receipt abc
            WHERE abc.DocumentNo = ISNULL(A.DocumentNo, H.RefNo)
        ),
        ( Select    abcd.InstrumentNo            
            from CRM.Receipt abcd 
            left join CRM.CRMOnAccountAdjustment crmadj on crmadj.ReceiptId = abcd.ID
            Where crmadj.DocumentNO  = ISNULL(A.DocumentNo, H.RefNo)
        )
        )
        
        ELSE 
            Case WHEN A.InstrumentNo =LTRIM(RTRIM('N/A')) THEN  null  ELSE  A.InstrumentNo END 
            END
            InstrumentNo, 



            CASE 
        WHEN H.EntryTypeID = 137 
        THEN ISNULL(
        (
            SELECT  abc.InstrumentDate 
            FROM CRM.Receipt abc
            WHERE abc.DocumentNo = ISNULL(A.DocumentNo, H.RefNo)
        )        ,
        ( Select    abcd.InstrumentDate            
            from CRM.Receipt abcd 
            left join CRM.CRMOnAccountAdjustment crmadj on crmadj.ReceiptId = abcd.ID
            Where crmadj.DocumentNO  = ISNULL(A.DocumentNo, H.RefNo)
        )

        )
        ELSE 
            Case WHEN A.InstrumentNo =LTRIM(RTRIM('N/A')) THEN  null 
            ELSE Case when  A.InstrumentNo is not null then  A.InstrumentDate end end 
            end InstrumentDate
                    
        FROM 
        (            
            SELECT     
                H.InvoiceNo, H.InvoiceDate, H.DueDate, H.ComponentFlag,H.RefId,H.buid,H.LedgerId,H.ScheduleId,H.TenantId,H.RevenueId,
                H.RefNo,B.DebitAmount,H.RefDocDate,EntryTypeID,

                SUM(CASE WHEN H.BILLTYPE = 'B' AND H.DebitAmount <> 0 THEN H.DebitAmount ELSE 0 END) AS Bill_Amount,                
                SUM(CASE WHEN H.BILLTYPE = 'B' AND H.CreditAmount <> 0 THEN H.CreditAmount ELSE 0 END ) AS Paid_Amount,    
                SUM(CASE WHEN H.BILLTYPE = 'B' AND H.DebitAmount <> 0 THEN H.DebitAmount ELSE 0 END) -    
                SUM(CASE WHEN H.BILLTYPE = 'B' AND H.CreditAmount <> 0 THEN H.CreditAmount ELSE 0 END ) AS Due_Amount,    
                ((SUM(CASE WHEN H.BILLTYPE = 'B' AND H.DebitAmount <> 0 THEN H.DebitAmount ELSE 0 END) -    
                SUM(CASE WHEN H.BILLTYPE = 'B' AND H.CreditAmount <> 0 THEN H.CreditAmount ELSE 0 END )) -    
                (SUM(CASE WHEN H.BILLTYPE = 'O' AND H.CreditAmount <> 0 THEN H.CreditAmount ELSE 0 END) -    
                SUM(CASE WHEN H.BILLTYPE=  'O' AND H.DebitAmount <> 0 THEN H.DebitAmount ELSE 0 END))    
                ) As Bill_OS                    
            FROM    
            (         
                SELECT    
                    ISNULL(C.DocumentNo,A.DocumentNo)  InvoiceNo, CAST(A.DocumentDate AS DATE) InvoiceDate, CAST(B.DueDate AS DATE) DueDate, B.DebitAmount,
                    ISNULl(C.ScheduleId,B.ScheduleId)ScheduleId,
                    CASE WHEN A.BillType ='J' THEN C.RevenueId ELSE B.RevenueId END RevenueId, 
                    B.ComponentFlag,
                    CASE WHEN A.BillType ='J' THEN 'B' ELSE A.BILLTYPE END  BILLTYPE,
                    ISNULL(AdJ.DocumentNo,A.RefNo)RefNo,A.RefId,                                
                    --CASE WHEN A.BillType ='J' THEN A.AdjRefId ELSE  A.RefId END RefId,                                
                    A.CreditAmount CreditAmount,a.SubledgerType,A.TenantId,A.BUId,A.LedgerId,B.ID,A.RefDocDate    
                    ,ISNULL(A.TransactionTypeId,C.TransactionTypeId) EntryTypeID
                    
                FROM    
                    Finance.BillDetails A WITH (NOLOCK)
                    INNER JOIN Finance.Bill B WITH (NOLOCK) ON B.ID=A.billId
                    LEFT JOIN Finance.BillDetails  C WITH(NOLOCK) ON  C.TenantId = A.TenantId AND  C.RefId = A.RefId AND  C.TransactionTypeId = A.TransactionTypeId AND  A.BillType = 'J'
                    --LEFT JOIN Finance.BillDetails  AdJ WITH(NOLOCK) ON  ADJ.TenantId = A.TenantId AND  a.refid=adj.RefId and  a.LinkSrlNo=adj.LedgerDetailSerialNo and adj.BillType= 'J' and a.LinkSrlNo=adj.LinkSrlNo /* This is done for find mr no which is adjvance auto adjustment*/
                    LEFT JOIN Finance.BillDetails  AdJ WITH(NOLOCK) ON  ADJ.TenantId = A.TenantId AND  a.refid=adj.RefId and  a.LinkSrlNo=adj.LedgerDetailSerialNo and adj.BillType= 'J' AND adj.DebitAmount=a.CreditAmount --and a.LinkSrlNo=adj.LinkSrlNo /* This is command for no match linksrlno data in Finance.BillDetails, id-6488,sprint-158 */

                WHERE 
                    A.SubledgerType='D' AND A.TenantId = 75  
                    AND ISNULL(A.ProvisionalDocType,'') = ''
                    AND a.RefSrlno is not null
                    and c.LedgerDetailSerialNo is  null
                    AND A.SubbillType<>'W'  
                    --AND COALESCE(A.DishoneredDate, A.RefDocDate, A.DocumentDate) <=  '2025-09-09'    
                    AND a.ScheduleId NOT IN   
                                    (SELECT iSNULL(A.RefScheduleId,0) FROM CRM.BookingScheduleDetail A WITH(NOLOCK)  
                                        INNER JOIN CRM.CreditNoteDetail B WITH(NOLOCK) ON A.TENANTID=B.TenantId AND A.RefScheduleId=B.ScheduleId  
                                        WHERE  B.IsDemandReversal=1)    
            ) H 
            
            INNER  JOIN Finance.Bill B WITH (NOLOCK) ON B.id=H.ID
            GROUP BY 
                H.InvoiceNo, H.InvoiceDate, H.DueDate, H.ComponentFlag,H.RefId,H.buid,H.LedgerId,H.ScheduleId,H.TenantId,H.RevenueId
                ,H.RefNo,B.DebitAmount,H.RefDocDate,EntryTypeID

            HAVING    
            (    
                --SUM(CASE WHEN H.BILLTYPE = 'O' AND H.CreditAmount <> 0 THEN H.CreditAmount ELSE 0 END) -    
                --SUM(CASE WHEN H.BILLTYPE=  'O' AND H.DebitAmount <> 0 THEN H.DebitAmount ELSE 0 END) <>0 OR    
                SUM(CASE WHEN H.BILLTYPE = 'B' AND H.DebitAmount <> 0 THEN H.DebitAmount ELSE 0 END)  <>0 OR    
                SUM(CASE WHEN H.BILLTYPE = 'B' AND H.CreditAmount <> 0 THEN H.CreditAmount ELSE 0 END ) <>0 OR    
                SUM(CASE WHEN H.BILLTYPE = 'B' AND H.DebitAmount <> 0 THEN H.DebitAmount ELSE 0 END) -    
                SUM(CASE WHEN H.BILLTYPE = 'B' AND H.CreditAmount <> 0 THEN H.CreditAmount ELSE 0 END )   <>0     
            )                                                                                      
        ) H
            
        LEFT JOIN  CRM.Receipt A with (nolock) ON  A.Id= H.RefId 
        LEFT  JOIN CRM.ReceiptReversal B WITH (NOLOCK) ON B.TenantId = A.TenantId AND B.BUId = A.BUId AND B.ReceiptId = A.Id
        LEFT JOIN Framework.Lookups C WITH (NOLOCK) ON C.LookupId = A.PaymentMode
        INNER JOIN Framework.BusinessUnit D WITH (NOLOCK) ON D.Id = H.BUId
        INNER  JOIN CRM.Booking E WITH(NOLOCK) ON E.LedgerId = H.LedgerId  and E.buid=H.buid and E.TenantId=H.TenantId
        INNER  JOIN  (
                                SELECT    a.Id, a.HierarchyName As PName, A.ParentId,A.HierarchyLebel,A.TenantId,B.Id AS P1id, b.HierarchyName AS P1Name, 
                                        C.Id AS P2id, C.HierarchyName AS P2Name,D.Id AS P3id, D.HierarchyName AS P3Name,A.BUId
                                FROM
                                        [CRM].[ProjectHierarchy] A WITH(NOLOCK)
                                        LEFT JOIN [CRM].[ProjectHierarchy] B WITH(NOLOCK) ON A.ParentId = B.Id 
                                        LEFT JOIN [CRM].[ProjectHierarchy] C WITH(NOLOCK) ON B.ParentId = C.Id 
                                        LEFT JOIN [CRM].[ProjectHierarchy] D WITH(NOLOCK) ON C.ParentId = D.Id 
                                WHERE A.tenantid=75

        ) PH ON PH.[Id]=E.ProjectHierarchyId AND  PH.TenantId=E.TenantId AND  Ph.BUId=E.BUId

        INNER JOIN CRM.Unit F WITH (NOLOCK) ON F.Id = E.PrimaryUnitId AND F.TenantId=E.TenantId
        INNER JOIN CRM.BookingApplication G WITH (NOLOCK) ON G.Id = E.ApplicationId  AND G.TenantId=E.TenantId
        LEFT  JOIN CRM.BookingScheduleDetail I WITH (NOLOCK) ON  I.TenantId=H.TenantId AND I.BUId=H.BUId AND I.ID = H.ScheduleId  
        LEFT  JOIN CRM.RevenueHead J WITH (NOLOCK) ON  J.TenantId=H.TenantId AND J.Id = H.RevenueId 
                        
        LEFT JOIN 
        (        
            SELECT Tenantid,Bookingid, Sum(RefundableLCY)RefundableLCY  FROM  CRM.PaymentToCustomer  WITH (NOLOCK)
            WHERE TenantId = 75   and  Category is null AND  ProvisionalDocType Is Null
            Group by Tenantid,Bookingid
        ) K  ON K.TenantId=E.TenantId and K.BookingId=E.Id

        LEFT  JOIN Framework.EntryType L  WITH (NOLOCK) ON   L.Id=H.EntryTypeID    AND L.Appid=12

        WHERE 
            H.TenantId = 75 
            AND B.DocumentNo IS NULL  
            -- AND H.InvoiceNo = @InvoiceNo
            AND H.InvoiceNo IN ()
        ) As M
        GROUP BY M.InvoiceNo

`;
// And H.InvoiceNo = 'EYINV/00548/26'

export const insertDemandInvoices = async () => {
  let insertedCount = 0;
  let duplicateCount = 0;
  const startTime = Date.now();
  let resultRecordsetLength;
  try {
    const pool = await connectToLiveDatabase();
    const pool2 = await connectToDatabase();

    if (!pool || !pool2) {
      logger.error(`${!pool ? 'pool is not initialized' : 'pool2 is not initialized'}`);
      throw new Error(`${!pool ? 'pool is not initialized' : 'pool2 is not initialized'}`);
    }
    const result = await pool.request().query(fetchInvoiceQuery);
    if (!result || !result.recordset || result.recordset.length === 0) {
      console.log(`insertDemandInvoices cron msg : ${result.recordset.length} invoices found`);
      logger.info(`insertDemandInvoices cron msg : ${result.recordset.length} invoices found`);
      return;
    }
    resultRecordsetLength = result.recordset.length;

    console.log(`Fetched ${result.recordset.length} records from live database`);
    logger.info(`Fetched ${result.recordset.length} records from live database`);
    if (!pool2) {
      logger.error('Database connection failed');
      throw new Error('Database connection failed');
    }

    for (const row of result.recordset) {
      let rewardStatus = 'pending';
      const invoiceDateOnly = row.DocumentDate.toISOString().split('T')[0];
      // Check if the invoice already exists
      // NOTE: You mentioned this check may be commented out if not confirmed
      const checkDuplicateInvoice = await pool2
        .request()
        .input('document_no', sql.NVarChar, row.DocumentNo)
        .input('booking_id', sql.Int, row.BookingID)
        .input('invoice_date', sql.DateTime, invoiceDateOnly).query(`
              DECLARE @date DATE = @invoice_date;
              SELECT CASE
              WHEN EXISTS (
                    SELECT 1
                    FROM demand_invoices
                    WHERE document_no = @document_no
              ) THEN 'alreadyExists'

              WHEN EXISTS (
                    SELECT 1
                    FROM demand_invoices
                    WHERE booking_id = @booking_id
                      AND invoice_date >= @date
                      AND invoice_date < DATEADD(DAY, 1, @date)
              ) THEN 'duplicate'

              ELSE NULL
            END AS duplicateCheck;
            `);

      if (checkDuplicateInvoice.recordset.length > 0) {
        // Reward status will be assigned based on the conditions
        let duplicateCheck = checkDuplicateInvoice.recordset[0].duplicateCheck;

        if (duplicateCheck === 'alreadyExists') {
          continue;
        } else if (duplicateCheck === 'duplicate') {
          rewardStatus = 'duplicate';
          duplicateCount++;
        }

        console.log('duplicateCheck:', duplicateCheck);
      }
      console.log('reward_status', rewardStatus);
      logger.info(
        `Total number of records in demand_invoices: ${checkDuplicateInvoice.recordset.length}`
      );

      await pool2
        .request()
        .input('document_no', sql.NVarChar, row.DocumentNo)
        .input('booking_id', sql.Int, row.BookingID)
        .input('booking_no', sql.NVarChar, row.BookingNo)
        .input('buid', sql.Int, row.BUName)
        .input('net_amount_lcy', sql.Decimal(18, 3), row.NetAmount)
        .input('due_date', sql.DateTime, row.DueDate)
        .input('invoice_date', sql.DateTime, row.DocumentDate).query(`
            INSERT INTO [demand_invoices] 
            ([document_no], [booking_id], [booking_no], [buid], [net_amount_lcy],
             [due_date], [invoice_date], [reward_status])
            VALUES (@document_no, @booking_id, @booking_no, @buid, @net_amount_lcy,
                    @due_date, @invoice_date, '${rewardStatus}')
          `);

      insertedCount++;
      console.log(`Invoice ${row.DocumentNo} inserted into live database`);
    }

    const requestBody = {
      NumberOfInvoicesByFV: resultRecordsetLength,
    };
    const responseBody = {
      insertedCount: insertedCount,
      duplicateCount: duplicateCount,
    };

    const loggerSuccessBody = {
      application: 'Early Payment Rewards',
      correlation_id: null,
      event_type: 'Insert_Demand_Invoices_Success',
      entity_type: 'customers',
      entity_id: null,
      action: 'Insert_Demand_Invoices',
      request_data: JSON.stringify(requestBody),
      response_data: JSON.stringify(responseBody),
      status_code: 200,
      duration_ms: Date.now() - startTime,
      remarks: 'Early payment reward Invoice Insertion',
      severity: 'INFO',
      changed_by: 'system',
    };
    await logGlobalEvent(loggerSuccessBody);

    logger.info(`All invoices processed. Total inserted: ${insertedCount}`);
  } catch (error) {
    let errorRequest = {
      NumberOfInvoicesByFV: resultRecordsetLength,
    };
    let responseBody = {
      error: error,
      insertedCount: insertedCount,
      duplicateCount: duplicateCount,
    };
    const loggerErrorBody = {
      application: 'Early Payment Rewards',
      correlation_id: null,
      event_type: 'Insert_Demand_Invoices_Error',
      entity_type: 'customers',
      entity_id: null,
      action: 'Insert_Demand_Invoices',
      request_data: JSON.stringify(errorRequest),
      response_data: JSON.stringify(responseBody),
      status_code: 200,
      duration_ms: Date.now() - startTime,
      remarks: 'Early payment reward Invoice Insertion',
      severity: 'INFO',
      changed_by: 'system',
    };
    await logGlobalEvent(loggerErrorBody);
    logger.error('Error fetching invoices:', error.message);
    console.log('Error fetching invoices:', error.message);
  }
};

//code as per TVP :

// export const updateInvoiceDetails = async () => {
//   const startTime = new Date();
//   console.log(`------------------INSIDE updateInvoiceDetails------------------`);
//   console.log(`Process started at: ${startTime.toISOString()}`);
//   let foundCount = 0;
//   let notFoundCount = 0;

//   try {
//     const pool = await connectToLiveDatabase(); // Live database
//     const pool2 = await connectToDatabase(); // Local database

//     // Get all existing invoices
//     const existingInvoices = await pool2.request().query(
//       `SELECT document_no, booking_id, net_amount_lcy, due_date, invoice_date FROM demand_invoices
//          WHERE (reward_status = 'pending'
//          OR reward_status = 'error'
//          OR reward_status is null)
//          -- AND updated_at >= '2025-11-04'
//          -- AND (updated_at IS NULL OR DATEDIFF(DAY, updated_at, GETDATE()) >= 1)
//          ORDER BY invoice_date ASC`
//     );

//     const invoiceLength = existingInvoices.recordset.length;

//     if (!invoiceLength) {
//       logger.info(`updateInvoiceDetails cron msg: No invoices found`);
//       console.log(`updateInvoiceDetails cron msg: No invoices found`);
//       return;
//     }
//     console.log(`Found ${existingInvoices.recordset.length} invoices to update...`);

//     // 2️⃣ Build TVP (Table-Valued Parameter)
//     const tvp = new sql.Table('dbo.InvoiceNoList');
//     tvp.columns.add('InvoiceNo', sql.NVarChar(50));
//     existingInvoices.recordset.forEach((inv) => tvp.rows.add(inv.document_no));

//     // 3️⃣ Run the heavy query once using TVP
//     const detailResult = await pool
//       .request()
//       .input('InvoiceNos', tvp)
//       .query(getInvoiceDetailsQuery);

//     // 4️⃣ Map results for quick lookup
//     const detailsMap = new Map(detailResult.recordset.map((r) => [r.InvoiceNo, r]));

//     let updateCount = 0;

//     // 5️⃣ Loop through local invoices
//     for (const inv of existingInvoices.recordset) {
//       const { document_no, booking_id, net_amount_lcy, invoice_date } = inv;
//       const info = detailsMap.get(document_no);

//       if (detailResult.recordset.length > 0) {
//         const { PaidAmt, MaxInstrumentDate } = detailResult.recordset[0];

//         // console.log(` MaxInstrumentDate: ${JSON.stringify(MaxInstrumentDate)}`);
//         logger.info(` MaxInstrumentDate: ${JSON.stringify(MaxInstrumentDate)}`);
//         // if maxInstrumentDate is null, skip to next invoice
//         if (!MaxInstrumentDate) {
//           console.log(`Latest payment date not found for Invoice ${document_no}, skipping...`);
//           logger.info(`Latest payment date not found for Invoice ${document_no}, skipping...`);
//           // continue;
//         }
//         latest_payment_date = new Date(MaxInstrumentDate);
//         // console.log(`latest_payment_date: ${JSON.stringify(latest_payment_date)}`);
//         logger.info(`latest_payment_date: ${JSON.stringify(latest_payment_date)}`);
//         // latest_payment_date.setMilliseconds(0);
//         paid_amt = PaidAmt;

//         let today = new Date();
//         let invoiceDate = new Date(invoice_date);

//         // Calculate difference in days
//         const diffInMs = today - invoiceDate;
//         const diffInDays = Math.floor(diffInMs / (1000 * 60 * 60 * 24));

//         if ((paid_amt >= net_amount_lcy || net_amount_lcy - paid_amt < 1) && MaxInstrumentDate) {
//           // if (due_date >= latest_payment_date)

//           // {  // need to be removed
//           // Call the function since reward condition is satisfied
//           try {
//             // console.log(
//             //   `----------------------------Calling getRewardPoints function---------------------------`
//             // );
//             logger.info(
//               `----------------------------Calling getRewardPoints function---------------------------`
//             );
//             const rewardData = await getRewardPoints({
//               booking_id,
//               invoice_date,
//               latest_payment_date,
//             });
//             console.log(`rewardData -->${JSON.stringify(rewardData)}`);

//             logger.info(`rewardData------------------------------>${JSON.stringify(rewardData)}`);
//             const {
//               points,
//               customer_id,
//               unit_id,
//               name,
//               unitNo,
//               projectName,
//               mobile,
//               email,
//               slabId,
//             } = rewardData;
//             // console.log(`rewardData------------------------------>${JSON.stringify(rewardData)}`);
//             // console.log('reward status of if part', reward_status);

//             if (rewardData.success === true) {
//               reward_status = 'done';
//               const pointsHistoryInsert = await creditPointsInPointsHistory({
//                 customer_id,
//                 points,
//                 unit_id,
//                 document_no,
//                 name,
//                 unitNo,
//                 projectName,
//                 mobile,
//                 email,
//                 paymentDate: latest_payment_date,
//                 slabId,
//               });

//               console.log(
//                 `pointsHistoryInsert------------------------------>${JSON.stringify(pointsHistoryInsert)}`
//               );
//               logger.info(
//                 `pointsHistoryInsert------------------------------>${JSON.stringify(pointsHistoryInsert)}`
//               );
//             } else if (
//               rewardData.success == false &&
//               (rewardData.slabId == null || rewardData.points === 0)
//             ) {
//               console.log('reward status of else if part for skip', reward_status);
//               console.log(rewardData.msg);
//               reward_status = 'skipped';
//             } else if (rewardData.success === false && rewardData.points === null) {
//               console.log('reward status of else i part for error points', reward_status);
//               console.log(rewardData.msg);
//               reward_status = 'error';
//             }

//             // console.log(' final reward status of else if part', reward_status);

//             logger.info(`Invoice ${document_no}: reward eligible slabId=${rewardData.slabId}, `);

//             // console.log(
//             //   `Invoice ${document_no}: reward eligible slabId=${rewardData.slabId}, `
//             // );

//             // You can later set it to 'done' after processing
//             // console.log(`reward status of else part`, reward_status);
//           } catch (err) {
//             console.log(`Error in updateInvoiceDetails: ${err.message}`);
//             logger.error(`Invoice ${document_no}  Error: ${err.message}`);
//             reward_status = 'error';
//           }
//           // } else {
//           //   reward_status = 'skipped';
//           // }
//         }
//       } else {
//         logger.info(`No details found for Invoice ${document_no}`);
//       }
//       // Update invoice
//       const updateResult = await pool2
//         .request()
//         .input('document_no', sql.NVarChar, document_no)
//         .input('paid_amt', sql.Decimal(18, 3), paid_amt)
//         .input('latest_payment_date', sql.DateTime, latest_payment_date)
//         .input('invoice_no', sql.NVarChar, document_no)
//         .input('reward_status', sql.NVarChar, reward_status).query(`
//             UPDATE demand_invoices
//            SET
//               paid_amt = @paid_amt,
//               latest_payment_date = @latest_payment_date,
//               invoice_no = @invoice_no,
//               reward_status = @reward_status,
//               updated_at = GETDATE()
//             WHERE document_no = @document_no
//           `);

//       if (updateResult.rowsAffected[0] > 0) {
//         updateCount++;
//       }
//       console.log(
//         `Updated Invoice ${document_no}: PaidAmt=${paid_amt}, latest_payment_date=${latest_payment_date}, reward_status=${reward_status}`
//       );
//       logger.info('\n');
//       console.log('\n');
//     }

//     logger.info(`Total number of invoices UPDATED SUCCESSFULLY: ${updateCount}`);
//     console.log(`Total number of invoices UPDATED SUCCESSFULLY: ${updateCount}`);
//   } catch (error) {
//     const errorTime = new Date();
//     console.log(`❌ Error at ${errorTime.toISOString()}: ${error.message}`);
//     throw error;
//   }
// };

const getBuidAndUnitTypeFromBookingId = async (booking_id) => {
  // console.log(
  //   `----------------------------INSIDE getBuidAndUnitTypeFromBookingId------------------------------`
  // );
  logger.info(
    `----------------------------INSIDE getBuidAndUnitTypeFromBookingId------------------------------`
  );
  try {
    const pool = await connectToDatabase();
    const query = `  SELECT name, mobile, email, BUId, project, unit_type, unit_no, cbu.customer_id, unit_id from [customer_bookings_units] cbu
                      JOIN customers c on c.id = cbu.customer_id
                      WHERE fv_booking_id = @fv_booking_id`;

    const result = await pool.request().input('fv_booking_id', sql.Int, booking_id).query(query);
    if (result.recordset.length > 0) {
      // console.log(
      //   `getBuidAndUnitTypeFromBookingId: ${result.recordset[0].BUId}, ${result.recordset[0].unit_type}`
      // );
      logger.info(
        `getBuidAndUnitTypeFromBookingId: ${result.recordset[0].BUId}, ${result.recordset[0].unit_type}`
      );

      if (result.recordset.length > 0) {
        return result.recordset[0];
      }
    } else {
      // console.log(
      //   `Error in getBuidAndUnitTypeFromBookingId : No BUID and unit type found for the given booking_id: ${booking_id}`
      // );
      logger.error(
        `Error in getBuidAndUnitTypeFromBookingId : No BUID and unit type found for the given booking_id: ${booking_id}`
      );
      throw new Error(
        `Error in getBuidAndUnitTypeFromBookingId : No BUID and unit type found for the given booking_id: ${booking_id}`
      );
    }
  } catch (error) {
    // console.log(
    //   `Error in getBuidAndUnitTypeFromBookingId catch, for the given booking_id: ${booking_id} : ${error}}`
    // );
    logger.error(
      `Error in getBuidAndUnitTypeFromBookingId catch, for the given booking_id: ${booking_id} : ${error}}`
    );
    throw new Error(
      `Error in getBuidAndUnitTypeFromBookingId catch, for the given booking_id: ${booking_id} : ${error}}`
    );
  }
};

const getRewardConfigId = async (buid, unit_type) => {
  // console.log(
  //   `----------------------------INSIDE getRewardConfigId------------------------------`
  // );
  logger.info(`----------------------------INSIDE getRewardConfigId------------------------------`);
  try {
    const pool = await connectToDatabase();
    let rewardConfigId;
    let early_reward_plan_id;
    const query = ` SELECT id, early_reward_plan_id 
                    FROM [reward_config] 
                    WHERE type = 'early_payment_reward'
                    AND project_id = @buid 
                    AND unit_type = @unit_type 
                    AND reward_start_date <= GETDATE()
                    AND reward_end_date >= GETDATE()
                    AND is_disabled = 0 `;
    const result = await pool
      .request()
      .input('buid', sql.Int, buid)
      .input('unit_type', sql.NVarChar, unit_type)
      .query(query);
    if (result.recordset.length > 0) {
      rewardConfigId = result.recordset[0]?.id;
      early_reward_plan_id = result.recordset[0]?.early_reward_plan_id;

      if (!early_reward_plan_id || !rewardConfigId) {
        console.log(buid, unit_type);
        throw new Error(
          `Error in getRewardConfigId : No reward config found for the given buid and unit type: ${buid}, ${unit_type}`
        );
      }

      // console.log(
      //   `getRewardConfigId: ${result.recordset[0]?.id}, ${result.recordset[0]?.early_reward_plan_id}`
      // );
      logger.info(
        `getRewardConfigId: ${result.recordset[0]?.id}, ${result.recordset[0]?.early_reward_plan_id}`
      );
      return [rewardConfigId, early_reward_plan_id];
    } else {
      console.log(buid, unit_type);
      throw new Error(
        `Error in getRewardConfigId : No reward config found for the given buid and unit type: ${buid}, ${unit_type}`
      );
    }
  } catch (error) {
    console.log(error);
    logger.error(error);
    throw error;
  }
};

export const getSlabIdFromSlabTable = async (
  invoice_date,
  latest_payment_date,
  early_reward_plan_id
) => {
  // console.log(
  //   `------------------------------INSIDE getSlabIdFromSlabTable------------------------------`
  // );
  logger.info(
    `------------------------------INSIDE getSlabIdFromSlabTable------------------------------`
  );
  try {
    const pool = await connectToDatabase();
    // let plan_id = early_reward_plan_id;
    let plan_id = early_reward_plan_id;
    if (!invoice_date || !latest_payment_date || !early_reward_plan_id) {
      throw new Error(
        `Error in getSlabIdFromSlabTable : One or more required parameters are missing: invoice_date: ${invoice_date}, latest_payment_date: ${latest_payment_date}, early_reward_plan_id: ${early_reward_plan_id}`
      );
    }

    const start = new Date(invoice_date.toISOString().split('T')[0]);

    const end = new Date(latest_payment_date.toISOString().split('T')[0]);

    // Calculate difference in days (inclusive)
    let diffDays = Math.floor((end - start) / (1000 * 60 * 60 * 24)) + 1;

    if (diffDays < 0) {
      diffDays = 0;
    }

    // console.log(`getSlabIdFromSlabTable: ${diffDays} days difference`);
    logger.info(`getSlabIdFromSlabTable: ${diffDays} days difference`);

    // Correct SQL query: use literal parameter values in BETWEEN clause
    const query = `
      SELECT id
      FROM [early_reward_slab]
      WHERE @diffDays BETWEEN start_day AND end_day
        AND plan_id = @plan_id
        AND is_disabled = 0
    `;

    const result = await pool
      .request()
      .input('diffDays', sql.Int, diffDays)
      .input('plan_id', sql.Int, plan_id)
      .query(query);

    if (result.recordset.length > 0) {
      // console.log(`getSlabIdFromSlabTable: slab id = ${result.recordset[0].id}`);
      logger.info(`getSlabIdFromSlabTable: slab id = ${result.recordset[0].id}`);
      return {
        success: true,
        slab_id: result.recordset[0].id,
      };
    } else {
      return {
        success: false,
        slab_id: null,
      };
    }
  } catch (error) {
    console.log(`Error in getSlabIdFromSlabTable catch: ${error.message}`);
    logger.error(`Error in getSlabIdFromSlabTable catch: ${error.message}`);
    throw new Error(`Error in getSlabIdFromSlabTable catch: ${error.message}`);
  }
};

export const calculateInvoiceReward = async ({ booking_id, invoice_date, latest_payment_date }) => {
  // console.log(
  //   `----------------------------INSIDE calculateInvoiceReward---------------------------------`
  // );
  logger.info(
    `----------------------------INSIDE calculateInvoiceReward---------------------------------`
  );
  let slabId;
  try {
    if (!booking_id || !invoice_date || !latest_payment_date) {
      console.log(
        'calculateInvoiceReward cron msg: One or more fields are missing: ',
        'booking_id',
        booking_id,
        'invoice_date',
        invoice_date,
        'latest_payment_date',
        latest_payment_date
      );
      logger.error(
        'calculateInvoiceReward cron msg: One or more fields are missing: ',
        'booking_id',
        booking_id,
        'invoice_date',
        invoice_date,
        'latest_payment_date',
        latest_payment_date
      );
      throw new Error(
        'calculateInvoiceReward cron msg: One or more fields are missing: ',
        'booking_id',
        booking_id,
        'invoice_date',
        invoice_date,
        'latest_payment_date',
        latest_payment_date
      );
    }

    // Step 1: Get BUId and unit_type
    // console.log(
    //   `----------------------------Calling getBuidAndUnitTypeFromBookingId---------------------------------`
    // );
    logger.info(
      `----------------------------Calling getBuidAndUnitTypeFromBookingId---------------------------------`
    );
    const { BUId, unit_type, customer_id, unit_id, name, unit_no, project, mobile, email } =
      await getBuidAndUnitTypeFromBookingId(booking_id);
    // console.log(
    //   `BUId: ${BUId}, unit_type: ${unit_type}, customer_id: ${customer_id}, unit_id: ${unit_id}`
    // );

    // Step 2: Get reward config ID and early_reward_plan_id
    // console.log(
    //   `----------------------------Calling getRewardConfigId---------------------------------`
    // );
    logger.info(
      `----------------------------Calling getRewardConfigId---------------------------------`
    );
    const [rewardConfigId, early_reward_plan_id] = await getRewardConfigId(BUId, unit_type);
    // console.log(`rewardConfigId: ${rewardConfigId}, early_reward_plan_id: ${early_reward_plan_id}`);

    // fetching slab ID from slab table based on invoice_date, latest_payment_date, and early_reward_plan_id
    // console.log(
    //   `----------------------------Calling getSlabIdFromSlabTable---------------------------------`
    // );
    logger.info(
      `----------------------------Calling getSlabIdFromSlabTable---------------------------------`
    );
    const slabIdResult = await getSlabIdFromSlabTable(
      invoice_date,
      latest_payment_date,
      early_reward_plan_id
    );

    if (slabIdResult.success === true) {
      slabId = slabIdResult.slab_id;
    } else if (slabIdResult.success === false || slabIdResult.slab_id === null) {
      slabId = null;
    }
    // console.log(`slabId: ${slabId}`);

    return {
      customer_id,
      unit_id,
      rewardConfigId,
      early_reward_plan_id,
      slabId,
      name,
      unit_no,
      project,
      mobile,
      email,
      BUId,
    };
  } catch (error) {
    throw new Error(`Error in calculateInvoiceReward catch : ${error.message}`);
  }
};

export const getRewardPoints = async ({ booking_id, invoice_date, latest_payment_date }) => {
  // console.log(
  //   `----------------------------INSIDE getRewardPoints---------------------------------`
  // );
  logger.info(
    `----------------------------INSIDE getRewardPoints---------------------------------`
  );

  try {
    //Calling calculateInvoiceReward to get slabId and rewardConfigId
    // console.log(
    //   `----------------------------Calling calculateInvoiceReward--------------------------------`
    // );
    logger.info(
      `----------------------------Calling calculateInvoiceReward--------------------------------`
    );
    const {
      customer_id,
      unit_id,
      slabId,
      rewardConfigId,
      name,
      unit_no,
      project,
      mobile,
      email,
      BUId,
    } = await calculateInvoiceReward({
      booking_id,
      invoice_date,
      latest_payment_date,
    });

    if (slabId === null) {
      console.log(`getRewardPoints: slabId is null`);
      logger.info(`getRewardPoints: slabId is null`);
      return {
        success: false,
        slabId: null,
        points: null,
        customer_id: customer_id,
        unit_id: unit_id,
      };
    }

    // console.log(`getRewardPoints: slabId: ${slabId}, rewardConfigId: ${rewardConfigId}`);
    logger.info(`getRewardPoints: slabId: ${slabId}, rewardConfigId: ${rewardConfigId}`);

    // Query the early_reward_config_points table using slabId and rewardConfigId to get the points
    const pool = await connectToDatabase();
    const query = `
          SELECT [points]
          FROM [early_reward_config_points]
          WHERE [slab_id] = @slabId AND [reward_config_id] = @rewardConfigId
        `;

    const result = await pool
      .request()
      .input('slabId', sql.Int, slabId)
      .input('rewardConfigId', sql.Int, rewardConfigId)
      .query(query);

    if (result.recordset.length > 0) {
      // console.log(`getRewardPoints: ${result.recordset[0]?.points}`);
      logger.info(`getRewardPoints: ${result.recordset[0]?.points}`);

      const points = result.recordset[0]?.points;

      if (points === 0) {
        console.log(
          `getRewardPoints: points are 0, skipping reward ${result.recordset[0]?.points}`
        );
        logger.info(
          `getRewardPoints: points are 0, skipping reward ${result.recordset[0]?.points}`
        );
        return {
          success: false,
          msg: 'points are 0',
          slabId: slabId,
          points: points,
          customer_id: customer_id,
          unit_id: unit_id,
        };
      }

      if (points === null) {
        console.log(
          `getRewardPoints: points are null, skipping reward ${result.recordset[0]?.points}`
        );
        logger.info(
          `getRewardPoints: points are null, skipping reward ${result.recordset[0]?.points}`
        );
        return {
          success: false,
          msg: 'points are null',
          slabId: slabId,
          points: points,
          customer_id: customer_id,
          unit_id: unit_id,
        };
      }

      return {
        success: true,
        slabId: slabId,
        points: points,
        customer_id: customer_id,
        unit_id: unit_id,
        name,
        unitNo: unit_no,
        projectName: project,
        mobile,
        email,
        BUId,
      };
    } else {
      throw new Error(
        `No points found for slabId: ${slabId} and rewardConfigId: ${rewardConfigId}`
      );
    }
  } catch (error) {
    // console.error(`Error fetching reward points: ${error.message}`);
    // logger.error(`Error fetching reward points: ${error.message}`);
    throw new Error(`Error fetching reward points: ${error.message}`);
  }
};

export const creditPointsInPointsHistory = async ({
  customer_id,
  points,
  unit_id,
  document_no,
  name,
  unitNo,
  projectName,
  mobile,
  email,
  paymentDate,
  slabId,
}) => {
  // console.log(
  //   `------------------------------INSIDE creditPointsInPointsHistory---------------------------------`
  // );
  logger.info(
    `------------------------------INSIDE creditPointsInPointsHistory---------------------------------`
  );

  let body = {
    customer_id,
    points,
    unit_id,
    document_no,
    name,
    unitNo,
    projectName,
    mobile,
    email,
    paymentDate,
  };
  const startTime = Date.now();
  try {
    if (!customer_id || !points || !unit_id || !document_no) {
      throw new Error(
        `Error in creditPointsInPointsHistory: One or more required parameters are missing: customer_id: ${customer_id}, points: ${points}, unit_id: ${unit_id}, document_no: ${document_no}`
      );
    }

    const pool = await connectToDatabase();

    // ---------------------------- First check if points already credited for this invoice
    const checkQuery = `
      SELECT  id, points, created_at
      FROM [points_history]
      WHERE [invoice_no] = @invoice_no 
        AND [reward_type] = 'early_payment_reward'
        AND [type] = 'credit'
    `;

    const checkResult = await pool
      .request()
      .input('invoice_no', sql.NVarChar, document_no)
      .query(checkQuery);

    if (checkResult.recordset.length > 0) {
      throw new Error(`Points already credited for invoice_no: ${document_no} points:`);
    }

    // check --------------- if not credited already, then add points to points_history table
    const query = `
      INSERT INTO [points_history]
        ([user_id], [customer_booking_unit_id], [invoice_no], [points], [created_at], [type], [reward_type], [status], [description], slab_id)
      OUTPUT INSERTED.*
      VALUES 
        (@customer_id, @customer_booking_unit_id, @invoice_no, @points, GETDATE(), 'credit', 'early_payment_reward', 'approved', @description, @slabId)
    `;

    const description = `EPR points credited for invoice no ${document_no}, slabId: ${slabId}`;

    const result = await pool
      .request()
      .input('customer_id', sql.Int, customer_id)
      .input('customer_booking_unit_id', sql.Int, unit_id)
      .input('invoice_no', sql.NVarChar, document_no)
      .input('points', sql.Int, points)
      .input('description', sql.VarChar, description)
      .input('slabId', sql.Int, slabId)
      .query(query);

    // console.log('creditPointsInPointsHistory', result.rowsAffected);
    logger.info('creditPointsInPointsHistory', result.rowsAffected);

    if (result?.rowsAffected[0] === 1) {
      const loggerSuccessBody = {
        application: 'creditPointsInPointsHistory',
        correlation_id: null,
        event_type: 'early_reward_points',
        entity_type: 'customers',
        entity_id: customer_id,
        action: 'early_reward_points_credit',
        request_data: JSON.stringify(body),
        response_data: JSON.stringify(result?.recordset?.[0] || {}),
        status_code: 200,
        duration_ms: Date.now() - startTime,
        remarks: 'Early payment reward points credit',
        severity: 'INFO',
        changed_by: 'system',
      };
      await logGlobalEvent(loggerSuccessBody);
      let messageBody = {
        custId: customer_id,
        customerName: name,
        invoiceNo: document_no,
        projectName,
        unitNo,
        amount: points,
        mobile,
        email,
        paymentDate,
      };
      earlyPaymentRewardPointCreditMessage(messageBody);
      return {
        success: true,
        message: `Points credited successfully for invoice number ${document_no}`,
        data: result,
      };
    } else {
      return {
        success: false,
        message: `Failed to credit points for invoice number ${document_no}`,
        data: result,
      };
    }
  } catch (error) {
    throw new Error(`Error in creditPointsInPointsHistory: ${error}`);
  }
};

export const triggerAlertMessages = async () => {
  const startTime = new Date();
  try {
    const pool = await connectToDatabase();

    //  Fetch all pending invoices
    const invoiceQuery = await pool.request().query(`
    SELECT id, invoice_date, booking_id, latest_payment_date, document_no
    FROM demand_invoices
    WHERE ABS(net_amount_lcy - paid_amt) > 1 
    AND (reward_status IN ('pending', 'skipped') OR reward_status IS NULL)
    AND is_deleted = 0
    `);
    // AND document_no IN ('KPINV/01065/26','NCINV/00485/26','UCINV/03346/26','KPINV/01074/26','KPINV/01075/26','CUINV/02571/26','CAINV/00622/26')

    if (invoiceQuery.recordset.length === 0) {
      console.log(' All invoices are fully paid.');
      return { message: 'All invoices are fully paid.' };
    }

    const invoices = invoiceQuery.recordset;
    const results = [];

    console.log(` Total invoices pending payment: ${invoices.length}`);

    //  Process each invoice
    for (const inv of invoices) {
      const invoiceDate = new Date(inv.invoice_date);

      const invoiceDateOnly = new Date(invoiceDate.toISOString().split('T')[0]);
      const currentDateOnly = new Date(new Date().toISOString().split('T')[0]);

      const daysPassed =
        Math.floor((currentDateOnly - invoiceDateOnly) / (1000 * 60 * 60 * 24)) + 1;

      const paymentDate = inv.latest_payment_date;
      // console.log(` Payment date: ${paymentDate}`);

      // console.log(
      //   `\n Invoice ID: ${inv.id} | Booking No: ${inv.booking_no} | Days Passed: ${daysPassed}`
      // );

      //  Get BUId and unit_type from existing controller
      let BUId,
        unit_type,
        businessUnit,
        customer_id,
        customerName,
        customerMobile,
        unitNo,
        customerEmail;
      try {
        const result = await getBuidAndUnitTypeFromBookingId(inv.booking_id);
        BUId = result.BUId;
        businessUnit = result.project;
        unit_type = result.unit_type;
        customer_id = result.customer_id;
        unitNo = result.unit_no;

        const customerNameAndMobile = await pool
          .request()
          .input('customer_id', sql.Int, customer_id).query(`
          SELECT name, mobile, email
          FROM customers
          WHERE id = @customer_id      
        `);

        if (customerNameAndMobile.recordset.length === 0) {
          console.error(` No customer found for customer_id: ${customer_id}`);
          throw new Error(` No customer found for customer_id: ${customer_id}`);
        }

        customerName = customerNameAndMobile.recordset[0].name;
        customerMobile = customerNameAndMobile.recordset[0].mobile;
        customerEmail = customerNameAndMobile.recordset[0].email;
        // console.log(
        //   `BUId: ${BUId} | Unit Type: ${unit_type} | Business Unit: ${businessUnit} | Customer Name: ${customerName} | Customer Mobile: ${customerMobile}`
        // );
      } catch (err) {
        console.error(` No BUId/Unit Type found for booking_id: ${inv.booking_id}`, err);
        continue;
      }

      //  Fetch Early Reward Plan ID from reward_config
      const planQuery = await pool
        .request()
        .input('BUId', sql.Int(), BUId)
        .input('unit_type', sql.VarChar(50), unit_type).query(`
          SELECT TOP 1 id AS reward_config_id, early_reward_plan_id
    FROM [reward_config]
    WHERE project_id = @BUId 
      AND unit_type = @unit_type 
      AND is_disabled = 0 
      AND [type] = 'early_payment_reward'
    ORDER BY updatedAt DESC;
        `);

      if (planQuery.recordset.length === 0) {
        console.error(` No reward config found for BUId ${BUId} and Unit Type ${unit_type}`);
        continue;
      }

      const planId = planQuery.recordset[0].early_reward_plan_id;
      const reward_config_id = planQuery.recordset[0].reward_config_id;
      // console.log(` Early Reward Plan ID: ${planId}`);

      //  Fetch final slab for this plan (highest end_day)
      const slabQuery = await pool.request().input('plan_id', sql.Int, planId).query(`
    SELECT TOP 1 id, slab_name, start_day, end_day
    FROM early_reward_slab
    WHERE plan_id = @plan_id AND is_disabled = 0
    ORDER BY end_day DESC;
  `);

      if (slabQuery.recordset.length === 0) {
        console.error(` No slabs found for plan ID ${planId}`);
        continue;
      }
      const pointsQuery = await pool
        .request()
        .input('slab_id', sql.Int, slabQuery.recordset[0].id)
        .input('reward_config_id', sql.Int, reward_config_id).query(`
    SELECT TOP 1 points
    FROM [early_reward_config_points]
    WHERE slab_id = @slab_id AND reward_config_id = @reward_config_id;
  `);

      const points = pointsQuery.recordset.length > 0 ? pointsQuery.recordset[0].points : 0;

      const finalSlab = slabQuery.recordset[0];
      const remainingDays = finalSlab.end_day - daysPassed;
      const endDate = new Date(invoiceDate);
      endDate.setDate(endDate.getDate() + Number(finalSlab.end_day));

      const baseMessageBody = {
        custId: customer_id,
        customerName: customerName,
        invoiceNo: inv.document_no,
        projectName: businessUnit,
        unitNo: unitNo,
        amount: points,
        mobile: customerMobile,
        email: customerEmail,
        endDate: endDate.toISOString().split('T')[0],
        paymentDate: new Date(paymentDate).toISOString().split('T')[0],
        slabEndDate: finalSlab.end_day?.toString(),
      };

      let message = '';
      let rewardStatus = '';
      // console.log(` Remaining Days: ${remainingDays}`);
      if (remainingDays === 1) {
        message = `slabExpiryReminderWhatsapp 2 days before`;
        rewardStatus = 'expiring_soon';
        await twoDaysBeforeInvoiceReminderMessage(baseMessageBody);
      } else if (remainingDays === 0) {
        message = `lastDayReminderWhatsapp on last day`;
        rewardStatus = 'last_day';
        await dueDateInvoiceReminderMessage(baseMessageBody);
        // previously the condition was remainingDays <= -1
        // removing the < sign will only trigger messages for the customer having actual -1 date and not for all the dates after that.
      } else if (remainingDays === -1) {
        message = `missedRewardNotificationWhatsapp`;
        rewardStatus = 'expired';
        // console.log(
        //   `message: ${message}, rewardStatus: ${rewardStatus}, endDate: ${finalSlab.end_day}`
        // );
        await rewardPointsNotCreditedMessage(baseMessageBody);
      } else {
        rewardStatus = 'active';
      }

      const saveWhatsappMessageToDB = await pool
        .request()
        .input('invoice_id', sql.Int, inv.id)
        .input('message', sql.VarChar, message).query(`
        UPDATE [demand_invoices]
        SET 
        last_whatsapp_message = @message,
        updated_at = GETDATE()
        WHERE id = @invoice_id;
  `);

      if (saveWhatsappMessageToDB.rowsAffected[0] > 0) {
        // console.log(` Whatsapp message updated and saved for invoice ${inv.id}`);
        const loggerSuccessBody = {
          application: 'Early_Payment_Reward',
          correlation_id: null,
          event_type: 'Trigger_Alert_Message',
          entity_type: 'customers',
          entity_id: customer_id,
          action: 'triggered_message_log',
          request_data: JSON.stringify(baseMessageBody),
          response_data: JSON.stringify({
            message: message,
            remainingDays: remainingDays,
            rewardStatus: rewardStatus,
          }),
          status_code: 200,
          duration_ms: Date.now() - startTime,
          remarks: 'Early payment reward points credit',
          severity: 'INFO',
          changed_by: 'system',
        };

        await logGlobalEvent(loggerSuccessBody);
      } else {
        throw new Error(` Whatsapp message not saved for invoice ${inv.id}`);
      }
      // console.log(` ${message}`);
      results.push({
        invoiceId: inv.id,
        bookingId: inv.booking_id,
        buid: BUId,
        unitType: unit_type,
        planId,
        slab: finalSlab.slab_name,
        endDay: finalSlab.end_day,
        daysPassed,
        remainingDays,
        rewardStatus,
        message,
      });
    }

    console.log('\n Finished checking invoices.');
    console.log(` Total invoices processed: ${invoices.length}`);
    console.log(` Total results: ${JSON.stringify(results.length)}`);
    // return {
    //   totalInvoices: invoices.length,
    //   results,
    // };
  } catch (err) {
    console.error(' Error in triggerAlertMessages:', err);
    throw new Error(err);
  }
};

export const getEarlyPaymentRewardSummaryData = async (req, res) => {
  try {
    const pool = await connectToDatabase();

    /*************************************
     * 🟩 FETCH SLAB DETAILS (for slab 1 & 2) to get slabname from slabid of point history
     *************************************/
    const slabQuery = `
      SELECT id AS slab_id, slab_name, start_day, end_day
      FROM early_reward_slab
      WHERE is_disabled = 0;
    `;
    const slabResult = await pool.request().query(slabQuery);
    const slabMap = {};
    let maxSlabEnd = 0;
    slabResult.recordset.forEach((r) => {
      slabMap[r.slab_id] = {
        name: r.slab_name,
        startDay: r.start_day,
        endDay: r.end_day,
      };
      if (r.end_day > maxSlabEnd) maxSlabEnd = r.end_day; // to determine slab3 and late payments add max slab end
    });

    /*************************************
     * 🟩 SLAB 1 & 2 (Rewarded invoices)
     *************************************/
    const rewarded = await pool.request().query(`
      -- Overall summary 
      SELECT 
        COUNT(*) AS totalInvoices,
        SUM(di.net_amount_lcy) AS totalInvoiceAmount,
        SUM(ph.points) AS totalPoints,
        COUNT(DISTINCT ph.user_id) AS customerCount
      FROM points_history ph
      JOIN demand_invoices di ON ph.invoice_no = di.document_no
      where  (di.reward_status IS NULL
   OR di.reward_status NOT IN ('hold', 'duplicate')) AND di.is_deleted = 0;

      -- Monthly summary
      SELECT 
        FORMAT(di.invoice_date, 'yyyy-MM') AS year_month,
        ph.slab_id,
        COUNT(*) AS record_count,
        COUNT(DISTINCT ph.user_id) AS customer_count,
        SUM(ph.points) AS total_points,
        SUM(di.net_amount_lcy) AS total_invoice_amount
      FROM points_history ph
      JOIN demand_invoices di ON ph.invoice_no = di.document_no
      where( di.reward_status IS NULL
   OR  di.reward_status NOT IN ('hold', 'duplicate')) AND di.is_deleted = 0
      GROUP BY FORMAT(di.invoice_date, 'yyyy-MM'), ph.slab_id
      ORDER BY year_month, ph.slab_id;

      -- Project-wise summary
      SELECT 
        FORMAT(di.invoice_date, 'yyyy-MM') AS year_month,
        ph.slab_id,
        i.buId,
        i.BusinessUnit,
        COUNT(*) AS successful_invoices,
        SUM(ph.points) AS total_points,
        SUM(di.net_amount_lcy) AS total_invoice_amount
      FROM points_history ph
      JOIN Inventory i ON ph.customer_booking_unit_id = i.UnitId
      JOIN demand_invoices di ON ph.invoice_no = di.document_no
      where (di.reward_status IS NULL
   OR  di.reward_status NOT IN ('hold', 'duplicate')) AND di.is_deleted = 0
      GROUP BY FORMAT(di.invoice_date, 'yyyy-MM'), ph.slab_id, i.buId, i.BusinessUnit
      ORDER BY year_month, i.buId, i.BusinessUnit, ph.slab_id;
    `);
    /*************************************
     * 🟩 TOTAL CUSTOMERS (All demand invoices) all unique customers in demand invoices through bookingid
     *************************************/
    const totalCustomersResult = await pool.request().query(`
  SELECT COUNT(DISTINCT cb.customer_id) AS totalCustomers
  FROM [demand_invoices] AS di
  INNER JOIN [customer_bookings_units] AS cb
    ON di.booking_id = cb.fv_booking_id
    where (di.reward_status IS NULL
   OR  di.reward_status NOT IN ('hold', 'duplicate')) AND di.is_deleted = 0;
`);
    const OveralltotalInvoicesResult = await pool.request().query(`
  SELECT COUNT(DISTINCT di.document_no) AS OveralltotalInvoices
  FROM [demand_invoices] AS di
    where (di.reward_status IS NULL
   OR  di.reward_status NOT IN ('hold', 'duplicate')) AND di.is_deleted = 0;
`);
    const totalCustomers = totalCustomersResult.recordset[0]?.totalCustomers || 0;
    const overallTotalInvoices = OveralltotalInvoicesResult.recordset[0]?.OveralltotalInvoices || 0;

    const summary = rewarded.recordsets[0][0];
    summary.totalSuccessfullCustomer = summary.customerCount; // optional rename
    summary.totalCustomers = totalCustomers;
    summary.overallTotalInvoices = overallTotalInvoices;

    const rewardedMonthly = rewarded.recordsets[1];
    const rewardedProject = rewarded.recordsets[2];

    /*************************************
     * 🟨 SLAB 3 & LATE (Non-rewarded invoices)
     *************************************/
    const slab3Late = await pool.request().query(`
      DECLARE @MaxSlabEnd INT = ${maxSlabEnd};

      -- Monthly
      ;WITH slab3_late AS (
        SELECT 
          di.document_no,
          di.invoice_date,
          di.latest_payment_date,
          di.buid,
          DATEDIFF(DAY, di.invoice_date, di.latest_payment_date) AS days_diff,
          CONVERT(char(7), di.invoice_date, 120) AS year_month,  -- 'YYYY-MM'
          CASE 
          -- Determine slab status based on days difference if invoice not rewarded for slab3 if date diff between invoice date and latest payment date is between max slab end +1 and 15 days
            WHEN ((DATEDIFF(DAY, di.invoice_date, di.latest_payment_date)
                 BETWEEN @MaxSlabEnd + 1 AND 15) AND ABS(net_amount_lcy - paid_amt) <= 1) THEN 'Slab3'
                 -- Determine late status if date diff between invoice date and current date is greater than 15 days
            WHEN DATEDIFF(DAY, di.invoice_date, GETDATE()) > 15 THEN 'Late'
          END AS slab_status
        FROM demand_invoices di
        WHERE NOT EXISTS (
            SELECT 1 FROM points_history ph
            WHERE ph.invoice_no = di.document_no
            AND ph.invoice_no IS NOT NULL
          )
        AND (di.reward_status IS NULL OR di.reward_status NOT IN ('hold', 'duplicate')) 
        AND di.is_deleted = 0
      )
      SELECT *
      INTO #slab3_late
      FROM slab3_late
      WHERE slab_status IS NOT NULL;

      -- Monthly summary for slab3 and late invoices based on invoice date
      SELECT 
        year_month,
        SUM(CASE WHEN slab_status = 'Slab3' THEN 1 ELSE 0 END) AS slab3_invoices,
        SUM(CASE WHEN slab_status = 'Late' THEN 1 ELSE 0 END) AS late_invoices
      FROM #slab3_late
      WHERE slab_status IS NOT NULL
      GROUP BY year_month
      ORDER BY year_month;

      -- Project-wise summary for slab3 and late invoices based on invoice date
      WITH proj_dim AS (
        SELECT buId, MAX(BusinessUnit) AS BusinessUnit FROM Inventory GROUP BY buId
      )
      
      -- Project-wise aggregation of slab3 and late invoices
      SELECT 
        s.year_month,
        s.buid,
        p.BusinessUnit AS project_name,
        SUM(CASE WHEN s.slab_status = 'Slab3' THEN 1 ELSE 0 END) AS slab3_invoices,
        SUM(CASE WHEN s.slab_status = 'Late' THEN 1 ELSE 0 END) AS late_invoices
      FROM #slab3_late s
      LEFT JOIN proj_dim p ON p.buId = s.buid
      WHERE s.slab_status IS NOT NULL
      GROUP BY s.year_month, s.buid, p.BusinessUnit
      ORDER BY s.year_month, p.BusinessUnit;

      DROP TABLE #slab3_late;
    `);

    const slab3LateMonthly = slab3Late.recordsets[0];
    const slab3LateProject = slab3Late.recordsets[1];

    /*************************************
     * 🟧 DIFF (Invoices not in Slab1,2,3,Late)
     *************************************/
    const diffResult = await pool.request().query(`
  DECLARE @MaxSlabEnd INT = ${maxSlabEnd};

  /* Materialize helpers once, reuse twice */
  -- All demand invoices
  SELECT 
    di.document_no,
    di.invoice_date,
    di.buid AS buId,                          -- align with your schema (buid)
    FORMAT(di.invoice_date, 'yyyy-MM') AS year_month
  INTO #all_invoices
  FROM demand_invoices di
  where (di.reward_status IS NULL
   OR  di.reward_status NOT IN ('hold', 'duplicate')) AND di.is_deleted = 0;

-- Rewarded invoices (slab 1 & 2)
  SELECT DISTINCT invoice_no AS document_no
  INTO #rewarded
  FROM points_history
  WHERE invoice_no IS NOT NULL;

-- Slab 3 invoices
  SELECT DISTINCT di.document_no
  INTO #slab3
  FROM demand_invoices di
  WHERE di.latest_payment_date IS NOT NULL
    AND ((DATEDIFF(DAY, di.invoice_date, di.latest_payment_date)
                 BETWEEN @MaxSlabEnd + 1 AND 15) AND ABS(net_amount_lcy - paid_amt) <= 1)
                 AND( di.reward_status IS NULL
   OR  di.reward_status NOT IN ('hold', 'duplicate')) AND di.is_deleted = 0;

-- Late invoices
  SELECT DISTINCT di.document_no
  INTO #late
  FROM demand_invoices di
  WHERE  DATEDIFF(DAY, di.invoice_date, GETDATE()) > 15  AND 
  di.document_no NOT IN (
        SELECT document_no FROM #slab3
      ) AND
	  di.document_no NOT IN(
	  SELECT document_no from #rewarded)
      AND ( di.reward_status IS NULL
   OR  di.reward_status NOT IN ('hold', 'duplicate')) AND di.is_deleted = 0;

-- Combine slab 3 and late invoices
  SELECT document_no
  INTO #slab3_late
  FROM #slab3
  UNION
  SELECT document_no FROM #late;
-- Monthly and Project-wise diffs
  /* 🟩 Monthly Diff */
  -- Invoices not in slab 1,2,3,late
  SELECT 
    ai.year_month,
    COUNT(*) AS diff_invoices
  FROM #all_invoices ai
  LEFT JOIN #rewarded r    ON r.document_no    = ai.document_no
  LEFT JOIN #slab3_late sl ON sl.document_no   = ai.document_no
  WHERE r.document_no IS NULL AND sl.document_no IS NULL
  GROUP BY ai.year_month
  ORDER BY ai.year_month;

  /* 🟩 Project-wise Diff */
  -- Invoices not in slab 1,2,3,late
  ;WITH proj_dim AS (
    SELECT buId, MAX(BusinessUnit) AS BusinessUnit
    FROM Inventory
    GROUP BY buId
  )
    -- Project-wise aggregation of diff invoices
    
  SELECT 
    ai.year_month,
    ai.buId,
    p.BusinessUnit AS project_name,
    COUNT(*) AS diff_invoices
    
  FROM #all_invoices ai
  -- Join to get project names
  LEFT JOIN proj_dim p     ON p.buId          = ai.buId
  -- Exclude rewarded invoices(slab 1 & 2)
  LEFT JOIN #rewarded r    ON r.document_no   = ai.document_no
  --  Exclude slab3 and late invoices
  LEFT JOIN #slab3_late sl ON sl.document_no  = ai.document_no
  WHERE r.document_no IS NULL AND sl.document_no IS NULL
  GROUP BY ai.year_month, ai.buId, p.BusinessUnit
  ORDER BY ai.year_month, p.BusinessUnit;

  /* optional cleanup */
  DROP TABLE #slab3_late; DROP TABLE #late; DROP TABLE #slab3;
  DROP TABLE #rewarded; DROP TABLE #all_invoices;
`);

    const diffMonthlyData = diffResult.recordsets[0];
    const diffProjectData = diffResult.recordsets[1];

    /*************************************
     * 🧩 Merge All Data
     *************************************/
    const monthMap = new Map();

    // Base slabs 1–2 (monthly)
    rewardedMonthly.forEach((r) => {
      if (!monthMap.has(r.year_month)) {
        monthMap.set(r.year_month, {
          month: r.year_month,
          totalInvoices: 0,
          totalInvoiceAmount: 0,
          totalPoints: 0,
          slabs: [],
          projects: [],
          lateInvoices: 0,
          latePoints: 0,
          diffInvoices: 0,
          diffPoints: 0,
        });
      }
      const m = monthMap.get(r.year_month);
      m.totalInvoices += r.record_count;
      m.totalInvoiceAmount += r.total_invoice_amount || 0;
      m.totalPoints += r.total_points || 0;

      const slabInfo = slabMap[r.slab_id] || {};
      m.slabs.push({
        slabId: r.slab_id,
        slabName: slabInfo.name || `Slab ${r.slab_id}`,
        startDay: slabInfo.startDay,
        endDay: slabInfo.endDay,
        recordCount: r.record_count,
        totalPoints: r.total_points,
        totalInvoiceAmount: r.total_invoice_amount,
      });
    });

    // Project-wise slabs 1–2
    rewardedProject.forEach((r) => {
      const m = monthMap.get(r.year_month);
      if (!m) return;
      let proj = m.projects.find((p) => p.buId === r.buId);
      if (!proj) {
        proj = {
          buId: r.buId,
          projectName: r.BusinessUnit,
          totalInvoices: 0,
          totalPoints: 0,
          totalInvoiceAmount: 0,
          slabs: [],
          lateInvoices: 0,
          latePoints: 0,
          diffInvoices: 0,
          diffPoints: 0,
        };
        m.projects.push(proj);
      }
      proj.totalInvoices += r.successful_invoices;
      proj.totalInvoiceAmount += r.total_invoice_amount || 0;
      proj.totalPoints += r.total_points;
      const slabInfo = slabMap[r.slab_id] || {};
      proj.slabs.push({
        slabId: r.slab_id,
        slabName: slabInfo.name || `Slab ${r.slab_id}`,
        startDay: slabInfo.startDay,
        endDay: slabInfo.endDay,
        invoices: r.successful_invoices,
        points: r.total_points,
        totalInvoiceAmount: r.total_invoice_amount,
      });
    });

    // Slab 3 & Late (monthly)
    slab3LateMonthly.forEach((r) => {
      const m = monthMap.get(r.year_month);
      if (!m) return;
      if (r.slab3_invoices > 0) {
        m.slabs.push({
          slabId: 3,
          slabName: 'Slab3',
          startDay: maxSlabEnd + 1,
          endDay: 15,
          recordCount: r.slab3_invoices,
          totalPoints: 0,
          totalInvoiceAmount: 0,
        });
        m.totalInvoices += r.slab3_invoices;
      }
      if (r.late_invoices > 0) {
        m.lateInvoices = r.late_invoices;
        m.latePoints = 0;
        m.totalInvoices += r.late_invoices;
      }
    });

    // Slab 3 & Late (project)
    slab3LateProject.forEach((r) => {
      const m = monthMap.get(r.year_month);
      if (!m) return;
      let proj = m.projects.find((p) => p.buId === r.buid);
      if (!proj) {
        proj = {
          buId: r.buid,
          projectName: r.project_name,
          totalInvoices: 0,
          totalPoints: 0,
          slabs: [],
          lateInvoices: 0,
          latePoints: 0,
          diffInvoices: 0,
          diffPoints: 0,
        };
        m.projects.push(proj);
      }
      if (r.slab3_invoices > 0) {
        proj.slabs.push({
          slabId: 3,
          slabName: 'Slab3',
          startDay: maxSlabEnd + 1,
          endDay: 15,
          invoices: r.slab3_invoices,
          points: 0,
        });
        proj.totalInvoices += r.slab3_invoices;
      }
      if (r.late_invoices > 0) {
        proj.lateInvoices = r.late_invoices;
        proj.latePoints = 0;
        proj.totalInvoices += r.late_invoices;
      }
    });

    // 🟧 Add Diff (monthly - outside slabs[])
    diffMonthlyData.forEach((r) => {
      const m = monthMap.get(r.year_month);
      if (!m) return;
      if (r.diff_invoices > 0) {
        m.diffInvoices = r.diff_invoices;
        m.diffPoints = 0;
        m.totalInvoices += r.diff_invoices;
      }
    });

    // 🟧 Add Diff (project - outside slabs[])
    diffProjectData.forEach((r) => {
      const m = monthMap.get(r.year_month);
      if (!m) return;
      let proj = m.projects.find((p) => p.buId === r.buId);
      if (!proj) {
        proj = {
          buId: r.buId,
          projectName: r.project_name,
          totalInvoices: 0,
          totalPoints: 0,
          slabs: [],
          lateInvoices: 0,
          latePoints: 0,
          diffInvoices: 0,
          diffPoints: 0,
        };
        m.projects.push(proj);
      }
      if (r.diff_invoices > 0) {
        proj.diffInvoices = r.diff_invoices;
        proj.diffPoints = 0;
        proj.totalInvoices += r.diff_invoices;
      }
    });

    const monthlyData = Array.from(monthMap.values()).sort((a, b) =>
      a.month.localeCompare(b.month)
    );

    /*************************************
     * ✅ Response
     *************************************/
    return res.status(200).json({
      success: true,
      message: 'Early Payment Reward Summary fetched successfully',
      data: { summary, monthlyData },
    });
  } catch (err) {
    console.error('❌ getEarlyPaymentRewardSummaryData Error:', err);
    return res.status(500).json({ success: false, message: err.message });
  }
};

function chunkArray(array, chunkSize) {
  const chunks = [];
  for (let i = 0; i < array.length; i += chunkSize) {
    chunks.push(array.slice(i, i + chunkSize));
  }
  return chunks;
}

const flagDeletedInvoices = async () => {
  const startTime = Date.now();
  const poolLive = await connectToLiveDatabase(); // Live database (for invoice details)
  const poolLocal = await connectToDatabase(); // Local database (for updates)
  let totalUpdated = 0;
  let notFoundInLocal = [];
  let totalChunks;
  if (!poolLive || !poolLocal)
    throw new Error(
      `${!poolLive ? 'Live database pool' : 'Local database pool'} is not initialized.`
    );
  try {
    console.log(`fetching deleted invoices to update...`);
    const query = `SELECT DocumentNo
      FROM Logs.GlobalLogs
      WHERE EntryTypeID = 273
      AND Mode = 'D'
      AND CONVERT(VARCHAR(10), CompletedOn, 23) >= '2025-10-01'
        --And CONVERT(VARCHAR(10), CompletedOn, 23) <= '2025-11-17'`;
    const deletedInvoicesResult = await poolLive.request().query(query);

    const deletedDocs = deletedInvoicesResult.recordset
      .map((r) => r.DocumentNo.trim())
      .filter(Boolean);

    if (deletedDocs.length === 0) {
      console.log('Number of deleted invoices found in LIVE DB.');
      return;
    }

    // if (deletedDocs.length > 0) {
    //   console.log(`Found ${deletedDocs.length} deleted invoices in LIVE DB`);

    //   const chunks = chunkArray(deletedDocs, 500);
    //   let update_count;
    //   for (const chunk of chunks) {
    //     const params = chunk.map((_, i) => `@doc${i}`).join(',');
    //     const request = poolLocal.request();
    //     chunk.forEach((doc, i) => request.input(`doc${i}`, sql.NVarChar, doc));
    //     const result = await request.query(`
    //       UPDATE demand_invoices
    //       SET is_deleted = 1, updated_at = GETDATE()
    //       OUTPUT INSERTED.document_no
    //       WHERE document_no IN (${params})`
    //     )
    //     update_count += result.rowsAffected[0];
    //     console.log("Updated invoices:", result.recordset);
    //     console.log(`updated chunk of ${chunk.length} invoices, marked deleted.`);
    //   }
    //   console.log(`Bulk update completed: ${update_count} invoices marked deleted.`);
    // }
    if (deletedDocs.length <= 500) {
      console.log('Running single bulk update...');

      const params = deletedDocs.map((_, i) => `@doc${i}`).join(',');
      const request = poolLocal.request();

      deletedDocs.forEach((doc, i) => request.input(`doc${i}`, sql.NVarChar, doc));

      const result = await request.query(`
        UPDATE demand_invoices
        SET is_deleted = 1, updated_at = GETDATE()
        OUTPUT INSERTED.document_no
        WHERE document_no IN (${params})
      `);

      const updatedDocs = result.recordset.map((r) => r.document_no);
      totalUpdated = updatedDocs.length;

      notFoundInLocal = deletedDocs.filter((doc) => !updatedDocs.includes(doc));

      console.log(`Single update completed. Updated: ${totalUpdated}`);
    } else {
      //  used chunking
      console.log('Large dataset. Processing in chunks...');
      const chunks = chunkArray(deletedDocs, 500);
      totalChunks = chunks.length;
      for (const chunk of chunks) {
        const params = chunk.map((_, i) => `@doc${i}`).join(',');
        const request = poolLocal.request();

        chunk.forEach((doc, i) => request.input(`doc${i}`, sql.NVarChar, doc));

        const result = await request.query(`
          UPDATE demand_invoices
          SET is_deleted = 1, updated_at = GETDATE()
          OUTPUT INSERTED.document_no
          WHERE document_no IN (${params})
        `);

        const updatedDocs = result.recordset.map((r) => r.document_no);
        totalUpdated += updatedDocs.length;

        const missing = chunk.filter((doc) => !updatedDocs.includes(doc));
        notFoundInLocal.push(...missing);

        console.log(`Chunk updated: ${updatedDocs.length}`);
      }
    }

    console.log(`-----------------------------------------------`);
    console.log(`Total deleted invoices from LIVE: ${deletedDocs.length}`);
    console.log(`Total marked deleted in LOCAL: ${totalUpdated}`);
    console.log(`Not found in LOCAL DB: ${notFoundInLocal.length}`);
    if (notFoundInLocal.length > 0) {
      console.log('Missing document numbers:', notFoundInLocal);
    }
    console.log(`-----------------------------------------------`);

    const responseData = {
      totalDeletedInvoicesInLive: deletedDocs.length,
      totalMarkedDeletedInvoicesInLocal: totalUpdated,
      missingInLocal: notFoundInLocal,
      totalChunksProcessed: totalChunks,
    };

    const loggerSuccessBody = {
      application: 'Early_Payment_Reward',
      correlation_id: null,
      event_type: 'flagDeletedInvoices',
      entity_type: 'demand-invoice',
      entity_id: null,
      action: 'epr_demand_invoices_deleted_flag',
      request_data: JSON.stringify({ fvDeletedInvoicesCount: deletedDocs.length }),
      response_data: JSON.stringify(responseData),
      status_code: 200,
      duration_ms: Date.now() - startTime,
      remarks: 'EPR_Demand_Invoices_Flag_Deleted',
      severity: 'INFO',
      changed_by: 'system',
    };

    await logGlobalEvent(loggerSuccessBody);

    return {
      fvDeleted: deletedDocs.length,
      vjopUpdated: totalUpdated,
      missingInVJOP: notFoundInLocal,
    };
  } catch (err) {
    const errorTime = new Date();
    console.error(' Error in getInvoiceDetailsForIsDeletedFLag:', err);
    const loggerFailedBody = {
      application: 'Early_Payment_Reward',
      correlation_id: null,
      event_type: 'flagDeletedInvoices',
      entity_type: 'invoice',
      entity_id: null,
      action: 'epr_demand_invoices_deleted_flag',
      request_data: JSON.stringify({
        error_details: err,
        cron_task_start_time: startTime,
      }),
      response_data: JSON.stringify({
        status: 'failed',
        totalUpdatedInVJOP: totalUpdated,
        notFoundInVJOP: notFoundInLocal,
        err: err,
      }),
      status_code: err.status || 500,
      duration_ms: Date.now() - errorTime,
      error_message: err,
      remarks: 'EPR_Demand_Invoices_Deleted_Flag_Failed',
      severity: 'ERROR',
      changed_by: 'system',
    };
    await logGlobalEvent(loggerFailedBody);
    return err;
  }
};

export const updateInvoiceDetailsInBatch = async () => {
  const startTime = new Date();
  console.log(`------------------INSIDE updateInvoiceDetails------------------`);
  console.log(`Process started at: ${startTime.toISOString()}`);
  const batchSize = 500;
  let noDetailsCount = 0;
  let updateCount = 0;
  let batchIndex = 0;
  // let noDetailsInvoices = [];
  try {
    const poolLive = await connectToLiveDatabase(); // Live database (for invoice details)
    const poolLocal = await connectToDatabase(); // Local database (for updates)
    if (!poolLive || !poolLocal)
      throw new Error(
        `${!poolLive ? 'Live database pool' : 'Local database pool'} is not initialized.`
      );

    // flagging the invoices with is deleted if doc number is found

    // Get invoices that need updating
    const existingInvoices = await poolLocal.request().query(`
      SELECT document_no, booking_id, net_amount_lcy, invoice_date 
      FROM demand_invoices
      WHERE (reward_status IN ('pending', 'error') OR reward_status IS NULL)
      AND is_deleted = 0
      ORDER BY invoice_date ASC
    `);

    const totalInvoices = existingInvoices.recordset.length;
    if (!totalInvoices) {
      console.log(`No invoices found for update.`);
      return;
    }

    console.log(`Found ${totalInvoices} invoices to update...`);

    // Split invoices into batches
    const invoiceList = existingInvoices.recordset.map((inv) => inv.document_no);
    let creditedCustomersCount = 0;

    while (batchIndex < invoiceList.length) {
      const batch = invoiceList.slice(batchIndex, batchIndex + batchSize);
      batchIndex += batchSize;
      console.log(
        `Processing batch ${Math.ceil(batchIndex / batchSize)} with ${batch.length} invoices...`
      );

      // Build parameterized IN list safely
      const placeholders = batch.map((_, i) => `@inv${i}`).join(',');
      const request = poolLive.request();
      batch.forEach((no, i) => request.input(`inv${i}`, sql.NVarChar, no));

      const query = getInvoiceDetailsQuery.replace(
        'AND H.InvoiceNo IN ()',
        `AND H.InvoiceNo IN (${placeholders})`
      );

      // console.log('query', query);

      //  Fetch details for this batch
      const detailResult = await request.query(query);
      const detailsMap = new Map(detailResult.recordset.map((r) => [r.InvoiceNo, r]));

      //  Update local records for this batch
      for (const inv of existingInvoices.recordset.filter((i) => batch.includes(i.document_no))) {
        const { document_no, booking_id, net_amount_lcy, invoice_date } = inv;
        const info = detailsMap.get(document_no);

        if (!info) {
          // console.log(`No details found for Invoice ${document_no}`);
          // noDetailsInvoices.push(document_no);
          noDetailsCount++;
          continue;
        }

        const { PaidAmt, MaxInstrumentDate } = info;
        if (!MaxInstrumentDate) {
          // console.log(`Latest payment date not found for Invoice ${document_no}, skipping...`);
          noDetailsCount++;
          continue;
        }

        const latest_payment_date = new Date(MaxInstrumentDate);
        const paid_amt = PaidAmt;
        let reward_status = 'pending';

        if (paid_amt >= net_amount_lcy || net_amount_lcy - paid_amt <= 1) {
          try {
            const rewardData = await getRewardPoints({
              booking_id,
              invoice_date,
              latest_payment_date,
            });

            const {
              points,
              customer_id,
              unit_id,
              name,
              unitNo,
              projectName,
              mobile,
              email,
              slabId,
            } = rewardData;

            if (rewardData.success === true) {
              reward_status = 'done';
              await creditPointsInPointsHistory({
                customer_id,
                points,
                unit_id,
                document_no,
                name,
                unitNo,
                projectName,
                mobile,
                email,
                paymentDate: latest_payment_date.toISOString().split('T')[0],
                slabId,
              });
              creditedCustomersCount++;
            } else if (
              rewardData.success === false &&
              (rewardData.slabId == null || rewardData.points === 0)
            ) {
              reward_status = 'skipped';
            } else {
              reward_status = 'error';
            }
          } catch (err) {
            console.log(`Error calculating rewards for ${document_no}: ${err.message}`);
            reward_status = 'error';
          }
        }

        const updateResult = await poolLocal
          .request()
          .input('document_no', sql.NVarChar, document_no)
          .input('paid_amt', sql.Decimal(18, 3), paid_amt)
          .input('latest_payment_date', sql.DateTime, latest_payment_date)
          .input('invoice_no', sql.NVarChar, document_no)
          .input('reward_status', sql.NVarChar, reward_status).query(`
            UPDATE demand_invoices
            SET 
              paid_amt = @paid_amt,
              latest_payment_date = @latest_payment_date,
              invoice_no = @invoice_no,
              reward_status = @reward_status,
              updated_at = GETDATE()
            WHERE document_no = @document_no
          `);

        if (updateResult.rowsAffected[0] > 0) updateCount++;
      }

      console.log(` Batch completed. Total invoices updated so far: ${updateCount}`);
    }
    console.log(`Number of invoices without details : ${noDetailsCount}`);
    const endTime = new Date();
    const durationSec = ((endTime - startTime) / 1000).toFixed(2);
    const durationMin = (durationSec / 60).toFixed(2);

    const request_data = {
      batch_size: batchSize,
      total_invoices: totalInvoices,
      filtered_invoices_count: existingInvoices.recordset.length,
      reward_statuses: {
        pending: existingInvoices.recordset.filter((i) => i.reward_status === 'pending').length,
        done: updateCount,
        skipped: existingInvoices.recordset.filter((i) => i.reward_status === 'skipped').length,
        error: existingInvoices.recordset.filter((i) => i.reward_status === 'error').length,
      },
      processing_time_seconds: durationSec, // The total processing time in seconds
    };

    const invoiceSummary = {
      no_details_count: noDetailsCount,
      update_count: updateCount,
      credited_customers_count: creditedCustomersCount,
      durationMin: durationMin,
      processedInvoices: totalInvoices - noDetailsCount,
    };

    const loggerSuccessBody = {
      application: 'Early_Payment_Reward',
      correlation_id: null,
      event_type: 'updateInvoiceDeailsInBatch',
      entity_type: 'customers',
      entity_id: null,
      action: 'early_reward_points_credit',
      request_data: JSON.stringify(request_data),
      response_data: JSON.stringify(invoiceSummary),
      status_code: 200,
      duration_ms: Date.now() - startTime,
      remarks: 'Early payment reward points credit',
      severity: 'INFO',
      changed_by: 'system',
    };

    await logGlobalEvent(loggerSuccessBody);

    // await appendMissingInvoices(noDetailsInvoices);

    console.log(`----------------------------------------------------------`);
    console.log(`Total invoices updated successfully: ${updateCount}`);
    console.log(`Process ended at: ${endTime.toISOString()}`);
    console.log(`Total duration: ${durationSec}s (${durationMin} minutes)`);
    console.log(`----------------------------------------------------------`);
  } catch (error) {
    const errorTime = new Date();
    console.log(` Error at ${errorTime.toISOString()}: ${error.message}`);
    const loggerFailedBody = {
      application: 'Early_Payment_Reward',
      correlation_id: null,
      event_type: 'updateInvoiceDeailsInBatch',
      entity_type: 'customers',
      entity_id: null,
      action: 'early_reward_points_credit',
      request_data: JSON.stringify({
        batch_size: batchSize,
        error_details: error,
        cron_task_start_time: startTime.toISOString(),
      }),
      response_data: JSON.stringify({ status: 'failed' }),
      status_code: error.status || 500,
      duration_ms: Date.now() - errorTime,
      error_message: error,
      remarks: '2-days-before invoice reminder WhatsApp failed',
      severity: 'ERROR',
      changed_by: 'system',
    };
    await logGlobalEvent(loggerFailedBody);
    throw error;
  }
};

// await insertDemandInvoices();
// await updateInvoiceDetailsInBatch();
// triggerAlertMessages();

cron.schedule(
  '30 10 * * *',
  async () => {
    console.log('Running daily invoice cron...');
    logger.info('Running daily invoice cron.');
    await insertDemandInvoices();
    await flagDeletedInvoices();
    await updateInvoiceDetailsInBatch();
    await triggerAlertMessages();
  },
  {
    timezone: 'Asia/Kolkata', // Set the timezone to Asia/Kolkata
  }
);
