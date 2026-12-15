const Product = require('../../models/Product');
const Category = require('../../models/Category');
const dbStore = require('../../services/dbStore');
const pricingPolicy = require('../../utils/pricingPolicy');
const sizeCatalog = require('../../utils/sizeCatalog');
const stockAlertStore = require('../../services/stockAlertStore');
const inventoryLogStore = require('../../services/inventoryLogStore');
const priceHistoryStore = require('../../services/priceHistoryStore');
const compareHelper = require('../../utils/compareHelper');
const { resolveUploadedFileUrl } = require('../../middleware/upload');

/**
 * Normalize product discount & Flash Sale invariant:
 * - Minimum discount threshold to enter Flash Sale is 15% (exact floor, no rounding loophole).
 * - Discounts 0% or 1%-14% force isSale=false (1%-14% are displayed as regular discounts).
 * - Discounts >= 15% compute exact discount %, preserve explicit isSale or default true on create.
 */
function normalizePricingAndSale(body = {}, existingProduct = null) {
  const normalized = { ...body };
  const hasVariants =
    body.hasVariants !== undefined
      ? Boolean(body.hasVariants)
      : Boolean(existingProduct && existingProduct.hasVariants);
  const hasSizes =
    body.hasSizes !== undefined
      ? Boolean(body.hasSizes)
      : Boolean(existingProduct && existingProduct.hasSizes);

  normalized.hasVariants = hasVariants;
  normalized.hasSizes = hasSizes;
  normalized.sizeType = String(body.sizeType || existingProduct?.sizeType || 'custom').trim() || 'custom';
  normalized.sizeLabel = String(body.sizeLabel || existingProduct?.sizeLabel || 'Kích thước / Size').trim() || 'Kích thước / Size';
  normalized.sizeGuide = body.sizeGuide !== undefined ? String(body.sizeGuide || '').trim() : String(existingProduct?.sizeGuide || '');

  const rawVariants = Array.isArray(body.variants)
    ? body.variants
    : Array.isArray(existingProduct?.variants)
      ? existingProduct.variants
      : [];

  let cleanedVariants = [];
  if (hasVariants && rawVariants.length > 0) {
    cleanedVariants = rawVariants.map(v => {
      const sz = hasSizes ? String(v.size || '').trim() : '';
      const colorName = String(v.colorName || '').trim() || (sz ? String(v.name || '').split('/')[0].trim() : String(v.name || '').trim());
      return {
        ...v,
        colorName,
        size: sz,
        name: sizeCatalog.composeVariantDisplayName(colorName, sz, v.name)
      };
    });
    normalized.variants = cleanedVariants;
  }

  let normalizedSizes = [];
  if (hasSizes) {
    const rawSizes = Array.isArray(body.sizes)
      ? body.sizes
      : Array.isArray(existingProduct?.sizes)
        ? existingProduct.sizes
        : [];
    if (hasVariants && cleanedVariants.length > 0) {
      const orderedNames = rawSizes.map(s => (typeof s === 'string' ? s : s && s.name)).filter(Boolean);
      normalizedSizes = sizeCatalog.buildSizeSummaryFromVariants(cleanedVariants, orderedNames);
    } else {
      normalizedSizes = sizeCatalog.normalizeSizeOptions(rawSizes);
    }
    normalized.sizes = normalizedSizes;
  } else {
    normalized.sizes = [];
  }

  const effectiveObj = {
    hasVariants,
    variants: cleanedVariants,
    hasSizes,
    sizes: normalizedSizes,
    price: body.price !== undefined ? Number(body.price) || 0 : Number(existingProduct?.price) || 0,
    originalPrice:
      body.originalPrice !== undefined
        ? Number(body.originalPrice) || 0
        : Number(existingProduct?.originalPrice) || 0
  };

  if (hasVariants && effectiveObj.variants.length > 0) {
    const validVars = effectiveObj.variants.filter(v => v && Number(v.price) > 0);
    if (validVars.length > 0) {
      const cheapest = validVars.reduce((best, cur) =>
        Number(cur.price) < Number(best.price) ? cur : best
      );
      normalized.price = Number(cheapest.price);
      normalized.originalPrice = Number(cheapest.originalPrice) || Number(cheapest.price);
    }
  } else if (!hasVariants && hasSizes && normalizedSizes.length > 0) {
    normalized.stock = normalizedSizes.reduce((s, x) => s + (Number(x.stock) || 0), 0);
  }

  const computedDiscount = pricingPolicy.getProductMaxDiscountPercent(effectiveObj);

  if (computedDiscount <= 0) {
    normalized.discount = 0;
    normalized.isSale = false;
  } else if (computedDiscount < pricingPolicy.FLASH_SALE_MIN_DISCOUNT_PERCENT) {
    normalized.discount = computedDiscount;
    normalized.isSale = false;
  } else {
    normalized.discount = computedDiscount;
    if (body.isSale !== undefined) {
      normalized.isSale = Boolean(body.isSale);
    } else if (!existingProduct) {
      normalized.isSale = true;
    } else {
      normalized.isSale = Boolean(existingProduct.isSale);
    }
  }

  return normalized;
}

