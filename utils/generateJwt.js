import jwt from 'jsonwebtoken';

const generateToken = (userId, username, role) => {
  const payload = {
    userId: userId,
    username: username,
    role,
  };

  // Generate the token
  const token = jwt.sign(payload, process.env.JWT_SECRET, { expiresIn: '1d' });

  return token;
};

export default generateToken;
