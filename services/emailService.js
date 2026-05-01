import dotenv from 'dotenv';
import nodemailer from 'nodemailer';
import axios from 'axios';
import { logGlobalEvent } from '../controllers/LogController/logController.js';

dotenv.config();

async function sendEmailMessage(payload) {
  if (process.env.NODE_ENV === 'development') {
    console.log('Email sending is disabled in developer mode.');
    return {
      success: true,
      message: 'Email sending is disabled in developer mode.',
    };
  }
  // console.log(
  //   'Send Email using brevo------------------------------------>'
  //   // , payload
  // );
  const BREVO_URL = process.env.BREVO_URL;
  const BREVO_API_KEY = process.env.BREVO_API_KEY;
  const SENDER_NAME = process.env.BREVO_SENDER_NAME;
  const SENDER_EMAIL = process.env.BREVO_SENDER_EMAIL;
  if (!BREVO_API_KEY) return { success: false, error: 'Email service not configured' };

  const res = await fetch(BREVO_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'api-key': BREVO_API_KEY },
    body: JSON.stringify({
      sender: { name: SENDER_NAME, email: SENDER_EMAIL },
      ...payload,
    }),
  });

  const data = await res.json().catch(() => ({}));
  if (res.ok) return { success: true, data };
  return { success: false, error: data };
}

const transporter = nodemailer.createTransport({
  host: process.env.SMTP_HOST,
  port: process.env.SMTP_PORT,
  secure: false,
  auth: {
    user: process.env.GMAIL_USER,
    pass: process.env.GMAIL_PASS,
  },
});

const maxRetries = 3;
const retryDelay = 1000;

