import axios from 'axios';
import dotenv from 'dotenv';

dotenv.config();

export async function sendOTP(destination, otp) {
  // const message = `Your OTP for verification is ${otp} Regards, Team Vilas Javdekar Developers`;
  const message = `Knock knock, your OTP to unlock bigger delights is ${otp}%0AShare a referral, not your OTP!%0ARegards,%0ATeam Vilas Javdekar Developers`;
  const url = `http://sms.a2pservices.in/api/mt/SendSMS?user=${process.env.A2P_USER}&password=${process.env.A2P_PASSWORD}&senderid=${process.env.A2P_SENDERID}&channel=${process.env.A2P_CHANNEL}&DCS=0&flashsms=0&number=${destination}&text=${message}&route=${process.env.A2P_ROUTE}&PEId=${process.env.A2P_PEID}`;

  const maxRetries = 3; // Number of retry attempts
  const retryDelay = 1000; // Delay between retries in milliseconds

  const attemptSend = async (retriesRemaining) => {
    try {
      const response = await axios.get(url);
      console.log('SMS sent to:', destination);
      return { success: true, data: response.data };
    } catch (error) {
      if (retriesRemaining > 0) {
        console.warn(`Retrying SMS send, attempts left: ${retriesRemaining}`);
        await new Promise((resolve) => setTimeout(resolve, retryDelay)); // Delay before retry
        return attemptSend(retriesRemaining - 1);
      }
      console.error('SMS failed after retries:', error);
      return { success: false, error: error.message };
    }
  };

  // Start the attempt asynchronously
  attemptSend(maxRetries).catch((err) => console.error('Unexpected error:', err));
}
