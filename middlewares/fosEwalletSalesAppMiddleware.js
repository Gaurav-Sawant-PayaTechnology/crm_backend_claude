import jwt from 'jsonwebtoken';
const SECRET_KEY = process.env.FOS_SALES_APP_STATUS_UPDATE_API_KEY; // Replace with your actual secret key

const fosEwalletSalesAppMiddleware = (req, res, next) => {
  console.log('(fos) Inside SalesApp middleware...');
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1]; // Bearer token
  // console.log("salesapp token received: ", token);
  // console.log('token', token)
  // console.log('SECRET_KEY',SECRET_KEY )
  if (!token) {
    return res.status(401).json({ error: 'API KEY not provided' });
  }
  if (token === SECRET_KEY) {
    next();
  } else {
    return res.status(403).json({ error: 'Invalid or expired API KEY' });
  }

  // jwt.verify(token, SECRET_KEY, (err, user) => {
  //   if (err) {
  //     return res.status(403).json({ error: 'Invalid or expired token' });
  //   }

  //   req.user = user; // Attach user data to request if needed
  //   next(); // Proceed to the next middleware or route handler
  // });
};

export default fosEwalletSalesAppMiddleware;
