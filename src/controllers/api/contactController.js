const dbStore = require('../../services/dbStore');
const emailService = require('../../services/emailService');

// @desc    Submit public contact/inquiry form
// @route   POST /api/contacts
const createContact = async (req, res) => {
  try {
    const { name, email, phone, topic, message } = req.body;

    if (!name || !name.trim()) {
      return res.status(400).json({ success: false, message: 'Vui lòng nhập họ và tên của bạn.' });
    }
    if (!email || !email.trim()) {
      return res.status(400).json({ success: false, message: 'Vui lòng nhập địa chỉ email.' });
    }
    if (!phone || !phone.trim()) {
      return res.status(400).json({ success: false, message: 'Vui lòng nhập số điện thoại liên hệ.' });
    }
    if (!message || !message.trim()) {
      return res.status(400).json({ success: false, message: 'Vui lòng nhập nội dung chi tiết câu hỏi của bạn.' });
    }

    const contact = dbStore.createContact({ name, email, phone, topic, message });

    // Await email dispatch before finishing HTTP response so serverless Lambdas do not freeze early
    const [customerRes, adminRes] = await Promise.allSettled([
      emailService.sendContactCustomerConfirmation(contact),
      emailService.sendAdminContactNotification(contact)
    ]);
    const emailSent = customerRes.status === 'fulfilled' && Boolean(customerRes.value && customerRes.value.success);
    const adminNotified = adminRes.status === 'fulfilled' && Boolean(adminRes.value && adminRes.value.success);
    console.log('[ContactController] 📧 Email dispatch status:', { emailSent, adminNotified });

    return res.status(201).json({
      success: true,
      emailSent,
      adminNotified,
      message: emailSent
        ? 'Cảm ơn bạn! Yêu cầu liên hệ đã được gửi đến ban quản trị Atelier. Chúng tôi đã gửi email xác nhận cho bạn.'
        : 'Cảm ơn bạn! Yêu cầu liên hệ đã được ghi nhận vào hệ thống Atelier. Đội ngũ CSKH sẽ sớm liên hệ lại qua SĐT/Email của bạn.',
      data: contact
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Lỗi máy chủ khi gửi liên hệ', error: error.message });
  }
};

// @desc    Get all contacts (Admin only)
// @route   GET /api/contacts
const getContacts = (req, res) => {
  try {
    const { status, search } = req.query;
    let contacts = dbStore.getAllContacts(false);

    if (status && status !== 'all') {
      contacts = contacts.filter(c => c.status === status);
    }

    if (search && search.trim()) {
      const q = search.trim().toLowerCase();
      contacts = contacts.filter(c =>
        (c.name && c.name.toLowerCase().includes(q)) ||
        (c.email && c.email.toLowerCase().includes(q)) ||
        (c.phone && c.phone.includes(q)) ||
        (c.message && c.message.toLowerCase().includes(q)) ||
        (c.topicLabel && c.topicLabel.toLowerCase().includes(q))
      );
    }

    const stats = dbStore.getContactStats();

    return res.status(200).json({
      success: true,
      count: contacts.length,
      stats,
      data: contacts
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Lỗi tải danh sách liên hệ', error: error.message });
  }
};

// @desc    Get trashed contacts (Admin only)
// @route   GET /api/contacts/trash
const getTrashContacts = (req, res) => {
  try {
    const trash = dbStore.getTrashContacts();
    return res.status(200).json({
      success: true,
      count: trash.length,
      data: trash
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Lỗi tải thùng rác liên hệ', error: error.message });
  }
};

// @desc    Get contact details by ID (Admin only)
// @route   GET /api/contacts/:id
const getContactById = (req, res) => {
  try {
    const { id } = req.params;
    const contact = dbStore.getContactById(id);
    if (!contact) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy thông tin liên hệ.' });
    }
    return res.status(200).json({
      success: true,
      data: contact
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Lỗi máy chủ', error: error.message });
  }
};

// @desc    Update contact status (Admin only)
// @route   PATCH /api/contacts/:id/status
const updateContactStatus = (req, res) => {
  try {
    const { id } = req.params;
    const { status } = req.body;
    const result = dbStore.updateContactStatus(id, status);
    if (!result.success) {
      return res.status(400).json({ success: false, message: result.message });
    }
    return res.status(200).json({
      success: true,
      message: result.message,
      data: result.contact
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Lỗi cập nhật trạng thái', error: error.message });
  }
};

// @desc    Reply to customer via Email (Admin only)
// @route   POST /api/contacts/:id/reply
const replyContact = async (req, res) => {
  try {
    const { id } = req.params;
    const { replyContent, sendEmail = true } = req.body;

    if (!replyContent || !replyContent.trim()) {
      return res.status(400).json({ success: false, message: 'Vui lòng nhập nội dung phản hồi cho khách hàng.' });
    }

    const contact = dbStore.getContactById(id);
    if (!contact) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy yêu cầu liên hệ.' });
    }

    const adminName = req.user?.name || 'Quản Trị Viên (Admin)';
    let emailSent = false;
    let emailError = null;

    if (sendEmail) {
      try {
        const mailRes = await emailService.sendContactReply(
          contact.email,
          contact.name,
          contact.message,
          replyContent,
          adminName,
          contact.topicLabel
        );
        emailSent = !!mailRes.success;
        if (!emailSent) emailError = mailRes.error;
      } catch (e) {
        emailError = emailService.formatSmtpError(e);
        console.error('[ContactController] Lỗi khi gửi email:', emailError);
      }
    }

    const result = dbStore.replyContact(id, replyContent, adminName, emailSent);

    return res.status(200).json({
      success: true,
      message: emailSent
        ? `Đã lưu phản hồi và gửi email thành công tới ${contact.email}!`
        : `Đã lưu phản hồi vào hệ thống (Email không gửi được: ${emailError || 'chưa gửi'}).`,
      emailSent,
      data: result.contact
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Lỗi phản hồi liên hệ', error: error.message });
  }
};

// @desc    Delete contact (Admin only) - soft-delete by default, permanent purge with ?permanent=true
// @route   DELETE /api/contacts/:id
const deleteContact = (req, res) => {
  try {
    const { id } = req.params;
    const contact = dbStore.getContactById(id);
    if (!contact) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy liên hệ cần xóa.' });
    }

    const isPermanent = req.query?.permanent === 'true' || req.body?.permanent === true;
    if (isPermanent) {
      const deleted = dbStore.deleteContact(id);
      if (!deleted) {
        return res.status(500).json({ success: false, message: 'Không thể xóa vĩnh viễn liên hệ.' });
      }
      return res.status(200).json({
        success: true,
        message: `Đã xóa vĩnh viễn yêu cầu liên hệ của "${contact.name}" khỏi cơ sở dữ liệu!`
      });
    }

    const result = dbStore.moveToTrashContact(id);
    if (!result.success) {
      return res.status(400).json({ success: false, message: result.message });
    }

    return res.status(200).json({
      success: true,
      message: result.message,
      data: result.contact
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Lỗi xóa liên hệ', error: error.message });
  }
};

// @desc    Restore contact from trash (Admin only)
// @route   POST / PATCH /api/contacts/:id/restore
const restoreContact = (req, res) => {
  try {
    const { id } = req.params;
    const result = dbStore.restoreContact(id);
    if (!result.success) {
      return res.status(404).json({ success: false, message: result.message });
    }
    return res.status(200).json({
      success: true,
      message: result.message,
      data: result.contact
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Lỗi khôi phục liên hệ', error: error.message });
  }
};

// @desc    Empty trash bin (Admin only)
// @route   DELETE /api/contacts/trash/empty
const emptyTrashContacts = (req, res) => {
  try {
    const deleted = dbStore.emptyTrashContacts();
    return res.status(200).json({
      success: true,
      message: `Đã dọn sạch vĩnh viễn ${deleted.length} yêu cầu liên hệ khỏi thùng rác.`,
      count: deleted.length
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Lỗi dọn thùng rác', error: error.message });
  }
};

module.exports = {
  createContact,
  getContacts,
  getTrashContacts,
  getContactById,
  updateContactStatus,
  replyContact,
  deleteContact,
  restoreContact,
  emptyTrashContacts
};

