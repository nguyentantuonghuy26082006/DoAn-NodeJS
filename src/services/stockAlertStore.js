const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const mongoose = require('mongoose');
const StockAlert = require('../models/StockAlert');
const sizeCatalog = require('../utils/sizeCatalog');
const emailService = require('./emailService');
const { isServerless } = require('../utils/runtimeEnv');

const DEFAULT_DATA_FILE = path.join(__dirname, '../data/stock-alerts.json');
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function getDbStore() {
  return require('./dbStore');
}

function toIsoSafe(val) {
  if (!val) return new Date().toISOString();
  const d = new Date(val);
  return Number.isNaN(d.getTime()) ? new Date().toISOString() : d.toISOString();
}

function toIsoOrNull(val) {
  if (!val) return null;
  const d = new Date(val);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

function normalizeEmail(email) {
  return String(email || '').trim().toLowerCase();
}

function isValidEmail(email) {
  const clean = normalizeEmail(email);
  return Boolean(clean && clean.length <= 160 && EMAIL_REGEX.test(clean));
}

function detectSkuMode(product) {
  if (!product) return 'simple';
  const hasVarList = Boolean(
    product.hasVariants &&
    Array.isArray(product.variants) &&
    product.variants.length > 0
  );
  const hasSizes = Boolean(
    product.hasSizes &&
    (
      (Array.isArray(product.sizes) && product.sizes.length > 0) ||
      (hasVarList && product.variants.some(v => v && String(v.size || '').trim()))
    )
  );
  if (hasVarList && hasSizes) return '2d';
  if (hasVarList) return 'color';
  if (hasSizes) return 'size';
  return 'simple';
}

function extractCanonicalColor(v = {}) {
  const rawColor = String(v.colorName || '').trim();
  if (rawColor) return rawColor;
  const rawName = String(v.name || '').trim();
  if (v.size && rawName.includes('/')) {
    return rawName.split('/')[0].trim();
  }
  return rawName;
}

function buildVariantKey(skuMode, { colorName = '', sizeName = '' } = {}) {
  const normColor = sizeCatalog.normalizeKey(colorName);
  const normSize = sizeCatalog.normalizeKey(sizeName);
  if (skuMode === '2d') {
    return `color:${normColor}|size:${normSize}`;
  }
  if (skuMode === 'color') {
    return `color:${normColor}`;
  }
  if (skuMode === 'size') {
    return `size:${normSize}`;
  }
  return 'default';
}

function buildVariantLabel(skuMode, { colorName = '', sizeName = '' } = {}) {
  const c = String(colorName || '').trim();
  const s = String(sizeName || '').trim();
  if (skuMode === '2d') {
    const label = sizeCatalog.formatVariantSummary({ color: c, size: s });
    return label && label !== 'Tiêu chuẩn' ? label : 'Phiên bản mặc định';
  }
  if (skuMode === 'color') {
    return c || 'Phiên bản mặc định';
  }
  if (skuMode === 'size') {
    return s ? `Size ${s}` : 'Size mặc định';
  }
  return 'Mặc định';
}

function buildProductDeepLink(productSlug, { skuMode = 'simple', colorName = '', sizeName = '' } = {}) {
  const slug = String(productSlug || '').trim();
  if (!slug) return '/shop';
  const qs = new URLSearchParams();
  if ((skuMode === '2d' || skuMode === 'color') && colorName && colorName !== 'Tiêu chuẩn') {
    qs.set('color', String(colorName).trim());
  }
  if ((skuMode === '2d' || skuMode === 'size') && sizeName) {
    qs.set('size', String(sizeName).trim());
  }
  const q = qs.toString();
  return `/product/${encodeURIComponent(slug)}${q ? `?${q}` : ''}`;
}

function resolveProductVariantForAlert(product, { variantId = '', color = '', size = '' } = {}) {
  const resolved = sizeCatalog.resolveProductSkuSelection(product, { variantId, color, size });
  if (!resolved || !resolved.ok) {
    return {
      ok: false,
      error: (resolved && resolved.error) || 'Không tìm thấy phiên bản sản phẩm hợp lệ.'
    };
  }

  const skuMode = detectSkuMode(product);
  let colorName = '';
  let sizeName = '';

  if (skuMode === '2d' || skuMode === 'color') {
    let matchedVar = resolved.variant || null;
    if (!matchedVar && resolved.resolvedVariantId && Array.isArray(product.variants)) {
      matchedVar = product.variants.find(v => v && String(v.id || '') === String(resolved.resolvedVariantId)) || null;
    }
    colorName = matchedVar
      ? extractCanonicalColor(matchedVar)
      : String(resolved.resolvedColor || '').trim();
    if (skuMode === '2d') {
      sizeName = String((matchedVar && matchedVar.size) || resolved.resolvedSize || '').trim();
    }
  } else if (skuMode === 'size') {
    sizeName = String(resolved.resolvedSize || '').trim();
  }

  const variantKey = buildVariantKey(skuMode, { colorName, sizeName });
  const variantLabel = buildVariantLabel(skuMode, { colorName, sizeName });
  const fallbackImage = (Array.isArray(product.images) && product.images[0]) || product.image || '';

  return {
    ok: true,
    skuMode,
    variantKey,
    variantId: String(resolved.resolvedVariantId || ''),
    colorName,
    sizeName,
    variantLabel,
    stock: Math.max(0, Math.round(Number(resolved.stock) || 0)),
    price: Number(resolved.price) || Number(product.price) || 0,
    originalPrice: Number(resolved.originalPrice) || Number(product.originalPrice) || Number(product.price) || 0,
    image: String(resolved.image || fallbackImage || '')
  };
}

function buildRestockMetaFromDescriptor(product, descriptor = {}) {
  const skuMode = detectSkuMode(product);
  let colorName = '';
  let sizeName = '';
  let matchedVar = null;

  if ((skuMode === '2d' || skuMode === 'color') && Array.isArray(product.variants)) {
    if (descriptor.variantId) {
      matchedVar = product.variants.find(v => v && String(v.id || '') === String(descriptor.variantId)) || null;
    }
    colorName = String(descriptor.colorName || '').trim() || (matchedVar ? extractCanonicalColor(matchedVar) : '');
    if (skuMode === '2d') {
      sizeName = String(descriptor.sizeName || (matchedVar && matchedVar.size) || '').trim();
    }
    if (!matchedVar) {
      const targetColorNorm = sizeCatalog.normalizeKey(colorName);
      const targetSizeNorm = sizeCatalog.normalizeKey(sizeName);
      matchedVar = product.variants.find(v => {
        if (!v) return false;
        const cNorm = sizeCatalog.normalizeKey(extractCanonicalColor(v));
        const sNorm = sizeCatalog.normalizeKey(v.size || '');
        if (skuMode === '2d') return cNorm === targetColorNorm && sNorm === targetSizeNorm;
        return cNorm === targetColorNorm;
      }) || null;
    }
  } else if (skuMode === 'size') {
    sizeName = String(descriptor.sizeName || '').trim();
  }

  let price = Number(product.price) || 0;
  let originalPrice = Number(product.originalPrice) || price;
  let image = (Array.isArray(product.images) && product.images[0]) || product.image || '';

  if (matchedVar) {
    if (Number(matchedVar.price) > 0) price = Number(matchedVar.price);
    if (Number(matchedVar.originalPrice) > 0) originalPrice = Number(matchedVar.originalPrice);
    else originalPrice = Math.max(price, Number(product.originalPrice) || price);
    if (matchedVar.image) image = matchedVar.image;
  } else if (skuMode === 'size' && Array.isArray(product.sizes)) {
    const sNorm = sizeCatalog.normalizeKey(sizeName);
    const matchedSize = product.sizes.find(s => s && sizeCatalog.normalizeKey(s.name) === sNorm);
    if (matchedSize) {
      if (Number(matchedSize.price) > 0) price = Number(matchedSize.price);
      if (Number(matchedSize.originalPrice) > 0) originalPrice = Number(matchedSize.originalPrice);
    }
  }

  return {
    skuMode,
    variantKey: buildVariantKey(skuMode, { colorName, sizeName }),
    variantId: String((matchedVar && matchedVar.id) || descriptor.variantId || ''),
    colorName,
    sizeName,
    variantLabel: buildVariantLabel(skuMode, { colorName, sizeName }),
    price,
    originalPrice,
    image: String(image || '')
  };
}

function getLiveStockForAlert(product, alert) {
  if (!product) return 0;
  const skuMode = detectSkuMode(product);
  if (alert.skuMode && skuMode !== alert.skuMode) {
    // Mode changed structurally; try matching by color/size if compatible, else product stock if simple
    if (skuMode === 'simple') return Math.max(0, Math.round(Number(product.stock) || 0));
  }
  if ((skuMode === '2d' || skuMode === 'color') && Array.isArray(product.variants)) {
    const targetColor = sizeCatalog.normalizeKey(alert.colorName);
    const targetSize = sizeCatalog.normalizeKey(alert.sizeName);
    const mv = product.variants.find(v => {
      if (!v) return false;
      const vc = sizeCatalog.normalizeKey(extractCanonicalColor(v));
      const vs = sizeCatalog.normalizeKey(v.size || '');
      if (skuMode === '2d') return vc === targetColor && vs === targetSize;
      return vc === targetColor;
    });
    return mv ? Math.max(0, Math.round(Number(mv.stock) || 0)) : 0;
  }
  if (skuMode === 'size' && Array.isArray(product.sizes)) {
    const targetSize = sizeCatalog.normalizeKey(alert.sizeName);
    const ms = product.sizes.find(s => s && sizeCatalog.normalizeKey(s.name) === targetSize);
    return ms ? Math.max(0, Math.round(Number(ms.stock) || 0)) : 0;
  }
  return Math.max(0, Math.round(Number(product.stock) || 0));
}

function isProductPubliclyAvailable(product) {
  if (!product || product.isDeleted || product.isHidden) return false;
  const dbStore = getDbStore();
  const cat =
    dbStore.getCategoryById(product.category) ||
    dbStore.getCategoryBySlug(product.categorySlug || product.category);
  if (cat && (cat.isHidden || cat.isDeleted)) return false;
  return true;
}

class StockAlertStore {
  constructor() {
    this._alerts = [];
    this._localLoaded = false;
    this._mongoHydrated = false;
    this._hydratingPromise = null;
    this._inFlightDispatches = new Set();
    this._dataFilePath = DEFAULT_DATA_FILE;
    this._disableDiskPersistence = false;
  }

  _isMongoConnected() {
    return Boolean(mongoose.connection && mongoose.connection.readyState === 1);
  }

  _normalizeRecord(raw = {}) {
    return {
      id: String(raw.id || raw._id || ''),
      productId: String(raw.productId || ''),
      product: String(raw.product || raw.productId || ''),
      productName: String(raw.productName || 'Sản phẩm ATELIER'),
      productSlug: String(raw.productSlug || raw.productId || ''),
      productImage: String(raw.productImage || ''),
      skuMode: ['2d', 'color', 'size', 'simple'].includes(raw.skuMode) ? raw.skuMode : 'simple',
      variantKey: String(raw.variantKey || 'default'),
      variantId: String(raw.variantId || ''),
      colorName: String(raw.colorName || ''),
      sizeName: String(raw.sizeName || ''),
      variantLabel: String(raw.variantLabel || 'Mặc định'),
      email: normalizeEmail(raw.email),
      userId: raw.userId ? String(raw.userId) : null,
      customerName: String(raw.customerName || ''),
      status: ['pending', 'sending', 'notified', 'cancelled', 'failed'].includes(raw.status)
        ? raw.status
        : 'pending',
      notifiedAt: toIsoOrNull(raw.notifiedAt),
      notifiedStock: Math.max(0, Number(raw.notifiedStock) || 0),
      cancelledAt: toIsoOrNull(raw.cancelledAt),
      failedAttempts: Math.max(0, Number(raw.failedAttempts) || 0),
      lastError: String(raw.lastError || ''),
      triggerSource: String(raw.triggerSource || ''),
      createdAt: toIsoSafe(raw.createdAt),
      updatedAt: toIsoSafe(raw.updatedAt || raw.createdAt)
    };
  }

  _ensureLocalLoaded() {
    if (this._localLoaded) return;
    this._localLoaded = true;
    if (this._disableDiskPersistence) return;
    try {
      if (fs.existsSync(this._dataFilePath)) {
        const raw = fs.readFileSync(this._dataFilePath, 'utf8');
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          this._alerts = parsed.filter(Boolean).map(r => this._normalizeRecord(r));
        }
      }
    } catch (err) {
      console.error('[StockAlertStore] Lỗi đọc local stock-alerts.json:', err.message);
    }
  }

  _saveLocalFile() {
    if (isServerless || this._disableDiskPersistence) return;
    try {
      const dir = path.dirname(this._dataFilePath);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      const tmpPath = `${this._dataFilePath}.tmp.${process.pid}.${Date.now()}`;
      fs.writeFileSync(tmpPath, JSON.stringify(this._alerts, null, 2), 'utf8');
      fs.renameSync(tmpPath, this._dataFilePath);
    } catch (err) {
      console.error('[StockAlertStore] Lỗi ghi local stock-alerts.json:', err.message);
    }
  }

  invalidateMongoCache() {
    this._mongoHydrated = false;
  }

  async ensureHydrated() {
    this._ensureLocalLoaded();
    if (!this._isMongoConnected() || this._mongoHydrated) return;
    if (this._hydratingPromise) {
      await this._hydratingPromise;
      return;
    }

    this._hydratingPromise = (async () => {
      try {
        const docs = await StockAlert.find({}).sort({ createdAt: -1 }).lean();
        if (Array.isArray(docs)) {
          this._alerts = docs.map(d => this._normalizeRecord(d));
          this._saveLocalFile();
        }
        this._mongoHydrated = true;
      } catch (err) {
        console.error('[StockAlertStore] Lỗi đồng bộ từ MongoDB Atlas:', err.message);
      } finally {
        this._hydratingPromise = null;
      }
    })();

    await this._hydratingPromise;
  }

  async subscribe({
    productId,
    variantId = '',
    color = '',
    size = '',
    email = '',
    customerName = '',
    user = null
  } = {}) {
    await this.ensureHydrated();

    const cleanEmail = normalizeEmail(email || (user && user.email) || '');
    if (!isValidEmail(cleanEmail)) {
      return {
        ok: false,
        statusCode: 400,
        code: 'INVALID_EMAIL',
        message: 'Vui lòng nhập địa chỉ email hợp lệ để nhận thông báo khi có hàng.'
      };
    }

    const dbStore = getDbStore();
    const pid = String(productId || '').trim();
    const product = (pid ? (dbStore.getProductById(pid) || dbStore.getProductBySlug(pid)) : null);
    if (!product || !isProductPubliclyAvailable(product)) {
      return {
        ok: false,
        statusCode: 404,
        code: 'PRODUCT_UNAVAILABLE',
        message: 'Sản phẩm không tồn tại hoặc hiện đang tạm ngừng kinh doanh.'
      };
    }

    const resolved = resolveProductVariantForAlert(product, { variantId, color, size });
    if (!resolved.ok) {
      return {
        ok: false,
        statusCode: 400,
        code: 'INVALID_VARIANT',
        message: resolved.error
      };
    }

    if (resolved.stock > 0) {
      return {
        ok: false,
        statusCode: 400,
        code: 'ALREADY_IN_STOCK',
        message: 'Phiên bản này hiện đang còn hàng, bạn có thể thêm trực tiếp vào giỏ hàng!'
      };
    }

    const canonicalProductId = String(product.id);
    let existing = this._alerts.find(
      a =>
        a.email === cleanEmail &&
        a.productId === canonicalProductId &&
        a.variantKey === resolved.variantKey &&
        (a.status === 'pending' || a.status === 'sending')
    );

    if (!existing && this._isMongoConnected()) {
      const mongoExisting = await StockAlert.findOne({
        email: cleanEmail,
        productId: canonicalProductId,
        variantKey: resolved.variantKey,
        status: { $in: ['pending', 'sending'] }
      }).lean();
      if (mongoExisting) {
        existing = this._normalizeRecord(mongoExisting);
        this._alerts.unshift(existing);
        this._saveLocalFile();
      }
    }

    if (existing) {
      return {
        ok: true,
        statusCode: 200,
        alreadySubscribed: true,
        message: 'Bạn đã đăng ký nhận thông báo cho phiên bản này rồi. Hệ thống sẽ gửi email 1 lần ngay khi có hàng trở lại!',
        alert: {
          ...existing,
          deepLinkUrl: buildProductDeepLink(existing.productSlug, existing)
        }
      };
    }

    const now = new Date().toISOString();
    const record = this._normalizeRecord({
      id: `sa_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`,
      productId: canonicalProductId,
      product: String(product._id || product.id || ''),
      productName: product.name,
      productSlug: product.slug || canonicalProductId,
      productImage: resolved.image,
      skuMode: resolved.skuMode,
      variantKey: resolved.variantKey,
      variantId: resolved.variantId,
      colorName: resolved.colorName,
      sizeName: resolved.sizeName,
      variantLabel: resolved.variantLabel,
      email: cleanEmail,
      userId: user && user.id ? String(user.id) : null,
      customerName: String(customerName || (user && user.name) || '').trim().slice(0, 100),
      status: 'pending',
      notifiedAt: null,
      notifiedStock: 0,
      cancelledAt: null,
      failedAttempts: 0,
      lastError: '',
      triggerSource: '',
      createdAt: now,
      updatedAt: now
    });

    this._alerts.unshift(record);
    this._saveLocalFile();

    if (this._isMongoConnected()) {
      try {
        await StockAlert.create({
          id: record.id,
          productId: record.productId,
          product: record.product,
          productName: record.productName,
          productSlug: record.productSlug,
          productImage: record.productImage,
          skuMode: record.skuMode,
          variantKey: record.variantKey,
          variantId: record.variantId,
          colorName: record.colorName,
          sizeName: record.sizeName,
          variantLabel: record.variantLabel,
          email: record.email,
          userId: record.userId,
          customerName: record.customerName,
          status: record.status
        });
      } catch (err) {
        console.error('[StockAlertStore] Lỗi lưu MongoDB:', err.message);
      }
    }

    return {
      ok: true,
      statusCode: 201,
      alreadySubscribed: false,
      message: 'Đăng ký thành công! Atelier sẽ gửi thông báo 1 lần qua email ngay khi phiên bản này có hàng lại.',
      alert: {
        ...record,
        deepLinkUrl: buildProductDeepLink(record.productSlug, record)
      }
    };
  }

  async checkAlertsForProduct({ productId, user = null, email = '' } = {}) {
    await this.ensureHydrated();
    const dbStore = getDbStore();
    const rawPid = String(productId || '').trim();
    if (!rawPid) return [];
    const prod = dbStore.getProductById(rawPid) || dbStore.getProductBySlug(rawPid);
    const targetPid = prod ? String(prod.id) : rawPid;

    const userIdStr = user && user.id ? String(user.id) : '';
    const userEmailStr = user && user.email ? normalizeEmail(user.email) : '';
    const guestEmailStr = !user && isValidEmail(email) ? normalizeEmail(email) : '';

    if (!userIdStr && !userEmailStr && !guestEmailStr) {
      return [];
    }

    return this._alerts
      .filter(a => {
        if (a.productId !== targetPid || a.status !== 'pending') return false;
        if (user) {
          return (
            (userIdStr && a.userId === userIdStr) ||
            (userEmailStr && a.email === userEmailStr)
          );
        }
        return a.email === guestEmailStr;
      })
      .map(a => ({
        id: a.id,
        productId: a.productId,
        skuMode: a.skuMode,
        variantKey: a.variantKey,
        variantLabel: a.variantLabel,
        colorName: a.colorName,
        sizeName: a.sizeName,
        email: a.email,
        createdAt: a.createdAt
      }));
  }

  async listAlertsForUser(user) {
    if (!user) return [];
    await this.ensureHydrated();
    const userIdStr = String(user.id || '');
    const userEmailStr = normalizeEmail(user.email);
    const dbStore = getDbStore();

    const matched = this._alerts
      .filter(a => {
        if (a.status === 'cancelled') return false;
        return (userIdStr && a.userId === userIdStr) || (userEmailStr && a.email === userEmailStr);
      })
      .map(a => {
        const prod = dbStore.getProductById(a.productId);
        const productAvailable = isProductPubliclyAvailable(prod);
        const currentStock = prod ? getLiveStockForAlert(prod, a) : 0;
        return {
          ...a,
          productSlug: (prod && prod.slug) || a.productSlug || a.productId,
          productImage: a.productImage || (prod && prod.images && prod.images[0]) || (prod && prod.image) || '/images/placeholder-accessory.svg',
          productAvailable,
          currentStock,
          deepLinkUrl: buildProductDeepLink((prod && prod.slug) || a.productSlug || a.productId, a)
        };
      });

    matched.sort((a, b) => {
      if (a.status === 'pending' && b.status !== 'pending') return -1;
      if (a.status !== 'pending' && b.status === 'pending') return 1;
      return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
    });

    return matched;
  }

  async cancelAlert(alertId, { user = null, email = '' } = {}) {
    await this.ensureHydrated();
    const cleanId = String(alertId || '').trim();
    const alert = this._alerts.find(a => a.id === cleanId);
    if (!alert) {
      return {
        ok: false,
        statusCode: 404,
        message: 'Không tìm thấy đăng ký thông báo cần hủy.'
      };
    }

    const isStaffManager = Boolean(
      user &&
      (user.role === 'admin' ||
        user.role === 'manager' ||
        (Array.isArray(user.permissions) && user.permissions.includes('products')))
    );
    const userIdStr = user && user.id ? String(user.id) : '';
    const userEmailStr = user && user.email ? normalizeEmail(user.email) : '';
    const cleanGuestEmail = normalizeEmail(email);

    let authorized = isStaffManager;
    if (!authorized && user) {
      authorized = Boolean(
        (alert.userId && alert.userId === userIdStr) ||
        (userEmailStr && alert.email === userEmailStr)
      );
    } else if (!authorized && !user) {
      authorized = Boolean(
        !alert.userId &&
        cleanGuestEmail &&
        cleanGuestEmail === alert.email
      );
    }

    if (!authorized) {
      return {
        ok: false,
        statusCode: 403,
        message: 'Bạn không có quyền hủy đăng ký thông báo này.'
      };
    }

    if (alert.status !== 'pending') {
      return {
        ok: false,
        statusCode: 400,
        message:
          alert.status === 'notified'
            ? 'Thông báo này đã được gửi tới email của bạn trước đó.'
            : 'Đăng ký thông báo này không còn ở trạng thái chờ.'
      };
    }

    const now = new Date().toISOString();
    alert.status = 'cancelled';
    alert.cancelledAt = now;
    alert.updatedAt = now;
    this._saveLocalFile();

    if (this._isMongoConnected()) {
      try {
        await StockAlert.findOneAndUpdate(
          { id: alert.id },
          { $set: { status: 'cancelled', cancelledAt: new Date(now) } }
        );
      } catch (err) {
        console.error('[StockAlertStore] Lỗi cập nhật hủy trên MongoDB:', err.message);
      }
    }

    return {
      ok: true,
      statusCode: 200,
      message: 'Đã hủy đăng ký nhận thông báo có hàng lại.',
      alert
    };
  }

  async listAlertsForAdmin({ status = '', productId = '', search = '', limit = 100 } = {}) {
    await this.ensureHydrated();
    const dbStore = getDbStore();
    const cleanStatus = String(status || '').trim();
    const cleanPid = String(productId || '').trim();
    const q = sizeCatalog.normalizeKey(search || '');
    const safeLimit = Math.max(1, Math.min(500, Number(limit) || 100));

    const stats = {
      total: this._alerts.length,
      pending: 0,
      notified: 0,
      cancelled: 0,
      failed: 0,
      uniqueWaitingSkus: 0
    };

    const demandMap = new Map();
    for (const a of this._alerts) {
      if (a.status === 'pending') {
        stats.pending += 1;
        const dk = `${a.productId}::${a.variantKey}`;
        if (!demandMap.has(dk)) {
          const prod = dbStore.getProductById(a.productId);
          demandMap.set(dk, {
            productId: a.productId,
            productName: (prod && prod.name) || a.productName,
            productSlug: (prod && prod.slug) || a.productSlug,
            productImage: a.productImage || (prod && prod.images && prod.images[0]) || '/images/placeholder-accessory.svg',
            variantKey: a.variantKey,
            variantLabel: a.variantLabel,
            colorName: a.colorName,
            sizeName: a.sizeName,
            subscriberCount: 0,
            currentStock: prod ? getLiveStockForAlert(prod, a) : 0,
            latestRequestedAt: a.createdAt
          });
        }
        const entry = demandMap.get(dk);
        entry.subscriberCount += 1;
        if (new Date(a.createdAt).getTime() > new Date(entry.latestRequestedAt).getTime()) {
          entry.latestRequestedAt = a.createdAt;
        }
      } else if (a.status === 'notified') {
        stats.notified += 1;
      } else if (a.status === 'cancelled') {
        stats.cancelled += 1;
      } else if (a.status === 'failed') {
        stats.failed += 1;
      }
    }

    stats.uniqueWaitingSkus = demandMap.size;
    const topDemand = Array.from(demandMap.values()).sort(
      (a, b) => b.subscriberCount - a.subscriberCount || new Date(b.latestRequestedAt) - new Date(a.latestRequestedAt)
    );

    const filtered = this._alerts
      .filter(a => {
        if (cleanStatus && cleanStatus !== 'all' && a.status !== cleanStatus) return false;
        if (cleanPid && a.productId !== cleanPid) return false;
        if (q) {
          const hay = sizeCatalog.normalizeKey(
            `${a.productName} ${a.variantLabel} ${a.colorName} ${a.sizeName} ${a.email} ${a.customerName}`
          );
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .slice(0, safeLimit)
      .map(a => {
        const prod = dbStore.getProductById(a.productId);
        return {
          ...a,
          productSlug: (prod && prod.slug) || a.productSlug || a.productId,
          currentStock: prod ? getLiveStockForAlert(prod, a) : 0,
          productAvailable: isProductPubliclyAvailable(prod),
          deepLinkUrl: buildProductDeepLink((prod && prod.slug) || a.productSlug || a.productId, a)
        };
      });

    return {
      alerts: filtered,
      stats,
      topDemand: topDemand.slice(0, 20)
    };
  }

  scheduleRestockEvents(events = []) {
    const validEvents = Array.isArray(events)
      ? events.filter(ev => ev && ev.product && Number(ev.afterStock) > 0)
      : [];
    if (validEvents.length === 0) {
      return Promise.resolve({ sentCount: 0, failedCount: 0 });
    }

    const promise = this._processRestockEvents(validEvents)
      .catch(err => {
        console.error('[StockAlertStore] Lỗi xử lý thông báo có hàng lại:', err.message);
        return { sentCount: 0, failedCount: 0 };
      })
      .finally(() => {
        this._inFlightDispatches.delete(promise);
      });

    this._inFlightDispatches.add(promise);
    return promise;
  }

  scheduleProductAvailabilityCheck(product, triggerSource = 'product_unhide') {
    if (!product || !isProductPubliclyAvailable(product)) {
      return Promise.resolve({ sentCount: 0, failedCount: 0 });
    }
    const skuMode = detectSkuMode(product);
    const events = [];

    if ((skuMode === '2d' || skuMode === 'color') && Array.isArray(product.variants)) {
      for (const v of product.variants) {
        const qty = Math.max(0, Math.round(Number(v && v.stock) || 0));
        if (qty <= 0) continue;
        events.push({
          product,
          descriptor: {
            stockScope: 'variant',
            variantId: String(v.id || ''),
            colorName: extractCanonicalColor(v),
            sizeName: skuMode === '2d' ? String(v.size || '').trim() : ''
          },
          beforeStock: 0,
          afterStock: qty,
          triggerSource
        });
      }
    } else if (skuMode === 'size' && Array.isArray(product.sizes)) {
      for (const s of product.sizes) {
        const qty = Math.max(0, Math.round(Number(s && s.stock) || 0));
        if (qty <= 0) continue;
        events.push({
          product,
          descriptor: {
            stockScope: 'size',
            variantId: '',
            colorName: '',
            sizeName: String((s && s.name) || '').trim()
          },
          beforeStock: 0,
          afterStock: qty,
          triggerSource
        });
      }
    } else {
      const qty = Math.max(0, Math.round(Number(product.stock) || 0));
      if (qty > 0) {
        events.push({
          product,
          descriptor: {
            stockScope: 'product',
            variantId: '',
            colorName: '',
            sizeName: ''
          },
          beforeStock: 0,
          afterStock: qty,
          triggerSource
        });
      }
    }

    return this.scheduleRestockEvents(events);
  }

  async _processRestockEvents(events) {
    await this.ensureHydrated();

    const deduped = new Map();
    for (const ev of events) {
      if (!ev || !ev.product || !isProductPubliclyAvailable(ev.product)) continue;
      const afterStock = Math.max(0, Math.round(Number(ev.afterStock) || 0));
      if (afterStock <= 0) continue;
      const meta = buildRestockMetaFromDescriptor(ev.product, ev.descriptor || {});
      const key = `${String(ev.product.id)}::${meta.variantKey}`;
      deduped.set(key, {
        product: ev.product,
        meta,
        afterStock,
        triggerSource: String(ev.triggerSource || 'restock')
      });
    }

    if (deduped.size === 0) {
      return { sentCount: 0, failedCount: 0 };
    }

    let sentCount = 0;
    let failedCount = 0;

    for (const { product, meta, afterStock, triggerSource } of deduped.values()) {
      const pid = String(product.id);
      const candidates = this._alerts.filter(
        a => a.productId === pid && a.variantKey === meta.variantKey && a.status === 'pending'
      );

      for (const alert of candidates) {
        // Synchronous guard prevents duplicate send across concurrent event loop turns
        if (alert.status !== 'pending') continue;
        alert.status = 'sending';
        alert.updatedAt = new Date().toISOString();

        if (this._isMongoConnected()) {
          try {
            const claimed = await StockAlert.findOneAndUpdate(
              { id: alert.id, status: 'pending' },
              { $set: { status: 'sending', updatedAt: new Date() } },
              { returnDocument: 'after' }
            ).lean();
            if (!claimed) {
              const latest = await StockAlert.findOne({ id: alert.id }).lean();
              if (latest) Object.assign(alert, this._normalizeRecord(latest));
              continue;
            }
          } catch (mongoClaimErr) {
            alert.status = 'pending';
            failedCount += 1;
            console.error('[StockAlertStore] Lỗi khóa bản ghi trên MongoDB:', mongoClaimErr.message);
            continue;
          }
        }

        // Emit per-account in-app bell notification right when restock alert triggers
        try {
          const notificationStore = require('./notificationStore');
          await notificationStore.notifyStockRestocked({
            alert,
            product,
            meta,
            afterStock,
            deepLinkUrl: buildProductDeepLink(product.slug || alert.productSlug || pid, {
              skuMode: alert.skuMode,
              colorName: meta.colorName || alert.colorName,
              sizeName: meta.sizeName || alert.sizeName
            })
          });
        } catch (notifErr) {
          console.error('[StockAlertStore] Lỗi tạo thông báo chuông có hàng lại:', notifErr.message);
        }

        let mailRes = { sent: false, error: 'Lỗi không xác định khi gửi email.' };
        try {
          mailRes = await emailService.sendBackInStockEmail({
            toEmail: alert.email,
            customerName: alert.customerName,
            productName: product.name || alert.productName,
            productSlug: product.slug || alert.productSlug || pid,
            productImage: meta.image || alert.productImage,
            variantLabel: meta.variantLabel || alert.variantLabel,
            colorName: meta.colorName,
            sizeName: meta.sizeName,
            price: meta.price,
            originalPrice: meta.originalPrice,
            stock: afterStock
          });
        } catch (sendErr) {
          mailRes = { sent: false, error: (sendErr && sendErr.message) || String(sendErr) };
        }

        if (mailRes && mailRes.sent) {
          const sentIso = new Date().toISOString();
          alert.status = 'notified';
          alert.notifiedAt = sentIso;
          alert.notifiedStock = afterStock;
          alert.triggerSource = triggerSource;
          alert.lastError = '';
          alert.updatedAt = sentIso;
          sentCount += 1;
        } else {
          alert.failedAttempts = (Number(alert.failedAttempts) || 0) + 1;
          alert.lastError = String((mailRes && mailRes.error) || 'Không thể gửi email thông báo.').slice(0, 300);
          alert.status = alert.failedAttempts >= 3 ? 'failed' : 'pending';
          alert.updatedAt = new Date().toISOString();
          failedCount += 1;
        }

        this._saveLocalFile();

        if (this._isMongoConnected()) {
          try {
            await StockAlert.findOneAndUpdate(
              { id: alert.id },
              {
                $set: {
                  status: alert.status,
                  notifiedAt: alert.notifiedAt ? new Date(alert.notifiedAt) : null,
                  notifiedStock: alert.notifiedStock,
                  triggerSource: alert.triggerSource,
                  failedAttempts: alert.failedAttempts,
                  lastError: alert.lastError
                }
              }
            );
          } catch (mongoSaveErr) {
            console.error('[StockAlertStore] Lỗi lưu trạng thái sau gửi email:', mongoSaveErr.message);
          }
        }
      }
    }

    return { sentCount, failedCount };
  }

  hasPendingDispatches() {
    return this._inFlightDispatches.size > 0;
  }

  async flushPendingNotifications(timeoutMs = 8000) {
    const tasks = Array.from(this._inFlightDispatches);
    if (tasks.length === 0) {
      return { sentCount: 0, failedCount: 0 };
    }
    const settled = await Promise.race([
      Promise.allSettled(tasks),
      new Promise(resolve => setTimeout(() => resolve('timeout'), Math.max(500, Number(timeoutMs) || 8000)))
    ]);
    if (settled === 'timeout' || !Array.isArray(settled)) {
      return { sentCount: 0, failedCount: 0 };
    }
    return settled.reduce(
      (acc, r) => {
        if (r.status === 'fulfilled' && r.value) {
          acc.sentCount += Number(r.value.sentCount) || 0;
          acc.failedCount += Number(r.value.failedCount) || 0;
        }
        return acc;
      },
      { sentCount: 0, failedCount: 0 }
    );
  }
}

const store = new StockAlertStore();
store.detectSkuMode = detectSkuMode;
store.extractCanonicalColor = extractCanonicalColor;
store.buildVariantKey = buildVariantKey;
store.buildVariantLabel = buildVariantLabel;
store.buildProductDeepLink = buildProductDeepLink;
store.resolveProductVariantForAlert = resolveProductVariantForAlert;
store.buildRestockMetaFromDescriptor = buildRestockMetaFromDescriptor;
store.getLiveStockForAlert = getLiveStockForAlert;
store.isProductPubliclyAvailable = isProductPubliclyAvailable;

module.exports = store;

