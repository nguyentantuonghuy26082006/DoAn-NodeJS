const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const mongoose = require('mongoose');
const Notification = require('../models/Notification');
const { isServerless } = require('../utils/runtimeEnv');

const DEFAULT_DATA_FILE = path.join(__dirname, '../data/notifications.json');
const MAX_LOCAL_PER_USER = 100;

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

function formatVnd(amount) {
  const n = Math.max(0, Math.round(Number(amount) || 0));
  return `${new Intl.NumberFormat('vi-VN').format(n)}đ`;
}

function sanitizeLinkUrl(url) {
  const clean = String(url || '').trim();
  if (!clean || !clean.startsWith('/') || clean.startsWith('//')) {
    return '/profile';
  }
  return clean.slice(0, 400);
}

class NotificationStore {
  constructor() {
    this._localItems = [];
    this._localLoaded = false;
    this._pendingWrites = new Set();
  }

  _isMongoConnected() {
    return Boolean(mongoose.connection && mongoose.connection.readyState === 1);
  }

  _ensureLocalLoaded() {
    if (this._localLoaded) return;
    this._localLoaded = true;
    try {
      if (fs.existsSync(DEFAULT_DATA_FILE)) {
        const raw = fs.readFileSync(DEFAULT_DATA_FILE, 'utf8');
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          this._localItems = parsed.map(item => this._normalizeDoc(item)).filter(Boolean);
        }
      }
    } catch (err) {
      console.error('[NotificationStore] Lỗi đọc local notifications.json:', err.message);
      this._localItems = [];
    }
  }

  _saveLocalFile() {
    if (isServerless) return;
    try {
      const dir = path.dirname(DEFAULT_DATA_FILE);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      const tmpPath = `${DEFAULT_DATA_FILE}.tmp.${process.pid}.${Date.now()}`;
      fs.writeFileSync(tmpPath, JSON.stringify(this._localItems, null, 2), 'utf8');
      fs.renameSync(tmpPath, DEFAULT_DATA_FILE);
    } catch (err) {
      console.error('[NotificationStore] Lỗi ghi local notifications.json:', err.message);
    }
  }

  _trackWrite(promise) {
    if (!promise || typeof promise.then !== 'function') return promise;
    this._pendingWrites.add(promise);
    promise.finally(() => {
      this._pendingWrites.delete(promise);
    });
    return promise;
  }

  hasPendingWrites() {
    return this._pendingWrites.size > 0;
  }

  async flushPendingWrites(timeoutMs = 8000) {
    if (this._pendingWrites.size === 0) return;
    const pending = Array.from(this._pendingWrites);
    let timer = null;
    try {
      await Promise.race([
        Promise.allSettled(pending),
        new Promise(resolve => {
          timer = setTimeout(resolve, Math.max(500, Number(timeoutMs) || 8000));
        })
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  _normalizeDoc(raw) {
    if (!raw || !raw.id || !raw.userId) return null;
    return {
      id: String(raw.id),
      userId: String(raw.userId),
      type: String(raw.type || 'system'),
      category: String(raw.category || 'order'),
      title: String(raw.title || '').trim(),
      message: String(raw.message || '').trim(),
      linkUrl: sanitizeLinkUrl(raw.linkUrl),
      image: String(raw.image || '').trim(),
      metadata: raw.metadata && typeof raw.metadata === 'object' ? raw.metadata : {},
      isRead: Boolean(raw.isRead),
      readAt: toIsoOrNull(raw.readAt),
      createdAt: toIsoSafe(raw.createdAt),
      updatedAt: toIsoSafe(raw.updatedAt || raw.createdAt)
    };
  }

  resolveCanonicalUser(rawUserId) {
    const cleanId = String(rawUserId || '').trim();
    if (!cleanId) return null;
    const dbStore = getDbStore();
    const u = dbStore.findUserByIdExact ? dbStore.findUserByIdExact(cleanId) : dbStore.findUserById(cleanId);
    if (!u || u.isDeleted) return null;
    const canonicalId = String(u.id);
    const matchIds = Array.from(
      new Set([canonicalId, u._id ? String(u._id) : ''].filter(Boolean))
    );
    return { userId: canonicalId, matchIds };
  }

  resolveCanonicalUserId(rawUserId) {
    const resolved = this.resolveCanonicalUser(rawUserId);
    return resolved ? resolved.userId : null;
  }

  resolveOrderOwnerUserId(order) {
    if (!order || order.isDeleted) return null;
    if (order.userId) {
      const uid = this.resolveCanonicalUserId(order.userId);
      if (uid) return uid;
    }
    if (order.user) {
      const uid = this.resolveCanonicalUserId(order.user);
      if (uid) return uid;
    }
    // Never fall back to customerEmail: guest orders must NEVER notify another member account
    return null;
  }

  resolveReturnOwnerUserId(returnDoc, parentOrder = null) {
    if (!returnDoc) return null;
    if (returnDoc.userId) {
      const uid = this.resolveCanonicalUserId(returnDoc.userId);
      if (uid) return uid;
    }
    if (parentOrder) {
      return this.resolveOrderOwnerUserId(parentOrder);
    }
    return null;
  }

  resolveStockAlertUserId(alert) {
    if (!alert) return null;
    if (alert.userId) {
      // Explicit subscriber userId: resolve strictly by ID, never reassign by email
      return this.resolveCanonicalUserId(alert.userId);
    }
    const cleanEmail = String(alert.email || '').trim().toLowerCase();
    if (!cleanEmail) return null;
    const dbStore = getDbStore();
    const u = dbStore.findUserByEmail ? dbStore.findUserByEmail(cleanEmail) : null;
    if (!u || u.isDeleted) return null;
    return String(u.id);
  }

  async createNotification({
    userId,
    type = 'system',
    category = 'order',
    title = '',
    message = '',
    linkUrl = '/profile',
    image = '',
    metadata = {},
    dedupeKey = ''
  } = {}) {
    const canonicalUserId = this.resolveCanonicalUserId(userId);
    if (!canonicalUserId) return null;

    const cleanTitle = String(title || '').trim().slice(0, 180);
    const cleanMessage = String(message || '').trim().slice(0, 500);
    if (!cleanTitle || !cleanMessage) return null;

    const now = new Date();
    const cleanDedupe = String(dedupeKey || '').trim().slice(0, 200);
    const id = `ntf_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
    const docPayload = {
      id,
      userId: canonicalUserId,
      type: String(type || 'system'),
      category: String(category || 'order'),
      title: cleanTitle,
      message: cleanMessage,
      linkUrl: sanitizeLinkUrl(linkUrl),
      image: String(image || '').trim(),
      metadata: metadata && typeof metadata === 'object' ? metadata : {},
      ...(cleanDedupe ? { dedupeKey: cleanDedupe } : {}),
      isRead: false,
      readAt: null
    };

    if (this._isMongoConnected()) {
      try {
        if (cleanDedupe) {
          const existing = await Notification.findOne({
            userId: canonicalUserId,
            dedupeKey: cleanDedupe
          }).lean();
          if (existing) {
            return this._normalizeDoc(existing);
          }
        }
        const created = await Notification.create(docPayload);
        return this._normalizeDoc(created.toObject ? created.toObject() : created);
      } catch (err) {
        if (err && err.code === 11000 && cleanDedupe) {
          const existing = await Notification.findOne({
            userId: canonicalUserId,
            dedupeKey: cleanDedupe
          }).lean();
          return this._normalizeDoc(existing);
        }
        console.error('[NotificationStore] Lỗi lưu thông báo MongoDB:', err.message);
        return null;
      }
    }

    this._ensureLocalLoaded();
    if (cleanDedupe) {
      const existing = this._localItems.find(
        item => item.userId === canonicalUserId && item._dedupeKey === cleanDedupe
      );
      if (existing) return this._normalizeDoc(existing);
    }

    const localRecord = {
      ...docPayload,
      _dedupeKey: cleanDedupe || undefined,
      createdAt: now.toISOString(),
      updatedAt: now.toISOString()
    };
    this._localItems.unshift(localRecord);

    // Cap stored notifications per user in local fallback mode
    let countForUser = 0;
    this._localItems = this._localItems.filter(item => {
      if (item.userId !== canonicalUserId) return true;
      countForUser += 1;
      return countForUser <= MAX_LOCAL_PER_USER;
    });

    this._saveLocalFile();
    return this._normalizeDoc(localRecord);
  }

  dispatchNotification(payload) {
    const p = this.createNotification(payload).catch(err => {
      console.error('[NotificationStore] Lỗi phát thông báo:', err?.message || err);
      return null;
    });
    return this._trackWrite(p);
  }

  async listForUser(rawUserId, { limit = 25, category = 'all', unreadOnly = false } = {}) {
    const resolved = this.resolveCanonicalUser(rawUserId);
    if (!resolved) {
      return { items: [], unreadCount: 0, total: 0 };
    }

    const safeLimit = Math.min(50, Math.max(1, Math.round(Number(limit) || 25)));
    const cleanCategory = String(category || 'all').trim().toLowerCase();
    const onlyUnread = unreadOnly === true || unreadOnly === 'true' || unreadOnly === '1';
    const userMatch = resolved.matchIds.length > 1 ? { $in: resolved.matchIds } : resolved.matchIds[0];

    if (this._isMongoConnected()) {
      const baseQuery = { userId: userMatch };
      const listQuery = { ...baseQuery };
      if (['order', 'stock', 'return', 'system'].includes(cleanCategory)) {
        listQuery.category = cleanCategory;
      }
      if (onlyUnread) {
        listQuery.isRead = false;
      }

      const [rawDocs, unreadCount, total] = await Promise.all([
        Notification.find(listQuery).sort({ createdAt: -1 }).limit(safeLimit).lean(),
        Notification.countDocuments({ ...baseQuery, isRead: false }),
        Notification.countDocuments(baseQuery)
      ]);

      return {
        items: (rawDocs || []).map(d => this._normalizeDoc(d)).filter(Boolean),
        unreadCount: Number(unreadCount) || 0,
        total: Number(total) || 0
      };
    }

    this._ensureLocalLoaded();
    const idSet = new Set(resolved.matchIds);
    const owned = this._localItems
      .filter(it => idSet.has(it.userId))
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

    const unreadCount = owned.filter(it => !it.isRead).length;
    const filtered = owned.filter(it => {
      if (['order', 'stock', 'return', 'system'].includes(cleanCategory) && it.category !== cleanCategory) {
        return false;
      }
      if (onlyUnread && it.isRead) return false;
      return true;
    });

    return {
      items: filtered.slice(0, safeLimit).map(d => this._normalizeDoc(d)).filter(Boolean),
      unreadCount,
      total: owned.length
    };
  }

  async getUnreadCount(rawUserId) {
    const resolved = this.resolveCanonicalUser(rawUserId);
    if (!resolved) return 0;

    if (this._isMongoConnected()) {
      const userMatch = resolved.matchIds.length > 1 ? { $in: resolved.matchIds } : resolved.matchIds[0];
      const count = await Notification.countDocuments({ userId: userMatch, isRead: false });
      return Math.max(0, Number(count) || 0);
    }

    this._ensureLocalLoaded();
    const idSet = new Set(resolved.matchIds);
    return this._localItems.filter(it => idSet.has(it.userId) && !it.isRead).length;
  }

  async markRead(rawUserId, notificationId) {
    const resolved = this.resolveCanonicalUser(rawUserId);
    const cleanNotifId = String(notificationId || '').trim();
    if (!resolved || !cleanNotifId) {
      return { ok: false, statusCode: 404, message: 'Không tìm thấy thông báo.' };
    }

    if (this._isMongoConnected()) {
      const userMatch = resolved.matchIds.length > 1 ? { $in: resolved.matchIds } : resolved.matchIds[0];
      const updated = await Notification.findOneAndUpdate(
        { id: cleanNotifId, userId: userMatch },
        { $set: { isRead: true, readAt: new Date() } },
        { returnDocument: 'after' }
      ).lean();

      if (!updated) {
        return { ok: false, statusCode: 404, message: 'Không tìm thấy thông báo thuộc tài khoản của bạn.' };
      }

      const unreadCount = await Notification.countDocuments({ userId: userMatch, isRead: false });
      return {
        ok: true,
        notification: this._normalizeDoc(updated),
        unreadCount: Math.max(0, Number(unreadCount) || 0)
      };
    }

    this._ensureLocalLoaded();
    const idSet = new Set(resolved.matchIds);
    const found = this._localItems.find(it => it.id === cleanNotifId && idSet.has(it.userId));
    if (!found) {
      return { ok: false, statusCode: 404, message: 'Không tìm thấy thông báo thuộc tài khoản của bạn.' };
    }
    if (!found.isRead) {
      found.isRead = true;
      found.readAt = new Date().toISOString();
      found.updatedAt = found.readAt;
      this._saveLocalFile();
    }
    const unreadCount = this._localItems.filter(it => idSet.has(it.userId) && !it.isRead).length;
    return { ok: true, notification: this._normalizeDoc(found), unreadCount };
  }

  async markAllRead(rawUserId) {
    const resolved = this.resolveCanonicalUser(rawUserId);
    if (!resolved) return { ok: true, modifiedCount: 0, unreadCount: 0 };

    if (this._isMongoConnected()) {
      const userMatch = resolved.matchIds.length > 1 ? { $in: resolved.matchIds } : resolved.matchIds[0];
      const res = await Notification.updateMany(
        { userId: userMatch, isRead: false },
        { $set: { isRead: true, readAt: new Date() } }
      );
      return {
        ok: true,
        modifiedCount: Number(res && res.modifiedCount) || 0,
        unreadCount: 0
      };
    }

    this._ensureLocalLoaded();
    const idSet = new Set(resolved.matchIds);
    const nowIso = new Date().toISOString();
    let modifiedCount = 0;
    for (const item of this._localItems) {
      if (idSet.has(item.userId) && !item.isRead) {
        item.isRead = true;
        item.readAt = nowIso;
        item.updatedAt = nowIso;
        modifiedCount += 1;
      }
    }
    if (modifiedCount > 0) this._saveLocalFile();
    return { ok: true, modifiedCount, unreadCount: 0 };
  }

  async deleteNotification(rawUserId, notificationId) {
    const resolved = this.resolveCanonicalUser(rawUserId);
    const cleanNotifId = String(notificationId || '').trim();
    if (!resolved || !cleanNotifId) {
      return { ok: false, statusCode: 404, message: 'Không tìm thấy thông báo.' };
    }

    if (this._isMongoConnected()) {
      const userMatch = resolved.matchIds.length > 1 ? { $in: resolved.matchIds } : resolved.matchIds[0];
      const res = await Notification.deleteOne({ id: cleanNotifId, userId: userMatch });
      if (!res || Number(res.deletedCount) === 0) {
        return { ok: false, statusCode: 404, message: 'Không tìm thấy thông báo thuộc tài khoản của bạn.' };
      }
      const unreadCount = await Notification.countDocuments({ userId: userMatch, isRead: false });
      return { ok: true, unreadCount: Math.max(0, Number(unreadCount) || 0) };
    }

    this._ensureLocalLoaded();
    const idSet = new Set(resolved.matchIds);
    const idx = this._localItems.findIndex(it => it.id === cleanNotifId && idSet.has(it.userId));
    if (idx === -1) {
      return { ok: false, statusCode: 404, message: 'Không tìm thấy thông báo thuộc tài khoản của bạn.' };
    }
    this._localItems.splice(idx, 1);
    this._saveLocalFile();
    const unreadCount = this._localItems.filter(it => idSet.has(it.userId) && !it.isRead).length;
    return { ok: true, unreadCount };
  }

  // --- DOMAIN EVENT EMITTERS ---

  notifyOrderPlaced(order) {
    if (!order) return Promise.resolve(null);
    // Phương án 1: Only notify placed order for real COD orders; unpaid online drafts wait for payment confirmation
    const method = String(order.paymentMethod || 'cod').trim().toLowerCase();
    if (method !== 'cod') {
      return Promise.resolve(null);
    }

    const userId = this.resolveOrderOwnerUserId(order);
    if (!userId) return Promise.resolve(null);

    const code = String(order.orderCode || order.id || '').trim();
    if (!code) return Promise.resolve(null);

    const totalStr = formatVnd(order.totalAmount);
    const firstItem = Array.isArray(order.items) && order.items[0] ? order.items[0] : null;
    const image = firstItem && firstItem.image ? String(firstItem.image).trim() : '';

    return this.dispatchNotification({
      userId,
      type: 'order_placed',
      category: 'order',
      title: `Đặt hàng thành công #${code}`,
      message: `Cảm ơn bạn đã đặt đơn #${code} (${totalStr}). Đơn hàng đang chờ ATELIER xác nhận đóng gói.`,
      linkUrl: `/profile?order=${encodeURIComponent(code)}`,
      image,
      metadata: {
        orderCode: code,
        orderStatus: order.orderStatus || 'pending',
        paymentMethod: 'cod'
      },
      dedupeKey: `order_status:${code}:placed`
    });
  }

  notifyOrderStatusChange(order, newStatus, { isStaff = true, reason = '' } = {}) {
    if (!order || !newStatus) return Promise.resolve(null);
    const status = String(newStatus).trim().toLowerCase();
    // Phương án 1: Never notify expired unpaid drafts or customer self-cancellations
    if (!['confirmed', 'shipping', 'completed', 'cancelled'].includes(status)) {
      return Promise.resolve(null);
    }
    if (status === 'cancelled' && !isStaff) {
      return Promise.resolve(null);
    }

    const userId = this.resolveOrderOwnerUserId(order);
    if (!userId) return Promise.resolve(null);

    const code = String(order.orderCode || order.id || '').trim();
    if (!code) return Promise.resolve(null);

    const totalStr = formatVnd(order.totalAmount);
    const firstItem = Array.isArray(order.items) && order.items[0] ? order.items[0] : null;
    const image = firstItem && firstItem.image ? String(firstItem.image).trim() : '';
    const linkUrl = `/profile?order=${encodeURIComponent(code)}`;

    let type = 'system';
    let title = '';
    let message = '';

    if (status === 'confirmed') {
      type = 'order_confirmed';
      title = `Đơn hàng #${code} đã được xác nhận`;
      message = `ATELIER đã xác nhận đơn hàng #${code} (${totalStr}) và đang chuẩn bị đóng gói giao đến bạn.`;
    } else if (status === 'shipping') {
      type = 'order_shipping';
      const carrier = String(order.shippingCarrier || '').trim();
      const tracking = String(order.trackingNumber || '').trim();
      const extraShip = [carrier ? `qua ${carrier}` : '', tracking ? `mã vận đơn ${tracking}` : '']
        .filter(Boolean)
        .join(' • ');
      title = `Đơn hàng #${code} đang được giao`;
      message = `Đơn hàng #${code} đã được bàn giao cho đơn vị vận chuyển${extraShip ? ` (${extraShip})` : ''}. Vui lòng chú ý điện thoại nhận hàng.`;
    } else if (status === 'completed') {
      type = 'order_completed';
      title = `Đơn hàng #${code} đã giao thành công`;
      message = `Đơn hàng #${code} (${totalStr}) đã hoàn tất. Cảm ơn bạn đã tin chọn ATELIER — bạn có thể xem chi tiết hoặc đánh giá sản phẩm.`;
    } else if (status === 'cancelled') {
      type = 'order_cancelled';
      const cleanReason = String(reason || order.cancelReason || '').trim().slice(0, 160);
      title = `Đơn hàng #${code} đã bị hủy`;
      message = cleanReason
        ? `Đơn hàng #${code} đã bị hủy. Lý do: ${cleanReason}.`
        : `Đơn hàng #${code} (${totalStr}) đã chuyển sang trạng thái Đã hủy.`;
    }

    return this.dispatchNotification({
      userId,
      type,
      category: 'order',
      title,
      message,
      linkUrl,
      image,
      metadata: {
        orderCode: code,
        orderStatus: status
      },
      dedupeKey: `order_status:${code}:${status}`
    });
  }

  notifyOrderPaymentConfirmed(order) {
    if (!order) return Promise.resolve(null);
    const userId = this.resolveOrderOwnerUserId(order);
    if (!userId) return Promise.resolve(null);

    const code = String(order.orderCode || order.id || '').trim();
    if (!code) return Promise.resolve(null);

    const totalStr = formatVnd(order.totalAmount);
    const firstItem = Array.isArray(order.items) && order.items[0] ? order.items[0] : null;
    const image = firstItem && firstItem.image ? String(firstItem.image).trim() : '';

    return this.dispatchNotification({
      userId,
      type: 'payment_confirmed',
      category: 'order',
      title: `Thanh toán thành công đơn #${code}`,
      message: `ATELIER đã nhận đủ ${totalStr} cho đơn hàng #${code}. Đơn hàng của bạn đang chờ shop xác nhận đóng gói.`,
      linkUrl: `/profile?order=${encodeURIComponent(code)}`,
      image,
      metadata: {
        orderCode: code,
        paymentStatus: 'paid'
      },
      dedupeKey: `payment_confirmed:${code}`
    });
  }

  notifyStockRestocked({ alert, product, meta = {}, afterStock = 0, deepLinkUrl = '' } = {}) {
    if (!alert) return Promise.resolve(null);
    const userId = this.resolveStockAlertUserId(alert);
    if (!userId) return Promise.resolve(null);

    const prodName = String((product && product.name) || alert.productName || 'Sản phẩm ATELIER').trim();
    const variantLabel = String(meta.variantLabel || alert.variantLabel || '').trim();
    const qty = Math.max(1, Math.round(Number(afterStock) || 0));
    const slug = String((product && product.slug) || alert.productSlug || alert.productId || '').trim();
    const fallbackLink = slug ? `/product/${encodeURIComponent(slug)}` : '/shop';

    const variantDesc = variantLabel && !['mặc định', 'tiêu chuẩn'].includes(variantLabel.toLowerCase())
      ? `Phiên bản "${variantLabel}"`
      : 'Sản phẩm bạn đăng ký';

    return this.dispatchNotification({
      userId,
      type: 'stock_restocked',
      category: 'stock',
      title: `Đã có hàng lại: ${prodName}`,
      message: `${variantDesc} hiện đã nhập lại kho (${qty} sản phẩm sẵn sàng). Bấm để xem và đặt ngay trước khi hết.`,
      linkUrl: sanitizeLinkUrl(deepLinkUrl || fallbackLink),
      image: String(meta.image || alert.productImage || '').trim(),
      metadata: {
        productId: String((product && product.id) || alert.productId || ''),
        productSlug: slug,
        variantLabel,
        colorName: String(meta.colorName || alert.colorName || ''),
        sizeName: String(meta.sizeName || alert.sizeName || ''),
        stock: qty
      },
      dedupeKey: `restock:${String(alert.id || '')}`
    });
  }

  notifyReturnStatusChange(returnDoc, targetStatus, parentOrder = null) {
    if (!returnDoc || !targetStatus) return Promise.resolve(null);
    const status = String(targetStatus).trim().toLowerCase();
    if (!['approved', 'rejected', 'completed'].includes(status)) {
      return Promise.resolve(null);
    }

    const userId = this.resolveReturnOwnerUserId(returnDoc, parentOrder);
    if (!userId) return Promise.resolve(null);

    const rmaCode = String(returnDoc.requestCode || returnDoc.id || '').trim();
    const ordCode = String(returnDoc.orderCode || '').trim();

    let title = '';
    let message = '';
    if (status === 'approved') {
      title = `Yêu cầu đổi trả ${rmaCode} đã được duyệt`;
      message = `Phiếu ${rmaCode} cho đơn hàng #${ordCode} đã được ATELIER chấp thuận. Vui lòng theo dõi hướng dẫn xử lý trong mục Đổi trả.`;
    } else if (status === 'rejected') {
      const rejectNote = String(returnDoc.rejectReason || '').trim().slice(0, 160);
      title = `Yêu cầu đổi trả ${rmaCode} bị từ chối`;
      message = rejectNote
        ? `Phiếu ${rmaCode} (đơn #${ordCode}) chưa đủ điều kiện duyệt: ${rejectNote}.`
        : `Phiếu ${rmaCode} cho đơn hàng #${ordCode} đã bị từ chối. Bấm để xem chi tiết lý do.`;
    } else {
      const refundedAmt = Math.max(0, Math.round(Number(returnDoc.refundAmount) || 0));
      title = `Yêu cầu ${rmaCode} đã xử lý hoàn tất`;
      message = refundedAmt > 0
        ? `Phiếu ${rmaCode} (đơn #${ordCode}) đã hoàn tất xử lý với số tiền hoàn ${formatVnd(refundedAmt)}.`
        : `Phiếu đổi trả / bảo hành ${rmaCode} cho đơn hàng #${ordCode} đã được hoàn tất.`;
    }

    return this.dispatchNotification({
      userId,
      type: 'return_updated',
      category: 'return',
      title,
      message,
      linkUrl: '/profile?tab=returns',
      metadata: {
        requestCode: rmaCode,
        orderCode: ordCode,
        rmaStatus: status
      },
      dedupeKey: `rma_status:${String(returnDoc.id || rmaCode)}:${status}`
    });
  }
}

module.exports = new NotificationStore();

