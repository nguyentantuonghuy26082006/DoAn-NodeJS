const supportChatStore = require('../../services/supportChatStore');
const dbStore = require('../../services/dbStore');

const GUEST_COOKIE_NAME = 'atelier_support_guest_token';
const RATE_LIMIT_WINDOW_MS = 5 * 60 * 1000;
const RATE_LIMIT_MAX_REQUESTS = 25;
const rateBuckets = new Map();

function setNoCache(res) {
  res.set('Cache-Control', 'no-store, no-cache, must-revalidate, private');
}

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

function sanitizeSourcePage(raw = '') {
  const val = String(raw || '').trim();
  if (!val) return '';
  return /^\/[a-zA-Z0-9/?_=&-]{0,180}$/.test(val) ? val : '';
}

function isStaffUser(user) {
  if (!user || !user.role) return false;
  if (user.role === 'admin' || user.role !== 'user') return true;
  return dbStore.hasPermission(user.role, 'livechat');
}

function serializeCurrentStaff(user) {
  if (!user) return { id: '', name: '', role: '', isSupervisor: false };
  const role = String(user.role || '');
  return {
    id: String(user.id || user._id || ''),
    name: String(user.name || ''),
    role,
    isSupervisor: role === 'admin' || role === 'manager'
  };
}

function sendStaffRestrictedError(res) {
  return res.status(403).json({
    success: false,
    code: 'STAFF_ROLE_RESTRICTED',
    message: 'Tài khoản nhân sự/quản trị không được tạo hoặc gửi hội thoại phía khách hàng. Vui lòng dùng Bảng Chat Admin (/admin/live-chat).'
  });
}

// @desc    Get current customer's or guest's support live chat session (strict cookie/JWT scoping)
// @route   GET /api/support-chat/session
const getCustomerSession = async (req, res) => {
  try {
    setNoCache(res);

    if (req.user && isStaffUser(req.user)) {
      return res.status(200).json({
        success: true,
        data: {
          isAuthenticated: true,
          isStaff: true,
          user: {
            name: req.user.name || '',
            email: req.user.email || '',
            phone: req.user.phone || '',
            role: req.user.role || ''
          },
          hasSession: false,
          conversation: null
        }
      });
    }

    const guestToken = !req.user && req.cookies ? req.cookies[GUEST_COOKIE_NAME] || '' : '';
    const conversation = await supportChatStore.getCustomerConversation({
      user: req.user || null,
      guestToken,
      messageLimit: req.query.messageLimit,
      beforeMessageId: req.query.beforeMessageId || ''
    });

    return res.status(200).json({
      success: true,
      data: {
        isAuthenticated: Boolean(req.user),
        isStaff: false,
        user: req.user
          ? {
              name: req.user.name || '',
              email: req.user.email || '',
              phone: req.user.phone || ''
            }
          : null,
        hasSession: Boolean(conversation),
        conversation
      }
    });
  } catch (err) {
    const code = err.statusCode || 500;
    return res.status(code).json({
      success: false,
      code: err.code,
      message: err.message || 'Không thể tải phiên trò chuyện với cửa hàng.'
    });
  }
};

// @desc    Start a new live support chat session for an unauthenticated guest
// @route   POST /api/support-chat/guest/start
const startGuestChat = async (req, res) => {
  try {
    setNoCache(res);
    if (req.user && isStaffUser(req.user)) {
      return sendStaffRestrictedError(res);
    }

    const rate = checkRateLimit(req);
    if (!rate.allowed) {
      return res.status(429).json({
        success: false,
        message: `Bạn gửi thao tác hơi nhanh. Vui lòng chờ ${rate.retryAfterSec} giây.`
      });
    }

    const sourcePage = sanitizeSourcePage(req.body?.sourcePage);
    const clientRequestId = typeof req.body?.clientRequestId === 'string' ? req.body.clientRequestId : '';

    // If non-staff user is already logged in, bind cleanly to registered account rather than guest session
    if (req.user) {
      const initialText = typeof req.body?.initialMessage === 'string' ? req.body.initialMessage.trim() : '';
      const conv = initialText
        ? await supportChatStore.sendCustomerMessage({
            user: req.user,
            text: initialText,
            sourcePage,
            clientRequestId
          })
        : await supportChatStore.getCustomerConversation({ user: req.user });

      return res.status(200).json({
        success: true,
        data: { conversation: conv, reused: true }
      });
    }

    const existingGuestToken = req.cookies ? req.cookies[GUEST_COOKIE_NAME] || '' : '';
    const { conversation, guestToken, reused } = await supportChatStore.startGuestConversation({
      name: req.body?.name,
      contact: req.body?.contact,
      initialMessage: req.body?.initialMessage,
      sourcePage,
      existingGuestToken,
      clientIp: getClientIp(req),
      clientRequestId
    });

    res.cookie(GUEST_COOKIE_NAME, guestToken, {
      httpOnly: true,
      sameSite: 'lax',
      maxAge: 7 * 24 * 60 * 60 * 1000,
      path: '/'
    });

    return res.status(reused ? 200 : 201).json({
      success: true,
      data: { conversation, reused: Boolean(reused) }
    });
  } catch (err) {
    const code = err.statusCode || 500;
    return res.status(code).json({
      success: false,
      code: err.code,
      message: err.message || 'Không thể bắt đầu cuộc trò chuyện.'
    });
  }
};

