const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const mongoose = require('mongoose');
const ReturnRequest = require('../models/ReturnRequest');
const dbStore = require('./dbStore');
const storePolicy = require('../utils/storePolicy');
const { isServerless } = require('../utils/runtimeEnv');
const { classifyOrder } = require('../utils/orderWorkflow');
const { normalizePhoneDigits } = require('../utils/orderTrackingHelper');

const DEFAULT_DATA_FILE = path.join(__dirname, '../data/return-requests.json');
const UPLOAD_RETURNS_DIR = path.join(__dirname, '../../public/uploads/returns');

const REQUEST_TYPE_META = {
  exchange: {
    key: 'exchange',
    label: 'Đổi hàng / Đổi size',
    shortLabel: 'Đổi hàng',
    badgeBg: '#EFF6FF',
    badgeColor: '#1D4ED8'
  },
  return_refund: {
    key: 'return_refund',
    label: 'Trả hàng hoàn tiền',
    shortLabel: 'Trả hàng',
    badgeBg: '#FEF3C7',
    badgeColor: '#B45309'
  },
  warranty: {
    key: 'warranty',
    label: 'Bảo hành chính hãng',
    shortLabel: 'Bảo hành',
    badgeBg: '#F3E8FF',
    badgeColor: '#7E22CE'
  }
};

const STATUS_META = {
  pending: {
    key: 'pending',
    label: 'Chờ duyệt',
    badgeBg: '#FEF3C7',
    badgeColor: '#B45309'
  },
  approved: {
    key: 'approved',
    label: 'Đã duyệt (Đang xử lý)',
    badgeBg: '#DBEAFE',
    badgeColor: '#1D4ED8'
  },
  rejected: {
    key: 'rejected',
    label: 'Từ chối',
    badgeBg: '#FEE2E2',
    badgeColor: '#B91C1C'
  },
  completed: {
    key: 'completed',
    label: 'Đã xử lý',
    badgeBg: '#DCFCE7',
    badgeColor: '#15803D'
  },
  cancelled: {
    key: 'cancelled',
    label: 'Khách đã hủy',
    badgeBg: '#F1F5F9',
    badgeColor: '#475569'
  }
};

const REFUND_STATUS_LABELS = {
  not_applicable: 'Không áp dụng',
  pending_refund: 'Chờ hoàn tiền',
  refunded: 'Đã hoàn tiền'
};

const REFUND_CHANNEL_LABELS = {
  bank_transfer: 'Chuyển khoản ngân hàng',
  vnpay_refund: 'Hoàn qua cổng VNPAY'
};

const REASON_OPTIONS = [
  { code: 'wrong_size', label: 'Không vừa size / kích cỡ, muốn đổi size khác', types: ['exchange'] },
  { code: 'change_color_variant', label: 'Muốn đổi màu sắc / phiên bản khác', types: ['exchange'] },
  { code: 'not_suitable', label: 'Sản phẩm chưa phù hợp nhu cầu / muốn trả hàng', types: ['return_refund', 'exchange'] },
  { code: 'wrong_item_delivered', label: 'Giao nhầm mẫu / sai màu / sai size', types: ['exchange', 'return_refund'] },
  { code: 'defective_on_arrival', label: 'Sản phẩm lỗi kỹ thuật / trầy xước khi nhận', types: ['exchange', 'return_refund', 'warranty'] },
  { code: 'warranty_hardware', label: 'Hỏng khóa kéo / khóa tự động / chốt kim loại', types: ['warranty'] },
  { code: 'warranty_material', label: 'Bung chỉ khâu / lỗi da / bong tróc tự nhiên', types: ['warranty'] },
  { code: 'other', label: 'Lý do khác', types: ['exchange', 'return_refund', 'warranty'] }
];

function createHttpError(message, statusCode = 400, code = '') {
  const err = new Error(message);
  err.statusCode = statusCode;
  if (code) err.code = code;
  return err;
}

