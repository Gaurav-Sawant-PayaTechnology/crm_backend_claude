import parsePhoneNumberFromString from 'libphonenumber-js';

//validations
export const validateEmail = (email) => {
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  return emailRegex.test(email);
};

export const validateMobile = (mobile) => {
  if (!mobile || typeof mobile !== 'string') return false;
  const phoneNumber = parsePhoneNumberFromString(mobile);
  if (!phoneNumber || !phoneNumber.isValid()) {
    return false;
  }
  return true;
};
