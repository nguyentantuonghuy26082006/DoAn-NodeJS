const dbStore = require('../../services/dbStore');
const emailService = require('../../services/emailService');

// @desc    Subscribe to Newsletter / VIP Club
// @route   POST /api/newsletter/subscribe
const subscribe = async (req, res) => {
  const { email, source } = req.body || {};
  const cleanEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
  if (!cleanEmail) {
    return res.status(400).json({
      success: false,
      message: 'Vui lòng cung cấp địa chỉ email!'
    });
  }

  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  if (cleanEmail.length > 254 || !emailRegex.test(cleanEmail)) {
    return res.status(400).json({
      success: false,
      message: 'Địa chỉ email không đúng định dạng. Vui lòng kiểm tra lại!'
    });
  }

  let result;
  try {
    result = await dbStore.createSubscriber({ email: cleanEmail, source, ip: req.ip || '' });
  } catch (error) {
    console.error('[Newsletter] Subscription persistence failed:', error.code || error.name);
    return res.status(503).json({
      success: false,
      message: 'Chưa lưu được đăng ký nhận bản tin. Vui lòng thử lại sau.'
    });
  }

  const { subscriber, isNew } = result;
  const voucherCode = subscriber.voucherCode || 'ATELIER100';
  const voucherValue = Number(subscriber.voucherValue) || 100000;
  if (!isNew) {
    if (subscriber.status === 'unsubscribed') {
      return res.status(200).json({
        success: true,
        isNew: false,
        emailSent: false,
        message: 'Email này đang tạm dừng nhận bản tin. Vui lòng liên hệ Atelier nếu bạn muốn bật lại.'
      });
    }
    return res.status(200).json({
      success: true,
      isNew: false,
      emailSent: false,
      message: 'Email này đã đăng ký nhận bản tin VIP Atelier.',
      voucherCode,
      voucherValue
    });
  }

  let emailSent = false;
  try {
    const mailResult = await emailService.sendNewsletterWelcomeEmail(cleanEmail, voucherCode, voucherValue);
    emailSent = Boolean(mailResult && mailResult.success);
    if (emailSent) {
      dbStore.updateSubscriber(subscriber.id, { lastEmailSentAt: new Date() });
    }
  } catch (error) {
    console.warn('[Newsletter] Welcome email warning:', emailService.formatSmtpError(error));
  }

  return res.status(201).json({
    success: true,
    isNew: true,
    emailSent,
    message: emailSent
      ? `Đăng ký bản tin VIP thành công! Mã ưu đãi ${voucherCode} đã được gửi đến email của bạn.`
      : `Đăng ký bản tin VIP thành công. Email chào mừng chưa gửi được. Mã ưu đãi của bạn là ${voucherCode}.`,
    voucherCode,
    voucherValue
  });
};

// @desc    Get all Subscribers (Admin)
// @route   GET /api/newsletter/subscribers
const getSubscribers = async (req, res) => {
  try {
    const { source, search } = req.query;
    const { subscribers, stats } = await dbStore.getSubscriberList({ source, search });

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
    const sub = await dbStore.findNewsletterSubscriberById(id);

    if (!sub) {
      return res.status(404).json({
        success: false,
        message: 'Không tìm thấy người đăng ký trong hệ thống.'
      });
    }

    const voucherCode = sub.voucherCode || 'ATELIER100';
    const mailRes = await emailService.sendNewsletterWelcomeEmail(
      sub.email,
      voucherCode,
      sub.voucherValue || 100000
    );

    if (mailRes && mailRes.success) {
      dbStore.updateSubscriber(sub.id, { lastEmailSentAt: new Date() });
      return res.status(200).json({
        success: true,
        message: `Đã gửi thành công email chào mừng & mã voucher ${voucherCode} tới ${sub.email}!`,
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
const toggleStatus = async (req, res) => {
  try {
    const { id } = req.params;
    const sub = await dbStore.toggleSubscriberStatus(id);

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

    const sub = await dbStore.findNewsletterSubscriberById(id);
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
const deleteSubscriber = async (req, res) => {
  try {
    const { id } = req.params;
    const removed = await dbStore.deleteSubscriber(id);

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
const exportSubscribers = async (req, res) => {
  try {
    const { subscribers } = await dbStore.getSubscriberList();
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
