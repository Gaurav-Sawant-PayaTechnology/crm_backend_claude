import jwt from 'jsonwebtoken';

const authMiddleware = (req, res, next) => {
  const header = req.header('Authorization');

  if (!header) {
    return res.status(401).json({ message: 'Access denied. No header provided.' });
  }

  const token = header.replace('Bearer ', '');
  // console.log(token)
  if (!token) {
    return res.status(401).json({ message: 'Access denied. No token provided.' });
  }
  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    // console.log("decoded", decoded)
    req.user = decoded;
    req.userRole = decoded.role;
    next();
  } catch (error) {
    if (error.name === 'TokenExpiredError') {
      // console.error('Token has expired:', error);
      return res.status(401).json({ message: 'Token has expired' });
    } else if (error.name === 'JsonWebTokenError') {
      // console.error('Invalid token:', error);
      return res.status(400).json({ message: 'Invalid Token' });
    } else {
      // console.error('Token verification failed:', error);
      return res.status(400).json({ message: 'Token verification failed' });
    }
  }
};

export const authMiddlewareGoogle = (req, res, next) => {
  const token = req.query.token || req.headers.authorization?.split(' ')[1];
  // console.log(token)
  if (!token) {
    return res.status(401).json({ message: 'Access denied. No token provided.' });
  }
  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    console.log('decoded', decoded);
    req.user = decoded;
    req.userRole = decoded.role;
    next();
  } catch (error) {
    if (error.name === 'TokenExpiredError') {
      // console.error('Token has expired:', error);
      return res.status(401).json({ message: 'Token has expired' });
    } else if (error.name === 'JsonWebTokenError') {
      // console.error('Invalid token:', error);
      return res.status(400).json({ message: 'Invalid Token' });
    } else {
      // console.error('Token verification failed:', error);
      return res.status(400).json({ message: 'Token verification failed' });
    }
  }
};

export default authMiddleware;