// @desc    Send a message from logged-in customer or active guest to Shop CSKH
// @route   POST /api/support-chat/messages
const sendCustomerMessage = async (req, res) => {
  try {
    setNoCache(res);
    if (req.user && isStaffUser(req.user)) {
      return sendStaffRestrictedError(res);
    }

    const rate = checkRateLimit(req);
    if (!rate.allowed) {
      return res.status(429).json({
        success: false,
        message: `Bạn đang nhắn tin khá nhanh. Vui lòng thử lại sau ${rate.retryAfterSec} giây.`
      });
    }

    const guestToken = !req.user && req.cookies ? req.cookies[GUEST_COOKIE_NAME] || '' : '';
    const text = typeof req.body?.text === 'string' ? req.body.text : '';
    const sourcePage = sanitizeSourcePage(req.body?.sourcePage);
    const clientRequestId = typeof req.body?.clientRequestId === 'string' ? req.body.clientRequestId : '';

    const conversation = await supportChatStore.sendCustomerMessage({
      user: req.user || null,
      guestToken,
      text,
      sourcePage,
      clientRequestId
    });

    return res.status(200).json({
      success: true,
      data: { conversation }
    });
  } catch (err) {
    const code = err.statusCode || 500;
    return res.status(code).json({
      success: false,
      code: err.code,
      message: err.message || 'Không thể gửi tin nhắn tới cửa hàng.'
    });
  }
};

// @desc    Mark shop replies as read by customer/guest
// @route   POST /api/support-chat/read
const markCustomerRead = async (req, res) => {
  try {
    setNoCache(res);
    if (req.user && isStaffUser(req.user)) {
      return sendStaffRestrictedError(res);
    }

    const guestToken = !req.user && req.cookies ? req.cookies[GUEST_COOKIE_NAME] || '' : '';
    const lastSeenMessageId = typeof req.body?.lastSeenMessageId === 'string' ? req.body.lastSeenMessageId : '';
    const conversation = await supportChatStore.markReadByCustomer({
      user: req.user || null,
      guestToken,
      lastSeenMessageId
    });
    return res.status(200).json({
      success: true,
      data: { conversation }
    });
  } catch (err) {
    const code = err.statusCode || 500;
    return res.status(code).json({
      success: false,
      code: err.code,
      message: err.message || 'Lỗi cập nhật trạng thái đã đọc.'
    });
  }
};

// @desc    Reset guest live chat session cookie (guest only; blocked if locked)
// @route   POST /api/support-chat/guest/reset
const resetGuestSession = async (req, res) => {
  try {
    setNoCache(res);
    if (req.user && isStaffUser(req.user)) {
      return sendStaffRestrictedError(res);
    }

    if (!req.user) {
      const guestToken = req.cookies ? req.cookies[GUEST_COOKIE_NAME] || '' : '';
      if (guestToken) {
        const conv = await supportChatStore.getCustomerConversation({ guestToken, messageLimit: 1 });
        if (conv && conv.status === 'locked') {
          return res.status(403).json({
            success: false,
            code: 'CONVERSATION_LOCKED',
            message: 'Cuộc trò chuyện này đang bị Quản trị viên khóa hẳn nên không thể đặt lại phiên mới.'
          });
        }
      }
      res.clearCookie(GUEST_COOKIE_NAME, { path: '/' });
    }

    return res.status(200).json({
      success: true,
      message: 'Đã đặt lại phiên chat hỗ trợ.'
    });
  } catch (err) {
    const code = err.statusCode || 500;
    return res.status(code).json({
      success: false,
      code: err.code,
      message: err.message || 'Không thể đặt lại phiên chat hỗ trợ.'
    });
  }
};

// @desc    Admin/Staff unread summary for sidebar badge
// @route   GET /api/support-chat/admin/unread-count
const getAdminUnreadCount = async (req, res) => {
  try {
    setNoCache(res);
    const summary = await supportChatStore.getAdminUnreadSummary();
    return res.status(200).json({
      success: true,
      data: summary
    });
  } catch (err) {
    const code = err.statusCode || 500;
    return res.status(code).json({
      success: false,
      code: err.code,
      message: err.message || 'Không thể tải số tin chưa đọc.'
    });
  }
};