function makeId(prefix = 'rma') {
  return `${prefix}_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
}

function makeRequestCode() {
  const num = crypto.randomInt(100000, 999999);
  return `RMA-${num}`;
}

function normalizeText(str = '', maxLen = 1500) {
  return String(str || '')
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function toIsoSafe(val, fallback = null) {
  if (!val) return fallback;
  const d = new Date(val);
  return Number.isNaN(d.getTime()) ? fallback : d.toISOString();
}

function buildItemMatchKey(it = {}) {
  const pid = String(it.productId || '').trim();
  const idx = Number.isInteger(Number(it.itemIndex)) ? Number(it.itemIndex) : -1;
  const name = String(it.productName || it.name || '').trim().toLowerCase();
  const color = String(it.color || '').trim().toLowerCase();
  const size = String(it.size || '').trim().toLowerCase();
  return pid ? `${pid}|${color}|${size}|${idx >= 0 ? idx : ''}` : `${name}|${color}|${size}|${idx >= 0 ? idx : ''}`;
}

function getReasonLabel(reasonCode = '') {
  const found = REASON_OPTIONS.find(r => r.code === String(reasonCode || '').trim());
  return found ? found.label : 'Lý do khác';
}

class ReturnRequestStore {
  constructor(options = {}) {
    this.dataFile = options.dataFile || process.env.RETURN_REQUEST_DATA_FILE || DEFAULT_DATA_FILE;
    this.requests = [];
    this._hadMongoConnection = false;
    this._localFileMtimeMs = 0;
    this._loadLocalFile();

    if (mongoose.connection && typeof mongoose.connection.on === 'function') {
      if (mongoose.connection.readyState === 1) {
        this._hadMongoConnection = true;
      }
      mongoose.connection.on('connected', () => {
        this._hadMongoConnection = true;
      });
    }
  }

  _loadLocalFile() {
    try {
      if (!fs.existsSync(this.dataFile)) return;
      const stat = fs.statSync(this.dataFile);
      const raw = fs.readFileSync(this.dataFile, 'utf8');
      if (!raw || !raw.trim()) {
        this._localFileMtimeMs = stat.mtimeMs;
        return;
      }
      const parsed = JSON.parse(raw);
      if (parsed && Array.isArray(parsed.requests)) {
        this.requests = parsed.requests.map(d => this._normalizeDoc(d)).filter(Boolean);
      }
      this._localFileMtimeMs = stat.mtimeMs;
    } catch (err) {
      console.warn('[ReturnRequestStore] Lỗi đọc file cục bộ:', err.message);
    }
  }

  _saveLocalFile({ strict = false } = {}) {
    if (isServerless) return;
    try {
      const dir = path.dirname(this.dataFile);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      const payload = { requests: this.requests };
      const tmpPath = `${this.dataFile}.${process.pid}.${Date.now()}.${crypto.randomBytes(2).toString('hex')}.tmp`;
      fs.writeFileSync(tmpPath, JSON.stringify(payload, null, 2), 'utf8');
      fs.renameSync(tmpPath, this.dataFile);
      try {
        this._localFileMtimeMs = fs.statSync(this.dataFile).mtimeMs;
      } catch (e) {}
    } catch (err) {
      console.error('[ReturnRequestStore] Lỗi ghi file cục bộ:', err.message);
      if (strict) {
        throw createHttpError('Không thể lưu dữ liệu yêu cầu đổi trả vào bộ nhớ lưu trữ.', 503, 'STORAGE_WRITE_FAILED');
      }
    }
  }

  _syncLocalFileIfChanged() {
    if (this._isMongoReady()) return;
    try {
      if (!fs.existsSync(this.dataFile)) return;
      const stat = fs.statSync(this.dataFile);
      if (stat.mtimeMs > this._localFileMtimeMs) {
        this._loadLocalFile();
      }
    } catch (e) {}
  }

  _isMongoReady() {
    return Boolean(mongoose.connection && mongoose.connection.readyState === 1);
  }

  async _ensureReady() {
    if (this._isMongoReady()) {
      this._hadMongoConnection = true;
      return;
    }
    if (dbStore && dbStore.mongoReadyPromise) {
      try {
        await dbStore.mongoReadyPromise;
      } catch (e) {}
    }
    if (this._isMongoReady()) {
      this._hadMongoConnection = true;
    } else if (this._hadMongoConnection) {
      throw createHttpError(
        'Kết nối cơ sở dữ liệu đổi trả / bảo hành đang tạm gián đoạn. Vui lòng thử lại sau ít giây.',
        503,
        'DATABASE_UNAVAILABLE'
      );
    } else {
      this._syncLocalFileIfChanged();
    }
  }

  _assertMongoOrFailOnDrop() {
    if (this._isMongoReady()) return true;
    if (this._hadMongoConnection) {
      throw createHttpError(
        'Kết nối cơ sở dữ liệu đổi trả / bảo hành đang tạm gián đoạn. Vui lòng thử lại sau ít giây.',
        503,
        'DATABASE_UNAVAILABLE'
      );
    }
    return false;
  }

  _normalizeDoc(raw) {
    if (!raw) return null;
    const d = typeof raw.toObject === 'function' ? raw.toObject() : { ...raw };
    const reqType = REQUEST_TYPE_META[d.requestType] ? d.requestType : 'exchange';
    const status = STATUS_META[d.status] ? d.status : 'pending';
    const typeMeta = REQUEST_TYPE_META[reqType];
    const statusMeta = STATUS_META[status];

    return {
      id: String(d.id || d._id || ''),
      requestCode: String(d.requestCode || '').trim().toUpperCase(),
      orderId: String(d.orderId || ''),
      orderCode: String(d.orderCode || '').trim().toUpperCase(),
      userId: d.userId ? String(d.userId) : null,
      customerType: d.customerType === 'member' ? 'member' : 'guest',
      customerName: String(d.customerName || 'Quý khách'),
      customerPhone: String(d.customerPhone || ''),
      customerPhoneDigits: String(d.customerPhoneDigits || normalizePhoneDigits(d.customerPhone || '')),
      customerEmail: String(d.customerEmail || ''),
      requestType: reqType,
      requestTypeLabel: typeMeta.label,
      requestTypeShortLabel: typeMeta.shortLabel,
      items: Array.isArray(d.items)
        ? d.items.map(it => ({
            itemIndex: Number(it.itemIndex) || 0,
            productId: String(it.productId || ''),
            productName: String(it.productName || 'Phụ kiện ATELIER'),
            color: String(it.color || 'Tiêu chuẩn'),
            size: String(it.size || ''),
            quantity: Math.max(1, Number(it.quantity) || 1),
            maxOrderedQuantity: Math.max(1, Number(it.maxOrderedQuantity) || Number(it.quantity) || 1),
            price: Math.max(0, Number(it.price) || 0),
            image: String(it.image || '/images/placeholder-accessory.svg'),
            warrantyMonths: Math.max(1, Number(it.warrantyMonths) || storePolicy.DEFAULT_WARRANTY_MONTHS),
            desiredOption: String(it.desiredOption || '')
          }))
        : [],
      reasonCode: String(d.reasonCode || 'other'),
      reasonLabel: String(d.reasonLabel || getReasonLabel(d.reasonCode)),
      reasonDetail: String(d.reasonDetail || ''),
      evidenceImages: Array.isArray(d.evidenceImages) ? d.evidenceImages.filter(Boolean).slice(0, 4) : [],
      status,
      statusLabel: statusMeta.label,
      policyEligible: d.policyEligible !== false,
      policyDaysElapsed: Math.max(0, Number(d.policyDaysElapsed) || 0),
      policyWindowDays: Math.max(1, Number(d.policyWindowDays) || storePolicy.RETURN_WINDOW_DAYS),
      policyWarrantyMonths: d.policyWarrantyMonths != null ? Number(d.policyWarrantyMonths) : null,
      policySummary: String(d.policySummary || ''),
      orderPaymentMethod: String(d.orderPaymentMethod || 'cod'),
      orderPaymentSubMethod: String(d.orderPaymentSubMethod || ''),
      orderPaymentBankCode: String(d.orderPaymentBankCode || ''),
      orderPaymentTransactionNo: String(d.orderPaymentTransactionNo || ''),
      orderPaidAt: toIsoSafe(d.orderPaidAt, null),
      estimatedRefundAmount: Math.max(0, Math.round(Number(d.estimatedRefundAmount) || 0)),
      allocatedDiscountAmount: Math.max(0, Math.round(Number(d.allocatedDiscountAmount) || 0)),
      refundMethodPreference: String(d.refundMethodPreference || ''),
      refundBankName: String(d.refundBankName || ''),
      refundAccountNumber: String(d.refundAccountNumber || ''),
      refundAccountHolder: String(d.refundAccountHolder || ''),
      refundStatus: REFUND_STATUS_LABELS[d.refundStatus] ? d.refundStatus : (reqType === 'return_refund' ? 'pending_refund' : 'not_applicable'),
      refundStatusLabel: REFUND_STATUS_LABELS[d.refundStatus] || (reqType === 'return_refund' ? REFUND_STATUS_LABELS.pending_refund : REFUND_STATUS_LABELS.not_applicable),
      refundAmount: Math.max(0, Math.round(Number(d.refundAmount) || 0)),
      refundChannel: String(d.refundChannel || ''),
      refundChannelLabel: REFUND_CHANNEL_LABELS[d.refundChannel] || '',
      refundTransactionRef: String(d.refundTransactionRef || ''),
      refundedAt: toIsoSafe(d.refundedAt, null),
      adminNote: String(d.adminNote || ''),
      rejectReason: String(d.rejectReason || ''),
      resolutionNote: String(d.resolutionNote || ''),
      processedById: d.processedById ? String(d.processedById) : null,
      processedByName: String(d.processedByName || ''),
      processedByRole: String(d.processedByRole || ''),
      processedAt: toIsoSafe(d.processedAt, null),
      completedAt: toIsoSafe(d.completedAt, null),
      history: Array.isArray(d.history)
        ? d.history.map(h => ({
            status: String(h.status || ''),
            actionLabel: String(h.actionLabel || ''),
            actorId: String(h.actorId || ''),
            actorName: String(h.actorName || ''),
            actorRole: String(h.actorRole || ''),
            note: String(h.note || ''),
            createdAt: toIsoSafe(h.createdAt, new Date().toISOString())
          }))
        : [],
      createdAt: toIsoSafe(d.createdAt, new Date().toISOString()),
      updatedAt: toIsoSafe(d.updatedAt, new Date().toISOString())
    };
  }

  _sanitizeEvidenceImages(rawImages = []) {
    if (!Array.isArray(rawImages)) return [];
    const safe = [];
    for (const url of rawImages) {
      const str = String(url || '').trim();
      if (!str) continue;
      const isLocalUpload = str.startsWith('/uploads/returns/') && !str.includes('..');
      const isSafeDataUri =
        str.length <= 7 * 1024 * 1024 &&
        /^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(str);
      if (!isLocalUpload && !isSafeDataUri) {
        throw createHttpError('Đường dẫn ảnh minh chứng không hợp lệ.', 400, 'INVALID_EVIDENCE_IMAGE');
      }
      if (!safe.includes(str)) safe.push(str);
      if (safe.length >= 4) break;
    }
    return safe;
  }

  async _generateUniqueRequestCode() {
    for (let i = 0; i < 8; i++) {
      const candidate = makeRequestCode();
      if (this._assertMongoOrFailOnDrop()) {
        const exists = await ReturnRequest.exists({ requestCode: candidate });
        if (!exists) return candidate;
      } else {
        const exists = this.requests.some(r => r.requestCode === candidate);
        if (!exists) return candidate;
      }
    }
    return `RMA-${Date.now().toString().slice(-6)}`;
  }

  async getRequestsForOrder(orderCode) {
    await this._ensureReady();
    const cleanCode = String(orderCode || '').trim().toUpperCase();
    if (!cleanCode) return [];

    if (this._assertMongoOrFailOnDrop()) {
      const docs = await ReturnRequest.find({ orderCode: cleanCode }).sort({ createdAt: -1 }).lean();
      return docs.map(d => this._normalizeDoc(d));
    }

    return this.requests
      .filter(r => r.orderCode === cleanCode)
      .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
      .map(d => this._normalizeDoc(d));
  }

  async getRequestsForUser(userId) {
    await this._ensureReady();
    const uid = String(userId || '').trim();
    if (!uid) return [];

    const ownOrders = dbStore.getOrdersByUserId ? dbStore.getOrdersByUserId(uid) : [];
    const ownOrderCodes = ownOrders
      .filter(o => o && !o.isDeleted && o.orderCode)
      .map(o => String(o.orderCode).trim().toUpperCase());

    if (this._assertMongoOrFailOnDrop()) {
      const query = ownOrderCodes.length > 0
        ? { $or: [{ userId: uid }, { orderCode: { $in: ownOrderCodes } }] }
        : { userId: uid };
      const docs = await ReturnRequest.find(query).sort({ createdAt: -1 }).lean();
      return docs.map(d => this._normalizeDoc(d));
    }

    const codeSet = new Set(ownOrderCodes);
    return this.requests
      .filter(r => r.userId === uid || codeSet.has(r.orderCode))
      .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
      .map(d => this._normalizeDoc(d));
  }

  async getRequestById(idOrCode) {
    await this._ensureReady();
    const key = String(idOrCode || '').trim();
    if (!key) return null;

    if (this._assertMongoOrFailOnDrop()) {
      const upper = key.toUpperCase();
      const doc = await ReturnRequest.findOne({ $or: [{ id: key }, { requestCode: upper }] }).lean();
      return this._normalizeDoc(doc);
    }

    const upper = key.toUpperCase();
    const found = this.requests.find(r => r.id === key || r.requestCode === upper);
    return this._normalizeDoc(found);
  }

  evaluateOrderEligibility(order, requestType = 'exchange', targetItems = null) {
    const rawItems = Array.isArray(targetItems) && targetItems.length > 0
      ? targetItems
      : Array.isArray(order && order.items)
        ? order.items
        : [];
    const productsById = new Map();
    for (const it of rawItems) {
      const pid = String(it && it.productId ? it.productId : '').trim();
      if (pid && !productsById.has(pid) && dbStore.getProductById) {
        const prod = dbStore.getProductById(pid);
        if (prod) productsById.set(pid, prod);
      }
    }
    return storePolicy.evaluateReturnEligibility({
      order,
      items: rawItems,
      productsById,
      requestType
    });
  }

  async createRequest({
    order,
    user = null,
    requestType = 'exchange',
    items = [],
    reasonCode = 'other',
    reasonDetail = '',
    evidenceImages = [],
    refundMethodPreference = '',
    refundBankName = '',
    refundAccountNumber = '',
    refundAccountHolder = ''
  } = {}) {
    await this._ensureReady();

    if (!order || order.isDeleted) {
      throw createHttpError('Không tìm thấy đơn hàng hợp lệ.', 404, 'ORDER_NOT_FOUND');
    }

    const wf = classifyOrder(order);
    if (wf.effectiveStatus !== 'completed') {
      throw createHttpError(
        'Chỉ đơn hàng đã giao thành công (Hoàn thành) mới có thể gửi yêu cầu Đổi trả / Bảo hành.',
        400,
        'ORDER_NOT_COMPLETED'
      );
    }

    const cleanType = String(requestType || '').trim();
    if (!REQUEST_TYPE_META[cleanType]) {
      throw createHttpError('Loại yêu cầu không hợp lệ (chỉ hỗ trợ Đổi hàng, Trả hàng hoặc Bảo hành).', 400, 'INVALID_REQUEST_TYPE');
    }

    const cleanDetail = normalizeText(reasonDetail, 1500);
    if (cleanDetail.length < 5) {
      throw createHttpError('Vui lòng mô tả chi tiết tình trạng sản phẩm / lý do yêu cầu (tối thiểu 5 ký tự).', 400, 'REASON_TOO_SHORT');
    }

    const cleanReasonCode = REASON_OPTIONS.some(r => r.code === String(reasonCode || '').trim())
      ? String(reasonCode).trim()
      : 'other';

    const orderItems = Array.isArray(order.items) ? order.items : [];
    if (orderItems.length === 0) {
      throw createHttpError('Đơn hàng không có sản phẩm nào để tạo yêu cầu.', 400, 'EMPTY_ORDER_ITEMS');
    }

    if (!Array.isArray(items) || items.length === 0) {
      throw createHttpError('Vui lòng chọn ít nhất 1 sản phẩm trong đơn hàng.', 400, 'ITEMS_REQUIRED');
    }

    const matchedItems = [];
    const seenIndexes = new Set();

    for (const reqItem of items) {
      if (!reqItem || typeof reqItem !== 'object') continue;
      let idx = Number.isInteger(Number(reqItem.itemIndex)) ? Number(reqItem.itemIndex) : -1;
      if (idx < 0 || idx >= orderItems.length) {
        idx = orderItems.findIndex((oi, i) => {
          if (seenIndexes.has(i)) return false;
          const samePid = reqItem.productId && String(oi.productId || '') === String(reqItem.productId);
          const sameName = reqItem.productName && String(oi.productName || oi.name || '').trim() === String(reqItem.productName).trim();
          const sameColor = !reqItem.color || String(oi.color || 'Tiêu chuẩn').trim() === String(reqItem.color).trim();
          const sameSize = !reqItem.size || String(oi.size || '').trim() === String(reqItem.size).trim();
          return (samePid || sameName) && sameColor && sameSize;
        });
      }

      if (idx < 0 || idx >= orderItems.length) {
        throw createHttpError('Có sản phẩm được chọn không khớp với đơn hàng gốc.', 400, 'ITEM_NOT_IN_ORDER');
      }
      if (seenIndexes.has(idx)) {
        continue;
      }
      seenIndexes.add(idx);

      const orig = orderItems[idx];
      const maxQty = Math.max(1, Number(orig.quantity) || 1);
      const qty = Math.floor(Number(reqItem.quantity) || maxQty);
      if (!Number.isFinite(qty) || qty < 1 || qty > maxQty) {
        throw createHttpError(
          `Số lượng yêu cầu cho "${orig.productName || orig.name}" phải từ 1 đến ${maxQty}.`,
          400,
          'INVALID_ITEM_QUANTITY'
        );
      }

      const prod = orig.productId && dbStore.getProductById ? dbStore.getProductById(orig.productId) : null;
      const warrantyMonths = storePolicy.parseWarrantyMonths(prod && prod.specs ? prod.specs.warranty : '');

      matchedItems.push({
        itemIndex: idx,
        productId: String(orig.productId || ''),
        productName: String(orig.productName || orig.name || 'Phụ kiện ATELIER'),
        color: String(orig.color || 'Tiêu chuẩn'),
        size: String(orig.size || ''),
        quantity: qty,
        maxOrderedQuantity: maxQty,
        price: Math.max(0, Number(orig.price) || 0),
        image: String(orig.image || '/images/placeholder-accessory.svg'),
        warrantyMonths,
        desiredOption: normalizeText(reqItem.desiredOption || '', 120)
      });
    }

    if (matchedItems.length === 0) {
      throw createHttpError('Vui lòng chọn ít nhất 1 sản phẩm hợp lệ trong đơn hàng.', 400, 'ITEMS_REQUIRED');
    }

    // Chặn gửi trùng yêu cầu đang xử lý cho cùng sản phẩm trong cùng đơn
    const existingForOrder = await this.getRequestsForOrder(order.orderCode);
    for (const picked of matchedItems) {
      const pickedKey = buildItemMatchKey(picked);
      for (const ex of existingForOrder) {
        const hasSameItem = (ex.items || []).some(exIt => {
          if (Number(exIt.itemIndex) === Number(picked.itemIndex)) return true;
          return buildItemMatchKey(exIt) === pickedKey;
        });
        if (!hasSameItem) continue;

        if (['pending', 'approved'].includes(ex.status)) {
          throw createHttpError(
            `Sản phẩm "${picked.productName}" đang có yêu cầu ${ex.requestCode} (${ex.statusLabel}). Vui lòng chờ xử lý xong hoặc hủy yêu cầu cũ trước.`,
            409,
            'DUPLICATE_ACTIVE_REQUEST'
          );
        }
        if (ex.status === 'completed' && ex.requestType === 'return_refund') {
          throw createHttpError(
            `Sản phẩm "${picked.productName}" đã hoàn tất trả hàng hoàn tiền ở phiếu ${ex.requestCode}.`,
            409,
            'ALREADY_REFUNDED'
          );
        }
      }
    }

    // Kiểm tra thời hạn chính sách chuẩn (30 ngày đổi trả / bảo hành theo sản phẩm mặc định 24 tháng)
    const eligibility = this.evaluateOrderEligibility(order, cleanType, matchedItems);
    if (!eligibility.eligible) {
      throw createHttpError(eligibility.summary, 400, 'POLICY_EXPIRED');
    }

    // Tính số tiền hoàn dự kiến & kiểm tra thông tin nhận hoàn tiền nếu là Trả hàng hoàn tiền
    let estimatedRefundAmount = 0;
    let allocatedDiscountAmount = 0;
    let cleanRefundPref = '';
    let cleanBankName = '';
    let cleanAccountNumber = '';
    let cleanAccountHolder = '';
    let initialRefundStatus = 'not_applicable';

    const orderPaymentMethod = String(order.paymentMethod || 'cod').trim().toLowerCase();
    if (cleanType === 'return_refund') {
      const breakdown = storePolicy.calculateRefundBreakdown({ order, items: matchedItems });
      if (breakdown.remainingRefundable <= 0 || breakdown.recommendedRefundAmount <= 0) {
        throw createHttpError(
          'Đơn hàng này đã được hoàn đủ số tiền đã thanh toán trước đó.',
          400,
          'NO_REFUNDABLE_BALANCE'
        );
      }
      estimatedRefundAmount = breakdown.recommendedRefundAmount;
      allocatedDiscountAmount = breakdown.allocatedDiscount;
      initialRefundStatus = 'pending_refund';

      const requestedPref = String(refundMethodPreference || '').trim();
      cleanRefundPref =
        orderPaymentMethod === 'vnpay' && requestedPref === 'vnpay_original'
          ? 'vnpay_original'
          : 'bank_transfer';
      cleanBankName = normalizeText(refundBankName, 100);
      cleanAccountNumber = String(refundAccountNumber || '').replace(/[^A-Za-z0-9]/g, '').slice(0, 32);
      cleanAccountHolder = normalizeText(refundAccountHolder, 100).toUpperCase();
      if (cleanBankName.length < 2 || cleanAccountNumber.length < 6 || cleanAccountHolder.length < 2) {
        throw createHttpError(
          'Vui lòng nhập đầy đủ Tên ngân hàng, Số tài khoản (ít nhất 6 ký tự) và Tên chủ tài khoản để nhận hoàn tiền.',
          400,
          'REFUND_ACCOUNT_REQUIRED'
        );
      }
    }

    const safeImages = this._sanitizeEvidenceImages(evidenceImages);
    const nowIso = new Date().toISOString();
    const requestCode = await this._generateUniqueRequestCode();
    const isMember = Boolean(order.userId || (user && user.id && String(user.id) === String(order.userId || '')));
    const actorName = (user && user.name) || order.customerName || 'Khách hàng';
    const actorId = (user && user.id) ? String(user.id) : (order.userId ? String(order.userId) : '');

    const docData = {
      id: makeId('rma'),
      requestCode,
      orderId: String(order.id || ''),
      orderCode: String(order.orderCode || '').trim().toUpperCase(),
      userId: order.userId ? String(order.userId) : (user && user.id && !['admin', 'manager', 'support'].includes(user.role) ? String(user.id) : null),
      customerType: isMember ? 'member' : 'guest',
      customerName: String(order.customerName || actorName || 'Quý khách'),
      customerPhone: String(order.customerPhone || ''),
      customerPhoneDigits: normalizePhoneDigits(order.customerPhone || ''),
      customerEmail: String(order.customerEmail || (user && user.email) || ''),
      requestType: cleanType,
      items: matchedItems,
      reasonCode: cleanReasonCode,
      reasonLabel: getReasonLabel(cleanReasonCode),
      reasonDetail: cleanDetail,
      evidenceImages: safeImages,
      status: 'pending',
      policyEligible: Boolean(eligibility.eligible),
      policyDaysElapsed: Number(eligibility.daysElapsed) || 0,
      policyWindowDays: Number(eligibility.windowDays) || storePolicy.RETURN_WINDOW_DAYS,
      policyWarrantyMonths: eligibility.warrantyMonths,
      policySummary: eligibility.summary,
      orderPaymentMethod,
      orderPaymentSubMethod: String(order.paymentSubMethod || ''),
      orderPaymentBankCode: String(order.paymentBankCode || ''),
      orderPaymentTransactionNo: String(order.paymentTransactionNo || ''),
      orderPaidAt: toIsoSafe(order.paidAt, null),
      estimatedRefundAmount,
      allocatedDiscountAmount,
      refundMethodPreference: cleanRefundPref,
      refundBankName: cleanBankName,
      refundAccountNumber: cleanAccountNumber,
      refundAccountHolder: cleanAccountHolder,
      refundStatus: initialRefundStatus,
      refundAmount: 0,
      refundChannel: '',
      refundTransactionRef: '',
      refundedAt: null,
      adminNote: '',
      rejectReason: '',
      resolutionNote: '',
      processedById: null,
      processedByName: '',
      processedByRole: '',
      processedAt: null,
      completedAt: null,
      history: [
        {
          status: 'pending',
          actionLabel: `Gửi yêu cầu ${REQUEST_TYPE_META[cleanType].shortLabel}`,
          actorId,
          actorName,
          actorRole: isMember ? 'customer' : 'guest',
          note: `${getReasonLabel(cleanReasonCode)} — ${cleanDetail.slice(0, 140)}`,
          createdAt: nowIso
        }
      ]
    };

    if (this._assertMongoOrFailOnDrop()) {
      const created = await ReturnRequest.create(docData);
      return this._normalizeDoc(created);
    }

    const normalized = this._normalizeDoc({ ...docData, createdAt: nowIso, updatedAt: nowIso });
    this.requests.unshift(normalized);
    this._saveLocalFile({ strict: true });
    return normalized;
  }

  async getAdminSummary() {
    await this._ensureReady();

    if (this._assertMongoOrFailOnDrop()) {
      const grouped = await ReturnRequest.aggregate([
        { $group: { _id: '$status', count: { $sum: 1 } } }
      ]);
      const counts = {
        pending: 0,
        approved: 0,
        completed: 0,
        rejected: 0,
        cancelled: 0
      };
      let total = 0;
      for (const row of grouped) {
        if (row && row._id && Object.prototype.hasOwnProperty.call(counts, row._id)) {
          counts[row._id] = Number(row.count) || 0;
        }
        total += Number(row && row.count) || 0;
      }
      return {
        total,
        pendingCount: counts.pending,
        approvedCount: counts.approved,
        completedCount: counts.completed,
        rejectedCount: counts.rejected,
        cancelledCount: counts.cancelled
      };
    }

    const summary = {
      total: this.requests.length,
      pendingCount: 0,
      approvedCount: 0,
      completedCount: 0,
      rejectedCount: 0,
      cancelledCount: 0
    };
    for (const r of this.requests) {
      if (r.status === 'pending') summary.pendingCount++;
      else if (r.status === 'approved') summary.approvedCount++;
      else if (r.status === 'completed') summary.completedCount++;
      else if (r.status === 'rejected') summary.rejectedCount++;
      else if (r.status === 'cancelled') summary.cancelledCount++;
    }
    return summary;
  }

  async listAdminRequests({ status = '', requestType = '', search = '', page = 1, limit = 25 } = {}) {
    await this._ensureReady();
    const cleanStatus = String(status || '').trim();
    const cleanType = String(requestType || '').trim();
    const cleanSearch = String(search || '').trim();
    const pageNum = Math.max(1, Number(page) || 1);
    const limitNum = Math.min(100, Math.max(1, Number(limit) || 25));

    const stats = await this.getAdminSummary();

    if (this._assertMongoOrFailOnDrop()) {
      const filter = {};
      if (cleanStatus && STATUS_META[cleanStatus]) filter.status = cleanStatus;
      if (cleanType && REQUEST_TYPE_META[cleanType]) filter.requestType = cleanType;
      if (cleanSearch) {
        const rx = new RegExp(cleanSearch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
        filter.$or = [
          { requestCode: rx },
          { orderCode: rx },
          { customerName: rx },
          { customerPhone: rx },
          { 'items.productName': rx }
        ];
      }
      const totalItems = await ReturnRequest.countDocuments(filter);
      const totalPages = Math.max(1, Math.ceil(totalItems / limitNum));
      const safePage = Math.min(pageNum, totalPages);
      const docs = await ReturnRequest.find(filter)
        .sort({ createdAt: -1 })
        .skip((safePage - 1) * limitNum)
        .limit(limitNum)
        .lean();

      return {
        requests: docs.map(d => this._normalizeDoc(d)),
        pagination: {
          page: safePage,
          limit: limitNum,
          totalItems,
          totalPages
        },
        stats
      };
    }

    const q = cleanSearch.toLowerCase();
    const filtered = this.requests
      .filter(r => {
        if (cleanStatus && STATUS_META[cleanStatus] && r.status !== cleanStatus) return false;
        if (cleanType && REQUEST_TYPE_META[cleanType] && r.requestType !== cleanType) return false;
        if (q) {
          const hay = [
            r.requestCode,
            r.orderCode,
            r.customerName,
            r.customerPhone,
            ...(r.items || []).map(i => i.productName)
          ]
            .join(' ')
            .toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));

    const totalItems = filtered.length;
    const totalPages = Math.max(1, Math.ceil(totalItems / limitNum));
    const safePage = Math.min(pageNum, totalPages);
    const paged = filtered.slice((safePage - 1) * limitNum, safePage * limitNum);

    return {
      requests: paged.map(d => this._normalizeDoc(d)),
      pagination: {
        page: safePage,
        limit: limitNum,
        totalItems,
        totalPages
      },
      stats
    };
  }

  async updateRequestStatus(
    idOrCode,
    {
      status,
      adminNote = '',
      rejectReason = '',
      resolutionNote = '',
      refundAmount,
      refundChannel = '',
      refundTransactionRef = '',
      staffUser = {}
    } = {}
  ) {
    await this._ensureReady();
    const targetStatus = String(status || '').trim();
    if (!['approved', 'rejected', 'completed'].includes(targetStatus)) {
      throw createHttpError('Trạng thái cập nhật không hợp lệ (chỉ hỗ trợ approved, rejected, completed).', 400, 'INVALID_STATUS');
    }

    const current = await this.getRequestById(idOrCode);
    if (!current) {
      throw createHttpError('Không tìm thấy yêu cầu đổi trả / bảo hành.', 404, 'REQUEST_NOT_FOUND');
    }

    if (['completed', 'cancelled', 'rejected'].includes(current.status)) {
      throw createHttpError(
        `Yêu cầu ${current.requestCode} đang ở trạng thái "${current.statusLabel}" và không thể chỉnh sửa tiếp.`,
        409,
        'REQUEST_LOCKED'
      );
    }

    if (targetStatus === 'approved' && current.status !== 'pending') {
      throw createHttpError('Chỉ có thể duyệt các yêu cầu đang ở trạng thái Chờ duyệt.', 409, 'INVALID_TRANSITION');
    }

    if (targetStatus === 'completed' && current.status !== 'approved') {
      throw createHttpError('Cần duyệt yêu cầu trước khi đánh dấu Đã xử lý.', 409, 'APPROVE_REQUIRED_FIRST');
    }

    const cleanAdminNote = normalizeText(adminNote, 1000);
    const cleanRejectReason = normalizeText(rejectReason, 1000);
    const cleanResolutionNote = normalizeText(resolutionNote, 1000);

    if (targetStatus === 'rejected' && cleanRejectReason.length < 5) {
      throw createHttpError(
        'Vui lòng nhập lý do từ chối (tối thiểu 5 ký tự) để thông báo rõ ràng cho khách hàng.',
        400,
        'REJECT_REASON_REQUIRED'
      );
    }

    const nowIso = new Date().toISOString();
    const staffId = staffUser && staffUser.id ? String(staffUser.id) : '';
    const staffName = (staffUser && staffUser.name) || 'Nhân viên CSKH';
    const staffRole = (staffUser && staffUser.role) || 'support';

    let actionLabel = 'Cập nhật xử lý';
    let historyNote = '';
    const updates = {
      status: targetStatus,
      processedById: staffId || current.processedById,
      processedByName: staffName,
      processedByRole: staffRole,
      processedAt: current.processedAt || nowIso
    };

    if (targetStatus === 'approved') {
      actionLabel = 'Duyệt yêu cầu';
      updates.adminNote = cleanAdminNote || 'Yêu cầu hợp lệ theo chính sách ATELIER, đã tiếp nhận xử lý.';
      historyNote = updates.adminNote;
    } else if (targetStatus === 'rejected') {
      actionLabel = 'Từ chối yêu cầu';
      updates.rejectReason = cleanRejectReason;
      if (cleanAdminNote) updates.adminNote = cleanAdminNote;
      historyNote = cleanRejectReason;
    } else if (targetStatus === 'completed') {
      actionLabel = 'Hoàn tất xử lý';
      updates.completedAt = nowIso;
      if (cleanAdminNote) updates.adminNote = cleanAdminNote;

      if (current.requestType === 'return_refund') {
        const parentOrder = dbStore.getOrderById ? dbStore.getOrderById(current.orderCode || current.orderId) : null;
        const remainingRefundable = parentOrder
          ? Math.max(0, Math.round((Number(parentOrder.totalAmount) || 0) - (Number(parentOrder.refundedAmount) || 0)))
          : current.estimatedRefundAmount;

        const parsedAmount =
          refundAmount !== undefined && refundAmount !== null && String(refundAmount).trim() !== ''
            ? Math.round(Number(refundAmount))
            : current.estimatedRefundAmount;

        if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
          throw createHttpError('Số tiền hoàn phải là số dương lớn hơn 0.', 400, 'INVALID_REFUND_AMOUNT');
        }
        if (parentOrder && parsedAmount > remainingRefundable) {
          throw createHttpError(
            `Số tiền hoàn (${new Intl.NumberFormat('vi-VN').format(parsedAmount)}đ) không được vượt quá số tiền còn có thể hoàn (${new Intl.NumberFormat('vi-VN').format(remainingRefundable)}đ).`,
            400,
            'REFUND_EXCEEDS_ORDER_TOTAL'
          );
        }

        const cleanChannel = String(refundChannel || '').trim();
        if (!['bank_transfer', 'vnpay_refund'].includes(cleanChannel)) {
          throw createHttpError('Vui lòng chọn Kênh hoàn tiền hợp lệ (Chuyển khoản ngân hàng hoặc Hoàn cổng VNPAY).', 400, 'INVALID_REFUND_CHANNEL');
        }
        if (cleanChannel === 'vnpay_refund' && String(current.orderPaymentMethod || '').toLowerCase() !== 'vnpay') {
          throw createHttpError('Chỉ đơn thanh toán qua VNPAY mới có thể chọn kênh Hoàn qua cổng VNPAY.', 400, 'INVALID_REFUND_CHANNEL');
        }

        const cleanRef = normalizeText(refundTransactionRef, 120);
        if (cleanRef.length < 3) {
          throw createHttpError(
            'Vui lòng nhập Mã giao dịch hoàn tiền (tối thiểu 3 ký tự) trước khi chốt Đã xử lý.',
            400,
            'REFUND_REF_REQUIRED'
          );
        }

        const fmtAmt = new Intl.NumberFormat('vi-VN').format(parsedAmount);
        const channelLabel = REFUND_CHANNEL_LABELS[cleanChannel] || cleanChannel;
        updates.refundStatus = 'refunded';
        updates.refundAmount = parsedAmount;
        updates.refundChannel = cleanChannel;
        updates.refundTransactionRef = cleanRef;
        updates.refundedAt = nowIso;
        updates.resolutionNote =
          cleanResolutionNote || `Đã hoàn tiền ${fmtAmt}đ qua ${channelLabel} (Mã GD: ${cleanRef}).`;
        historyNote = `${updates.resolutionNote}`;
      } else {
        updates.resolutionNote = cleanResolutionNote || 'Đã hoàn tất xử lý đổi trả / bảo hành cho khách hàng.';
        historyNote = updates.resolutionNote;
      }
    }

    const historyEntry = {
      status: targetStatus,
      actionLabel,
      actorId: staffId,
      actorName: staffName,
      actorRole: staffRole,
      note: historyNote,
      createdAt: nowIso
    };

    let savedDoc = null;
    if (this._assertMongoOrFailOnDrop()) {
      const updated = await ReturnRequest.findOneAndUpdate(
        { id: current.id },
        {
          $set: updates,
          $push: { history: historyEntry }
        },
        { returnDocument: 'after' }
      ).lean();
      savedDoc = this._normalizeDoc(updated);
    } else {
      const idx = this.requests.findIndex(r => r.id === current.id);
      if (idx === -1) throw createHttpError('Không tìm thấy yêu cầu.', 404);
      const updatedLocal = {
        ...this.requests[idx],
        ...updates,
        updatedAt: nowIso,
        history: [...(this.requests[idx].history || []), historyEntry]
      };
      this.requests[idx] = this._normalizeDoc(updatedLocal);
      this._saveLocalFile({ strict: true });
      savedDoc = this.requests[idx];
    }

    if (
      savedDoc &&
      targetStatus === 'completed' &&
      savedDoc.requestType === 'return_refund' &&
      savedDoc.refundAmount > 0 &&
      dbStore.recordOrderRefund
    ) {
      dbStore.recordOrderRefund(savedDoc.orderCode || savedDoc.orderId, {
        deltaAmount: savedDoc.refundAmount,
        refundRef: savedDoc.refundTransactionRef,
        refundChannel: savedDoc.refundChannel
      });
    }

    if (savedDoc && ['approved', 'rejected', 'completed'].includes(targetStatus)) {
      try {
        const notificationStore = require('./notificationStore');
        const parentOrder = dbStore.getOrderById(savedDoc.orderCode || savedDoc.orderId);
        await notificationStore.notifyReturnStatusChange(savedDoc, targetStatus, parentOrder);
      } catch (notifErr) {
        console.error('[ReturnRequestStore] Lỗi tạo thông báo đổi trả:', notifErr.message);
      }
    }

    return savedDoc;
  }

  async updateRefundAccount(
    idOrCode,
    {
      refundBankName = '',
      refundAccountNumber = '',
      refundAccountHolder = '',
      staffUser = {}
    } = {}
  ) {
    await this._ensureReady();
    const current = await this.getRequestById(idOrCode);
    if (!current) {
      throw createHttpError('Không tìm thấy yêu cầu đổi trả / bảo hành.', 404, 'REQUEST_NOT_FOUND');
    }
    if (current.requestType !== 'return_refund') {
      throw createHttpError('Chỉ phiếu Trả hàng hoàn tiền mới hỗ trợ lưu tài khoản ngân hàng nhận hoàn.', 400, 'NOT_REFUND_REQUEST');
    }
    if (!['pending', 'approved'].includes(current.status)) {
      throw createHttpError(
        `Không thể cập nhật tài khoản nhận hoàn tiền khi phiếu đang ở trạng thái "${current.statusLabel}".`,
        409,
        'INVALID_STATUS_FOR_BANK_UPDATE'
      );
    }

    const cleanBankName = normalizeText(refundBankName, 100);
    const cleanAccountNumber = String(refundAccountNumber || '').replace(/[^A-Za-z0-9]/g, '').slice(0, 32);
    const cleanAccountHolder = normalizeText(refundAccountHolder, 100).toUpperCase();
    if (cleanBankName.length < 2 || cleanAccountNumber.length < 6 || cleanAccountHolder.length < 2) {
      throw createHttpError(
        'Vui lòng nhập đầy đủ Tên ngân hàng, Số tài khoản (ít nhất 6 ký tự) và Tên chủ tài khoản để nhận hoàn tiền.',
        400,
        'REFUND_ACCOUNT_REQUIRED'
      );
    }

    const nowIso = new Date().toISOString();
    const historyEntry = {
      status: current.status,
      actionLabel: 'Cập nhật TK nhận hoàn tiền',
      actorId: String(staffUser.id || ''),
      actorName: String(staffUser.name || staffUser.email || 'Quản trị viên'),
      actorRole: String(staffUser.role || 'admin'),
      note: `${cleanBankName} • STK ${cleanAccountNumber} • ${cleanAccountHolder}`,
      createdAt: nowIso
    };

    if (this._assertMongoOrFailOnDrop()) {
      const updated = await ReturnRequest.findOneAndUpdate(
        { id: current.id, status: { $in: ['pending', 'approved'] } },
        {
          $set: {
            refundBankName: cleanBankName,
            refundAccountNumber: cleanAccountNumber,
            refundAccountHolder: cleanAccountHolder
          },
          $push: { history: historyEntry }
        },
        { returnDocument: 'after' }
      ).lean();
      if (!updated) {
        throw createHttpError('Trạng thái phiếu vừa thay đổi, vui lòng tải lại trang.', 409, 'INVALID_STATUS_FOR_BANK_UPDATE');
      }
      return this._normalizeDoc(updated);
    }

    const idx = this.requests.findIndex(r => r.id === current.id);
    if (idx === -1) throw createHttpError('Không tìm thấy yêu cầu.', 404);
    const updatedLocal = {
      ...this.requests[idx],
      refundBankName: cleanBankName,
      refundAccountNumber: cleanAccountNumber,
      refundAccountHolder: cleanAccountHolder,
      updatedAt: nowIso,
      history: [...(this.requests[idx].history || []), historyEntry]
    };
    this.requests[idx] = this._normalizeDoc(updatedLocal);
    this._saveLocalFile({ strict: true });
    return this.requests[idx];
  }

  async cancelByCustomer(idOrCode, { actorName = 'Khách hàng', actorId = '' } = {}) {
    await this._ensureReady();
    const current = await this.getRequestById(idOrCode);
    if (!current) {
      throw createHttpError('Không tìm thấy yêu cầu đổi trả / bảo hành.', 404, 'REQUEST_NOT_FOUND');
    }
    if (current.status !== 'pending') {
      throw createHttpError(
        `Không thể hủy yêu cầu ${current.requestCode} vì đang ở trạng thái "${current.statusLabel}".`,
        409,
        'CANNOT_CANCEL_NON_PENDING'
      );
    }

    const nowIso = new Date().toISOString();
    const historyEntry = {
      status: 'cancelled',
      actionLabel: 'Khách hàng hủy yêu cầu',
      actorId: String(actorId || ''),
      actorName: String(actorName || current.customerName || 'Khách hàng'),
      actorRole: current.customerType === 'member' ? 'customer' : 'guest',
      note: 'Khách hàng chủ động hủy yêu cầu khi đang chờ duyệt.',
      createdAt: nowIso
    };

    if (this._assertMongoOrFailOnDrop()) {
      const updated = await ReturnRequest.findOneAndUpdate(
        { id: current.id, status: 'pending' },
        {
          $set: { status: 'cancelled' },
          $push: { history: historyEntry }
        },
        { returnDocument: 'after' }
      ).lean();
      if (!updated) {
        throw createHttpError('Trạng thái yêu cầu vừa thay đổi, vui lòng tải lại trang.', 409, 'CANNOT_CANCEL_NON_PENDING');
      }
      return this._normalizeDoc(updated);
    }

    const idx = this.requests.findIndex(r => r.id === current.id);
    if (idx === -1) throw createHttpError('Không tìm thấy yêu cầu.', 404);
    const updatedLocal = {
      ...this.requests[idx],
      status: 'cancelled',
      updatedAt: nowIso,
      history: [...(this.requests[idx].history || []), historyEntry]
    };
    this.requests[idx] = this._normalizeDoc(updatedLocal);
    this._saveLocalFile({ strict: true });
    return this.requests[idx];
  }

  async _cleanupUnreferencedEvidenceFiles(removedDoc) {
    if (!removedDoc || !Array.isArray(removedDoc.evidenceImages) || removedDoc.evidenceImages.length === 0) {
      return;
    }
    for (const imgUrl of removedDoc.evidenceImages) {
      const rel = String(imgUrl || '').trim();
      if (!rel.startsWith('/uploads/returns/') || rel.includes('..')) continue;
      const filename = path.basename(rel);
      if (!filename) continue;

      let stillReferenced = false;
      if (this._assertMongoOrFailOnDrop()) {
        stillReferenced = Boolean(await ReturnRequest.exists({ evidenceImages: rel }));
      } else {
        stillReferenced = this.requests.some(r => Array.isArray(r.evidenceImages) && r.evidenceImages.includes(rel));
      }

      if (!stillReferenced && !isServerless) {
        const fullPath = path.join(UPLOAD_RETURNS_DIR, filename);
        try {
          if (fs.existsSync(fullPath)) fs.unlinkSync(fullPath);
        } catch (e) {}
      }
    }
  }

  async deleteRequest(idOrCode) {
    await this._ensureReady();
    const current = await this.getRequestById(idOrCode);
    if (!current) {
      throw createHttpError('Không tìm thấy yêu cầu đổi trả / bảo hành.', 404, 'REQUEST_NOT_FOUND');
    }

    if (this._assertMongoOrFailOnDrop()) {
      await ReturnRequest.deleteOne({ id: current.id });
    } else {
      this.requests = this.requests.filter(r => r.id !== current.id);
      this._saveLocalFile({ strict: true });
    }

    if (
      current.requestType === 'return_refund' &&
      current.status === 'completed' &&
      current.refundStatus === 'refunded' &&
      current.refundAmount > 0 &&
      dbStore.recordOrderRefund
    ) {
      dbStore.recordOrderRefund(current.orderCode || current.orderId, {
        deltaAmount: -current.refundAmount
      });
    }

    await this._cleanupUnreferencedEvidenceFiles(current);
    return current;
  }
}

const instance = new ReturnRequestStore();
instance.REQUEST_TYPE_META = REQUEST_TYPE_META;
instance.STATUS_META = STATUS_META;
instance.REASON_OPTIONS = REASON_OPTIONS;

module.exports = instance;

