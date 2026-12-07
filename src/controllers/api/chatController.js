const chatService = require('../../services/chatService');
const chatConfigStore = require('../../services/chatConfigStore');

const RATE_LIMIT_WINDOW_MS = 5 * 60 * 1000;
const RATE_LIMIT_MAX_REQUESTS = 20;
const rateBuckets = new Map();

function getClientIp(req) {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.trim()) {
    return fwd.split(',')[0].trim();
  }
  return req.ip || req.socket?.remoteAddress || 'unknown';
}

function checkRateLimit(req) {
  const now = Date.now();
  const key = req.user && req.user.id ? `user:${req.user.id}` : `ip:${getClientIp(req)}`;

  // Prune stale buckets periodically
  if (rateBuckets.size > 500) {
    for (const [bucketKey, timestamps] of rateBuckets.entries()) {
      const valid = timestamps.filter(ts => now - ts < RATE_LIMIT_WINDOW_MS);
      if (valid.length === 0) rateBuckets.delete(bucketKey);
      else rateBuckets.set(bucketKey, valid);
    }
  }

  const prev = rateBuckets.get(key) || [];
  const active = prev.filter(ts => now - ts < RATE_LIMIT_WINDOW_MS);

  if (active.length >= RATE_LIMIT_MAX_REQUESTS) {
    rateBuckets.set(key, active);
    const retryAfterSec = Math.max(1, Math.ceil((RATE_LIMIT_WINDOW_MS - (now - active[0])) / 1000));
    return { allowed: false, retryAfterSec };
  }

  active.push(now);
  rateBuckets.set(key, active);
  return { allowed: true, retryAfterSec: 0 };
}

// @desc    Public Storefront Chatbot config & current session auth status
// @route   GET /api/chat/config
const getPublicChatConfig = async (req, res) => {
  try {
    await chatConfigStore.ensureLoaded();
    res.set('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    const pub = chatConfigStore.getPublicConfig();
    return res.status(200).json({
      success: true,
      data: {
        ...pub,
        isAuthenticated: Boolean(req.user),
        userName: req.user ? req.user.name : '',
        aiMode: String(process.env.GEMINI_API_KEY || '').trim() ? 'gemini' : 'fallback'
      }
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Lỗi tải cấu hình Trợ lý AI.',
      error: error.message
    });
  }
};

// @desc    Send a customer message to ATELIER AI Chatbot (strictly scoped by req.user ONLY)
// @route   POST /api/chat
const sendChatMessage = async (req, res) => {
  try {
    // Explicitly ignore any userId/email/phone sent by client body (anti-IDOR)
    const rawMessage = req.body && typeof req.body.message === 'string' ? req.body.message.trim() : '';
    if (!rawMessage) {
      return res.status(400).json({
        success: false,
        message: 'Vui lòng nhập nội dung câu hỏi.'
      });
    }

    if (rawMessage.length > 500) {
      return res.status(400).json({
        success: false,
        message: 'Câu hỏi tối đa 500 ký tự. Vui lòng rút gọn nội dung.'
      });
    }

    const rateCheck = checkRateLimit(req);
    if (!rateCheck.allowed) {
      return res.status(429).json({
        success: false,
        message: `Bạn đang gửi tin nhắn khá nhanh. Vui lòng chờ ${rateCheck.retryAfterSec} giây rồi thử lại nhé.`
      });
    }

    const rawHistory = Array.isArray(req.body?.history) ? req.body.history : [];
    const safeHistory = rawHistory
      .slice(-10)
      .map(item => ({
        role: item && item.role === 'assistant' ? 'assistant' : 'user',
        text: item && typeof item.text === 'string' ? item.text.trim().slice(0, 600) : '',
        products: Array.isArray(item?.products)
          ? item.products
              .slice(0, 3)
              .map(p => ({
                id: p && typeof p.id === 'string' ? p.id.trim().slice(0, 80) : '',
                name: p && typeof p.name === 'string' ? p.name.trim().slice(0, 120) : ''
              }))
              .filter(p => p.name)
          : []
      }))
      .filter(item => item.text);

    const rawPage = req.body && typeof req.body.pageContext === 'object' && req.body.pageContext ? req.body.pageContext : {};
    const safePathname =
      typeof rawPage.pathname === 'string' && /^\/[a-zA-Z0-9/_-]{0,120}$/.test(rawPage.pathname.trim())
        ? rawPage.pathname.trim()
        : '';
    const safeCategorySlug =
      typeof rawPage.categorySlug === 'string' && /^[a-zA-Z0-9_-]{1,80}$/.test(rawPage.categorySlug.trim())
        ? rawPage.categorySlug.trim()
        : '';
    const safeProductSlug =
      typeof rawPage.productSlug === 'string' && /^[a-zA-Z0-9_-]{1,120}$/.test(rawPage.productSlug.trim())
        ? rawPage.productSlug.trim()
        : '';
    const pageContext =
      safePathname || safeCategorySlug || safeProductSlug || rawPage.isSaleFilter
        ? {
            pathname: safePathname,
            categorySlug: safeCategorySlug,
            productSlug: safeProductSlug,
            isSaleFilter: Boolean(rawPage.isSaleFilter)
          }
        : null;

    const result = await chatService.handleChatMessage({
      message: rawMessage,
      history: safeHistory,
      pageContext,
      user: req.user || null
    });

    res.set('Cache-Control', 'no-store, no-cache, must-revalidate, private');

    if (result.disabled) {
      return res.status(503).json({
        success: false,
        disabled: true,
        message: result.message
      });
    }

    return res.status(200).json({
      success: true,
      data: {
        reply: result.reply,
        products: result.products,
        suggestedQuestions: result.suggestedQuestions,
        source: result.source,
        model: result.model,
        isAuthenticated: result.isAuthenticated,
        botName: result.botName
      }
    });
  } catch (error) {
    console.error('[ChatController] sendChatMessage error:', error);
    return res.status(500).json({
      success: false,
      message: 'Hệ thống tư vấn đang bận, vui lòng thử lại sau ít phút.'
    });
  }
};

// @desc    Admin: Get chatbot config, stats & masked audit logs
// @route   GET /api/chat/admin/overview
const getAdminChatOverview = async (req, res) => {
  try {
    await chatConfigStore.ensureLoaded();
    res.set('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    return res.status(200).json({
      success: true,
      data: {
        config: chatConfigStore.getConfig(),
        stats: chatConfigStore.getStats(),
        logs: chatConfigStore.getRecentLogs(50)
      }
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Lỗi tải dữ liệu quản lý Chatbot AI.',
      error: error.message
    });
  }
};

