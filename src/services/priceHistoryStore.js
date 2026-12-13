const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const mongoose = require('mongoose');
const PriceChangeLog = require('../models/PriceChangeLog');
const pricingPolicy = require('../utils/pricingPolicy');
const { isServerless } = require('../utils/runtimeEnv');

const DEFAULT_DATA_FILE = path.join(__dirname, '../data/price-history-logs.json');
const MAX_LOCAL_LOGS = 5000;

const CHANGE_TYPE_META = {
  initial_price: {
    key: 'initial_price',
    label: 'Khởi tạo giá bán',
    shortLabel: 'Khởi tạo giá',
    badgeBg: '#F1F5F9',
    badgeColor: '#334155',
    badgeBorder: '#CBD5E1'
  },
  price_increase: {
    key: 'price_increase',
    label: 'Điều chỉnh tăng giá bán',
    shortLabel: 'Tăng giá (+)',
    badgeBg: '#FEF2F2',
    badgeColor: '#B91C1C',
    badgeBorder: '#FECACA'
  },
  price_decrease: {
    key: 'price_decrease',
    label: 'Điều chỉnh giảm giá bán',
    shortLabel: 'Giảm giá (-)',
    badgeBg: '#ECFDF5',
    badgeColor: '#047857',
    badgeBorder: '#A7F3D0'
  },
  original_price_change: {
    key: 'original_price_change',
    label: 'Cập nhật giá niêm yết',
    shortLabel: 'Đổi giá niêm yết',
    badgeBg: '#FFFBEB',
    badgeColor: '#B45309',
    badgeBorder: '#FDE68A'
  },
  variant_added: {
    key: 'variant_added',
    label: 'Thêm phiên bản mới',
    shortLabel: 'Thêm phiên bản',
    badgeBg: '#EFF6FF',
    badgeColor: '#1D4ED8',
    badgeBorder: '#BFDBFE'
  },
  mode_change: {
    key: 'mode_change',
    label: 'Chuyển cấu trúc giá',
    shortLabel: 'Đổi cấu trúc giá',
    badgeBg: '#F3E8FF',
    badgeColor: '#6B21A8',
    badgeBorder: '#D8B4FE'
  }
};

function normalizeKey(str = '') {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .trim();
}

function toSafePrice(val) {
  const num = Math.round(Number(val) || 0);
  return num < 0 ? 0 : num;
}

function toIsoSafe(val) {
  if (!val) return new Date().toISOString();
  const d = new Date(val);
  return Number.isNaN(d.getTime()) ? new Date().toISOString() : d.toISOString();
}

function escapeCsvCell(val) {
  let s = String(val === null || val === undefined ? '' : val);
  if (/^[=+\-@\t\r]/.test(s)) {
    s = `'${s}`;
  }
  return `"${s.replace(/"/g, '""')}"`;
}

class PriceHistoryStore {
  constructor() {
    this.logs = [];
    this._localLoaded = false;
    this._pendingWrites = Promise.resolve();
    this._lastTsMs = 0;
    this._disableDiskPersistence = false;
  }

  _isMongoConnected() {
    return Boolean(mongoose.connection && mongoose.connection.readyState === 1);
  }

