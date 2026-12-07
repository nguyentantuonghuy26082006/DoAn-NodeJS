const bcrypt = require('bcryptjs');
const User = require('../../models/User');
const dbStore = require('../../services/dbStore');
const orderWorkflow = require('../../utils/orderWorkflow');
const { resolveUploadedFileUrl } = require('../../middleware/upload');

// @desc    Get all users with optional filtering & analytics (Admin only)
// @route   GET /api/users
const getUsers = (req, res) => {
  try {
    const { search, role, status, authProvider } = req.query;
    const users = dbStore.getAllUsers({ search, role, status, authProvider });
    const stats = dbStore.getUserStats();

    return res.status(200).json({
      success: true,
      data: users,
      stats
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Lỗi tải danh sách người dùng', error: error.message });
  }
};

// @desc    Get single user details with order history (Admin only)
// @route   GET /api/users/:id
const getUserById = (req, res) => {
  try {
    const { id } = req.params;
    const user = dbStore.findUserById(id);
    if (!user) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy người dùng.' });
    }

    const { password: _, ...userWithoutPass } = user;
    const orders = dbStore.getOrdersByUserId(id);
    const totalSpent = orders.reduce((sum, o) => {
      const wf = orderWorkflow.classifyOrder(o);
      if (!wf.isClosed && !wf.needsReconciliation && wf.effectiveStatus !== 'awaiting_payment' && (!wf.isOnline || wf.isPaid)) {
        return sum + (Number(o.totalAmount) || 0);
      }
      return sum;
    }, 0);

    return res.status(200).json({
      success: true,
      data: {
        ...userWithoutPass,
        orders,
        ordersCount: orders.length,
        totalSpent
      }
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Lỗi máy chủ', error: error.message });
  }
};

// @desc    Create new user by Admin
// @route   POST /api/users
const createUser = async (req, res) => {
  try {
    const { name, email, password, role, phone, address, status, authProvider } = req.body;

    if (!name || !email || !password) {
      return res.status(400).json({
        success: false,
        message: 'Họ tên, email và mật khẩu là các trường bắt buộc.'
      });
    }

    if (password.length < 6) {
      return res.status(400).json({
        success: false,
        message: 'Mật khẩu phải có độ dài tối thiểu từ 6 ký tự.'
      });
    }

    const existingUser = dbStore.findUserByEmail(email);
    if (existingUser) {
      return res.status(409).json({
        success: false,
        message: `Địa chỉ email "${email}" đã tồn tại trên hệ thống!`
      });
    }

    const salt = await bcrypt.genSalt(10);
    const hashedPassword = await bcrypt.hash(password, salt);

    const availableRoles = dbStore.getRoles ? dbStore.getRoles().map(r => r.id) : ['admin', 'manager', 'support', 'user'];
    const validRoles = Array.from(new Set([...availableRoles, 'admin', 'manager', 'support', 'user']));
    const assignedRole = validRoles.includes(role) ? role : 'user';

    const newUser = dbStore.createUser({
      name: name.trim(),
      email: email.trim().toLowerCase(),
      password: hashedPassword,
      role: assignedRole,
      status: status === 'locked' ? 'locked' : 'active',
      authProvider: authProvider || 'local',
      phone: phone ? phone.trim() : '',
      address: address ? address.trim() : '',
      emailVerified: true,
      createdAt: new Date()
    });

    const { password: _, ...userWithoutPass } = newUser;
    return res.status(201).json({
      success: true,
      message: 'Tạo tài khoản người dùng mới thành công!',
      data: userWithoutPass
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Lỗi khi tạo người dùng', error: error.message });
  }
};

// @desc    Update user details (Admin only)
// @route   PUT /api/users/:id
const updateUser = async (req, res) => {
  try {
    const { id } = req.params;
    const { name, email, phone, address, role, status, newPassword } = req.body;

    const user = dbStore.findUserById(id);
    if (!user) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy người dùng.' });
    }

    // Protection: Prevent admin from locking or demoting self
    if (id === req.user.id) {
      if (status === 'locked') {
        return res.status(400).json({
          success: false,
          message: 'Bạn không thể tự khóa tài khoản của chính mình!'
        });
      }
      if (role && role !== 'admin') {
        return res.status(400).json({
          success: false,
          message: 'Bạn không thể tự hạ quyền Admin của chính mình!'
        });
      }
    }

    // Protection: Primary system admin root protection
    if (id === 'user_admin' && status === 'locked') {
      return res.status(400).json({
        success: false,
        message: 'Không thể khóa tài khoản Quản trị viên gốc của hệ thống!'
      });
    }

    const updateFields = {};
    if (name) updateFields.name = name.trim();
    if (phone !== undefined) updateFields.phone = phone.trim();
    if (address !== undefined) updateFields.address = address.trim();
    const availableRoles = dbStore.getRoles ? dbStore.getRoles().map(r => r.id) : ['admin', 'manager', 'support', 'user'];
    const validRoles = Array.from(new Set([...availableRoles, 'admin', 'manager', 'support', 'user']));
    if (role && validRoles.includes(role)) updateFields.role = role;
    if (status && ['active', 'locked'].includes(status)) updateFields.status = status;

    if (email && email.trim()) {
      const normalizedNewEmail = email.trim().toLowerCase();
      if (normalizedNewEmail !== (user.email || '').toLowerCase()) {
        if (user.authProvider === 'google' || user.googleId) {
          return res.status(400).json({
            success: false,
            message: 'Tài khoản đăng nhập bằng Google không thể thay đổi địa chỉ email hệ thống.'
          });
        }
        const existing = dbStore.findUserByEmail(normalizedNewEmail);
        if (existing && existing.id !== user.id) {
          return res.status(409).json({
            success: false,
            message: `Địa chỉ email "${normalizedNewEmail}" đã được sử dụng bởi một tài khoản khác!`
          });
        }
        updateFields.email = normalizedNewEmail;
      }
    }

    if (newPassword && newPassword.trim()) {
      if (user.authProvider === 'google' || user.googleId) {
        return res.status(400).json({
          success: false,
          message: 'Tài khoản này liên kết xác thực qua Google SSO và được bảo mật bởi Google. Bạn không thể thiết lập mật khẩu cục bộ cho tài khoản Google.'
        });
      }
      if (newPassword.trim().length < 6) {
        return res.status(400).json({
          success: false,
          message: 'Mật khẩu mới phải có tối thiểu 6 ký tự.'
        });
      }
      const salt = await bcrypt.genSalt(10);
      updateFields.password = await bcrypt.hash(newPassword.trim(), salt);
    }

    const updated = dbStore.updateUser(id, updateFields);
    const { password: _, ...userWithoutPass } = updated;

    return res.status(200).json({
      success: true,
      message: 'Cập nhật thông tin người dùng thành công!',
      data: userWithoutPass
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Lỗi máy chủ', error: error.message });
  }
};

// @desc    Toggle lock / active user status (Admin only)
// @route   PATCH /api/users/:id/status
const toggleUserStatus = (req, res) => {
  try {
    const { id } = req.params;

    if (id === req.user.id) {
      return res.status(400).json({
        success: false,
        message: 'Bạn không thể tự khóa tài khoản của chính mình!'
      });
    }

    if (id === 'user_admin') {
      return res.status(400).json({
        success: false,
        message: 'Không thể khóa tài khoản Quản trị viên gốc của hệ thống!'
      });
    }

    const updated = dbStore.toggleUserStatus(id);
    if (!updated) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy người dùng.' });
    }

    const statusText = updated.status === 'locked' ? 'Tạm khóa' : 'Mở khóa kích hoạt';
    return res.status(200).json({
      success: true,
      message: `Đã ${statusText} tài khoản người dùng thành công!`,
      status: updated.status
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Lỗi máy chủ', error: error.message });
  }
};

// @desc    Update user role (Admin only)
// @route   PATCH /api/users/:id/role
const updateUserRole = (req, res) => {
  try {
    const { id } = req.params;
    const { role } = req.body;

    const availableRoles = dbStore.getRoles ? dbStore.getRoles().map(r => r.id) : ['admin', 'manager', 'support', 'user'];
    const validRoles = Array.from(new Set([...availableRoles, 'admin', 'manager', 'support', 'user']));
    if (!validRoles.includes(role)) {
      return res.status(400).json({ 
        success: false, 
        message: `Vai trò không hợp lệ. Các vai trò được hỗ trợ: ${validRoles.join(', ')}.` 
      });
    }

    if (id === req.user.id && role !== 'admin') {
      return res.status(400).json({ success: false, message: 'Bạn không thể tự hạ quyền Admin của chính mình!' });
    }

    const updated = dbStore.updateUser(id, { role });
    if (!updated) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy người dùng.' });
    }

    const { password: _, ...userWithoutPass } = updated;
    return res.status(200).json({
      success: true,
      message: `Đã cập nhật vai trò người dùng thành: ${role.toUpperCase()}`,
      data: userWithoutPass
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Lỗi máy chủ', error: error.message });
  }
};

// @desc    Delete user safely (Admin only) - Supports soft delete to Trash & permanent delete
// @route   DELETE /api/users/:id
const deleteUser = (req, res) => {
  try {
    const { id } = req.params;
    if (req.user && (id === req.user.id || id === req.user._id)) {
      return res.status(400).json({ success: false, message: 'Bạn không thể tự xóa tài khoản của chính mình!' });
    }

    if (id === 'user_admin') {
      return res.status(400).json({ success: false, message: 'Không thể xóa tài khoản Quản trị viên gốc!' });
    }

    const isPermanent = req.query?.permanent === 'true' || req.body?.permanent === true;
    if (isPermanent) {
      const result = dbStore.deleteUser(id);
      if (!result.success) {
        return res.status(404).json({ success: false, message: result.message });
      }

      return res.status(200).json({
        success: true,
        message: 'Đã xóa vĩnh viễn tài khoản người dùng thành công khỏi hệ thống!',
        detachedOrdersCount: result.detachedOrdersCount
      });
    }

    const result = dbStore.moveToTrashUser(id);
    if (!result.success) {
      return res.status(400).json({ success: false, message: result.message });
    }

    return res.status(200).json({
      success: true,
      message: result.message,
      user: result.user
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Lỗi máy chủ', error: error.message });
  }
};

// @desc    Restore user from trash (Admin only)
// @route   PATCH /api/users/:id/restore
const restoreUser = (req, res) => {
  try {
    const { id } = req.params;
    const result = dbStore.restoreUser(id);
    if (!result.success) {
      return res.status(404).json({ success: false, message: result.message });
    }
    return res.status(200).json({
      success: true,
      message: result.message,
      user: result.user
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Lỗi máy chủ', error: error.message });
  }
};

// @desc    Get all trashed users (Admin only)
// @route   GET /api/users/trash
const getTrashUsers = (req, res) => {
  try {
    const trash = dbStore.getTrashUsers();
    return res.status(200).json({
      success: true,
      count: trash.length,
      data: trash
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Lỗi máy chủ', error: error.message });
  }
};

// @desc    Empty user trash bin (Admin only)
// @route   DELETE /api/users/trash/empty
const emptyTrashUsers = (req, res) => {
  try {
    const scope = req.query?.scope || 'all';
    const deleted = dbStore.emptyTrashUsers(scope);
    return res.status(200).json({
      success: true,
      message: `Đã dọn sạch vĩnh viễn ${deleted.length} tài khoản khỏi Thùng Rác.`,
      count: deleted.length
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Lỗi máy chủ', error: error.message });
  }
};

// @desc    Bulk delete users
// @route   POST /api/users/bulk-delete
const bulkDeleteUsers = (req, res) => {
  try {
    const { ids, permanent } = req.body || {};
    if (!Array.isArray(ids) || ids.length === 0) {
      return res.status(400).json({ success: false, message: 'Vui lòng chọn ít nhất một tài khoản.' });
    }
    const isPermanent = permanent === true || req.query?.permanent === 'true';
    const results = [];
    for (const id of ids) {
      if (req.user && (id === req.user.id || id === req.user._id)) continue;
      if (id === 'user_admin') continue;
      if (isPermanent) {
        const r = dbStore.deleteUser(id);
        if (r && r.success) results.push(id);
      } else {
        const r = dbStore.moveToTrashUser(id);
        if (r.success) results.push(id);
      }
    }
    return res.status(200).json({
      success: true,
      message: isPermanent ? `Đã xóa vĩnh viễn ${results.length} tài khoản.` : `Đã chuyển ${results.length} tài khoản vào Thùng Rác.`,
      count: results.length
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Lỗi xử lý hàng loạt', error: error.message });
  }
};

// @desc    Bulk restore users
// @route   POST /api/users/bulk-restore
const bulkRestoreUsers = (req, res) => {
  try {
    const { ids } = req.body || {};
    if (!Array.isArray(ids) || ids.length === 0) {
      return res.status(400).json({ success: false, message: 'Vui lòng chọn ít nhất một tài khoản.' });
    }
    const restored = [];
    for (const id of ids) {
      const r = dbStore.restoreUser(id);
      if (r.success) restored.push(id);
    }
    return res.status(200).json({
      success: true,
      message: `Đã khôi phục ${restored.length} tài khoản thành công!`,
      count: restored.length
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Lỗi khôi phục hàng loạt', error: error.message });
  }
};

// @desc    Upload & update user avatar using Multer
// @route   POST /api/users/avatar
const updateAvatar = (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({
        success: false,
        message: 'Vui lòng chọn một tệp hình ảnh để tải lên.'
      });
    }

    const avatarUrl = resolveUploadedFileUrl(req.file, 'avatars');
    const updated = dbStore.updateUser(req.user.id, { avatar: avatarUrl });

    if (!updated) {
      return res.status(404).json({
        success: false,
        message: 'Không tìm thấy thông tin tài khoản người dùng.'
      });
    }

    return res.status(200).json({
      success: true,
      message: 'Cập nhật ảnh đại diện thành công!',
      avatar: avatarUrl
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Lỗi khi tải ảnh đại diện lên máy chủ',
      error: error.message
    });
  }
};

// @desc    Reset avatar to default initials (NT, etc.)
// @route   POST /api/users/avatar/default
const resetAvatarToDefault = (req, res) => {
  try {
    const { generateInitialsAvatar } = require('../../utils/avatarHelper');
    const defaultAvatar = generateInitialsAvatar(req.user.name);
    const updated = dbStore.updateUser(req.user.id, { avatar: defaultAvatar });

    if (!updated) {
      return res.status(404).json({
        success: false,
        message: 'Không tìm thấy thông tin tài khoản.'
      });
    }

    return res.status(200).json({
      success: true,
      message: 'Đã khôi phục ảnh đại diện chữ mặc định!',
      avatar: defaultAvatar
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Lỗi khi khôi phục ảnh mặc định',
      error: error.message
    });
  }
};

module.exports = {
  getUsers,
  getUserById,
  getTrashUsers,
  createUser,
  updateUser,
  toggleUserStatus,
  updateUserRole,
  deleteUser,
  restoreUser,
  emptyTrashUsers,
  bulkDeleteUsers,
  bulkRestoreUsers,
  updateAvatar,
  resetAvatarToDefault
};