// @desc    Admin/Manager: Update chatbot configuration & store knowledge
// @route   PUT /api/chat/admin/config
const updateAdminChatConfig = async (req, res) => {
  try {
    const body = req.body || {};
    const patch = {};

    if (body.enabled !== undefined) patch.enabled = Boolean(body.enabled);
    if (body.allowPersonalOrderLookup !== undefined) {
      patch.allowPersonalOrderLookup = Boolean(body.allowPersonalOrderLookup);
    }
    if (body.botName !== undefined) patch.botName = String(body.botName || '').trim();
    if (body.welcomeMessage !== undefined) patch.welcomeMessage = String(body.welcomeMessage || '').trim();
    if (body.storeKnowledge !== undefined) patch.storeKnowledge = String(body.storeKnowledge || '').trim();
    if (body.quickPrompts !== undefined) {
      if (Array.isArray(body.quickPrompts)) {
        patch.quickPrompts = body.quickPrompts;
      } else if (typeof body.quickPrompts === 'string') {
        patch.quickPrompts = body.quickPrompts
          .split(/\r?\n/)
          .map(s => s.trim())
          .filter(Boolean);
      }
    }

    const updated = await chatConfigStore.updateConfig(patch, req.user);
    return res.status(200).json({
      success: true,
      message: 'Đã cập nhật cấu hình Trợ lý AI Chatbot!',
      data: updated
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Lỗi lưu cấu hình Trợ lý AI Chatbot.',
      error: error.message
    });
  }
};

// @desc    Admin: Clear chatbot audit logs
// @route   DELETE /api/chat/admin/logs
const clearAdminChatLogs = async (req, res) => {
  try {
    await chatConfigStore.clearLogs();
    return res.status(200).json({
      success: true,
      message: 'Đã xóa toàn bộ nhật ký hội thoại Chatbot.'
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Lỗi xóa nhật ký Chatbot.',
      error: error.message
    });
  }
};

module.exports = {
  getPublicChatConfig,
  sendChatMessage,
  getAdminChatOverview,
  updateAdminChatConfig,
  clearAdminChatLogs
};