// @desc    Admin/Staff list eligible CSKH staff for transfer dropdown
// @route   GET /api/support-chat/admin/staff
const listLiveChatStaff = async (req, res) => {
  try {
    setNoCache(res);
    const staffUsers = dbStore.getStaffUsers({ status: 'active' }) || [];
    const eligible = staffUsers
      .filter(u => u && (u.role === 'admin' || dbStore.hasPermission(u.role, 'livechat')))
      .map(u => ({
        id: String(u.id || u._id || ''),
        name: String(u.name || ''),
        role: String(u.role || '')
      }));
    return res.status(200).json({
      success: true,
      data: { staff: eligible }
    });
  } catch (err) {
    return res.status(500).json({
      success: false,
      message: 'Không thể tải danh sách nhân sự CSKH.'
    });
  }
};

// @desc    Admin/Staff list conversations & KPI stats (with pagination)
// @route   GET /api/support-chat/admin/conversations
const listAdminConversations = async (req, res) => {
  try {
    setNoCache(res);
    const {
      status = 'all',
      customerType = 'all',
      search = '',
      page = 1,
      limit = 30
    } = req.query;
    const result = await supportChatStore.listAdminConversations({
      status,
      customerType,
      search,
      page,
      limit
    });
    return res.status(200).json({
      success: true,
      data: {
        ...result,
        currentStaff: serializeCurrentStaff(req.user)
      }
    });
  } catch (err) {
    const code = err.statusCode || 500;
    return res.status(code).json({
      success: false,
      code: err.code,
      message: err.message || 'Không thể tải danh sách hội thoại.'
    });
  }
};

// @desc    Admin/Staff get conversation thread (with message pagination)
// @route   GET /api/support-chat/admin/conversations/:id
const getAdminConversationDetail = async (req, res) => {
  try {
    setNoCache(res);
    const markRead = req.query.markRead === 'true';
    const conversation = await supportChatStore.getAdminConversationById(req.params.id, {
      markRead,
      messageLimit: req.query.messageLimit,
      beforeMessageId: req.query.beforeMessageId || ''
    });
    if (!conversation) {
      return res.status(404).json({
        success: false,
        message: 'Không tìm thấy cuộc trò chuyện.'
      });
    }
    return res.status(200).json({
      success: true,
      data: {
        conversation,
        currentStaff: serializeCurrentStaff(req.user)
      }
    });
  } catch (err) {
    const code = err.statusCode || 500;
    return res.status(code).json({
      success: false,
      code: err.code,
      message: err.message || 'Không thể tải chi tiết hội thoại.'
    });
  }
};

// @desc    Admin/Staff mark conversation read up to lastSeenMessageId
// @route   POST /api/support-chat/admin/conversations/:id/read
const markAdminConversationRead = async (req, res) => {
  try {
    setNoCache(res);
    const lastSeenMessageId = typeof req.body?.lastSeenMessageId === 'string' ? req.body.lastSeenMessageId : '';
    const conversation = await supportChatStore.markReadByAdmin({
      conversationId: req.params.id,
      lastSeenMessageId
    });
    if (!conversation) {
      return res.status(404).json({
        success: false,
        message: 'Không tìm thấy cuộc trò chuyện.'
      });
    }
    return res.status(200).json({
      success: true,
      data: { conversation }
    });
  } catch (err) {
    const code = err.statusCode || 500;
    return res.status(code).json({
      success: false,
      code: err.code,
      message: err.message || 'Không thể cập nhật trạng thái đã đọc.'
    });
  }
};

// @desc    Admin/Staff send reply in conversation
// @route   POST /api/support-chat/admin/conversations/:id/messages
const sendAdminReply = async (req, res) => {
  try {
    setNoCache(res);
    const text = typeof req.body?.text === 'string' ? req.body.text : '';
    const clientRequestId = typeof req.body?.clientRequestId === 'string' ? req.body.clientRequestId : '';
    const conversation = await supportChatStore.sendStaffMessage({
      conversationId: req.params.id,
      staffUser: req.user,
      text,
      clientRequestId
    });
    if (!conversation) {
      return res.status(404).json({
        success: false,
        message: 'Không tìm thấy cuộc trò chuyện.'
      });
    }
    return res.status(200).json({
      success: true,
      data: {
        conversation,
        currentStaff: serializeCurrentStaff(req.user)
      }
    });
  } catch (err) {
    const code = err.statusCode || 500;
    return res.status(code).json({
      success: false,
      code: err.code,
      message: err.message || 'Không thể gửi phản hồi.'
    });
  }
};

