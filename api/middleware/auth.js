const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const User = require('../models/User'); // Need User model for tokenVersion check

const JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET) {
  console.error('FATAL: JWT_SECRET is not set in environment variables');
  process.exit(1);
}

module.exports = async (req, res, next) => {
  const authHeader = req.headers.authorization;
  if (!authHeader) return res.status(401).json({ error: 'Authorization header missing' });

  const token = authHeader.split(' ')[1];
  if (!token) return res.status(401).json({ error: 'Token missing' });

  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    
    // Check token version to invalidate sessions on password change
    const user = await User.findById(decoded.userId).select('tokenVersion');
    if (!user) return res.status(401).json({ error: 'User no longer exists' });
    
    if (decoded.tokenVersion !== undefined && user.tokenVersion !== decoded.tokenVersion) {
      return res.status(401).json({ error: 'Session expired or password changed' });
    }

    req.userId = decoded.userId;
    next();
  } catch (err) {
    // Sadece gerçek token hataları 401 döndürsün. Veritabanı/sunucu kaynaklı hatalar
    // 401 olarak gizlenmemeli, aksi halde tüm oturumlar yanlışlıkla "geçersiz token" görünür.
    if (err.name === 'JsonWebTokenError' || err.name === 'TokenExpiredError') {
      return res.status(401).json({ error: 'Invalid token' });
    }
    console.error('[Auth Middleware Error]', err);
    res.status(503).json({ error: 'Kimlik doğrulama servisi geçici olarak kullanılamıyor.' });
  }
};