const sendMailViaApi = async (mailOptions) => {
  try {
    const response = await axios.post(process.env.MAIL_API_URL, mailOptions, {
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${process.env.MAIL_API_KEY}`,
      },
    });
    console.log('Email sent via API to:', mailOptions.to);
    return { success: true, data: response.data };
  } catch (error) {
    console.error('Failed to send email via API:', error.message);
    return { success: false, error: error.message };
  }
};

const attemptSendViaApi = async (retriesRemaining, mailOptions) => {
  try {
    const response = await sendMailViaApi(mailOptions);
    if (response.success) {
      return response;
    }
    throw new Error(response.error);
  } catch (error) {
    if (retriesRemaining > 0) {
      console.warn(`Retrying API email send, attempts left: ${retriesRemaining}`);
      await new Promise((resolve) => setTimeout(resolve, retryDelay)); // Delay before retry
      return attemptSendViaApi(retriesRemaining - 1, mailOptions);
    }
    console.error('API email send failed after retries:', error.message);
    return { success: false, error: error.message };
  }
};

const attemptSend = async (retriesRemaining, mailOptions) => {
  // console.log('mailOptions', mailOptions)
  // If the environment is not production or sandbox, use API to send email
  if (process.env.NODE_ENV !== 'production' && process.env.NODE_ENV !== 'sandbox') {
    return true;
  }
  try {
    if (process.env.NODE_ENV === 'production' || process.env.NODE_ENV === 'sandbox') {
      const response = await transporter.sendMail(mailOptions);
      console.log('Email sent to:', mailOptions.to);
      return { success: true, data: response.response };
    }
  } catch (error) {
    if (retriesRemaining > 0) {
      console.warn(`Retrying email send, attempts left: ${retriesRemaining}`);
      await new Promise((resolve) => setTimeout(resolve, retryDelay)); // Delay before retry
      return attemptSend(retriesRemaining - 1);
    }
    console.error('SMS failed after retries:', error);
    return { success: false, error: error.message };
  }
};

export async function sendOTPEmail(to, otp) {
  const text = `Your OTP for verification is ${otp} Regards, Team Vilas Javdekar Developers`;
  const recipients = Array.isArray(to) ? to.join(',') : to;
  const subject = 'OTP for VJ ONE Parivaar login';

  const mailOptions = {
    from: '"VJ ONE Parivaar" <systems@javdekars.com>',
    to: recipients,
    subject,
    text,
  };

  attemptSend(maxRetries, mailOptions).catch((err) => console.error('Unexpected error:', err));
}

export async function sendKycEmail({ to, link, customer_name }) {
  console.log('to----------------->', to);

  const subject = `You’ve been recommended  by ${customer_name} to join our VJ One Parivar!`;
  const text = ` Fill out your details now and confirm your referral by clicking the link: ${link} Regards, Team Vilas Javdekar Developers`;

  const html = `
    <div style="font-family: Arial, sans-serif; line-height: 1.6; color: #333;">
      <p>Fill out your details now and confirm your referral by clicking the link below:</p>
      <p>
        <a href="${link}" style="color: #007BFF; text-decoration: none; font-weight: bold;">
          Confirm Your Referral
        </a>
        <a href="${link}" style="color: #007BFF; text-decoration: none; font-weight: bold;">
        ${link}
        </a>
      </p>
      <p>Regards,</p>
      <p><strong>Team Vilas Javdekar Developers</strong></p>
    </div>
  `;

  const recipients = Array.isArray(to) ? to.join(',') : to;

  const mailOptions = {
    from: '"VJ ONE Parivaar" <systems@javdekars.com>',
    to: recipients,
    subject,
    text, // Plain text for email clients that don't support HTML
    html, // HTML version of the email body
  };

  attemptSend(maxRetries, mailOptions).catch((err) => console.error('Unexpected error:', err));
}

export async function troubleLoginEmailSend({ name, destination }) {
  const subject = `✅ We’ve Received Your Query!`;
  const text = `Hi ${name},

Thanks for reaching out! We’ve received your query and our team is reviewing it. 🙌
We’ll get back to you as soon as possible. 😊

Regards,
Team Vilas Javdekar Developers`;

  const html = `
    <div style="font-family: Arial, sans-serif; line-height: 1.6; color: #333;">
      <p>Hi <strong>${name}</strong>,</p>
      <p>Thanks for reaching out! We’ve received your query and our team is reviewing it. 🙌</p>
      <p>We’ll get back to you as soon as possible. 😊</p>
      <p>Regards,</p>
      <p><strong>Team Vilas Javdekar Developers</strong></p>
    </div>
  `;

  const mailOptions = {
    from: '"Vilas Javdekar Developers" <support@javdekars.com>',
    to: destination,
    subject,
    text, // Plain text for email clients that don't support HTML
    html, // HTML version of the email body
  };

  attemptSend(maxRetries, mailOptions).catch((err) => console.error('Unexpected error:', err));
}

export async function rnlSignUpSuccessfulSendEmail({ destination, name }) {
  const subject = `Welcome to VJ ONE Parivaar, ${name}! 🎉`;
  const text = `Welcome to VJ ONE Parivaar, ${name}!

We're delighted you've chosen to begin your journey with us! Your sign-up has been successfully received, and our team is eagerly reviewing your details.

We'll be in touch very soon to help you take the next steps. Meanwhile, get ready to experience the joy of being part of the VJ Parivaar! ✨

Team VJ 💫`;

  const html = `
    <div style="font-family: Arial, sans-serif; line-height: 1.6; color: #333;">
      <p>Welcome to <strong>VJ ONE Parivaar</strong>, ${name}! 🎉</p>
      <p>We're delighted you've chosen to begin your journey with us! Your sign-up has been successfully received, and our team is eagerly reviewing your details.</p>
      <p>We'll be in touch very soon to help you take the next steps. Meanwhile, get ready to experience the joy of being part of the VJ Parivaar! ✨</p>
      <p><strong>Team VJ 💫</strong></p>
    </div>
  `;

  const mailOptions = {
    from: '"VJ ONE Parivaar" <support@javdekars.com>',
    to: destination,
    subject,
    text, // Plain text for email clients that don't support HTML
    html, // HTML version of the email body
  };

  attemptSend(maxRetries, mailOptions).catch((err) => console.error('Unexpected error:', err));
}

export async function rnlsignUpcustomerApproveEmail({ destination, name }) {
  const subject = `🎉 Welcome to ‘VJ ONE Parivaar’, ${name}!`;
  const text = `Welcome to ‘VJ ONE Parivaar’, ${name}!

Your details have been verified successfully.
A Relationship Manager (RM) will be assigned to you soon. 🌟
We’re thrilled to have you with us!

Team VJ 💫`;

  const html = `
    <div style="font-family: Arial, sans-serif; line-height: 1.6; color: #333;">
      <p>🎉 Welcome to ‘<strong>VJ ONE Parivaar</strong>’, ${name}!</p>
      <p>Your details have been verified successfully.</p>
      <p>A Relationship Manager (RM) will be assigned to you soon. 🌟</p>
      <p>We’re thrilled to have you with us!</p>
      <p><strong>Team VJ 💫</strong></p>
    </div>
  `;

  const mailOptions = {
    from: '"VJ ONE Parivaar" <support@javdekars.com>',
    to: destination,
    subject,
    text, // Plain text for email clients that don't support HTML
    html, // HTML version of the email body
  };

  attemptSend(maxRetries, mailOptions).catch((err) => console.error('Unexpected error:', err));
}

export async function rnlProfilingFormSkipEmail({ name, destination, points, sections }) {
  const subject = `Hey ${name}! Your Profile is Taking Shape! ✨`;
  const text = `Hey ${name}!

We noticed you're almost there with your profile - just ${sections} quick sections remaining! Each detail you share helps us serve you better.

Here's something exciting: Complete these sections and earn ${points} additional bonus points! 🎯

Quick-finish your profile here: https://vjoneparivaar.com/questionnaire

Let's make your VJ ONE experience even more rewarding! 🌟

Team VJ 💫`;

  const html = `
    <div style="font-family: Arial, sans-serif; line-height: 1.6; color: #333;">
      <p>Hey <strong>${name}</strong>! Your Profile is Taking Shape! ✨</p>
      <p>We noticed you're almost there with your profile - just <strong>${sections}</strong> quick sections remaining! Each detail you share helps us serve you better.</p>
      <p>Here's something exciting: Complete these sections and earn <strong>${points}</strong> additional bonus points! 🎯</p>
      <p>
        <a href="https://vjoneparivaar.com/questionnaire" style="color: #007BFF; text-decoration: none; font-weight: bold;">
          Quick-finish your profile here
        </a>
      </p>
      <p>Let's make your VJ ONE experience even more rewarding! 🌟</p>
      <p><strong>Team VJ 💫</strong></p>
    </div>
  `;

  const mailOptions = {
    from: '"VJ ONE Parivaar" <support@javdekars.com>',
    to: destination,
    subject,
    text, // Plain text for email clients that don't support HTML
    html, // HTML version of the email body
  };

  attemptSend(maxRetries, mailOptions).catch((err) => console.error('Unexpected error:', err));
}

export async function rnlProfilingFormCompleteEmail({ name, destination, points }) {
  const subject = `🎉 Fantastic Achievement, ${name}!`;
  const text = `🎉 Fantastic Achievement, ${name}!

Thank you for completing your profile! As promised, we've added ${points} additional points to your eWallet. Your trust means the world to us! ✨

Enjoy your reward points, and keep recommending VJ to get even more delights!

Stay connected with us! 🌟

Team VJ 💫`;

  const html = `
    <div style="font-family: Arial, sans-serif; line-height: 1.6; color: #333;">
      <p>🎉 Fantastic Achievement, <strong>${name}</strong>!</p>
      <p>Thank you for completing your profile! As promised, we've added <strong>${points}</strong> additional points to your eWallet. Your trust means the world to us! ✨</p>
      <p>Enjoy your reward points, and keep recommending VJ to get even more delights!</p>
      <p>Stay connected with us! 🌟</p>
      <p><strong>Team VJ 💫</strong></p>
    </div>
  `;

  const mailOptions = {
    from: '"VJ ONE Parivaar" <support@javdekars.com>',
    to: destination,
    subject,
    text, // Plain text for email clients that don't support HTML
    html, // HTML version of the email body
  };

  attemptSend(maxRetries, mailOptions).catch((err) => console.error('Unexpected error:', err));
}

export async function rnlrmApproveEmail({ rmName, name, destination, points }) {
  const subject = `Woohoo 🎉, ${name} you are Approved!`;
  const text = `Woohoo 🎉, ${name} you are Approved!

Your RM is ${rmName}, and ${points} points have been credited to your eWallet. You can redeem those points now! 🌟

You can start referring and earn more reward points 💼`;

  const html = `
    <div style="font-family: Arial, sans-serif; line-height: 1.6; color: #333;">
      <p>Woohoo 🎉, <strong>${name}</strong> you are Approved!</p>
      <p>Your RM is <strong>${rmName}</strong>, and <strong>${points}</strong> points have been credited to your eWallet. You can redeem those points now! 🌟</p>
      <p>You can start referring and earn more reward points 💼</p>
      <p><strong>Team VJ 💫</strong></p>
    </div>
  `;

  const mailOptions = {
    from: '"VJ ONE Parivaar" <support@javdekars.com>',
    to: destination,
    subject,
    text, // Plain text for email clients that don't support HTML
    html, // HTML version of the email body
  };

  attemptSend(maxRetries, mailOptions).catch((err) => console.error('Unexpected error:', err));
}

export async function rnlLeadAddEmail({
  name,
  destination,
  referralName,
  referralMobileNumber,
  referralEmail,
  relationShip,
}) {
  const subject = `Thank you for your recommendation, ${name}! 🎉`;
  const text = `Thank you for your recommendation, ${name}! 🎉

We're excited to connect with your friend! Here's are the details of your ${relationShip}:

Name: ${referralName}
Mobile: ${referralMobileNumber}
Email: ${referralEmail}

Your trust in recommending us means everything - we'll make sure your friend's journey is just as special as yours! 🏠

Keep sharing the VJ experience with your loved ones! 💫

Team VJ 💫`;

  const html = `
    <div style="font-family: Arial, sans-serif; line-height: 1.6; color: #333;">
      <p>Thank you for your recommendation, <strong>${name}</strong>! 🎉</p>
      <p>We're excited to connect with your friend! Here are the details of your <strong>${relationShip}</strong>:</p>
      <ul>
        <li><strong>Name:</strong> ${referralName}</li>
        <li><strong>Mobile:</strong> ${referralMobileNumber}</li>
        <li><strong>Email:</strong> ${referralEmail}</li>
      </ul>
      <p>Your trust in recommending us means everything - we'll make sure your friend's journey is just as special as yours! 🏠</p>
      <p>Keep sharing the VJ experience with your loved ones! 💫</p>
      <p><strong>Team VJ 💫</strong></p>
    </div>
  `;

  const mailOptions = {
    from: '"VJ ONE Parivaar" <support@javdekars.com>',
    to: destination,
    subject,
    text, // Plain text for email clients that don't support HTML
    html, // HTML version of the email body
  };

  attemptSend(maxRetries, mailOptions).catch((err) => console.error('Unexpected error:', err));
}

export async function leadSiteVisitDoneEmail({
  name,
  relationship,
  leadName,
  project,
  location,
  object,
  possesive,
  destination,
}) {
  const subject = `Wonderful News, ${name}! 🌟`;
  const text = `Wonderful News, ${name}! 🌟

Your ${relationship} ${leadName} just visited our ${project} project at ${location}! Thank you for helping ${object} take this exciting step towards ${possesive} dream home.

Your trust in recommending VJ to your loved ones makes our Parivaar grow stronger. We'll ensure your friend receives the same care and attention that you've experienced with us. 🏠

We value your words!

Team VJ 💫`;

  const html = `
    <div style="font-family: Arial, sans-serif; line-height: 1.6; color: #333;">
      <p>Wonderful News, <strong>${name}</strong>! 🌟</p>
      <p>Your <strong>${relationship}</strong> <strong>${leadName}</strong> just visited our <strong>${project}</strong> project at <strong>${location}</strong>!</p>
      <p>Thank you for helping ${object} take this exciting step towards ${possesive} dream home.</p>
      <p>Your trust in recommending VJ to your loved ones makes our Parivaar grow stronger. We'll ensure your friend receives the same care and attention that you've experienced with us. 🏠</p>
      <p>We value your words!</p>
      <p><strong>Team VJ 💫</strong></p>
    </div>
  `;

  const mailOptions = {
    from: '"VJ ONE Parivaar" <support@javdekars.com>',
    to: destination,
    subject,
    text, // Plain text for email clients that don't support HTML
    html, // HTML version of the email body
  };

  attemptSend(maxRetries, mailOptions).catch((err) => console.error('Unexpected error:', err));
}

export async function leadTokenAllotmentEmail({
  name,
  relationship,
  leadName,
  project,
  destination,
}) {
  const subject = `Amazing News, ${name}! 🎊`;
  const text = `Amazing News, ${name}! 🎊

Guess what? Your ${relationship} ${leadName} has taken a token for ${project}! They're one step closer to becoming a part of our VJ Parivaar.

Thank you for trusting us with ${leadName}'s home buying journey. It's heartwarming to see the VJ Parivaar grow through wonderful members like you! 🏠

Your recommendation is working!

Team VJ 💫`;

  const html = `
    <div style="font-family: Arial, sans-serif; line-height: 1.6; color: #333;">
      <p>Amazing News, <strong>${name}</strong>! 🎊</p>
      <p>Guess what? Your <strong>${relationship}</strong> <strong>${leadName}</strong> has taken a token for <strong>${project}</strong>! They're one step closer to becoming a part of our VJ Parivaar.</p>
      <p>Thank you for trusting us with <strong>${leadName}</strong>'s home buying journey. It's heartwarming to see the VJ Parivaar grow through wonderful members like you! 🏠</p>
      <p>Your recommendation is working!</p>
      <p><strong>Team VJ 💫</strong></p>
    </div>
  `;

  const mailOptions = {
    from: '"VJ ONE Parivaar" <support@javdekars.com>',
    to: destination,
    subject,
    text, // Plain text for email clients that don't support HTML
    html, // HTML version of the email body
  };

  attemptSend(maxRetries, mailOptions).catch((err) => console.error('Unexpected error:', err));
}

export async function rnlLeadAllotmentDoneEmail({
  name,
  relationShip,
  referralName,
  project,
  destination,
  leadId,
}) {
  const startTime = Date.now();
  const subject = `Hey ${name}, here is an exciting update! 🌟`;
  const text = `Hey ${name}, here is an exciting update! 🌟

Your ${relationShip} ${referralName} is just one step away from their dream home at ${project}!

Why not give them a quick call to share your VJ experience? Your encouraging words could help them take this beautiful final step towards joining the VJ Parivaar! ✨

Your recommendation is our reward!

Team VJ 💫`;

  const html = `
    <div style="font-family: Arial, sans-serif; line-height: 1.6; color: #333;">
      <p>Hey <strong>${name}</strong>, here is an exciting update! 🌟</p>
      <p>Your <strong>${relationShip}</strong> <strong>${referralName}</strong> is just one step away from their dream home at <strong>${project}</strong>!</p>
      <p>Why not give them a quick call to share your VJ experience? Your encouraging words could help them take this beautiful final step towards joining the VJ Parivaar! ✨</p>
      <p>Your recommendation is our reward!</p>
      <p><strong>Team VJ 💫</strong></p>
    </div>
  `;

  const mailOptions = {
    from: '"VJ ONE Parivaar" <support@javdekars.com>',
    to: destination,
    subject,
    text, // Plain text for email clients that don't support HTML
    html, // HTML version of the email body
  };

  try {
    const info = await transporter.sendMail(mailOptions);
    console.log('✅ Lead allotment email sent:', info.response);

    // ✅ Log success
    const loggerSuccessBody = {
      application: 'emailService',
      environment: process.env.NODE_ENV || 'development',
      correlation_id: null,
      event_type: 'EMAIL_NOTIFICATION',
      entity_type: 'leads',
      entity_id: leadId || null,
      action: 'SEND_EMAIL',
      request_data: JSON.stringify(mailOptions),
      response_data: JSON.stringify(info),
      status_code: 200,
      duration_ms: Date.now() - startTime,
      remarks: 'Lead allotment email sent successfully',
      severity: 'INFO',
      changed_by: 'system',
    };
    await logGlobalEvent(loggerSuccessBody);
  } catch (error) {
    console.error('❌ Failed to send lead allotment email:', error.message);

    // ❌ Log failure
    const loggerFailedBody = {
      application: 'emailService',
      environment: process.env.NODE_ENV || 'development',
      correlation_id: null,
      event_type: 'EMAIL_NOTIFICATION',
      entity_type: 'leads',
      entity_id: leadId || null,
      action: 'SEND_EMAIL',
      request_data: JSON.stringify(mailOptions),
      response_data: JSON.stringify({ status: 'failed' }),
      status_code: 500,
      duration_ms: Date.now() - startTime,
      error_message: error.message,
      remarks: 'Lead allotment email failed',
      severity: 'ERROR',
      changed_by: 'system',
    };
    await logGlobalEvent(loggerFailedBody);
  }

  attemptSend(maxRetries, mailOptions).catch((err) => console.error('Unexpected error:', err));
}

export async function rnlAgreementDoneEmail({
  destination,
  name,
  referral_name,
  project,
  wing,
  unit,
  points,
  relationship,
  pronoun,
}) {
  const subject = `Wonderful news, ${name}!`;
  const text = `Wonderful news, ${name}!

Your ${relationship} ${referral_name} has taken the final step in ${pronoun} home buying journey with VJ! ${pronoun} agreement is registered and ${referral_name}’s future address is:

Project: ${project}
Wing: ${wing}
Unit: ${unit}

This special milestone calls for a double celebration - their new home and your successful recommendation!

We've added ${points} points to your eWallet to celebrate this special moment. ✨

It's heartwarming to see our Parivaar grow with like-minded families. Thank you for your recommendation!

Team VJ 💫`;

  const html = `
    <div style="font-family: Arial, sans-serif; line-height: 1.6; color: #333;">
      <p>Wonderful news, <strong>${name}</strong>!</p>
      <p>Your <strong>${relationship}</strong> <strong>${referral_name}</strong> has taken the final step in ${pronoun} home buying journey with VJ! ${pronoun} agreement is registered and ${referral_name}’s future address is:</p>
      <ul>
        <li><strong>Project:</strong> ${project}</li>
        <li><strong>Wing:</strong> ${wing}</li>
        <li><strong>Unit:</strong> ${unit}</li>
      </ul>
      <p>This special milestone calls for a double celebration - their new home and your successful recommendation!</p>
      <p>We've added <strong>${points}</strong> points to your eWallet to celebrate this special moment. ✨</p>
      <p>It's heartwarming to see our Parivaar grow with like-minded families. Thank you for your recommendation!</p>
      <p><strong>Team VJ 💫</strong></p>
    </div>
  `;

  const mailOptions = {
    from: '"VJ ONE Parivaar" <support@javdekars.com>',
    to: destination,
    subject,
    text, // Plain text for email clients that don't support HTML
    html, // HTML version of the email body
  };

  attemptSend(maxRetries, mailOptions).catch((err) => console.error('Unexpected error:', err));
}

export async function rnlAgreementDonePointsCreditEmail({
  name,
  destination,
  points,
  referral_name,
}) {
  const subject = `Thank you ${name} for growing our VJ Parivaar! 🙏`;
  const text = `Thank you ${name} for growing our VJ Parivaar! 🙏

Your trust in recommending us to ${referral_name} has helped another family find their dream home with us. We're truly grateful for this beautiful gesture!

We're excited to share that you have ${points} points in your VJ ONE Parivaar eWallet, ready to be redeemed! ✨

Ready to redeem your rewards? Just head to the 'eWallet' section in your VJ ONE Parivaar app and follow the simple steps to redeem.

Your support means the world to us!

Team VJ 💫`;

  const html = `
    <div style="font-family: Arial, sans-serif; line-height: 1.6; color: #333;">
      <p>Thank you <strong>${name}</strong> for growing our VJ Parivaar! 🙏</p>
      <p>Your trust in recommending us to <strong>${referral_name}</strong> has helped another family find their dream home with us. We're truly grateful for this beautiful gesture!</p>
      <p>We're excited to share that you have <strong>${points}</strong> points in your VJ ONE Parivaar eWallet, ready to be redeemed! ✨</p>
      <p>Ready to redeem your rewards? Just head to the 'eWallet' section in your VJ ONE Parivaar app and follow the simple steps to redeem.</p>
      <p>Your support means the world to us!</p>
      <p><strong>Team VJ 💫</strong></p>
    </div>
  `;

  const mailOptions = {
    from: '"VJ ONE Parivaar" <support@javdekars.com>',
    to: destination,
    subject,
    text, // Plain text for email clients that don't support HTML
    html, // HTML version of the email body
  };

  attemptSend(maxRetries, mailOptions).catch((err) => console.error('Unexpected error:', err));
}

export async function sendResetPasswordEmail({ destination, name, resetLink }) {
  const subject = `Reset Your Password for VJ ONE Parivaar`;
  const text = `Hi ${name},

We received a request to reset your password. Please click the link below to choose a new password:
${resetLink}

If you did not request this, please ignore this email.

Regards,
Team Vilas Javdekar Developers`;

  const html = `
    <div style="font-family: Arial, sans-serif; line-height: 1.6; color: #333;">
      <p>Hi <strong>${name}</strong>,</p>
      <p>We received a request to reset your password. Please click the button below to choose a new one:</p>
      <p>
        <a href="${resetLink}" style="background-color: #007BFF; color: white; padding: 10px 15px; text-decoration: none; border-radius: 5px;">
          Reset Password
        </a>
      </p>
      <p>If the button doesn't work, paste this link in your browser:</p>
      <p><a href="${resetLink}">${resetLink}</a></p>
      <p>If you did not request this, please ignore this email.</p>
      <p><strong>Team Vilas Javdekar Developers</strong></p>
    </div>
  `;

  const mailOptions = {
    from: '"VJ ONE Parivaar" <support@javdekars.com>',
    to: destination,
    subject,
    text,
    html,
  };
  try {
    const info = await transporter.sendMail(mailOptions);
    // console.log('✅ Email sent:', info.response);
  } catch (error) {
    console.error('❌ Email failed to send:', error);
  }
  // console.log('Sending reset password email to:', destination);
  // console.log('Reset Link:', resetLink);

  await attemptSend(maxRetries, mailOptions).catch((err) =>
    console.error('Unexpected error while sending reset password email:', err)
  );
}

export async function earlyPaymentPointsCreditEmail({
  destination,
  name,
  projectName,
  amount,
  custId,
  paymentDate,
}) {
  const startTime = Date.now();
  const subject = `Congratulations! Reward Points Credited to Your VJOP Wallet`;

  const text = `Dear ${name},

We are pleased to inform you that ${amount} reward points have been credited to
your VJ ONE Parivaar Wallet for your payment on ${paymentDate} for ${projectName}.

You can log in to the VJ ONE Parivaar Web Portal on www.vjoneparivaar.com to
view your updated wallet balance.

Thank you for your timely payment and for being a valued part of VJOP.

— VJ ONE Parivaar Team
`;

  const html = `
  <div style="font-family: Arial, sans-serif; line-height: 1.6; max-width: 600px; margin: auto;">

    <p style="font-size: 15px;">Dear <strong>${name}</strong>,</p>

    <p style="font-size: 15px;">
      We are pleased to inform you that <strong>${amount}</strong> reward points have been credited to
      your <strong>VJ ONE Parivaar Wallet</strong> for your payment on <strong>${paymentDate}</strong> 
      for <strong>${projectName}</strong>.
    </p>

    <p style="font-size: 15px;">
      You can log in to the VJ ONE Parivaar Web Portal on 
      <a href="https://www.vjoneparivaar.com" target="_blank" style="color: #007bff; text-decoration: none;">
        www.vjoneparivaar.com
      </a> 
      to view your updated wallet balance.
    </p>

    <p style="font-size: 15px;">
      Thank you for your timely payment and for being a valued part of VJOP.
    </p>

    <p style="margin-top: 20px; font-weight: bold;">— VJ ONE Parivaar Team</p>
  </div>
`;

  // const mailOptions = {
  //   from: '"VJ ONE Parivaar" <support@javdekars.com>',
  //   to: destination,
  //   subject,
  //   text,
  //   html,
  // };
  const brevoOptions = {
    to: [
      {
        email: destination,
        name,
      },
    ],
    subject,
    textContent: text,
    htmlContent: html,
  };

  try {
    // const info = await transporter.sendMail(mailOptions);
    const response = await sendEmailMessage(brevoOptions);
    console.log('✅ Early payment email sent:', response);

    // log success

    const loggerSuccessBody = {
      application: 'emailService',
      environment: process.env.NODE_ENV || 'development',
      correlation_id: null,
      event_type: 'EMAIL_NOTIFICATION',
      entity_type: 'customers',
      entity_id: custId,
      action: 'SEND_EMAIL',
      request_data: JSON.stringify(brevoOptions),
      response_data: JSON.stringify(response),
      status_code: 200,
      duration_ms: Date.now() - startTime,
      remarks: 'Early Payment Bonu credit email sent successfully',
      severity: 'INFO',
      changed_by: 'system',
    };
    await logGlobalEvent(loggerSuccessBody);
  } catch (error) {
    console.error('❌ Failed to send early payment email:', error);

    // log Failed

    const loggeFailedBody = {
      application: 'emailService',
      environment: process.env.NODE_ENV || 'development',
      correlation_id: null,
      event_type: 'EMAIL_NOTIFICATION',
      entity_type: 'customers',
      entity_id: custId,
      action: 'SEND_EMAIL',
      request_data: JSON.stringify(brevoOptions),
      // response_data: JSON.stringify(info) || null,
      status_code: 500,
      duration_ms: Date.now() - startTime,
      error_message: error.message,
      remarks: 'Early Payment Bonus email failed',
      severity: 'ERROR',
      changed_by: 'system',
    };
    await logGlobalEvent(loggeFailedBody);
  }
}

export async function twoDaysBeforeInvoiceReminderEmail({
  destination,
  name,
  invoiceNo,
  projectName,
  unitNo,
  amount,
  custId,
  endDate,
}) {
  const startTime = Date.now();
  const formattedDate = new Date(endDate).toLocaleDateString('en-IN', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });

  const subject = `Don’t Miss Your Reward Points – Pay Before ${formattedDate}`;

  const text = `Hello ${name},

Make your payment for ${projectName} before ${formattedDate} and earn ${amount} 
reward points in your VJOP e-Wallet.

The earlier you pay, the more you gain!

— VJ ONE Parivaar Team
`;

  const html = `
  <div style="font-family: Arial, sans-serif; line-height: 1.6; max-width: 600px; margin: auto;">
    <p style="font-size: 15px;">Hello <strong>${name}</strong>,</p>

    <p style="font-size: 15px;">
      Make your payment for <strong>${projectName}</strong> before 
      <strong>${formattedDate}</strong> and earn <strong>${amount}</strong> 
      reward points in your VJOP e-Wallet.
    </p>

    <p style="font-size: 15px; font-weight: bold;">
      The earlier you pay, the more you gain!
    </p>

    <p style="margin-top: 20px; font-weight: bold;">— VJ ONE Parivaar Team</p>
  </div>
`;

  // const mailOptions = {
  //   from: '"VJ ONE Parivaar" <support@javdekars.com>',
  //   to: destination,
  //   subject,
  //   text,
  //   html,
  // };
  const brevoOptions = {
    to: [
      {
        email: destination,
        name,
      },
    ],
    subject,
    textContent: text,
    htmlContent: html,
  };

  try {
    // const info = await transporter.sendMail(mailOptions);
    const response = await sendEmailMessage(brevoOptions);
    console.log('✅ 2-days-before invoice reminder email sent:', response);

    const loggerSuccessBody = {
      application: 'emailService',
      environment: process.env.NODE_ENV || 'development',
      correlation_id: null,
      event_type: 'EMAIL_NOTIFICATION',
      entity_type: 'customers',
      entity_id: custId,
      action: 'SEND_EMAIL',
      request_data: JSON.stringify(brevoOptions),
      response_data: JSON.stringify(response),
      status_code: 200,
      duration_ms: Date.now() - startTime,
      remarks: '2-days-before invoice reminder email sent successfully',
      severity: 'INFO',
      changed_by: 'system',
    };
    await logGlobalEvent(loggerSuccessBody);
  } catch (error) {
    console.error('❌ Failed to send 2-days-before invoice reminder email:', error);

    const loggerFailedBody = {
      application: 'emailService',
      environment: process.env.NODE_ENV || 'development',
      correlation_id: null,
      event_type: 'EMAIL_NOTIFICATION',
      entity_type: 'customers',
      entity_id: custId,
      action: 'SEND_EMAIL',
      request_data: JSON.stringify(brevoOptions),
      response_data: null,
      status_code: 500,
      duration_ms: Date.now() - startTime,
      error_message: error.message,
      remarks: '2-days-before invoice reminder email failed',
      severity: 'ERROR',
      changed_by: 'system',
    };
    await logGlobalEvent(loggerFailedBody);
  }
}

export async function dueDateInvoiceReminderEmail({
  destination,
  name,
  invoiceNo,
  projectName,
  unitNo,
  amount,
  custId,
  endDate,
}) {
  const startTime = Date.now();
  const formattedDate = new Date(endDate).toLocaleDateString('en-IN', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });

  const subject = `You Have Earned ${amount} Reward Points`;

  const text = `Hello ${name},

Today is the last day to get ${amount} reward points credited to your VJOP e-Wallet for your timely payment.

You can log in anytime to check your updated wallet balance.

Thank you for making timely payments.

— VJ ONE Parivaar Team
`;

  const html = `
  <div style="font-family: Arial, sans-serif; line-height: 1.6; color: #333; max-width: 600px; margin: auto;">
    <p style="font-size: 15px;">Hello <strong>${name}</strong>,</p>

    <p style="font-size: 15px;">
      Today is the last day to get <strong>${amount}</strong> reward points credited to your 
      VJOP e-Wallet for your timely payment.
    </p>

    <p style="font-size: 15px;">
      You can log in anytime to check your updated wallet balance.
    </p>

    <p style="font-size: 15px; font-weight: bold;">
      Thank you for making timely payments.
    </p>

    <p style="margin-top: 20px; font-weight: bold;">— VJ ONE Parivaar Team</p>
  </div>
`;

  // const mailOptions = {
  //   from: '"VJ ONE Parivaar" <support@javdekars.com>',
  //   to: destination,
  //   subject,
  //   text,
  //   html,
  // };
  const brevoOptions = {
    to: [
      {
        email: destination,
        name,
      },
    ],
    subject,
    textContent: text,
    htmlContent: html,
  };

  try {
    // const info = await transporter.sendMail(mailOptions);
    const response = await sendEmailMessage(brevoOptions);
    console.log('✅ Due-date invoice reminder email sent:', response);

    const loggerSuccessBody = {
      application: 'emailService',
      environment: process.env.NODE_ENV || 'development',
      correlation_id: null,
      event_type: 'EMAIL_NOTIFICATION',
      entity_type: 'customers',
      entity_id: custId,
      action: 'SEND_EMAIL',
      request_data: JSON.stringify(brevoOptions),
      response_data: JSON.stringify(response),
      status_code: 200,
      duration_ms: Date.now() - startTime,
      remarks: 'Due-date invoice reminder email sent successfully',
      severity: 'INFO',
      changed_by: 'system',
    };
    await logGlobalEvent(loggerSuccessBody);
  } catch (error) {
    console.error('❌ Failed to send due-date invoice reminder email:', error);

    const loggerFailedBody = {
      application: 'emailService',
      environment: process.env.NODE_ENV || 'development',
      correlation_id: null,
      event_type: 'EMAIL_NOTIFICATION',
      entity_type: 'customers',
      entity_id: custId,
      action: 'SEND_EMAIL',
      request_data: JSON.stringify(brevoOptions),
      response_data: null,
      status_code: 500,
      duration_ms: Date.now() - startTime,
      error_message: error.message,
      remarks: 'Due-date invoice reminder email failed',
      severity: 'ERROR',
      changed_by: 'system',
    };
    await logGlobalEvent(loggerFailedBody);
  }
}

export async function rewardRedemptionEmail({ destination, name, points, walletBalance, custId }) {
  const startTime = Date.now();
  const subject = `Reward Redemption Successful`;

  const text = `Hello ${name},

Your redemption of ${points} reward points has been completed successfully.
Your updated wallet balance is ${walletBalance}.

We look forward to serving you again.

— VJ ONE Parivaar Team
`;

  const html = `
    <div style="font-family: Arial, sans-serif; line-height: 1.6; max-width: 600px; margin: auto;">

      <p style="font-size: 15px;">Hello <strong>${name}</strong>,</p>

      <p style="font-size: 15px;">
        Your redemption of <strong>${points}</strong> reward points has been completed successfully.
      </p>

      <p style="font-size: 15px;">
        Your updated wallet balance is <strong>${walletBalance}</strong>.
      </p>

      <p style="font-size: 15px;">
        We look forward to serving you again.
      </p>

      <p style="margin-top: 20px; font-weight: bold;">— VJ ONE Parivaar Team</p>
    </div>
  `;

  // const mailOptions = {
  //   from: '"VJ ONE Parivaar" <support@javdekars.com>',
  //   to: destination,
  //   subject,
  //   text,
  //   html,
  // };
  const brevoOptions = {
    to: [
      {
        email: destination,
        name,
      },
    ],
    subject,
    textContent: text,
    htmlContent: html,
  };

  try {
    // const info = await transporter.sendMail(mailOptions);
    const response = await sendEmailMessage(brevoOptions);
    console.log('✅ Reward redemption email sent:', response);

    // log success
    const loggerSuccessBody = {
      application: 'emailService',
      environment: process.env.NODE_ENV || 'development',
      correlation_id: null,
      event_type: 'EMAIL_NOTIFICATION',
      entity_type: 'customers',
      entity_id: custId,
      action: 'SEND_EMAIL',
      request_data: JSON.stringify(brevoOptions),
      response_data: JSON.stringify(response),
      status_code: 200,
      duration_ms: Date.now() - startTime,
      remarks: 'Reward redemption email sent successfully',
      severity: 'INFO',
      changed_by: 'system',
    };
    await logGlobalEvent(loggerSuccessBody);
  } catch (error) {
    console.error('❌ Failed to send reward redemption email:', error);

    // log Failed
    const loggerFailedBody = {
      application: 'emailService',
      environment: process.env.NODE_ENV || 'development',
      correlation_id: null,
      event_type: 'EMAIL_NOTIFICATION',
      entity_type: 'customers',
      entity_id: custId,
      action: 'SEND_EMAIL',
      request_data: JSON.stringify(brevoOptions),
      response_data: null,
      status_code: 500,
      duration_ms: Date.now() - startTime,
      error_message: error.message,
      remarks: 'Reward redemption email failed',
      severity: 'ERROR',
      changed_by: 'system',
    };
    await logGlobalEvent(loggerFailedBody);
  }
}

export async function rewardPointsNotCreditedEmail({ destination, name, paymentDate, custId }) {
  const startTime = Date.now();
  const subject = `Reward Points Not Credited`;

  const text = `Hello ${name},

Your payment on ${paymentDate} was received after the reward period had ended.
As a result, no reward points were credited this time. To enjoy rewards, please make your future payments before the slab expiry date.

— VJ ONE Parivaar Team
`;

  const html = `
  <div style="font-family: Arial, sans-serif; line-height: 1.6; max-width: 600px; margin: auto;">
    
    <p style="font-size: 15px;">Hello <strong>${name}</strong>,</p>

    <p style="font-size: 15px;">
      Your payment on <strong>${paymentDate}</strong> was received after the reward period had ended. 
      As a result, no reward points were credited this time. 
      To enjoy rewards, please make your future payments before the slab expiry date.
    </p>

    <p style="margin-top: 20px; font-weight: bold;">— VJ ONE Parivaar Team</p>
  </div>
`;

  // const mailOptions = {
  //   from: '"VJ ONE Parivaar" <support@javdekars.com>',
  //   to: destination,
  //   subject,
  //   text,
  //   html,
  // };

  const brevoOptions = {
    to: [
      {
        email: destination,
        name,
      },
    ],
    subject,
    textContent: text,
    htmlContent: html,
  };

  try {
    // const info = await transporter.sendMail(mailOptions);
    const response = await sendEmailMessage(brevoOptions);
    console.log('✅ Reward points not credited email sent:', response);

    // log success

    const loggerSuccessBody = {
      application: 'emailService',
      environment: process.env.NODE_ENV || 'development',
      correlation_id: null,
      event_type: 'EMAIL_NOTIFICATION',
      entity_type: 'customers',
      entity_id: custId,
      action: 'SEND_EMAIL',
      request_data: JSON.stringify(brevoOptions),
      response_data: JSON.stringify(response),
      status_code: 200,
      duration_ms: Date.now() - startTime,
      remarks: 'Reward Points Not Credited email sent successfully',
      severity: 'INFO',
      changed_by: 'system',
    };
    await logGlobalEvent(loggerSuccessBody);
  } catch (error) {
    console.error('❌ Failed to send reward points not credited email:', error);

    // log Failed

    const loggeFailedBody = {
      application: 'emailService',
      environment: process.env.NODE_ENV || 'development',
      correlation_id: null,
      event_type: 'EMAIL_NOTIFICATION',
      entity_type: 'customers',
      entity_id: custId,
      action: 'SEND_EMAIL',
      request_data: JSON.stringify(brevoOptions),
      status_code: 500,
      duration_ms: Date.now() - startTime,
      error_message: error.message,
      remarks: 'Reward Points Not Credited email failed',
      severity: 'ERROR',
      changed_by: 'system',
    };
    await logGlobalEvent(loggeFailedBody);
  }
}
