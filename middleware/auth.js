const jwt = require('jsonwebtoken');

module.exports = function authMiddleware(req, res, next) {
  const authHeader = req.header('Authorization');

  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ success: false, error: 'Acceso denegado. Token no proporcionado.' });
  }

  const token = authHeader.slice('Bearer '.length);

  try {
    const effectiveSecret = req.app?.locals?.jwtSecret ?? process.env.JWT_SECRET;
    req.user = jwt.verify(token, effectiveSecret);
    return next();
  } catch (_error) {
    return res.status(401).json({ success: false, error: 'Token inválido o expirado.' });
  }
};
