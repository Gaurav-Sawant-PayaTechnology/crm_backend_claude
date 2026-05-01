import {
  leadSiteVisitDoneWhatsAppMessage,
  leadTokenAllotmentWhatsAppMessage,
  rnlLeadAllotmentDoneWhatsAppMessage,
} from '../../apis/whatsAppApi.js';
import connectToDatabase, { connectToFosDatabase } from '../../db/dbConfig.js';
import sql from 'mssql';
import { getPronoun } from '../../utils/relationship_pronoun.js';
import {
  leadSiteVisitDoneEmail,
  leadTokenAllotmentEmail,
  rnlLeadAllotmentDoneEmail,
} from '../../services/emailService.js';
import { verifyAgreementDoneFromFarvision } from '../../cron/verifyAgreementDoneAtFarvision.js';
import { leadAddUnitBonusPointCredit } from '../customerControllers/leadsController.js';

export const syncLeadAllotmentDetails = async (req, res) => {
  console.log('syncLeadAllotmentDetails controller called...');
  const { salesAppLeadId, allotmentStatus } = req.body;
  console.log('req.body: ', req.body.allotmentStatus.allotmentId);

  if (!salesAppLeadId) {
    return res.status(400).json({
      success: false,
      message: 'salesAppLeadId is required.',
    });
  }
  if (!allotmentStatus) {
    return res.status(400).json({
      success: false,
      message: 'allotmentStatus is required.',
    });
  }
  const lead_type = allotmentStatus?.leadType || null;

  const pool = await connectToDatabase();
  try {
    // Establish a database connection

    // Get the rnl_lead_id and rnl_user_id from leads table
    let result = await pool.request().input('sales_app_lead_id', salesAppLeadId || '').query(`
				SELECT id AS rnl_lead_id, user_id AS rnl_user_id
				FROM leads
				WHERE sales_app_lead_id = @sales_app_lead_id
			`);
    console.log('leads result: ', result.recordset[0]);

    // Return if no lead matches in the RNL DB
    if (result.recordset.length === 0) {
      return res.status(404).json({ message: 'Lead not found' });
    }

    const rnl_lead_id = result.recordset[0].rnl_lead_id || 0;
    const rnl_user_id = result.recordset[0].rnl_user_id || 0;

    // Process the single allotmentStatus object
    const {
      allotmentId,
      unitCost: { bsp, sdr, gst, total },
      status,
      unitNo,
      wingName,
      projectName,
      farvisionUnitId,
      projectId,
      farvisionBuId,
      bookingId,
      allotmentDate, //Added Allotment Date Here
    } = allotmentStatus;

    // Check if the allotmentId already exists
    let checkResult = await pool.request().input('allotmentId', allotmentId || '').query(`
					SELECT COUNT(*) AS count FROM lead_allotments WHERE allotmentId = @allotmentId
					`);

    // check if This unit Already Exist in Allotment Table With Same Status
    let checkResultIfItForSameUnitNo = await pool
      .request()
      .input('farvisionUnitId', farvisionUnitId || 0) //Fixed bug here, earlier was checking unit number.
      .query(`
						SELECT COUNT(*) AS count FROM lead_allotments WHERE farvisionUnitId = @farvisionUnitId and status = 'Agreement done'
					`);

    if (checkResultIfItForSameUnitNo.recordset[0].count > 0) {
      return res.status(409).send({
        message: 'This unit Already Exist in Allotment Table With Same Status',
        success: false,
      });
    }
    // ------->Already Exist in Allotment --->code Ended Here

    if (checkResult.recordset[0].count > 0) {
      console.log('ALLOTMENT FOUND, UPDATING...');
      // Update existing record
      await pool
        .request()
        .input('allotmentId', allotmentId || '')
        .input('bsp', bsp || 0)
        .input('sdr', sdr || 0)
        .input('gst', gst || 0)
        .input('total', total || 0)
        .input('status', status || '')
        .input('unitNo', unitNo || '')
        .input('wingName', wingName || '')
        .input('projectName', projectName || '')
        .input('farvisionUnitId', farvisionUnitId || 0)
        .input('rnl_lead_id', rnl_lead_id || 0)
        .input('rnl_user_id', rnl_user_id || 0)
        .input('sales_app_lead_id', salesAppLeadId || '')
        .input('allotment_date', allotmentDate || '')
        .input('lead_type', lead_type || '')
        .input(
          'date_modified',
          new Date(new Date().getTime() + 330 * 60000).toISOString().slice(0, 23).replace('T', ' ')
        ) // UTC + 5.30 hours
        .input('sales_app_project_id', projectId || 0)
        .input('farvisionBuId', farvisionBuId || 0)
        .input('bookingId', bookingId || null).query(`
								UPDATE 
									lead_allotments
								SET 
									bsp = @bsp, sdr = @sdr, gst = @gst, total = @total, status = @status,
									unitNo = @unitNo, wingName = @wingName, projectName = @projectName,
									farvisionUnitId = @farvisionUnitId, rnl_lead_id = @rnl_lead_id,
									rnl_user_id = @rnl_user_id, sales_app_lead_id = @sales_app_lead_id,
									date_modified = @date_modified, sales_app_project_id = @sales_app_project_id,
									farvisionBuId = @farvisionBuId, booking_id = @bookingId , allotment_date= @allotment_date, lead_type= @lead_type
								WHERE
									allotmentId = @allotmentId
							`);

      //send Whats App Message Here
      if (
        status?.toLowerCase() === 'allotment payment pending' ||
        status?.toLowerCase() === 'payment pending'
      ) {
        let getDataForWhatsAppMessage = await pool
          .request()
          .input('sales_app_lead_id', salesAppLeadId || '').query(`
						SELECT 
							c.name,
							c.mobile,
							c.email
						FROM [lead_allotments] AS la
						INNER JOIN [customers] AS c
							ON la.rnl_user_id = c.id
						WHERE la.sales_app_lead_id = @sales_app_lead_id
					`);

        let getrelationShip = await pool.request().input('sales_app_lead_id', salesAppLeadId)
          .query(`
					SELECT [id]
						,[name]
						,[leadRelationship]
					FROM [leads] where sales_app_lead_id=@sales_app_lead_id `);

        // send WhatsApp Message Here ----->>>
        const name = getDataForWhatsAppMessage.recordset[0].name;
        const mobile = getDataForWhatsAppMessage.recordset[0].mobile;
        const email = getDataForWhatsAppMessage.recordset[0].email;
        const project = projectName;
        const relationShip = getrelationShip.recordset[0].leadRelationship;
        const referralName = getrelationShip.recordset[0].name;
        const body = { name, relationShip, referralName, project, mobile };
        //name, relationShip, referralName ,project , mobile
        if (relationShip !== 'Self') {
          console.log('------------------>rnlLeadAllotmentDoneWhatsAppMessage', body);
          try {
            rnlLeadAllotmentDoneWhatsAppMessage(body);

            rnlLeadAllotmentDoneEmail({
              name,
              relationShip,
              referralName,
              project,
              destination: email,
            });
          } catch (error) {
            console.error('Error sending WhatsApp message for lead allotment:', error.message);
          }
        }
      }
    } else {
      // Insert new record
      console.log('ALLOTMENT NOT FOUND, INSERTING...');
      await pool
        .request()
        .input('allotmentId', allotmentId || '')
        .input('bsp', bsp || 0)
        .input('sdr', sdr || 0)
        .input('gst', gst || 0)
        .input('total', total || 0)
        .input('status', status || '')
        .input('unitNo', unitNo || '')
        .input('wingName', wingName || '')
        .input('projectName', projectName || '')
        .input('farvisionUnitId', farvisionUnitId || 0)
        .input('rnl_lead_id', rnl_lead_id || 0)
        .input('rnl_user_id', rnl_user_id || 0)
        .input('sales_app_lead_id', salesAppLeadId || '')
        .input('sales_app_project_id', projectId || 0)
        .input('farvisionBuId', farvisionBuId || 0)
        .input('allotment_date', allotmentDate || '')
        .input('lead_type', lead_type || '')
        .input('bookingId', bookingId || 0).query(`
					INSERT INTO lead_allotments 
						( allotmentId, bsp, sdr, gst, total, status, unitNo, wingName,
							projectName, farvisionUnitId, rnl_lead_id, rnl_user_id, sales_app_lead_id,
							sales_app_project_id, farvisionBuId, booking_id, allotment_date, date_modified, lead_type )
					VALUES 
						( @allotmentId, @bsp, @sdr, @gst, @total, @status, @unitNo, @wingName,
							@projectName, @farvisionUnitId, @rnl_lead_id, @rnl_user_id, @sales_app_lead_id,
							@sales_app_project_id, @farvisionBuId, @bookingId, @allotment_date, GETDATE(), @lead_type )
					`);

      //send WhatsApp Messgae here after inserting
      if (
        status?.toLowerCase() === 'allotment payment pending' ||
        status?.toLowerCase() === 'payment pending'
      ) {
        let getDataForWhatsAppMessage = await pool
          .request()
          .input('sales_app_lead_id', salesAppLeadId || '').query(`
						SELECT 
							c.name,
							c.mobile,
							c.email
						FROM [lead_allotments] AS la
						INNER JOIN [customers] AS c
							ON la.rnl_user_id = c.id
						WHERE la.sales_app_lead_id = @sales_app_lead_id
						`);

        let getrelationShip = await pool.request().input('sales_app_lead_id', salesAppLeadId)
          .query(`
						SELECT [id]
							,[name]
							,[leadRelationship]
						FROM [leads] where sales_app_lead_id=@sales_app_lead_id `);

        // send WhatsApp Message Here ----->>>
        const name = getDataForWhatsAppMessage.recordset[0].name;
        const mobile = getDataForWhatsAppMessage.recordset[0].mobile;
        const email = getDataForWhatsAppMessage.recordset[0].email;
        const project = projectName;
        const relationShip = getrelationShip.recordset[0].leadRelationship;
        const referralName = getrelationShip.recordset[0].name;
        const body = { name, relationShip, referralName, project, mobile };
        //name, relationShip, referralName ,project , mobile
        console.log('------------------>rnlLeadAllotmentDoneWhatsAppMessage', body);
        try {
          rnlLeadAllotmentDoneWhatsAppMessage(body);

          rnlLeadAllotmentDoneEmail({
            name,
            relationShip,
            referralName,
            project,
            destination: email,
          });
        } catch (error) {
          console.error('Error sending WhatsApp message for lead allotment:', error.message);
        }
      }
    }

    //Check if reward is already added, if added then return from here.
    let ifRewardAlreadyAddedQuery = await pool.request().input('allotmentId', allotmentId || '')
      .query(`
				SELECT
					is_reward_added, id
				FROM
					lead_allotments
				WHERE
					allotmentId = @allotmentId
				`);
    console.log(
      'ifRewardAlreadyAddedQuery: ',
      ifRewardAlreadyAddedQuery.recordset[0].is_reward_added
    );

    const isRewardAdded = ifRewardAlreadyAddedQuery?.recordset[0]?.is_reward_added || 0;
    // const leadAllotmentsRowId = ifRewardAlreadyAddedQuery?.recordset[0]?.id || 0;

    if (isRewardAdded) {
      console.log('REWARD IS ALREADY ADDED...');
      return res.status(200).json({
        success: true,
        message: 'Allotment Sync Successful.',
      });
    }

    // Add reward points logic-------------------------------------------------------------------------

    // check if allotment-status is "Agreement Done"
    if (status?.toLowerCase() === 'agreement done') {
      //* ------------------------> Agrrement Done pending whatsApp Message <------------------------- Commented temporarily
      // const agreementDoneWhatsAppMessage = await pool.request()
      // 	.input("farvisionUnitId", farvisionUnitId)
      // 	.query(`
      // 		SELECT
      // 		la.[id] AS LeadAllotmentID,
      // 		la.[rnl_lead_id],
      // 		la.unitNo,
      // 		la.wingName,
      // 		la.projectName,
      // 		la.farvisionBuId,
      // 		la.farvisionUnitId,
      // 		l.[id] AS LeadID,
      // 		l.[name] AS LeadName,
      // 		l.[mobile],
      // 		l.[email],
      // 		l.[referred_by],
      // 		l.[lead_name_asper_pan],
      // 		l.[leadRelationship],
      // 		c.[id] AS customerId,
      // 		c.[mobile] AS customerMobile,
      // 		c.[email] AS customerEmail
      // 	FROM
      // 		[lead_allotments] la
      // 	INNER JOIN
      // 		[leads] l
      // 	ON
      // 		la.[rnl_lead_id] = l.[id]
      // 	INNER JOIN
      // 		[customers] c
      // 	ON
      // 		l.[user_id] = c.[id]
      // 	WHERE
      // 		la.farvisionUnitId = @farvisionUnitId;

      // `);

      // const project = agreementDoneWhatsAppMessage?.recordset[0].projectName;
      // const wing = agreementDoneWhatsAppMessage?.recordset[0].wingName;
      // const unit = agreementDoneWhatsAppMessage?.recordset[0].unitNo;
      // const relationship = agreementDoneWhatsAppMessage?.recordset[0].leadRelationship;
      // const mobile = agreementDoneWhatsAppMessage?.recordset[0].customerMobile;
      // const email = agreementDoneWhatsAppMessage?.recordset[0].customerEmail;
      // const name = agreementDoneWhatsAppMessage?.recordset[0].referred_by;
      // const referral_name = agreementDoneWhatsAppMessage?.recordset[0].LeadName;
      // const buid = agreementDoneWhatsAppMessage?.recordset[0].farvisionBuId;
      // 	// const points = await getRewardAmountforAgreementDone(farvisionUnitId, buid);
      // 	let points = await calculateTotalSlabPointsIncludingDifference(rnl_user_id);
      // 	console.log('calculateTotalSlabPointsIncludingDifference points', points)
      // 			if(points && points > 0){
      // 				points = formatIndianNumber(points);
      // 				console.log('calculateTotalSlabPoints', points)
      // 				const pronoun = getPronoun(relationship)?.possessive;
      // 				console.log("Body---->", mobile, name, referral_name, project, wing, unit, points, relationship, pronoun)
      // 				const body = { mobile, name, referral_name, project, wing, unit, points, relationship, pronoun }
      // 				if (relationship !== 'Self') {
      // 					try {
      // 					rnlAgreementDoneWhatsAppMessage(body)
      // 					rnlAgreementDoneEmail({ destination: email, name, referral_name, project, wing, unit, points, relationship, pronoun })
      // 					console.log("message sent for rnlAgreementDoneWhatsAppMessage")
      // 					} catch (error) {
      // 						console.log("Error Ending Message to the Lead ")
      // 					}
      // 				}
      // 			}

      if (
        bookingId &&
        bookingId !== 0 &&
        bookingId !== '' &&
        bookingId !== 'null' &&
        lead_type == 'R&L'
      ) {
        // Function to check if agreement is done at farvision
        await verifyAgreementDoneFromFarvision(allotmentId);
      }
    }

    // Send final response
    return res.status(200).json({ success: true, message: 'Allotment Sync Successful.' });
  } catch (err) {
    console.error('Database operation failed:', err.message);
    return res.status(500).json({ success: false, message: 'Allotment Sync Failed.' });
  }
};

