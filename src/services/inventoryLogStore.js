const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const mongoose = require('mongoose');
const InventoryLog = require('../models/InventoryLog');
const { isServerless } = require('../utils/runtimeEnv');

const DEFAULT_DATA_FILE = path.join(__dirname, '../data/inventory-logs.json');
const MAX_LOCAL_LOGS = 5000;

const MOVEMENT_META = {
  initial_stock: {
    key: 'initial_stock',
    label: 'Khởi tạo tồn kho',
    shortLabel: 'Khởi tạo',
    badgeBg: '#F1F5F9',
    badgeColor: '#334155',
    badgeBorder: '#CBD5E1',
    direction: 'in'
  },
  stock_in: {
    key: 'stock_in',
    label: 'Nhập hàng vào kho',
    shortLabel: 'Nhập kho (+)',
    badgeBg: '#ECFDF5',
    badgeColor: '#047857',
    badgeBorder: '#A7F3D0',
    direction: 'in'
  },
  stock_out: {
    key: 'stock_out',
    label: 'Xuất kho thủ công',
    shortLabel: 'Xuất kho (-)',
    badgeBg: '#FEF2F2',
    badgeColor: '#B91C1C',
    badgeBorder: '#FECACA',
    direction: 'out'
  },
  manual_adjustment: {
    key: 'manual_adjustment',
    label: 'Điều chỉnh / Kiểm kê',
    shortLabel: 'Kiểm kê',
    badgeBg: '#F3E8FF',
    badgeColor: '#6B21A8',
    badgeBorder: '#D8B4FE',
    direction: 'mixed'
  },
  order_reserve: {
    key: 'order_reserve',
    label: 'Giữ hàng cho đơn',
    shortLabel: 'Giữ hàng (-)',
    badgeBg: '#EFF6FF',
    badgeColor: '#1D4ED8',
    badgeBorder: '#BFDBFE',
    direction: 'out'
  },
  order_expired_release: {
    key: 'order_expired_release',
    label: 'Hoàn kho đơn hết hạn',
    shortLabel: 'Đơn hết hạn (+)',
    badgeBg: '#FEF3C7',
    badgeColor: '#B45309',
    badgeBorder: '#FDE68A',
    direction: 'in'
  },
  order_cancelled_release: {
    key: 'order_cancelled_release',
    label: 'Hoàn kho đơn hủy',
    shortLabel: 'Đơn hủy (+)',
    badgeBg: '#DCFCE7',
    badgeColor: '#15803D',
    badgeBorder: '#BBF7D0',
    direction: 'in'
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

function toSafeInt(val, minVal = 0) {
  const num = Math.round(Number(val) || 0);
  return minVal !== null && num < minVal ? minVal : num;
}

function toIsoSafe(val) {
  if (!val) return new Date().toISOString();
  const d = new Date(val);
  return Number.isNaN(d.getTime()) ? new Date().toISOString() : d.toISOString();
}

class InventoryLogStore {
  constructor() {
    this.logs = [];
    this._localLoaded = false;
    this._pendingWrites = Promise.resolve();
    this._lastTsMs = 0;
  }

  _isMongoConnected() {
    return mongoose.connection && mongoose.connection.readyState === 1;
  }

  _ensureLocalLoaded() {
    if (this._localLoaded) return;
    this._localLoaded = true;
    try {
      if (fs.existsSync(DEFAULT_DATA_FILE)) {
        const raw = fs.readFileSync(DEFAULT_DATA_FILE, 'utf8');
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          this.logs = parsed.map(d => this._normalizeDoc(d)).filter(Boolean);
        }
      }
    } catch (err) {
      console.error('[InventoryLogStore] Lỗi đọc local inventory-logs.json:', err.message);
      this.logs = [];
    }
  }

  _saveLocalFile() {
    if (isServerless) return;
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
      console.error('[InventoryLogStore] Lỗi ghi local inventory-logs.json:', err.message);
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
    const movementType = MOVEMENT_META[d.movementType] ? d.movementType : 'manual_adjustment';
    const meta = MOVEMENT_META[movementType];
    const quantityBefore = toSafeInt(d.quantityBefore, 0);
    const quantityAfter = toSafeInt(d.quantityAfter, 0);
    const delta = quantityAfter - quantityBefore;
    const stockScope = ['product', 'variant', 'size'].includes(d.stockScope) ? d.stockScope : 'product';

    return {
      id: String(d.id || `inv_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`),
      productId: String(d.productId || ''),
      productName: String(d.productName || 'Sản phẩm ATELIER'),
      productSlug: String(d.productSlug || ''),
      productImage: String(d.productImage || '/images/placeholder-accessory.svg'),
      stockScope,
      variantId: String(d.variantId || ''),
      variantSku: String(d.variantSku || ''),
      colorName: String(d.colorName || ''),
      sizeName: String(d.sizeName || ''),
      variantLabel: String(d.variantLabel || 'Mặc định'),
      movementType,
      movementLabel: meta.label,
      movementShortLabel: meta.shortLabel,
      badgeBg: meta.badgeBg,
      badgeColor: meta.badgeColor,
      badgeBorder: meta.badgeBorder,
      quantityBefore,
      delta,
      quantityAfter,
      productStockBefore: toSafeInt(d.productStockBefore, 0),
      productStockAfter: toSafeInt(d.productStockAfter, 0),
      reason: String(d.reason || meta.label).trim().slice(0, 400),
      orderId: String(d.orderId || ''),
      orderCode: String(d.orderCode || '').trim().toUpperCase(),
      referenceCode: String(d.referenceCode || '').trim(),
      actorType: ['admin', 'staff', 'customer', 'system'].includes(d.actorType) ? d.actorType : 'system',
      actorId: String(d.actorId || ''),
      actorName: String(d.actorName || 'Hệ thống'),
      actorRole: String(d.actorRole || ''),
      createdAt: toIsoSafe(d.createdAt)
    };
  }

  recordMovement(rawEntry = {}) {
    this._ensureLocalLoaded();
    const quantityBefore = toSafeInt(rawEntry.quantityBefore, 0);
    const quantityAfter = toSafeInt(rawEntry.quantityAfter, 0);
    const delta = quantityAfter - quantityBefore;
    if (delta === 0) return null;

    const movementType = MOVEMENT_META[rawEntry.movementType] ? rawEntry.movementType : 'manual_adjustment';
    const createdAtIso = rawEntry.createdAt ? toIsoSafe(rawEntry.createdAt) : this._nextMonotonicDate();
    const id = String(rawEntry.id || `inv_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`);

    const entry = this._normalizeDoc({
      ...rawEntry,
      id,
      movementType,
      quantityBefore,
      delta,
      quantityAfter,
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
        stockScope: entry.stockScope,
        variantId: entry.variantId,
        variantSku: entry.variantSku,
        colorName: entry.colorName,
        sizeName: entry.sizeName,
        variantLabel: entry.variantLabel,
        movementType: entry.movementType,
        quantityBefore: entry.quantityBefore,
        delta: entry.delta,
        quantityAfter: entry.quantityAfter,
        productStockBefore: entry.productStockBefore,
        productStockAfter: entry.productStockAfter,
        reason: entry.reason,
        orderId: entry.orderId,
        orderCode: entry.orderCode,
        referenceCode: entry.referenceCode,
        actorType: entry.actorType,
        actorId: entry.actorId,
        actorName: entry.actorName,
        actorRole: entry.actorRole,
        createdAt: new Date(entry.createdAt)
      };

      this._pendingWrites = this._pendingWrites
        .then(() => InventoryLog.create(mongoPayload))
        .catch(err => {
          console.error('[InventoryLogStore MongoDB Error]:', err.message);
        });
    }

    return entry;
  }

  async flushPendingWrites() {
    try {
      await this._pendingWrites;
    } catch (_) {}
  }

  _buildMongoFilter({ productId, variantKey, movementType, orderCode, search, dateFrom, dateTo } = {}) {
    const filter = {};
    const andClauses = [];

    const cleanPid = String(productId || '').trim();
    if (cleanPid) filter.productId = cleanPid;

    const cleanType = String(movementType || '').trim();
    if (cleanType && MOVEMENT_META[cleanType]) filter.movementType = cleanType;

    const cleanOrder = String(orderCode || '').trim().toUpperCase();
    if (cleanOrder) filter.orderCode = cleanOrder;

    const cleanVar = String(variantKey || '').trim();
    if (cleanVar) {
      const rxVar = new RegExp(`^${cleanVar.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i');
      andClauses.push({
        $or: [
          { variantId: cleanVar },
          { sizeName: rxVar },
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
          { orderCode: rx },
          { referenceCode: rx },
          { reason: rx },
          { actorName: rx }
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
    const stats = {
      totalMovements: 0,
      totalInQty: 0,
      totalOutQty: 0,
      initialStockCount: 0,
      stockInCount: 0,
      stockInQty: 0,
      stockOutCount: 0,
      stockOutQty: 0,
      manualAdjustCount: 0,
      reserveCount: 0,
      reserveQty: 0,
      expiredReleaseCount: 0,
      expiredReleaseQty: 0,
      cancelReleaseCount: 0,
      cancelReleaseQty: 0
    };
    for (const r of rows) {
      if (!r) continue;
      stats.totalMovements += 1;
      const d = Number(r.delta) || 0;
      if (d > 0) stats.totalInQty += d;
      if (d < 0) stats.totalOutQty += Math.abs(d);
      if (r.movementType === 'initial_stock') stats.initialStockCount += 1;
      else if (r.movementType === 'stock_in') {
        stats.stockInCount += 1;
        stats.stockInQty += Math.max(0, d);
      } else if (r.movementType === 'stock_out') {
        stats.stockOutCount += 1;
        stats.stockOutQty += Math.abs(d);
      } else if (r.movementType === 'manual_adjustment') {
        stats.manualAdjustCount += 1;
      } else if (r.movementType === 'order_reserve') {
        stats.reserveCount += 1;
        stats.reserveQty += Math.abs(d);
      } else if (r.movementType === 'order_expired_release') {
        stats.expiredReleaseCount += 1;
        stats.expiredReleaseQty += Math.max(0, d);
      } else if (r.movementType === 'order_cancelled_release') {
        stats.cancelReleaseCount += 1;
        stats.cancelReleaseQty += Math.max(0, d);
      }
    }
    return stats;
  }

  async _aggregateStatsMongo(matchFilter = {}) {
    const pipeline = [
      ...(Object.keys(matchFilter).length > 0 ? [{ $match: matchFilter }] : []),
      {
        $group: {
          _id: null,
          totalMovements: { $sum: 1 },
          totalInQty: { $sum: { $cond: [{ $gt: ['$delta', 0] }, '$delta', 0] } },
          totalOutQty: { $sum: { $cond: [{ $lt: ['$delta', 0] }, { $abs: '$delta' }, 0] } },
          initialStockCount: { $sum: { $cond: [{ $eq: ['$movementType', 'initial_stock'] }, 1, 0] } },
          stockInCount: { $sum: { $cond: [{ $eq: ['$movementType', 'stock_in'] }, 1, 0] } },
          stockInQty: {
            $sum: { $cond: [{ $eq: ['$movementType', 'stock_in'] }, { $max: [0, '$delta'] }, 0] }
          },
          stockOutCount: { $sum: { $cond: [{ $eq: ['$movementType', 'stock_out'] }, 1, 0] } },
          stockOutQty: {
            $sum: { $cond: [{ $eq: ['$movementType', 'stock_out'] }, { $abs: '$delta' }, 0] }
          },
          manualAdjustCount: { $sum: { $cond: [{ $eq: ['$movementType', 'manual_adjustment'] }, 1, 0] } },
          reserveCount: { $sum: { $cond: [{ $eq: ['$movementType', 'order_reserve'] }, 1, 0] } },
          reserveQty: {
            $sum: { $cond: [{ $eq: ['$movementType', 'order_reserve'] }, { $abs: '$delta' }, 0] }
          },
          expiredReleaseCount: { $sum: { $cond: [{ $eq: ['$movementType', 'order_expired_release'] }, 1, 0] } },
          expiredReleaseQty: {
            $sum: { $cond: [{ $eq: ['$movementType', 'order_expired_release'] }, { $max: [0, '$delta'] }, 0] }
          },
          cancelReleaseCount: { $sum: { $cond: [{ $eq: ['$movementType', 'order_cancelled_release'] }, 1, 0] } },
          cancelReleaseQty: {
            $sum: { $cond: [{ $eq: ['$movementType', 'order_cancelled_release'] }, { $max: [0, '$delta'] }, 0] }
          }
        }
      }
    ];
    const res = await InventoryLog.aggregate(pipeline);
    const row = (res && res[0]) || {};
    return {
      totalMovements: Number(row.totalMovements) || 0,
      totalInQty: Number(row.totalInQty) || 0,
      totalOutQty: Number(row.totalOutQty) || 0,
      initialStockCount: Number(row.initialStockCount) || 0,
      stockInCount: Number(row.stockInCount) || 0,
      stockInQty: Number(row.stockInQty) || 0,
      stockOutCount: Number(row.stockOutCount) || 0,
      stockOutQty: Number(row.stockOutQty) || 0,
      manualAdjustCount: Number(row.manualAdjustCount) || 0,
      reserveCount: Number(row.reserveCount) || 0,
      reserveQty: Number(row.reserveQty) || 0,
      expiredReleaseCount: Number(row.expiredReleaseCount) || 0,
      expiredReleaseQty: Number(row.expiredReleaseQty) || 0,
      cancelReleaseCount: Number(row.cancelReleaseCount) || 0,
      cancelReleaseQty: Number(row.cancelReleaseQty) || 0
    };
  }

  async getSummary() {
    this._ensureLocalLoaded();
    await this.flushPendingWrites();
    if (this._isMongoConnected()) {
      return this._aggregateStatsMongo({});
    }
    return this._computeStatsFromRows(this.logs);
  }

  async listLogs({
    productId = '',
    variantKey = '',
    movementType = '',
    orderCode = '',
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
        movementType,
        orderCode,
        search,
        dateFrom,
        dateTo
      });
      const [totalItems, globalStats] = await Promise.all([
        InventoryLog.countDocuments(filter),
        this._aggregateStatsMongo({})
      ]);
      const totalPages = Math.max(1, Math.ceil(totalItems / limitNum));
      const safePage = Math.min(pageNum, totalPages);
      const docs = await InventoryLog.find(filter)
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
    const cleanType = String(movementType || '').trim();
    const cleanOrder = String(orderCode || '').trim().toUpperCase();
    const cleanSearch = normalizeKey(search);
    const fromMs = dateFrom ? Date.parse(`${String(dateFrom).trim()}T00:00:00.000+07:00`) : NaN;
    const toMs = dateTo ? Date.parse(`${String(dateTo).trim()}T23:59:59.999+07:00`) : NaN;

    const filtered = this.logs
      .filter(r => {
        if (!r) return false;
        if (cleanPid && r.productId !== cleanPid) return false;
        if (cleanType && MOVEMENT_META[cleanType] && r.movementType !== cleanType) return false;
        if (cleanOrder && r.orderCode !== cleanOrder) return false;
        if (cleanVar) {
          const matchesVar =
            normalizeKey(r.variantId) === cleanVar ||
            normalizeKey(r.sizeName) === cleanVar ||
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
              r.orderCode,
              r.referenceCode,
              r.reason,
              r.actorName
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
}

const instance = new InventoryLogStore();
instance.MOVEMENT_META = MOVEMENT_META;

module.exports = instance;

