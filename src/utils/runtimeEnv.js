const isServerless = Boolean(
  process.env.VERCEL ||
  process.env.AWS_LAMBDA_FUNCTION_NAME ||
  process.env.NOW_REGION ||
  String(process.env.READONLY_FS || '').trim().toLowerCase() === 'true'
);

function isHttpsRequest(req) {
  if (req) {
    const xfProtoRaw = req.headers && req.headers['x-forwarded-proto'];
    if (xfProtoRaw) {
      const proto = String(xfProtoRaw).split(',')[0].trim().toLowerCase();
      if (proto === 'https') return true;
      if (proto === 'http') return false;
    }
    if (req.secure === true) return true;
    const host = (typeof req.get === 'function' ? String(req.get('host') || '') : '').toLowerCase();
    if (host.startsWith('localhost') || host.startsWith('127.0.0.1')) {
      return false;
    }
  }
  return process.env.NODE_ENV === 'production';
}

function getAuthCookieOptions(req) {
  return {
    httpOnly: true,
    path: '/',
    maxAge: 7 * 24 * 60 * 60 * 1000,
    sameSite: 'lax',
    secure: isHttpsRequest(req)
  };
}

function getClearAuthCookieOptions(req) {
  return {
    httpOnly: true,
    path: '/',
    sameSite: 'lax',
    secure: isHttpsRequest(req)
  };
}

module.exports = {
  isServerless,
  isHttpsRequest,
  getAuthCookieOptions,
  getClearAuthCookieOptions
};