export const syncLeadStatus = async (req, res) => {
  try {
    const { salesAppLeadId, leadStatus } = req.body;
    console.log('req.body: ', req.body);
    console.log('syncLeadStatus controller called...');

    const pool = await connectToDatabase();

    // Get the rnl_lead_id and rnl_user_id from leads table
    let result = await pool.request().input('sales_app_lead_id', salesAppLeadId).query(`
					SELECT id AS rnl_lead_id, user_id AS rnl_user_id
					FROM leads
					WHERE sales_app_lead_id = @sales_app_lead_id
				`);
    console.log('result: ', result.recordset[0]);

    // Return if no lead matches in the RNL DB
    if (result.recordset.length === 0) {
      return res.status(404).json({ success: false, message: 'Lead not found' });
    }

    // Update the lead status in the Leads table
    if (leadStatus && leadStatus !== '') {
      let updateLeadsResult = await pool
        .request()
        .input('sales_app_lead_id', salesAppLeadId)
        .input('leadStatus', leadStatus).query(`
						UPDATE leads
						SET status = @leadStatus
						WHERE sales_app_lead_id = @sales_app_lead_id
					`);
      if (updateLeadsResult.rowsAffected[0] > 0) {
        console.log('Lead status updated successfully');
      }

      //------------------------------------------------->site visit done whatsApp Message ---------->

      if (leadStatus?.toLowerCase() === 'site visit done') {
        const getDataForWhatsAppMessage = await pool
          .request()
          .input('salesAppLeadId', salesAppLeadId).query(`
						SELECT 
							c.id AS customerId,
							c.mobile AS customerMobile,
							c.email AS customerEmail,
							l.id AS leadId,
							l.[name] as leadName,
							l.mobile AS leadMobile,
							l.location,
							l.referred_projects,
							l.[referred_by] as name,
							l.leadRelationship
						FROM 
							[customers] c
						INNER JOIN 
							[leads] l
						ON 
							l.user_id = c.id
						WHERE 
							l.sales_app_lead_id =@salesAppLeadId
						`);
        console.log('getDataForWhatsAppMessage', getDataForWhatsAppMessage.recordset[0]);
        const name = getDataForWhatsAppMessage?.recordset[0].name || 'Not Available';
        const relationship =
          getDataForWhatsAppMessage?.recordset[0].leadRelationship || 'Not Available';
        const leadName = getDataForWhatsAppMessage?.recordset[0].leadName || 'Not Available';
        const mobile = getDataForWhatsAppMessage?.recordset[0].customerMobile || 'Not Available';
        const email = getDataForWhatsAppMessage?.recordset[0].customerEmail || 'Not Available';
        const object = getPronoun(relationship)?.object || 'Not Available';
        const possesive = getPronoun(relationship)?.possessive || 'Not Available';
        const location = getDataForWhatsAppMessage?.recordset[0].location || 'Not Available';
        const project =
          getDataForWhatsAppMessage?.recordset[0].referred_projects || 'Not Available';

        //name, relationship, leadName, project, location , object, possesive, mobile
        const body = {
          name,
          relationship,
          leadName,
          project,
          location,
          object,
          possesive,
          mobile,
        };
        console.log('------------------>', body);
        if (relationship !== 'Self') {
          try {
            leadSiteVisitDoneWhatsAppMessage(body);

            leadSiteVisitDoneEmail({
              name,
              relationship,
              leadName,
              project,
              location,
              object,
              possesive,
              destination: email,
            });
            console.log('leadSiteVisitDoneWhatsAppMessage message sent Done');
          } catch (error) {
            console.error('error sending message leadSiteVisitDoneWhatsAppMessage:', error.message);
          }
        }
      }
    }

    return res.status(200).json({
      success: true,
      message: 'leadStatus sync successfull.',
    });
  } catch (error) {
    console.error('error: ', error.message);
    return res.status(500).json({
      success: false,
      message: 'leadStatus sync failed.',
    });
  }
};

