const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');
const ChatSetting = require('../models/ChatSetting');
const ChatLog = require('../models/ChatLog');
const paymentService = require('./paymentService');
const storePolicy = require('../utils/storePolicy');
const { isServerless } = require('../utils/runtimeEnv');

const CONFIG_FILE = path.join(__dirname, '../data/chat-config.json');
const MAX_MEMORY_LOGS = 100;
const MAX_MONGO_LOGS = 150;

function getVnDateKey(dateInput = new Date()) {
  const d = dateInput instanceof Date ? dateInput : new Date(dateInput);
  if (Number.isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(d);
}

const DEFAULT_CONFIG = {
  enabled: true,
  allowPersonalOrderLookup: true,
  botName: 'ATELIER Concierge',
  welcomeMessage:
    'Xin chào! Mình là Trợ lý ATELIER. Mình có thể tư vấn phụ kiện phù hợp, kiểm tra mã ưu đãi hoặc tra cứu đơn hàng & giỏ hàng của riêng tài khoản bạn.',
  storeKnowledge: [
    `Miễn phí vận chuyển toàn quốc cho đơn hàng từ 299.000đ tiền hàng (trước voucher); đơn dưới 299.000đ phí ship tiêu chuẩn 25.000đ.`,
    `${storePolicy.SHIPPING_ETA_SUMMARY}.`,
    `Chính sách đổi trả miễn phí tận nơi trong ${storePolicy.RETURN_WINDOW_DAYS} ngày nếu sản phẩm còn nguyên tem, hộp và chưa qua sử dụng.`,
    `Bảo hành chính hãng ${storePolicy.DEFAULT_WARRANTY_MONTHS} tháng 1 đổi 1 đối với lỗi sản xuất (hoặc theo thời hạn bảo hành ghi riêng trong thông số từng sản phẩm) và hỗ trợ làm mới tại showroom.`,
    `Hỗ trợ thanh toán COD khi nhận hàng, chuyển khoản VietQR (${paymentService.getVietQRConfig().bankName} Napas 247) và cổng thanh toán VNPAY / Thẻ ATM nội địa (tối thiểu 5.000đ, giữ đơn online 15 phút).`,
    `Hệ thống 4 showroom ATELIER tại TP.HCM (128 Nguyễn Trãi Q.1; Vạn Hạnh Mall Q.10) & Hà Nội (45 Tràng Tiền; Vincom Bà Triệu) — mở cửa 08:30 đến 22:30 hằng ngày.`,
    `CSKH: Hotline ${storePolicy.SUPPORT_HOTLINE} (${storePolicy.SUPPORT_HOTLINE_HOURS}), Email ${storePolicy.SUPPORT_EMAIL}, hoặc nhắn trực tiếp tại khung "Chat với Shop".`,
    'Khách đặt hàng không đăng nhập có thể tự tra cứu trạng thái bằng Mã đơn + SĐT tại trang Tra Cứu Đơn.'
  ].join('\n'),
  quickPrompts: [
    'Sản phẩm nào bán chạy nhất?',
    'Hiện có mã giảm giá nào?',
    'Kiểm tra đơn hàng của tôi',
    'Chính sách đổi trả & bảo hành'
  ],
  updatedAt: null,
  updatedBy: '',
  updatedByName: ''
};

function normalizeLegacyStoreKnowledge(rawText = '') {
  let text = String(rawText || '');
  let changed = false;
  const currentVietqrBank = paymentService.getVietQRConfig().bankName;

  const replacements = [
    [
      'Miễn phí vận chuyển toàn quốc cho đơn hàng từ 500.000đ; đơn dưới 500.000đ phí ship tiêu chuẩn 30.000đ.',
      'Miễn phí vận chuyển toàn quốc cho đơn hàng từ 299.000đ tiền hàng (trước voucher); đơn dưới 299.000đ phí ship tiêu chuẩn 25.000đ.'
    ],
    [
      'Bảo hành chính hãng 12 tháng đối với phụ kiện da bò Ý thủ công và trang sức Titan 316L chống gỉ.',
      'Bảo hành chính hãng 24 tháng 1 đổi 1 đối với lỗi sản xuất (hoặc theo thời hạn bảo hành ghi riêng trong thông số từng sản phẩm) và hỗ trợ làm mới tại showroom.'
    ],
    [
      'Showroom ATELIER Accessories: Quận 1, TP. Hồ Chí Minh — mở cửa 9:00 đến 21:30 tất cả các ngày trong tuần.',
      'Hệ thống 4 showroom ATELIER tại TP.HCM (128 Nguyễn Trãi Q.1; Vạn Hạnh Mall Q.10) & Hà Nội (45 Tràng Tiền; Vincom Bà Triệu) — mở cửa 08:30 đến 22:30 hằng ngày.'
    ],
    [
      'Hỗ trợ thanh toán COD khi nhận hàng, chuyển khoản VietQR 24/7 và cổng thanh toán VNPAY.',
      `Hỗ trợ thanh toán COD khi nhận hàng, chuyển khoản VietQR (${currentVietqrBank} Napas 247) và cổng thanh toán VNPAY / Thẻ ATM nội địa (tối thiểu 5.000đ, giữ đơn online 15 phút).`
    ],
    [
      'Khách đặt hàng không đăng nhập có thể tự tra cứu trạng thái bằng Mã đơn + SĐT tại trang /track-order.',
      'Khách đặt hàng không đăng nhập có thể tự tra cứu trạng thái bằng Mã đơn + SĐT tại trang Tra Cứu Đơn.'
    ]
  ];

  for (const [legacyLine, nextLine] of replacements) {
    if (text.includes(legacyLine)) {
      text = text.replace(legacyLine, nextLine);
      changed = true;
    }
  }

  if (currentVietqrBank !== 'Techcombank' && text.includes('chuyển khoản VietQR (Techcombank Napas 247)')) {
    text = text.replace('chuyển khoản VietQR (Techcombank Napas 247)', `chuyển khoản VietQR (${currentVietqrBank} Napas 247)`);
    changed = true;
  }

  return { text, changed };
}

function sanitizeConfigPatch(raw = {}, fallback = DEFAULT_CONFIG) {
  const cleanPrompts = Array.isArray(raw.quickPrompts)
    ? raw.quickPrompts
        .map(s => String(s || '').trim().slice(0, 80))
        .filter(Boolean)
        .slice(0, 6)
    : Array.isArray(fallback.quickPrompts)
      ? fallback.quickPrompts.slice(0, 6)
      : DEFAULT_CONFIG.quickPrompts.slice();

  return {
    enabled: raw.enabled !== undefined ? Boolean(raw.enabled) : Boolean(fallback.enabled),
    allowPersonalOrderLookup:
      raw.allowPersonalOrderLookup !== undefined
        ? Boolean(raw.allowPersonalOrderLookup)
        : Boolean(fallback.allowPersonalOrderLookup),
    botName:
      String(raw.botName !== undefined ? raw.botName : fallback.botName || DEFAULT_CONFIG.botName)
        .trim()
        .slice(0, 60) || DEFAULT_CONFIG.botName,
    welcomeMessage:
      String(
        raw.welcomeMessage !== undefined
          ? raw.welcomeMessage
          : fallback.welcomeMessage || DEFAULT_CONFIG.welcomeMessage
      )
        .trim()
        .slice(0, 500) || DEFAULT_CONFIG.welcomeMessage,
    storeKnowledge:
      String(
        raw.storeKnowledge !== undefined
          ? raw.storeKnowledge
          : fallback.storeKnowledge || DEFAULT_CONFIG.storeKnowledge
      )
        .trim()
        .slice(0, 4000) || DEFAULT_CONFIG.storeKnowledge,
    quickPrompts: cleanPrompts.length > 0 ? cleanPrompts : DEFAULT_CONFIG.quickPrompts.slice(),
    updatedAt: raw.updatedAt || fallback.updatedAt || null,
    updatedBy: String(raw.updatedBy !== undefined ? raw.updatedBy : fallback.updatedBy || ''),
    updatedByName: String(
      raw.updatedByName !== undefined ? raw.updatedByName : fallback.updatedByName || ''
    )
  };
}

class ChatConfigStore {
  constructor() {
    this.config = sanitizeConfigPatch(DEFAULT_CONFIG, DEFAULT_CONFIG);
    this.logs = [];
    this._mongoHydrated = false;
    this._loadPromise = null;
    this._loadLocalFile();
  }

  _loadLocalFile() {
    try {
      if (!fs.existsSync(CONFIG_FILE)) return;
      const raw = fs.readFileSync(CONFIG_FILE, 'utf8');
      if (!raw || !raw.trim()) return;
      const parsed = JSON.parse(raw);
      if (parsed && parsed.config) {
        this.config = sanitizeConfigPatch(parsed.config, DEFAULT_CONFIG);
        const migrated = normalizeLegacyStoreKnowledge(this.config.storeKnowledge);
        if (migrated.changed) {
          this.config.storeKnowledge = migrated.text;
          this._saveLocalFile();
        }
      }
      if (parsed && Array.isArray(parsed.logs)) {
        this.logs = parsed.logs.slice(0, MAX_MEMORY_LOGS);
      }
    } catch (err) {
      console.warn('[ChatConfigStore] Không thể đọc file cục bộ, dùng cấu hình mặc định:', err.message);
    }
  }

  _saveLocalFile() {
    if (isServerless) return;
    try {
      const dir = path.dirname(CONFIG_FILE);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      const payload = {
        config: this.config,
        logs: this.logs.slice(0, MAX_MEMORY_LOGS)
      };
      const tmpPath = `${CONFIG_FILE}.tmp`;
      fs.writeFileSync(tmpPath, JSON.stringify(payload, null, 2), 'utf8');
      fs.renameSync(tmpPath, CONFIG_FILE);
    } catch (err) {
      console.warn('[ChatConfigStore] Lỗi ghi file chat-config.json:', err.message);
    }
  }

  _isMongoReady() {
    return mongoose.connection && mongoose.connection.readyState === 1;
  }

  async ensureLoaded() {
    if (!this._isMongoReady()) {
      return;
    }
    if (this._mongoHydrated) {
      return;
    }
    if (this._loadPromise) {
      return this._loadPromise;
    }

    this._loadPromise = (async () => {
      try {
        const doc = await ChatSetting.findOne({ key: 'default' }).lean();
        if (doc) {
          const migratedKnowledge = normalizeLegacyStoreKnowledge(doc.storeKnowledge);
          this.config = sanitizeConfigPatch(
            {
              enabled: doc.enabled,
              allowPersonalOrderLookup: doc.allowPersonalOrderLookup,
              botName: doc.botName,
              welcomeMessage: doc.welcomeMessage,
              storeKnowledge: migratedKnowledge.text,
              quickPrompts: doc.quickPrompts,
              updatedAt: doc.updatedAt ? new Date(doc.updatedAt).toISOString() : null,
              updatedBy: doc.updatedBy || '',
              updatedByName: doc.updatedByName || ''
            },
            this.config
          );
          if (migratedKnowledge.changed) {
            await ChatSetting.updateOne(
              { key: 'default' },
              { $set: { storeKnowledge: this.config.storeKnowledge } }
            ).catch(() => {});
          }
        } else {
          await ChatSetting.findOneAndUpdate(
            { key: 'default' },
            {
              $setOnInsert: {
                key: 'default',
                enabled: this.config.enabled,
                allowPersonalOrderLookup: this.config.allowPersonalOrderLookup,
                botName: this.config.botName,
                welcomeMessage: this.config.welcomeMessage,
                storeKnowledge: this.config.storeKnowledge,
                quickPrompts: this.config.quickPrompts,
                updatedBy: this.config.updatedBy,
                updatedByName: this.config.updatedByName
              }
            },
            { upsert: true, new: true }
          );
        }

        const mongoLogs = await ChatLog.find({})
          .sort({ createdAt: -1 })
          .limit(MAX_MEMORY_LOGS)
          .lean();

        if (Array.isArray(mongoLogs)) {
          this.logs = mongoLogs.map(item => ({
            id: item.id,
            isAuthenticated: Boolean(item.isAuthenticated),
            userId: item.userId || '',
            userName: item.userName || 'Khách vãng lai',
            question: item.question || '',
            replyPreview: item.replyPreview || '',
            source: item.source === 'gemini' ? 'gemini' : 'fallback',
            model: item.model || 'local-fallback',
            recommendedCount: Number(item.recommendedCount) || 0,
            latencyMs: Number(item.latencyMs) || 0,
            createdAt: item.createdAt ? new Date(item.createdAt).toISOString() : new Date().toISOString()
          }));
        }

        this._saveLocalFile();
        this._mongoHydrated = true;
      } catch (err) {
        console.warn('[ChatConfigStore] Lỗi đồng bộ MongoDB (dùng cấu hình cục bộ):', err.message);
      } finally {
        this._loadPromise = null;
      }
    })();

    return this._loadPromise;
  }

  getConfig() {
    return {
      ...this.config,
      quickPrompts: Array.isArray(this.config.quickPrompts) ? this.config.quickPrompts.slice() : []
    };
  }

  getPublicConfig() {
    return {
      enabled: Boolean(this.config.enabled),
      allowPersonalOrderLookup: Boolean(this.config.allowPersonalOrderLookup),
      botName: this.config.botName,
      welcomeMessage: this.config.welcomeMessage,
      quickPrompts: Array.isArray(this.config.quickPrompts) ? this.config.quickPrompts.slice() : []
    };
  }

  async updateConfig(patch = {}, adminUser = null) {
    await this.ensureLoaded();
    const nextConfig = sanitizeConfigPatch(
      {
        ...patch,
        updatedAt: new Date().toISOString(),
        updatedBy: adminUser ? String(adminUser.id || '') : this.config.updatedBy,
        updatedByName: adminUser ? String(adminUser.name || 'Admin') : this.config.updatedByName
      },
      this.config
    );
    this.config = nextConfig;
    this._saveLocalFile();

    if (this._isMongoReady()) {
      try {
        await ChatSetting.findOneAndUpdate(
          { key: 'default' },
          {
            $set: {
              key: 'default',
              enabled: nextConfig.enabled,
              allowPersonalOrderLookup: nextConfig.allowPersonalOrderLookup,
              botName: nextConfig.botName,
              welcomeMessage: nextConfig.welcomeMessage,
              storeKnowledge: nextConfig.storeKnowledge,
              quickPrompts: nextConfig.quickPrompts,
              updatedBy: nextConfig.updatedBy,
              updatedByName: nextConfig.updatedByName
            }
          },
          { upsert: true, new: true }
        );
        this._mongoHydrated = true;
      } catch (err) {
        console.warn('[ChatConfigStore] Lỗi lưu ChatSetting vào MongoDB:', err.message);
      }
    }

    return this.getConfig();
  }

  maskSensitiveText(text = '', maxLength = 500) {
    let clean = String(text || '')
      .replace(/\r\n/g, '\n')
      .replace(/[ \t]+/g, ' ')
      .replace(/\s*\n\s*/g, '\n')
      .trim();
    if (!clean) return '';
    // Mask email addresses
    clean = clean.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[email-ẩn]');
    // Mask Vietnamese phone numbers (10-11 digits starting with 0 or +84, without touching prices)
    clean = clean.replace(/(?<!\d)(?:\+?84|0)(?:[\s.-]?\d){8,10}(?!\d)/g, '[sdt-ẩn]');
    // Mask long raw digit sequences (9-14 digits)
    clean = clean.replace(/\b\d{9,14}\b/g, '[so-ẩn]');
    const safeMax = Math.max(20, Number(maxLength) || 500);
    if (clean.length > safeMax) {
      const slice = clean.slice(0, safeMax - 3);
      const lastSpace = slice.lastIndexOf(' ');
      const cutAt = lastSpace > Math.floor((safeMax - 3) * 0.7) ? lastSpace : slice.length;
      clean = `${slice.slice(0, cutAt).trimEnd()}...`;
    }
    return clean;
  }

  async appendLog(entry = {}) {
    await this.ensureLoaded();
    const record = {
      id: entry.id || `chat_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      isAuthenticated: Boolean(entry.isAuthenticated),
      userId: entry.isAuthenticated && entry.userId ? String(entry.userId) : '',
      userName: entry.isAuthenticated && entry.userName ? String(entry.userName).slice(0, 80) : 'Khách vãng lai',
      question: this.maskSensitiveText(entry.question || '', 500),
      replyPreview: this.maskSensitiveText(entry.replyPreview || '', 2000),
      source: entry.source === 'gemini' ? 'gemini' : 'fallback',
      model: String(entry.model || 'local-fallback').slice(0, 80),
      recommendedCount: Number(entry.recommendedCount) || 0,
      latencyMs: Math.max(0, Math.round(Number(entry.latencyMs) || 0)),
      createdAt: entry.createdAt ? new Date(entry.createdAt).toISOString() : new Date().toISOString()
    };

    this.logs.unshift(record);
    if (this.logs.length > MAX_MEMORY_LOGS) {
      this.logs = this.logs.slice(0, MAX_MEMORY_LOGS);
    }
    this._saveLocalFile();

    if (this._isMongoReady()) {
      try {
        await ChatLog.create({
          ...record,
          createdAt: new Date(record.createdAt)
        });
        const totalMongo = await ChatLog.countDocuments();
        if (totalMongo > MAX_MONGO_LOGS) {
          const keep = await ChatLog.find({})
            .sort({ createdAt: -1 })
            .limit(MAX_MONGO_LOGS)
            .select('_id')
            .lean();
          const keepIds = keep.map(d => d._id);
          await ChatLog.deleteMany({ _id: { $nin: keepIds } });
        }
      } catch (err) {
        console.warn('[ChatConfigStore] Lỗi lưu ChatLog vào MongoDB:', err.message);
      }
    }

    return record;
  }

  getRecentLogs(limit = 50) {
    const safeLimit = Math.max(1, Math.min(100, Number(limit) || 50));
    return this.logs.slice(0, safeLimit);
  }

  async clearLogs() {
    this.logs = [];
    this._saveLocalFile();
    if (this._isMongoReady()) {
      try {
        await ChatLog.deleteMany({});
      } catch (err) {
        console.warn('[ChatConfigStore] Lỗi xóa ChatLog trên MongoDB:', err.message);
      }
    }
  }

  getStats(nowInput = new Date()) {
    const now = nowInput instanceof Date ? nowInput : new Date(nowInput);
    const todayKey = getVnDateKey(now);
    const totalChats = this.logs.length;
    let todayChats = 0;
    let authenticatedChats = 0;
    let guestChats = 0;
    let geminiChats = 0;
    let fallbackChats = 0;
    let latencySum = 0;

    for (const log of this.logs) {
      const logDayKey = getVnDateKey(log.createdAt);
      if (todayKey && logDayKey && logDayKey === todayKey) {
        todayChats++;
      }
      if (log.isAuthenticated) authenticatedChats++;
      else guestChats++;
      if (log.source === 'gemini') geminiChats++;
      else fallbackChats++;
      latencySum += Number(log.latencyMs) || 0;
    }

    const rawModel = String(process.env.GEMINI_MODEL || 'gemini-4-hydrogen').trim() || 'gemini-4-hydrogen';
    const activeModel = /gemini-(1\.5|2\.0|2\.5)/i.test(rawModel) ? 'gemini-4-hydrogen' : rawModel;

    return {
      totalChats,
      todayChats,
      authenticatedChats,
      guestChats,
      geminiChats,
      fallbackChats,
      avgLatencyMs: totalChats > 0 ? Math.round(latencySum / totalChats) : 0,
      hasGeminiKey: Boolean(String(process.env.GEMINI_API_KEY || '').trim()),
      activeModel
    };
  }
}

module.exports = new ChatConfigStore();

