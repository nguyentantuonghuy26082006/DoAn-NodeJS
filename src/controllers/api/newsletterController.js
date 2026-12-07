const dbStore = require('../../services/dbStore');
const emailService = require('../../services/emailService');

// @desc    Subscribe to Newsletter / VIP Club
// @route   POST /api/newsletter/subscribe
const subscribe = async (req, res) => {
  try {
    const { email, source } = req.body;

    if (!email || !String(email).trim()) {
      return res.status(400).json({
        success: false,
        message: 'Vui lòng cung cấp địa chỉ email!'
      });
    }

    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    const cleanEmail = String(email).trim().toLowerCase();

    if (!emailRegex.test(cleanEmail)) {
      return res.status(400).json({
        success: false,
        message: 'Địa chỉ email không đúng định dạng. Vui lòng kiểm tra lại!'
      });
    }

    const clientIp = req.headers['x-forwarded-for'] || req.socket.remoteAddress || '';
    const result = dbStore.createSubscriber({
      email: cleanEmail,
      source: source || 'Tạp chí Blog',
      ip: clientIp
    });

    // Send real email via Gmail SMTP
    let emailSent = false;
    try {
      const mailRes = await emailService.sendNewsletterWelcomeEmail(
        cleanEmail,
        result.subscriber.voucherCode || 'ATELIER100',
        100000
      );
      emailSent = mailRes && mailRes.success;
      if (emailSent) {
        dbStore.updateSubscriber(result.subscriber.id, { lastEmailSentAt: new Date() });
      }
    } catch (e) {
      console.warn('[Newsletter] Email send warning:', e.message);
    }

    if (!result.isNew) {
      return res.status(200).json({
        success: true,
        isNew: false,
        emailSent,
        message: 'Email này đã là thành viên VIP của Atelier! Hệ thống vừa gửi lại mã ưu đãi ATELIER100 vào hộp thư của bạn.',
        voucherCode: 'ATELIER100',
        voucherValue: 100000,
        data: result.subscriber
      });
    }

    return res.status(201).json({
      success: true,
      isNew: true,
      emailSent,
      message: 'Chúc mừng bạn đã gia nhập VIP Club của Atelier! Mã ưu đãi 100.000đ: ATELIER100 đã được gửi đến hộp thư email của bạn.',
      voucherCode: 'ATELIER100',
      voucherValue: 100000,
      data: result.subscriber
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Lỗi khi xử lý đăng ký nhận bản tin',
      error: error.message
    });
  }
};

// @desc    Get all Subscribers (Admin)
// @route   GET /api/newsletter/subscribers
const getSubscribers = (req, res) => {
  try {
    const { source, search } = req.query;
    const subscribers = dbStore.getAllSubscribers({ source, search });
    const stats = dbStore.getSubscriberStats();

    return res.status(200).json({
      success: true,
      count: subscribers.length,
      stats,
      data: subscribers
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Lỗi khi tải danh sách người đăng ký',
      error: error.message
    });
  }
};

// @desc    Resend Voucher Email to a Subscriber (Admin Action)
// @route   POST /api/newsletter/subscribers/:id/resend
const resendVoucher = async (req, res) => {
  try {
    const { id } = req.params;
    const sub = dbStore.getSubscriberById(id);

    if (!sub) {
      return res.status(404).json({
        success: false,
        message: 'Không tìm thấy người đăng ký trong hệ thống.'
      });
    }

    const mailRes = await emailService.sendNewsletterWelcomeEmail(
      sub.email,
      sub.voucherCode || 'ATELIER100',
      sub.voucherValue || 100000
    );

    if (mailRes && mailRes.success) {
      dbStore.updateSubscriber(sub.id, { lastEmailSentAt: new Date() });
      return res.status(200).json({
        success: true,
        message: `Đã gửi thành công email chào mừng & mã voucher ATELIER100 tới ${sub.email}!`,
        messageId: mailRes.messageId
      });
    } else {
      return res.status(500).json({
        success: false,
        message: 'Lỗi khi gửi email qua SMTP: ' + (mailRes ? mailRes.error : 'Không rõ nguyên nhân')
      });
    }
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Lỗi khi gửi lại email voucher',
      error: error.message
    });
  }
};