export const syncLeadTokens = async (req, res) => {
  console.log('syncLeadTokens controller called...');
  const { salesAppLeadId, tokenId, tokenName, status } = req.body;
  console.log('req.body: ', req.body);

  if (!salesAppLeadId || !tokenId) {
    return res.status(400).json({
      success: false,
      message: 'salesAppLeadId and tokenId are required.',
    });
  }

  try {
    // Establish a database connection
    const pool = await connectToDatabase();

    // Get the rnl_lead_id and rnl_user_id from leads table
    let result = await pool.request().input('sales_app_lead_id', salesAppLeadId || '').query(`
				SELECT id AS rnl_lead_id, user_id AS rnl_user_id
				FROM leads
				WHERE sales_app_lead_id = @sales_app_lead_id
			`);
    console.log('result: ', result.recordset[0]);

    // Return if no lead matches in the RNL DB
    if (result.recordset.length === 0) {
      return res.status(404).json({ success: false, message: 'Lead not found' });
    }

    // Check if the token already exists in the lead_tokens table
    let checkResult = await pool
      .request()
      .input('sales_app_lead_id', salesAppLeadId)
      .input('token_id', tokenId).query(`
				SELECT COUNT(*) AS count
				FROM lead_tokens
				WHERE sales_app_lead_id = @sales_app_lead_id AND token_id = @token_id
				`);

    if (checkResult.recordset[0].count > 0) {
      console.log('TOKEN FOUND, UPDATING...');
      // Update existing record
      let updateResult = await pool
        .request()
        .input('sales_app_lead_id', salesAppLeadId)
        .input('token_id', tokenId)
        .input('token_name', tokenName || '')
        .input('token_status', status || '')
        .input(
          'date_modified',
          new Date(new Date().getTime() + 330 * 60000).toISOString().slice(0, 23).replace('T', ' ')
        ).query(`
					UPDATE lead_tokens
					SET token_name = @token_name, token_status = @token_status, date_modified = @date_modified
					WHERE sales_app_lead_id = @sales_app_lead_id AND token_id = @token_id
					`);

      if (updateResult.rowsAffected[0] == 0) {
        console.log('Error updating token status');
        throw new Error('Error updating token status');
      }

      // Send WhatsApp Message After Token Pending Here FOr Updating Status

      if (status?.toLowerCase() === 'pending' || status?.toLowerCase() === 'token pending') {
        // name, relationship, leadName, project, mobile
        const getDataForWhatsAppMessage = await pool
          .request()
          .input('salesAppLeadId', salesAppLeadId).query(`
						SELECT 
							leads.[id] AS LeadID,
							leads.[user_id],
							leads.[name] AS LeadName,
							leads.[mobile],
							leads.[referred_by],
							leads.[referred_projects],
							leads.[leadRelationship],
							customers.[id] AS CustomerID,
							customers.[name] AS CustomerName,
							customers.[mobile] AS CustomerMobile,
							customers.[email] AS CustomerEmail
						FROM 
							[leads]
						INNER JOIN 
							[customers] AS customers
						ON 
							leads.[user_id] = customers.[id]
						WHERE 
							leads.[sales_app_lead_id] = @salesAppLeadId
								`);

        const name = getDataForWhatsAppMessage.recordset[0].CustomerName;
        const mobile = getDataForWhatsAppMessage.recordset[0].CustomerMobile;
        const email = getDataForWhatsAppMessage.recordset[0].CustomerEmail;
        const leadName = getDataForWhatsAppMessage.recordset[0].LeadName;
        const project = getDataForWhatsAppMessage.recordset[0].referred_projects;
        const relationship = getDataForWhatsAppMessage.recordset[0].leadRelationship;

        const body = { name, relationship, leadName, project, mobile, email };
        // console.log('Body ----------->', body);
        if (relationship !== 'Self') {
          try {
            leadTokenAllotmentWhatsAppMessage(body);

            leadTokenAllotmentEmail({
              name,
              relationship,
              leadName,
              project,
              destination: email,
            });

            console.log('leadToken Allotment WhatsAppMessage message sent successefully ');
          } catch (error) {
            console.error(' error sending leadToken Allotment WhatsAppMessage:', error.message);
          }
        }
      }
    } else {
      console.log('TOKEN NOT FOUND, INSERTING...');
      // Insert new record
      let insertResult = await pool
        .request()
        .input('sales_app_lead_id', salesAppLeadId)
        .input('token_id', tokenId)
        .input('token_name', tokenName || '')
        .input('token_status', status || '').query(`
							INSERT INTO lead_tokens (sales_app_lead_id, token_id, token_name, token_status, date_created)
							VALUES (@sales_app_lead_id, @token_id, @token_name, @token_status, GETDATE())
							`);

      if (insertResult.rowsAffected[0] > 0) {
        console.log('Token inserted successfully');
      }

      if (status?.toLowerCase() === 'pending' || status?.toLowerCase() === 'token pending') {
        // name, relationship, leadName, project, mobile
        const getDataForWhatsAppMessage = await pool
          .request()
          .input('salesAppLeadId', salesAppLeadId).query(`
						SELECT 
							leads.[id] AS LeadID,
							leads.[user_id],
							leads.[name] AS LeadName,
							leads.[mobile],
							leads.[referred_by],
							leads.[referred_projects],
							leads.[leadRelationship],
							customers.[id] AS CustomerID,
							customers.[name] AS CustomerName,
							customers.[mobile] AS CustomerMobile,
							customers.[email] AS CustomerEmail
						FROM 
							[leads]
						INNER JOIN 
							[customers] AS customers
						ON 
							leads.[user_id] = customers.[id]
						WHERE 
							leads.[sales_app_lead_id] = @salesAppLeadId
								`);

        const name = getDataForWhatsAppMessage.recordset[0].CustomerName;
        const mobile = getDataForWhatsAppMessage.recordset[0].CustomerMobile;
        const email = getDataForWhatsAppMessage.recordset[0].CustomerEmail;
        const leadName = getDataForWhatsAppMessage.recordset[0].LeadName;
        const project = getDataForWhatsAppMessage.recordset[0].referred_projects;
        const relationship = getDataForWhatsAppMessage.recordset[0].leadRelationship;

        const body = { name, relationship, leadName, project, mobile, email };
        // console.log('Body ----------->', body);
        if (relationship !== 'Self') {
          try {
            leadTokenAllotmentWhatsAppMessage(body);

            leadTokenAllotmentEmail({
              name,
              relationship,
              leadName,
              project,
              destination: email,
            });

            console.log('leadToken Allotment WhatsAppMessage message sent successefully ');
          } catch (error) {
            console.error('Error sending leadToken Allotment WhatsAppMessag:', error.message);
          }
        }
      }
    }

    // Send final response
    return res.status(200).json({ success: true, message: 'Token Sync Successful.' });
  } catch (err) {
    console.error('Database operation failed:', err);
    return res.status(500).json({ success: false, error: 'Token Sync Failed.' });
  }
};