  _ensureLocalLoaded() {
    if (this._localLoaded) return;
    this._localLoaded = true;
    if (this._disableDiskPersistence) return;
    try {
      if (fs.existsSync(DEFAULT_DATA_FILE)) {
        const raw = fs.readFileSync(DEFAULT_DATA_FILE, 'utf8');
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          this.logs = parsed.map(d => this._normalizeDoc(d)).filter(Boolean);
        }
      }
    } catch (err) {
      console.error('[PriceHistoryStore] Lỗi đọc local price-history-logs.json:', err.message);
      this.logs = [];
    }
  }

  _saveLocalFile() {
    if (isServerless || this._disableDiskPersistence) return;
    try {
      const dir = path.dirname(DEFAULT_DATA_FILE);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      const trimmed = this.logs.slice(0, MAX_LOCAL_LOGS);
      const tmpPath = `${DEFAULT_DATA_FILE}.tmp.${process.pid}.${Date.now()}`;
      fs.writeFileSync(tmpPath, JSON.stringify(trimmed, null, 2), 'utf8');
      fs.renameSync(tmpPath, DEFAULT_DATA_FILE);
    } catch (err) {
      console.error('[PriceHistoryStore] Lỗi ghi local price-history-logs.json:', err.message);
    }
  }

  _nextMonotonicDate() {
    const now = Date.now();
    const nextMs = now > this._lastTsMs ? now : this._lastTsMs + 1;
    this._lastTsMs = nextMs;
    return new Date(nextMs).toISOString();
  }

  _normalizeDoc(d) {
    if (!d) return null;
    const priceBefore = toSafePrice(d.priceBefore);
    const priceAfter = toSafePrice(d.priceAfter);
    const priceDelta = priceAfter - priceBefore;
    const rawOrigB = toSafePrice(d.originalPriceBefore !== undefined ? d.originalPriceBefore : priceBefore);
    const rawOrigA = toSafePrice(d.originalPriceAfter !== undefined ? d.originalPriceAfter : priceAfter);
    const originalPriceBefore = priceBefore > 0 ? Math.max(priceBefore, rawOrigB) : rawOrigB;
    const originalPriceAfter = priceAfter > 0 ? Math.max(priceAfter, rawOrigA) : rawOrigA;

    let priceDeltaPercent = d.priceDeltaPercent;
    if (priceDeltaPercent === undefined || priceDeltaPercent === null) {
      priceDeltaPercent =
        priceBefore > 0 && priceDelta !== 0
          ? Math.round((priceDelta / priceBefore) * 1000) / 10
          : null;
    } else {
      priceDeltaPercent = Number.isFinite(Number(priceDeltaPercent)) ? Number(priceDeltaPercent) : null;
    }

    const changeType = CHANGE_TYPE_META[d.changeType]
      ? d.changeType
      : (priceDelta > 0 ? 'price_increase' : (priceDelta < 0 ? 'price_decrease' : 'original_price_change'));
    const meta = CHANGE_TYPE_META[changeType];
    const priceScope = ['product', 'variant', 'size'].includes(d.priceScope) ? d.priceScope : 'product';

    return {
      id: String(d.id || `plog_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`),
      productId: String(d.productId || ''),
      productName: String(d.productName || 'Sản phẩm ATELIER'),
      productSlug: String(d.productSlug || ''),
      productImage: String(d.productImage || '/images/placeholder-accessory.svg'),
      priceScope,
      variantId: String(d.variantId || ''),
      variantSku: String(d.variantSku || ''),
      colorName: String(d.colorName || ''),
      sizeName: String(d.sizeName || ''),
      variantLabel: String(d.variantLabel || 'Mặc định'),
      changeType,
      changeLabel: meta.label,
      changeShortLabel: meta.shortLabel,
      badgeBg: meta.badgeBg,
      badgeColor: meta.badgeColor,
      badgeBorder: meta.badgeBorder,
      priceBefore,
      priceAfter,
      priceDelta,
      priceDeltaPercent,
      originalPriceBefore,
      originalPriceAfter,
      discountBefore:
        d.discountBefore !== undefined
          ? Math.max(0, Number(d.discountBefore) || 0)
          : pricingPolicy.calcExactDiscountPercent(priceBefore, originalPriceBefore),
      discountAfter:
        d.discountAfter !== undefined
          ? Math.max(0, Number(d.discountAfter) || 0)
          : pricingPolicy.calcExactDiscountPercent(priceAfter, originalPriceAfter),
      reason: String(d.reason || meta.label).trim().slice(0, 400),
      actorType: ['admin', 'staff', 'system'].includes(d.actorType) ? d.actorType : 'admin',
      actorId: String(d.actorId || ''),
      actorName: String(d.actorName || 'Quản trị viên'),
      actorRole: String(d.actorRole || 'admin'),
      createdAt: toIsoSafe(d.createdAt)
    };
  }

  recordChange(rawEntry = {}) {
    this._ensureLocalLoaded();
    const priceBefore = toSafePrice(rawEntry.priceBefore);
    const priceAfter = toSafePrice(rawEntry.priceAfter);
    const rawOrigBefore = toSafePrice(rawEntry.originalPriceBefore !== undefined ? rawEntry.originalPriceBefore : priceBefore);
    const rawOrigAfter = toSafePrice(rawEntry.originalPriceAfter !== undefined ? rawEntry.originalPriceAfter : priceAfter);
    const originalPriceBefore = priceBefore > 0 ? Math.max(priceBefore, rawOrigBefore) : rawOrigBefore;
    const originalPriceAfter = priceAfter > 0 ? Math.max(priceAfter, rawOrigAfter) : rawOrigAfter;
    const forcedType = CHANGE_TYPE_META[rawEntry.changeType] ? rawEntry.changeType : '';

    if (!forcedType && priceBefore === priceAfter && originalPriceBefore === originalPriceAfter) {
      return null;
    }

    const priceDelta = priceAfter - priceBefore;
    const changeType =
      forcedType ||
      (priceDelta > 0
        ? 'price_increase'
        : (priceDelta < 0 ? 'price_decrease' : 'original_price_change'));

    const priceDeltaPercent =
      priceBefore > 0 && priceDelta !== 0
        ? Math.round((priceDelta / priceBefore) * 1000) / 10
        : null;

    const discountBefore = pricingPolicy.calcExactDiscountPercent(priceBefore, originalPriceBefore);
    const discountAfter = pricingPolicy.calcExactDiscountPercent(priceAfter, originalPriceAfter);
    const createdAtIso = rawEntry.createdAt ? toIsoSafe(rawEntry.createdAt) : this._nextMonotonicDate();
    const id = String(rawEntry.id || `plog_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`);

    const entry = this._normalizeDoc({
      ...rawEntry,
      id,
      changeType,
      priceBefore,
      priceAfter,
      priceDelta,
      priceDeltaPercent,
      originalPriceBefore,
      originalPriceAfter,
      discountBefore,
      discountAfter,
      createdAt: createdAtIso
    });

    this.logs.unshift(entry);
    if (this.logs.length > MAX_LOCAL_LOGS) {
      this.logs.length = MAX_LOCAL_LOGS;
    }
    this._saveLocalFile();

    if (this._isMongoConnected()) {
      const mongoPayload = {
        id: entry.id,
        productId: entry.productId,
        productName: entry.productName,
        productSlug: entry.productSlug,
        productImage: entry.productImage,
        priceScope: entry.priceScope,
        variantId: entry.variantId,
        variantSku: entry.variantSku,
        colorName: entry.colorName,
        sizeName: entry.sizeName,
        variantLabel: entry.variantLabel,
        changeType: entry.changeType,
        priceBefore: entry.priceBefore,
        priceAfter: entry.priceAfter,
        priceDelta: entry.priceDelta,
        priceDeltaPercent: entry.priceDeltaPercent,
        originalPriceBefore: entry.originalPriceBefore,
        originalPriceAfter: entry.originalPriceAfter,
        discountBefore: entry.discountBefore,
        discountAfter: entry.discountAfter,
        reason: entry.reason,
        actorType: entry.actorType,
        actorId: entry.actorId,
        actorName: entry.actorName,
        actorRole: entry.actorRole,
        createdAt: new Date(entry.createdAt)
      };

      this._pendingWrites = this._pendingWrites
        .then(() => PriceChangeLog.create(mongoPayload))
        .catch(err => {
          console.error('[PriceHistoryStore MongoDB Error]:', err.message);
        });
    }

    return entry;
  }

  async flushPendingWrites(timeoutMs = 8000) {
    try {
      await Promise.race([
        this._pendingWrites,
        new Promise(resolve => setTimeout(resolve, Math.max(500, Number(timeoutMs) || 8000)))
      ]);
    } catch (_) {}
  }

  _buildMongoFilter({ productId, variantKey, changeType, search, dateFrom, dateTo } = {}) {
    const filter = {};
    const andClauses = [];

    const cleanPid = String(productId || '').trim();
    if (cleanPid) filter.productId = cleanPid;

    const cleanType = String(changeType || '').trim();
    if (cleanType && CHANGE_TYPE_META[cleanType]) filter.changeType = cleanType;

    const cleanVar = String(variantKey || '').trim();
    if (cleanVar) {
      const rxVar = new RegExp(`^${cleanVar.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i');
      andClauses.push({
        $or: [
          { variantId: cleanVar },
          { sizeName: rxVar },
          { colorName: rxVar },
          { variantLabel: rxVar }
        ]
      });
    }

    const cleanSearch = String(search || '').trim();
    if (cleanSearch) {
      const rx = new RegExp(cleanSearch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      andClauses.push({
        $or: [
          { id: rx },
          { productName: rx },
          { productId: rx },
          { variantLabel: rx },
          { variantSku: rx },
          { colorName: rx },
          { sizeName: rx },
          { reason: rx },
          { actorName: rx },
          { actorRole: rx }
        ]
      });
    }

    const fromMs = dateFrom ? Date.parse(`${String(dateFrom).trim()}T00:00:00.000+07:00`) : NaN;
    const toMs = dateTo ? Date.parse(`${String(dateTo).trim()}T23:59:59.999+07:00`) : NaN;
    if (!Number.isNaN(fromMs) || !Number.isNaN(toMs)) {
      filter.createdAt = {};
      if (!Number.isNaN(fromMs)) filter.createdAt.$gte = new Date(fromMs);
      if (!Number.isNaN(toMs)) filter.createdAt.$lte = new Date(toMs);
    }

    if (andClauses.length > 0) {
      filter.$and = andClauses;
    }
    return filter;
  }

  _computeStatsFromRows(rows = []) {
    const prodSet = new Set();
    const stats = {
      totalChanges: 0,
      increaseCount: 0,
      decreaseCount: 0,
      originalOnlyCount: 0,
      affectedProductsCount: 0
    };
    for (const r of rows) {
      if (!r) continue;
      stats.totalChanges += 1;
      if (r.productId) prodSet.add(String(r.productId));
      if (r.changeType === 'price_increase') stats.increaseCount += 1;
      else if (r.changeType === 'price_decrease') stats.decreaseCount += 1;
      else if (r.changeType === 'original_price_change') stats.originalOnlyCount += 1;
    }
    stats.affectedProductsCount = prodSet.size;
    return stats;
  }

  async _aggregateStatsMongo() {
    const [res, productIds] = await Promise.all([
      PriceChangeLog.aggregate([
        {
          $group: {
            _id: null,
            totalChanges: { $sum: 1 },
            increaseCount: { $sum: { $cond: [{ $eq: ['$changeType', 'price_increase'] }, 1, 0] } },
            decreaseCount: { $sum: { $cond: [{ $eq: ['$changeType', 'price_decrease'] }, 1, 0] } },
            originalOnlyCount: { $sum: { $cond: [{ $eq: ['$changeType', 'original_price_change'] }, 1, 0] } }
          }
        }
      ]),
      PriceChangeLog.distinct('productId')
    ]);
    const row = (res && res[0]) || {};
    return {
      totalChanges: Number(row.totalChanges) || 0,
      increaseCount: Number(row.increaseCount) || 0,
      decreaseCount: Number(row.decreaseCount) || 0,
      originalOnlyCount: Number(row.originalOnlyCount) || 0,
      affectedProductsCount: Array.isArray(productIds) ? productIds.filter(Boolean).length : 0
    };
  }

  async listLogs({
    productId = '',
    variantKey = '',
    changeType = '',
    search = '',
    dateFrom = '',
    dateTo = '',
    page = 1,
    limit = 30
  } = {}) {
    this._ensureLocalLoaded();
    await this.flushPendingWrites();

    const pageNum = Math.max(1, Number(page) || 1);
    const limitNum = Math.min(2000, Math.max(1, Number(limit) || 30));

    if (this._isMongoConnected()) {
      const filter = this._buildMongoFilter({
        productId,
        variantKey,
        changeType,
        search,
        dateFrom,
        dateTo
      });
      const [totalItems, globalStats] = await Promise.all([
        PriceChangeLog.countDocuments(filter),
        this._aggregateStatsMongo()
      ]);
      const totalPages = Math.max(1, Math.ceil(totalItems / limitNum));
      const safePage = Math.min(pageNum, totalPages);
      const docs = await PriceChangeLog.find(filter)
        .sort({ createdAt: -1, _id: -1 })
        .skip((safePage - 1) * limitNum)
        .limit(limitNum)
        .lean();

      return {
        logs: docs.map(d => this._normalizeDoc(d)),
        pagination: {
          page: safePage,
          limit: limitNum,
          totalItems,
          totalPages
        },
        stats: globalStats
      };
    }

    const cleanPid = String(productId || '').trim();
    const cleanVar = normalizeKey(variantKey);
    const cleanType = String(changeType || '').trim();
    const cleanSearch = normalizeKey(search);
    const fromMs = dateFrom ? Date.parse(`${String(dateFrom).trim()}T00:00:00.000+07:00`) : NaN;
    const toMs = dateTo ? Date.parse(`${String(dateTo).trim()}T23:59:59.999+07:00`) : NaN;

    const filtered = this.logs
      .filter(r => {
        if (!r) return false;
        if (cleanPid && r.productId !== cleanPid) return false;
        if (cleanType && CHANGE_TYPE_META[cleanType] && r.changeType !== cleanType) return false;
        if (cleanVar) {
          const matchesVar =
            normalizeKey(r.variantId) === cleanVar ||
            normalizeKey(r.sizeName) === cleanVar ||
            normalizeKey(r.colorName) === cleanVar ||
            normalizeKey(r.variantLabel) === cleanVar;
          if (!matchesVar) return false;
        }
        if (!Number.isNaN(fromMs) || !Number.isNaN(toMs)) {
          const tMs = Date.parse(r.createdAt || '');
          if (Number.isNaN(tMs)) return false;
          if (!Number.isNaN(fromMs) && tMs < fromMs) return false;
          if (!Number.isNaN(toMs) && tMs > toMs) return false;
        }
        if (cleanSearch) {
          const hay = normalizeKey(
            [
              r.id,
              r.productName,
              r.productId,
              r.variantLabel,
              r.variantSku,
              r.colorName,
              r.sizeName,
              r.reason,
              r.actorName,
              r.actorRole
            ].join(' ')
          );
          if (!hay.includes(cleanSearch)) return false;
        }
        return true;
      })
      .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));

    const totalItems = filtered.length;
    const totalPages = Math.max(1, Math.ceil(totalItems / limitNum));
    const safePage = Math.min(pageNum, totalPages);
    const paged = filtered.slice((safePage - 1) * limitNum, safePage * limitNum);

    return {
      logs: paged.map(d => this._normalizeDoc(d)),
      pagination: {
        page: safePage,
        limit: limitNum,
        totalItems,
        totalPages
      },
      stats: this._computeStatsFromRows(this.logs)
    };
  }

  buildCsv(logs = []) {
    const headers = [
      'Mã Log',
      'Thời Điểm',
      'Mã Sản Phẩm',
      'Tên Sản Phẩm',
      'Phạm Vi',
      'Phiên Bản Áp Dụng',
      'SKU',
      'Loại Thay Đổi',
      'Giá Bán Trước (đ)',
      'Giá Bán Sau (đ)',
      'Chênh Lệch (đ)',
      'Chênh Lệch (%)',
      'Giá Niêm Yết Trước (đ)',
      'Giá Niêm Yết Sau (đ)',
      'Giảm Giá Trước (%)',
      'Giảm Giá Sau (%)',
      'Người Thực Hiện',
      'Vai Trò',
      'Lý Do'
    ];
    const lines = [headers.map(escapeCsvCell).join(',')];
    for (const r of logs || []) {
      const dt = new Date(r.createdAt).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' });
      const row = [
        r.id,
        dt,
        r.productId,
        r.productName,
        r.priceScope,
        r.variantLabel,
        r.variantSku,
        r.changeShortLabel || r.changeType,
        r.priceBefore,
        r.priceAfter,
        r.priceDelta,
        r.priceDeltaPercent !== null ? `${r.priceDeltaPercent}%` : '',
        r.originalPriceBefore,
        r.originalPriceAfter,
        r.discountBefore,
        r.discountAfter,
        r.actorName,
        r.actorRole,
        r.reason
      ];
      lines.push(row.map(escapeCsvCell).join(','));
    }
    return `\uFEFF${lines.join('\r\n')}`;
  }
}

const instance = new PriceHistoryStore();
instance.CHANGE_TYPE_META = CHANGE_TYPE_META;
instance.escapeCsvCell = escapeCsvCell;

module.exports = instance;

