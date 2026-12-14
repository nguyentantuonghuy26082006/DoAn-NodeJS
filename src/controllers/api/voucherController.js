const dbStore = require('../../services/dbStore');
const voucherService = require('../../services/voucherService');

// @desc    Public API: Get currently active & valid vouchers to display/suggest in Cart & Checkout
// @route   GET /api/vouchers/available
const getAvailableVouchers = (req, res) => {
  try {
    const email = req.query?.email || '';
    const phone = req.query?.phone || '';
    const vouchers = voucherService.getAvailableVouchersForCustomer({
      user: req.user || null,
      userId: req.user ? req.user.id : null,
      email,
      phone
    });
    res.set('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    return res.status(200).json({
      success: true,
      count: vouchers.length,
      data: vouchers
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Lỗi tải danh sách mã khuyến mãi công khai',
      error: error.message
    });
  }
};

// @desc    Admin: Get all active/inactive vouchers + stats
// @route   GET /api/vouchers
const getVouchers = (req, res) => {
  try {
    const { search, type, targetAudience, minTier, status } = req.query;
    const vouchers = dbStore.getAllVouchers({ search, type, targetAudience, minTier, status, includeDeleted: false });
    const stats = dbStore.getVoucherStats();

    return res.status(200).json({
      success: true,
      count: vouchers.length,
      stats,
      data: vouchers
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Lỗi tải danh sách voucher',
      error: error.message
    });
  }
};

// @desc    Admin: Get vouchers in trash bin
// @route   GET /api/vouchers/trash
const getTrashVouchers = (req, res) => {
  try {
    const trashVouchers = dbStore.getTrashVouchers();
    return res.status(200).json({
      success: true,
      count: trashVouchers.length,
      data: trashVouchers
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Lỗi tải thùng rác voucher',
      error: error.message
    });
  }
};

// @desc    Admin: Get voucher detail by ID
// @route   GET /api/vouchers/:id
const getVoucherById = (req, res) => {
  try {
    const voucher = dbStore.getVoucherById(req.params.id);
    if (!voucher) {
      return res.status(404).json({
        success: false,
        message: 'Không tìm thấy mã voucher.'
      });
    }
    return res.status(200).json({
      success: true,
      data: voucher
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Lỗi tải chi tiết voucher',
      error: error.message
    });
  }
};

// @desc    Admin: Create new voucher
// @route   POST /api/vouchers
const createVoucher = (req, res) => {
  try {
    const {
      code,
      name,
      description,
      type,
      value,
      maxDiscount,
      minOrderValue,
      usageLimit,
      perUserLimit,
      targetAudience,
      minTier,
      startDate,
      endDate,
      isActive
    } = req.body;

    if (!code || !String(code).trim()) {
      return res.status(400).json({
        success: false,
        message: 'Mã voucher không được để trống.'
      });
    }

    const newVoucher = dbStore.createVoucher({
      code,
      name,
      description,
      type,
      value,
      maxDiscount,
      minOrderValue,
      usageLimit,
      perUserLimit,
      targetAudience,
      minTier,
      startDate,
      endDate,
      isActive
    });

    return res.status(201).json({
      success: true,
      message: `Tạo mã voucher "${newVoucher.code}" thành công!`,
      data: newVoucher
    });
  } catch (error) {
    return res.status(400).json({
      success: false,
      message: error.message || 'Lỗi khi tạo voucher mới'
    });
  }
};

// @desc    Admin: Update existing voucher
// @route   PUT /api/vouchers/:id
const updateVoucher = (req, res) => {
  try {
    const updated = dbStore.updateVoucher(req.params.id, req.body);
    if (!updated) {
      return res.status(404).json({
        success: false,
        message: 'Không tìm thấy mã voucher để cập nhật.'
      });
    }

    return res.status(200).json({
      success: true,
      message: `Cập nhật mã voucher "${updated.code}" thành công!`,
      data: updated
    });
  } catch (error) {
    return res.status(400).json({
      success: false,
      message: error.message || 'Lỗi khi cập nhật voucher'
    });
  }
};

// @desc    Admin: Toggle active/paused state of voucher
// @route   PATCH /api/vouchers/:id/toggle
const toggleVoucherStatus = (req, res) => {
  try {
    const voucher = dbStore.toggleVoucherStatus(req.params.id);
    if (!voucher) {
      return res.status(404).json({
        success: false,
        message: 'Không tìm thấy mã voucher.'
      });
    }

    return res.status(200).json({
      success: true,
      message: voucher.isActive
        ? `Đã kích hoạt lại mã voucher "${voucher.code}"!`
        : `Đã tạm ngưng mã voucher "${voucher.code}"!`,
      data: voucher
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Lỗi khi đổi trạng thái voucher',
      error: error.message
    });
  }
};

// @desc    Admin: Restore voucher from trash
// @route   PATCH /api/vouchers/:id/restore
const restoreVoucher = (req, res) => {
  try {
    const result = dbStore.restoreVoucher(req.params.id);
    if (!result.success) {
      return res.status(404).json(result);
    }

    return res.status(200).json({
      success: true,
      message: result.message,
      data: result.voucher
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Lỗi khi khôi phục voucher',
      error: error.message
    });
  }
};

// @desc    Admin: Move voucher to trash or permanently delete
// @route   DELETE /api/vouchers/:id
const deleteVoucher = (req, res) => {
  try {
    const { id } = req.params;
    const isPermanent = req.query.permanent === 'true';

    if (isPermanent) {
      const ok = dbStore.deleteVoucher(id);
      if (!ok) {
        return res.status(404).json({
          success: false,
          message: 'Không tìm thấy mã voucher cần xóa vĩnh viễn.'
        });
      }
      return res.status(200).json({
        success: true,
        message: 'Đã xóa vĩnh viễn mã voucher khỏi hệ thống.'
      });
    }

    const result = dbStore.moveToTrashVoucher(id);
    if (!result.success) {
      return res.status(404).json(result);
    }

    return res.status(200).json({
      success: true,
      message: result.message,
      data: result.voucher
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Lỗi khi xóa voucher',
      error: error.message
    });
  }
};

// @desc    Admin: Empty trash bin for vouchers
// @route   DELETE /api/vouchers/trash/empty
const emptyTrashVouchers = (req, res) => {
  try {
    const deleted = dbStore.emptyTrashVouchers();
    return res.status(200).json({
      success: true,
      message: `Đã xóa vĩnh viễn ${deleted.length} mã voucher trong Thùng Rác!`,
      count: deleted.length
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Lỗi khi dọn sạch thùng rác voucher',
      error: error.message
    });
  }
};

module.exports = {
  getAvailableVouchers,
  getVouchers,
  getTrashVouchers,
  getVoucherById,
  createVoucher,
  updateVoucher,
  toggleVoucherStatus,
  restoreVoucher,
  deleteVoucher,
  emptyTrashVouchers
};