export const getAllProjectWingUnit = async (req, res) => {
  try {
    const pool = await connectToDatabase();
    const result = await pool.request().query(`
			SELECT DISTINCT 
				project, 
				BUId,
				wing, 
				unit_no
			FROM [customer_bookings_units]
			`);

    const rows = result.recordset;

    const projects = rows.reduce((acc, row) => {
      let project = acc.find((p) => p.project === row.project);

      if (!project) {
        project = {
          project: row.project,
          BUId: row.BUId,
          wings: [],
        };
        acc.push(project);
      }

      let wing = project.wings.find((w) => w.wing === row.wing);

      if (!wing) {
        wing = {
          wing: row.wing,
          units: [],
        };
        project.wings.push(wing);
      }

      wing.units.push(row.unit_no);

      return acc;
    }, []);

    res.status(200).json({ success: true, data: projects });
  } catch (error) {
    console.error('Error fetching projects, wings, and units:', error);
    res.status(500).json({ success: false, message: 'Internal Server Error' });
  }
};

export const addLeadFromSalesApp = async (req, res) => {
  try {
    const {
      referralName,
      email,
      mobileNo,
      userId,
      unitId,
      referredBy,
      projectName,
      apartmentPreference,
      locationPreference,
      budget,
      sales_app_lead_id,
      leadRelationship,
      sales_app_lead_display_id,
      leadPan,
      smId,
      smName,
      leadNameAsperPan,
      rmId,
    } = req.body;

    // Convert array to comma-separated string if needed
    const projectNameString = Array.isArray(projectName) ? projectName.join(', ') : projectName;
    const locationPreferenceString = Array.isArray(locationPreference)
      ? locationPreference.join(', ')
      : locationPreference;

    let leadAddUnitBonusPointCreditresponse = null;
    const pool = await connectToDatabase();
    const transaction = new sql.Transaction(pool);
    await transaction.begin();

    // Insert lead into the database
    const insertLead = await transaction
      .request()
      .input('name', sql.NVarChar, referralName)
      .input('email', sql.NVarChar, email)
      .input('mobile', sql.NVarChar, mobileNo)
      .input('projectId', sql.VarChar, projectNameString)
      .input('apartmentPreference', sql.NVarChar, apartmentPreference)
      .input('locationPreference', sql.NVarChar, locationPreferenceString)
      .input('budget', sql.VarChar, budget)
      .input('referredBy', sql.VarChar, referredBy)
      .input('userId', sql.Int, userId)
      .input('unitId', sql.Int, unitId)
      .input('rmId', sql.Int, rmId || null)
      .input('referred_projects', sql.VarChar, projectNameString)
      .input('sales_app_lead_id', sql.VarChar, sales_app_lead_id)
      .input('sales_app_lead_display_id', sql.VarChar, sales_app_lead_display_id)
      .input('leadRelationship', sql.VarChar, leadRelationship)
      .input('isKycDone', sql.Bit, 1)
      .input('lead_pan', sql.VarChar, leadPan)
      .input('lead_name_asper_pan', sql.VarChar, leadNameAsperPan)
      .input('sm_relationship_table_id', sql.VarChar, smId)
      .input('sm_name', sql.VarChar, smName)
      .query(
        `INSERT INTO [leads] 
					(name, email, mobile, project_id, unit_type, location, budget, referred_by, user_id, unit_id, status, rm_id, 
						referred_projects, sales_app_lead_id, sales_app_lead_display_id, leadRelationship, isKycDone, lead_pan, sm_relationship_table_id,
						sm_name, lead_name_asper_pan, type) 
					OUTPUT Inserted.id AS id
					VALUES (@name, @email, @mobile, @unitId, @apartmentPreference, @locationPreference, @budget, @referredBy, @userId, @unitId, 'Referral Sent', @rmId, 
						@referred_projects, @sales_app_lead_id, @sales_app_lead_display_id, @leadRelationship, @isKycDone, @lead_pan, @sm_relationship_table_id, 
						@sm_name, @lead_name_asper_pan, 'SALESAPP')`
      );

    if (insertLead.rowsAffected[0] === 1) {
      leadAddUnitBonusPointCreditresponse = await leadAddUnitBonusPointCredit(
        {
          customerId: userId,
          leadId: insertLead.recordset[0].id,
          leadRelationship,
        },
        transaction
      );
    }

    await transaction.commit();
    // Check if the insert was successful
    if (leadAddUnitBonusPointCreditresponse?.success) {
      return res.status(200).json({ success: true, message: 'Lead added successfully' });
    } else {
      return res.status(500).json({ success: false, message: 'Failed to add lead' });
    }
  } catch (error) {
    console.error('Error adding lead:', error);
    return res.status(500).json({ success: false, message: 'Internal Server Error' });
  }
};