// @desc    Live autocomplete search suggestions (Tiki-style relevance)
// @route   GET /api/products/suggest
const suggestProducts = (req, res) => {
  try {
    const q = String(req.query.q || req.query.search || '').trim().slice(0, 100);
    const limit = Math.min(10, Math.max(1, Number(req.query.limit) || 6));
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    const data = dbStore.suggestProducts(q, { limit });
    return res.status(200).json({
      success: true,
      data
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Lỗi gợi ý tìm kiếm sản phẩm',
      error: error.message
    });
  }
};

// @desc    Get all products with Search, Filter, Sort & Pagination
// @route   GET /api/products
const getProducts = (req, res) => {
  try {
    const { search, category, sort, page = 1, limit = 12, priceMin, priceMax, isSale, isFeatured } = req.query;
    const cleanSearch = String(search || '').trim().slice(0, 100);

    const data = dbStore.getProducts({
      search: cleanSearch,
      category,
      sort,
      page: Number(page),
      limit: Number(limit),
      priceMin,
      priceMax,
      isSale: isSale === 'true',
      isFeatured: isFeatured === 'true'
    });

    return res.status(200).json({
      success: true,
      data: data.products,
      pagination: data.pagination
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Lỗi tải danh sách sản phẩm', error: error.message });
  }
};

// @desc    Get single product by ID or Slug
// @route   GET /api/products/:id
const getProductById = (req, res) => {
  try {
    const { id } = req.params;
    let product = dbStore.getProductById(id);
    if (!product) {
      product = dbStore.getProductBySlug(id);
    }

    if (!product) {
      return res.status(404).json({
        success: false,
        message: 'Không tìm thấy sản phẩm yêu cầu.'
      });
    }

    const reviews = dbStore.getReviewsByProductId(product.id);

    return res.status(200).json({
      success: true,
      data: {
        ...product,
        reviews
      }
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Lỗi máy chủ', error: error.message });
  }
};

// @desc    Create new product (Admin only)
// @route   POST /api/products
const createProduct = async (req, res) => {
  try {
    const cleanName = String(req.body.name || '').trim();
    if (!cleanName) {
      return res.status(400).json({
        success: false,
        message: 'Tên sản phẩm không được để trống.'
      });
    }

    const cleanDesc = String(req.body.description || '').trim();
    if (!cleanDesc) {
      return res.status(400).json({
        success: false,
        message: 'Mô tả sản phẩm không được để trống.'
      });
    }

    let category = null;
    if (req.body.category) {
      category = dbStore.getCategoryById(req.body.category) || dbStore.getCategoryBySlug(req.body.category);
      if (!category || category.isDeleted) {
        return res.status(400).json({
          success: false,
          message: 'Danh mục sản phẩm không tồn tại hoặc đã bị xóa.'
        });
      }
    }
    const categoryName = category ? category.name : 'Phụ kiện';
    const categorySlug = category ? category.slug : '';

    const normalizedPayload = normalizePricingAndSale(req.body, null);
    normalizedPayload.name = cleanName;
    normalizedPayload.description = cleanDesc;
    const rawImages = Array.isArray(normalizedPayload.images)
      ? normalizedPayload.images.map(img => String(img || '').trim()).filter(Boolean)
      : [];
    normalizedPayload.images = rawImages.length > 0 ? rawImages : ['/images/placeholder-accessory.svg'];

    const newProduct = dbStore.createProduct(
      {
        ...normalizedPayload,
        categoryName,
        categorySlug
      },
      {
        actor: req.user,
        priceChangeReason: req.body?.priceChangeReason || ''
      }
    );

    await Promise.allSettled([
      inventoryLogStore.flushPendingWrites(),
      priceHistoryStore.flushPendingWrites()
    ]);

    return res.status(201).json({
      success: true,
      message: 'Tạo sản phẩm thành công!',
      data: newProduct
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Lỗi khi tạo sản phẩm', error: error.message });
  }
};

// @desc    Update product (Admin only)
// @route   PUT /api/products/:id
const updateProduct = async (req, res) => {
  try {
    const { id } = req.params;
    const existing = dbStore.getProductById(id);
    if (!existing) {
      return res.status(404).json({
        success: false,
        message: 'Không tìm thấy sản phẩm để cập nhật.'
      });
    }

    let updatePayload = normalizePricingAndSale(req.body, existing);
    if (req.body.category) {
      const category = dbStore.getCategoryById(req.body.category) || dbStore.getCategoryBySlug(req.body.category);
      if (category) {
        updatePayload.category = category.id;
        updatePayload.categoryName = category.name;
        updatePayload.categorySlug = category.slug;
      }
    }

    const updated = dbStore.updateProduct(id, updatePayload, {
      actor: req.user,
      stockChangeReason: req.body?.stockChangeReason || '',
      priceChangeReason: req.body?.priceChangeReason || ''
    });

    if (!updated) {
      return res.status(404).json({
        success: false,
        message: 'Không tìm thấy sản phẩm để cập nhật.'
      });
    }

    const [, , notifySettled] = await Promise.allSettled([
      inventoryLogStore.flushPendingWrites(),
      priceHistoryStore.flushPendingWrites(),
      stockAlertStore.flushPendingNotifications(8000)
    ]);
    const notifyRes =
      notifySettled && notifySettled.status === 'fulfilled' && notifySettled.value
        ? notifySettled.value
        : { sentCount: 0, failedCount: 0 };
    const sentCount = Number(notifyRes && notifyRes.sentCount) || 0;

    return res.status(200).json({
      success: true,
      message:
        'Cập nhật sản phẩm thành công!' +
        (sentCount > 0 ? ` (Đã gửi email thông báo có hàng lại cho ${sentCount} khách đăng ký!)` : ''),
      restockNotificationsSent: sentCount,
      data: updated
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Lỗi khi cập nhật sản phẩm', error: error.message });
  }
};

// @desc    Delete product (Admin only) - Supports soft-delete & permanent purge
// @route   DELETE /api/products/:id
const deleteProduct = (req, res) => {
  try {
    const { id } = req.params;
    const product = dbStore.getProductById(id);
    if (!product) {
      return res.status(404).json({
        success: false,
        message: 'Không tìm thấy sản phẩm để xóa.'
      });
    }

    const isPermanent = req.query?.permanent === 'true' || req.body?.permanent === true;

    // Check if product has historical orders
    const allOrders = dbStore.getAllOrders();
    const relatedOrders = allOrders.filter(o =>
      (o.items || []).some(it => String(it.productId) === String(product.id) || String(it.id) === String(product.id))
    );

    if (isPermanent) {
      // Enterprise standard: Never hard-delete products that exist in historical customer orders
      if (relatedOrders.length > 0) {
        return res.status(400).json({
          success: false,
          hasOrders: true,
          orderCount: relatedOrders.length,
          message: `Không thể xóa vĩnh viễn sản phẩm "${product.name}" khỏi cơ sở dữ liệu vì đã phát sinh ${relatedOrders.length} đơn hàng trong lịch sử. Vui lòng lưu trữ sản phẩm trong Thùng Rác để bảo toàn lịch sử hóa đơn kế toán!`
        });
      }

      const deleted = dbStore.deleteProduct(id);
      if (!deleted) {
        return res.status(404).json({
          success: false,
          message: 'Không tìm thấy sản phẩm để xóa vĩnh viễn.'
        });
      }
      return res.status(200).json({
        success: true,
        message: `Đã xóa vĩnh viễn sản phẩm "${product.name}" khỏi hệ thống!`
      });
    }

    const result = dbStore.moveToTrashProduct(id);
    if (!result.success) {
      return res.status(404).json({
        success: false,
        message: result.message
      });
    }

    const stock = Number(product.stock) || 0;
    let successMsg = result.message;
    if (stock > 0) {
      successMsg += ` (Sản phẩm còn ${stock} chiếc trong kho, đã ngừng hiển thị trên website).`;
    }

    return res.status(200).json({
      success: true,
      message: successMsg,
      stock,
      orderCount: relatedOrders.length,
      product: result.product
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Lỗi khi xóa sản phẩm', error: error.message });
  }
};

// @desc    Restore product from trash (Admin only)
// @route   PATCH /api/products/:id/restore
const restoreProduct = async (req, res) => {
  try {
    const { id } = req.params;
    const result = dbStore.restoreProduct(id);
    if (!result.success) {
      return res.status(404).json({ success: false, message: result.message });
    }
    const notifyRes = await stockAlertStore
      .flushPendingNotifications(8000)
      .catch(() => ({ sentCount: 0, failedCount: 0 }));
    const sentCount = Number(notifyRes && notifyRes.sentCount) || 0;
    return res.status(200).json({
      success: true,
      message:
        result.message +
        (sentCount > 0 ? ` (Đã gửi email thông báo có hàng lại cho ${sentCount} khách đăng ký!)` : ''),
      restockNotificationsSent: sentCount,
      product: result.product
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Lỗi khi khôi phục sản phẩm', error: error.message });
  }
};

// @desc    Get all trashed products (Admin only)
// @route   GET /api/products/trash
const getTrashProducts = (req, res) => {
  try {
    const trash = dbStore.getTrashProducts();
    return res.status(200).json({
      success: true,
      count: trash.length,
      data: trash
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Lỗi khi tải thùng rác sản phẩm', error: error.message });
  }
};

// @desc    Empty product trash (Admin only)
// @route   DELETE /api/products/trash/empty
const emptyTrashProducts = (req, res) => {
  try {
    const deleted = dbStore.emptyTrashProducts();
    return res.status(200).json({
      success: true,
      message: `Đã dọn sạch vĩnh viễn ${deleted.length} sản phẩm khỏi thùng rác.`,
      count: deleted.length
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Lỗi khi dọn thùng rác', error: error.message });
  }
};

// @desc    Bulk delete products
// @route   POST /api/products/bulk-delete
const bulkDeleteProducts = (req, res) => {
  try {
    const { ids, permanent } = req.body || {};
    if (!Array.isArray(ids) || ids.length === 0) {
      return res.status(400).json({ success: false, message: 'Vui lòng chọn ít nhất một sản phẩm.' });
    }
    const isPermanent = permanent === true || req.query?.permanent === 'true';
    const results = [];
    for (const id of ids) {
      if (isPermanent) {
        const ok = dbStore.deleteProduct(id);
        if (ok) results.push(id);
      } else {
        const r = dbStore.moveToTrashProduct(id);
        if (r.success) results.push(id);
      }
    }
    return res.status(200).json({
      success: true,
      message: isPermanent ? `Đã xóa vĩnh viễn ${results.length} sản phẩm.` : `Đã chuyển ${results.length} sản phẩm vào Thùng Rác.`,
      count: results.length
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Lỗi xử lý hàng loạt', error: error.message });
  }
};

// @desc    Bulk restore products
// @route   POST /api/products/bulk-restore
const bulkRestoreProducts = async (req, res) => {
  try {
    const { ids } = req.body || {};
    if (!Array.isArray(ids) || ids.length === 0) {
      return res.status(400).json({ success: false, message: 'Vui lòng chọn ít nhất một sản phẩm.' });
    }
    const restored = [];
    for (const id of ids) {
      const r = dbStore.restoreProduct(id);
      if (r.success) restored.push(id);
    }
    const notifyRes = await stockAlertStore
      .flushPendingNotifications(8000)
      .catch(() => ({ sentCount: 0, failedCount: 0 }));
    const sentCount = Number(notifyRes && notifyRes.sentCount) || 0;
    return res.status(200).json({
      success: true,
      message:
        `Đã khôi phục ${restored.length} sản phẩm thành công!` +
        (sentCount > 0 ? ` (Đã gửi email thông báo có hàng lại cho ${sentCount} khách đăng ký!)` : ''),
      restockNotificationsSent: sentCount,
      count: restored.length
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Lỗi khôi phục hàng loạt', error: error.message });
  }
};

// @desc    Upload product image (Admin only)
// @route   POST /api/products/upload-image
const uploadProductImage = (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({
        success: false,
        message: 'Vui lòng chọn tệp hình ảnh hợp lệ (.jpg, .png, .webp).'
      });
    }

    const imageUrl = resolveUploadedFileUrl(req.file, 'products');
    return res.status(200).json({
      success: true,
      message: 'Tải ảnh lên thành công!',
      imageUrl
    });
  } catch (err) {
    return res.status(500).json({
      success: false,
      message: 'Lỗi trong quá trình lưu ảnh',
      error: err.message
    });
  }
};

// @desc    Toggle product visibility (Admin only)
// @route   PATCH /api/products/:id/toggle-visibility
const toggleProductVisibility = async (req, res) => {
  try {
    const { id } = req.params;
    const updated = dbStore.toggleProductVisibility(id);
    if (!updated) {
      return res.status(404).json({
        success: false,
        message: 'Không tìm thấy sản phẩm.'
      });
    }

    let sentCount = 0;
    if (!updated.isHidden) {
      const notifyRes = await stockAlertStore
        .flushPendingNotifications(8000)
        .catch(() => ({ sentCount: 0, failedCount: 0 }));
      sentCount = Number(notifyRes && notifyRes.sentCount) || 0;
    }

    return res.status(200).json({
      success: true,
      message:
        (updated.isHidden ? 'Đã ẩn sản phẩm thành công!' : 'Đã hiện sản phẩm trên website!') +
        (sentCount > 0 ? ` (Đã gửi email thông báo có hàng lại cho ${sentCount} khách đăng ký!)` : ''),
      restockNotificationsSent: sentCount,
      data: updated
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Lỗi khi thay đổi trạng thái ẩn/hiện sản phẩm', error: error.message });
  }
};

// @desc    Compare 2-3 products within the same category
// @route   GET /api/products/compare
const compareProducts = (req, res) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  try {
    const rawIds = req.query?.ids || '';
    const categoryHint = req.query?.category || '';
    const data = compareHelper.buildComparePayload(rawIds, { categoryHint });
    return res.status(200).json({
      success: true,
      data
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Lỗi tải dữ liệu so sánh sản phẩm.',
      error: error.message
    });
  }
};

module.exports = {
  suggestProducts,
  compareProducts,
  getProducts,
  getProductById,
  getTrashProducts,
  createProduct,
  updateProduct,
  deleteProduct,
  restoreProduct,
  emptyTrashProducts,
  bulkDeleteProducts,
  bulkRestoreProducts,
  uploadProductImage,
  toggleProductVisibility
};
