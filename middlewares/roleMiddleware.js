const checkRole = (roles) => {
  return (req, res, next) => {
    // console.log("req.userRole",req.userRole)
    if (!roles.includes(req.userRole)) {
      return res.status(403).send('Access denied');
    }
    next();
  };
};

export default checkRole;
