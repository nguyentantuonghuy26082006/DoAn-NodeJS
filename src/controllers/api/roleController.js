const dbStore = require('../../services/dbStore');

// GET /api/roles
const getRoles = (req, res) => {
  try {
    const roles = dbStore.getRoles();
    const modules = dbStore.getAllModules();
    return res.status(200).json({
      success: true,
      data: {
        roles,
        modules
      }
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

// GET /api/roles/modules
const getModules = (req, res) => {
  try {
    const modules = dbStore.getAllModules();
    return res.status(200).json({ success: true, data: modules });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

// PATCH /api/roles/:id/permissions
const updatePermissions = (req, res) => {
  try {
    const { id } = req.params;
    const { permissions } = req.body;

    if (!Array.isArray(permissions)) {
      return res.status(400).json({ success: false, message: 'Danh sách quyền hạn (permissions) phải là một mảng.' });
    }

    const updatedRole = dbStore.updateRolePermissions(id, permissions);
    return res.status(200).json({
      success: true,
      message: `Đã cập nhật phân quyền cho vai trò [${updatedRole.name}] thành công!`,
      data: updatedRole
    });
  } catch (error) {
    return res.status(400).json({ success: false, message: error.message });
  }
};

// POST /api/roles/:id/toggle-module
const toggleModulePermission = (req, res) => {
  try {
    const { id } = req.params;
    const { module: moduleName, enabled } = req.body;

    if (!moduleName) {
      return res.status(400).json({ success: false, message: 'Tên phân hệ không được để trống.' });
    }

    const currentPermissions = dbStore.getRolePermissions(id);
    let newPermissions = [...currentPermissions];

    if (enabled) {
      if (!newPermissions.includes(moduleName)) {
        newPermissions.push(moduleName);
      }
    } else {
      newPermissions = newPermissions.filter(p => p !== moduleName);
    }

    const updatedRole = dbStore.updateRolePermissions(id, newPermissions);
    return res.status(200).json({
      success: true,
      message: enabled 
        ? `Đã cấp quyền [${moduleName}] cho vai trò [${updatedRole.name}].` 
        : `Đã thu hồi quyền [${moduleName}] khỏi vai trò [${updatedRole.name}].`,
      data: updatedRole
    });
  } catch (error) {
    return res.status(400).json({ success: false, message: error.message });
  }
};

// POST /api/roles
const createRole = (req, res) => {
  try {
    const { id, name, description, badgeColor, permissions } = req.body;
    if (!id || !name) {
      return res.status(400).json({ success: false, message: 'Mã vai trò và Tên vai trò là bắt buộc.' });
    }

    const newRole = dbStore.createRole({ id, name, description, badgeColor, permissions });
    return res.status(201).json({
      success: true,
      message: `Đã tạo vai trò mới [${newRole.name}] thành công!`,
      data: newRole
    });
  } catch (error) {
    return res.status(400).json({ success: false, message: error.message });
  }
};

// DELETE /api/roles/:id
const deleteRole = (req, res) => {
  try {
    const { id } = req.params;
    dbStore.deleteRole(id);
    return res.status(200).json({
      success: true,
      message: `Đã xóa vai trò [${id}] thành công. Tất cả nhân sự thuộc vai trò này đã được chuyển về Khách hàng.`
    });
  } catch (error) {
    return res.status(400).json({ success: false, message: error.message });
  }
};

// POST /api/roles/reset-default
const resetDefaultRoles = (req, res) => {
  try {
    const roles = dbStore.resetDefaultPermissions();
    return res.status(200).json({
      success: true,
      message: 'Đã khôi phục ma trận phân quyền về chuẩn mặc định ban đầu của hệ thống thành công!',
      data: roles
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

module.exports = {
  getRoles,
  getModules,
  updatePermissions,
  toggleModulePermission,
  createRole,
  deleteRole,
  resetDefaultRoles
};

