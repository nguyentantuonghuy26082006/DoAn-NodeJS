const Category = require("../../models/Category");
const dbStore = require("../../services/dbStore");

// @desc    Get all categories
// @route   GET /api/categories
const getCategories = (req, res) => {
  try {
    const categories = dbStore.getCategories();
    return res.status(200).json({
      success: true,
      data: categories,
    });
  } catch (error) {
    return res
      .status(500)
      .json({
        success: false,
        message: "Lỗi tải danh mục",
        error: error.message,
      });
  }
};

// @desc    Get category by ID or Slug
// @route   GET /api/categories/:id
const getCategoryById = (req, res) => {
  try {
    const { id } = req.params;
    let category = dbStore.getCategoryById(id);
    if (!category) {
      category = dbStore.getCategoryBySlug(id);
    }

    if (!category) {
      return res
        .status(404)
        .json({ success: false, message: "Không tìm thấy danh mục." });
    }

    return res.status(200).json({
      success: true,
      data: category,
    });
  } catch (error) {
    return res
      .status(500)
      .json({ success: false, message: "Lỗi máy chủ", error: error.message });
  }
};

// @desc    Create category (Admin only)
// @route   POST /api/categories
const createCategory = (req, res) => {
  try {
    const { name, description, image, icon, slug, order, isHidden } = req.body;
    const cleanName = String(name || "").trim();
    if (!cleanName) {
      return res
        .status(400)
        .json({ success: false, message: "Tên danh mục không được để trống." });
    }

    const dup = dbStore.findDuplicateCategory({ name: cleanName, slug });
    if (dup) {
      const msg = dup.isDeleted
        ? `Danh mục "${dup.conflict.name}" (slug: ${dup.conflict.slug}) đang nằm trong Thùng Rác. Vui lòng khôi phục từ Thùng Rác hoặc xóa vĩnh viễn trước khi tạo lại!`
        : `Tên danh mục hoặc đường dẫn (slug) đã trùng với danh mục "${dup.conflict.name}" (${dup.conflict.slug}). Vui lòng đặt tên khác.`;
      return res.status(409).json({
        success: false,
        code: dup.isDeleted ? "CATEGORY_IN_TRASH" : "CATEGORY_DUPLICATE",
        message: msg,
      });
    }

    const newCategory = dbStore.createCategory({
      name: cleanName,
      description,
      image,
      icon,
      slug,
      order,
      isHidden,
    });
    return res.status(201).json({
      success: true,
      message: "Tạo danh mục mới thành công!",
      data: newCategory,
    });
  } catch (error) {
    return res
      .status(500)
      .json({
        success: false,
        message: "Lỗi khi tạo danh mục",
        error: error.message,
      });
  }
};

// @desc    Update category (Admin only)
// @route   PUT /api/categories/:id
const updateCategory = (req, res) => {
  try {
    const { id } = req.params;
    const existing = dbStore.getCategoryById(id);
    if (!existing) {
      return res
        .status(404)
        .json({
          success: false,
          message: "Không tìm thấy danh mục để cập nhật.",
        });
    }

    const nextName =
      req.body.name !== undefined
        ? String(req.body.name || "").trim()
        : existing.name;
    if (req.body.name !== undefined && !nextName) {
      return res
        .status(400)
        .json({ success: false, message: "Tên danh mục không được để trống." });
    }
    const nextSlug =
      req.body.slug !== undefined
        ? String(req.body.slug || "").trim()
        : existing.slug;

    const dup = dbStore.findDuplicateCategory({
      name: nextName,
      slug: nextSlug,
      excludeId: existing.id,
    });
    if (dup) {
      const msg = dup.isDeleted
        ? `Danh mục "${dup.conflict.name}" (slug: ${dup.conflict.slug}) đang nằm trong Thùng Rác. Vui lòng khôi phục từ Thùng Rác hoặc xóa vĩnh viễn trước khi sử dụng tên/slug này!`
        : `Tên danh mục hoặc đường dẫn (slug) đã trùng với danh mục "${dup.conflict.name}" (${dup.conflict.slug}). Vui lòng đặt tên khác.`;
      return res.status(409).json({
        success: false,
        code: dup.isDeleted ? "CATEGORY_IN_TRASH" : "CATEGORY_DUPLICATE",
        message: msg,
      });
    }

    const updated = dbStore.updateCategory(id, req.body);
    if (!updated) {
      return res
        .status(404)
        .json({
          success: false,
          message: "Không tìm thấy danh mục để cập nhật.",
        });
    }

    return res.status(200).json({
      success: true,
      message: "Cập nhật danh mục thành công!",
      data: updated,
    });
  } catch (error) {
    return res
      .status(500)
      .json({
        success: false,
        message: "Lỗi khi cập nhật danh mục",
        error: error.message,
      });
  }
};