// @desc    Toggle Subscriber Status (Active / Unsubscribed) (Admin Action)
// @route   PATCH /api/newsletter/subscribers/:id/toggle-status
const toggleStatus = (req, res) => {
  try {
    const { id } = req.params;
    const sub = dbStore.toggleSubscriberStatus(id);

    if (!sub) {
      return res.status(404).json({
        success: false,
        message: 'Không tìm thấy người đăng ký.'
      });
    }

    const statusLabel = sub.status === 'active' ? 'Đang Theo Dõi' : 'Tạm Dừng / Đã Hủy';
    return res.status(200).json({
      success: true,
      message: `Đã chuyển trạng thái của ${sub.email} thành "${statusLabel}" thành công!`,
      data: sub
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Lỗi khi cập nhật trạng thái',
      error: error.message
    });
  }
};

// @desc    Send Custom Marketing / Notification Email to Subscriber (Admin Action)
// @route   POST /api/newsletter/subscribers/:id/send-email
const sendDirectEmail = async (req, res) => {
  try {
    const { id } = req.params;
    const { subject, content } = req.body;

    const sub = dbStore.getSubscriberById(id);
    if (!sub) {
      return res.status(404).json({
        success: false,
        message: 'Không tìm thấy người đăng ký.'
      });
    }

    if (!content || !content.trim()) {
      return res.status(400).json({
        success: false,
        message: 'Vui lòng nhập nội dung email cần gửi!'
      });
    }

    const mailRes = await emailService.sendCustomNewsletterEmail(
      sub.email,
      subject || 'Thông Điệp Từ Atelier Accessories',
      content
    );

    if (mailRes && mailRes.success) {
      dbStore.updateSubscriber(sub.id, { lastEmailSentAt: new Date() });
      return res.status(200).json({
        success: true,
        message: `Đã gửi email thành công tới ${sub.email}!`
      });
    } else {
      return res.status(500).json({
        success: false,
        message: 'Không thể gửi email: ' + (mailRes ? mailRes.error : 'Lỗi SMTP')
      });
    }
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Lỗi khi gửi email cho khách',
      error: error.message
    });
  }
};

// @desc    Delete Subscriber (Admin)
// @route   DELETE /api/newsletter/subscribers/:id
const deleteSubscriber = (req, res) => {
  try {
    const { id } = req.params;
    const removed = dbStore.deleteSubscriber(id);

    if (!removed) {
      return res.status(404).json({
        success: false,
        message: 'Không tìm thấy người đăng ký để xóa.'
      });
    }

    return res.status(200).json({
      success: true,
      message: `Đã xóa email ${removed.email} khỏi danh sách nhận tin thành công!`,
      data: removed
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Lỗi khi xóa người đăng ký',
      error: error.message
    });
  }
};

// @desc    Export Subscribers to CSV (Admin)
// @route   GET /api/newsletter/export
const exportSubscribers = (req, res) => {
  try {
    const subscribers = dbStore.getAllSubscribers();
    let csv = '\uFEFFSTT,Email,Nguon Dang Ky,Ma Voucher,Ngay Dang Ky,Trang Thai\n';

    subscribers.forEach((s, idx) => {
      const date = new Date(s.createdAt).toLocaleDateString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' });
      const time = new Date(s.createdAt).toLocaleTimeString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', hour12: false });
      csv += `"${idx + 1}","${s.email}","${s.source || 'Website'}","${s.voucherCode || 'ATELIER100'}","${date} ${time}","${s.status || 'active'}"\n`;
    });

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="atelier-vip-subscribers.csv"');
    return res.status(200).send(csv);
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Lỗi khi xuất danh sách',
      error: error.message
    });
  }
};

module.exports = {
  subscribe,
  getSubscribers,
  resendVoucher,
  toggleStatus,
  sendDirectEmail,
  deleteSubscriber,
  exportSubscribers
};
