const stockAlertStore = require('../../services/stockAlertStore');

const SUBSCRIBE_RATE_WINDOW_MS = 10 * 60 * 1000;
const SUBSCRIBE_RATE_MAX_ATTEMPTS = 15;
const subscribeRateBuckets = new Map();

function checkSubscribeRateLimit(req) {
  const now = Date.now();
  const fwd = req.headers && req.headers['x-forwarded-for'];
  const clientIp =
    (typeof fwd === 'string' && fwd.trim() ? fwd.split(',')[0].trim() : '') ||
    req.ip ||
    req.socket?.remoteAddress ||
    'unknown';
  const key = `stock_alert:${clientIp}`;

  if (subscribeRateBuckets.size > 500) {
    for (const [k, list] of subscribeRateBuckets.entries()) {
      const valid = list.filter(ts => now - ts < SUBSCRIBE_RATE_WINDOW_MS);
      if (valid.length === 0) subscribeRateBuckets.delete(k);
      else subscribeRateBuckets.set(k, valid);
    }
  }

  const timestamps = (subscribeRateBuckets.get(key) || []).filter(ts => now - ts < SUBSCRIBE_RATE_WINDOW_MS);
  if (timestamps.length >= SUBSCRIBE_RATE_MAX_ATTEMPTS) {
    const oldest = timestamps[0] || now;
    const retryAfterSec = Math.max(1, Math.ceil((SUBSCRIBE_RATE_WINDOW_MS - (now - oldest)) / 1000));
    return { allowed: false, retryAfterSec };
  }
  timestamps.push(now);
  subscribeRateBuckets.set(key, timestamps);
  return { allowed: true, retryAfterSec: 0 };
}

function setNoStore(res) {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
}

// @desc    Register a one-time back-in-stock notification for an out-of-stock variant (Color / Size)
// @route   POST /api/stock-alerts
const subscribeStockAlert = async (req, res) => {
  setNoStore(res);
  try {
    const rate = checkSubscribeRateLimit(req);
    if (!rate.allowed) {
      res.setHeader('Retry-After', String(rate.retryAfterSec));
      return res.status(429).json({
        success: false,
        code: 'RATE_LIMITED',
        message: `Bạn gửi yêu cầu quá nhanh. Vui lòng thử lại sau ${rate.retryAfterSec} giây.`
      });
    }

    const body = req.body || {};
    const result = await stockAlertStore.subscribe({
      productId: body.productId || body.id,
      variantId: body.variantId || '',
      color: body.color || body.colorName || '',
      size: body.size || body.sizeName || '',
      email: body.email || '',
      customerName: body.customerName || '',
      user: req.user || null
    });

    if (!result.ok) {
      return res.status(result.statusCode || 400).json({
        success: false,
        code: result.code || 'STOCK_ALERT_ERROR',
        message: result.message
      });
    }

    return res.status(result.statusCode || 201).json({
      success: true,
      alreadySubscribed: Boolean(result.alreadySubscribed),
      message: result.message,
      data: result.alert
    });
  } catch (err) {
    return res.status(500).json({
      success: false,
      message: 'Lỗi máy chủ khi đăng ký thông báo có hàng lại.',
      error: err.message
    });
  }
};

// @desc    Check current user/guest active pending alerts for a specific product
// @route   GET /api/stock-alerts/check
const checkProductStockAlerts = async (req, res) => {
  setNoStore(res);
  try {
    const productId = String(req.query?.productId || '').trim();
    const email = String(req.query?.email || '').trim();
    if (!productId) {
      return res.status(400).json({
        success: false,
        message: 'Thiếu mã sản phẩm (productId).'
      });
    }

    const alerts = await stockAlertStore.checkAlertsForProduct({
      productId,
      user: req.user || null,
      email
    });

    return res.status(200).json({
      success: true,
      data: alerts
    });
  } catch (err) {
    return res.status(500).json({
      success: false,
      message: 'Lỗi kiểm tra đăng ký thông báo có hàng.',
      error: err.message
    });
  }
};

// @desc    Get logged-in user's stock alert subscriptions
// @route   GET /api/stock-alerts/my
const getMyStockAlerts = async (req, res) => {
  setNoStore(res);
  try {
    const alerts = await stockAlertStore.listAlertsForUser(req.user);
    return res.status(200).json({
      success: true,
      count: alerts.length,
      data: alerts
    });
  } catch (err) {
    return res.status(500).json({
      success: false,
      message: 'Lỗi tải danh sách đăng ký thông báo có hàng.',
      error: err.message
    });
  }
};

// @desc    Cancel a pending back-in-stock alert (Owner, matching guest email, or Admin/Products staff)
// @route   DELETE /api/stock-alerts/:id
const cancelStockAlert = async (req, res) => {
  setNoStore(res);
  try {
    const result = await stockAlertStore.cancelAlert(req.params.id, {
      user: req.user || null,
      email: (req.body && req.body.email) || (req.query && req.query.email) || ''
    });

    if (!result.ok) {
      return res.status(result.statusCode || 400).json({
        success: false,
        message: result.message
      });
    }

    return res.status(200).json({
      success: true,
      message: result.message,
      data: result.alert
    });
  } catch (err) {
    return res.status(500).json({
      success: false,
      message: 'Lỗi khi hủy đăng ký thông báo có hàng.',
      error: err.message
    });
  }
};

// @desc    Admin view of back-in-stock alert requests and variant demand summary
// @route   GET /api/stock-alerts/admin
const listAdminStockAlerts = async (req, res) => {
  setNoStore(res);
  try {
    const result = await stockAlertStore.listAlertsForAdmin({
      status: req.query?.status || '',
      productId: req.query?.productId || '',
      search: req.query?.search || '',
      limit: req.query?.limit || 100
    });

    return res.status(200).json({
      success: true,
      data: result.alerts,
      stats: result.stats,
      topDemand: result.topDemand
    });
  } catch (err) {
    return res.status(500).json({
      success: false,
      message: 'Lỗi tải danh sách khách chờ có hàng.',
      error: err.message
    });
  }
};

module.exports = {
  subscribeStockAlert,
  checkProductStockAlerts,
  getMyStockAlerts,
  cancelStockAlert,
  listAdminStockAlerts
};