// @desc    Toggle category visibility (Admin only)
// @route   PATCH /api/categories/:id/toggle-visibility
const toggleCategoryVisibility = (req, res) => {
  try {
    const { id } = req.params;
    const category = dbStore.toggleCategoryVisibility(id);
    if (!category) {
      return res
        .status(404)
        .json({
          success: false,
          message: "Không tìm thấy danh mục để thay đổi trạng thái.",
        });
    }

    const statusText = category.isHidden
      ? "Đã tạm ẩn danh mục khỏi website"
      : "Đã mở hiển thị danh mục trên website";
    return res.status(200).json({
      success: true,
      message: statusText,
      data: category,
    });
  } catch (error) {
    return res
      .status(500)
      .json({
        success: false,
        message: "Lỗi khi đổi trạng thái hiển thị",
        error: error.message,
      });
  }
};

// @desc    Delete category (Admin only) - Supports soft-delete & permanent purge
// @route   DELETE /api/categories/:id
const deleteCategory = (req, res) => {
  try {
    const { id } = req.params;
    const category = dbStore.getCategoryById(id);
    if (!category) {
      return res
        .status(404)
        .json({ success: false, message: "Không tìm thấy danh mục để xóa." });
    }

    // Business Logic: Referential Integrity Check
    // If category has active products, block deletion to prevent orphaned products
    const activeProducts = dbStore
      .getProductsByCategoryId(category.id, category.slug)
      .filter((p) => !p.isDeleted);
    if (activeProducts.length > 0) {
      return res.status(400).json({
        success: false,
        hasProducts: true,
        productCount: activeProducts.length,
        message: `Không thể xóa danh mục "${category.name}" vì đang có ${activeProducts.length} mẫu sản phẩm bên trong. Vui lòng chuyển các sản phẩm này sang danh mục khác trước, hoặc sử dụng tính năng "Tạm Ẩn" danh mục!`,
      });
    }

    const isPermanent =
      req.query?.permanent === "true" || req.body?.permanent === true;
    if (isPermanent) {
      const deleted = dbStore.deleteCategory(id);
      if (!deleted) {
        return res
          .status(500)
          .json({
            success: false,
            message: "Không thể xóa vĩnh viễn danh mục.",
          });
      }
      return res.status(200).json({
        success: true,
        message: `Đã xóa vĩnh viễn danh mục "${category.name}" khỏi hệ thống!`,
      });
    }

    const result = dbStore.moveToTrashCategory(id);
    if (!result.success) {
      return res.status(400).json({ success: false, message: result.message });
    }

    return res.status(200).json({
      success: true,
      message: result.message,
      category: result.category,
    });
  } catch (error) {
    return res
      .status(500)
      .json({
        success: false,
        message: "Lỗi khi xóa danh mục",
        error: error.message,
      });
  }
};

// @desc    Restore category from trash (Admin only)
// @route   PATCH /api/categories/:id/restore
const restoreCategory = (req, res) => {
  try {
    const { id } = req.params;
    const result = dbStore.restoreCategory(id);
    if (!result.success) {
      return res.status(404).json({ success: false, message: result.message });
    }
    return res.status(200).json({
      success: true,
      message: result.message,
      category: result.category,
    });
  } catch (error) {
    return res
      .status(500)
      .json({
        success: false,
        message: "Lỗi khi khôi phục danh mục",
        error: error.message,
      });
  }
};

// @desc    Get all trashed categories (Admin only)
// @route   GET /api/categories/trash
const getTrashCategories = (req, res) => {
  try {
    const trash = dbStore.getTrashCategories();
    return res.status(200).json({
      success: true,
      count: trash.length,
      data: trash,
    });
  } catch (error) {
    return res
      .status(500)
      .json({
        success: false,
        message: "Lỗi khi tải thùng rác danh mục",
        error: error.message,
      });
  }
};

