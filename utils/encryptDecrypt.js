export const encryptData = (data) => {
  const secretKey = 723; // Simple numeric key
  let encrypted = '';

  // Transform each character
  for (let i = 0; i < data.length; i++) {
    const transformedChar = data.charCodeAt(i) + secretKey + i;
    encrypted += transformedChar.toString(36); // Convert to base-36
  }
  return encrypted.padEnd(5, 'x');
};

export const decryptData = (encryptedData) => {
  const secretKey = 723; // Same key used for encryption
  let decrypted = '';

  // Split encrypted string into chunks of 2 characters
  const chunks = encryptedData.match(/.{1,2}/g);

  // Reverse the transformation
  for (let i = 0; i < chunks.length; i++) {
    const charCode = parseInt(chunks[i], 36) - secretKey - i;
    decrypted += String.fromCharCode(charCode);
  }

  return decrypted;
};
