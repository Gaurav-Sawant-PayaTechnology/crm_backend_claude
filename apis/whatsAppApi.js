import axios from 'axios';

export const sendWhatsAppMessage = async (urlEndPoint, body, retries = 3) => {
  // Condition for avoiding messages during testing
  if (process.env.NODE_ENV !== 'production' && process.env.NODE_ENV !== 'sandbox') {
    console.log('The sendWhatsAppMessage function is disabled in the current environment.');
    return { success: false, message: 'Function disabled in the current environment.' };
  }

  const secretKey = process.env.WHATSAPP_SECRET_KEY;
  const baseUrl = 'https://api.vjerp.com/api';
  // const baseUrl = 'http://localhost:6000/api';

  if (!secretKey) {
    throw new Error('WhatsApp secret key is not defined in environment variables.');
  }

  try {
    const response = await axios.post(`${baseUrl}${urlEndPoint}`, body, {
      headers: {
        'Content-Type': 'application/json',
        Authorization: `${secretKey}`,
      },
    });

    console.log('Response:', response.data.message);

    // Return success response
    return {
      success: true,
      message: 'WhatsApp message sent successfully.',
      data: response.data,
    };
  } catch (error) {
    console.error(`Error during attempt ${4 - retries}:`, error.response?.data || error.message);

    if (retries > 1) {
      console.log(`Retrying... Remaining attempts: ${retries - 1}`);
      await new Promise((resolve) => setTimeout(resolve, 1000)); // Optional delay before retry
      return sendWhatsAppMessage(urlEndPoint, body, retries - 1);
    }

    console.error('All retry attempts failed.');
  }
};

///Functions with End Points starts From Here---------------->>>

//Done Email
export const sendWhatsAppOtpToRnl = (body) => {
  return sendWhatsAppMessage('/sendWhatsAppOtpToRnl', body);
};

//done
export const rnltroubleLoggingQueryWhatsAppMessage = (body) => {
  return sendWhatsAppMessage('/rnltroubleLoggingQuery', body);
};

//done
export const rnlSignUpSuccessfulWhatsAppMessage = (body) => {
  return sendWhatsAppMessage('/rnlSignUpSuccessful', body);
};

//done
export const rnlsignUpcustomerApproveWhatsAppMessage = (body) => {
  return sendWhatsAppMessage('/rnlsignUpcustomerApprove', body);
};

//done
export const rnlProfilingFormSkipWhatsAppMessage = (body) => {
  return sendWhatsAppMessage('/rnlProfilingFormSkip', body);
};

//Done
export const rnlProfilingFormCompleteWhatsAppMessage = (body) => {
  return sendWhatsAppMessage('/rnlProfilingFormComplete', body);
};

//Done
export const rnlrmApproveWhatsAppMessage = (body) => {
  return sendWhatsAppMessage('/rnlrmApprove', body);
};

//Done
export const rnlRedeemPointsWhatsAppMessage = (body) => {
  return sendWhatsAppMessage('/rnlRedeemPoints', body);
};

//Done
export const rnlLeadAddWhatsAppMessage = (body) => {
  return sendWhatsAppMessage('/rnlLeadAdd', body);
};

// ---------------------------------------------------------------------------------->
export const rnlLeadAllotmentDoneWhatsAppMessage = (body) => {
  return sendWhatsAppMessage('/rnlLeadAllotmentDone', body);
};

export const rnlAgreementDoneWhatsAppMessage = (body) => {
  return sendWhatsAppMessage('/rnlAgreementDone', body);
};

export const rnlAgreementDonePointsCreditWhatsAppMessage = (body) => {
  return sendWhatsAppMessage('/rnlAgreementDonePointsCredit', body);
};

//Done
export const messageToLeadWhatsAppMessage = (body) => {
  return sendWhatsAppMessage('/messageToLead', body);
};

//Done
export const CustomerUnitBonusPointCreditdWhatsAppMessage = (body) => {
  return sendWhatsAppMessage('/CustomerUnitBonusPointCredit', body);
};

export const leadSiteVisitDoneWhatsAppMessage = (body) => {
  return sendWhatsAppMessage('/leadSiteVisitDone', body);
};

export const leadTokenAllotmentWhatsAppMessage = (body) => {
  return sendWhatsAppMessage('/leadTokenAllotment', body);
};

export const leadKycDoneMessageToRMWhatsAppMessage = (body) => {
  console.log('leadKycDoneMessageToRMWhatsAppMessage------------------------->', body);
  return sendWhatsAppMessage('/leadKycDoneMessageToRM', body);
};

export const earlyPaymentPointsCreditWhatsapp = (body) => {
  return sendWhatsAppMessage('/earlyPaymentRewardPointCreaditMessage', body);
};

// 2 days remaining reminder
export const slabExpiryReminderWhatsapp = (body) => {
  return sendWhatsAppMessage('/slabExpiryReminder', body);
};

// last day reminder
export const lastDayReminderWhatsapp = (body) => {
  return sendWhatsAppMessage('/lastDayReminder', body);
};

export const rewardAllocationSuccessWhatsapp = (body) => {
  return sendWhatsAppMessage('/rewardAllocationSuccess', body);
};

export const missedRewardNotificationWhatsapp = (body) => {
  return sendWhatsAppMessage('/missedRewardNotification', body);
};

export const redemptionConfirmationWhatsapp = (body) => {
  return sendWhatsAppMessage('/redemptionConfirmation', body);
};
