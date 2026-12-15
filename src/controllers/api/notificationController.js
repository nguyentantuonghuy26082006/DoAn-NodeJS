const notificationStore = require('../../services/notificationStore');

function setNoStore(res) {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
}

// @desc    List notifications belonging strictly to logged-in account
// @route   GET /api/notifications
const getMyNotifications = async (req, res) => {
  setNoStore(res);
  try {
    const limit = req.query?.limit;
    const category = req.query?.category || 'all';
    const unreadOnly = req.query?.unreadOnly === 'true' || req.query?.unreadOnly === '1';

    const result = await notificationStore.listForUser(req.user.id, {
      limit,
      category,
      unreadOnly
    });

    return res.status(200).json({
      success: true,
      userId: String(req.user.id),
      data: result.items,
      unreadCount: result.unreadCount,
      total: result.total
    });
  } catch (err) {
    return res.status(500).json({
      success: false,
      message: 'Lỗi tải danh sách thông báo.',
      error: err.message
    });
  }
};

// @desc    Get unread notification count for logged-in account
// @route   GET /api/notifications/unread-count
const getUnreadCount = async (req, res) => {
  setNoStore(res);
  try {
    const unreadCount = await notificationStore.getUnreadCount(req.user.id);
    return res.status(200).json({
      success: true,
      userId: String(req.user.id),
      unreadCount
    });
  } catch (err) {
    return res.status(500).json({
      success: false,
      message: 'Lỗi kiểm tra số thông báo chưa đọc.',
      error: err.message
    });
  }
};

// @desc    Mark a single notification (strictly owned by current user) as read
// @route   PATCH /api/notifications/:id/read
const markNotificationRead = async (req, res) => {
  setNoStore(res);
  try {
    const result = await notificationStore.markRead(req.user.id, req.params.id);
    if (!result.ok) {
      return res.status(result.statusCode || 404).json({
        success: false,
        message: result.message || 'Không tìm thấy thông báo.'
      });
    }
    return res.status(200).json({
      success: true,
      data: result.notification,
      unreadCount: result.unreadCount
    });
  } catch (err) {
    return res.status(500).json({
      success: false,
      message: 'Lỗi đánh dấu đã đọc thông báo.',
      error: err.message
    });
  }
};

// @desc    Mark all unread notifications of current user as read
// @route   PATCH /api/notifications/read-all
const markAllNotificationsRead = async (req, res) => {
  setNoStore(res);
  try {
    const result = await notificationStore.markAllRead(req.user.id);
    return res.status(200).json({
      success: true,
      modifiedCount: result.modifiedCount || 0,
      unreadCount: 0
    });
  } catch (err) {
    return res.status(500).json({
      success: false,
      message: 'Lỗi đánh dấu đọc tất cả thông báo.',
      error: err.message
    });
  }
};

// @desc    Delete a notification strictly owned by current user
// @route   DELETE /api/notifications/:id
const deleteNotification = async (req, res) => {
  setNoStore(res);
  try {
    const result = await notificationStore.deleteNotification(req.user.id, req.params.id);
    if (!result.ok) {
      return res.status(result.statusCode || 404).json({
        success: false,
        message: result.message || 'Không tìm thấy thông báo.'
      });
    }
    return res.status(200).json({
      success: true,
      unreadCount: result.unreadCount
    });
  } catch (err) {
    return res.status(500).json({
      success: false,
      message: 'Lỗi xóa thông báo.',
      error: err.message
    });
  }
};

module.exports = {
  getMyNotifications,
  getUnreadCount,
  markNotificationRead,
  markAllNotificationsRead,
  deleteNotification
};

