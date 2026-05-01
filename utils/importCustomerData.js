import axios from 'axios';
import dotenv from 'dotenv';
import sql from 'mssql';
// import cron from "node-cron";

dotenv.config();

// Configuration for the source database
const sourceConfig = {
  user: process.env.LIVE_DB_USER,
  password: process.env.LIVE_DB_PASSWORD,
  server: process.env.LIVE_DB_SERVER,
  database: process.env.LIVE_DB_DATABASE,
  options: {
    encrypt: false,
    trustServerCertificate: true,
    instancename: 'VJDLIVESERVER',
    enableArithAbort: true,
    trustedConnection: false,
  },
};

// Configuration for the destination database
const destinationConfig = {
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  server: process.env.DB_SERVER,
  database: process.env.DB_DATABASE,
  options: {
    encrypt: false,
    trustServerCertificate: true,
    instancename: 'VJSERVER',
    enableArithAbort: true,
    trustedConnection: false,
  },
};

// const BATCH_SIZE = 500;
const BATCH_SIZE = 1;

async function copyInventoryData() {
  let sourcePool, destinationPool, transaction;
  try {
    // Connect to the source database
    sourcePool = await sql.connect(sourceConfig);
    let customerDataResult = await sourcePool.request().query(`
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
                ,X.CreatedOn,X.UserName, X.BUId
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
                        A.AllotedTo,A.TowardsEast,A.TowardsNorth,A.TowardsSouth,A.TowardsWest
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
    let rows = customerDataResult.recordset;
    // Connect to the destination database
    destinationPool = await new sql.ConnectionPool(destinationConfig).connect();
    // console.log(destinationPool)
    // Start a transaction
    transaction = new sql.Transaction(destinationPool);
    await transaction.begin();

    // Prepare the INSERT statement for the destination database
    const insertQuery = `INSERT INTO dbo.Inventory (UnitId, UnitNo, BusinessUnit,HierarchyLebel,Level4,Level3,Level2,Level1,FloorId,FloorDesc,TypologyId,Typology,UnitSubType,UnitTypeId,UnitType,Area1,UOM1,Area2,UOM2,Area3,UOM3,Area4,UOM4,ApplicationNo,ApplicationDate,CustomerName,BookingNo,BookingDate,IsProvisional,IsCancelled,Status,CreatedOn,UserName) VALUES (@UnitId, @UnitNo, @BusinessUnit,@HierarchyLebel,@Level4,@Level3,@Level2,@Level1,@FloorId,@FloorDesc,@TypologyId,@Typology,@UnitSubType,@UnitTypeId,@UnitType,@Area1,@UOM1,@Area2,@UOM2,@Area3,@UOM3,@Area4,@UOM4,@ApplicationNo,@ApplicationDate,@CustomerName,@BookingNo,@BookingDate,@IsProvisional,@IsCancelled,@Status,@CreatedOn,@UserName)`;

    // Insert data in batches
    for (let i = 0; i < rows.length; i += BATCH_SIZE) {
      const batch = rows.slice(i, i + BATCH_SIZE);
      //   console.log("i",i)
      console.log('BATCH', i, i + BATCH_SIZE);
      // Insert each row from the source result into the destination table
      for (let row of batch) {
        const request = transaction.request();

        await request
          .input('UnitId', sql.Int, row.UnitId)
          .input('UnitNo', sql.VarChar, row.UnitNo)
          .input('BusinessUnit', sql.VarChar, row.BusinessUnit)
          .input('HierarchyLebel', sql.NVarChar, row.HierarchyLebel)
          .input('Level4', sql.NVarChar, row.Level4)
          .input('Level3', sql.NVarChar, row.Level3)
          .input('Level2', sql.NVarChar, row.Level2)
          .input('Level1', sql.NVarChar, row.Level1)
          .input('FloorId', sql.Int, row.FloorId)
          .input('FloorDesc', sql.VarChar, row.FloorDesc)
          .input('TypologyId', sql.Int, row.TypologyId)
          .input('Typology', sql.VarChar, row.Typology)
          .input('UnitSubType', sql.VarChar, row.UnitSubType)
          .input('UnitTypeId', sql.Int, row.UnitTypeId)
          .input('UnitType', sql.VarChar, row.UnitType)
          .input('Area1', sql.Decimal, row.Area1)
          .input('UOM1', sql.VarChar, row.UOM1)
          .input('Area2', sql.Decimal, row.Area2)
          .input('UOM2', sql.VarChar, row.UOM2)
          .input('Area3', sql.Decimal, row.Area3)
          .input('UOM3', sql.VarChar, row.UOM3)
          .input('Area4', sql.Decimal, row.Area4)
          .input('UOM4', sql.VarChar, row.UOM4)
          .input('ApplicationNo', sql.VarChar, row.ApplicationNo)
          .input('ApplicationDate', sql.Date, row.ApplicationDate)
          .input('CustomerName', sql.VarChar, row.CustomerName)
          .input('BookingNo', sql.VarChar, row.BookingNo)
          .input('BookingDate', sql.DateTime2, row.BookingDate)
          .input('IsProvisional', sql.NChar, row.IsProvisional)
          .input('IsCancelled', sql.Int, row.IsCancelled)
          .input('Status', sql.NChar, row.Status)
          .input('CreatedOn', sql.DateTime2, row.CreatedOn)
          .input('UserName', sql.VarChar, row.UserName)
          .query(insertQuery);
      }
    }
    // Commit the transaction
    await transaction.commit();

    console.log('Data copied successfully');
  } catch (err) {
    // Rollback the transaction in case of error
    if (transaction) {
      await transaction.rollback();
    }
    console.error('Error copying data:', err);
  } finally {
    // Close the connections
    if (sourcePool) {
      // await sourcePool.close();
    }
    if (destinationPool) {
      // await destinationPool.close();
    }
  }
}
//study
export async function copyCustomerData() {
  let sourcePool, destinationPool, transaction;
  try {
    // Connect to the source database
    sourcePool = await sql.connect(sourceConfig);
    let customerDataResult = await sourcePool.request().query(`
        SELECT A.Tenantid,A.Buid,BA.Description as BUName,A.customerid,A.ApplicationId,BU.PrimaryUnitId,U.Code as UnitNo,PH.HierarchyLebel,
                A.CustomerType, COALESCE(C.PAN, C.UDF_16) as PAN,C.FullName,C.Email,C.MObile,C.DOB,
                BU.DocumentNo,BU.Id as BookingId,AG.DocumentNo as AgreementNO
        FROM  crm.bookingcustomerdetail A With (Nolock)
        INNER JOIN ( 	SELECT	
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
        --And BU.Id = 646019487
        --AND BA.CreatedOn < '2020-08-30'
        AND A.CustomerType = 'A'
        Order By A.Buid
        --And	C.UDF_16  ='ANBPP5824B'
        `);
    let rows = customerDataResult.recordset;
    // console.log("data length", rows.length)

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
                ,X.CreatedOn,X.UserName, X.BookingId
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

    // Connect to the destination database
    destinationPool = await new sql.ConnectionPool(destinationConfig).connect();

    // Start a transaction
    transaction = new sql.Transaction(destinationPool);

    // Prepare the INSERT statement for the destination database
    const insertQuery = `INSERT INTO dbo.existing_customers (TenantId, BUId, BUName,CustomerId,ApplicationId,PrimaryUnitId,UnitNo,HierarchyLebel,CustomerType,PAN,FullName,Email,Mobile,DOB,DocumentNo,BookingId,AgreementNo) VALUES (@TenantId, @BUId, @BUName,@CustomerId,@ApplicationId,@PrimaryUnitId,@UnitNo,@HierarchyLebel,@CustomerType,@PAN,@FullName,@Email,@Mobile,@DOB,@DocumentNo,@BookingId,@AgreementNo)`;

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

    // Insert data in batches
    for (let i = 0; i < 1; i += BATCH_SIZE) {
      // for (let i = 0; i < rows.length; i += BATCH_SIZE) {
      const batch = rows.slice(i, i + BATCH_SIZE);
      console.log('BATCH', i, i + BATCH_SIZE);

      console.time('BatchProcessingTime'); // Start timer for the batch processing
      for (let customer of batch) {
        await transaction.begin();

        // console.log("customer", customer);
        try {
          let cleanedName = customer.FullName.replace(/^(Mr\.|Ms\.|Mrs\.)\s*/, '');

          let custmerPAN = customer.PAN;
          if (customer?.PAN?.length > 10) {
            custmerPAN = customer.PAN.slice(0, 10);
          }
          // console.log("custmerPAN",custmerPAN)

          // Check if customer exists in the target database
          const customerResult = await transaction
            .request()
            .input('PAN', sql.VarChar(10), custmerPAN)
            .query('SELECT 1 FROM customers WHERE PAN = @PAN');

          if (customerResult.recordset.length > 0) {
            // Customer exists, update units and contact if necessary
            // console.log("customer found");

            const customersTableResult = await transaction
              .request()
              .input('PAN', sql.VarChar(10), custmerPAN)
              .query('SELECT id FROM customers WHERE PAN = @PAN');

            const customersTableId = customersTableResult.recordset[0].id;

            for (let unit of inventoryResult.recordset) {
              if (unit.UnitId === customer.PrimaryUnitId) {
                const unitResult = await transaction
                  .request()
                  .input('customerId', sql.Int, customer.customerid)
                  .input('unitId', sql.Int, unit.UnitId)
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
                  // console.log("unit", unit);

                  const heirarchyData = await transaction
                    .request()
                    .input('BuId', sql.Int, customer.Buid)
                    .query('SELECT BuildingLevel FROM HierarchyLevelMapping WHERE BuId = @BuId');

                  let buildingLevel = heirarchyData.recordset[0].BuildingLevel;

                  customLogicBuId.forEach((element) => {
                    if (element.buId == customer.Buid && element.label == unit.HierarchyLebel) {
                      buildingLevel = element.level;
                    }
                  });

                  let unitTypeLevelNum = parseInt(buildingLevel.charAt(5)) + 1;
                  let unitTypeLevel = 'Level' + unitTypeLevelNum;

                  let customer_bookings_units_result = await transaction
                    .request()
                    .input('customerId', sql.Int, customersTableId)
                    .input('fv_booking_id', sql.Int, customer.BookingId)
                    .input('unitId', sql.Int, unit.UnitId)
                    .input('fv_agreement_value', sql.Decimal, agreementValue)
                    .input('BuId', sql.Int, customer.Buid)
                    .input('project', sql.VarChar, unit.BusinessUnit)
                    .input('wing', sql.VarChar, unit[buildingLevel])
                    .input('unit_type', sql.VarChar, unit[unitTypeLevel])
                    .input('unit_no', sql.VarChar, unit.UnitNo)
                    .input('floor_no', sql.VarChar, unit.FloorDesc)
                    .input('area', sql.Int, unit.Area3)
                    .input('PAN', sql.VarChar, custmerPAN)
                    .query(
                      'INSERT INTO customer_bookings_units (customer_id,fv_booking_id, unit_id, fv_agreement_value, BuId, project, wing, unit_type, unit_no, floor, area,PAN) OUTPUT INSERTED.id VALUES (@customerId, @fv_booking_id, @unitId, @fv_agreement_value, @BuId, @project, @wing, @unit_type, @unit_no, @floor_no, @area,@PAN)'
                    );

                  let customer_bookings_units_id = customer_bookings_units_result.recordset[0].id;

                  // Update customers table with the new customer_points row ID
                  await transaction
                    .request()
                    .input('customerId', sql.Int, customersTableId)
                    .input('customer_booking_unit_id', sql.Int, customer_bookings_units_id)
                    .query(
                      'UPDATE customers SET customer_booking_unit_id = @customer_booking_unit_id WHERE id = @customerId'
                    );
                }
              }

              // Check if contact is different and insert if necessary
              const contactResult = await transaction
                .request()
                .input('customerId', sql.Int, customer.customerid)
                .input('mobile', sql.VarChar, customer.MObile)
                .input('email', sql.VarChar, customer.Email)
                .query('SELECT 1 FROM customer_contacts WHERE mobile = @mobile AND email = @email');

              if (contactResult.recordset.length === 0) {
                // Insert contact data
                await transaction
                  .request()
                  .input('customerId', sql.Int, customersTableId)
                  .input('mobile', sql.VarChar, customer.MObile)
                  .input('email', sql.VarChar, customer.Email)
                  .input('PAN', sql.VarChar, custmerPAN)
                  .input('unit_id', sql.Int, customer.PrimaryUnitId)
                  .query(
                    'INSERT INTO customer_contacts (customer_id, mobile, email, PAN, unit_id) VALUES (@customerId, @mobile, @email, @PAN, @unit_id)'
                  );
              }
            }
          } else {
            // Customer does not exist, insert customer data
            // console.log("customer not found");
            // console.log("customer", customer);

            //Validate PAN and store PAN name
            console.time('pan_verification');
            let pan_verification_body = JSON.stringify({
              id_number: custmerPAN,
            });
            // console.log("pan_verification_body",pan_verification_body)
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
                }
              );
            } catch (error) {
              console.log('PAN verification error:', error.response.data);
              response = error.response;
            }

            let pan_response = response?.data;
            // console.log("pan_response",pan_response)
            let pan_verified = false;

            if (
              pan_response.status_code == 200 ||
              pan_response.success == true ||
              pan_response.data?.full_name != null
            ) {
              cleanedName = pan_response.data?.full_name;
              pan_verified = true;
            }
            console.timeEnd('pan_verification');

            console.time('insert_customer');
            const newinsertedCustomerResult = await transaction
              .request()
              .input('customer_id', sql.Int, customer.customerid)
              .input('name', sql.NVarChar, cleanedName)
              .input('mobile', sql.NVarChar, customer.MObile)
              .input('email', sql.NVarChar, customer.Email)
              .input('user', 'USER')
              .input('dob', sql.Date, customer.DOB)
              .input('PAN', sql.VarChar, custmerPAN)
              .input('pan_verified', sql.Bit, pan_verified)
              .query(
                'INSERT INTO customers (name, customer_id, mobile, email,role, dob, PAN, pan_verified) OUTPUT INSERTED.id VALUES ( @name, @customer_id, @mobile, @email, @user, @dob, @PAN, @pan_verified)'
              );

            const newInsertedCustomerId = newinsertedCustomerResult.recordset[0].id;
            console.log('newInsertedCustomerId', newInsertedCustomerId);
            console.timeEnd('insert_customer');

            // Insert units data
            for (let unit of inventoryResult.recordset) {
              if (unit.UnitId === customer.PrimaryUnitId) {
                console.time('get_av');
                const agreementValueData = await sourcePool
                  .request()
                  .input('BUId', sql.Int, customer.Buid)
                  .input('BookingId', sql.Int, customer.BookingId)
                  .query(
                    `Select Sum(BasicAmountLCY) as av_value From CRM.BookingScheduleDetail Where BUId = @BUId and BookingId = @BookingId And RevenueHeadId = 13`
                  );
                const agreementValue = agreementValueData.recordset[0].av_value;
                // console.log("unit", unit);
                console.timeEnd('get_av');

                const heirarchyData = await transaction
                  .request()
                  .input('BuId', sql.Int, customer.Buid)
                  .query('SELECT BuildingLevel FROM HierarchyLevelMapping WHERE BuId = @BuId');
                let buildingLevel = heirarchyData.recordset[0].BuildingLevel;

                customLogicBuId.forEach((element) => {
                  if (element.buId == customer.Buid && element.label == unit.HierarchyLebel) {
                    buildingLevel = element.level;
                  }
                });

                let unitTypeLevelNum = parseInt(buildingLevel.charAt(5)) + 1;
                let unitTypeLevel = 'Level' + unitTypeLevelNum;

                console.time('insert_cbu');
                let customer_bookings_units_result = await transaction
                  .request()
                  .input('customerId', sql.Int, newInsertedCustomerId)
                  .input('fv_booking_id', sql.Int, customer.BookingId)
                  .input('unitId', sql.Int, unit.UnitId)
                  .input('fv_agreement_value', sql.Decimal, agreementValue)
                  .input('BuId', sql.Int, customer.Buid)
                  .input('project', sql.VarChar, unit.BusinessUnit)
                  .input('wing', sql.VarChar, unit[buildingLevel])
                  .input('unit_type', sql.VarChar, unit[unitTypeLevel])
                  .input('unit_no', sql.VarChar, unit.UnitNo)
                  .input('floor_no', sql.VarChar, unit.FloorDesc)
                  .input('area', sql.Int, unit.Area3)
                  .input('PAN', sql.VarChar, custmerPAN)
                  .query(
                    'INSERT INTO customer_bookings_units (customer_id,fv_booking_id, unit_id, fv_agreement_value, BuId, project, wing, unit_type, unit_no, floor, area,PAN) OUTPUT INSERTED.id VALUES (@customerId, @fv_booking_id, @unitId, @fv_agreement_value, @BuId, @project, @wing, @unit_type, @unit_no, @floor_no, @area, @PAN)'
                  );

                let customer_bookings_units_id = customer_bookings_units_result.recordset[0].id;
                console.timeEnd('insert_cbu');

                console.time('update_customer');
                // Update customers table with the new customer_points row ID
                await transaction
                  .request()
                  .input('customerId', sql.Int, newInsertedCustomerId)
                  .input('customer_booking_unit_id', sql.Int, customer_bookings_units_id)
                  .query(
                    'UPDATE customers SET customer_booking_unit_id = @customer_booking_unit_id, customer_id=@customerId WHERE id = @customerId'
                  );
                console.timeEnd('update_customer');
              }
            }
            console.time('insert_contact');
            // Insert contact data
            await transaction
              .request()
              .input('customerId', sql.Int, newInsertedCustomerId)
              .input('mobile', sql.VarChar, customer.MObile)
              .input('email', sql.VarChar, customer.Email)
              .input('PAN', sql.VarChar, custmerPAN)
              .input('unit_id', sql.Int, customer.PrimaryUnitId)
              .query(
                'INSERT INTO customer_contacts (customer_id, mobile, email, PAN, unit_id) VALUES (@customerId, @mobile, @email, @PAN, @unit_id)'
              );
            console.timeEnd('insert_contact');
          }
        } catch (error) {
          console.error('Error inserting customer:', customer);
          throw error;
        }
      }
      console.timeEnd('BatchProcessingTime'); // End timer and log the time taken for the batch processing
    }

    // Commit the transaction
    await transaction.commit();

    console.log('Data copied successfully');
  } catch (err) {
    if (err.message) {
      console.log('transaction error:', err.message);
    } else {
      console.log('transaction error:', err);
    }
    // Rollback the transaction in case of error
    if (transaction) {
      await transaction.rollback();
    }
    // console.error("Error copying data:", err);
  } finally {
    // Close the connections
    if (sourcePool) {
      // await sourcePool.close();
    }
    if (destinationPool) {
      // await destinationPool.close();
    }
  }
}

// cron.schedule('*/15 * * * *', () => {
//   console.log('Running batch processing job');
//   processBatches();
// });
