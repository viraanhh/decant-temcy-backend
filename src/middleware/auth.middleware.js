const jwt = require('jsonwebtoken');

const authenticate = (req, res, next) => {
  const token = req.cookies.token || req.headers.authorization?.split(' ')[1];

  if (!token) {
    return res.status(401).json({ message: 'Akses ditolak, token tidak ada' });
  }

  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    req.user = decoded;
    next();
  } catch (err) {
    return res.status(401).json({ message: 'Token tidak valid' });
  }
};

const authorizeAdmin = (req, res, next) => {
  if (req.user.role !== 'admin' && req.user.role !== 'sysadmin') {
    return res.status(403).json({ message: 'Akses ditolak, bukan admin' });
  }
  next();
};

const authorizeSysAdmin = (req, res, next) => {
  if (req.user.role !== 'sysadmin') {
    return res.status(403).json({ message: 'Akses ditolak, memerlukan akses sysadmin' });
  }
  next();
};

module.exports = { authenticate, authorizeAdmin, authorizeSysAdmin };