const normalizeMobileNumber = (mobile) => {
  if (!mobile || mobile === '' || mobile === null) return null;

  // Remove everything except digits
  let cleanMobile = String(mobile).replace(/\D/g, '');

  // If exactly 10 digits → add India country code
  if (cleanMobile.length === 10) {
    return `91${cleanMobile}`;
  }

  // If already has country code (more than 11 digits) → pass as is
  if (cleanMobile.length > 11) {
    return cleanMobile;
  }

  // Fallback (invalid or too short)
  return null;
};

export const getCustomerDetailsByProjectWingUnit = async (req, res) => {
  const { project, wing, unit } = req.query;

  try {
    if (!project || !wing || !unit) {
      return res.status(400).json({
        success: false,
        message: 'Missing required query parameters: project, wing, or unit',
      });
    }

    const pool = await connectToDatabase();
    const result = await pool
      .request()
      .input('project', sql.NVarChar, project)
      .input('wing', sql.NVarChar, wing)
      .input('unit', sql.NVarChar, unit).query(`
        SELECT 
          c.name, 
          c.mobile, 
          c.id as rnl_customer_id, 
          c.email,
          cbu.fv_booking_id as rnl_fv_booking_id,
          cbu.unit_id as rnl_fv_unit_id,
          c.rm_display_name as rnl_rm_display_name,
          c.rm_id as rnl_rm_id,
          cbu.project as customer_project,
          cbu.wing as customer_wing
        FROM customer_bookings_units cbu
        INNER JOIN customers c ON cbu.customer_id = c.id
        WHERE cbu.project = @project AND cbu.wing = @wing AND cbu.unit_no = @unit
      `);

    if (result.recordset.length > 0) {
      const customer = result.recordset[0];
      let rnl_rm_id = customer.rnl_rm_id;

      // If rm_id is not found, get admin_user_id from admin_users_projects
      if (!rnl_rm_id) {
        const adminUserResult = await pool
          .request()
          .input('project', sql.NVarChar, customer.customer_project)
          .input('wing', sql.NVarChar, customer.customer_wing).query(`
            SELECT TOP 1 admin_user_id 
            FROM admin_users_projects 
            WHERE project_name = @project AND wing_name = @wing
          `);

        rnl_rm_id =
          adminUserResult.recordset.length > 0 ? adminUserResult.recordset[0].admin_user_id : null;
      }

      // Normalize mobile number
      const normalizedMobile = normalizeMobileNumber(customer.mobile);

      // Build the response object
      const responseData = [
        {
          name: customer.name,
          mobile: normalizedMobile,
          rnl_customer_id: customer.rnl_customer_id,
          email: customer.email,
          rnl_fv_booking_id: customer.rnl_fv_booking_id,
          rnl_fv_unit_id: customer.rnl_fv_unit_id,
          rnl_rm_display_name: customer.rnl_rm_display_name,
          rnl_rm_id: rnl_rm_id,
        },
      ];

      return res.status(200).json({ success: true, data: responseData });
    } else {
      return res.status(404).json({
        success: false,
        message: 'No customer details found for the specified project, wing, and unit',
      });
    }
  } catch (error) {
    console.error('Error fetching customer details:', error);
    return res.status(500).json({ success: false, message: 'Internal Server Error' });
  }
};

