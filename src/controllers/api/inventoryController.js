const dbStore = require('../../services/dbStore');
const inventoryLogStore = require('../../services/inventoryLogStore');
const stockAlertStore = require('../../services/stockAlertStore');
const sizeCatalog = require('../../utils/sizeCatalog');

function setNoStore(res) {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
}

function buildProductSkuList(prod) {
  if (!prod) return [];
  if (prod.hasVariants && Array.isArray(prod.variants) && prod.variants.length > 0) {
    return prod.variants.map((v, idx) => {
      const colorName = String(v.colorName || '').trim() || (v.size ? String(v.name || '').split('/')[0].trim() : String(v.name || '').trim());
      const sizeName = String(v.size || '').trim();
      const summary = sizeCatalog.formatVariantSummary({ color: colorName, size: sizeName });
      return {
        key: String(v.id || summary || `var_${idx}`),
        scope: 'variant',
        variantId: String(v.id || ''),
        sizeName,
        colorName,
        sku: String(v.sku || ''),
        label: summary && summary !== 'Tiêu chuẩn' ? summary : (String(v.name || '').trim() || `Biến thể ${idx + 1}`),
        stock: Math.max(0, Math.round(Number(v.stock) || 0))
      };
    });
  }
  if (prod.hasSizes && Array.isArray(prod.sizes) && prod.sizes.length > 0) {
    return prod.sizes.map(s => {
      const szName = String((s && s.name) || '').trim();
      return {
        key: szName,
        scope: 'size',
        variantId: '',
        sizeName: szName,
        colorName: '',
        sku: String((s && s.sku) || ''),
        label: szName ? `Size ${szName}` : 'Size mặc định',
        stock: Math.max(0, Math.round(Number((s && s.stock) || 0)))
      };
    });
  }
  return [
    {
      key: 'default',
      scope: 'product',
      variantId: '',
      sizeName: '',
      colorName: '',
      sku: String(prod.id || ''),
      label: 'Mặc định (Đơn biến thể)',
      stock: Math.max(0, Math.round(Number(prod.stock) || 0))
    }
  ];
}

function buildActiveProductCatalog() {
  return (dbStore.getProducts({ includeHidden: true, limit: 500 }).products || [])
    .filter(p => p && !p.isDeleted)
    .map(p => ({
      id: p.id,
      name: p.name,
      slug: p.slug,
      stock: Math.max(0, Math.round(Number(p.stock) || 0)),
      hasVariants: Boolean(p.hasVariants && Array.isArray(p.variants) && p.variants.length > 0),
      hasSizes: Boolean(p.hasSizes && Array.isArray(p.sizes) && p.sizes.length > 0),
      skus: buildProductSkuList(p)
    }));
}

function csvEscapeCell(val) {
  let str = String(val === undefined || val === null ? '' : val);
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  return `"${str.replace(/"/g, '""')}"`;
}

// @desc    Get inventory movement summary KPIs
// @route   GET /api/inventory/summary
const getInventorySummary = async (req, res) => {
  setNoStore(res);
  try {
    dbStore.expireStaleUnpaidOrders();
    const summary = await inventoryLogStore.getSummary();
    return res.status(200).json({
      success: true,
      data: summary
    });
  } catch (err) {
    return res.status(500).json({
      success: false,
      message: 'Không thể tải thống kê biến động tồn kho.',
      error: err.message
    });
  }
};

// @desc    List inventory movements with filters & pagination
// @route   GET /api/inventory/logs
const listInventoryLogs = async (req, res) => {
  setNoStore(res);
  try {
    dbStore.expireStaleUnpaidOrders();
    const {
      productId = '',
      variantKey = '',
      movementType = '',
      orderCode = '',
      search = '',
      dateFrom = '',
      dateTo = '',
      page = 1,
      limit = 30
    } = req.query || {};

    const result = await inventoryLogStore.listLogs({
      productId,
      variantKey,
      movementType,
      orderCode,
      search,
      dateFrom,
      dateTo,
      page: Number(page) || 1,
      limit: Number(limit) || 30
    });

    return res.status(200).json({
      success: true,
      data: result.logs,
      pagination: result.pagination,
      stats: result.stats,
      products: buildActiveProductCatalog()
    });
  } catch (err) {
    return res.status(500).json({
      success: false,
      message: 'Không thể tải lịch sử biến động tồn kho.',
      error: err.message
    });
  }
};

// @desc    Get live SKU list (variants / sizes) for a product
// @route   GET /api/inventory/products/:id/skus
const getProductSkus = (req, res) => {
  setNoStore(res);
  try {
    dbStore.expireStaleUnpaidOrders();
    const prod = dbStore.getProductById(req.params.id);
    if (!prod || prod.isDeleted) {
      return res.status(404).json({
        success: false,
        message: 'Không tìm thấy sản phẩm.'
      });
    }
    return res.status(200).json({
      success: true,
      data: {
        id: prod.id,
        name: prod.name,
        hasVariants: Boolean(prod.hasVariants && Array.isArray(prod.variants) && prod.variants.length > 0),
        hasSizes: Boolean(prod.hasSizes && Array.isArray(prod.sizes) && prod.sizes.length > 0),
        stock: Math.max(0, Math.round(Number(prod.stock) || 0)),
        skus: buildProductSkuList(prod)
      }
    });
  } catch (err) {
    return res.status(500).json({
      success: false,
      message: 'Không thể tải danh sách biến thể sản phẩm.',
      error: err.message
    });
  }
};

