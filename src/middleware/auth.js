const jwt = require('jsonwebtoken');
const dbStore = require('../services/dbStore');
const { getClearAuthCookieOptions } = require('../utils/runtimeEnv');

const JWT_SECRET = process.env.JWT_SECRET || 'atelier_accessories_secret_key_2026';

// Middleware to protect routes (Enforces login)
const protect = async (req, res, next) => {
  let token = null;

  // Check Authorization Bearer header first (for REST API & Swagger UI Authorize)
  if (req.headers.authorization && req.headers.authorization.startsWith('Bearer ')) {
    token = req.headers.authorization.slice(7).trim();
  }
  // Fallback to Cookie (for SSR web navigation)
  if (!token && req.cookies && req.cookies.token) {
    token = req.cookies.token;
  }

  if (!token) {
    if (req.originalUrl.startsWith('/api')) {
      return res.status(401).json({
        success: false,
        message: 'Bạn chưa đăng nhập. Vui lòng cung cấp token hợp lệ.'
      });
    }
    return res.redirect(`/login?redirect=${encodeURIComponent(req.originalUrl)}`);
  }

  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    let user = dbStore.findUserByIdExact ? dbStore.findUserByIdExact(decoded.id) : dbStore.findUserById(decoded.id);

    if (!user && decoded && decoded.id && typeof dbStore.isMongoConnected === 'function' && dbStore.isMongoConnected()) {
      await dbStore.reloadFromMongoDB();
      user = dbStore.findUserByIdExact ? dbStore.findUserByIdExact(decoded.id) : dbStore.findUserById(decoded.id);
    }

    if (!user || user.isDeleted) {
      res.clearCookie('token', getClearAuthCookieOptions(req));
      if (req.originalUrl.startsWith('/api')) {
        return res.status(401).json({ success: false, message: 'Tài khoản không còn tồn tại trên hệ thống.' });
      }
      return res.redirect('/login');
    }

    if (user.status === 'locked') {
      res.clearCookie('token', getClearAuthCookieOptions(req));
      if (req.originalUrl.startsWith('/api')) {
        return res.status(403).json({
          success: false,
          message: 'Tài khoản của bạn đã bị khóa bởi Quản trị viên. Vui lòng liên hệ bộ phận hỗ trợ.'
        });
      }
      return res.redirect('/login?locked=1');
    }

    req.user = user;
    res.locals.currentUser = user;
    next();
  } catch (err) {
    if (req.originalUrl.startsWith('/api')) {
      return res.status(401).json({ success: false, message: 'Token không hợp lệ hoặc đã hết hạn.' });
    }
    res.clearCookie('token', getClearAuthCookieOptions(req));
    return res.redirect('/login');
  }
};

// Optional Auth (For SSR pages & public APIs that enrich behavior when logged in)
const optionalAuth = (req, res, next) => {
  let token = null;
  let fromCookie = false;

  if (req.headers.authorization && req.headers.authorization.startsWith('Bearer ')) {
    token = req.headers.authorization.slice(7).trim();
  } else if (req.cookies?.token) {
    token = req.cookies.token;
    fromCookie = true;
  }

  if (token) {
    try {
      const decoded = jwt.verify(token, JWT_SECRET);
      const user = dbStore.findUserByIdExact ? dbStore.findUserByIdExact(decoded.id) : dbStore.findUserById(decoded.id);
      if (user && !user.isDeleted && user.status !== 'locked') {
        req.user = user;
        res.locals.currentUser = user;
      } else if (fromCookie && user && (user.isDeleted || user.status === 'locked')) {
        res.clearCookie('token', getClearAuthCookieOptions(req));
      }
    } catch (e) {
      // Ignore token failure for public routes; only clear stale browser cookie
      if (fromCookie) {
        res.clearCookie('token', getClearAuthCookieOptions(req));
      }
    }
  }
  next();
};

// Middleware to restrict by roles & dynamic module permissions (RBAC)
const authorize = (...rolesOrPermissions) => {
  return (req, res, next) => {
    if (!req.user) {
      if (req.originalUrl.startsWith('/api')) {
        return res.status(401).json({ success: false, message: 'Yêu cầu đăng nhập trước khi thực hiện.' });
      }
      return res.redirect('/login');
    }

    const userRole = req.user.role;

    // 1. Super Admin always has full privileges across all modules
    if (userRole === 'admin') {
      return next();
    }

    // 2. Direct Role Match (e.g. authorize('admin', 'manager'))
    if (rolesOrPermissions.includes(userRole)) {
      return next();
    }

    // 3. Dynamic Permission / Module Match in dbStore (e.g. authorize('blogs') or authorize('products'))
    const hasDynamicAccess = rolesOrPermissions.some(token => {
      return dbStore.hasPermission(userRole, token);
    });

    if (hasDynamicAccess) {
      return next();
    }

    // 4. Denied (403 Forbidden)
    if (req.originalUrl.startsWith('/api')) {
      return res.status(403).json({
        success: false,
        message: `Truy cập bị từ chối. Vai trò [${userRole}] chưa được cấp quyền truy cập tài nguyên này (Yêu cầu: ${rolesOrPermissions.join(' hoặc ')}).`
      });
    }

    return res.status(403).render('pages/404', {
      title: '403 - Chưa Được Phân Quyền',
      message: `Tài khoản của bạn thuộc vai trò "${userRole}" và hiện chưa được cấp quyền truy cập tính năng này. Vui lòng liên hệ Super Admin để được mở quyền.`
    });
  };
};

module.exports = {
  protect,
  optionalAuth,
  authorize,
  JWT_SECRET
};