// @desc    Empty trash bin (Admin only)
// @route   DELETE /api/categories/trash/empty
const emptyTrashCategories = (req, res) => {
  try {
    const deleted = dbStore.emptyTrashCategories();
    return res.status(200).json({
      success: true,
      message: `Đã dọn sạch vĩnh viễn ${deleted.length} danh mục khỏi thùng rác.`,
      count: deleted.length,
    });
  } catch (error) {
    return res
      .status(500)
      .json({
        success: false,
        message: "Lỗi khi dọn thùng rác",
        error: error.message,
      });
  }
};

// @desc    Bulk delete categories
// @route   POST /api/categories/bulk-delete
const bulkDeleteCategories = (req, res) => {
  try {
    const { ids, permanent } = req.body || {};
    if (!Array.isArray(ids) || ids.length === 0) {
      return res
        .status(400)
        .json({
          success: false,
          message: "Vui lòng chọn ít nhất một danh mục.",
        });
    }
    const isPermanent = permanent === true || req.query?.permanent === "true";
    const results = [];
    const skipped = [];
    for (const id of ids) {
      const cat = dbStore.getCategoryById(id);
      if (!cat) continue;
      const prods = dbStore
        .getProductsByCategoryId(cat.id, cat.slug)
        .filter((p) => !p.isDeleted);
      if (prods.length > 0) {
        skipped.push({ name: cat.name, count: prods.length });
        continue;
      }
      if (isPermanent) {
        const ok = dbStore.deleteCategory(id);
        if (ok) results.push(id);
      } else {
        const r = dbStore.moveToTrashCategory(id);
        if (r.success) results.push(id);
      }
    }
    let msg = isPermanent
      ? `Đã xóa vĩnh viễn ${results.length} danh mục.`
      : `Đã chuyển ${results.length} danh mục vào Thùng Rác.`;
    if (skipped.length > 0) {
      msg += ` (Bỏ qua ${skipped.length} danh mục vì đang chứa sản phẩm: ${skipped.map((s) => `"${s.name}"`).join(", ")})`;
    }
    return res.status(200).json({
      success: true,
      message: msg,
      count: results.length,
      skippedCount: skipped.length,
    });
  } catch (error) {
    return res
      .status(500)
      .json({
        success: false,
        message: "Lỗi xử lý hàng loạt",
        error: error.message,
      });
  }
};

// @desc    Bulk restore categories
// @route   POST /api/categories/bulk-restore
const bulkRestoreCategories = (req, res) => {
  try {
    const { ids } = req.body || {};
    if (!Array.isArray(ids) || ids.length === 0) {
      return res
        .status(400)
        .json({
          success: false,
          message: "Vui lòng chọn ít nhất một danh mục.",
        });
    }
    const restored = [];
    for (const id of ids) {
      const r = dbStore.restoreCategory(id);
      if (r.success) restored.push(id);
    }
    return res.status(200).json({
      success: true,
      message: `Đã khôi phục ${restored.length} danh mục thành công!`,
      count: restored.length,
    });
  } catch (error) {
    return res
      .status(500)
      .json({
        success: false,
        message: "Lỗi khôi phục hàng loạt",
        error: error.message,
      });
  }
};

// @desc    Get all products in category (Admin quick-view & store)
// @route   GET /api/categories/:id/products
const getCategoryProducts = (req, res) => {
  try {
    const { id } = req.params;
    let category = dbStore.getCategoryById(id);
    if (!category) {
      category = dbStore.getCategoryBySlug(id);
    }

    if (!category) {
      return res
        .status(404)
        .json({ success: false, message: "Không tìm thấy danh mục yêu cầu." });
    }

    const products = dbStore.getProductsByCategoryId(
      category.id,
      category.slug,
    );
    return res.status(200).json({
      success: true,
      category,
      count: products.length,
      data: products,
    });
  } catch (error) {
    return res
      .status(500)
      .json({
        success: false,
        message: "Lỗi tải danh sách sản phẩm",
        error: error.message,
      });
  }
};

module.exports = {
  getCategories,
  getCategoryById,
  getCategoryProducts,
  getTrashCategories,
  createCategory,
  updateCategory,
  toggleCategoryVisibility,
  deleteCategory,
  restoreCategory,
  emptyTrashCategories,
  bulkDeleteCategories,
  bulkRestoreCategories,
};