// @desc    Adjust stock manually (stock_in, stock_out, manual_adjustment) per variant/size/product
// @route   POST /api/inventory/adjust
const adjustInventory = async (req, res) => {
  setNoStore(res);
  try {
    const body = req.body || {};
    const productId = String(body.productId || '').trim();
    if (!productId) {
      return res.status(400).json({
        success: false,
        code: 'PRODUCT_ID_REQUIRED',
        message: 'Vui lòng chọn sản phẩm cần nhập / điều chỉnh kho.'
      });
    }

    const result = dbStore.adjustProductStock(productId, {
      mode: body.mode || 'stock_in',
      quantity: body.quantity,
      targetStock: body.targetStock,
      variantId: body.variantId || '',
      sizeName: body.sizeName || '',
      reason: body.reason || '',
      referenceCode: body.referenceCode || '',
      actor: req.user
    });

    if (!result.ok) {
      return res.status(result.statusCode || 400).json({
        success: false,
        code: result.code,
        message: result.message
      });
    }

    await inventoryLogStore.flushPendingWrites();
    const notifyRes = await stockAlertStore
      .flushPendingNotifications(8000)
      .catch(() => ({ sentCount: 0, failedCount: 0 }));
    const sentCount = Number(notifyRes && notifyRes.sentCount) || 0;

    return res.status(200).json({
      success: true,
      message:
        `Đã cập nhật tồn kho "${result.logEntry ? result.logEntry.variantLabel : ''}" (${result.logEntry ? `${result.logEntry.quantityBefore} → ${result.logEntry.quantityAfter}` : ''}).` +
        (sentCount > 0 ? ` (Đã gửi email thông báo có hàng lại cho ${sentCount} khách đăng ký!)` : ''),
      restockNotificationsSent: sentCount,
      data: {
        product: result.product,
        log: result.logEntry,
        skus: buildProductSkuList(result.product)
      }
    });
  } catch (err) {
    return res.status(500).json({
      success: false,
      message: 'Lỗi khi cập nhật tồn kho.',
      error: err.message
    });
  }
};

// @desc    Force scan & expire stale unpaid online orders immediately (releases stock + logs movement)
// @route   POST /api/inventory/scan-expired
const scanExpiredOrders = async (req, res) => {
  setNoStore(res);
  try {
    const expiredCount = dbStore.expireStaleUnpaidOrders({ force: true });
    await inventoryLogStore.flushPendingWrites();
    const notifyRes = await stockAlertStore
      .flushPendingNotifications(8000)
      .catch(() => ({ sentCount: 0, failedCount: 0 }));
    const sentCount = Number(notifyRes && notifyRes.sentCount) || 0;
    return res.status(200).json({
      success: true,
      expiredCount,
      restockNotificationsSent: sentCount,
      message:
        (expiredCount > 0
          ? `Đã quét và tự động hoàn kho cho ${expiredCount} đơn hàng hết hạn thanh toán.`
          : 'Hiện không có đơn hàng quá hạn thanh toán nào cần hoàn kho.') +
        (sentCount > 0 ? ` (Đã gửi email thông báo có hàng lại cho ${sentCount} khách đăng ký!)` : '')
    });
  } catch (err) {
    return res.status(500).json({
      success: false,
      message: 'Không thể quét đơn hàng hết hạn.',
      error: err.message
    });
  }
};

// @desc    Export filtered inventory movement logs to UTF-8 BOM CSV
// @route   GET /api/inventory/export
const exportInventoryCsv = async (req, res) => {
  setNoStore(res);
  try {
    dbStore.expireStaleUnpaidOrders();
    const {
      productId = '',
      variantKey = '',
      movementType = '',
      orderCode = '',
      search = '',
      dateFrom = '',
      dateTo = ''
    } = req.query || {};

    const result = await inventoryLogStore.listLogs({
      productId,
      variantKey,
      movementType,
      orderCode,
      search,
      dateFrom,
      dateTo,
      page: 1,
      limit: 2000
    });

    const headers = [
      'Mã Phiếu Log',
      'Thời Điểm',
      'Mã Sản Phẩm',
      'Tên Sản Phẩm',
      'Phạm Vi',
      'Biến Thể / Size',
      'SKU',
      'Loại Biến Động',
      'Tồn Trước',
      'Thay Đổi',
      'Tồn Sau',
      'Tổng SP Trước',
      'Tổng SP Sau',
      'Mã Đơn Hàng',
      'Mã Chứng Từ',
      'Lý Do',
      'Người Thực Hiện'
    ];

    const lines = [headers.map(csvEscapeCell).join(',')];
    for (const r of (result.logs || [])) {
      const timeStr = r.createdAt
        ? new Date(r.createdAt).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })
        : '';
      const deltaStr = r.delta > 0 ? `+${r.delta}` : String(r.delta);
      lines.push(
        [
          r.id,
          timeStr,
          r.productId,
          r.productName,
          r.stockScope,
          r.variantLabel,
          r.variantSku,
          r.movementLabel,
          r.quantityBefore,
          deltaStr,
          r.quantityAfter,
          r.productStockBefore,
          r.productStockAfter,
          r.orderCode,
          r.referenceCode,
          r.reason,
          r.actorName
        ]
          .map(csvEscapeCell)
          .join(',')
      );
    }

    const csvBody = '\uFEFF' + lines.join('\r\n');
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="atelier-inventory-logs.csv"');
    return res.status(200).send(csvBody);
  } catch (err) {
    return res.status(500).json({
      success: false,
      message: 'Không thể xuất file CSV lịch sử tồn kho.',
      error: err.message
    });
  }
};

module.exports = {
  buildProductSkuList,
  buildActiveProductCatalog,
  getInventorySummary,
  listInventoryLogs,
  getProductSkus,
  adjustInventory,
  scanExpiredOrders,
  exportInventoryCsv
};

