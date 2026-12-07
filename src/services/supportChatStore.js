const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const mongoose = require('mongoose');
const SupportConversation = require('../models/SupportConversation');
const dbStore = require('./dbStore');
const { getMembershipTier } = require('../utils/membershipHelper');
const { isServerless } = require('../utils/runtimeEnv');

const DEFAULT_DATA_FILE = path.join(__dirname, '../data/support-chats.json');
// Match staff-only system messages stored before the visibility field existed.
const LEGACY_INTERNAL_STAFF_EVENT = /^(?:.+ đã (?:tiếp nhận hỗ trợ cuộc trò chuyện|tiếp nhận chuyển giao hỗ trợ từ .+|chuyển giao hội thoại từ .+ sang .+|phân công hội thoại cho .+|trả hội thoại về hàng chờ CSKH chung)|Cuộc trò chuyện đã được .+ đưa về hàng chờ CSKH)\.$/s;

function makeId(prefix = 'sc') {
  return `${prefix}_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
}

function createHttpError(message, statusCode = 400, code = '') {
  const err = new Error(message);
  err.statusCode = statusCode;
  if (code) err.code = code;
  return err;
}

function normalizeText(str = '', maxLen = 1500) {
  return String(str || '')
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function escapeRegex(str = '') {
  return String(str || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function parseGuestContact(raw = '') {
  const clean = normalizeText(raw, 120);
  if (!clean) return { email: '', phone: '' };
  if (clean.includes('@')) {
    return { email: clean.toLowerCase().slice(0, 120), phone: '' };
  }
  return { email: '', phone: clean.slice(0, 30) };
}

function normalizeContactKey(email = '', phone = '') {
  const normEmail = String(email || '').trim().toLowerCase();
  const digits = String(phone || '').replace(/\D/g, '');
  return {
    email: normEmail,
    phoneDigits: digits.length >= 8 ? digits : ''
  };
}

function isSupervisorStaff(staffUser) {
  return Boolean(staffUser && (staffUser.role === 'admin' || staffUser.role === 'manager'));
}

function hashClientIp(ip = '') {
  const clean = String(ip || '').trim();
  if (!clean || clean === 'unknown') return '';
  const salt = process.env.JWT_SECRET || 'atelier_chat_salt';
  return crypto.createHash('sha256').update(`${clean}:${salt}`).digest('hex');
}

function toIsoSafe(val, fallback = new Date().toISOString()) {
  if (!val) return fallback;
  const d = new Date(val);
  return Number.isNaN(d.getTime()) ? fallback : d.toISOString();
}

class SupportChatStore {
  constructor(options = {}) {
    this.dataFile = options.dataFile || process.env.SUPPORT_CHAT_DATA_FILE || DEFAULT_DATA_FILE;
    this.conversations = [];
    this._hadMongoConnection = false;
    this._localFileMtimeMs = 0;
    this._mongoReadyChecked = false;
    this._inFlightRequests = new Map();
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
      if (parsed && Array.isArray(parsed.conversations)) {
        this.conversations = parsed.conversations.map(d => this._normalizeDoc(d)).filter(Boolean);
      }
      this._localFileMtimeMs = stat.mtimeMs;
    } catch (err) {
      console.warn('[SupportChatStore] Lỗi đọc file cục bộ:', err.message);
    }
  }

  _saveLocalFile({ strict = false } = {}) {
    if (isServerless) return;
    try {
      const dir = path.dirname(this.dataFile);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      const payload = {
        conversations: this.conversations
      };
      const tmpPath = `${this.dataFile}.${process.pid}.${Date.now()}.${crypto.randomBytes(2).toString('hex')}.tmp`;
      fs.writeFileSync(tmpPath, JSON.stringify(payload, null, 2), 'utf8');
      fs.renameSync(tmpPath, this.dataFile);
      try {
        this._localFileMtimeMs = fs.statSync(this.dataFile).mtimeMs;
      } catch (_) {}
    } catch (err) {
      if (strict) {
        throw createHttpError(
          'Không thể lưu dữ liệu chat xuống bộ nhớ lưu trữ. Vui lòng thử lại.',
          503,
          'STORAGE_WRITE_FAILED'
        );
      }
      console.warn('[SupportChatStore] Lỗi ghi file cục bộ (shadow backup):', err.message);
    }
  }

  _isMongoReady() {
    return Boolean(mongoose.connection && mongoose.connection.readyState === 1);
  }

  _resolveWriteEngine() {
    if (this._isMongoReady()) {
      this._hadMongoConnection = true;
      return 'mongo';
    }
    if (this._hadMongoConnection) {
      throw createHttpError(
        'Mất kết nối cơ sở dữ liệu MongoDB. Thao tác chưa được lưu, vui lòng thử lại.',
        503,
        'MONGODB_DISCONNECTED'
      );
    }
    return 'local';
  }

  _normalizeMessage(m) {
    if (!m) return null;
    const text = String(m.text || '');
    const isInternal = m.visibility === 'internal' ||
      (m.senderType === 'system' && LEGACY_INTERNAL_STAFF_EVENT.test(text.trim()));
    return {
      id: String(m.id || makeId('msg')),
      senderType: ['customer', 'staff', 'system'].includes(m.senderType) ? m.senderType : 'customer',
      senderId: String(m.senderId || ''),
      senderName: String(m.senderName || ''),
      senderRole: String(m.senderRole || ''),
      text,
      visibility: isInternal ? 'internal' : 'public',
      clientRequestId: String(m.clientRequestId || ''),
      createdAt: toIsoSafe(m.createdAt)
    };
  }

  _normalizeDoc(doc) {
    if (!doc) return null;
    const msgs = Array.isArray(doc.messages)
      ? doc.messages.map(m => this._normalizeMessage(m)).filter(Boolean)
      : [];

    return {
      id: String(doc.id),
      customerType: doc.customerType === 'registered' ? 'registered' : 'guest',
      userId: String(doc.userId || ''),
      guestToken: String(doc.guestToken || ''),
      clientIpHash: String(doc.clientIpHash || ''),
      customerName: String(doc.customerName || 'Khách hàng'),
      customerEmail: String(doc.customerEmail || ''),
      customerPhone: String(doc.customerPhone || ''),
      status: ['pending', 'open', 'closed', 'locked'].includes(doc.status) ? doc.status : 'pending',
      lockedAt: doc.lockedAt ? toIsoSafe(doc.lockedAt, null) : null,
      assignedStaffId: String(doc.assignedStaffId || ''),
      assignedStaffName: String(doc.assignedStaffName || ''),
      assignedStaffRole: String(doc.assignedStaffRole || ''),
      unreadByAdmin: Math.max(0, Number(doc.unreadByAdmin) || 0),
      unreadByCustomer: Math.max(0, Number(doc.unreadByCustomer) || 0),
      lastReadByAdminMessageId: String(doc.lastReadByAdminMessageId || ''),
      lastReadByCustomerMessageId: String(doc.lastReadByCustomerMessageId || ''),
      lastMessageText: String(doc.lastMessageText || ''),
      lastMessageSender: ['customer', 'staff', 'system'].includes(doc.lastMessageSender)
        ? doc.lastMessageSender
        : 'customer',
      lastMessageAt: toIsoSafe(doc.lastMessageAt),
      sourcePage: String(doc.sourcePage || ''),
      createdAt: toIsoSafe(doc.createdAt),
      updatedAt: toIsoSafe(doc.updatedAt),
      messages: msgs
    };
  }

  _cloneLocalSnapshot() {
    return JSON.parse(JSON.stringify(this.conversations));
  }

  _upsertLocalCache(conv, { moveToTop = true } = {}) {
    const idx = this.conversations.findIndex(c => c.id === conv.id);
    if (idx >= 0) {
      if (moveToTop) {
        this.conversations.splice(idx, 1);
        this.conversations.unshift(conv);
      } else {
        this.conversations[idx] = conv;
      }
    } else if (moveToTop) {
      this.conversations.unshift(conv);
    } else {
      this.conversations.push(conv);
    }
  }

  async ensureLoaded() {
    if (!this._isMongoReady() && !this._mongoReadyChecked && dbStore && dbStore.mongoReadyPromise) {
      this._mongoReadyChecked = true;
      try {
        await dbStore.mongoReadyPromise;
      } catch (_) {}
    }

    if (this._isMongoReady()) {
      this._hadMongoConnection = true;
      return;
    }

    if (this._hadMongoConnection) {
      throw createHttpError(
        'Mất kết nối cơ sở dữ liệu MongoDB. Không thể tải dữ liệu mới nhất.',
        503,
        'MONGODB_DISCONNECTED'
      );
    }

    // In local JSON fallback mode, check file mtime to sync across multiple Node processes
    try {
      if (fs.existsSync(this.dataFile)) {
        const stat = fs.statSync(this.dataFile);
        if (stat.mtimeMs !== this._localFileMtimeMs) {
          this._loadLocalFile();
        }
      }
    } catch (_) {}
  }

  async _runWithInFlight(key, fn) {
    if (!key) return fn();
    if (this._inFlightRequests.has(key)) {
      return this._inFlightRequests.get(key);
    }
    const promise = (async () => fn())();
    this._inFlightRequests.set(key, promise);
    try {
      return await promise;
    } finally {
      this._inFlightRequests.delete(key);
    }
  }

  _sliceMessages(allMsgs = [], { messageLimit = 50, beforeMessageId = '' } = {}) {
    const msgs = Array.isArray(allMsgs) ? allMsgs : [];
    const totalMessages = msgs.length;
    const rawLimit = Number(messageLimit);
    const limit = Number.isFinite(rawLimit) ? Math.min(200, Math.max(1, Math.floor(rawLimit))) : 50;
    const cleanBeforeId = String(beforeMessageId || '').trim();

    let end = totalMessages;
    if (cleanBeforeId) {
      const idx = msgs.findIndex(m => String(m.id) === cleanBeforeId);
      end = idx >= 0 ? idx : 0;
    }
    const start = Math.max(0, end - limit);
    const sliced = msgs.slice(start, end);

    return {
      messages: sliced,
      totalMessages,
      hasMoreMessages: start > 0,
      oldestMessageId: sliced.length > 0 ? String(sliced[0].id || '') : ''
    };
  }

  serializeForCustomer(rawConv, { messageLimit = 50, beforeMessageId = '' } = {}) {
    if (!rawConv) return null;
    const conv = this._normalizeDoc(rawConv);
    const visibleMessages = conv.messages.filter(message => message.visibility !== 'internal');
    const sliced = this._sliceMessages(visibleMessages, { messageLimit, beforeMessageId });
    const latestVisibleMessage = visibleMessages.at(-1);
    const lastReadByCustomerMessageId = visibleMessages.some(message => message.id === conv.lastReadByCustomerMessageId)
      ? conv.lastReadByCustomerMessageId
      : '';
    return {
      id: conv.id,
      customerType: conv.customerType,
      customerName: conv.customerName,
      customerEmail: conv.customerEmail,
      customerPhone: conv.customerPhone,
      status: conv.status,
      unreadByCustomer: Number(conv.unreadByCustomer) || 0,
      lastReadByCustomerMessageId,
      lastMessageText: latestVisibleMessage?.text.slice(0, 300) || '',
      lastMessageSender: latestVisibleMessage?.senderType || 'customer',
      lastMessageAt: latestVisibleMessage?.createdAt || conv.createdAt,
      createdAt: conv.createdAt,
      totalMessages: sliced.totalMessages,
      hasMoreMessages: sliced.hasMoreMessages,
      oldestMessageId: sliced.oldestMessageId,
      messages: sliced.messages
    };
  }

  _buildCustomerMeta(conv) {
    if (!conv || conv.customerType !== 'registered' || !conv.userId) {
      return null;
    }
    const user = dbStore.findUserByIdExact ? dbStore.findUserByIdExact(conv.userId) : dbStore.findUserById(conv.userId);
    if (!user) return null;
    const orders = dbStore.getOrdersByUserId(user.id) || [];
    const tier = getMembershipTier(user, orders);
    return {
      membershipTier: tier ? tier.name : 'Thành Viên Mới',
      ordersCount: tier ? Number(tier.ordersCount) || 0 : orders.length,
      totalSpent: tier ? Number(tier.totalSpent) || 0 : 0,
      avatar: user.avatar || '/images/default-avatar.svg'
    };
  }

  serializeForAdmin(rawConv, { includeMessages = false, messageLimit = 50, beforeMessageId = '' } = {}) {
    if (!rawConv) return null;
    const hasMsgArray = Array.isArray(rawConv.messages);
    const msgCount = hasMsgArray
      ? rawConv.messages.length
      : Math.max(0, Number(rawConv.messageCount) || 0);

    const base = {
      id: String(rawConv.id),
      customerType: rawConv.customerType === 'registered' ? 'registered' : 'guest',
      userId: String(rawConv.userId || ''),
      customerName: String(rawConv.customerName || 'Khách hàng'),
      customerEmail: String(rawConv.customerEmail || ''),
      customerPhone: String(rawConv.customerPhone || ''),
      status: ['pending', 'open', 'closed', 'locked'].includes(rawConv.status) ? rawConv.status : 'pending',
      lockedAt: rawConv.lockedAt ? toIsoSafe(rawConv.lockedAt, null) : null,
      assignedStaffId: String(rawConv.assignedStaffId || ''),
      assignedStaffName: String(rawConv.assignedStaffName || ''),
      assignedStaffRole: String(rawConv.assignedStaffRole || ''),
      unreadByAdmin: Math.max(0, Number(rawConv.unreadByAdmin) || 0),
      unreadByCustomer: Math.max(0, Number(rawConv.unreadByCustomer) || 0),
      lastReadByAdminMessageId: String(rawConv.lastReadByAdminMessageId || ''),
      lastMessageText: String(rawConv.lastMessageText || ''),
      lastMessageSender: rawConv.lastMessageSender || 'customer',
      lastMessageAt: toIsoSafe(rawConv.lastMessageAt),
      sourcePage: String(rawConv.sourcePage || ''),
      createdAt: toIsoSafe(rawConv.createdAt),
      messageCount: msgCount,
      customerMeta: this._buildCustomerMeta(rawConv)
    };

    if (includeMessages) {
      const normalizedMsgs = hasMsgArray
        ? rawConv.messages.map(m => this._normalizeMessage(m)).filter(Boolean)
        : [];
      const sliced = this._sliceMessages(normalizedMsgs, { messageLimit, beforeMessageId });
      base.totalMessages = sliced.totalMessages;
      base.hasMoreMessages = sliced.hasMoreMessages;
      base.oldestMessageId = sliced.oldestMessageId;
      base.messages = sliced.messages;
    }

    return base;
  }

  async _findRawCustomerConversation({ user = null, guestToken = '' }) {
    const cleanToken = String(guestToken || '').trim();
    if (this._isMongoReady()) {
      if (user && user.id) {
        const doc = await SupportConversation.findOne({
          customerType: 'registered',
          userId: String(user.id)
        }).lean();
        return doc ? this._normalizeDoc(doc) : null;
      }
      if (!cleanToken) return null;
      const doc = await SupportConversation.findOne({
        customerType: 'guest',
        guestToken: cleanToken
      }).lean();
      return doc ? this._normalizeDoc(doc) : null;
    }

    if (user && user.id) {
      const uid = String(user.id);
      return this.conversations.find(c => c.customerType === 'registered' && c.userId === uid) || null;
    }
    if (!cleanToken) return null;
    return this.conversations.find(c => c.customerType === 'guest' && c.guestToken === cleanToken) || null;
  }

  async _findRawConversationById(id) {
    const cleanId = String(id || '').trim();
    if (!cleanId) return null;
    if (this._isMongoReady()) {
      const doc = await SupportConversation.findOne({ id: cleanId }).lean();
      return doc ? this._normalizeDoc(doc) : null;
    }
    return this.conversations.find(c => c.id === cleanId) || null;
  }

  async getCustomerConversation({ user = null, guestToken = '', messageLimit = 50, beforeMessageId = '' }) {
    await this.ensureLoaded();
    const conv = await this._findRawCustomerConversation({ user, guestToken });
    return this.serializeForCustomer(conv, { messageLimit, beforeMessageId });
  }

  async findLockedGuestMatch({ guestToken = '', contact = '', name = '', clientIpHash = '' }) {
    const cleanToken = String(guestToken || '').trim();
    const { email, phone } = parseGuestContact(contact);
    const { email: normEmail, phoneDigits } = normalizeContactKey(email, phone);
    const cleanNameLower = normalizeText(name, 80).toLowerCase();
    const ipWindowCutoff = new Date(Date.now() - 30 * 60 * 1000);

    if (this._isMongoReady()) {
      const orClauses = [];
      if (cleanToken) {
        orClauses.push({ guestToken: cleanToken });
      }
      if (normEmail) {
        orClauses.push({ customerEmail: normEmail });
      }
      if (phoneDigits) {
        orClauses.push({
          customerPhone: new RegExp(`^\\s*${escapeRegex(phoneDigits).split('').join('\\D*')}\\s*$`)
        });
      }
      if (clientIpHash && cleanNameLower) {
        orClauses.push({
          clientIpHash,
          $or: [
            { lockedAt: { $gte: ipWindowCutoff } },
            { updatedAt: { $gte: ipWindowCutoff } }
          ]
        });
      }
      if (orClauses.length === 0) return null;
      const candidates = await SupportConversation.find({
        customerType: 'guest',
        status: 'locked',
        $or: orClauses
      }).lean();

      for (const raw of candidates) {
        const c = this._normalizeDoc(raw);
        if (cleanToken && c.guestToken === cleanToken) return c;
        const cContact = normalizeContactKey(c.customerEmail, c.customerPhone);
        if (normEmail && cContact.email && normEmail === cContact.email) return c;
        if (phoneDigits && cContact.phoneDigits && phoneDigits === cContact.phoneDigits) return c;
        if (
          clientIpHash &&
          cleanNameLower &&
          c.clientIpHash === clientIpHash &&
          c.customerName.trim().toLowerCase() === cleanNameLower
        ) {
          const refTime = new Date(c.lockedAt || c.updatedAt || c.createdAt).getTime();
          if (refTime >= ipWindowCutoff.getTime()) return c;
        }
      }
      return null;
    }

    for (const c of this.conversations) {
      if (c.customerType !== 'guest' || c.status !== 'locked') continue;
      if (cleanToken && c.guestToken === cleanToken) return c;
      const cContact = normalizeContactKey(c.customerEmail, c.customerPhone);
      if (normEmail && cContact.email && normEmail === cContact.email) return c;
      if (phoneDigits && cContact.phoneDigits && phoneDigits === cContact.phoneDigits) return c;
      if (
        clientIpHash &&
        cleanNameLower &&
        c.clientIpHash === clientIpHash &&
        c.customerName.trim().toLowerCase() === cleanNameLower
      ) {
        const refTime = new Date(c.lockedAt || c.updatedAt || c.createdAt).getTime();
        if (refTime >= ipWindowCutoff.getTime()) return c;
      }
    }
    return null;
  }

  async _findGuestByClientRequestId(clientRequestId) {
    const cleanReqId = normalizeText(clientRequestId, 80);
    if (!cleanReqId) return null;
    if (this._isMongoReady()) {
      const doc = await SupportConversation.findOne({
        customerType: 'guest',
        'messages.clientRequestId': cleanReqId
      }).lean();
      return doc ? this._normalizeDoc(doc) : null;
    }
    return (
      this.conversations.find(
        c => c.customerType === 'guest' && Array.isArray(c.messages) && c.messages.some(m => m.clientRequestId === cleanReqId)
      ) || null
    );
  }

  async _findRecentDuplicateGuestStart({ clientIpHash, cleanName, cleanMsg }) {
    const cutoff = new Date(Date.now() - 5000);
    const nameLower = cleanName.toLowerCase();
    const preview = cleanMsg.slice(0, 300);

    if (this._isMongoReady()) {
      if (!clientIpHash) return null;
      const candidates = await SupportConversation.find({
        customerType: 'guest',
        clientIpHash,
        createdAt: { $gte: cutoff },
        lastMessageText: preview
      })
        .sort({ createdAt: -1 })
        .limit(5)
        .lean();
      const match = candidates.find(c => String(c.customerName || '').trim().toLowerCase() === nameLower);
      return match ? this._normalizeDoc(match) : null;
    }

    return (
      this.conversations.find(c => {
        if (c.customerType !== 'guest') return false;
        if (clientIpHash && c.clientIpHash !== clientIpHash) return false;
        if (!clientIpHash) return false;
        if (c.customerName.trim().toLowerCase() !== nameLower) return false;
        if (c.lastMessageText !== preview) return false;
        return new Date(c.createdAt).getTime() >= cutoff.getTime();
      }) || null
    );
  }

  async startGuestConversation({
    name,
    contact = '',
    initialMessage = '',
    sourcePage = '',
    existingGuestToken = '',
    clientIp = '',
    clientRequestId = ''
  }) {
    await this.ensureLoaded();
    const cleanName = normalizeText(name, 80);
    if (cleanName.length < 2) {
      throw createHttpError('Vui lòng nhập tên của bạn (tối thiểu 2 ký tự).', 400);
    }
    const cleanMsg = normalizeText(initialMessage, 1500);
    if (!cleanMsg) {
      throw createHttpError('Vui lòng nhập nội dung cần Shop hỗ trợ.', 400);
    }

    const cleanReqId = normalizeText(clientRequestId, 80);
    const flightKey = cleanReqId ? `guest_start:${cleanReqId}` : '';

    return this._runWithInFlight(flightKey, async () => {
      const cleanExistingToken = String(existingGuestToken || '').trim();
      if (cleanExistingToken) {
        const existingConv = await this._findRawCustomerConversation({ guestToken: cleanExistingToken });
        if (existingConv) {
          if (existingConv.status === 'locked') {
            throw createHttpError(
              'Phiên trò chuyện này đang bị Quản trị viên khóa hẳn. Bạn không thể tạo cuộc trò chuyện mới.',
              403,
              'CONVERSATION_LOCKED'
            );
          }
          const updated = await this.sendCustomerMessage({
            guestToken: cleanExistingToken,
            text: cleanMsg,
            sourcePage,
            clientRequestId: cleanReqId
          });
          return {
            conversation: updated,
            guestToken: cleanExistingToken,
            reused: true
          };
        }
      }

      if (cleanReqId) {
        const existingByReq = await this._findGuestByClientRequestId(cleanReqId);
        if (existingByReq) {
          return {
            conversation: this.serializeForCustomer(existingByReq),
            guestToken: existingByReq.guestToken,
            reused: true
          };
        }
      }

      const clientIpHash = hashClientIp(clientIp);
      const recentDup = await this._findRecentDuplicateGuestStart({ clientIpHash, cleanName, cleanMsg });
      if (recentDup) {
        return {
          conversation: this.serializeForCustomer(recentDup),
          guestToken: recentDup.guestToken,
          reused: true
        };
      }

      const lockedMatch = await this.findLockedGuestMatch({
        contact,
        name: cleanName,
        clientIpHash
      });
      if (lockedMatch) {
        throw createHttpError(
          'Phiên hỗ trợ trước của bạn đang bị Quản trị viên khóa. Không thể tạo hội thoại mới cho đến khi được mở khóa.',
          403,
          'CONVERSATION_LOCKED'
        );
      }

      const engine = this._resolveWriteEngine();
      const { email, phone } = parseGuestContact(contact);
      const guestToken = crypto.randomBytes(32).toString('hex');
      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();

      const sysMsg = {
        id: makeId('msg'),
        senderType: 'system',
        senderId: '',
        senderName: 'Hệ thống',
        senderRole: 'system',
        text: `Xin chào ${cleanName}! Yêu cầu của bạn đã được kết nối tới bộ phận CSKH ATELIER.`,
        clientRequestId: '',
        createdAt: nowIso
      };
      const firstMsg = {
        id: makeId('msg'),
        senderType: 'customer',
        senderId: '',
        senderName: cleanName,
        senderRole: 'guest',
        text: cleanMsg,
        clientRequestId: cleanReqId,
        createdAt: new Date(nowMs + 1).toISOString()
      };

      const conv = {
        id: makeId('conv'),
        customerType: 'guest',
        userId: '',
        guestToken,
        clientIpHash,
        customerName: cleanName,
        customerEmail: email,
        customerPhone: phone,
        status: 'pending',
        lockedAt: null,
        assignedStaffId: '',
        assignedStaffName: '',
        assignedStaffRole: '',
        unreadByAdmin: 1,
        unreadByCustomer: 0,
        lastReadByAdminMessageId: '',
        lastReadByCustomerMessageId: '',
        lastMessageText: cleanMsg.slice(0, 300),
        lastMessageSender: 'customer',
        lastMessageAt: firstMsg.createdAt,
        sourcePage: normalizeText(sourcePage, 200),
        createdAt: nowIso,
        updatedAt: nowIso,
        messages: [sysMsg, firstMsg]
      };

      if (engine === 'mongo') {
        try {
          const created = await SupportConversation.create({
            ...conv,
            lastMessageAt: new Date(conv.lastMessageAt),
            messages: conv.messages.map(m => ({ ...m, createdAt: new Date(m.createdAt) }))
          });
          const saved = this._normalizeDoc(created.toObject ? created.toObject() : created);
          this._upsertLocalCache(saved, { moveToTop: true });
          this._saveLocalFile({ strict: false });
          return {
            conversation: this.serializeForCustomer(saved),
            guestToken,
            reused: false
          };
        } catch (err) {
          throw createHttpError(
            'Không thể lưu cuộc trò chuyện vào cơ sở dữ liệu. Vui lòng thử lại.',
            503,
            'PERSIST_FAILED'
          );
        }
      }

      const snapshot = this._cloneLocalSnapshot();
      try {
        this._upsertLocalCache(conv, { moveToTop: true });
        this._saveLocalFile({ strict: true });
      } catch (err) {
        this.conversations = snapshot;
        throw err;
      }

      return {
        conversation: this.serializeForCustomer(conv),
        guestToken,
        reused: false
      };
    });
  }

  async sendCustomerMessage({ user = null, guestToken = '', text = '', sourcePage = '', clientRequestId = '' }) {
    await this.ensureLoaded();
    const cleanMsg = normalizeText(text, 1500);
    if (!cleanMsg) {
      throw createHttpError('Vui lòng nhập nội dung tin nhắn.', 400);
    }

    const cleanReqId = normalizeText(clientRequestId, 80);
    const scopeKey = user && user.id ? `user:${user.id}` : `guest:${String(guestToken || '').trim()}`;
    const flightKey = cleanReqId ? `cust_msg:${scopeKey}:${cleanReqId}` : '';

    return this._runWithInFlight(flightKey, async () => {
      const conv = await this._findRawCustomerConversation({ user, guestToken });
      const engine = this._resolveWriteEngine();
      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();
      const cleanSource = sourcePage ? normalizeText(sourcePage, 200) : '';

      if (!conv) {
        if (!user || !user.id) {
          throw createHttpError('Vui lòng nhập tên để bắt đầu trò chuyện với Shop.', 400);
        }

        const cleanName = normalizeText(user.name || 'Khách hàng', 80) || 'Khách hàng';
        const sysMsg = {
          id: makeId('msg'),
          senderType: 'system',
          senderId: '',
          senderName: 'Hệ thống',
          senderRole: 'system',
          text: `Xin chào ${cleanName}! Tin nhắn của bạn sẽ được phản hồi trực tiếp bởi đội ngũ ATELIER.`,
          clientRequestId: '',
          createdAt: nowIso
        };
        const msgObj = {
          id: makeId('msg'),
          senderType: 'customer',
          senderId: String(user.id),
          senderName: cleanName,
          senderRole: String(user.role || 'user'),
          text: cleanMsg,
          clientRequestId: cleanReqId,
          createdAt: new Date(nowMs + 1).toISOString()
        };

        const newConv = {
          id: makeId('conv'),
          customerType: 'registered',
          userId: String(user.id),
          guestToken: '',
          clientIpHash: '',
          customerName: cleanName,
          customerEmail: String(user.email || '').slice(0, 120),
          customerPhone: String(user.phone || '').slice(0, 30),
          status: 'pending',
          lockedAt: null,
          assignedStaffId: '',
          assignedStaffName: '',
          assignedStaffRole: '',
          unreadByAdmin: 1,
          unreadByCustomer: 0,
          lastReadByAdminMessageId: '',
          lastReadByCustomerMessageId: '',
          lastMessageText: cleanMsg.slice(0, 300),
          lastMessageSender: 'customer',
          lastMessageAt: msgObj.createdAt,
          sourcePage: cleanSource,
          createdAt: nowIso,
          updatedAt: msgObj.createdAt,
          messages: [sysMsg, msgObj]
        };

        if (engine === 'mongo') {
          try {
            const created = await SupportConversation.create({
              ...newConv,
              lastMessageAt: new Date(newConv.lastMessageAt),
              messages: newConv.messages.map(m => ({ ...m, createdAt: new Date(m.createdAt) }))
            });
            const saved = this._normalizeDoc(created.toObject ? created.toObject() : created);
            this._upsertLocalCache(saved, { moveToTop: true });
            this._saveLocalFile({ strict: false });
            return this.serializeForCustomer(saved);
          } catch (err) {
            throw createHttpError(
              'Không thể lưu tin nhắn vào cơ sở dữ liệu. Vui lòng thử lại.',
              503,
              'PERSIST_FAILED'
            );
          }
        }

        const snapshot = this._cloneLocalSnapshot();
        try {
          this._upsertLocalCache(newConv, { moveToTop: true });
          this._saveLocalFile({ strict: true });
        } catch (err) {
          this.conversations = snapshot;
          throw err;
        }
        return this.serializeForCustomer(newConv);
      }

      if (conv.status === 'locked') {
        throw createHttpError(
          'Cuộc trò chuyện này đã bị Quản trị viên đóng khóa và không thể gửi thêm tin nhắn.',
          403,
          'CONVERSATION_LOCKED'
        );
      }

      // Idempotency checks on existing conversation
      if (cleanReqId && conv.messages.some(m => m.clientRequestId === cleanReqId)) {
        return this.serializeForCustomer(conv);
      }
      if (!cleanReqId) {
        const recentSame = [...conv.messages]
          .reverse()
          .find(m => m.senderType === 'customer');
        if (
          recentSame &&
          recentSame.text === cleanMsg &&
          nowMs - new Date(recentSame.createdAt).getTime() <= 3000
        ) {
          return this.serializeForCustomer(conv);
        }
      }

      const nextName =
        user && user.id ? normalizeText(user.name || conv.customerName, 80) || conv.customerName : conv.customerName;
      const nextEmail =
        user && user.id ? String(user.email || conv.customerEmail || '').slice(0, 120) : conv.customerEmail;
      const nextPhone =
        user && user.id ? String(user.phone || conv.customerPhone || '').slice(0, 30) : conv.customerPhone;

      const newMessages = [];
      let nextStatus = conv.status;
      let nextAssignedId = conv.assignedStaffId || '';
      let nextAssignedName = conv.assignedStaffName || '';
      let nextAssignedRole = conv.assignedStaffRole || '';

      if (conv.status === 'closed') {
        nextStatus = 'pending';
        nextAssignedId = '';
        nextAssignedName = '';
        nextAssignedRole = '';
        newMessages.push({
          id: makeId('msg'),
          senderType: 'system',
          senderId: '',
          senderName: 'Hệ thống',
          senderRole: 'system',
          text: 'Khách hàng đã mở lại cuộc trò chuyện và đưa về hàng chờ CSKH.',
          clientRequestId: '',
          createdAt: new Date(nowMs + 1).toISOString()
        });
      }

      const msgObj = {
        id: makeId('msg'),
        senderType: 'customer',
        senderId: user && user.id ? String(user.id) : '',
        senderName: nextName,
        senderRole: conv.customerType === 'registered' ? String(user?.role || 'user') : 'guest',
        text: cleanMsg,
        clientRequestId: cleanReqId,
        createdAt: new Date(nowMs + 2).toISOString()
      };
      newMessages.push(msgObj);

      if (engine === 'mongo') {
        try {
          const setFields = {
            customerName: nextName,
            customerEmail: nextEmail,
            customerPhone: nextPhone,
            status: nextStatus,
            assignedStaffId: nextAssignedId,
            assignedStaffName: nextAssignedName,
            assignedStaffRole: nextAssignedRole,
            unreadByCustomer: 0,
            lastMessageText: cleanMsg.slice(0, 300),
            lastMessageSender: 'customer',
            lastMessageAt: new Date(msgObj.createdAt),
            updatedAt: new Date()
          };
          if (cleanSource) setFields.sourcePage = cleanSource;

          const updatedDoc = await SupportConversation.findOneAndUpdate(
            { id: conv.id, status: { $ne: 'locked' } },
            {
              $set: setFields,
              $inc: { unreadByAdmin: 1 },
              $push: {
                messages: {
                  $each: newMessages.map(m => ({ ...m, createdAt: new Date(m.createdAt) }))
                }
              }
            },
            { returnDocument: 'after' }
          ).lean();

          if (!updatedDoc) {
            const recheck = await SupportConversation.findOne({ id: conv.id }).lean();
            if (recheck && recheck.status === 'locked') {
              throw createHttpError(
                'Cuộc trò chuyện này đã bị Quản trị viên đóng khóa và không thể gửi thêm tin nhắn.',
                403,
                'CONVERSATION_LOCKED'
              );
            }
            throw createHttpError('Không thể cập nhật cuộc trò chuyện.', 503, 'PERSIST_FAILED');
          }

          const saved = this._normalizeDoc(updatedDoc);
          this._upsertLocalCache(saved, { moveToTop: true });
          this._saveLocalFile({ strict: false });
          return this.serializeForCustomer(saved);
        } catch (err) {
          if (err.statusCode) throw err;
          throw createHttpError(
            'Không thể lưu tin nhắn vào cơ sở dữ liệu. Vui lòng thử lại.',
            503,
            'PERSIST_FAILED'
          );
        }
      }

      const snapshot = this._cloneLocalSnapshot();
      try {
        conv.customerName = nextName;
        conv.customerEmail = nextEmail;
        conv.customerPhone = nextPhone;
        conv.status = nextStatus;
        conv.assignedStaffId = nextAssignedId;
        conv.assignedStaffName = nextAssignedName;
        conv.assignedStaffRole = nextAssignedRole;
        conv.messages.push(...newMessages);
        conv.unreadByAdmin = (Number(conv.unreadByAdmin) || 0) + 1;
        conv.unreadByCustomer = 0;
        conv.lastMessageText = cleanMsg.slice(0, 300);
        conv.lastMessageSender = 'customer';
        conv.lastMessageAt = msgObj.createdAt;
        conv.updatedAt = new Date().toISOString();
        if (cleanSource) conv.sourcePage = cleanSource;
        this._upsertLocalCache(conv, { moveToTop: true });
        this._saveLocalFile({ strict: true });
        return this.serializeForCustomer(conv);
      } catch (err) {
        this.conversations = snapshot;
        throw err;
      }
    });
  }

  _computeRemainingUnread(messages = [], targetSenderType, lastSeenMessageId = '') {
    const msgs = Array.isArray(messages) ? messages : [];
    if (msgs.length === 0) return { remaining: 0, seenId: '' };
    const cleanId = String(lastSeenMessageId || '').trim();
    if (!cleanId) {
      return {
        remaining: 0,
        seenId: String(msgs[msgs.length - 1].id || '')
      };
    }
    const idx = msgs.findIndex(m => String(m.id) === cleanId);
    if (idx < 0) {
      return { remaining: null, seenId: '' };
    }
    let remaining = 0;
    for (let i = idx + 1; i < msgs.length; i++) {
      if (msgs[i].senderType === targetSenderType) remaining++;
    }
    return { remaining, seenId: cleanId };
  }

  async markReadByCustomer({ user = null, guestToken = '', lastSeenMessageId = '' }) {
    await this.ensureLoaded();
    const conv = await this._findRawCustomerConversation({ user, guestToken });
    if (!conv) return null;

    const visibleMessages = conv.messages.filter(message => message.visibility !== 'internal');
    const { remaining, seenId } = this._computeRemainingUnread(visibleMessages, 'staff', lastSeenMessageId);
    if (remaining === null) {
      return this.serializeForCustomer(conv);
    }

    const needsUpdate =
      remaining !== (Number(conv.unreadByCustomer) || 0) ||
      (seenId && seenId !== conv.lastReadByCustomerMessageId);

    if (!needsUpdate) {
      return this.serializeForCustomer(conv);
    }

    const engine = this._resolveWriteEngine();
    if (engine === 'mongo') {
      try {
        const updatedDoc = await SupportConversation.findOneAndUpdate(
          { id: conv.id },
          {
            $set: {
              unreadByCustomer: remaining,
              lastReadByCustomerMessageId: seenId,
              updatedAt: new Date()
            }
          },
          { returnDocument: 'after' }
        ).lean();
        const saved = updatedDoc ? this._normalizeDoc(updatedDoc) : conv;
        this._upsertLocalCache(saved, { moveToTop: false });
        this._saveLocalFile({ strict: false });
        return this.serializeForCustomer(saved);
      } catch (err) {
        throw createHttpError('Không thể cập nhật trạng thái đã đọc.', 503, 'PERSIST_FAILED');
      }
    }

    const snapshot = this._cloneLocalSnapshot();
    try {
      conv.unreadByCustomer = remaining;
      conv.lastReadByCustomerMessageId = seenId;
      conv.updatedAt = new Date().toISOString();
      this._saveLocalFile({ strict: true });
      return this.serializeForCustomer(conv);
    } catch (err) {
      this.conversations = snapshot;
      throw err;
    }
  }

  _computeStatsFromArray(list = []) {
    let pending = 0;
    let open = 0;
    let closed = 0;
    let locked = 0;
    let unreadConversations = 0;
    let totalUnreadMessages = 0;
    let registeredCount = 0;
    let guestCount = 0;

    for (const c of list) {
      if (c.status === 'pending') pending++;
      else if (c.status === 'open') open++;
      else if (c.status === 'closed') closed++;
      else if (c.status === 'locked') locked++;
      const unread = Number(c.unreadByAdmin) || 0;
      if (unread > 0) {
        unreadConversations++;
        totalUnreadMessages += unread;
      }
      if (c.customerType === 'registered') registeredCount++;
      else guestCount++;
    }

    return {
      total: list.length,
      pending,
      open,
      closed,
      locked,
      unreadConversations,
      totalUnreadMessages,
      registeredCount,
      guestCount
    };
  }

  getStats() {
    return this._computeStatsFromArray(this.conversations);
  }

  async _getFullStats() {
    if (!this._isMongoReady()) {
      return this._computeStatsFromArray(this.conversations);
    }

    const [agg] = await SupportConversation.aggregate([
      {
        $group: {
          _id: null,
          total: { $sum: 1 },
          pending: { $sum: { $cond: [{ $eq: ['$status', 'pending'] }, 1, 0] } },
          open: { $sum: { $cond: [{ $eq: ['$status', 'open'] }, 1, 0] } },
          closed: { $sum: { $cond: [{ $eq: ['$status', 'closed'] }, 1, 0] } },
          locked: { $sum: { $cond: [{ $eq: ['$status', 'locked'] }, 1, 0] } },
          unreadConversations: {
            $sum: { $cond: [{ $gt: [{ $ifNull: ['$unreadByAdmin', 0] }, 0] }, 1, 0] }
          },
          totalUnreadMessages: { $sum: { $ifNull: ['$unreadByAdmin', 0] } },
          registeredCount: {
            $sum: { $cond: [{ $eq: ['$customerType', 'registered'] }, 1, 0] }
          },
          guestCount: {
            $sum: { $cond: [{ $eq: ['$customerType', 'guest'] }, 1, 0] }
          }
        }
      }
    ]);

    if (!agg) {
      return {
        total: 0,
        pending: 0,
        open: 0,
        closed: 0,
        locked: 0,
        unreadConversations: 0,
        totalUnreadMessages: 0,
        registeredCount: 0,
        guestCount: 0
      };
    }

    return {
      total: agg.total || 0,
      pending: agg.pending || 0,
      open: agg.open || 0,
      closed: agg.closed || 0,
      locked: agg.locked || 0,
      unreadConversations: agg.unreadConversations || 0,
      totalUnreadMessages: agg.totalUnreadMessages || 0,
      registeredCount: agg.registeredCount || 0,
      guestCount: agg.guestCount || 0
    };
  }

  async getAdminUnreadSummary() {
    await this.ensureLoaded();
    const s = await this._getFullStats();
    return {
      unreadConversations: s.unreadConversations,
      totalUnreadMessages: s.totalUnreadMessages,
      pendingCount: s.pending
    };
  }

  async listAdminConversations({
    status = 'all',
    customerType = 'all',
    search = '',
    page = 1,
    limit = 30
  } = {}) {
    await this.ensureLoaded();
    const safePage = Math.max(1, Math.floor(Number(page) || 1));
    const safeLimit = Math.min(100, Math.max(1, Math.floor(Number(limit) || 30)));
    const q = String(search || '').trim();

    if (this._isMongoReady()) {
      const stats = await this._getFullStats();
      const match = {};
      if (status === 'unread') {
        match.unreadByAdmin = { $gt: 0 };
      } else if (['pending', 'open', 'closed', 'locked'].includes(status)) {
        match.status = status;
      }
      if (customerType === 'registered' || customerType === 'guest') {
        match.customerType = customerType;
      }
      if (q) {
        const rx = new RegExp(escapeRegex(q), 'i');
        match.$or = [
          { customerName: rx },
          { customerEmail: rx },
          { customerPhone: rx },
          { lastMessageText: rx },
          { assignedStaffName: rx }
        ];
      }

      const [result] = await SupportConversation.aggregate([
        { $match: match },
        {
          $addFields: {
            hasUnread: { $cond: [{ $gt: [{ $ifNull: ['$unreadByAdmin', 0] }, 0] }, 1, 0] },
            messageCount: { $size: { $ifNull: ['$messages', []] } }
          }
        },
        { $sort: { hasUnread: -1, lastMessageAt: -1 } },
        {
          $facet: {
            meta: [{ $count: 'totalItems' }],
            items: [
              { $skip: (safePage - 1) * safeLimit },
              { $limit: safeLimit },
              { $project: { messages: 0, guestToken: 0, clientIpHash: 0, hasUnread: 0 } }
            ]
          }
        }
      ]);

      const totalItems = (result && result.meta && result.meta[0] && result.meta[0].totalItems) || 0;
      const items = (result && result.items) || [];
      const totalPages = Math.max(1, Math.ceil(totalItems / safeLimit));

      return {
        stats,
        conversations: items.map(c => this.serializeForAdmin(c, { includeMessages: false })),
        pagination: {
          page: safePage,
          limit: safeLimit,
          totalItems,
          totalPages,
          hasMore: safePage * safeLimit < totalItems
        }
      };
    }

    const stats = this._computeStatsFromArray(this.conversations);
    let list = this.conversations.slice();

    if (status === 'unread') {
      list = list.filter(c => (Number(c.unreadByAdmin) || 0) > 0);
    } else if (['pending', 'open', 'closed', 'locked'].includes(status)) {
      list = list.filter(c => c.status === status);
    }

    if (customerType === 'registered' || customerType === 'guest') {
      list = list.filter(c => c.customerType === customerType);
    }

    const qLower = q.toLowerCase();
    if (qLower) {
      list = list.filter(c => {
        const hay = [c.customerName, c.customerEmail, c.customerPhone, c.lastMessageText, c.assignedStaffName]
          .join(' ')
          .toLowerCase();
        return hay.includes(qLower);
      });
    }

    list.sort((a, b) => {
      const aUnread = (Number(a.unreadByAdmin) || 0) > 0 ? 1 : 0;
      const bUnread = (Number(b.unreadByAdmin) || 0) > 0 ? 1 : 0;
      if (aUnread !== bUnread) return bUnread - aUnread;
      return new Date(b.lastMessageAt).getTime() - new Date(a.lastMessageAt).getTime();
    });

    const totalItems = list.length;
    const totalPages = Math.max(1, Math.ceil(totalItems / safeLimit));
    const offset = (safePage - 1) * safeLimit;
    const paged = list.slice(offset, offset + safeLimit);

    return {
      stats,
      conversations: paged.map(c => this.serializeForAdmin(c, { includeMessages: false })),
      pagination: {
        page: safePage,
        limit: safeLimit,
        totalItems,
        totalPages,
        hasMore: safePage * safeLimit < totalItems
      }
    };
  }

  async getAdminConversationById(id, { markRead = false, messageLimit = 50, beforeMessageId = '' } = {}) {
    await this.ensureLoaded();
    let conv = await this._findRawConversationById(id);
    if (!conv) return null;

    if (markRead && (Number(conv.unreadByAdmin) || 0) > 0) {
      await this.markReadByAdmin({ conversationId: conv.id });
      conv = await this._findRawConversationById(conv.id);
    }
    return this.serializeForAdmin(conv, { includeMessages: true, messageLimit, beforeMessageId });
  }

  async markReadByAdmin({ conversationId, lastSeenMessageId = '' }) {
    await this.ensureLoaded();
    const conv = await this._findRawConversationById(conversationId);
    if (!conv) return null;

    const { remaining, seenId } = this._computeRemainingUnread(conv.messages, 'customer', lastSeenMessageId);
    if (remaining === null) {
      return this.serializeForAdmin(conv, { includeMessages: false });
    }

    const needsUpdate =
      remaining !== (Number(conv.unreadByAdmin) || 0) ||
      (seenId && seenId !== conv.lastReadByAdminMessageId);

    if (!needsUpdate) {
      return this.serializeForAdmin(conv, { includeMessages: false });
    }

    const engine = this._resolveWriteEngine();
    if (engine === 'mongo') {
      try {
        const updatedDoc = await SupportConversation.findOneAndUpdate(
          { id: conv.id },
          {
            $set: {
              unreadByAdmin: remaining,
              lastReadByAdminMessageId: seenId,
              updatedAt: new Date()
            }
          },
          { returnDocument: 'after' }
        ).lean();
        const saved = updatedDoc ? this._normalizeDoc(updatedDoc) : conv;
        this._upsertLocalCache(saved, { moveToTop: false });
        this._saveLocalFile({ strict: false });
        return this.serializeForAdmin(saved, { includeMessages: false });
      } catch (err) {
        throw createHttpError('Không thể cập nhật trạng thái đã đọc.', 503, 'PERSIST_FAILED');
      }
    }

    const snapshot = this._cloneLocalSnapshot();
    try {
      conv.unreadByAdmin = remaining;
      conv.lastReadByAdminMessageId = seenId;
      conv.updatedAt = new Date().toISOString();
      this._saveLocalFile({ strict: true });
      return this.serializeForAdmin(conv, { includeMessages: false });
    } catch (err) {
      this.conversations = snapshot;
      throw err;
    }
  }

  async assignStaff({ conversationId, staffUser }) {
    await this.ensureLoaded();
    const cleanId = String(conversationId || '').trim();
    const staffId = String(staffUser?.id || staffUser?._id || '').trim();
    const staffName = String(staffUser?.name || 'CSKH ATELIER').trim();
    const staffRole = String(staffUser?.role || 'support').trim();

    if (!staffId) {
      throw createHttpError('Không xác định được tài khoản nhân sự tiếp nhận.', 401);
    }

    const engine = this._resolveWriteEngine();
    const nowIso = new Date().toISOString();
    const sysMsg = {
      id: makeId('msg'),
      senderType: 'system',
      senderId: '',
      senderName: 'Hệ thống',
      senderRole: 'system',
      text: `${staffName} đã tiếp nhận hỗ trợ cuộc trò chuyện.`,
      visibility: 'internal',
      clientRequestId: '',
      createdAt: nowIso
    };

    if (engine === 'mongo') {
      try {
        const claimed = await SupportConversation.findOneAndUpdate(
          {
            id: cleanId,
            status: { $ne: 'locked' },
            $or: [{ assignedStaffId: '' }, { assignedStaffId: null }, { assignedStaffId: { $exists: false } }]
          },
          {
            $set: {
              assignedStaffId: staffId,
              assignedStaffName: staffName,
              assignedStaffRole: staffRole,
              status: 'open',
              unreadByAdmin: 0,
              updatedAt: new Date()
            },
            $push: {
              messages: { ...sysMsg, createdAt: new Date(sysMsg.createdAt) }
            }
          },
          { returnDocument: 'after' }
        ).lean();

        if (claimed) {
          const saved = this._normalizeDoc(claimed);
          this._upsertLocalCache(saved, { moveToTop: false });
          this._saveLocalFile({ strict: false });
          return {
            conversation: this.serializeForAdmin(saved, { includeMessages: true }),
            alreadyOwned: false
          };
        }

        const existing = await SupportConversation.findOne({ id: cleanId }).lean();
        if (!existing) return null;

        if (existing.status === 'locked') {
          throw createHttpError(
            'Cuộc trò chuyện đang bị khóa hẳn. Vui lòng mở khóa trước khi tiếp nhận.',
            400,
            'CONVERSATION_LOCKED'
          );
        }

        if (String(existing.assignedStaffId || '') === staffId) {
          if (existing.status === 'pending') {
            const updatedSelf = await SupportConversation.findOneAndUpdate(
              { id: cleanId },
              { $set: { status: 'open', unreadByAdmin: 0, updatedAt: new Date() } },
              { returnDocument: 'after' }
            ).lean();
            const savedSelf = this._normalizeDoc(updatedSelf || existing);
            this._upsertLocalCache(savedSelf, { moveToTop: false });
            this._saveLocalFile({ strict: false });
            return {
              conversation: this.serializeForAdmin(savedSelf, { includeMessages: true }),
              alreadyOwned: true
            };
          }
          return {
            conversation: this.serializeForAdmin(this._normalizeDoc(existing), { includeMessages: true }),
            alreadyOwned: true
          };
        }

        throw createHttpError(
          `Hội thoại này đã được ${existing.assignedStaffName || 'nhân viên khác'} tiếp nhận phụ trách. Vui lòng dùng tính năng Chuyển giao nếu cần thay đổi người phụ trách.`,
          409,
          'ALREADY_ASSIGNED'
        );
      } catch (err) {
        if (err.statusCode) throw err;
        throw createHttpError('Không thể tiếp nhận cuộc trò chuyện do lỗi lưu trữ.', 503, 'PERSIST_FAILED');
      }
    }

    const conv = this.conversations.find(c => c.id === cleanId);
    if (!conv) return null;

    if (conv.status === 'locked') {
      throw createHttpError(
        'Cuộc trò chuyện đang bị khóa hẳn. Vui lòng mở khóa trước khi tiếp nhận.',
        400,
        'CONVERSATION_LOCKED'
      );
    }

    if (conv.assignedStaffId && conv.assignedStaffId !== staffId) {
      throw createHttpError(
        `Hội thoại này đã được ${conv.assignedStaffName || 'nhân viên khác'} tiếp nhận phụ trách. Vui lòng dùng tính năng Chuyển giao nếu cần thay đổi người phụ trách.`,
        409,
        'ALREADY_ASSIGNED'
      );
    }

    if (conv.assignedStaffId === staffId) {
      if (conv.status === 'pending' || (Number(conv.unreadByAdmin) || 0) > 0) {
        const snapshot = this._cloneLocalSnapshot();
        try {
          conv.status = 'open';
          conv.unreadByAdmin = 0;
          conv.updatedAt = nowIso;
          this._saveLocalFile({ strict: true });
        } catch (err) {
          this.conversations = snapshot;
          throw err;
        }
      }
      return {
        conversation: this.serializeForAdmin(conv, { includeMessages: true }),
        alreadyOwned: true
      };
    }

    const snapshot = this._cloneLocalSnapshot();
    try {
      conv.assignedStaffId = staffId;
      conv.assignedStaffName = staffName;
      conv.assignedStaffRole = staffRole;
      conv.status = 'open';
      conv.unreadByAdmin = 0;
      conv.updatedAt = nowIso;
      conv.messages.push(sysMsg);
      this._saveLocalFile({ strict: true });
      return {
        conversation: this.serializeForAdmin(conv, { includeMessages: true }),
        alreadyOwned: false
      };
    } catch (err) {
      this.conversations = snapshot;
      throw err;
    }
  }

  async transferStaff({ conversationId, staffUser, targetStaffId = '', action = 'transfer' }) {
    await this.ensureLoaded();
    const conv = await this._findRawConversationById(conversationId);
    if (!conv) return null;

    if (conv.status === 'locked') {
      throw createHttpError(
        'Cuộc trò chuyện đang bị khóa hẳn. Vui lòng mở khóa trước khi chuyển giao.',
        400,
        'CONVERSATION_LOCKED'
      );
    }

    const staffId = String(staffUser?.id || staffUser?._id || '').trim();
    const actor = String(staffUser?.name || 'CSKH ATELIER').trim();
    const isSup = isSupervisorStaff(staffUser);
    const hasOwner = Boolean(conv.assignedStaffId);

    if (hasOwner && conv.assignedStaffId !== staffId && !isSup) {
      throw createHttpError(
        'Chỉ người phụ trách chính hoặc Quản lý/Admin mới có quyền chuyển giao hoặc trả hội thoại về hàng chờ.',
        403,
        'FORBIDDEN_TRANSFER'
      );
    }
    if (!hasOwner && !isSup && (action === 'transfer' && String(targetStaffId || '').trim() !== staffId)) {
      throw createHttpError(
        'Chỉ Quản lý/Admin mới có quyền phân công cho nhân sự khác khi hội thoại chưa có người nhận.',
        403,
        'FORBIDDEN_TRANSFER'
      );
    }

    const cleanTargetId = String(targetStaffId || '').trim();
    const isRelease = action === 'release' || !cleanTargetId;
    const nowIso = new Date().toISOString();

    let nextAssignedId = '';
    let nextAssignedName = '';
    let nextAssignedRole = '';
    let nextStatus = conv.status;
    let sysText = '';

    if (isRelease) {
      if (!conv.assignedStaffId && conv.status === 'pending') {
        return this.serializeForAdmin(conv, { includeMessages: true });
      }
      nextStatus = conv.status === 'closed' ? 'closed' : 'pending';
      sysText = `${actor} đã trả hội thoại về hàng chờ CSKH chung.`;
    } else {
      const targetUser = dbStore.findUserByIdExact
        ? dbStore.findUserByIdExact(cleanTargetId)
        : dbStore.findUserById(cleanTargetId);

      const canHandleLivechat = Boolean(
        targetUser &&
          !targetUser.isDeleted &&
          targetUser.status !== 'locked' &&
          (targetUser.role === 'admin' || dbStore.hasPermission(targetUser.role, 'livechat'))
      );

      if (!canHandleLivechat) {
        throw createHttpError('Nhân sự nhận bàn giao không tồn tại hoặc không có quyền CSKH.', 400);
      }

      const resolvedTargetId = String(targetUser.id || targetUser._id || '');
      if (resolvedTargetId === conv.assignedStaffId) {
        return this.serializeForAdmin(conv, { includeMessages: true });
      }

      const prevName = conv.assignedStaffName || '';
      nextAssignedId = resolvedTargetId;
      nextAssignedName = String(targetUser.name || 'CSKH ATELIER');
      nextAssignedRole = String(targetUser.role || 'support');
      nextStatus = conv.status === 'closed' ? 'closed' : 'open';

      if (nextAssignedId === staffId && prevName) {
        sysText = `${actor} đã tiếp nhận chuyển giao hỗ trợ từ ${prevName}.`;
      } else if (prevName) {
        sysText = `${actor} đã chuyển giao hội thoại từ ${prevName} sang ${nextAssignedName}.`;
      } else {
        sysText = `${actor} đã phân công hội thoại cho ${nextAssignedName}.`;
      }
    }

    const sysMsg = {
      id: makeId('msg'),
      senderType: 'system',
      senderId: '',
      senderName: 'Hệ thống',
      senderRole: 'system',
      text: sysText,
      visibility: 'internal',
      clientRequestId: '',
      createdAt: nowIso
    };

    const engine = this._resolveWriteEngine();
    if (engine === 'mongo') {
      try {
        const updatedDoc = await SupportConversation.findOneAndUpdate(
          { id: conv.id, status: { $ne: 'locked' } },
          {
            $set: {
              assignedStaffId: nextAssignedId,
              assignedStaffName: nextAssignedName,
              assignedStaffRole: nextAssignedRole,
              status: nextStatus,
              unreadByAdmin: 0,
              updatedAt: new Date()
            },
            $push: {
              messages: { ...sysMsg, createdAt: new Date(sysMsg.createdAt) }
            }
          },
          { returnDocument: 'after' }
        ).lean();
        if (!updatedDoc) {
          throw createHttpError('Không thể cập nhật chuyển giao hội thoại.', 503, 'PERSIST_FAILED');
        }
        const saved = this._normalizeDoc(updatedDoc);
        this._upsertLocalCache(saved, { moveToTop: false });
        this._saveLocalFile({ strict: false });
        return this.serializeForAdmin(saved, { includeMessages: true });
      } catch (err) {
        if (err.statusCode) throw err;
        throw createHttpError('Không thể lưu thay đổi chuyển giao vào cơ sở dữ liệu.', 503, 'PERSIST_FAILED');
      }
    }

    const snapshot = this._cloneLocalSnapshot();
    try {
      conv.assignedStaffId = nextAssignedId;
      conv.assignedStaffName = nextAssignedName;
      conv.assignedStaffRole = nextAssignedRole;
      conv.status = nextStatus;
      conv.unreadByAdmin = 0;
      conv.updatedAt = nowIso;
      conv.messages.push(sysMsg);
      this._saveLocalFile({ strict: true });
      return this.serializeForAdmin(conv, { includeMessages: true });
    } catch (err) {
      this.conversations = snapshot;
      throw err;
    }
  }

  async sendStaffMessage({ conversationId, staffUser, text, clientRequestId = '' }) {
    await this.ensureLoaded();
    const cleanMsg = normalizeText(text, 1500);
    if (!cleanMsg) {
      throw createHttpError('Vui lòng nhập nội dung phản hồi.', 400);
    }

    const cleanId = String(conversationId || '').trim();
    const cleanReqId = normalizeText(clientRequestId, 80);
    const flightKey = cleanReqId ? `staff_msg:${cleanId}:${cleanReqId}` : '';

    return this._runWithInFlight(flightKey, async () => {
      const conv = await this._findRawConversationById(cleanId);
      if (!conv) return null;

      if (conv.status === 'locked') {
        throw createHttpError(
          'Cuộc trò chuyện đang bị khóa hẳn. Vui lòng bấm "Mở khóa" trước khi gửi phản hồi.',
          400,
          'CONVERSATION_LOCKED'
        );
      }

      if (cleanReqId && conv.messages.some(m => m.clientRequestId === cleanReqId)) {
        return this.serializeForAdmin(conv, { includeMessages: true });
      }

      const staffId = String(staffUser?.id || staffUser?._id || '').trim();
      const staffName = String(staffUser?.name || 'CSKH ATELIER').trim();
      const staffRole = String(staffUser?.role || 'support').trim();
      const isSup = isSupervisorStaff(staffUser);

      if (conv.assignedStaffId && conv.assignedStaffId !== staffId && !isSup) {
        throw createHttpError(
          `Hội thoại này đang do ${conv.assignedStaffName || 'nhân viên khác'} phụ trách chính. Bạn không thể trả lời xen ngang khi chưa được chuyển giao.`,
          403,
          'ASSIGNED_TO_OTHER'
        );
      }

      const engine = this._resolveWriteEngine();
      const nowIso = new Date().toISOString();
      const msgObj = {
        id: makeId('msg'),
        senderType: 'staff',
        senderId: staffId,
        senderName: staffName,
        senderRole: staffRole,
        text: cleanMsg,
        clientRequestId: cleanReqId,
        createdAt: nowIso
      };

      if (engine === 'mongo') {
        try {
          let updatedDoc = null;
          if (!conv.assignedStaffId) {
            // Atomic auto-claim only if still unassigned in MongoDB
            updatedDoc = await SupportConversation.findOneAndUpdate(
              {
                id: cleanId,
                status: { $ne: 'locked' },
                $or: [{ assignedStaffId: '' }, { assignedStaffId: null }, { assignedStaffId: { $exists: false } }]
              },
              {
                $set: {
                  assignedStaffId: staffId,
                  assignedStaffName: staffName,
                  assignedStaffRole: staffRole,
                  status: 'open',
                  unreadByAdmin: 0,
                  lastMessageText: cleanMsg.slice(0, 300),
                  lastMessageSender: 'staff',
                  lastMessageAt: new Date(nowIso),
                  updatedAt: new Date()
                },
                $inc: { unreadByCustomer: 1 },
                $push: {
                  messages: { ...msgObj, createdAt: new Date(msgObj.createdAt) }
                }
              },
              { returnDocument: 'after' }
            ).lean();

            if (!updatedDoc) {
              // Concurrent claim happened just before our update: re-check ownership
              const recheck = await SupportConversation.findOne({ id: cleanId }).lean();
              if (!recheck) return null;
              if (recheck.status === 'locked') {
                throw createHttpError(
                  'Cuộc trò chuyện đang bị khóa hẳn. Vui lòng bấm "Mở khóa" trước khi gửi phản hồi.',
                  400,
                  'CONVERSATION_LOCKED'
                );
              }
              if (recheck.assignedStaffId && recheck.assignedStaffId !== staffId && !isSup) {
                throw createHttpError(
                  `Hội thoại này vừa được ${recheck.assignedStaffName || 'nhân viên khác'} tiếp nhận phụ trách chính. Bạn không thể trả lời xen ngang.`,
                  403,
                  'ASSIGNED_TO_OTHER'
                );
              }
            }
          }

          if (!updatedDoc) {
            // Either already owned by self or co-supported by supervisor (preserving primary owner)
            updatedDoc = await SupportConversation.findOneAndUpdate(
              { id: cleanId, status: { $ne: 'locked' } },
              {
                $set: {
                  status: 'open',
                  unreadByAdmin: 0,
                  lastMessageText: cleanMsg.slice(0, 300),
                  lastMessageSender: 'staff',
                  lastMessageAt: new Date(nowIso),
                  updatedAt: new Date()
                },
                $inc: { unreadByCustomer: 1 },
                $push: {
                  messages: { ...msgObj, createdAt: new Date(msgObj.createdAt) }
                }
              },
              { returnDocument: 'after' }
            ).lean();
          }

          if (!updatedDoc) {
            throw createHttpError('Không thể gửi phản hồi vào cơ sở dữ liệu.', 503, 'PERSIST_FAILED');
          }

          const saved = this._normalizeDoc(updatedDoc);
          this._upsertLocalCache(saved, { moveToTop: true });
          this._saveLocalFile({ strict: false });
          return this.serializeForAdmin(saved, { includeMessages: true });
        } catch (err) {
          if (err.statusCode) throw err;
          throw createHttpError('Không thể lưu phản hồi vào cơ sở dữ liệu. Vui lòng thử lại.', 503, 'PERSIST_FAILED');
        }
      }

      const snapshot = this._cloneLocalSnapshot();
      try {
        if (!conv.assignedStaffId && staffUser) {
          conv.assignedStaffId = staffId;
          conv.assignedStaffName = staffName;
          conv.assignedStaffRole = staffRole;
        }
        conv.status = 'open';
        conv.messages.push(msgObj);
        conv.unreadByAdmin = 0;
        conv.unreadByCustomer = (Number(conv.unreadByCustomer) || 0) + 1;
        conv.lastMessageText = cleanMsg.slice(0, 300);
        conv.lastMessageSender = 'staff';
        conv.lastMessageAt = nowIso;
        conv.updatedAt = nowIso;
        this._upsertLocalCache(conv, { moveToTop: true });
        this._saveLocalFile({ strict: true });
        return this.serializeForAdmin(conv, { includeMessages: true });
      } catch (err) {
        this.conversations = snapshot;
        throw err;
      }
    });
  }

  async updateStatus({ conversationId, status, staffUser }) {
    await this.ensureLoaded();
    if (!['pending', 'open', 'closed', 'locked'].includes(status)) {
      throw createHttpError('Trạng thái hội thoại không hợp lệ.', 400);
    }
    const conv = await this._findRawConversationById(conversationId);
    if (!conv) return null;

    const isSup = isSupervisorStaff(staffUser);
    const staffId = String(staffUser?.id || staffUser?._id || '').trim();

    if (status === 'locked' || conv.status === 'locked') {
      if (!isSup) {
        throw createHttpError(
          'Chỉ Quản Trị Viên hoặc Quản Lý Cửa Hàng mới có quyền khóa hẳn hoặc mở khóa hội thoại.',
          403
        );
      }
    } else if (conv.assignedStaffId && conv.assignedStaffId !== staffId && !isSup) {
      throw createHttpError(
        `Chỉ người phụ trách chính (${conv.assignedStaffName || 'nhân viên khác'}) hoặc Quản lý/Admin mới có quyền đổi trạng thái hội thoại này.`,
        403,
        'ASSIGNED_TO_OTHER'
      );
    }

    const prevStatus = conv.status;
    if (prevStatus === status) {
      return this.serializeForAdmin(conv, { includeMessages: true });
    }

    const actor = staffUser && staffUser.name ? staffUser.name : 'Nhân viên CSKH';
    const nowIso = new Date().toISOString();
    let label = `Cuộc trò chuyện đã được mở lại bởi ${actor}.`;
    const setFields = {
      status,
      updatedAt: new Date(nowIso)
    };

    if (status === 'locked') {
      setFields.unreadByAdmin = 0;
      setFields.lockedAt = new Date(nowIso);
      setFields.lastMessageSender = 'system';
      setFields.lastMessageText = 'Cuộc trò chuyện đã bị khóa hẳn bởi Quản trị viên.';
      setFields.lastMessageAt = new Date(nowIso);
      label = `Cuộc trò chuyện đã bị khóa hẳn bởi ${actor}. Khách hàng không thể gửi thêm tin nhắn.`;
    } else if (prevStatus === 'locked') {
      setFields.lockedAt = null;
      label = `Cuộc trò chuyện đã được mở khóa bởi ${actor}.`;
    } else if (status === 'closed') {
      label = `Cuộc trò chuyện đã được đánh dấu hoàn tất bởi ${actor}.`;
    } else if (status === 'pending') {
      setFields.assignedStaffId = '';
      setFields.assignedStaffName = '';
      setFields.assignedStaffRole = '';
      label = `Cuộc trò chuyện đã được ${actor} đưa về hàng chờ CSKH.`;
    }

    const sysMsg = {
      id: makeId('msg'),
      senderType: 'system',
      senderId: '',
      senderName: 'Hệ thống',
      senderRole: 'system',
      text: label,
      visibility: status === 'pending' ? 'internal' : 'public',
      clientRequestId: '',
      createdAt: nowIso
    };

    const engine = this._resolveWriteEngine();
    if (engine === 'mongo') {
      try {
        const updatedDoc = await SupportConversation.findOneAndUpdate(
          { id: conv.id },
          {
            $set: setFields,
            $push: {
              messages: { ...sysMsg, createdAt: new Date(sysMsg.createdAt) }
            }
          },
          { returnDocument: 'after' }
        ).lean();
        if (!updatedDoc) {
          throw createHttpError('Không thể cập nhật trạng thái hội thoại.', 503, 'PERSIST_FAILED');
        }
        const saved = this._normalizeDoc(updatedDoc);
        this._upsertLocalCache(saved, { moveToTop: false });
        this._saveLocalFile({ strict: false });
        return this.serializeForAdmin(saved, { includeMessages: true });
      } catch (err) {
        if (err.statusCode) throw err;
        throw createHttpError('Không thể lưu trạng thái mới vào cơ sở dữ liệu.', 503, 'PERSIST_FAILED');
      }
    }

    const snapshot = this._cloneLocalSnapshot();
    try {
      conv.status = status;
      conv.updatedAt = nowIso;
      if (status === 'locked') {
        conv.unreadByAdmin = 0;
        conv.lockedAt = nowIso;
        conv.lastMessageSender = 'system';
        conv.lastMessageText = setFields.lastMessageText;
        conv.lastMessageAt = nowIso;
      } else if (prevStatus === 'locked') {
        conv.lockedAt = null;
      } else if (status === 'pending') {
        conv.assignedStaffId = '';
        conv.assignedStaffName = '';
        conv.assignedStaffRole = '';
      }
      conv.messages.push(sysMsg);
      this._saveLocalFile({ strict: true });
      return this.serializeForAdmin(conv, { includeMessages: true });
    } catch (err) {
      this.conversations = snapshot;
      throw err;
    }
  }

  async deleteConversation(conversationId) {
    await this.ensureLoaded();
    const id = String(conversationId || '').trim();
    const engine = this._resolveWriteEngine();

    if (engine === 'mongo') {
      let mongoRemoved = false;
      try {
        const res = await SupportConversation.deleteOne({ id });
        mongoRemoved = Boolean(res && res.deletedCount > 0);
      } catch (err) {
        throw createHttpError('Không thể xóa cuộc trò chuyện trên MongoDB. Vui lòng thử lại.', 503, 'PERSIST_FAILED');
      }
      const before = this.conversations.length;
      this.conversations = this.conversations.filter(c => c.id !== id);
      if (this.conversations.length < before) {
        this._saveLocalFile({ strict: false });
      }
      return mongoRemoved;
    }

    const before = this.conversations.length;
    const next = this.conversations.filter(c => c.id !== id);
    if (next.length === before) return false;

    const snapshot = this._cloneLocalSnapshot();
    try {
      this.conversations = next;
      this._saveLocalFile({ strict: true });
      return true;
    } catch (err) {
      this.conversations = snapshot;
      throw err;
    }
  }
}

const defaultStore = new SupportChatStore();
defaultStore.SupportChatStore = SupportChatStore;

module.exports = defaultStore;