export const fosSyncLeadAllotment = async (req, res) => {
  console.log('fosSyncLeadAllotment controller called...');
  const { salesAppLeadId, allotmentStatus } = req.body;

  if (!salesAppLeadId) {
    return res.status(400).json({
      success: false,
      message: 'salesAppLeadId is required.',
    });
  }

  if (!allotmentStatus) {
    return res.status(400).json({
      success: false,
      message: 'allotmentStatus is required.',
    });
  }

  const pool = await connectToFosDatabase();
  console.log('FOS DB Connection Established...');

  try {
    // Fetch fos_lead_id and fos_sales_app_id
    const result = await pool.request().input('sales_app_lead_id', salesAppLeadId).query(`
        SELECT id AS fos_lead_id, fos_sales_app_id AS fos_sales_app_id
        FROM fos_leads
        WHERE sales_app_lead_id = @sales_app_lead_id
      `);

    if (result.recordset.length === 0) {
      return res.status(404).json({ message: 'FOS Lead not found' });
    }

    const fos_lead_id = result.recordset[0].fos_lead_id || 0;
    const fos_sales_app_id = result.recordset[0].fos_sales_app_id || 0;

    const {
      allotmentId,
      unitCost: { bsp, sdr, gst, total },
      status,
      unitNo,
      wingName,
      projectName,
      farvisionUnitId,
      projectId,
      farvisionBuId,
      bookingId,
    } = allotmentStatus;

    // Prevent duplicate Agreement Done for same unit
    const unitConflict = await pool.request().input('farvisionUnitId', farvisionUnitId || 0).query(`
        SELECT COUNT(*) AS count
        FROM fos_lead_allotments
        WHERE farvisionUnitId = @farvisionUnitId AND status = 'Agreement done'
      `);

    if (unitConflict.recordset[0].count > 0) {
      return res.status(409).json({
        message: 'This unit already exists with Agreement Done status',
        success: false,
      });
    }

    // Check if allotmentId already exists
    const existsCheck = await pool.request().input('allotmentId', allotmentId || '').query(`
        SELECT COUNT(*) AS count
        FROM fos_lead_allotments
        WHERE allotmentId = @allotmentId
      `);

    const sharedInputs = pool
      .request()
      .input('allotmentId', allotmentId || '')
      .input('bsp', bsp || 0)
      .input('sdr', sdr || 0)
      .input('gst', gst || 0)
      .input('total', total || 0)
      .input('status', status || '')
      .input('unitNo', unitNo || '')
      .input('wingName', wingName || '')
      .input('projectName', projectName || '')
      .input('farvisionUnitId', farvisionUnitId || 0)
      .input('fos_lead_id', fos_lead_id || 0)
      .input('fos_sales_app_id', fos_sales_app_id || 0)
      .input('sales_app_lead_id', salesAppLeadId || '')
      .input('sales_app_project_id', projectId || 0)
      .input('farvisionBuId', farvisionBuId || 0)
      .input('bookingId', bookingId || null);

    if (existsCheck.recordset[0].count > 0) {
      console.log('FOS ALLOTMENT FOUND, UPDATING...');
      await sharedInputs.input(
        'date_modified',
        new Date(new Date().getTime() + 330 * 60000).toISOString().slice(0, 23).replace('T', ' ')
      ).query(`
          UPDATE fos_lead_allotments
          SET bsp = @bsp, sdr = @sdr, gst = @gst, total = @total, status = @status,
              unitNo = @unitNo, wingName = @wingName, projectName = @projectName,
              farvisionUnitId = @farvisionUnitId, fos_lead_id = @fos_lead_id,
              fos_sales_app_id = @fos_sales_app_id, sales_app_lead_id = @sales_app_lead_id,
              date_modified = @date_modified, sales_app_project_id = @sales_app_project_id,
              farvisionBuId = @farvisionBuId, booking_id = @bookingId
          WHERE allotmentId = @allotmentId
        `);
    } else {
      console.log('FOS ALLOTMENT NOT FOUND, INSERTING...');
      await sharedInputs.query(`
        INSERT INTO fos_lead_allotments 
          (allotmentId, bsp, sdr, gst, total, status, unitNo, wingName,
          projectName, farvisionUnitId, fos_lead_id, fos_sales_app_id, sales_app_lead_id,
          sales_app_project_id, farvisionBuId, booking_id)
        VALUES 
          (@allotmentId, @bsp, @sdr, @gst, @total, @status, @unitNo, @wingName,
          @projectName, @farvisionUnitId, @fos_lead_id, @fos_sales_app_id, @sales_app_lead_id,
          @sales_app_project_id, @farvisionBuId, @bookingId)
      `);
    }

    // Check if reward is already added
    const rewardCheck = await pool.request().input('allotmentId', allotmentId).query(`
        SELECT is_reward_added
        FROM fos_lead_allotments
        WHERE allotmentId = @allotmentId
      `);

    const isRewardAdded = rewardCheck.recordset[0]?.is_reward_added;

    if (isRewardAdded) {
      console.log('FOS REWARD ALREADY ADDED.');
      return res.status(200).json({ success: true, message: 'Allotment sync successful.' });
    }

    return res.status(200).json({ success: true, message: 'FOS Allotment Sync Successful.' });
  } catch (err) {
    console.error('FOS Sync failed:', err.message);
    return res.status(500).json({ success: false, message: 'FOS Allotment Sync Failed.' });
  }
};