// @desc    Admin/Staff claim unassigned conversation atomically
// @route   PATCH /api/support-chat/admin/conversations/:id/assign
const assignAdminConversation = async (req, res) => {
  try {
    setNoCache(res);
    const result = await supportChatStore.assignStaff({
      conversationId: req.params.id,
      staffUser: req.user
    });
    if (!result || !result.conversation) {
      return res.status(404).json({
        success: false,
        message: 'Không tìm thấy cuộc trò chuyện.'
      });
    }
    return res.status(200).json({
      success: true,
      message: result.alreadyOwned
        ? 'Bạn đang phụ trách cuộc trò chuyện này.'
        : 'Đã tiếp nhận cuộc trò chuyện thành công.',
      data: {
        conversation: result.conversation,
        currentStaff: serializeCurrentStaff(req.user)
      }
    });
  } catch (err) {
    const code = err.statusCode || 500;
    return res.status(code).json({
      success: false,
      code: err.code,
      message: err.message || 'Không thể tiếp nhận cuộc trò chuyện.'
    });
  }
};

// @desc    Admin/Staff transfer conversation to another staff or release back to queue
// @route   PATCH /api/support-chat/admin/conversations/:id/transfer
const transferAdminConversation = async (req, res) => {
  try {
    setNoCache(res);
    const targetStaffId = typeof req.body?.targetStaffId === 'string' ? req.body.targetStaffId.trim() : '';
    const action = req.body?.action === 'release' || !targetStaffId ? 'release' : 'transfer';
    const conversation = await supportChatStore.transferStaff({
      conversationId: req.params.id,
      staffUser: req.user,
      targetStaffId,
      action
    });
    if (!conversation) {
      return res.status(404).json({
        success: false,
        message: 'Không tìm thấy cuộc trò chuyện.'
      });
    }
    return res.status(200).json({
      success: true,
      message:
        action === 'release'
          ? 'Đã trả hội thoại về hàng chờ CSKH chung.'
          : `Đã chuyển giao hội thoại cho ${conversation.assignedStaffName || 'nhân sự mới'}.`,
      data: {
        conversation,
        currentStaff: serializeCurrentStaff(req.user)
      }
    });
  } catch (err) {
    const code = err.statusCode || 500;
    return res.status(code).json({
      success: false,
      code: err.code,
      message: err.message || 'Không thể chuyển giao cuộc trò chuyện.'
    });
  }
};

// @desc    Admin/Staff update conversation status (pending / open / closed / locked)
// @route   PATCH /api/support-chat/admin/conversations/:id/status
const updateAdminConversationStatus = async (req, res) => {
  try {
    setNoCache(res);
    const status = String(req.body?.status || '').trim();
    const conversation = await supportChatStore.updateStatus({
      conversationId: req.params.id,
      status,
      staffUser: req.user
    });
    if (!conversation) {
      return res.status(404).json({
        success: false,
        message: 'Không tìm thấy cuộc trò chuyện.'
      });
    }
    const actionMessage =
      status === 'locked'
        ? 'Đã khóa hẳn cuộc trò chuyện.'
        : status === 'closed'
          ? 'Đã đánh dấu hoàn tất cuộc trò chuyện.'
          : status === 'pending'
            ? 'Đã đưa hội thoại về hàng chờ CSKH.'
            : 'Đã mở lại cuộc trò chuyện.';
    return res.status(200).json({
      success: true,
      message: actionMessage,
      data: {
        conversation,
        currentStaff: serializeCurrentStaff(req.user)
      }
    });
  } catch (err) {
    const code = err.statusCode || 500;
    return res.status(code).json({
      success: false,
      code: err.code,
      message: err.message || 'Không thể cập nhật trạng thái.'
    });
  }
};

// @desc    Admin/Manager delete a conversation
// @route   DELETE /api/support-chat/admin/conversations/:id
const deleteAdminConversation = async (req, res) => {
  try {
    setNoCache(res);
    const deleted = await supportChatStore.deleteConversation(req.params.id);
    if (!deleted) {
      return res.status(404).json({
        success: false,
        message: 'Không tìm thấy cuộc trò chuyện để xóa.'
      });
    }
    return res.status(200).json({
      success: true,
      message: 'Đã xóa cuộc trò chuyện vĩnh viễn.'
    });
  } catch (err) {
    const code = err.statusCode || 500;
    return res.status(code).json({
      success: false,
      code: err.code,
      message: err.message || 'Lỗi khi xóa cuộc trò chuyện.'
    });
  }
};

module.exports = {
  getCustomerSession,
  startGuestChat,
  sendCustomerMessage,
  markCustomerRead,
  resetGuestSession,
  getAdminUnreadCount,
  listLiveChatStaff,
  listAdminConversations,
  getAdminConversationDetail,
  markAdminConversationRead,
  sendAdminReply,
  assignAdminConversation,
  transferAdminConversation,
  updateAdminConversationStatus,
  deleteAdminConversation
};
