const fs = require('fs');
const path = require('path');
const { createHash, randomUUID } = require('node:crypto');
const mongoose = require('mongoose');
const initialData = require('./seedData');

// Import all 7 Mongoose Models for direct MongoDB Atlas CRUD
const Category = require('../models/Category');
const Product = require('../models/Product');
const User = require('../models/User');
const Order = require('../models/Order');
const OrderItem = require('../models/OrderItem');
const Review = require('../models/Review');
const Blog = require('../models/Blog');
const Contact = require('../models/Contact');
const Subscriber = require('../models/Subscriber');
const Voucher = require('../models/Voucher');
const CheckoutRestriction = require('../models/CheckoutRestriction');
const Cart = require('../models/Cart');
const orderWorkflow = require('../utils/orderWorkflow');
const checkoutGuardService = require('./checkoutGuardService');
const pricingPolicy = require('../utils/pricingPolicy');
const sizeCatalog = require('../utils/sizeCatalog');
const inventoryLogStore = require('./inventoryLogStore');
const priceHistoryStore = require('./priceHistoryStore');
const { isServerless } = require('../utils/runtimeEnv');
const mongoWriteTracker = require('../utils/mongoWriteTracker');
const { isValidOrderCode, generateSecureOrderCode } = require('../utils/orderCodeHelper');

function getStockAlertStore() {
  return require('./stockAlertStore');
}

function getNotificationStore() {
  return require('./notificationStore');
}

const DATA_FILE = path.join(__dirname, '../data/store.json');

function removeVietnameseTones(str) {
  if (!str) return '';
  return String(str)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .trim();
}

const SUBSCRIBER_SOURCES = new Map([
  ['home', 'Trang chủ'],
  ['trang chu', 'Trang chủ'],
  ['blog', 'Tạp chí'],
  ['tap chi', 'Tạp chí'],
  ['tap chi blog', 'Tạp chí'],
  ['chi tiet bai viet', 'Tạp chí'],
  ['footer', 'Chân trang'],
  ['chan trang', 'Chân trang'],
  ['chan trang footer', 'Chân trang']
]);

function normalizeSubscriberSource(source) {
  return SUBSCRIBER_SOURCES.get(removeVietnameseTones(source)) || 'Website (Chung)';
}

function normalizeSubscriberRecord(record) {
  return {
    ...record,
    id: String(record.id || record._id),
    _id: record._id ? String(record._id) : undefined,
    source: normalizeSubscriberSource(record.source)
  };
}

function toMongoQuery(id) {
  if (!id) return { _id: null };
  const strId = String(id).trim();
  const queries = [{ id: strId }, { slug: strId }];
  if (mongoose.Types.ObjectId.isValid(strId) && String(new mongoose.Types.ObjectId(strId)) === strId) {
    queries.push({ _id: new mongoose.Types.ObjectId(strId) });
  }
  return { $or: queries };
}

function toUserMongoQuery(userOrId) {
  if (!userOrId) return { _id: null };
  if (typeof userOrId === 'object') {
    const queries = [];
    if (userOrId.id) queries.push({ id: String(userOrId.id).trim() });
    if (userOrId._id && mongoose.Types.ObjectId.isValid(userOrId._id)) {
      queries.push({ _id: new mongoose.Types.ObjectId(userOrId._id) });
    }
    if (userOrId.email) queries.push({ email: String(userOrId.email).toLowerCase().trim() });
    if (userOrId.googleId) queries.push({ googleId: String(userOrId.googleId).trim() });
    return queries.length ? { $or: queries } : { _id: null };
  }
  const strId = String(userOrId).trim();
  const queries = [{ id: strId }];
  if (strId.includes('@')) queries.push({ email: strId.toLowerCase() });
  if (mongoose.Types.ObjectId.isValid(strId) && String(new mongoose.Types.ObjectId(strId)) === strId) {
    queries.push({ _id: new mongoose.Types.ObjectId(strId) });
  }
  return { $or: queries };
}

function toProductMongoQuery(prodOrId) {
  if (!prodOrId) return { _id: null };
  if (typeof prodOrId === 'object') {
    const queries = [];
    if (prodOrId.id) queries.push({ id: String(prodOrId.id).trim() });
    if (prodOrId._id && mongoose.Types.ObjectId.isValid(String(prodOrId._id))) {
      queries.push({ _id: new mongoose.Types.ObjectId(String(prodOrId._id)) });
    }
    if (prodOrId.slug) queries.push({ slug: String(prodOrId.slug).trim().toLowerCase() });
    return queries.length ? { $or: queries } : { _id: null };
  }
  const strId = String(prodOrId).trim();
  const queries = [{ id: strId }, { slug: strId.toLowerCase() }];
  if (mongoose.Types.ObjectId.isValid(strId) && String(new mongoose.Types.ObjectId(strId)) === strId) {
    queries.push({ _id: new mongoose.Types.ObjectId(strId) });
  }
  return { $or: queries };
}

const SYSTEM_MODULES = [
  { id: 'dashboard', name: 'Bảng Điều Khiển', description: 'Xem tổng quan doanh thu, KPI và biểu đồ tăng trưởng', icon: 'layout-dashboard', url: '/admin' },
  { id: 'products', name: 'Quản Lý Sản Phẩm', description: 'Xem kho hàng, kiểm soát giá và quản lý phụ kiện', icon: 'package', url: '/admin/products' },
  { id: 'categories', name: 'Quản Lý Danh Mục', description: 'Tạo mới, chỉnh sửa danh mục phụ kiện thời trang', icon: 'folder-tree', url: '/admin/categories' },
  { id: 'orders', name: 'Quản Lý Đơn Hàng', description: 'Xử lý, duyệt đơn hàng và cập nhật vận chuyển', icon: 'shopping-cart', url: '/admin/orders' },
  { id: 'vouchers', name: 'Quản Lý Voucher & Khuyến Mãi', description: 'Tạo mã giảm giá, cấu hình điều kiện áp dụng, giới hạn lượt dùng và thời hạn', icon: 'ticket', url: '/admin/vouchers' },
  { id: 'reviews', name: 'Quản Lý Đánh Giá', description: 'Kiểm duyệt đánh giá, phản hồi nhận xét của khách', icon: 'message-square', url: '/admin/reviews' },
  { id: 'blogs', name: 'Quản Lý Bài Viết', description: 'Biên tập bài viết phong cách, lookbook và tin tức', icon: 'newspaper', url: '/admin/blogs' },
  { id: 'contacts', name: 'Hộp Thư & Bản Tin VIP', description: 'Tiếp nhận thư liên hệ, gửi email phản hồi và quản lý danh sách email VIP nhận bản tin', icon: 'mail', url: '/admin/contacts' },
  { id: 'livechat', name: 'Chat Trực Tuyến (CSKH)', description: 'Nhắn tin trực tiếp 2 chiều với khách hàng & khách vãng lai, tiếp nhận phiên hỗ trợ và xử lý hội thoại', icon: 'messages-square', url: '/admin/live-chat' },
  { id: 'roles', name: 'Nhân Sự & Phân Quyền', description: 'Quản lý đội ngũ nhân viên cửa hàng, bổ nhiệm chức vụ và thiết lập ma trận phân quyền', icon: 'shield-check', url: '/admin/roles', adminOnly: true },
  { id: 'users', name: 'Quản Lý Khách Hàng', description: 'Quản lý hồ sơ khách hàng, cấp bậc hội viên và lịch sử chi tiêu', icon: 'users', url: '/admin/users' }
];

const DEFAULT_ROLES = [
  {
    id: 'admin',
    name: 'Quản Trị Viên (Super Admin)',
    description: 'Cấp bậc quản trị cao nhất, nắm giữ toàn quyền quyết định mọi phân hệ, bảo mật, tài chính và phân quyền nhân sự.',
    badgeColor: '#D97706',
    isSystem: true,
    permissions: ['dashboard', 'products', 'categories', 'orders', 'vouchers', 'reviews', 'blogs', 'contacts', 'livechat', 'roles', 'users']
  },
  {
    id: 'manager',
    name: 'Quản Lý Cửa Hàng (Store Manager)',
    description: 'Chịu trách nhiệm vận hành cửa hàng, quản lý kho hàng, danh mục phụ kiện, duyệt đơn hàng, voucher khuyến mãi và biên tập bài viết xu hướng.',
    badgeColor: '#4338CA',
    isSystem: true,
    permissions: ['dashboard', 'products', 'categories', 'orders', 'vouchers', 'reviews', 'blogs', 'contacts', 'livechat']
  },
  {
    id: 'support',
    name: 'Chăm Sóc Khách Hàng (Customer Support)',
    description: 'Tiếp nhận yêu cầu tư vấn, xử lý tiến độ giao nhận đơn hàng, hỗ trợ giải quyết thắc mắc và kiểm duyệt đánh giá sản phẩm.',
    badgeColor: '#059669',
    isSystem: true,
    permissions: ['products', 'orders', 'reviews', 'contacts', 'livechat']
  },
  {
    id: 'user',
    name: 'Khách Hàng (Customer)',
    description: 'Tài khoản người tiêu dùng mua sắm trên website: tìm kiếm, đặt mua phụ kiện, quản lý hồ sơ và nhận ưu đãi thành viên.',
    badgeColor: '#2563EB',
    isSystem: true,
    permissions: []
  }
];

// Unified Repository & Dual-mode Active Datastore
class DBStore {
  constructor() {
    this.data = {
      categories: [...initialData.categories],
      products: [...initialData.products],
      users: [...initialData.users],
      orders: [...initialData.orders],
      reviews: [...initialData.reviews],
      blogs: [...(initialData.blogs || [])],
      stores: [...(initialData.stores || [])],
      vouchers: [...(initialData.vouchers || [])],
      contacts: [],
      subscribers: [],
      checkoutRestrictions: [],
      carts: [],
      livechatRoleMigrated: true,
      roles: JSON.parse(JSON.stringify(DEFAULT_ROLES))
    };
    this.models = {
      Category,
      Product,
      User,
      Order,
      OrderItem,
      Review,
      Blog,
      Contact,
      Subscriber,
      Voucher,
      CheckoutRestriction,
      Cart
    };
    this._orderMongoQueue = new Map();
    this.mongoReadyPromise = Promise.resolve(false);
    this._lastSyncedVersion = -1;
    this._refreshPromise = null;
    this._versionCheckPromise = null;
    if (!isServerless) {
      this.loadFromFile();
    }
  }

  isMongoConnected() {
    return mongoose.connection && mongoose.connection.readyState === 1;
  }

  async waitForMongoReady(timeoutMs = 5000) {
    if (this.isMongoConnected()) return true;
    if (!this.mongoReadyPromise) return false;
    try {
      await Promise.race([
        this.mongoReadyPromise.catch(() => false),
        new Promise(resolve => setTimeout(resolve, timeoutMs))
      ]);
    } catch {
      return false;
    }
    return this.isMongoConnected();
  }

  loadFromFile() {
    try {
      if (fs.existsSync(DATA_FILE)) {
        const raw = fs.readFileSync(DATA_FILE, 'utf-8');
        const parsed = JSON.parse(raw);
        
        let loadedUsers = (parsed.users && parsed.users.length ? parsed.users : [...initialData.users]);
        // Auto-merge demo manager and support if not yet present in existing store.json
        initialData.users.forEach(initU => {
          if (!loadedUsers.find(u => u.email && u.email.toLowerCase() === initU.email.toLowerCase())) {
            loadedUsers.push(initU);
          }
        });

        const needsVoucherRoleMigration = !Array.isArray(parsed.vouchers);
        const needsLivechatRoleMigration = !parsed.livechatRoleMigrated;

        let loadedRoles = Array.isArray(parsed.roles) && parsed.roles.length ? parsed.roles : JSON.parse(JSON.stringify(DEFAULT_ROLES));
        DEFAULT_ROLES.forEach(defRole => {
          const found = loadedRoles.find(r => r.id === defRole.id);
          if (!found) {
            loadedRoles.push(JSON.parse(JSON.stringify(defRole)));
          } else {
            found.name = defRole.name;
            found.description = found.description || defRole.description;
            found.badgeColor = found.badgeColor || defRole.badgeColor;
            found.isSystem = defRole.isSystem;
            if (defRole.id === 'admin') {
              found.permissions = SYSTEM_MODULES.map(m => m.id);
            } else {
              if (!Array.isArray(found.permissions)) found.permissions = [];
              if (defRole.id === 'manager' && needsVoucherRoleMigration && !found.permissions.includes('vouchers')) {
                found.permissions.push('vouchers');
              }
              if ((defRole.id === 'manager' || defRole.id === 'support') && needsLivechatRoleMigration && !found.permissions.includes('livechat')) {
                found.permissions.push('livechat');
              }
            }
          }
        });

        let loadedVouchers = Array.isArray(parsed.vouchers) ? parsed.vouchers : [...(initialData.vouchers || [])];
        if (initialData.vouchers && initialData.vouchers.length > 0 && needsVoucherRoleMigration) {
          initialData.vouchers.forEach(initV => {
            if (!loadedVouchers.find(v => v.code && v.code.toUpperCase() === initV.code.toUpperCase())) {
              loadedVouchers.push({ ...initV });
            }
          });
        }

        this.data = {
          ...parsed,
          roles: loadedRoles,
          livechatRoleMigrated: true,
          users: loadedUsers.map(u => ({
            status: u.status || 'active',
            authProvider: u.authProvider || 'local',
            googleId: u.googleId || '',
            createdAt: u.createdAt || new Date(),
            ...u
          })),
          blogs: parsed.blogs && parsed.blogs.length ? parsed.blogs : [...(initialData.blogs || [])],
          stores: parsed.stores && parsed.stores.length ? parsed.stores : [...(initialData.stores || [])],
          vouchers: loadedVouchers,
          contacts: Array.isArray(parsed.contacts) ? parsed.contacts : [],
          subscribers: Array.isArray(parsed.subscribers) ? parsed.subscribers : [],
          checkoutRestrictions: Array.isArray(parsed.checkoutRestrictions) ? parsed.checkoutRestrictions : [],
          carts: Array.isArray(parsed.carts) ? parsed.carts : []
        };
      } else {
        this.saveToFile();
      }
    } catch (e) {
      console.warn('[DBStore] Error reading file, using initial data:', e.message);
      this.saveToFile();
    }
  }

  saveToFile({ atomic = false } = {}) {
    if (isServerless) return false;
    const target = atomic ? `${DATA_FILE}.${process.pid}.tmp` : DATA_FILE;
    try {
      fs.writeFileSync(target, JSON.stringify(this.data, null, 2), 'utf-8');
      if (atomic) fs.renameSync(target, DATA_FILE);
      return true;
    } catch (e) {
      if (atomic) {
        try { fs.rmSync(target, { force: true }); } catch {}
      }
      console.error('[DBStore] Error writing data file:', e.message);
      return false;
    }
  }

  // --- TWO-WAY MONGODB SYNC & POPULATION ---
  async syncWithMongoDB() {
    if (!this.isMongoConnected()) {
      console.warn('[MongoDB Sync] MongoDB chưa kết nối, sử dụng bộ nhớ cục bộ.');
      return false;
    }

    try {
      if (isServerless) {
        await this.reloadFromMongoDB();
        this._lastSyncedVersion = await this._readSyncVersionFromMongo();
        if (this.data.products.length > 0 && this.data.users.length > 0) {
          console.log(`[MongoDB Sync] ⚡ Serverless fast-load hoàn tất (syncVersion=${this._lastSyncedVersion}).`);
          return true;
        }
      }

      console.log('[MongoDB Sync] 🔄 Đang khởi tạo đồng bộ hai chiều với MongoDB Atlas...');

      // 1. Đồng bộ Categories
      const mongoCats = await Category.find({}).lean();
      for (const cat of this.data.categories) {
        const exists = mongoCats.find(c => c.slug === cat.slug || c.id === cat.id || c.name === cat.name);
        if (!exists) {
          try {
            await Category.create({
              id: cat.id,
              name: cat.name,
              slug: cat.slug,
              description: cat.description || '',
              image: cat.image || '',
              icon: cat.icon || 'tag',
              itemCount: cat.itemCount || 0,
              order: Number(cat.order) || 1,
              isHidden: !!cat.isHidden
            });
          } catch (e) {
            // ignore duplicate
          }
        } else if (!exists.id && cat.id) {
          await Category.updateOne({ _id: exists._id }, { $set: { id: cat.id } });
        }
      }

      // 2. Đồng bộ Users
      const mongoUsers = await User.find({}).lean();
      for (const u of this.data.users) {
        const exists = mongoUsers.find(mu =>
          (u.id && mu.id === u.id) ||
          (u.googleId && mu.googleId && mu.googleId === u.googleId) ||
          (u.email && mu.email && mu.email.toLowerCase() === u.email.toLowerCase())
        );
        if (!exists) {
          try {
            const isGoogle = u.authProvider === 'google' || Boolean(u.googleId);
            const createPayload = {
              id: u.id,
              name: u.name,
              email: String(u.email || '').toLowerCase().trim(),
              role: u.role || 'user',
              status: u.status || 'active',
              authProvider: u.authProvider || (isGoogle ? 'google' : 'local'),
              googleId: u.googleId || '',
              emailVerified: Boolean(u.emailVerified || isGoogle),
              phone: u.phone || '',
              address: u.address || '',
              avatar: u.avatar || '',
              isDeleted: Boolean(u.isDeleted),
              deletedAt: u.deletedAt || null,
              lastLogin: u.lastLogin || null,
              createdAt: u.createdAt || new Date()
            };
            if (u.password || !isGoogle) {
              createPayload.password = u.password;
            }
            await User.create(createPayload);
          } catch (err) {
            if (err && err.code !== 11000) {
              console.warn('[MongoDB Sync] Bỏ qua user:', u.email, err.message);
            }
          }
        } else {
          const updateSet = {};
          if (!exists.id && u.id) updateSet.id = u.id;
          if (exists.email.toLowerCase() !== String(u.email || '').toLowerCase().trim()) {
            updateSet.email = String(u.email || '').toLowerCase().trim();
          }
          if (!exists.googleId && u.googleId) updateSet.googleId = u.googleId;
          if (!exists.password && u.googleId && exists.authProvider !== 'google') updateSet.authProvider = 'google';
          if (!exists.emailVerified && (u.emailVerified || u.googleId)) updateSet.emailVerified = true;
          if (!exists.phone && u.phone) updateSet.phone = u.phone;
          if (!exists.address && u.address) updateSet.address = u.address;
          if (Object.keys(updateSet).length > 0) {
            await User.updateOne({ _id: exists._id }, { $set: updateSet });
          }
        }
      }

      // Lấy danh mục MongoDB để map liên kết
      const freshCats = await Category.find({}).lean();
      const catMap = {};
      freshCats.forEach(c => {
        catMap[c.id] = c._id;
        catMap[c.slug] = c._id;
      });

      // 3. Đồng bộ Products
      const mongoProducts = await Product.find({}).lean();
      for (const p of this.data.products) {
        const exists = mongoProducts.find(mp => mp.slug === p.slug || mp.id === p.id);
        if (!exists) {
          try {
            await Product.create({
              id: p.id,
              name: p.name,
              slug: p.slug,
              category: catMap[p.category] || catMap[p.categorySlug] || (freshCats[0] ? freshCats[0]._id : null) || p.category,
              categorySlug: p.categorySlug || '',
              categoryName: p.categoryName || '',
              price: Number(p.price) || 0,
              originalPrice: Number(p.originalPrice || p.price) || 0,
              discount: Number(p.discount) || 0,
              stock: Number(p.stock) || 0,
              hasVariants: !!p.hasVariants,
              variants: p.variants || [],
              hasSizes: !!p.hasSizes,
              sizeType: p.sizeType || 'custom',
              sizeLabel: p.sizeLabel || 'Kích thước / Size',
              sizeGuide: p.sizeGuide || '',
              sizes: p.sizes || [],
              colors: p.colors || [],
              images: p.images || [],
              description: p.description || '',
              highlights: p.highlights || [],
              specs: p.specs || {},
              rating: p.rating || 5.0,
              reviewsCount: p.reviewsCount || 0,
              soldCount: p.soldCount || 0,
              isFeatured: !!p.isFeatured,
              isSale: !!p.isSale,
              isHidden: !!p.isHidden
            });
          } catch (err) {
            console.warn('[MongoDB Sync] Bỏ qua sản phẩm:', p.name, err.message);
          }
        } else if ((!exists.id || String(exists.id) === String(exists._id)) && p.id && p.id !== String(exists._id)) {
          await Product.updateOne({ _id: exists._id }, { $set: { id: p.id } });
        }
      }

      // 4. Đồng bộ Orders & OrderItems
      const mongoOrders = await Order.find({}).lean();
      for (const o of this.data.orders) {
        const exists = mongoOrders.find(mo => mo.orderCode === o.orderCode || mo.id === o.id);
        if (!exists) {
          try {
            const createdOrder = await Order.create({
              id: o.id,
              orderCode: o.orderCode,
              user: o.userId || null,
              userId: o.userId || null,
              customerName: o.customerName,
              customerPhone: o.customerPhone,
              customerEmail: o.customerEmail || '',
              shippingAddress: o.shippingAddress,
              paymentMethod: o.paymentMethod || 'cod',
              paymentStatus: o.paymentStatus || 'unpaid',
              paymentSubMethod: o.paymentSubMethod || '',
              paymentGateway: o.paymentGateway || '',
              paymentTransactionNo: o.paymentTransactionNo || '',
              paymentBankCode: o.paymentBankCode || '',
              transferDeclaredAt: o.transferDeclaredAt || null,
              paidAt: o.paidAt || null,
              completedAt: o.completedAt || null,
              refundStatus: o.refundStatus || 'none',
              refundedAmount: Number(o.refundedAmount) || 0,
              lastRefundAt: o.lastRefundAt || null,
              lastRefundRef: o.lastRefundRef || '',
              lastRefundChannel: o.lastRefundChannel || '',
              paymentExpiresAt: o.paymentExpiresAt || null,
              paymentErrorMessage: o.paymentErrorMessage || '',
              idempotencyKey: o.idempotencyKey || '',
              paymentAttempts: Array.isArray(o.paymentAttempts) ? o.paymentAttempts : [],
              paymentReviewFlag: o.paymentReviewFlag || '',
              paymentReviewNote: o.paymentReviewNote || '',
              inventoryReleased: Boolean(o.inventoryReleased),
              cancelledAt: o.cancelledAt || null,
              cancelledBy: o.cancelledBy || '',
              cancelledByName: o.cancelledByName || '',
              cancelReason: o.cancelReason || '',
              expiredAt: o.expiredAt || null,
              reconcileReason: o.reconcileReason || '',
              clientIp: o.clientIp || '',
              orderStatus: o.orderStatus || 'pending',
              totalAmount: Number(o.totalAmount) || 0,
              subtotal: Number(o.subtotal || o.totalAmount) || 0,
              shippingFee: Number(o.shippingFee) || 0,
              discountAmount: Number(o.discountAmount) || 0,
              voucherCode: o.voucherCode || '',
              membershipTierLevel: o.membershipTierLevel || '',
              membershipTierName: o.membershipTierName || '',
              memberDiscountPercent: Number(o.memberDiscountPercent) || 0,
              memberDiscountAmount: Number(o.memberDiscountAmount) || 0,
              note: o.note || '',
              items: o.items || [],
              createdAt: o.createdAt || new Date()
            });

            if (o.items && Array.isArray(o.items)) {
              for (const it of o.items) {
                await OrderItem.create({
                  order: createdOrder._id,
                  orderId: o.id || createdOrder._id.toString(),
                  orderCode: o.orderCode,
                  product: it.productId,
                  productId: it.productId,
                  productName: it.productName,
                  price: Number(it.price) || 0,
                  quantity: Number(it.quantity) || 1,
                  color: it.color || 'Tiêu chuẩn',
                  image: it.image || ''
                });
              }
            }
          } catch (err) {
            console.warn('[MongoDB Sync] Bỏ qua đơn hàng:', o.orderCode, err.message);
          }
        }
      }

      // 5. Đồng bộ Reviews
      const mongoReviews = await Review.find({}).lean();
      for (const r of this.data.reviews) {
        const exists = mongoReviews.find(mr => mr.comment === r.comment && mr.userName === r.userName);
        if (!exists) {
          try {
            await Review.create({
              id: r.id,
              product: r.productId,
              productId: r.productId,
              user: r.userId || null,
              userId: r.userId || null,
              userName: r.userName,
              userAvatar: r.userAvatar || '',
              rating: Number(r.rating) || 5,
              comment: r.comment,
              isVerified: this.withReviewPurchaseVerification(r).isVerified,
              createdAt: r.createdAt || new Date()
            });
          } catch (err) {
            // ignore
          }
        }
      }

      // 6. Đồng bộ Blogs / Tạp Chí Thời Trang
      const mongoBlogs = await Blog.find({}).lean();
      for (const b of this.data.blogs) {
        const exists = mongoBlogs.find(mb => mb.slug === b.slug || mb.id === b.id);
        if (!exists) {
          try {
            await Blog.create({
              id: b.id,
              title: b.title,
              slug: b.slug,
              summary: b.summary || '',
              content: b.content || '',
              category: b.category || 'Phong Cách & Phối Đồ',
              author: b.author || 'Atelier Editorial Team',
              authorAvatar: b.authorAvatar || 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&w=150&q=80',
              coverImage: b.coverImage || 'https://images.unsplash.com/photo-1548036328-c9fa89d128fa?auto=format&fit=crop&w=1200&q=80',
              readTime: b.readTime || '4 phút đọc',
              views: Number(b.views) || 0,
              tags: b.tags || [],
              isFeatured: !!b.isFeatured,
              isHidden: !!b.isHidden,
              createdAt: b.createdAt || new Date()
            });
          } catch (err) {
            console.warn('[MongoDB Sync] Bỏ qua bài viết:', b.title, err.message);
          }
        } else if (!exists.id && b.id) {
          await Blog.updateOne({ _id: exists._id }, { $set: { id: b.id } });
        }
      }

      // 7. Đồng bộ Vouchers & Khuyến Mãi
      const mongoVouchers = await Voucher.find({}).lean();
      for (const v of (this.data.vouchers || [])) {
        const cleanCode = String(v.code || '').trim().toUpperCase();
        if (!cleanCode) continue;
        const exists = mongoVouchers.find(mv => mv.code === cleanCode || mv.id === v.id);
        if (!exists) {
          try {
            await Voucher.create({
              id: v.id,
              code: cleanCode,
              name: v.name || cleanCode,
              description: v.description || '',
              type: v.type || 'fixed',
              value: Number(v.value) || 0,
              maxDiscount: Number(v.maxDiscount) || 0,
              minOrderValue: Number(v.minOrderValue) || 0,
              usageLimit: Number(v.usageLimit) || 0,
              usedCount: Number(v.usedCount) || 0,
              perUserLimit: (v.perUserLimit !== undefined && v.perUserLimit !== null) ? Number(v.perUserLimit) : 1,
              targetAudience: v.targetAudience || 'all',
              minTier: ['none', 'silver', 'gold', 'vip'].includes(v.minTier) ? v.minTier : 'none',
              startDate: v.startDate || new Date(),
              endDate: v.endDate || null,
              isActive: v.isActive !== false,
              isDeleted: !!v.isDeleted,
              deletedAt: v.deletedAt || null,
              createdAt: v.createdAt || new Date()
            });
          } catch (err) {
            console.warn('[MongoDB Sync] Bỏ qua voucher:', cleanCode, err.message);
          }
        } else if (!exists.id && v.id) {
          await Voucher.updateOne({ _id: exists._id }, { $set: { id: v.id } });
        }
      }

      // 8. Đồng bộ CheckoutRestrictions (khóa / miễn trừ chống spam đặt hàng)
      const mongoRestrictions = await CheckoutRestriction.find({}).lean();
      for (const r of (this.data.checkoutRestrictions || [])) {
        if (!r || !r.id) continue;
        const exists = mongoRestrictions.find(mr => mr.id === r.id);
        if (!exists) {
          try {
            await CheckoutRestriction.create({
              id: r.id,
              action: r.action || 'lock',
              targetType: r.targetType,
              targetValue: r.targetValue,
              displayName: r.displayName || '',
              mode: r.mode || '24h',
              expiresAt: r.expiresAt ? new Date(r.expiresAt) : null,
              reason: r.reason || '',
              active: r.active !== false,
              createdBy: r.createdBy || '',
              createdByName: r.createdByName || '',
              unlockedAt: r.unlockedAt ? new Date(r.unlockedAt) : null,
              unlockedBy: r.unlockedBy || ''
            });
          } catch (err) {
            console.warn('[MongoDB Sync] Bỏ qua checkoutRestriction:', r.id, err.message);
          }
        }
      }

      // 9. Đồng bộ Carts (giỏ hàng riêng theo từng userId)
      const mongoCarts = await Cart.find({}).lean();
      for (const c of (this.data.carts || [])) {
        if (!c || !c.userId) continue;
        const exists = mongoCarts.find(mc => String(mc.userId) === String(c.userId));
        if (!exists) {
          try {
            await Cart.create({
              userId: String(c.userId),
              user: mongoose.Types.ObjectId.isValid(c.user) ? c.user : null,
              items: Array.isArray(c.items) ? c.items : []
            });
          } catch (err) {
            console.warn('[MongoDB Sync] Bỏ qua cart:', c.userId, err.message);
          }
        }
      }

      // Tải lại toàn bộ dữ liệu mới nhất từ MongoDB Atlas vào bộ nhớ
      await this.reloadFromMongoDB();
      // Gắn lại đơn hàng khách/mồ côi khớp email và bổ sung SĐT/địa chỉ còn thiếu cho khách
      await this.reconcileAllOrphanedOrders();
      console.log('[MongoDB Sync] ✅ Hoàn tất đồng bộ dữ liệu vào MongoDB Atlas thành công!');
      return true;
    } catch (error) {
      console.error('[MongoDB Sync Error]:', error.message);
      return false;
    }
  }

  async reloadFromMongoDB() {
    if (!this.isMongoConnected()) return;
    try {
      const [categories, products, users, orders, reviews, orderItems, blogs, contacts, subscribers, vouchers, checkoutRestrictions, carts] = await Promise.all([
        Category.find({}).lean(),
        Product.find({}).sort({ createdAt: -1 }).lean(),
        User.find({}).lean(),
        Order.find({}).lean(),
        Review.find({}).lean(),
        OrderItem.find({}).lean(),
        Blog.find({}).sort({ createdAt: -1 }).lean(),
        Contact.find({}).sort({ createdAt: -1 }).lean(),
        Subscriber.find({}).sort({ createdAt: -1 }).lean(),
        Voucher.find({}).sort({ createdAt: -1 }).lean(),
        CheckoutRestriction.find({}).sort({ createdAt: -1 }).lean(),
        Cart.find({}).lean()
      ]);

      if (categories && categories.length > 0) {
        this.data.categories = categories.map(c => {
          const matched = initialData.categories.find(ic => ic.slug === c.slug || ic.name === c.name);
          const legacyId = matched ? matched.id : null;
          return {
            ...c,
            id: legacyId || c.id || c._id.toString(),
            _id: c._id.toString()
          };
        });
      }

      if (products && products.length > 0) {
        this.data.products = products.map(p => {
          const matched = initialData.products.find(ip => ip.slug === p.slug || ip.name === p.name);
          const legacyId = matched ? matched.id : null;
          const cat = this.data.categories.find(c => c.id === p.category || String(c._id) === String(p.category) || c.slug === p.category);
          const imgs = (Array.isArray(p.images) && p.images.length > 0)
            ? p.images
            : (p.image ? [p.image] : ['/images/placeholder-accessory.svg']);
          return {
            ...p,
            id: legacyId || p.id || p._id.toString(),
            _id: p._id.toString(),
            images: imgs,
            image: p.image || imgs[0],
            categoryName: (cat && cat.name) ? cat.name : (p.categoryName || 'Phụ kiện'),
            categorySlug: (cat && cat.slug) ? cat.slug : (p.categorySlug || '')
          };
        });
      }

      if (users && users.length > 0) {
        this.data.users = users.map(u => ({
          ...u,
          id: u.id || u._id.toString(),
          _id: u._id.toString()
        }));
      }

      if (Array.isArray(orders)) {
        this.data.orders = orders.map(o => {
          let items = Array.isArray(o.items) && o.items.length > 0 ? o.items : [];
          if (items.length === 0 && orderItems && orderItems.length > 0) {
            const mongoOrderId = o._id ? String(o._id) : '';
            const customOrderId = o.id ? String(o.id) : '';
            const orderCode = o.orderCode ? String(o.orderCode) : '';
            items = orderItems.filter(it => {
              const itOrder = it.order ? String(it.order) : '';
              const itOrderId = it.orderId ? String(it.orderId) : '';
              const itOrderCode = it.orderCode ? String(it.orderCode) : '';
              return (
                (mongoOrderId && itOrder && itOrder === mongoOrderId) ||
                (customOrderId && itOrderId && itOrderId === customOrderId) ||
                (orderCode && (itOrderId === orderCode || itOrderCode === orderCode))
              );
            }).map(it => ({
              id: it.id || String(it._id),
              productId: it.productId || (it.product ? String(it.product) : ''),
              productName: it.productName || 'Phụ kiện',
              price: Number(it.price) || 0,
              quantity: Number(it.quantity) || 1,
              color: it.color || 'Tiêu chuẩn',
              image: it.image || ''
            }));
          }
          return {
            ...o,
            id: o.id || o._id.toString(),
            _id: o._id.toString(),
            items
          };
        });
      }

      if (Array.isArray(reviews)) {
        this.data.reviews = reviews.map(r => ({
          ...r,
          id: r.id || r._id.toString(),
          _id: r._id.toString()
        }));
      }

      if (blogs && blogs.length > 0) {
        this.data.blogs = blogs.map(b => ({
          ...b,
          id: b.id || b._id.toString(),
          _id: b._id.toString(),
          tags: Array.isArray(b.tags) ? b.tags : [],
          views: Number(b.views) || 0,
          isFeatured: !!b.isFeatured,
          isHidden: !!b.isHidden
        }));
      }

      if (Array.isArray(contacts)) {
        this.data.contacts = contacts.map(c => ({
          ...c,
          id: c.id || c._id.toString(),
          _id: c._id.toString()
        }));
      }

      if (Array.isArray(subscribers)) {
        this.data.subscribers = subscribers.map(normalizeSubscriberRecord);
      }

      if (Array.isArray(vouchers)) {
        this.data.vouchers = vouchers.map(v => ({
          ...v,
          id: v.id || v._id.toString(),
          _id: v._id.toString()
        }));
      }

      if (Array.isArray(checkoutRestrictions)) {
        this.data.checkoutRestrictions = checkoutRestrictions.map(r => ({
          ...r,
          id: r.id || r._id.toString(),
          _id: r._id.toString()
        }));
      }

      if (Array.isArray(carts)) {
        this.data.carts = carts.map(c => ({
          userId: String(c.userId),
          user: c.user ? String(c.user) : null,
          _id: c._id ? c._id.toString() : undefined,
          items: Array.isArray(c.items) ? c.items : [],
          createdAt: c.createdAt,
          updatedAt: c.updatedAt
        }));
      }

      try {
        const wishlistStore = require('./wishlistStore');
        if (wishlistStore && typeof wishlistStore.invalidateMongoCache === 'function') {
          wishlistStore.invalidateMongoCache();
        }
      } catch (e) {}
      try {
        getStockAlertStore().invalidateMongoCache();
      } catch (e) {}

      this.saveToFile();
      console.log(`[MongoDB Atlas] 🟢 Dữ liệu trực tiếp: ${this.data.categories.length} Categories, ${this.data.products.length} Products, ${this.data.users.length} Users, ${this.data.orders.length} Orders, ${this.data.reviews.length} Reviews, ${this.data.blogs.length} Blogs, ${this.data.contacts ? this.data.contacts.length : 0} Contacts, ${this.data.subscribers ? this.data.subscribers.length : 0} Subscribers, ${this.data.vouchers ? this.data.vouchers.length : 0} Vouchers.`);
    } catch (e) {
      console.error('[MongoDB Reload Error]:', e.message);
    }
  }

  _getSyncMetaCollection() {
    if (!this.isMongoConnected() || !mongoose.connection || !mongoose.connection.db) return null;
    return mongoose.connection.db.collection('app_sync_meta');
  }

  async _readSyncVersionFromMongo() {
    try {
      const col = this._getSyncMetaCollection();
      if (!col) return this._lastSyncedVersion;
      const doc = await col.findOne({ _id: 'dbstore_v1' }, { projection: { version: 1 } });
      return Number((doc && doc.version) || 0);
    } catch (e) {
      return this._lastSyncedVersion;
    }
  }

  async _bumpSyncVersionInMongo() {
    try {
      const col = this._getSyncMetaCollection();
      if (!col) return;
      const res = await col.findOneAndUpdate(
        { _id: 'dbstore_v1' },
        { $inc: { version: 1 }, $set: { updatedAt: new Date() } },
        { upsert: true, returnDocument: 'after' }
      );
      const nextVer = Number(
        (res && res.version !== undefined ? res.version : undefined) ??
        (res && res.value && res.value.version !== undefined ? res.value.version : undefined) ??
        (this._lastSyncedVersion + 1)
      );
      if (!Number.isNaN(nextVer)) {
        this._lastSyncedVersion = nextVer;
      }
    } catch (e) {
      console.warn('[MongoDB SyncMeta Bump Warning]:', e.message);
    }
  }

  hasPendingWrites() {
    return mongoWriteTracker.hasWork() || (this._orderMongoQueue && this._orderMongoQueue.size > 0);
  }

  async flushPendingMongoWrites(timeoutMs = 8000) {
    const deadline = Date.now() + Math.max(200, Number(timeoutMs) || 8000);
    let hadOrderQueue = Boolean(this._orderMongoQueue && this._orderMongoQueue.size > 0);

    for (let pass = 0; pass < 8 && Date.now() < deadline; pass++) {
      const remaining = Math.max(50, deadline - Date.now());
      await mongoWriteTracker.drainPending(remaining);

      if (this._orderMongoQueue && this._orderMongoQueue.size > 0) {
        hadOrderQueue = true;
        const orderTimeout = Math.max(50, deadline - Date.now());
        await Promise.race([
          Promise.allSettled(Array.from(this._orderMongoQueue.values())),
          new Promise(resolve => setTimeout(resolve, orderTimeout))
        ]);
      }

      if (inventoryLogStore && typeof inventoryLogStore.flushPendingWrites === 'function') {
        const invTimeout = Math.max(50, deadline - Date.now());
        await Promise.race([
          inventoryLogStore.flushPendingWrites().catch(() => {}),
          new Promise(resolve => setTimeout(resolve, invTimeout))
        ]);
      }

      try {
        const wishlistStore = require('./wishlistStore');
        if (wishlistStore && typeof wishlistStore.flushPendingWrites === 'function') {
          const wishTimeout = Math.max(50, deadline - Date.now());
          await Promise.race([
            wishlistStore.flushPendingWrites().catch(() => {}),
            new Promise(resolve => setTimeout(resolve, wishTimeout))
          ]);
        }
      } catch (e) {}

      await Promise.resolve();
      if (!mongoWriteTracker.hasPending() && (!this._orderMongoQueue || this._orderMongoQueue.size === 0)) {
        break;
      }
    }

    const wasDirty = mongoWriteTracker.consumeDirty() || hadOrderQueue;
    if (wasDirty && this.isMongoConnected()) {
      await this._bumpSyncVersionInMongo();
    }
  }

  async ensureFreshFromMongo() {
    if (!isServerless || !this.isMongoConnected()) return;

    if (!this._versionCheckPromise) {
      this._versionCheckPromise = this._readSyncVersionFromMongo()
        .finally(() => {
          this._versionCheckPromise = null;
        });
    }
    const remoteVersion = await this._versionCheckPromise;
    if (remoteVersion !== this._lastSyncedVersion || this._lastSyncedVersion < 0) {
      if (!this._refreshPromise) {
        this._refreshPromise = (async () => {
          await this.reloadFromMongoDB();
          this._lastSyncedVersion = remoteVersion;
        })().finally(() => {
          this._refreshPromise = null;
        });
      }
      await this._refreshPromise;
    }
  }

  // --- CATEGORIES ---
  getCategories(options = {}) {
    const includeHidden = (typeof options === 'boolean') ? options : (options.includeHidden !== false);
    const includeDeleted = (typeof options === 'object' && options !== null) ? !!options.includeDeleted : false;

    let cats = this.data.categories
      .filter(c => includeDeleted ? true : !c.isDeleted)
      .map(c => {
      const cId = String(c.id || '');
      const cMongoId = String(c._id || '');
      const cSlug = String(c.slug || '');
      const count = this.data.products.filter(p => {
        if (p.isDeleted) return false;
        if (!includeHidden && p.isHidden) return false;
        const pCat = String(p.category || '');
        const pCatSlug = String(p.categorySlug || '');
        const pCatId = String(p.categoryId || '');
        return (cId && (pCat === cId || pCatId === cId)) ||
               (cMongoId && pCat === cMongoId) ||
               (cSlug && (pCat === cSlug || pCatSlug === cSlug));
      }).length;
      return {
        ...c,
        itemCount: count,
        isHidden: !!c.isHidden,
        order: Number(c.order) || 99
      };
    });

    if (!includeHidden) {
      cats = cats.filter(c => !c.isHidden);
    }

    return cats.sort((a, b) => a.order - b.order);
  }

  getTrashCategories() {
    return (this.data.categories || [])
      .filter(c => c.isDeleted === true)
      .sort((a, b) => new Date(b.deletedAt || b.createdAt) - new Date(a.deletedAt || a.createdAt));
  }

  moveToTrashCategory(id) {
    const strId = String(id).trim();
    const cat = this.data.categories.find(c => c.id === strId || String(c._id) === strId || c.slug === strId);
    if (!cat) return { success: false, message: 'Không tìm thấy danh mục cần xóa.' };

    cat.isDeleted = true;
    cat.deletedAt = new Date().toISOString();
    this.saveToFile();

    if (this.isMongoConnected()) {
      Category.findOneAndUpdate(toMongoQuery(id), { isDeleted: true, deletedAt: new Date() })
        .then(doc => console.log(`[MongoDB Atlas] 🗑️ Đã chuyển Danh mục ${doc?.name || id} vào Thùng Rác`))
        .catch(err => console.error('[MongoDB Atlas Error moveToTrashCategory]:', err.message));
    }

    return { success: true, message: `Đã chuyển danh mục "${cat.name}" vào Thùng Rác.`, category: cat };
  }

  restoreCategory(id) {
    const strId = String(id).trim();
    const cat = this.data.categories.find(c => c.id === strId || String(c._id) === strId || c.slug === strId);
    if (!cat) return { success: false, message: 'Không tìm thấy danh mục cần khôi phục.' };

    cat.isDeleted = false;
    cat.deletedAt = null;
    this.saveToFile();

    if (this.isMongoConnected()) {
      Category.findOneAndUpdate(toMongoQuery(id), { isDeleted: false, deletedAt: null })
        .then(doc => console.log(`[MongoDB Atlas] 🔄 Đã khôi phục Danh mục ${doc?.name || id} từ Thùng Rác`))
        .catch(err => console.error('[MongoDB Atlas Error restoreCategory]:', err.message));
    }

    return { success: true, message: `Đã khôi phục danh mục "${cat.name}".`, category: cat };
  }

  emptyTrashCategories() {
    const trashList = this.getTrashCategories();
    const deleted = [];
    for (const c of trashList) {
      const ok = this.deleteCategory(c.id);
      if (ok) deleted.push(c);
    }
    return deleted;
  }

  getCategoryBySlug(slug) {
    if (!slug) return null;
    const cat = this.data.categories.find(c => c.slug === slug || c.id === slug || String(c._id) === String(slug));
    if (!cat) return null;
    const cId = String(cat.id || '');
    const cMongoId = String(cat._id || '');
    const cSlug = String(cat.slug || '');
    const count = this.data.products.filter(p => {
      if (p.isDeleted) return false;
      const pCat = String(p.category || '');
      const pCatSlug = String(p.categorySlug || '');
      const pCatId = String(p.categoryId || '');
      return (cId && (pCat === cId || pCatId === cId)) ||
             (cMongoId && pCat === cMongoId) ||
             (cSlug && (pCat === cSlug || pCatSlug === cSlug));
    }).length;
    return { ...cat, itemCount: count, isHidden: !!cat.isHidden };
  }

  getCategoryById(id) {
    if (!id) return null;
    const strId = String(id).trim();
    const cat = this.data.categories.find(c => 
      c.id === strId || 
      String(c._id) === strId || 
      c.slug === strId ||
      (strId === 'that-lung-da' && (c.id === 'cat_belts' || c.slug.includes('that-lung'))) ||
      (strId === 'cat_1' && (c.id === 'cat_belts' || c.slug === 'that-lung-da')) ||
      (strId === 'cat_2' && (c.id === 'cat_wallets' || c.slug === 'vi-da')) ||
      (strId === 'cat_3' && (c.id === 'cat_caps' || c.slug === 'mu-non')) ||
      (strId === 'cat_4' && (c.id === 'cat_sunglasses' || c.slug === 'kinh-mat')) ||
      (strId === 'cat_5' && (c.id === 'cat_jewelry' || c.slug === 'trang-suc-titan')) ||
      (strId === 'cat_6' && (c.id === 'cat_bags' || c.slug === 'tui-balo'))
    );
    if (!cat) return null;
    const cId = String(cat.id || '');
    const cMongoId = String(cat._id || '');
    const cSlug = String(cat.slug || '');
    const count = this.data.products.filter(p => {
      if (p.isDeleted) return false;
      const pCat = String(p.category || '');
      const pCatSlug = String(p.categorySlug || '');
      const pCatId = String(p.categoryId || '');
      return (cId && (pCat === cId || pCatId === cId)) ||
             (cMongoId && pCat === cMongoId) ||
             (cSlug && (pCat === cSlug || pCatSlug === cSlug));
    }).length;
    return { ...cat, itemCount: count, isHidden: !!cat.isHidden };
  }

  normalizeCategorySlug(name = '', rawSlug = '') {
    const source = String(rawSlug || '').trim() || String(name || '').trim();
    return removeVietnameseTones(source)
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .toLowerCase();
  }

  findDuplicateCategory({ name = '', slug = '', excludeId = null } = {}) {
    const targetName = String(name || '').trim().toLowerCase();
    const targetSlug = this.normalizeCategorySlug(name, slug);
    const excludeStr = excludeId ? String(excludeId).trim() : '';

    for (const c of (this.data.categories || [])) {
      if (!c) continue;
      if (excludeStr && (String(c.id || '') === excludeStr || String(c._id || '') === excludeStr)) {
        continue;
      }
      const existingName = String(c.name || '').trim().toLowerCase();
      const existingSlug = String(c.slug || '').trim().toLowerCase();
      if (targetName && existingName === targetName) {
        return { conflict: c, field: 'name', isDeleted: Boolean(c.isDeleted) };
      }
      if (targetSlug && existingSlug === targetSlug) {
        return { conflict: c, field: 'slug', isDeleted: Boolean(c.isDeleted) };
      }
    }
    return null;
  }

  createCategory(categoryData) {
    const cleanName = categoryData.name ? String(categoryData.name).trim() : 'Danh Mục Mới';
    const finalSlug = this.normalizeCategorySlug(cleanName, categoryData.slug) || `danh-muc-${Date.now()}`;
    const mongoId = new mongoose.Types.ObjectId();
    let catId = `cat_${Date.now()}`;
    if ((this.data.categories || []).some(c => c && c.id === catId)) {
      catId = `cat_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    }
    const newCategory = {
      id: catId,
      _id: mongoId.toString(),
      name: cleanName,
      slug: finalSlug,
      description: categoryData.description ? String(categoryData.description).trim() : '',
      image: categoryData.image ? String(categoryData.image).trim() : 'https://images.unsplash.com/photo-1548036328-c9fa89d128fa?auto=format&fit=crop&w=800&q=80',
      icon: categoryData.icon ? String(categoryData.icon).trim() : 'tag',
      order: Number(categoryData.order) || (this.data.categories.length + 1),
      isHidden: categoryData.isHidden === true || categoryData.isHidden === 'true',
      itemCount: 0,
      createdAt: new Date()
    };
    this.data.categories.push(newCategory);
    this.saveToFile();

    // MongoDB Atlas CRUD
    if (this.isMongoConnected()) {
      Category.create({ ...newCategory, _id: mongoId })
        .then(doc => console.log(`[MongoDB Atlas] ✅ Đã lưu Danh mục vào MongoDB: ${doc.name}`))
        .catch(err => console.error('[MongoDB Atlas Error createCategory]:', err.message));
    }

    return newCategory;
  }

  updateCategory(id, updateData) {
    const target = this.getCategoryById(id);
    const index = this.data.categories.findIndex(c => c === target || c.id === id || String(c._id) === String(id) || c.slug === id);
    if (index === -1) return null;

    const existing = this.data.categories[index];
    const nextName = updateData.name !== undefined ? String(updateData.name).trim() : existing.name;
    const rawSlugInput = updateData.slug !== undefined ? String(updateData.slug).trim() : '';
    const newSlug = rawSlugInput
      ? (this.normalizeCategorySlug(nextName, rawSlugInput) || existing.slug)
      : existing.slug;

    const isHidden = updateData.isHidden !== undefined ?
      (updateData.isHidden === true || updateData.isHidden === 'true') :
      !!existing.isHidden;

    const updatedAt = new Date();
    const updated = {
      ...existing,
      name: nextName || existing.name,
      slug: newSlug || existing.slug,
      description: updateData.description !== undefined ? String(updateData.description).trim() : existing.description,
      image: updateData.image !== undefined ? String(updateData.image).trim() : existing.image,
      icon: updateData.icon !== undefined ? String(updateData.icon).trim() : existing.icon,
      order: updateData.order !== undefined ? (Number(updateData.order) || 1) : existing.order,
      isHidden,
      updatedAt
    };
    this.data.categories[index] = updated;

    const renamed = updated.name !== existing.name || updated.slug !== existing.slug;
    if (renamed) {
      const catRefs = new Set([
        String(existing.id || '').trim().toLowerCase(),
        String(existing._id || '').trim().toLowerCase(),
        String(existing.slug || '').trim().toLowerCase(),
        String(updated.id || '').trim().toLowerCase()
      ].filter(Boolean));
      (this.data.products || []).forEach(p => {
        if (!p) return;
        const pCat = String(p.category || '').trim().toLowerCase();
        const pCatId = String(p.categoryId || '').trim().toLowerCase();
        const pCatSlug = String(p.categorySlug || '').trim().toLowerCase();
        if (catRefs.has(pCat) || catRefs.has(pCatId) || catRefs.has(pCatSlug)) {
          p.categoryName = updated.name;
          p.categorySlug = updated.slug;
        }
      });
    }

    this.saveToFile();

    // MongoDB Atlas CRUD
    if (this.isMongoConnected()) {
      const mongoSet = {
        name: updated.name,
        slug: updated.slug,
        description: updated.description,
        image: updated.image,
        icon: updated.icon,
        order: updated.order,
        isHidden: updated.isHidden,
        updatedAt
      };
      Category.findOneAndUpdate(
        toMongoQuery(existing.id || existing._id || id),
        { $set: mongoSet },
        { returnDocument: 'after' }
      )
        .then(doc => console.log(`[MongoDB Atlas] ✅ Cập nhật Danh mục trong MongoDB: ${doc?.name}`))
        .catch(err => console.error('[MongoDB Atlas Error updateCategory]:', err.message));

      if (renamed) {
        const stringRefs = Array.from(new Set([
          existing.id && String(existing.id).trim(),
          existing._id && String(existing._id).trim(),
          existing.slug && String(existing.slug).trim(),
          updated.id && String(updated.id).trim()
        ].filter(Boolean)));
        const mongoOr = [];
        if (stringRefs.length > 0) {
          mongoOr.push({ category: { $in: stringRefs } });
        }
        if (existing._id && mongoose.Types.ObjectId.isValid(String(existing._id))) {
          mongoOr.push({ category: new mongoose.Types.ObjectId(String(existing._id)) });
        }
        if (existing.slug) {
          mongoOr.push({ categorySlug: String(existing.slug).trim() });
        }
        if (mongoOr.length > 0) {
          Product.updateMany(
            { $or: mongoOr },
            { $set: { categoryName: updated.name, categorySlug: updated.slug } }
          )
            .then(res => console.log(`[MongoDB Atlas] 🔄 Đồng bộ tên/slug danh mục sang ${res?.modifiedCount || 0} sản phẩm`))
            .catch(err => console.error('[MongoDB Atlas Error sync Product category]:', err.message));
        }
      }
    }

    return this.data.categories[index];
  }

  toggleCategoryVisibility(id) {
    const target = this.getCategoryById(id);
    const index = this.data.categories.findIndex(c => c === target || c.id === id || String(c._id) === String(id) || c.slug === id);
    if (index === -1) return null;
    this.data.categories[index].isHidden = !this.data.categories[index].isHidden;
    this.data.categories[index].updatedAt = new Date();
    this.saveToFile();

    if (this.isMongoConnected()) {
      Category.findOneAndUpdate(toMongoQuery(id), { isHidden: this.data.categories[index].isHidden })
        .catch(err => console.error('[MongoDB Atlas Error toggleCategoryVisibility]:', err.message));
    }

    return this.data.categories[index];
  }

  deleteCategory(id) {
    const index = this.data.categories.findIndex(c => c.id === id || String(c._id) === String(id));
    if (index === -1) return false;
    this.data.categories.splice(index, 1);
    this.saveToFile();

    if (this.isMongoConnected()) {
      Category.findOneAndDelete(toMongoQuery(id))
        .then(doc => console.log(`[MongoDB Atlas] 🗑️ Đã xóa Danh mục khỏi MongoDB: ${doc?.name || id}`))
        .catch(err => console.error('[MongoDB Atlas Error deleteCategory]:', err.message));
    }

    return true;
  }

  getProductsByCategoryId(id, slug) {
    if (!id && !slug) return [];
    const cat = this.getCategoryById(id) || this.getCategoryBySlug(slug || id);
    const valid = new Set();
    if (id) valid.add(id.toString().trim().toLowerCase());
    if (slug) valid.add(slug.toString().trim().toLowerCase());
    if (cat) {
      if (cat.id) valid.add(cat.id.toString().trim().toLowerCase());
      if (cat._id) valid.add(cat._id.toString().trim().toLowerCase());
      if (cat.slug) valid.add(cat.slug.toString().trim().toLowerCase());
    }
    return this.data.products.filter(p => {
      const pCat = p.category ? p.category.toString().trim().toLowerCase() : '';
      const pCatId = p.categoryId ? p.categoryId.toString().trim().toLowerCase() : '';
      const pCatSlug = p.categorySlug ? p.categorySlug.toString().trim().toLowerCase() : '';
      return valid.has(pCat) || valid.has(pCatId) || valid.has(pCatSlug);
    });
  }

  // --- REAL-TIME BUSINESS CALCULATIONS: SOLD COUNT & REVIEWS ---
  getProductSoldCount(productId) {
    if (!productId) return 0;
    const strId = String(productId).trim();
    const prod = (this.data.products || []).find(p => p.id === strId || String(p._id) === strId || p.slug === strId);
    if (!prod) return 0;
    const validIds = new Set([strId, String(prod.id), String(prod._id || '')].filter(Boolean));
    let sold = 0;
    (this.data.orders || []).forEach(o => {
      if (!['cancelled', 'expired'].includes(o.orderStatus)) {
        (o.items || []).forEach(it => {
          const itId = String(it.productId || it.id || '');
          if (validIds.has(itId) || (prod.name && it.productName && it.productName.trim().toLowerCase() === prod.name.trim().toLowerCase())) {
            sold += (Number(it.quantity) || 1);
          }
        });
      }
    });
    return sold;
  }

  getProductReviewStats(productId) {
    if (!productId) return { rating: 0, reviewsCount: 0 };
    const strId = String(productId).trim();
    const prod = (this.data.products || []).find(p => p.id === strId || String(p._id) === strId || p.slug === strId);
    if (!prod) return { rating: 0, reviewsCount: 0 };
    const validIds = new Set([strId, String(prod.id), String(prod._id || '')].filter(Boolean));

    const activeReviews = (this.data.reviews || []).filter(r => {
      if (r.isDeleted || r.isHidden) return false;
      const rId = String(r.productId || r.product || '');
      return validIds.has(rId) || (prod.slug && r.productSlug === prod.slug);
    });

    const count = activeReviews.length;
    if (count === 0) {
      return { rating: 0, reviewsCount: 0 };
    }
    const sum = activeReviews.reduce((s, r) => s + Number(r.rating || 5), 0);
    const avg = parseFloat((sum / count).toFixed(1));
    return { rating: avg, reviewsCount: count };
  }

  syncProductRealStats() {
    (this.data.products || []).forEach(p => {
      p.soldCount = this.getProductSoldCount(p.id);
      const rev = this.getProductReviewStats(p.id);
      p.rating = rev.rating;
      p.reviewsCount = rev.reviewsCount;
    });
  }

  // --- PRODUCTS ---
  _isProductCategoryHiddenOrDeleted(prod) {
    if (!prod) return false;
    const pCat = String(prod.category || '').trim();
    const pCatSlug = String(prod.categorySlug || '').trim();
    const cat = (this.data.categories || []).find(c =>
      c && (
        (pCat && (c.id === pCat || String(c._id || '') === pCat || c.slug === pCat)) ||
        (pCatSlug && c.slug === pCatSlug)
      )
    );
    return Boolean(cat && (cat.isHidden || cat.isDeleted));
  }

  _parseSearchQuery(rawQuery = '') {
    const collapsed = String(rawQuery || '').trim().slice(0, 100).replace(/\s+/g, ' ');
    const qRaw = collapsed.toLowerCase();
    const qNorm = removeVietnameseTones(qRaw);
    const qTokens = Array.from(new Set(qNorm.split(/[^a-z0-9]+/).filter(Boolean))).slice(0, 8);
    return { cleanQuery: collapsed, qRaw, qNorm, qTokens };
  }

  _getProductEffectiveStock(p) {
    if (!p) return 0;
    if (p.hasVariants && Array.isArray(p.variants) && p.variants.length > 0) {
      return p.variants.reduce((sum, v) => sum + Math.max(0, Math.round(Number(v && v.stock) || 0)), 0);
    }
    if (p.hasSizes && Array.isArray(p.sizes) && p.sizes.length > 0) {
      return p.sizes.reduce((sum, s) => sum + Math.max(0, Math.round(Number(s && s.stock) || 0)), 0);
    }
    return Math.max(0, Math.round(Number(p.stock) || 0));
  }

  _scoreProductSearchMatch(p, qMeta, { includeAdminSku = false } = {}) {
    if (!p || !qMeta || !qMeta.qNorm) return 0;
    const { qRaw, qNorm, qTokens } = qMeta;
    const nameRaw = String(p.name || '').toLowerCase().trim();
    const nameNorm = removeVietnameseTones(nameRaw);
    const nameWords = nameNorm.split(/[^a-z0-9]+/).filter(Boolean);
    const catNorm = removeVietnameseTones(p.categoryName || '');
    const catWords = catNorm.split(/[^a-z0-9]+/).filter(Boolean);
    const skuNorm = removeVietnameseTones(p.id || '');
    const slugNorm = removeVietnameseTones(p.slug || '');

    const variantParts = [];
    if (Array.isArray(p.variants)) {
      p.variants.forEach(v => {
        if (v) {
          if (v.colorName) variantParts.push(v.colorName);
          if (v.name) variantParts.push(v.name);
          if (v.size) variantParts.push(v.size);
          if (v.sku) variantParts.push(v.sku);
        }
      });
    }
    if (Array.isArray(p.sizes)) {
      p.sizes.forEach(s => {
        if (s) {
          if (s.name) variantParts.push(s.name);
          if (s.sku) variantParts.push(s.sku);
        }
      });
    }
    const variantNorm = removeVietnameseTones(variantParts.join(' '));
    const combinedNorm = `${nameNorm} ${catNorm} ${variantNorm}`;
    const descNorm = removeVietnameseTones(p.description || '');

    if (nameNorm.startsWith(qNorm)) {
      return 100 + (nameRaw.startsWith(qRaw) ? 10 : 0);
    }
    if (qTokens.length > 1 && qTokens.every(tok => nameWords.some(w => w.startsWith(tok)))) {
      return 85;
    }
    if (nameWords.some(w => w.startsWith(qNorm))) {
      return 80 + (nameRaw.split(/\s+/).some(w => w.startsWith(qRaw)) ? 5 : 0);
    }
    if (catNorm.startsWith(qNorm) || catWords.some(w => w.startsWith(qNorm))) {
      return 60;
    }
    if (nameNorm.includes(qNorm) || (qTokens.length > 1 && qTokens.every(tok => combinedNorm.includes(tok)))) {
      return 45;
    }
    if ((qNorm.length >= 2 || includeAdminSku) && (skuNorm.includes(qNorm) || slugNorm.includes(qNorm) || variantNorm.includes(qNorm))) {
      return 25;
    }
    if (qNorm.length >= 3 && (descNorm.includes(qNorm) || (qTokens.length > 1 && qTokens.every(tok => `${combinedNorm} ${descNorm}`.includes(tok))))) {
      return 20;
    }
    return 0;
  }

  getProducts({ search, category, stockStatus, visibility, sort = 'newest', page = 1, limit = 12, priceMin, priceMax, isSale, isFeatured, includeHidden = false, includeDeleted = false } = {}) {
    this.expireStaleUnpaidOrders();
    this.syncProductRealStats();
    let result = (this.data.products || []).filter(p => includeDeleted ? true : !p.isDeleted);

    // Visibility filter
    if (!includeHidden) {
      result = result.filter(p => !p.isHidden && !this._isProductCategoryHiddenOrDeleted(p));
    } else if (visibility) {
      if (visibility === 'visible') {
        result = result.filter(p => !p.isHidden);
      } else if (visibility === 'hidden') {
        result = result.filter(p => p.isHidden === true);
      }
    }

    // Filter by Category
    if (category && category !== 'all') {
      const catClean = category.toString().trim().toLowerCase();
      const catObj = this.getCategoryById(category) || this.getCategoryBySlug(category);
      const catValid = new Set([catClean]);
      if (catObj) {
        if (catObj.id) catValid.add(catObj.id.toString().trim().toLowerCase());
        if (catObj._id) catValid.add(catObj._id.toString().trim().toLowerCase());
        if (catObj.slug) catValid.add(catObj.slug.toString().trim().toLowerCase());
        if (catObj.name) catValid.add(catObj.name.toString().trim().toLowerCase());
      }
      result = result.filter(p => {
        const pCat = (p.category || '').toString().toLowerCase();
        const pCatSlug = (p.categorySlug || '').toLowerCase();
        const pCatId = (p.categoryId || '').toLowerCase();
        const pCatName = (p.categoryName || '').toLowerCase();
        return catValid.has(pCat) || catValid.has(pCatSlug) || catValid.has(pCatId) || catValid.has(pCatName);
      });
    }

    // Filter by Search keyword (unified diacritic-insensitive relevance engine)
    const searchScoreMap = new Map();
    if (search) {
      const qMeta = this._parseSearchQuery(search);
      if (qMeta.qNorm) {
        const includeAdminSku = Boolean(includeHidden);
        result = result.filter(p => {
          const score = this._scoreProductSearchMatch(p, qMeta, { includeAdminSku });
          if (score > 0) {
            searchScoreMap.set(p, score);
            return true;
          }
          return false;
        });
      }
    }

    // Filter by Stock Status
    if (stockStatus) {
      if (stockStatus === 'in_stock') {
        result = result.filter(p => Number(p.stock) > 0);
      } else if (stockStatus === 'low_stock') {
        result = result.filter(p => Number(p.stock) > 0 && Number(p.stock) <= 10);
      } else if (stockStatus === 'out_of_stock') {
        result = result.filter(p => Number(p.stock) <= 0);
      }
    }

    // Filter by Price range
    if (priceMin !== undefined && !isNaN(priceMin)) {
      result = result.filter(p => p.price >= Number(priceMin));
    }
    if (priceMax !== undefined && !isNaN(priceMax)) {
      result = result.filter(p => p.price <= Number(priceMax));
    }

    // Filter by Sale or Featured
    if (isSale) {
      result = result.filter(p => pricingPolicy.isEffectiveFlashSale(p));
    }
    if (isFeatured) {
      result = result.filter(p => p.isFeatured);
    }

    // Sorting
    switch (sort) {
      case 'relevance':
        result.sort((a, b) => {
          const scoreDiff = (searchScoreMap.get(b) || 0) - (searchScoreMap.get(a) || 0);
          if (scoreDiff !== 0) return scoreDiff;
          const stockDiff = (this._getProductEffectiveStock(b) > 0 ? 1 : 0) - (this._getProductEffectiveStock(a) > 0 ? 1 : 0);
          if (stockDiff !== 0) return stockDiff;
          const timeDiff = (new Date(b.createdAt || 0).getTime() || 0) - (new Date(a.createdAt || 0).getTime() || 0);
          if (timeDiff !== 0) return timeDiff;
          return (b.isFeatured ? 1 : 0) - (a.isFeatured ? 1 : 0);
        });
        break;
      case 'price_asc':
      case 'price-asc':
        result.sort((a, b) => a.price - b.price);
        break;
      case 'price_desc':
      case 'price-desc':
        result.sort((a, b) => b.price - a.price);
        break;
      case 'rating':
        result.sort((a, b) => b.rating - a.rating);
        break;
      case 'popular':
      case 'best_seller':
        result.sort((a, b) => b.soldCount - a.soldCount);
        break;
      case 'stock_asc':
        result.sort((a, b) => Number(a.stock) - Number(b.stock));
        break;
      case 'stock_desc':
        result.sort((a, b) => Number(b.stock) - Number(a.stock));
        break;
      case 'newest':
      default:
        result.sort((a, b) => {
          const timeDiff = (new Date(b.createdAt || 0).getTime() || 0) - (new Date(a.createdAt || 0).getTime() || 0);
          if (timeDiff !== 0) return timeDiff;
          return (b.isFeatured ? 1 : 0) - (a.isFeatured ? 1 : 0);
        });
        break;
    }

    const total = result.length;
    const totalPages = Math.ceil(total / limit) || 1;
    const currentPage = Math.max(1, Math.min(Number(page) || 1, totalPages));
    const startIndex = (currentPage - 1) * limit;
    const paginatedProducts = result.slice(startIndex, startIndex + limit);

    return {
      products: paginatedProducts,
      pagination: {
        total,
        page: currentPage,
        limit: Number(limit),
        totalPages
      }
    };
  }

  suggestProducts(rawQuery = '', { limit = 6 } = {}) {
    const qMeta = this._parseSearchQuery(rawQuery);
    const { cleanQuery, qNorm, qTokens } = qMeta;
    if (!qNorm) {
      return { query: '', totalMatches: 0, suggestions: [], categories: [] };
    }

    const maxItems = Math.min(12, Math.max(1, Number(limit) || 6));
    const activeProducts = (this.data.products || []).filter(p => p && !p.isDeleted && !p.isHidden && !this._isProductCategoryHiddenOrDeleted(p));

    const scored = [];
    for (const p of activeProducts) {
      const score = this._scoreProductSearchMatch(p, qMeta, { includeAdminSku: false });
      if (score <= 0) continue;

      let displayImg =
        (Array.isArray(p.images) && p.images[0]) ||
        p.image ||
        '/images/placeholder-accessory.svg';
      let price = Math.max(0, Number(p.price) || 0);
      let originalPrice = Math.max(price, Number(p.originalPrice) || price);
      const stock = this._getProductEffectiveStock(p);

      if (p.hasVariants && Array.isArray(p.variants) && p.variants.length > 0) {
        const validVars = p.variants
          .filter(v => v && Number(v.price) > 0)
          .sort((a, b) => Number(a.price) - Number(b.price));
        const minVar = validVars[0] || p.variants[0];
        if (minVar) {
          price = Math.max(0, Number(minVar.price) || price);
          originalPrice = Math.max(price, Number(minVar.originalPrice) || price);
          if (minVar.image) displayImg = minVar.image;
        }
      }

      const discount = originalPrice > price && price > 0
        ? Math.max(1, Math.floor(((originalPrice - price) / originalPrice) * 100 + 1e-9))
        : 0;

      scored.push({
        score,
        inStock: stock > 0,
        createdAtMs: new Date(p.createdAt || 0).getTime() || 0,
        item: {
          id: p.id,
          name: p.name,
          slug: p.slug,
          categoryName: p.categoryName || 'Phụ kiện',
          image: displayImg,
          price,
          originalPrice,
          discount,
          isSale: pricingPolicy.isEffectiveFlashSale(p),
          stock,
          inStock: stock > 0,
          createdAt: p.createdAt || null
        }
      });
    }

    scored.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      if (a.inStock !== b.inStock) return a.inStock ? -1 : 1;
      return b.createdAtMs - a.createdAtMs;
    });

    const visibleCategories = this.getCategories({ includeHidden: false, includeDeleted: false }) || [];
    const matchedCategories = visibleCategories
      .map(c => {
        const cNorm = removeVietnameseTones(c.name || '');
        const cWords = cNorm.split(/[^a-z0-9]+/).filter(Boolean);
        let catScore = 0;
        if (cNorm.startsWith(qNorm)) {
          catScore = 100;
        } else if (qTokens.length > 1 && qTokens.every(tok => cWords.some(w => w.startsWith(tok)))) {
          catScore = 85;
        } else if (cWords.some(w => w.startsWith(qNorm))) {
          catScore = 70;
        } else if (qNorm.length >= 2 && cNorm.includes(qNorm)) {
          catScore = 40;
        }
        return { c, catScore };
      })
      .filter(entry => entry.catScore > 0)
      .sort((a, b) => {
        if (b.catScore !== a.catScore) return b.catScore - a.catScore;
        return (Number(a.c.order) || 99) - (Number(b.c.order) || 99);
      })
      .slice(0, 3)
      .map(({ c }) => ({
        id: c.id,
        name: c.name,
        slug: c.slug,
        itemCount: c.itemCount || 0
      }));

    return {
      query: cleanQuery,
      totalMatches: scored.length,
      suggestions: scored.slice(0, maxItems).map(s => s.item),
      categories: matchedCategories
    };
  }

  getProductById(id) {
    if (!id) return null;
    const strId = String(id).trim();
    let found = this.data.products.find(p => p.id === strId || String(p._id) === strId || p.slug === strId);
    if (!found) {
      const seed = initialData.products.find(ip => ip.id === strId || ip.slug === strId);
      if (seed) {
        found = this.data.products.find(p => p.slug === seed.slug || p.name === seed.name);
      }
    }
    if (found) {
      found.soldCount = this.getProductSoldCount(found.id);
      const rev = this.getProductReviewStats(found.id);
      found.rating = rev.rating;
      found.reviewsCount = rev.reviewsCount;
    }
    return found;
  }

  getProductBySlug(slug) {
    if (!slug) return null;
    this.expireStaleUnpaidOrders();
    const found = this.data.products.find(p => p.slug === slug || p.id === slug || String(p._id) === slug);
    if (found) {
      found.soldCount = this.getProductSoldCount(found.id);
      const rev = this.getProductReviewStats(found.id);
      found.rating = rev.rating;
      found.reviewsCount = rev.reviewsCount;
    }
    return found;
  }

  _resolveInventoryActor(actor = null, fallback = {}) {
    if (actor && typeof actor === 'object' && (actor.id || actor._id || actor.name || actor.email || actor.actorName)) {
      const role = String(actor.actorRole || actor.role || fallback.actorRole || '').trim();
      let actorType = actor.actorType || fallback.actorType || 'staff';
      if (!actor.actorType) {
        if (role === 'admin') actorType = 'admin';
        else if (['manager', 'support', 'staff'].includes(role)) actorType = 'staff';
        else if (role === 'user' || role === 'guest') actorType = 'customer';
        else if (role === 'system') actorType = 'system';
      }
      return {
        actorType,
        actorId: String(actor.actorId || actor.id || actor._id || fallback.actorId || ''),
        actorName: String(actor.actorName || actor.name || actor.email || fallback.actorName || 'Quản trị viên'),
        actorRole: role
      };
    }
    return {
      actorType: fallback.actorType || 'system',
      actorId: String(fallback.actorId || ''),
      actorName: String(fallback.actorName || 'Hệ thống'),
      actorRole: String(fallback.actorRole || '')
    };
  }

  _getProductPrimaryImage(prod) {
    if (!prod) return '/images/placeholder-accessory.svg';
    return (Array.isArray(prod.images) && prod.images[0]) || prod.image || '/images/placeholder-accessory.svg';
  }

  _extractProductSkuSnapshot(prod) {
    if (!prod) return null;
    return {
      id: String(prod.id || ''),
      slug: String(prod.slug || ''),
      name: String(prod.name || ''),
      images: Array.isArray(prod.images) ? [...prod.images] : [],
      image: prod.image || '',
      isHidden: Boolean(prod.isHidden),
      price: Math.max(0, Math.round(Number(prod.price) || 0)),
      originalPrice: Math.max(0, Math.round(Number(prod.originalPrice || prod.price) || 0)),
      stock: Math.max(0, Math.round(Number(prod.stock) || 0)),
      hasVariants: Boolean(prod.hasVariants && Array.isArray(prod.variants) && prod.variants.length > 0),
      hasSizes: Boolean(prod.hasSizes && Array.isArray(prod.sizes) && prod.sizes.length > 0),
      variants: Array.isArray(prod.variants)
        ? prod.variants.map(v => {
            const vp = Math.max(0, Math.round(Number(v.price) || 0));
            const vo = Math.max(vp, Math.round(Number(v.originalPrice || vp) || 0));
            return {
              id: String(v.id || ''),
              sku: String(v.sku || ''),
              name: String(v.name || ''),
              colorName: String(v.colorName || ''),
              size: String(v.size || ''),
              price: vp,
              originalPrice: vo,
              stock: Math.max(0, Math.round(Number(v.stock) || 0))
            };
          })
        : [],
      sizes: Array.isArray(prod.sizes)
        ? prod.sizes.map(s => {
            const sp = Number(s && s.price) > 0 ? Math.round(Number(s.price)) : 0;
            const so = Number(s && s.originalPrice) > 0 ? Math.round(Number(s.originalPrice)) : sp;
            return {
              name: String((s && s.name) || ''),
              sku: String((s && s.sku) || ''),
              price: sp,
              originalPrice: so,
              stock: Math.max(0, Math.round(Number((s && s.stock) || 0)))
            };
          })
        : []
    };
  }

  _buildVariantDescriptor(v = {}) {
    const colorName = String(v.colorName || '').trim() || (v.size ? String(v.name || '').split('/')[0].trim() : String(v.name || '').trim());
    const sizeName = String(v.size || '').trim();
    const label = sizeCatalog.formatVariantSummary({ color: colorName, size: sizeName });
    return {
      stockScope: 'variant',
      variantId: String(v.id || ''),
      variantSku: String(v.sku || ''),
      colorName,
      sizeName,
      variantLabel: label && label !== 'Tiêu chuẩn' ? label : (String(v.name || '').trim() || 'Biến thể')
    };
  }

  _logInitialProductStock(prod, { actor = null, reason = '' } = {}) {
    if (!prod) return;
    const actorInfo = this._resolveInventoryActor(actor, {
      actorType: 'admin',
      actorName: 'Quản trị viên',
      actorRole: 'admin'
    });
    const baseImg = this._getProductPrimaryImage(prod);
    const totalTarget = Math.max(0, Math.round(Number(prod.stock) || 0));
    const initReason = String(reason || '').trim() || 'Khởi tạo tồn kho khi tạo sản phẩm mới.';

    let runningTotal = 0;
    if (prod.hasVariants && Array.isArray(prod.variants) && prod.variants.length > 0) {
      for (const v of prod.variants) {
        const qty = Math.max(0, Math.round(Number(v.stock) || 0));
        if (qty <= 0) continue;
        const desc = this._buildVariantDescriptor(v);
        const beforeTotal = runningTotal;
        runningTotal += qty;
        inventoryLogStore.recordMovement({
          productId: String(prod.id || ''),
          productName: prod.name,
          productSlug: prod.slug || '',
          productImage: baseImg,
          ...desc,
          movementType: 'initial_stock',
          quantityBefore: 0,
          quantityAfter: qty,
          productStockBefore: beforeTotal,
          productStockAfter: runningTotal,
          reason: initReason,
          ...actorInfo
        });
      }
      return;
    }

    if (prod.hasSizes && Array.isArray(prod.sizes) && prod.sizes.length > 0) {
      for (const s of prod.sizes) {
        const qty = Math.max(0, Math.round(Number(s && s.stock) || 0));
        if (qty <= 0) continue;
        const sizeName = String((s && s.name) || '').trim();
        const beforeTotal = runningTotal;
        runningTotal += qty;
        inventoryLogStore.recordMovement({
          productId: String(prod.id || ''),
          productName: prod.name,
          productSlug: prod.slug || '',
          productImage: baseImg,
          stockScope: 'size',
          variantId: '',
          variantSku: String((s && s.sku) || ''),
          colorName: '',
          sizeName,
          variantLabel: sizeName ? `Size ${sizeName}` : 'Size mặc định',
          movementType: 'initial_stock',
          quantityBefore: 0,
          quantityAfter: qty,
          productStockBefore: beforeTotal,
          productStockAfter: runningTotal,
          reason: initReason,
          ...actorInfo
        });
      }
      return;
    }

    if (totalTarget > 0) {
      inventoryLogStore.recordMovement({
        productId: String(prod.id || ''),
        productName: prod.name,
        productSlug: prod.slug || '',
        productImage: baseImg,
        stockScope: 'product',
        variantId: '',
        variantSku: '',
        colorName: '',
        sizeName: '',
        variantLabel: 'Mặc định',
        movementType: 'initial_stock',
        quantityBefore: 0,
        quantityAfter: totalTarget,
        productStockBefore: 0,
        productStockAfter: totalTarget,
        reason: initReason,
        ...actorInfo
      });
    }
  }

  _logProductStockDiff(oldSnap, newProd, { actor = null, reason = '' } = {}) {
    if (!oldSnap || !newProd) return;
    const actorInfo = this._resolveInventoryActor(actor, {
      actorType: 'admin',
      actorName: 'Quản trị viên',
      actorRole: 'admin'
    });
    const baseImg = this._getProductPrimaryImage(newProd);
    const oldHasVar = Boolean(oldSnap.hasVariants && oldSnap.variants.length > 0);
    const newHasVar = Boolean(newProd.hasVariants && Array.isArray(newProd.variants) && newProd.variants.length > 0);
    const oldHasSize = !oldHasVar && Boolean(oldSnap.hasSizes && oldSnap.sizes.length > 0);
    const newHasSize = !newHasVar && Boolean(newProd.hasSizes && Array.isArray(newProd.sizes) && newProd.sizes.length > 0);

    let runningTotal = Math.max(0, Math.round(Number(oldSnap.stock) || 0));
    const restockEvents = [];
    const emit = (descriptor, qBefore, qAfter) => {
      const b = Math.max(0, Math.round(Number(qBefore) || 0));
      const a = Math.max(0, Math.round(Number(qAfter) || 0));
      const delta = a - b;
      if (b <= 0 && a > 0) {
        restockEvents.push({
          product: newProd,
          descriptor,
          beforeStock: b,
          afterStock: a,
          triggerSource: 'product_update'
        });
      }
      if (delta === 0) return;
      const totBefore = runningTotal;
      runningTotal = Math.max(0, runningTotal + delta);
      const movementType = delta > 0 ? 'stock_in' : 'manual_adjustment';
      const defaultReason = delta > 0
        ? 'Cập nhật tăng tồn kho khi chỉnh sửa sản phẩm.'
        : 'Điều chỉnh giảm tồn kho khi chỉnh sửa sản phẩm.';
      inventoryLogStore.recordMovement({
        productId: String(newProd.id || ''),
        productName: newProd.name,
        productSlug: newProd.slug || '',
        productImage: baseImg,
        ...descriptor,
        movementType,
        quantityBefore: b,
        quantityAfter: a,
        productStockBefore: totBefore,
        productStockAfter: runningTotal,
        reason: String(reason || '').trim() || defaultReason,
        ...actorInfo
      });
    };

    if (oldHasVar && newHasVar) {
      const matchedOldIdx = new Set();
      for (const nv of newProd.variants) {
        const nDesc = this._buildVariantDescriptor(nv);
        const nKey = `${sizeCatalog.normalizeKey(nDesc.colorName)}::${sizeCatalog.normalizeKey(nDesc.sizeName)}`;
        let oldIdx = nv.id ? oldSnap.variants.findIndex((ov, i) => !matchedOldIdx.has(i) && ov.id && ov.id === nv.id) : -1;
        if (oldIdx === -1) {
          oldIdx = oldSnap.variants.findIndex((ov, i) => {
            if (matchedOldIdx.has(i)) return false;
            const oDesc = this._buildVariantDescriptor(ov);
            const oKey = `${sizeCatalog.normalizeKey(oDesc.colorName)}::${sizeCatalog.normalizeKey(oDesc.sizeName)}`;
            return oKey === nKey;
          });
        }
        if (oldIdx !== -1) matchedOldIdx.add(oldIdx);
        const qBefore = oldIdx !== -1 ? oldSnap.variants[oldIdx].stock : 0;
        emit(nDesc, qBefore, nv.stock);
      }
      oldSnap.variants.forEach((ov, i) => {
        if (!matchedOldIdx.has(i) && ov.stock > 0) {
          emit(this._buildVariantDescriptor(ov), ov.stock, 0);
        }
      });
    } else if (oldHasSize && newHasSize) {
      const matchedOldIdx = new Set();
      for (const ns of newProd.sizes) {
        const sName = String((ns && ns.name) || '').trim();
        const nKey = sizeCatalog.normalizeKey(sName);
        const oldIdx = oldSnap.sizes.findIndex((os, i) => !matchedOldIdx.has(i) && sizeCatalog.normalizeKey(os.name) === nKey);
        if (oldIdx !== -1) matchedOldIdx.add(oldIdx);
        const qBefore = oldIdx !== -1 ? oldSnap.sizes[oldIdx].stock : 0;
        emit(
          {
            stockScope: 'size',
            variantId: '',
            variantSku: String((ns && ns.sku) || ''),
            colorName: '',
            sizeName: sName,
            variantLabel: sName ? `Size ${sName}` : 'Size mặc định'
          },
          qBefore,
          ns.stock
        );
      }
      oldSnap.sizes.forEach((os, i) => {
        if (!matchedOldIdx.has(i) && os.stock > 0) {
          const sName = String(os.name || '').trim();
          emit(
            {
              stockScope: 'size',
              variantId: '',
              variantSku: String(os.sku || ''),
              colorName: '',
              sizeName: sName,
              variantLabel: sName ? `Size ${sName}` : 'Size mặc định'
            },
            os.stock,
            0
          );
        }
      });
    } else if (!oldHasVar && !oldHasSize && !newHasVar && !newHasSize) {
      emit(
        {
          stockScope: 'product',
          variantId: '',
          variantSku: '',
          colorName: '',
          sizeName: '',
          variantLabel: 'Mặc định'
        },
        oldSnap.stock,
        newProd.stock
      );
    } else {
      // Structural SKU mode switch: retire old SKUs to 0 and record new SKUs from 0
      if (oldHasVar) {
        for (const ov of oldSnap.variants) emit(this._buildVariantDescriptor(ov), ov.stock, 0);
      } else if (oldHasSize) {
        for (const os of oldSnap.sizes) {
          const sName = String(os.name || '').trim();
          emit({ stockScope: 'size', variantId: '', variantSku: String(os.sku || ''), colorName: '', sizeName: sName, variantLabel: sName ? `Size ${sName}` : 'Size mặc định' }, os.stock, 0);
        }
      } else if (oldSnap.stock > 0) {
        emit({ stockScope: 'product', variantId: '', variantSku: '', colorName: '', sizeName: '', variantLabel: 'Mặc định' }, oldSnap.stock, 0);
      }

      if (newHasVar) {
        for (const nv of newProd.variants) emit(this._buildVariantDescriptor(nv), 0, nv.stock);
      } else if (newHasSize) {
        for (const ns of newProd.sizes) {
          const sName = String((ns && ns.name) || '').trim();
          emit({ stockScope: 'size', variantId: '', variantSku: String((ns && ns.sku) || ''), colorName: '', sizeName: sName, variantLabel: sName ? `Size ${sName}` : 'Size mặc định' }, 0, ns.stock);
        }
      } else if (newProd.stock > 0) {
        emit({ stockScope: 'product', variantId: '', variantSku: '', colorName: '', sizeName: '', variantLabel: 'Mặc định' }, 0, newProd.stock);
      }
    }

    if (oldSnap.isHidden === true && !newProd.isHidden) {
      getStockAlertStore().scheduleProductAvailabilityCheck(newProd, 'product_unhide');
    } else if (restockEvents.length > 0) {
      getStockAlertStore().scheduleRestockEvents(restockEvents);
    }
  }

  _logInitialProductPrice(prod, { actor = null, reason = '' } = {}) {
    if (!prod) return;
    const actorInfo = this._resolveInventoryActor(actor, {
      actorType: 'admin',
      actorName: 'Quản trị viên',
      actorRole: 'admin'
    });
    const baseImg = this._getProductPrimaryImage(prod);
    const initReason = String(reason || '').trim() || 'Khởi tạo giá bán khi tạo sản phẩm mới.';

    if (prod.hasVariants && Array.isArray(prod.variants) && prod.variants.length > 0) {
      for (const v of prod.variants) {
        const vp = Math.max(0, Math.round(Number(v && v.price) || 0));
        const vo = Math.max(vp, Math.round(Number((v && v.originalPrice) || vp) || 0));
        const desc = this._buildVariantDescriptor(v);
        priceHistoryStore.recordChange({
          productId: String(prod.id || ''),
          productName: prod.name,
          productSlug: prod.slug || '',
          productImage: baseImg,
          priceScope: 'variant',
          variantId: desc.variantId,
          variantSku: desc.variantSku,
          colorName: desc.colorName,
          sizeName: desc.sizeName,
          variantLabel: desc.variantLabel,
          changeType: 'initial_price',
          priceBefore: vp,
          priceAfter: vp,
          originalPriceBefore: vo,
          originalPriceAfter: vo,
          reason: initReason,
          ...actorInfo
        });
      }
      return;
    }

    const baseP = Math.max(0, Math.round(Number(prod.price) || 0));
    const baseO = Math.max(baseP, Math.round(Number(prod.originalPrice || baseP) || 0));
    priceHistoryStore.recordChange({
      productId: String(prod.id || ''),
      productName: prod.name,
      productSlug: prod.slug || '',
      productImage: baseImg,
      priceScope: 'product',
      variantId: '',
      variantSku: '',
      colorName: '',
      sizeName: '',
      variantLabel: prod.hasSizes && Array.isArray(prod.sizes) && prod.sizes.length > 0
        ? 'Giá chung (Các size mặc định)'
        : 'Mặc định',
      changeType: 'initial_price',
      priceBefore: baseP,
      priceAfter: baseP,
      originalPriceBefore: baseO,
      originalPriceAfter: baseO,
      reason: initReason,
      ...actorInfo
    });

    if (prod.hasSizes && Array.isArray(prod.sizes) && prod.sizes.length > 0) {
      for (const s of prod.sizes) {
        const sp = Number(s && s.price) > 0 ? Math.round(Number(s.price)) : 0;
        if (sp <= 0) continue;
        const so = Number(s && s.originalPrice) > 0 ? Math.max(sp, Math.round(Number(s.originalPrice))) : sp;
        const sName = String((s && s.name) || '').trim();
        priceHistoryStore.recordChange({
          productId: String(prod.id || ''),
          productName: prod.name,
          productSlug: prod.slug || '',
          productImage: baseImg,
          priceScope: 'size',
          variantId: '',
          variantSku: String((s && s.sku) || ''),
          colorName: '',
          sizeName: sName,
          variantLabel: sName ? `Size ${sName}` : 'Size mặc định',
          changeType: 'initial_price',
          priceBefore: sp,
          priceAfter: sp,
          originalPriceBefore: so,
          originalPriceAfter: so,
          reason: initReason,
          ...actorInfo
        });
      }
    }
  }

  _logProductPriceDiff(oldSnap, newProd, { actor = null, reason = '' } = {}) {
    if (!oldSnap || !newProd) return;
    const actorInfo = this._resolveInventoryActor(actor, {
      actorType: 'admin',
      actorName: 'Quản trị viên',
      actorRole: 'admin'
    });
    const baseImg = this._getProductPrimaryImage(newProd);
    const oldHasVar = Boolean(oldSnap.hasVariants && oldSnap.variants.length > 0);
    const newHasVar = Boolean(newProd.hasVariants && Array.isArray(newProd.variants) && newProd.variants.length > 0);
    const oldHasSize = !oldHasVar && Boolean(oldSnap.hasSizes && oldSnap.sizes.length > 0);
    const newHasSize = !newHasVar && Boolean(newProd.hasSizes && Array.isArray(newProd.sizes) && newProd.sizes.length > 0);

    const emitPrice = (descriptor, pBefore, pAfter, origBefore, origAfter, forcedType = '') => {
      const pb = Math.max(0, Math.round(Number(pBefore) || 0));
      const pa = Math.max(0, Math.round(Number(pAfter) || 0));
      const rawOb = Math.max(0, Math.round(Number(origBefore !== undefined ? origBefore : pb) || 0));
      const rawOa = Math.max(0, Math.round(Number(origAfter !== undefined ? origAfter : pa) || 0));
      const ob = pb > 0 ? Math.max(pb, rawOb) : rawOb;
      const oa = pa > 0 ? Math.max(pa, rawOa) : rawOa;
      if (!forcedType && pb === pa && ob === oa) return;

      let changeType = forcedType;
      if (!changeType) {
        if (pa > pb) changeType = 'price_increase';
        else if (pa < pb) changeType = 'price_decrease';
        else changeType = 'original_price_change';
      }

      const defaultReasonMap = {
        price_increase: 'Điều chỉnh tăng giá bán khi cập nhật sản phẩm.',
        price_decrease: 'Điều chỉnh giảm giá bán khi cập nhật sản phẩm.',
        original_price_change: 'Cập nhật giá niêm yết khi chỉnh sửa sản phẩm.',
        variant_added: 'Thêm phiên bản mới khi chỉnh sửa sản phẩm.',
        mode_change: 'Chuyển cấu trúc phân loại giá bán sản phẩm.'
      };

      priceHistoryStore.recordChange({
        productId: String(newProd.id || ''),
        productName: newProd.name,
        productSlug: newProd.slug || '',
        productImage: baseImg,
        ...descriptor,
        changeType,
        priceBefore: pb,
        priceAfter: pa,
        originalPriceBefore: ob,
        originalPriceAfter: oa,
        reason: String(reason || '').trim() || defaultReasonMap[changeType] || 'Cập nhật giá sản phẩm.',
        ...actorInfo
      });
    };

    if (oldHasVar && newHasVar) {
      const matchedOldIdx = new Set();
      for (const nv of newProd.variants) {
        const nDesc = this._buildVariantDescriptor(nv);
        const nKey = `${sizeCatalog.normalizeKey(nDesc.colorName)}::${sizeCatalog.normalizeKey(nDesc.sizeName)}`;
        let oldIdx = nv.id ? oldSnap.variants.findIndex((ov, i) => !matchedOldIdx.has(i) && ov.id && ov.id === nv.id) : -1;
        if (oldIdx === -1) {
          oldIdx = oldSnap.variants.findIndex((ov, i) => {
            if (matchedOldIdx.has(i)) return false;
            const oDesc = this._buildVariantDescriptor(ov);
            const oKey = `${sizeCatalog.normalizeKey(oDesc.colorName)}::${sizeCatalog.normalizeKey(oDesc.sizeName)}`;
            return oKey === nKey;
          });
        }
        const desc = {
          priceScope: 'variant',
          variantId: nDesc.variantId,
          variantSku: nDesc.variantSku,
          colorName: nDesc.colorName,
          sizeName: nDesc.sizeName,
          variantLabel: nDesc.variantLabel
        };
        if (oldIdx !== -1) {
          matchedOldIdx.add(oldIdx);
          const ov = oldSnap.variants[oldIdx];
          emitPrice(desc, ov.price, nv.price, ov.originalPrice, nv.originalPrice || nv.price);
        } else if (Number(nv.price) > 0) {
          emitPrice(desc, 0, nv.price, 0, nv.originalPrice || nv.price, 'variant_added');
        }
      }
      return;
    }

    const oldBaseP = Math.max(0, Math.round(Number(oldSnap.price) || 0));
    const oldBaseO = Math.max(oldBaseP, Math.round(Number(oldSnap.originalPrice || oldBaseP) || 0));
    const newBaseP = Math.max(0, Math.round(Number(newProd.price) || 0));
    const newBaseO = Math.max(newBaseP, Math.round(Number(newProd.originalPrice || newBaseP) || 0));

    if (oldHasSize && newHasSize) {
      emitPrice(
        {
          priceScope: 'product',
          variantId: '',
          variantSku: '',
          colorName: '',
          sizeName: '',
          variantLabel: 'Giá chung (Các size mặc định)'
        },
        oldBaseP,
        newBaseP,
        oldBaseO,
        newBaseO
      );

      const matchedOldIdx = new Set();
      for (const ns of newProd.sizes) {
        const sName = String((ns && ns.name) || '').trim();
        const nKey = sizeCatalog.normalizeKey(sName);
        const oldIdx = oldSnap.sizes.findIndex((os, i) => !matchedOldIdx.has(i) && sizeCatalog.normalizeKey(os.name) === nKey);
        const os = oldIdx !== -1 ? oldSnap.sizes[oldIdx] : null;
        if (oldIdx !== -1) matchedOldIdx.add(oldIdx);

        const osCustomP = Number(os && os.price) > 0 ? Math.round(Number(os.price)) : 0;
        const nsCustomP = Number(ns && ns.price) > 0 ? Math.round(Number(ns.price)) : 0;
        const osCustomO = Number(os && os.originalPrice) > 0 ? Math.max(osCustomP, Math.round(Number(os.originalPrice))) : osCustomP;
        const nsCustomO = Number(ns && ns.originalPrice) > 0 ? Math.max(nsCustomP, Math.round(Number(ns.originalPrice))) : nsCustomP;

        if (oldIdx === -1 && nsCustomP > 0) {
          emitPrice(
            {
              priceScope: 'size',
              variantId: '',
              variantSku: String((ns && ns.sku) || ''),
              colorName: '',
              sizeName: sName,
              variantLabel: sName ? `Size ${sName}` : 'Size mặc định'
            },
            0,
            nsCustomP,
            0,
            nsCustomO,
            'variant_added'
          );
        } else if (osCustomP > 0 || nsCustomP > 0 || osCustomO > 0 || nsCustomO > 0) {
          const effBefore = osCustomP > 0 ? osCustomP : oldBaseP;
          const effAfter = nsCustomP > 0 ? nsCustomP : newBaseP;
          const effOrigBefore = osCustomP > 0 ? osCustomO : (osCustomO > 0 ? osCustomO : oldBaseO);
          const effOrigAfter = nsCustomP > 0 ? nsCustomO : (nsCustomO > 0 ? nsCustomO : newBaseO);
          emitPrice(
            {
              priceScope: 'size',
              variantId: '',
              variantSku: String((ns && ns.sku) || ''),
              colorName: '',
              sizeName: sName,
              variantLabel: sName ? `Size ${sName}` : 'Size mặc định'
            },
            effBefore,
            effAfter,
            effOrigBefore,
            effOrigAfter
          );
        }
      }
      return;
    }

    if (!oldHasVar && !oldHasSize && !newHasVar && !newHasSize) {
      emitPrice(
        {
          priceScope: 'product',
          variantId: '',
          variantSku: '',
          colorName: '',
          sizeName: '',
          variantLabel: 'Mặc định'
        },
        oldBaseP,
        newBaseP,
        oldBaseO,
        newBaseO
      );
      return;
    }

    // Structural SKU mode switch: compare new SKUs against prior base price
    if (newHasVar) {
      for (const nv of newProd.variants) {
        const nDesc = this._buildVariantDescriptor(nv);
        emitPrice(
          {
            priceScope: 'variant',
            variantId: nDesc.variantId,
            variantSku: nDesc.variantSku,
            colorName: nDesc.colorName,
            sizeName: nDesc.sizeName,
            variantLabel: nDesc.variantLabel
          },
          oldBaseP,
          nv.price,
          oldBaseO,
          nv.originalPrice || nv.price,
          'mode_change'
        );
      }
    } else if (newHasSize) {
      emitPrice(
        {
          priceScope: 'product',
          variantId: '',
          variantSku: '',
          colorName: '',
          sizeName: '',
          variantLabel: 'Giá chung (Các size mặc định)'
        },
        oldBaseP,
        newBaseP,
        oldBaseO,
        newBaseO,
        'mode_change'
      );
      for (const ns of newProd.sizes) {
        const nsCustomP = Number(ns && ns.price) > 0 ? Math.round(Number(ns.price)) : 0;
        if (nsCustomP <= 0) continue;
        const sName = String((ns && ns.name) || '').trim();
        const nsCustomO = Number(ns && ns.originalPrice) > 0 ? Math.round(Number(ns.originalPrice)) : nsCustomP;
        emitPrice(
          {
            priceScope: 'size',
            variantId: '',
            variantSku: String((ns && ns.sku) || ''),
            colorName: '',
            sizeName: sName,
            variantLabel: sName ? `Size ${sName}` : 'Size mặc định'
          },
          oldBaseP,
          nsCustomP,
          oldBaseO,
          nsCustomO,
          'mode_change'
        );
      }
    } else {
      emitPrice(
        {
          priceScope: 'product',
          variantId: '',
          variantSku: '',
          colorName: '',
          sizeName: '',
          variantLabel: 'Mặc định'
        },
        oldBaseP,
        newBaseP,
        oldBaseO,
        newBaseO,
        'mode_change'
      );
    }
  }

  createProduct(productData, opts = {}) {
    let catObj = null;
    if (productData.category) {
      catObj = this.data.categories.find(c => c.id === productData.category || c.slug === productData.category || String(c._id) === String(productData.category));
    }

    const prodId = (productData.id && String(productData.id).trim().length > 0) ? String(productData.id).trim() : `prod_${Date.now()}`;

    // Ensure SEO friendly and unique slug
    let baseSlug = (productData.slug || removeVietnameseTones(productData.name || '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')).toLowerCase();
    if (!baseSlug) baseSlug = `san-pham-${Date.now()}`;
    let finalSlug = baseSlug;
    let sCount = 1;
    while (this.data.products.some(p => p.slug === finalSlug)) {
      finalSlug = `${baseSlug}-${sCount++}`;
    }

    const newProduct = {
      id: prodId,
      rating: 5.0,
      reviewsCount: 0,
      soldCount: 0,
      isFeatured: Boolean(productData.isFeatured),
      isSale: Boolean(productData.isSale),
      isHidden: productData.isHidden !== undefined ? Boolean(productData.isHidden) : false,
      colors: [],
      images: Array.isArray(productData.images) ? productData.images : [],
      highlights: Array.isArray(productData.highlights) ? productData.highlights : [],
      specs: productData.specs || {},
      createdAt: new Date(),
      ...productData,
      id: prodId,
      slug: finalSlug,
      category: catObj ? (catObj.id || catObj._id) : (productData.category || 'cat_belts'),
      categorySlug: catObj ? catObj.slug : (productData.categorySlug || ''),
      categoryName: catObj ? catObj.name : (productData.categoryName || 'Phụ kiện'),
      price: Number(productData.price) || 0,
      originalPrice: Number(productData.originalPrice || productData.price) || 0,
      stock: Number(productData.stock) || 0,
      hasSizes: Boolean(productData.hasSizes),
      sizeType: String(productData.sizeType || 'custom').trim() || 'custom',
      sizeLabel: String(productData.sizeLabel || 'Kích thước / Size').trim() || 'Kích thước / Size',
      sizeGuide: String(productData.sizeGuide || '').trim(),
      sizes: []
    };

    if (productData.hasVariants && Array.isArray(productData.variants) && productData.variants.length > 0) {
      newProduct.hasVariants = true;
      const hasSizes = Boolean(newProduct.hasSizes);
      newProduct.variants = productData.variants.map((v, i) => {
        const sizeVal = hasSizes ? String(v.size || '').trim() : '';
        const colorName = String(v.colorName || '').trim() || (sizeVal ? String(v.name || '').split('/')[0].trim() : String(v.name || '').trim()) || `Phân loại ${i + 1}`;
        return {
          id: v.id || `var_${Date.now()}_${i}`,
          name: sizeCatalog.composeVariantDisplayName(colorName, sizeVal, v.name || `Phân loại ${i + 1}`),
          colorName,
          size: sizeVal,
          color: v.color || '',
          price: Number(v.price) || 0,
          originalPrice: Number(v.originalPrice || v.price) || 0,
          stock: Number(v.stock) || 0,
          sku: v.sku || `${newProduct.id}-${i + 1}`,
          image: v.image || ''
        };
      });
      const validPrices = newProduct.variants.map(v => v.price).filter(p => p > 0);
      if (validPrices.length > 0) {
        newProduct.price = Math.min(...validPrices);
      }
      newProduct.stock = newProduct.variants.reduce((sum, v) => sum + (Number(v.stock) || 0), 0);
      newProduct.colors = sizeCatalog.extractUniqueColorsFromVariants(newProduct.variants);
      if (hasSizes) {
        const orderedNames = Array.isArray(productData.sizes)
          ? productData.sizes.map(s => (typeof s === 'string' ? s : s && s.name)).filter(Boolean)
          : [];
        newProduct.sizes = sizeCatalog.buildSizeSummaryFromVariants(newProduct.variants, orderedNames);
      }
    } else {
      newProduct.hasVariants = false;
      newProduct.variants = [];
      if (newProduct.hasSizes && Array.isArray(productData.sizes) && productData.sizes.length > 0) {
        newProduct.sizes = sizeCatalog.normalizeSizeOptions(productData.sizes);
        newProduct.stock = newProduct.sizes.reduce((sum, s) => sum + (Number(s.stock) || 0), 0);
      } else {
        newProduct.hasSizes = false;
        newProduct.sizes = [];
      }
    }

    this.data.products.unshift(newProduct);

    // Business Logic: Increment category itemCount
    if (catObj) {
      catObj.itemCount = (Number(catObj.itemCount) || 0) + 1;
      if (this.isMongoConnected()) {
        Category.findOneAndUpdate(toMongoQuery(catObj.id || catObj.slug), { $inc: { itemCount: 1 } })
          .catch(e => console.error('[MongoDB Atlas Error increment Category itemCount]:', e.message));
      }
    }

    this.saveToFile();
    this._logInitialProductStock(newProduct, {
      actor: opts.actor,
      reason: opts.reason || productData.stockChangeReason || ''
    });
    this._logInitialProductPrice(newProduct, {
      actor: opts.actor,
      reason: opts.priceChangeReason || productData.priceChangeReason || ''
    });

    // MongoDB Atlas CRUD
    if (this.isMongoConnected()) {
      const mongoId = new mongoose.Types.ObjectId();
      Product.create({ ...newProduct, _id: mongoId, id: newProduct.id || mongoId.toString() })
        .then(doc => {
          newProduct._id = doc._id;
          console.log(`[MongoDB Atlas] ✅ Đã lưu Sản phẩm mới vào MongoDB: ${doc.name} (SKU: ${newProduct.id}, _id: ${doc._id})`);
        })
        .catch(err => console.error('[MongoDB Atlas Error createProduct]:', err.message));
    }

    return newProduct;
  }

  updateProduct(id, updateData, opts = {}) {
    const index = this.data.products.findIndex(p => p.id === id || String(p._id) === String(id));
    if (index === -1) return null;

    const existingProd = this.data.products[index];
    const oldSkuSnapshot = this._extractProductSkuSnapshot(existingProd);

    let resolvedData = { ...updateData };
    if (updateData.category) {
      const catObj = this.data.categories.find(c => c.id === updateData.category || c.slug === updateData.category || String(c._id) === String(updateData.category));
      if (catObj) {
        resolvedData.category = catObj.id || catObj._id;
        resolvedData.categorySlug = catObj.slug;
        resolvedData.categoryName = catObj.name;
      }
    }

    if (updateData.isHidden !== undefined) {
      resolvedData.isHidden = Boolean(updateData.isHidden);
    }

    const existingProdForUpdate = existingProd;
    const effectiveHasSizes =
      updateData.hasSizes !== undefined ? Boolean(updateData.hasSizes) : Boolean(existingProdForUpdate.hasSizes);
    const effectiveHasVariants =
      updateData.hasVariants !== undefined ? Boolean(updateData.hasVariants) : Boolean(existingProd.hasVariants);

    if (updateData.hasSizes !== undefined) {
      resolvedData.hasSizes = effectiveHasSizes;
    }
    if (updateData.sizeType !== undefined) {
      resolvedData.sizeType = String(updateData.sizeType || 'custom').trim() || 'custom';
    }
    if (updateData.sizeLabel !== undefined) {
      resolvedData.sizeLabel = String(updateData.sizeLabel || 'Kích thước / Size').trim() || 'Kích thước / Size';
    }
    if (updateData.sizeGuide !== undefined) {
      resolvedData.sizeGuide = String(updateData.sizeGuide || '').trim();
    }

    if (updateData.hasVariants !== undefined || updateData.variants !== undefined) {
      resolvedData.hasVariants = effectiveHasVariants;
      const sourceVariants = Array.isArray(updateData.variants) ? updateData.variants : (existingProd.variants || []);
      if (effectiveHasVariants && sourceVariants.length > 0) {
        resolvedData.variants = sourceVariants.map((v, i) => {
          const sizeVal = effectiveHasSizes ? String(v.size || '').trim() : '';
          const colorName = String(v.colorName || '').trim() || (sizeVal ? String(v.name || '').split('/')[0].trim() : String(v.name || '').trim()) || `Phân loại ${i + 1}`;
          return {
            id: v.id || `var_${Date.now()}_${i}`,
            name: sizeCatalog.composeVariantDisplayName(colorName, sizeVal, v.name || `Phân loại ${i + 1}`),
            colorName,
            size: sizeVal,
            color: v.color || '',
            price: Number(v.price) || 0,
            originalPrice: Number(v.originalPrice || v.price) || 0,
            stock: Number(v.stock) || 0,
            sku: v.sku || `${id}-${i + 1}`,
            image: v.image || ''
          };
        });
        const validPrices = resolvedData.variants.map(v => v.price).filter(p => p > 0);
        if (validPrices.length > 0) {
          resolvedData.price = Math.min(...validPrices);
        }
        resolvedData.stock = resolvedData.variants.reduce((sum, v) => sum + (Number(v.stock) || 0), 0);
        resolvedData.colors = sizeCatalog.extractUniqueColorsFromVariants(resolvedData.variants);
        if (effectiveHasSizes) {
          const orderedNames = Array.isArray(updateData.sizes)
            ? updateData.sizes.map(s => (typeof s === 'string' ? s : s && s.name)).filter(Boolean)
            : (existingProd.sizes || []).map(s => s && s.name).filter(Boolean);
          resolvedData.sizes = sizeCatalog.buildSizeSummaryFromVariants(resolvedData.variants, orderedNames);
        } else {
          resolvedData.sizes = [];
        }
      } else {
        resolvedData.hasVariants = false;
        resolvedData.variants = [];
        if (effectiveHasSizes && Array.isArray(updateData.sizes) && updateData.sizes.length > 0) {
          resolvedData.sizes = sizeCatalog.normalizeSizeOptions(updateData.sizes);
          resolvedData.stock = resolvedData.sizes.reduce((sum, s) => sum + (Number(s.stock) || 0), 0);
        } else if (!effectiveHasSizes) {
          resolvedData.hasSizes = false;
          resolvedData.sizes = [];
        }
      }
    } else if (!effectiveHasVariants && (updateData.hasSizes !== undefined || updateData.sizes !== undefined)) {
      if (effectiveHasSizes && Array.isArray(updateData.sizes) && updateData.sizes.length > 0) {
        resolvedData.sizes = sizeCatalog.normalizeSizeOptions(updateData.sizes);
        resolvedData.stock = resolvedData.sizes.reduce((sum, s) => sum + (Number(s.stock) || 0), 0);
      } else if (!effectiveHasSizes) {
        resolvedData.hasSizes = false;
        resolvedData.sizes = [];
      }
    }

    const updatedProd = { ...this.data.products[index], ...resolvedData };
    this.data.products[index] = updatedProd;
    this.saveToFile();
    this._logProductStockDiff(oldSkuSnapshot, updatedProd, {
      actor: opts.actor,
      reason: opts.stockChangeReason || ''
    });
    this._logProductPriceDiff(oldSkuSnapshot, updatedProd, {
      actor: opts.actor,
      reason: opts.priceChangeReason || ''
    });

    // MongoDB Atlas CRUD (match by _id, slug, or id so legacy seed docs also update cleanly)
    if (this.isMongoConnected()) {
      const mongoUpdateFields = { ...resolvedData };
      if (updatedProd.id && !mongoUpdateFields.id) {
        mongoUpdateFields.id = updatedProd.id;
      }
      Product.findOneAndUpdate(toProductMongoQuery(updatedProd), { $set: mongoUpdateFields }, { returnDocument: 'after' })
        .then(doc => console.log(`[MongoDB Atlas] ✅ Đã cập nhật Sản phẩm trong MongoDB: ${doc?.name || id}`))
        .catch(err => console.error('[MongoDB Atlas Error updateProduct]:', err.message));
    }

    return this.data.products[index];
  }

  adjustProductStock(
    productId,
    {
      mode = 'stock_in',
      quantity,
      targetStock,
      variantId = '',
      sizeName = '',
      reason = '',
      referenceCode = '',
      actor = null
    } = {}
  ) {
    const cleanPid = String(productId || '').trim();
    const prod = (this.data.products || []).find(
      p => !p.isDeleted && (p.id === cleanPid || String(p._id) === cleanPid || p.slug === cleanPid)
    );
    if (!prod) {
      return { ok: false, statusCode: 404, code: 'PRODUCT_NOT_FOUND', message: 'Không tìm thấy sản phẩm để điều chỉnh tồn kho.' };
    }

    const cleanMode = String(mode || '').trim();
    if (!['stock_in', 'stock_out', 'manual_adjustment'].includes(cleanMode)) {
      return { ok: false, statusCode: 400, code: 'INVALID_ADJUST_MODE', message: 'Loại điều chỉnh kho không hợp lệ (stock_in, stock_out, manual_adjustment).' };
    }

    const cleanReason = String(reason || '').trim().slice(0, 400);
    if (cleanReason.length < 3) {
      return { ok: false, statusCode: 400, code: 'REASON_REQUIRED', message: 'Vui lòng nhập lý do biến động tồn kho (tối thiểu 3 ký tự).' };
    }

    const prodBefore = Math.max(0, Math.round(Number(prod.stock) || 0));
    let beforeStock = prodBefore;
    let descriptor = {
      stockScope: 'product',
      variantId: '',
      variantSku: '',
      colorName: '',
      sizeName: '',
      variantLabel: 'Mặc định'
    };
    let targetVariant = null;
    let targetSizeObj = null;

    if (prod.hasVariants && Array.isArray(prod.variants) && prod.variants.length > 0) {
      const reqVid = String(variantId || '').trim();
      const reqSizeNorm = sizeCatalog.normalizeKey(sizeName || '');
      if (reqVid) {
        targetVariant = prod.variants.find(v => v && String(v.id || '') === reqVid) || null;
      } else if (reqSizeNorm) {
        targetVariant = prod.variants.find(
          v => v && (sizeCatalog.normalizeKey(v.size) === reqSizeNorm || sizeCatalog.normalizeKey(v.name) === reqSizeNorm)
        ) || null;
      } else if (prod.variants.length === 1) {
        targetVariant = prod.variants[0];
      }
      if (!targetVariant) {
        return { ok: false, statusCode: 400, code: 'VARIANT_REQUIRED', message: 'Vui lòng chọn đúng biến thể màu / size cần cập nhật tồn kho.' };
      }
      beforeStock = Math.max(0, Math.round(Number(targetVariant.stock) || 0));
      descriptor = this._buildVariantDescriptor(targetVariant);
    } else if (prod.hasSizes && Array.isArray(prod.sizes) && prod.sizes.length > 0) {
      const reqSizeNorm = sizeCatalog.normalizeKey(sizeName || variantId || '');
      if (reqSizeNorm) {
        targetSizeObj = prod.sizes.find(s => s && sizeCatalog.normalizeKey(s.name) === reqSizeNorm) || null;
      } else if (prod.sizes.length === 1) {
        targetSizeObj = prod.sizes[0];
      }
      if (!targetSizeObj) {
        return { ok: false, statusCode: 400, code: 'SIZE_REQUIRED', message: 'Vui lòng chọn đúng size cần cập nhật tồn kho.' };
      }
      beforeStock = Math.max(0, Math.round(Number(targetSizeObj.stock) || 0));
      const cleanSizeName = String(targetSizeObj.name || '').trim();
      descriptor = {
        stockScope: 'size',
        variantId: '',
        variantSku: String(targetSizeObj.sku || ''),
        colorName: '',
        sizeName: cleanSizeName,
        variantLabel: cleanSizeName ? `Size ${cleanSizeName}` : 'Size mặc định'
      };
    }

    let afterStock = beforeStock;
    if (cleanMode === 'stock_in') {
      const qty = Math.floor(Number(quantity));
      if (!Number.isFinite(qty) || qty < 1) {
        return { ok: false, statusCode: 400, code: 'INVALID_QUANTITY', message: 'Số lượng nhập kho phải là số nguyên lớn hơn hoặc bằng 1.' };
      }
      afterStock = beforeStock + qty;
    } else if (cleanMode === 'stock_out') {
      const qty = Math.floor(Number(quantity));
      if (!Number.isFinite(qty) || qty < 1) {
        return { ok: false, statusCode: 400, code: 'INVALID_QUANTITY', message: 'Số lượng xuất kho phải là số nguyên lớn hơn hoặc bằng 1.' };
      }
      if (qty > beforeStock) {
        return {
          ok: false,
          statusCode: 400,
          code: 'INSUFFICIENT_STOCK',
          message: `Không thể xuất ${qty} chiếc vì phân loại "${descriptor.variantLabel}" hiện chỉ còn ${beforeStock} chiếc trong kho.`
        };
      }
      afterStock = beforeStock - qty;
    } else {
      const tgt = Math.floor(Number(targetStock));
      if (!Number.isFinite(tgt) || tgt < 0) {
        return { ok: false, statusCode: 400, code: 'INVALID_TARGET_STOCK', message: 'Số lượng tồn kiểm kê phải là số nguyên lớn hơn hoặc bằng 0.' };
      }
      if (tgt === beforeStock) {
        return { ok: false, statusCode: 400, code: 'NO_STOCK_CHANGE', message: `Tồn kho "${descriptor.variantLabel}" hiện đã đúng bằng ${beforeStock}, không có thay đổi.` };
      }
      afterStock = tgt;
    }

    if (targetVariant) {
      targetVariant.stock = afterStock;
      prod.stock = prod.variants.reduce((sum, v) => sum + Math.max(0, Number(v.stock) || 0), 0);
      if (prod.hasSizes) {
        const orderedNames = Array.isArray(prod.sizes) ? prod.sizes.map(s => s && s.name).filter(Boolean) : [];
        prod.sizes = sizeCatalog.buildSizeSummaryFromVariants(prod.variants, orderedNames);
      }
    } else if (targetSizeObj) {
      targetSizeObj.stock = afterStock;
      prod.stock = prod.sizes.reduce((sum, s) => sum + Math.max(0, Number(s.stock) || 0), 0);
    } else {
      prod.stock = afterStock;
    }

    const prodAfter = Math.max(0, Math.round(Number(prod.stock) || 0));
    this.saveToFile();

    if (this.isMongoConnected()) {
      Product.findOneAndUpdate(
        toProductMongoQuery(prod),
        {
          $set: {
            stock: prod.stock,
            ...(Array.isArray(prod.variants) ? { variants: prod.variants } : {}),
            ...(Array.isArray(prod.sizes) ? { sizes: prod.sizes } : {})
          }
        },
        { returnDocument: 'after' }
      ).catch(err => console.error('[MongoDB Atlas Error adjustProductStock]:', err.message));
    }

    const actorInfo = this._resolveInventoryActor(actor, {
      actorType: 'admin',
      actorName: 'Quản trị viên',
      actorRole: 'admin'
    });

    const logEntry = inventoryLogStore.recordMovement({
      productId: String(prod.id || ''),
      productName: prod.name,
      productSlug: prod.slug || '',
      productImage: this._getProductPrimaryImage(prod),
      ...descriptor,
      movementType: cleanMode,
      quantityBefore: beforeStock,
      quantityAfter: afterStock,
      productStockBefore: prodBefore,
      productStockAfter: prodAfter,
      reason: cleanReason,
      referenceCode: String(referenceCode || '').trim().slice(0, 64),
      ...actorInfo
    });

    if (beforeStock <= 0 && afterStock > 0) {
      getStockAlertStore().scheduleRestockEvents([
        {
          product: prod,
          descriptor,
          beforeStock,
          afterStock,
          triggerSource: cleanMode
        }
      ]);
    }

    return { ok: true, product: prod, logEntry };
  }

  toggleProductVisibility(id) {
    const index = this.data.products.findIndex(p => p.id === id || String(p._id) === String(id));
    if (index === -1) return null;
    this.data.products[index].isHidden = !this.data.products[index].isHidden;
    this.saveToFile();

    if (this.isMongoConnected()) {
      Product.findOneAndUpdate(toProductMongoQuery(this.data.products[index]), { isHidden: this.data.products[index].isHidden })
        .then(doc => console.log(`[MongoDB Atlas] ✅ Cập nhật trạng thái ẩn/hiện sản phẩm: ${doc?.name}`))
        .catch(err => console.error('[MongoDB Atlas Error toggleProductVisibility]:', err.message));
    }

    if (!this.data.products[index].isHidden) {
      getStockAlertStore().scheduleProductAvailabilityCheck(this.data.products[index], 'product_unhide');
    }

    return this.data.products[index];
  }

  getTrashProducts() {
    return (this.data.products || [])
      .filter(p => p.isDeleted === true)
      .sort((a, b) => new Date(b.deletedAt || b.createdAt) - new Date(a.deletedAt || a.createdAt));
  }

  moveToTrashProduct(id) {
    const prod = this.getProductById(id);
    if (!prod) return { success: false, message: 'Không tìm thấy sản phẩm cần xóa.' };

    prod.isDeleted = true;
    prod.deletedAt = new Date().toISOString();
    this.saveToFile();

    if (this.isMongoConnected()) {
      Product.findOneAndUpdate(toProductMongoQuery(prod), { isDeleted: true, deletedAt: new Date() })
        .then(doc => console.log(`[MongoDB Atlas] 🗑️ Đã chuyển Sản phẩm ${doc?.name || id} vào Thùng Rác`))
        .catch(err => console.error('[MongoDB Atlas Error moveToTrashProduct]:', err.message));
    }

    return { success: true, message: `Đã chuyển sản phẩm "${prod.name}" vào Thùng Rác.`, product: prod };
  }

  restoreProduct(id) {
    const prod = this.getProductById(id);
    if (!prod) return { success: false, message: 'Không tìm thấy sản phẩm cần khôi phục.' };

    prod.isDeleted = false;
    prod.deletedAt = null;
    this.saveToFile();

    if (this.isMongoConnected()) {
      Product.findOneAndUpdate(toProductMongoQuery(prod), { isDeleted: false, deletedAt: null })
        .then(doc => console.log(`[MongoDB Atlas] 🔄 Đã khôi phục Sản phẩm ${doc?.name || id} từ Thùng Rác`))
        .catch(err => console.error('[MongoDB Atlas Error restoreProduct]:', err.message));
    }

    if (!prod.isHidden) {
      getStockAlertStore().scheduleProductAvailabilityCheck(prod, 'product_restore');
    }

    return { success: true, message: `Đã khôi phục sản phẩm "${prod.name}".`, product: prod };
  }

  emptyTrashProducts() {
    const trashList = this.getTrashProducts();
    const deleted = [];
    for (const p of trashList) {
      const ok = this.deleteProduct(p.id);
      if (ok) deleted.push(p);
    }
    return deleted;
  }

  deleteProduct(id) {
    const index = this.data.products.findIndex(p => p.id === id || String(p._id) === String(id));
    if (index === -1) return false;
    const deletedProduct = this.data.products[index];

    // Business Logic: Decrement Category itemCount
    if (deletedProduct && deletedProduct.category) {
      const cat = this.data.categories.find(c => c.id === deletedProduct.category || c.slug === deletedProduct.category || String(c._id) === String(deletedProduct.category));
      if (cat && cat.itemCount > 0) {
        cat.itemCount--;
        if (this.isMongoConnected()) {
          Category.findOneAndUpdate(toMongoQuery(cat.id || cat.slug), { $inc: { itemCount: -1 } })
            .catch(e => console.error('[MongoDB Atlas Error decrement Category itemCount]:', e.message));
        }
      }
    }

    this.data.products.splice(index, 1);
    this.saveToFile();

    if (this.isMongoConnected()) {
      Product.findOneAndDelete(toProductMongoQuery(deletedProduct))
        .then(doc => console.log(`[MongoDB Atlas] 🗑️ Đã xóa Sản phẩm khỏi MongoDB: ${doc?.name || id}`))
        .catch(err => console.error('[MongoDB Atlas Error deleteProduct]:', err.message));
    }

    return true;
  }

  // --- USERS ---
  findUserByEmail(email) {
    if (!email) return null;
    const clean = String(email).toLowerCase().trim();
    return this.data.users.find(u => u.email && u.email.toLowerCase().trim() === clean);
  }

  findUserByIdExact(id) {
    if (!id) return null;
    const strId = String(id).trim();
    if (!strId) return null;
    return this.data.users.find(u =>
      u && (
        (u.id && String(u.id) === strId) ||
        (u._id && String(u._id) === strId)
      )
    ) || null;
  }

  findUserById(id) {
    return this.findUserByIdExact(id);
  }

  findUserByGoogleId(googleId) {
    if (!googleId) return null;
    const clean = String(googleId).trim();
    return this.data.users.find(u => u.googleId && String(u.googleId).trim() === clean);
  }

  createUser(userData) {
    const { generateInitialsAvatar } = require('../utils/avatarHelper');
    const defaultAvatar = generateInitialsAvatar(userData.name || 'User');
    const mongoId = new mongoose.Types.ObjectId();
    const isGoogle = userData.authProvider === 'google' || Boolean(userData.googleId);
    const newUser = {
      id: userData.id || `user_${Date.now()}`,
      name: userData.name || 'Người Dùng Mới',
      role: userData.role || 'user',
      status: userData.status || 'active',
      authProvider: userData.authProvider || (isGoogle ? 'google' : 'local'),
      googleId: userData.googleId || '',
      phone: userData.phone || '',
      address: userData.address || '',
      avatar: userData.avatar || defaultAvatar,
      emailVerified: Boolean(userData.emailVerified || isGoogle),
      isDeleted: Boolean(userData.isDeleted),
      deletedAt: userData.deletedAt || null,
      createdAt: userData.createdAt || new Date(),
      lastLogin: userData.lastLogin || null,
      ...userData,
      email: userData.email ? String(userData.email).toLowerCase().trim() : '',
      _id: userData._id ? String(userData._id) : mongoId.toString()
    };
    if (!newUser.avatar) {
      newUser.avatar = defaultAvatar;
    }
    this.data.users.unshift(newUser);
    this.saveToFile();

    // MongoDB Atlas CRUD
    if (this.isMongoConnected()) {
      this.persistUserToMongo(newUser).catch(err =>
        console.error('[MongoDB Atlas Error createUser]:', err.message)
      );
    }

    return newUser;
  }

  async persistUserToMongo(user) {
    if (!user || !user.email) return null;
    if (!(await this.waitForMongoReady(4000))) return null;

    const cleanEmail = String(user.email).toLowerCase().trim();
    const isGoogle = user.authProvider === 'google' || Boolean(user.googleId);
    const mongoPayload = {
      id: user.id,
      name: user.name,
      email: cleanEmail,
      role: user.role || 'user',
      status: user.status || 'active',
      authProvider: user.authProvider || (isGoogle ? 'google' : 'local'),
      googleId: user.googleId || '',
      emailVerified: Boolean(user.emailVerified || isGoogle),
      phone: user.phone || '',
      address: user.address || '',
      avatar: user.avatar || '',
      isDeleted: Boolean(user.isDeleted),
      deletedAt: user.deletedAt || null,
      lastLogin: user.lastLogin || null,
      createdAt: user.createdAt || new Date()
    };
    if (user.password || !isGoogle) {
      mongoPayload.password = user.password;
    }

    const doc = await User.findOneAndUpdate(
      { email: cleanEmail },
      { $setOnInsert: mongoPayload },
      { upsert: true, returnDocument: 'after' }
    ).lean();

    if (doc) {
      user._id = doc._id.toString();
      if (!doc.id && user.id) {
        await User.updateOne({ _id: doc._id }, { $set: { id: user.id } });
      } else if (doc.id && doc.id !== user.id) {
        user.id = doc.id;
      }
      this.saveToFile();
    }
    return doc;
  }

  async upsertGoogleUser({ googleId = '', email = '', name = '', avatar = '', emailVerified = true } = {}) {
    const cleanEmail = String(email || '').toLowerCase().trim();
    const cleanGoogleId = String(googleId || '').trim();
    if (!cleanEmail) {
      throw new Error('Thiếu địa chỉ email từ tài khoản Google.');
    }

    await this.waitForMongoReady(4000);

    // 1. Lookup by googleId first, then email (RAM first, then direct MongoDB Atlas query)
    let user = (cleanGoogleId ? this.findUserByGoogleId(cleanGoogleId) : null) || this.findUserByEmail(cleanEmail);
    if (!user && this.isMongoConnected()) {
      const orQ = [];
      if (cleanGoogleId) orQ.push({ googleId: cleanGoogleId });
      orQ.push({ email: cleanEmail });
      const doc = await User.findOne({ $or: orQ }).lean();
      if (doc) {
        user = {
          ...doc,
          id: doc.id || doc._id.toString(),
          _id: doc._id.toString()
        };
        if (!this.findUserById(user.id)) {
          this.data.users.unshift(user);
          this.saveToFile();
        }
      }
    }

    let isNew = false;
    if (user) {
      if (user.status === 'locked') {
        return { locked: true, user, isNew: false };
      }

      const hasLocalPassword = Boolean(user.password && String(user.password).trim().length > 0);
      const updates = {
        lastLogin: new Date(),
        googleId: cleanGoogleId || user.googleId || '',
        emailVerified: Boolean(emailVerified || user.emailVerified || true)
      };
      // Preserve local password capability while linking Google SSO
      if (!hasLocalPassword) {
        updates.authProvider = 'google';
      }
      // Restore soft-deleted user cleanly instead of leaving a ghost account logged in
      if (user.isDeleted) {
        updates.isDeleted = false;
        updates.deletedAt = null;
      }
      if (
        avatar &&
        (!user.avatar ||
          user.avatar.startsWith('data:image/svg+xml') ||
          user.avatar.includes('unsplash.com') ||
          user.avatar.includes('googleusercontent.com'))
      ) {
        updates.avatar = avatar;
      }
      if (!user.name && name) {
        updates.name = String(name).trim();
      }

      const idx = this.data.users.findIndex(u => u === user || u.id === user.id || String(u._id) === String(user._id));
      if (idx !== -1) {
        this.data.users[idx] = { ...this.data.users[idx], ...updates, updatedAt: new Date() };
        user = this.data.users[idx];
      } else {
        user = { ...user, ...updates, updatedAt: new Date() };
        this.data.users.unshift(user);
      }
      this.saveToFile();

      if (this.isMongoConnected()) {
        try {
          const updatedDoc = await User.findOneAndUpdate(
            toUserMongoQuery(user),
            { $set: updates },
            { returnDocument: 'after' }
          ).lean();
          if (!updatedDoc) {
            await this.persistUserToMongo(user);
          } else {
            user._id = updatedDoc._id.toString();
            if (!updatedDoc.id && user.id) {
              await User.updateOne({ _id: updatedDoc._id }, { $set: { id: user.id } });
            }
          }
        } catch (err) {
          console.error('[MongoDB Atlas Error upsertGoogleUser update]:', err.message);
        }
      }
    } else {
      isNew = true;
      const { generateInitialsAvatar } = require('../utils/avatarHelper');
      const fallbackName = (name && String(name).trim()) || cleanEmail.split('@')[0];
      const defaultAvatar = avatar || generateInitialsAvatar(fallbackName);
      const mongoId = new mongoose.Types.ObjectId();

      const newUser = {
        id: `user_${Date.now()}`,
        _id: mongoId.toString(),
        name: fallbackName,
        email: cleanEmail,
        password: '',
        role: 'user',
        status: 'active',
        authProvider: 'google',
        googleId: cleanGoogleId,
        avatar: defaultAvatar,
        phone: '',
        address: '',
        emailVerified: Boolean(emailVerified),
        isDeleted: false,
        deletedAt: null,
        lastLogin: new Date(),
        createdAt: new Date()
      };

      if (this.isMongoConnected()) {
        try {
          const mongoPayload = {
            id: newUser.id,
            name: newUser.name,
            email: newUser.email,
            role: newUser.role,
            status: newUser.status,
            authProvider: 'google',
            googleId: newUser.googleId,
            avatar: newUser.avatar,
            phone: '',
            address: '',
            emailVerified: newUser.emailVerified,
            isDeleted: false,
            deletedAt: null,
            lastLogin: newUser.lastLogin,
            createdAt: newUser.createdAt
          };
          const doc = await User.findOneAndUpdate(
            { email: cleanEmail },
            { $setOnInsert: mongoPayload },
            { upsert: true, returnDocument: 'after' }
          ).lean();
          if (doc) {
            newUser._id = doc._id.toString();
            newUser.id = doc.id || doc._id.toString();
          }
        } catch (err) {
          console.error('[MongoDB Atlas Error upsertGoogleUser create]:', err.message);
        }
      }

      const existingIdx = this.data.users.findIndex(u =>
        (u.email && u.email.toLowerCase().trim() === cleanEmail) ||
        (cleanGoogleId && u.googleId === cleanGoogleId)
      );
      if (existingIdx !== -1) {
        this.data.users[existingIdx] = { ...this.data.users[existingIdx], ...newUser };
        user = this.data.users[existingIdx];
      } else {
        this.data.users.unshift(newUser);
        user = newUser;
      }
      this.saveToFile();
    }

    await this.reconcileUserOrders(user);
    return { locked: false, user, isNew };
  }

  async reconcileUserOrders(user) {
    if (!user || user.isDeleted || !user.email) return 0;
    const cleanEmail = String(user.email).toLowerCase().trim();
    if (!cleanEmail) return 0;

    const existingUserIds = new Set();
    for (const u of (this.data.users || [])) {
      if (u && u.id) existingUserIds.add(String(u.id));
      if (u && u._id) existingUserIds.add(String(u._id));
    }

    const canonicalUserId = String(user.id || user._id);
    const canonicalUserRef = user._id ? String(user._id) : canonicalUserId;
    const linkedCodes = [];

    for (const ord of (this.data.orders || [])) {
      if (!ord || ord.isDeleted) continue;
      const ordEmail = String(ord.customerEmail || '').toLowerCase().trim();
      if (ordEmail !== cleanEmail) continue;
      const currentUid = ord.userId ? String(ord.userId) : '';
      if (!currentUid || !existingUserIds.has(currentUid)) {
        ord.userId = canonicalUserId;
        ord.user = canonicalUserRef;
        if (ord.orderCode) linkedCodes.push(ord.orderCode);
      }
    }

    // Backfill empty or malformed phone / address from latest valid order belonging to this customer
    const ownedOrders = this.getOrdersByUserId(canonicalUserId);
    const vnMobileRe = /^0[35789][0-9]{8}$/;
    const normalizeMobile = (raw) => {
      let digits = String(raw ?? '').trim().replace(/[\s.\-()]/g, '');
      if (digits.startsWith('+84')) digits = '0' + digits.slice(3);
      else if (digits.startsWith('84') && digits.length >= 11) digits = '0' + digits.slice(2);
      return digits;
    };
    const profilePatch = {};
    if (!vnMobileRe.test(normalizeMobile(user.phone))) {
      const ordWithPhone = ownedOrders.find(o => vnMobileRe.test(normalizeMobile(o.customerPhone)));
      if (ordWithPhone) profilePatch.phone = normalizeMobile(ordWithPhone.customerPhone);
    }
    if (String(user.address || '').trim().length < 5) {
      const ordWithAddress = ownedOrders.find(o => String(o.shippingAddress || '').trim().length >= 5);
      if (ordWithAddress) profilePatch.address = String(ordWithAddress.shippingAddress).trim();
    }

    if (linkedCodes.length > 0 || Object.keys(profilePatch).length > 0) {
      if (Object.keys(profilePatch).length > 0) {
        Object.assign(user, profilePatch, { updatedAt: new Date() });
      }
      this.saveToFile();
    }

    if (this.isMongoConnected()) {
      if (linkedCodes.length > 0) {
        try {
          await Order.updateMany(
            { orderCode: { $in: linkedCodes } },
            { $set: { userId: canonicalUserId, user: canonicalUserRef } }
          );
          console.log(`[Order Reconcile] 🔗 Đã liên kết ${linkedCodes.length} đơn hàng (${linkedCodes.join(', ')}) cho ${cleanEmail}`);
        } catch (err) {
          console.error('[MongoDB Atlas Error reconcileUserOrders Order.updateMany]:', err.message);
        }
      }
      if (Object.keys(profilePatch).length > 0) {
        try {
          await User.findOneAndUpdate(toUserMongoQuery(user), { $set: profilePatch });
        } catch (err) {
          console.error('[MongoDB Atlas Error reconcileUserOrders User.update]:', err.message);
        }
      }
    }

    return linkedCodes.length;
  }

  async reconcileAllOrphanedOrders() {
    let totalLinked = 0;
    const customers = (this.data.users || []).filter(u => u && !u.isDeleted && u.role === 'user' && u.email);
    for (const u of customers) {
      totalLinked += await this.reconcileUserOrders(u);
    }
    return totalLinked;
  }

  updateUser(id, updateData) {
    const target = this.findUserById(id);
    const index = this.data.users.findIndex(u => u === target || u.id === id || String(u._id) === String(id));
    if (index === -1) return null;
    this.data.users[index] = {
      ...this.data.users[index],
      ...updateData,
      updatedAt: new Date()
    };
    this.saveToFile();

    if (this.isMongoConnected()) {
      User.findOneAndUpdate(toUserMongoQuery(this.data.users[index]), { $set: updateData }, { returnDocument: 'after' })
        .then(doc => {
          if (doc) console.log(`[MongoDB Atlas] ✅ Cập nhật Người dùng trong MongoDB: ${doc.email}`);
        })
        .catch(err => console.error('[MongoDB Atlas Error updateUser]:', err.message));
    }

    return this.data.users[index];
  }

  getTrashUsers() {
    return (this.data.users || [])
      .filter(u => u.isDeleted === true)
      .sort((a, b) => new Date(b.deletedAt || b.createdAt) - new Date(a.deletedAt || a.createdAt));
  }

  moveToTrashUser(id) {
    const user = this.findUserById(id);
    if (!user) return { success: false, message: 'Không tìm thấy tài khoản người dùng.' };

    if (user.role === 'admin' && (user.id === 'user_admin' || user.email === 'admin@atelier.vn')) {
      return { success: false, message: 'Không thể xóa tài khoản Quản trị viên hệ thống!' };
    }

    user.isDeleted = true;
    user.deletedAt = new Date().toISOString();
    this.saveToFile();

    if (this.isMongoConnected()) {
      User.findOneAndUpdate(toMongoQuery(id), { isDeleted: true, deletedAt: new Date() })
        .then(doc => console.log(`[MongoDB Atlas] 🗑️ Đã chuyển Người dùng ${doc?.email || id} vào Thùng Rác`))
        .catch(err => console.error('[MongoDB Atlas Error moveToTrashUser]:', err.message));
    }

    return { success: true, message: `Đã chuyển tài khoản ${user.name} (${user.email}) vào Thùng Rác.`, user };
  }

  restoreUser(id) {
    const user = this.findUserById(id);
    if (!user) return { success: false, message: 'Không tìm thấy tài khoản cần khôi phục.' };

    user.isDeleted = false;
    user.deletedAt = null;
    this.saveToFile();

    if (this.isMongoConnected()) {
      User.findOneAndUpdate(toMongoQuery(id), { isDeleted: false, deletedAt: null })
        .then(doc => console.log(`[MongoDB Atlas] 🔄 Đã khôi phục Người dùng ${doc?.email || id} từ Thùng Rác`))
        .catch(err => console.error('[MongoDB Atlas Error restoreUser]:', err.message));
    }

    return { success: true, message: `Đã khôi phục tài khoản ${user.name}.`, user };
  }

  emptyTrashUsers(scope = 'all') {
    let trashList = this.getTrashUsers();
    if (scope === 'staff') {
      trashList = trashList.filter(u => u.role !== 'user');
    } else if (scope === 'customer' || scope === 'user') {
      trashList = trashList.filter(u => u.role === 'user');
    }
    const deleted = [];
    for (const u of trashList) {
      const res = this.deleteUser(u.id);
      if (res && res.success) deleted.push(u);
    }
    return deleted;
  }

  deleteUser(id) {
    const target = this.findUserById(id);
    const index = this.data.users.findIndex(u => u === target || u.id === id || String(u._id) === String(id));
    if (index === -1) return { success: false, message: 'Không tìm thấy người dùng' };
    const deletedUser = this.data.users[index];

    const idCandidates = Array.from(new Set([
      String(id),
      deletedUser && deletedUser.id ? String(deletedUser.id) : '',
      deletedUser && deletedUser._id ? String(deletedUser._id) : ''
    ].filter(Boolean)));

    let detachedOrdersCount = 0;
    this.data.orders.forEach(order => {
      if (idCandidates.includes(String(order.userId || '')) || idCandidates.includes(String(order.user || ''))) {
        order.userId = null;
        order.user = null;
        detachedOrdersCount++;
      }
    });

    this.data.users.splice(index, 1);
    this.saveToFile();

    if (this.isMongoConnected()) {
      User.findOneAndDelete(toUserMongoQuery(deletedUser || id))
        .then(doc => console.log(`[MongoDB Atlas] 🗑️ Đã xóa Người dùng khỏi MongoDB: ${doc?.email || id}`))
        .catch(err => console.error('[MongoDB Atlas Error deleteUser]:', err.message));
      if (idCandidates.length > 0) {
        Order.updateMany(
          { $or: [{ userId: { $in: idCandidates } }, { user: { $in: idCandidates } }] },
          { $set: { userId: null, user: null } }
        ).catch(err => console.error('[MongoDB Atlas Error detachUserOrders]:', err.message));
      }
    }

    return { success: true, user: deletedUser, detachedOrdersCount };
  }

  toggleUserStatus(id) {
    const user = this.findUserById(id);
    if (!user) return null;
    user.status = user.status === 'locked' ? 'active' : 'locked';
    user.updatedAt = new Date();
    this.saveToFile();

    if (this.isMongoConnected()) {
      User.findOneAndUpdate(toMongoQuery(id), { status: user.status })
        .catch(err => console.error('[MongoDB Atlas Error toggleUserStatus]:', err.message));
    }

    return user;
  }

  getUserStats() {
    const allUsers = this.data.users || [];
    const users = allUsers.filter(u => !u.isDeleted);
    const total = users.length;
    const customers = users.filter(u => u.role === 'user').length;
    const admins = users.filter(u => u.role === 'admin').length;
    const managers = users.filter(u => u.role === 'manager').length;
    const support = users.filter(u => u.role === 'support').length;
    const googleUsers = users.filter(u => u.authProvider === 'google' || !!u.googleId).length;
    const lockedUsers = users.filter(u => u.status === 'locked').length;
    const activeUsers = users.filter(u => u.status !== 'locked').length;
    const trashCount = allUsers.filter(u => u.isDeleted === true).length;
    return {
      total,
      customers,
      admins,
      managers,
      support,
      googleUsers,
      lockedUsers,
      activeUsers,
      trashCount
    };
  }

  // --- CUSTOMER MANAGEMENT (CRM) ---
  getCustomerLoginProvider(user) {
    return user.authProvider === 'google' || user.googleId ? 'google' : 'local';
  }

  getCustomerUsers(options = {}) {
    const { search, status, authProvider, tier, includeDeleted = false } = options;
    const { getMembershipTier } = require('../utils/membershipHelper');
    const allOrders = (this.data.orders || []).filter(o => !o.isDeleted);
    
    // Group orders by user ID
    const userOrdersMap = {};
    allOrders.forEach(ord => {
      const keys = new Set();
      if (ord.userId) keys.add(String(ord.userId));
      if (ord.user) keys.add(String(ord.user));
      keys.forEach(uid => {
        if (!userOrdersMap[uid]) userOrdersMap[uid] = [];
        userOrdersMap[uid].push(ord);
      });
    });

    let list = (this.data.users || [])
      .filter(u => includeDeleted ? (u.role === 'user') : (!u.isDeleted && u.role === 'user'))
      .map(({ password, ...rest }) => {
        const seenOrderKeys = new Set();
        const uOrders = [];
        const addOrdersForKey = (uid) => {
          if (!uid || !userOrdersMap[uid]) return;
          for (const ord of userOrdersMap[uid]) {
            const oKey = String(ord.orderCode || ord.id || ord._id || '');
            if (oKey && seenOrderKeys.has(oKey)) continue;
            if (oKey) seenOrderKeys.add(oKey);
            uOrders.push(ord);
          }
        };
        addOrdersForKey(String(rest.id || ''));
        addOrdersForKey(String(rest._id || ''));
        const ordersCount = uOrders.length;
        const totalSpent = uOrders.reduce((sum, o) => {
          const wf = orderWorkflow.classifyOrder(o);
          if (!wf.isClosed && !wf.needsReconciliation && wf.effectiveStatus !== 'awaiting_payment' && (!wf.isOnline || wf.isPaid)) {
            return sum + (Number(o.totalAmount) || 0);
          }
          return sum;
        }, 0);
        const memTier = getMembershipTier({ ...rest, role: 'user' }, uOrders);
        return {
          status: 'active',
          authProvider: 'local',
          googleId: '',
          ...rest,
          ordersCount,
          totalSpent,
          tier: memTier
        };
      });

    if (search && search.trim()) {
      const q = removeVietnameseTones(search.toLowerCase());
      list = list.filter(u => {
        const name = removeVietnameseTones(u.name || '');
        const email = (u.email || '').toLowerCase();
        const phone = (u.phone || '').replace(/[^\d]/g, '');
        return name.includes(q) || email.includes(q) || phone.includes(q);
      });
    }

    if (status && status !== 'all') {
      list = list.filter(u => u.status === status);
    }

    if (authProvider && authProvider !== 'all') {
      list = list.filter(u => this.getCustomerLoginProvider(u) === authProvider);
    }

    if (tier && tier !== 'all') {
      list = list.filter(u => u.tier && u.tier.level === tier);
    }

    return list.sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
  }

  getCustomerStats() {
    const allUsers = this.data.users || [];
    const customers = allUsers.filter(u => !u.isDeleted && u.role === 'user');
    const { getMembershipTier } = require('../utils/membershipHelper');
    const allOrders = (this.data.orders || []).filter(o => !o.isDeleted);
    
    const userOrdersMap = {};
    let totalRevenue = 0;
    allOrders.forEach(ord => {
      const keys = new Set();
      if (ord.userId) keys.add(String(ord.userId));
      if (ord.user) keys.add(String(ord.user));
      keys.forEach(uid => {
        if (!userOrdersMap[uid]) userOrdersMap[uid] = [];
        userOrdersMap[uid].push(ord);
      });
      const wfOrd = orderWorkflow.classifyOrder(ord);
      if (!wfOrd.isClosed && !wfOrd.needsReconciliation && wfOrd.effectiveStatus !== 'awaiting_payment' && (!wfOrd.isOnline || wfOrd.isPaid)) {
        totalRevenue += (Number(ord.totalAmount) || 0);
      }
    });

    let vipCount = 0;
    let goldCount = 0;
    let silverCount = 0;
    let newMemberCount = 0;

    customers.forEach(c => {
      const seenOrderKeys = new Set();
      const uOrders = [];
      for (const uid of [String(c.id || ''), String(c._id || '')]) {
        if (!uid || !userOrdersMap[uid]) continue;
        for (const ord of userOrdersMap[uid]) {
          const oKey = String(ord.orderCode || ord.id || ord._id || '');
          if (oKey && seenOrderKeys.has(oKey)) continue;
          if (oKey) seenOrderKeys.add(oKey);
          uOrders.push(ord);
        }
      }
      const t = getMembershipTier(c, uOrders);
      if (t) {
        if (t.level === 'vip') vipCount++;
        else if (t.level === 'gold') goldCount++;
        else if (t.level === 'silver') silverCount++;
        else newMemberCount++;
      }
    });

    const total = customers.length;
    const active = customers.filter(u => u.status !== 'locked').length;
    const locked = customers.filter(u => u.status === 'locked').length;
    const googleUsers = customers.filter(u => this.getCustomerLoginProvider(u) === 'google').length;
    const trashCount = allUsers.filter(u => u.isDeleted === true && u.role === 'user').length;

    return {
      total,
      active,
      locked,
      googleUsers,
      trashCount,
      vipCount,
      goldCount,
      silverCount,
      newMemberCount,
      loyalCount: vipCount + goldCount + silverCount,
      totalOrders: allOrders.length,
      totalRevenue
    };
  }

  // --- STAFF MANAGEMENT (INTERNAL EMPLOYEES & RBAC) ---
  getStaffUsers(options = {}) {
    const { search, role, status, includeDeleted = false } = options;
    const roles = this.getRoles();

    let list = (this.data.users || [])
      .filter(u => includeDeleted ? (u.role !== 'user') : (!u.isDeleted && u.role !== 'user'))
      .map(({ password, ...rest }) => {
        const roleObj = roles.find(r => r.id === rest.role);
        const permissions = this.getRolePermissions(rest.role);
        return {
          status: 'active',
          authProvider: 'local',
          ...rest,
          roleName: roleObj ? roleObj.name : rest.role,
          badgeColor: roleObj ? roleObj.badgeColor : '#4338CA',
          roleDescription: roleObj ? roleObj.description : '',
          permissions
        };
      });

    if (search && search.trim()) {
      const q = removeVietnameseTones(search.toLowerCase());
      list = list.filter(u => {
        const name = removeVietnameseTones(u.name || '');
        const email = (u.email || '').toLowerCase();
        const phone = (u.phone || '').replace(/[^\d]/g, '');
        return name.includes(q) || email.includes(q) || phone.includes(q);
      });
    }

    if (role && role !== 'all') {
      list = list.filter(u => u.role === role);
    }

    if (status && status !== 'all') {
      list = list.filter(u => u.status === status);
    }

    return list.sort((a, b) => {
      const roleOrder = { admin: 1, manager: 2, support: 3 };
      const orderA = roleOrder[a.role] || 99;
      const orderB = roleOrder[b.role] || 99;
      if (orderA !== orderB) return orderA - orderB;
      return new Date(b.createdAt || 0) - new Date(a.createdAt || 0);
    });
  }

  getTrashStaff() {
    const roles = this.getRoles();
    return (this.data.users || [])
      .filter(u => u.isDeleted && u.role !== 'user')
      .map(({ password, ...rest }) => {
        const roleObj = roles.find(r => r.id === rest.role);
        const permissions = this.getRolePermissions(rest.role);
        return {
          status: 'deleted',
          authProvider: 'local',
          ...rest,
          roleName: roleObj ? roleObj.name : rest.role,
          badgeColor: roleObj ? roleObj.badgeColor : '#4338CA',
          roleDescription: roleObj ? roleObj.description : '',
          permissions
        };
      })
      .sort((a, b) => new Date(b.deletedAt || b.createdAt || 0) - new Date(a.deletedAt || a.createdAt || 0));
  }

  getStaffStats() {
    const allUsers = this.data.users || [];
    const staff = allUsers.filter(u => !u.isDeleted && u.role !== 'user');
    const trash = allUsers.filter(u => u.isDeleted && u.role !== 'user');
    const total = staff.length;
    const admins = staff.filter(u => u.role === 'admin').length;
    const managers = staff.filter(u => u.role === 'manager').length;
    const support = staff.filter(u => u.role === 'support').length;
    const custom = total - admins - managers - support;
    const active = staff.filter(u => u.status !== 'locked').length;
    const locked = staff.filter(u => u.status === 'locked').length;
    const trashCount = trash.length;

    return {
      total,
      admins,
      managers,
      support,
      custom,
      active,
      locked,
      trashCount
    };
  }

  // --- DYNAMIC RBAC: ROLES & PERMISSIONS ---
  getAllModules() {
    return SYSTEM_MODULES;
  }

  getRoles() {
    if (!this.data.roles || !this.data.roles.length) {
      this.data.roles = JSON.parse(JSON.stringify(DEFAULT_ROLES));
    }
    return this.data.roles;
  }

  getRoleById(roleId) {
    const roles = this.getRoles();
    return roles.find(r => r.id === roleId) || null;
  }

  getRolePermissions(roleId) {
    if (roleId === 'admin') {
      return SYSTEM_MODULES.map(m => m.id);
    }
    const role = this.getRoleById(roleId);
    return role ? (role.permissions || []) : [];
  }

  hasPermission(roleId, moduleName) {
    if (roleId === 'admin') return true;
    const permissions = this.getRolePermissions(roleId);
    return permissions.includes(moduleName);
  }

  getDefaultWorkspaceForRole(roleId) {
    if (!roleId || roleId === 'user') return '/profile';
    if (roleId === 'admin') return '/admin';

    // 1. If role has permission for dashboard -> /admin
    if (this.hasPermission(roleId, 'dashboard')) return '/admin';

    // 2. Order of priority for operational staff:
    // Support or Order staff -> /admin/orders
    if (this.hasPermission(roleId, 'orders')) return '/admin/orders';
    if (this.hasPermission(roleId, 'vouchers')) return '/admin/vouchers';
    // Warehouse / Product manager -> /admin/products
    if (this.hasPermission(roleId, 'products')) return '/admin/products';
    if (this.hasPermission(roleId, 'categories')) return '/admin/categories';
    if (this.hasPermission(roleId, 'contacts')) return '/admin/contacts';
    if (this.hasPermission(roleId, 'livechat')) return '/admin/live-chat';
    if (this.hasPermission(roleId, 'reviews')) return '/admin/reviews';
    if (this.hasPermission(roleId, 'blogs')) return '/admin/blogs';
    if (this.hasPermission(roleId, 'roles')) return '/admin/roles';
    if (this.hasPermission(roleId, 'users')) return '/admin/users';

    // Default fallback for internal staff
    return '/admin';
  }

  updateRolePermissions(roleId, permissions) {
    const roles = this.getRoles();
    const roleIndex = roles.findIndex(r => r.id === roleId);
    if (roleIndex === -1) {
      throw new Error(`Vai trò [${roleId}] không tồn tại.`);
    }

    if (roleId === 'admin') {
      roles[roleIndex].permissions = SYSTEM_MODULES.map(m => m.id);
    } else {
      const validModules = SYSTEM_MODULES.map(m => m.id);
      roles[roleIndex].permissions = Array.isArray(permissions) 
        ? permissions.filter(p => validModules.includes(p))
        : [];
    }

    this.data.roles = roles;
    this.saveToFile();
    return roles[roleIndex];
  }

  createRole({ id, name, description, badgeColor, permissions }) {
    const roles = this.getRoles();
    const cleanId = String(id).toLowerCase().trim().replace(/[^a-z0-9_-]/g, '');
    if (!cleanId) throw new Error('Mã vai trò không hợp lệ (chỉ gồm chữ thường, số, gạch nối).');
    if (roles.some(r => r.id === cleanId)) {
      throw new Error(`Mã vai trò [${cleanId}] đã tồn tại trong hệ thống.`);
    }

    const validModules = SYSTEM_MODULES.map(m => m.id);
    const newRole = {
      id: cleanId,
      name: (name || cleanId).trim(),
      description: (description || '').trim(),
      badgeColor: badgeColor || '#4F46E5',
      isSystem: false,
      permissions: Array.isArray(permissions) ? permissions.filter(p => validModules.includes(p)) : []
    };

    roles.push(newRole);
    this.data.roles = roles;
    this.saveToFile();
    return newRole;
  }

  deleteRole(roleId) {
    const roles = this.getRoles();
    const role = roles.find(r => r.id === roleId);
    if (!role) throw new Error(`Vai trò [${roleId}] không tồn tại.`);
    if (role.isSystem) throw new Error(`Không thể xóa vai trò hệ thống [${role.name}].`);

    this.data.users.forEach(u => {
      if (u.role === roleId) {
        u.role = 'user';
      }
    });

    this.data.roles = roles.filter(r => r.id !== roleId);
    this.saveToFile();
    return true;
  }

  resetDefaultPermissions() {
    const roles = this.getRoles();
    DEFAULT_ROLES.forEach(defRole => {
      const existing = roles.find(r => r.id === defRole.id);
      if (existing) {
        existing.permissions = [...defRole.permissions];
        existing.name = defRole.name;
        existing.description = defRole.description;
        existing.badgeColor = defRole.badgeColor;
      } else {
        roles.push(JSON.parse(JSON.stringify(defRole)));
      }
    });

    this.data.roles = roles;
    this.saveToFile();
    return this.data.roles;
  }

  getAllUsers(options = {}) {
    const { search, role, status, includeDeleted = false } = options;
    let list = (this.data.users || [])
      .filter(u => includeDeleted ? true : !u.isDeleted)
      .map(({ password, ...rest }) => ({
      status: 'active',
      authProvider: 'local',
      googleId: '',
      ...rest
    }));

    if (search && search.trim()) {
      const q = removeVietnameseTones(search.toLowerCase());
      list = list.filter(u => {
        const name = removeVietnameseTones(u.name || '');
        const email = (u.email || '').toLowerCase();
        const phone = (u.phone || '').replace(/[^\d]/g, '');
        return name.includes(q) || email.includes(q) || phone.includes(q);
      });
    }

    if (role && role !== 'all') {
      list = list.filter(u => u.role === role);
    }

    if (status && status !== 'all') {
      list = list.filter(u => u.status === status);
    }

    return list;
  }

  // --- ORDERS ---
  expireStaleUnpaidOrders({ force = false } = {}) {
    if (this._expiringStaleOrders) return 0;
    const nowMs = Date.now();
    if (!force && this._lastExpiryCheckAt && (nowMs - this._lastExpiryCheckAt) < 15000) return 0;
    this._lastExpiryCheckAt = nowMs;
    this._expiringStaleOrders = true;
    let expiredCount = 0;

    try {
      const ttlMin = checkoutGuardService.getCheckoutGuardConfig().reservationTtlMin || 15;
      const hasLiveVnpay = Boolean(
        (process.env.VNPAY_TMN_CODE || '').trim() &&
        (process.env.VNPAY_HASH_SECRET || '').trim()
      );
      const staleOrders = (this.data.orders || []).filter(o =>
        !o.isDeleted &&
        ['awaiting_payment', 'pending'].includes(o.orderStatus) &&
        o.paymentStatus === 'unpaid' &&
        o.paymentMethod !== 'cod' &&
        !o.transferDeclaredAt &&
        !o.paymentReviewFlag &&
        o.paymentExpiresAt &&
        new Date(o.paymentExpiresAt).getTime() <= nowMs
      );

      for (const ord of staleOrders) {
        const hasUncertainVnpayPending = hasLiveVnpay &&
          ord.paymentMethod === 'vnpay' &&
          Array.isArray(ord.paymentAttempts) &&
          ord.paymentAttempts.some(a => a && a.status === 'pending');

        const res = hasUncertainVnpayPending
          ? this.expireOrder(ord.id || ord.orderCode, {
              uncertainPayment: true,
              reason: `Hết hạn ${ttlMin} phút nhưng giao dịch VNPAY trước đó chưa rõ kết quả. Đưa vào Chờ đối soát.`
            })
          : this.expireOrder(ord.id || ord.orderCode, {
              reason: `Hết thời gian giữ đơn (${ttlMin} phút) mà chưa nhận được thanh toán.`
            });
        if (res && res.success) {
          expiredCount++;
        }
      }
    } finally {
      this._expiringStaleOrders = false;
    }
    return expiredCount;
  }

  getAllOrders(includeDeleted = false) {
    this.expireStaleUnpaidOrders();
    const list = includeDeleted ? this.data.orders : this.data.orders.filter(o => !o.isDeleted);
    return [...list].sort((a, b) => (Date.parse(b.createdAt) || 0) - (Date.parse(a.createdAt) || 0));
  }

  getTrashOrders() {
    return this.data.orders
      .filter(o => o.isDeleted === true)
      .sort((a, b) => new Date(b.deletedAt || b.createdAt) - new Date(a.deletedAt || a.createdAt));
  }

  getOrdersByUserId(userId) {
    if (!userId) return [];
    this.expireStaleUnpaidOrders();
    const resolvedUser = this.findUserByIdExact(userId);
    const matchIds = new Set([String(userId)]);
    if (resolvedUser) {
      if (resolvedUser.id) matchIds.add(String(resolvedUser.id));
      if (resolvedUser._id) matchIds.add(String(resolvedUser._id));
    }
    const seen = new Set();
    return this.data.orders
      .filter(o => {
        if (!o || o.isDeleted) return false;
        const hitsId = matchIds.has(String(o.userId || '')) || matchIds.has(String(o.user || ''));
        if (!hitsId) return false;
        const key = String(o.orderCode || o.id || '');
        if (key && seen.has(key)) return false;
        if (key) seen.add(key);
        return true;
      })
      .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  }

  getOrderById(id) {
    if (!id) return null;
    this.expireStaleUnpaidOrders();
    const strId = String(id).trim();
    return this.data.orders.find(o =>
      o.id === strId ||
      o.orderCode === strId ||
      String(o._id) === strId
    ) || null;
  }

  findOrderByIdempotencyKey(key) {
    const cleanKey = String(key || '').trim();
    if (!cleanKey) return null;
    return this.data.orders.find(o =>
      !o.isDeleted &&
      o.idempotencyKey &&
      o.idempotencyKey === cleanKey
    ) || null;
  }

  findOrderByTxnRef(txnRef) {
    const cleanRef = String(txnRef || '').trim();
    if (!cleanRef) return null;
    this.expireStaleUnpaidOrders();

    // 1. Exact match against stored paymentAttempts
    const exact = this.data.orders.find(o =>
      Array.isArray(o.paymentAttempts) && o.paymentAttempts.some(a => a && a.txnRef === cleanRef)
    );
    if (exact) return exact;

    // 2. Fallback only for legacy orders created before paymentAttempts tracking
    const orderCode = cleanRef.split('_')[0];
    if (!orderCode) return null;
    return this.data.orders.find(o =>
      (o.orderCode === orderCode || o.id === orderCode) &&
      (!Array.isArray(o.paymentAttempts) || o.paymentAttempts.length === 0)
    ) || null;
  }

  _enqueueOrderMongoOp(orderKey, taskFn) {
    const key = String(orderKey || '').trim();
    if (!key || typeof taskFn !== 'function') return Promise.resolve();
    if (!this._orderMongoQueue) this._orderMongoQueue = new Map();
    const prev = this._orderMongoQueue.get(key) || Promise.resolve();
    const next = prev
      .then(() => taskFn())
      .catch(err => console.error(`[MongoDB Order Queue Error ${key}]:`, err?.message || err));
    this._orderMongoQueue.set(key, next);
    next.finally(() => {
      if (this._orderMongoQueue.get(key) === next) {
        this._orderMongoQueue.delete(key);
      }
    });
    return next;
  }

  async ensureOrderLoaded({ orderCode = '', txnRef = '', strictTxnRef = false } = {}) {
    if (this.mongoReadyPromise) {
      await Promise.race([
        this.mongoReadyPromise.catch(() => false),
        new Promise(resolve => setTimeout(resolve, 5000))
      ]);
    }

    const cleanTxnRef = String(txnRef || '').trim();
    const cleanCode = String(orderCode || '').trim();

    if (cleanTxnRef) {
      const cachedByTxn = this.findOrderByTxnRef(cleanTxnRef);
      if (cachedByTxn) return cachedByTxn;
    }
    if (!strictTxnRef && cleanCode) {
      const cachedByCode = this.getOrderById(cleanCode);
      if (cachedByCode) return cachedByCode;
    }

    if (!this.isMongoConnected()) {
      return null;
    }

    let doc = null;
    try {
      if (cleanTxnRef) {
        doc = await Order.findOne({ 'paymentAttempts.txnRef': cleanTxnRef }).lean();
        if (!doc && strictTxnRef) {
          const fallbackCode = cleanTxnRef.split('_')[0];
          if (fallbackCode) {
            doc = await Order.findOne({
              $or: [{ orderCode: fallbackCode }, { id: fallbackCode }]
            }).lean();
            // Verify legacy condition in JS to keep query simple & compatible with Mongoose
            if (doc && Array.isArray(doc.paymentAttempts) && doc.paymentAttempts.length > 0) {
              doc = null;
            }
          }
        }
      }
      if (!doc && !strictTxnRef && cleanCode) {
        const orConds = [{ orderCode: cleanCode }, { id: cleanCode }];
        if (mongoose.Types.ObjectId.isValid(cleanCode) && String(new mongoose.Types.ObjectId(cleanCode)) === cleanCode) {
          orConds.push({ _id: new mongoose.Types.ObjectId(cleanCode) });
        }
        doc = await Order.findOne({ $or: orConds }).lean();
      }
    } catch (err) {
      console.error('[MongoDB ensureOrderLoaded Error]:', err.message);
      return null;
    }

    if (!doc) return null;

    const hydrated = {
      ...doc,
      id: doc.id || doc._id.toString(),
      _id: doc._id.toString(),
      items: Array.isArray(doc.items) ? doc.items : []
    };
    const existingIdx = this.data.orders.findIndex(o =>
      (hydrated.id && o.id === hydrated.id) ||
      (hydrated.orderCode && o.orderCode === hydrated.orderCode)
    );
    if (existingIdx !== -1) {
      this.data.orders[existingIdx] = { ...this.data.orders[existingIdx], ...hydrated };
      return this.data.orders[existingIdx];
    }
    this.data.orders.unshift(hydrated);
    this.saveToFile();
    return hydrated;
  }

  createOrder(orderData) {
    const subtotal = orderData.subtotal !== undefined ? Number(orderData.subtotal) : (
      (orderData.items && Array.isArray(orderData.items)) ? orderData.items.reduce((s, it) => s + (Number(it.price) || 0) * (Number(it.quantity) || 1), 0) : 0
    );
    const shippingFee = Number(orderData.shippingFee) || 0;
    const discountAmount = Math.max(0, Number(orderData.discountAmount) || 0);
    const memberDiscountAmount = Math.max(0, Number(orderData.memberDiscountAmount) || 0);
    const memberDiscountPercent = Math.max(0, Number(orderData.memberDiscountPercent) || 0);
    const membershipTierLevel = String(orderData.membershipTierLevel || '').trim();
    const membershipTierName = String(orderData.membershipTierName || '').trim();
    const totalAmount = orderData.totalAmount !== undefined 
      ? Number(orderData.totalAmount) 
      : Math.max(0, subtotal - memberDiscountAmount - discountAmount) + shippingFee;

    const candidate = typeof orderData.reservedOrderCode === 'string' ? orderData.reservedOrderCode.trim().toUpperCase() : '';
    const orderCode = isValidOrderCode(candidate) && !this.data.orders.some(o => o.orderCode === candidate)
      ? candidate
      : generateSecureOrderCode(this.data.orders);

    const allowedMethods = ['cod', 'bank_transfer', 'vnpay'];
    const safePaymentMethod = allowedMethods.includes(orderData.paymentMethod) ? orderData.paymentMethod : 'cod';
    const ttlMin = checkoutGuardService.getCheckoutGuardConfig().reservationTtlMin;
    const initialOrderStatus = orderData.orderStatus || (safePaymentMethod === 'cod' ? 'pending' : 'awaiting_payment');
    const baseOrderId = `ord_${Date.now()}`;
    const orderId = this.data.orders.some(o => o.id === baseOrderId)
      ? `${baseOrderId}_${randomUUID().slice(0, 4)}`
      : baseOrderId;
    const normalizedUserId = orderData.userId ? String(orderData.userId).trim() : null;

    const newOrder = {
      id: orderId,
      shippingFee,
      subtotal,
      discountAmount,
      voucherCode: orderData.voucherCode || '',
      membershipTierLevel,
      membershipTierName,
      memberDiscountPercent,
      memberDiscountAmount,
      idempotencyKey: orderData.idempotencyKey ? String(orderData.idempotencyKey).trim() : '',
      paymentAttempts: Array.isArray(orderData.paymentAttempts) ? orderData.paymentAttempts : [],
      paymentReviewFlag: '',
      paymentReviewNote: '',
      inventoryReleased: false,
      cancelledAt: null,
      cancelledBy: '',
      cancelledByName: '',
      cancelReason: '',
      expiredAt: null,
      reconcileReason: '',
      clientIp: orderData.clientIp ? String(orderData.clientIp).trim() : '',
      createdAt: new Date(),
      ...orderData,
      id: orderId,
      userId: normalizedUserId,
      orderCode,
      paymentMethod: safePaymentMethod,
      paymentStatus: 'unpaid',
      orderStatus: initialOrderStatus,
      paymentSubMethod: orderData.paymentSubMethod || '',
      paymentGateway: orderData.paymentGateway || '',
      paymentTransactionNo: '',
      paymentBankCode: orderData.paymentBankCode || '',
      transferDeclaredAt: null,
      paidAt: null,
      completedAt: null,
      refundStatus: 'none',
      refundedAmount: 0,
      lastRefundAt: null,
      lastRefundRef: '',
      lastRefundChannel: '',
      paymentExpiresAt: safePaymentMethod !== 'cod'
        ? (orderData.paymentExpiresAt || new Date(Date.now() + ttlMin * 60 * 1000).toISOString())
        : null,
      paymentErrorMessage: '',
      totalAmount,
      isDeleted: false,
      deletedAt: null
    };
    delete newOrder.reservedOrderCode;
    this.data.orders.unshift(newOrder);

    // Tự động trừ tồn kho và cập nhật lượt đã bán cho từng sản phẩm trong đơn hàng (RAM + store.json + MongoDB Atlas)
    if (newOrder.items && Array.isArray(newOrder.items)) {
      const reserveActor = {
        actorType: 'customer',
        actorId: newOrder.userId ? String(newOrder.userId) : 'guest',
        actorName: String(newOrder.customerName || (newOrder.userId ? 'Khách thành viên' : 'Khách vãng lai')),
        actorRole: newOrder.userId ? 'user' : 'guest'
      };
      const reserveReason = safePaymentMethod === 'cod'
        ? `Giữ hàng cho đơn COD ${orderCode}.`
        : `Tạm giữ tồn kho chờ thanh toán ${safePaymentMethod === 'vnpay' ? 'VNPAY' : 'VietQR'} (tối đa ${ttlMin} phút).`;

      for (const item of newOrder.items) {
        const prodId = item.productId || item.id;
        const qty = Number(item.quantity) || 1;
        const prod = this.getProductById(prodId);
        if (prod) {
          const prodBefore = Math.max(0, Math.round(Number(prod.stock) || 0));
          let skuBefore = prodBefore;
          let skuAfter = prodBefore;
          let descriptor = {
            stockScope: 'product',
            variantId: '',
            variantSku: '',
            colorName: '',
            sizeName: '',
            variantLabel: sizeCatalog.formatVariantSummary({ color: item.color, size: item.size }) || 'Mặc định'
          };

          if (prod.hasVariants && prod.variants && Array.isArray(prod.variants) && prod.variants.length > 0) {
            const matchedSku = sizeCatalog.resolveProductSkuSelection(prod, {
              variantId: item.variantId,
              color: item.color,
              size: item.size
            });
            const matchingVar = (matchedSku && matchedSku.variant) || prod.variants.find(v =>
              (item.variantId && v.id === item.variantId) ||
              (item.color && v.name && v.name.toLowerCase().trim() === item.color.toLowerCase().trim())
            );
            if (matchingVar && matchingVar.stock !== undefined) {
              skuBefore = Math.max(0, Math.round(Number(matchingVar.stock) || 0));
              matchingVar.stock = Math.max(0, Number(matchingVar.stock) - qty);
              skuAfter = Math.max(0, Math.round(Number(matchingVar.stock) || 0));
              descriptor = this._buildVariantDescriptor(matchingVar);
            }
            prod.stock = prod.variants.reduce((sum, v) => sum + Math.max(0, Number(v.stock) || 0), 0);
            if (prod.hasSizes) {
              const orderedNames = Array.isArray(prod.sizes) ? prod.sizes.map(s => s && s.name).filter(Boolean) : [];
              prod.sizes = sizeCatalog.buildSizeSummaryFromVariants(prod.variants, orderedNames);
            }
          } else if (prod.hasSizes && Array.isArray(prod.sizes) && prod.sizes.length > 0) {
            const itemSizeNorm = sizeCatalog.normalizeKey(item.size || '');
            const matchingSize = prod.sizes.find(s => s && sizeCatalog.normalizeKey(s.name) === itemSizeNorm);
            if (matchingSize && matchingSize.stock !== undefined) {
              skuBefore = Math.max(0, Math.round(Number(matchingSize.stock) || 0));
              matchingSize.stock = Math.max(0, Number(matchingSize.stock) - qty);
              skuAfter = Math.max(0, Math.round(Number(matchingSize.stock) || 0));
              const cleanSz = String(matchingSize.name || item.size || '').trim();
              descriptor = {
                stockScope: 'size',
                variantId: '',
                variantSku: String(matchingSize.sku || ''),
                colorName: '',
                sizeName: cleanSz,
                variantLabel: cleanSz ? `Size ${cleanSz}` : 'Size mặc định'
              };
            }
            prod.stock = prod.sizes.reduce((sum, s) => sum + Math.max(0, Number(s.stock) || 0), 0);
          } else if (prod.stock !== undefined) {
            skuBefore = prodBefore;
            prod.stock = Math.max(0, Number(prod.stock) - qty);
            skuAfter = Math.max(0, Math.round(Number(prod.stock) || 0));
            descriptor = {
              stockScope: 'product',
              variantId: '',
              variantSku: '',
              colorName: '',
              sizeName: '',
              variantLabel: 'Mặc định'
            };
          }
          const prodAfter = Math.max(0, Math.round(Number(prod.stock) || 0));
          prod.soldCount = (Number(prod.soldCount) || 0) + qty;
          inventoryLogStore.recordMovement({
            productId: String(prod.id || ''),
            productName: prod.name,
            productSlug: prod.slug || '',
            productImage: this._getProductPrimaryImage(prod),
            ...descriptor,
            movementType: 'order_reserve',
            quantityBefore: skuBefore,
            quantityAfter: skuAfter,
            productStockBefore: prodBefore,
            productStockAfter: prodAfter,
            reason: reserveReason,
            orderId: newOrder.id,
            orderCode: newOrder.orderCode,
            referenceCode: newOrder.orderCode,
            ...reserveActor
          });
          if (this.isMongoConnected()) {
            Product.findOneAndUpdate(
              toProductMongoQuery(prod),
              {
                stock: prod.stock,
                soldCount: prod.soldCount,
                ...(Array.isArray(prod.variants) ? { variants: prod.variants } : {}),
                ...(Array.isArray(prod.sizes) ? { sizes: prod.sizes } : {})
              }
            ).catch(err => console.error('[MongoDB Atlas Error syncStock createOrder]:', err.message));
          }
        }
      }
    }

    this.saveToFile();

    // MongoDB Atlas CRUD: Create Order document AND OrderItem relational documents (FIFO queued per orderCode)
    if (this.isMongoConnected()) {
      const orderMongoId = new mongoose.Types.ObjectId();
      const orderSnapshot = {
        ...newOrder,
        _id: orderMongoId,
        user: newOrder.userId || null,
        userId: newOrder.userId || null
      };
      this._enqueueOrderMongoOp(newOrder.orderCode || newOrder.id, async () => {
        try {
          const createdDoc = await Order.create(orderSnapshot);
          console.log(`[MongoDB Atlas] ✅ Đã lưu Đơn hàng mới vào MongoDB: ${createdDoc.orderCode} (ID: ${createdDoc._id})`);
          if (orderSnapshot.items && Array.isArray(orderSnapshot.items)) {
            for (const item of orderSnapshot.items) {
              await OrderItem.create({
                order: createdDoc._id,
                orderId: orderSnapshot.id,
                orderCode: createdDoc.orderCode,
                product: item.productId,
                productId: item.productId,
                productName: item.productName,
                price: item.price,
                quantity: item.quantity,
                color: item.color || 'Tiêu chuẩn',
                size: item.size || '',
                variantId: item.variantId || '',
                image: item.image || ''
              });
            }
            console.log(`[MongoDB Atlas] ✅ Đã tạo ${orderSnapshot.items.length} OrderItems trong MongoDB`);
          }
        } catch (err) {
          console.error('[MongoDB Atlas Error createOrder]:', err.message);
        }
      });
    }

    try {
      getNotificationStore().notifyOrderPlaced(newOrder);
    } catch (e) {}

    return newOrder;
  }

  _syncOrderFieldsMongo(order, fields) {
    if (!this.isMongoConnected() || !order) return;
    const strId = String(order.id || order.orderCode).trim();
    const queueKey = order.orderCode || strId;
    const fieldPayload = { ...fields };
    this._enqueueOrderMongoOp(queueKey, async () => {
      try {
        await Order.findOneAndUpdate(
          { $or: [{ id: strId }, { orderCode: order.orderCode }, ...(mongoose.Types.ObjectId.isValid(strId) ? [{ _id: new mongoose.Types.ObjectId(strId) }] : [])] },
          fieldPayload,
          { returnDocument: 'after' }
        );
      } catch (err) {
        console.error('[MongoDB Atlas Error syncOrderFields]:', err.message);
      }
    });
  }

  recordPaymentAttempt(orderId, attempt = {}) {
    const order = this.getOrderById(orderId);
    if (!order || !attempt.txnRef) return null;
    if (!Array.isArray(order.paymentAttempts)) order.paymentAttempts = [];

    const nowIso = new Date().toISOString();
    const record = {
      txnRef: String(attempt.txnRef).trim(),
      bankCode: String(attempt.bankCode || ''),
      subMethod: String(attempt.subMethod || ''),
      amount: Math.round(Number(attempt.amount ?? order.totalAmount) || 0),
      vnpCreateDate: String(attempt.vnpCreateDate || ''),
      vnpExpireDate: String(attempt.vnpExpireDate || ''),
      paymentUrl: String(attempt.paymentUrl || ''),
      status: String(attempt.status || 'pending'),
      responseCode: String(attempt.responseCode || ''),
      transactionStatus: String(attempt.transactionStatus || ''),
      transactionNo: String(attempt.transactionNo || ''),
      payDate: String(attempt.payDate || ''),
      createdAt: nowIso,
      updatedAt: nowIso
    };

    const existingIdx = order.paymentAttempts.findIndex(a => a && a.txnRef === record.txnRef);
    if (existingIdx !== -1) {
      order.paymentAttempts[existingIdx] = { ...order.paymentAttempts[existingIdx], ...record };
    } else {
      order.paymentAttempts.push(record);
    }

    this.saveToFile();
    this._syncOrderFieldsMongo(order, { paymentAttempts: order.paymentAttempts });
    return record;
  }

  updatePaymentAttempt(orderId, txnRef, updates = {}) {
    const order = this.getOrderById(orderId);
    const cleanRef = String(txnRef || '').trim();
    if (!order || !cleanRef) return null;
    if (!Array.isArray(order.paymentAttempts)) order.paymentAttempts = [];

    const nowIso = new Date().toISOString();
    const idx = order.paymentAttempts.findIndex(a => a && a.txnRef === cleanRef);
    if (idx !== -1) {
      order.paymentAttempts[idx] = {
        ...order.paymentAttempts[idx],
        ...updates,
        updatedAt: nowIso
      };
    } else {
      order.paymentAttempts.push({
        txnRef: cleanRef,
        bankCode: String(updates.bankCode || ''),
        subMethod: String(updates.subMethod || ''),
        amount: Math.round(Number(order.totalAmount) || 0),
        vnpCreateDate: '',
        vnpExpireDate: '',
        paymentUrl: '',
        status: String(updates.status || 'pending'),
        responseCode: String(updates.responseCode || ''),
        transactionStatus: String(updates.transactionStatus || ''),
        transactionNo: String(updates.transactionNo || ''),
        payDate: String(updates.payDate || ''),
        createdAt: nowIso,
        updatedAt: nowIso
      });
    }

    this.saveToFile();
    this._syncOrderFieldsMongo(order, { paymentAttempts: order.paymentAttempts });
    return order;
  }

  confirmOrderPaymentAtomic(orderId, { txnRef = '', paymentUpdates = {}, clearReview = false } = {}) {
    const order = this.getOrderById(orderId);
    if (!order) return { ok: false, reason: 'not_found' };
    if (order.paymentStatus === 'paid') return { ok: false, reason: 'already_paid', order };
    if (['cancelled', 'expired'].includes(order.orderStatus)) {
      return { ok: false, reason: order.orderStatus, order };
    }

    const nextOrderStatus = ['awaiting_payment', 'reconciling'].includes(order.orderStatus)
      ? 'pending'
      : order.orderStatus;
    const shouldClearReview = Boolean(
      clearReview ||
      order.paymentReviewFlag === 'expired_uncertain_payment' ||
      order.orderStatus === 'reconciling'
    );

    const mergedUpdates = {
      ...paymentUpdates,
      paymentStatus: 'paid',
      paidAt: paymentUpdates.paidAt || new Date().toISOString(),
      paymentExpiresAt: null,
      paymentErrorMessage: '',
      reconcileReason: '',
      ...(shouldClearReview ? { paymentReviewFlag: '', paymentReviewNote: '' } : {}),
      orderStatus: nextOrderStatus
    };

    Object.entries(mergedUpdates).forEach(([k, v]) => {
      if (v !== undefined) order[k] = v;
    });

    if (txnRef) {
      const cleanRef = String(txnRef).trim();
      if (!Array.isArray(order.paymentAttempts)) order.paymentAttempts = [];
      const nowIso = new Date().toISOString();
      const idx = order.paymentAttempts.findIndex(a => a && a.txnRef === cleanRef);
      const attemptPatch = {
        status: 'paid',
        responseCode: '00',
        transactionStatus: '00',
        transactionNo: String(paymentUpdates.paymentTransactionNo || ''),
        bankCode: String(paymentUpdates.paymentBankCode || ''),
        payDate: String(paymentUpdates.payDate || ''),
        updatedAt: nowIso
      };
      if (idx !== -1) {
        order.paymentAttempts[idx] = { ...order.paymentAttempts[idx], ...attemptPatch };
      } else {
        order.paymentAttempts.push({
          txnRef: cleanRef,
          subMethod: String(paymentUpdates.paymentSubMethod || ''),
          amount: Math.round(Number(order.totalAmount) || 0),
          createdAt: nowIso,
          ...attemptPatch
        });
      }
      mergedUpdates.paymentAttempts = order.paymentAttempts;
    }

    this.saveToFile();

    if (this.isMongoConnected()) {
      const strId = String(order.id || order.orderCode).trim();
      const queueKey = order.orderCode || strId;
      const updatesSnapshot = { ...mergedUpdates };
      this._enqueueOrderMongoOp(queueKey, async () => {
        try {
          await Order.findOneAndUpdate(
            {
              $or: [{ id: strId }, { orderCode: order.orderCode }, ...(mongoose.Types.ObjectId.isValid(strId) ? [{ _id: new mongoose.Types.ObjectId(strId) }] : [])],
              paymentStatus: 'unpaid',
              orderStatus: { $nin: ['cancelled', 'expired'] }
            },
            updatesSnapshot,
            { returnDocument: 'after' }
          );
        } catch (err) {
          console.error('[MongoDB Atlas Error confirmOrderPaymentAtomic]:', err.message);
        }
      });
    }

    try {
      getNotificationStore().notifyOrderPaymentConfirmed(order);
    } catch (e) {}

    return { ok: true, order };
  }

  flagOrderPaymentForReview(orderId, { flag = '', note = '', txnRef = '', attemptUpdates = {} } = {}) {
    const order = this.getOrderById(orderId);
    if (!order) return null;

    if (flag) order.paymentReviewFlag = flag;
    if (note) {
      order.paymentReviewNote = order.paymentReviewNote
        ? `${order.paymentReviewNote} | ${note}`
        : note;
    }

    if (txnRef) {
      const cleanRef = String(txnRef).trim();
      if (!Array.isArray(order.paymentAttempts)) order.paymentAttempts = [];
      const nowIso = new Date().toISOString();
      const idx = order.paymentAttempts.findIndex(a => a && a.txnRef === cleanRef);
      if (idx !== -1) {
        order.paymentAttempts[idx] = { ...order.paymentAttempts[idx], ...attemptUpdates, updatedAt: nowIso };
      } else {
        order.paymentAttempts.push({
          txnRef: cleanRef,
          amount: Math.round(Number(order.totalAmount) || 0),
          createdAt: nowIso,
          updatedAt: nowIso,
          ...attemptUpdates
        });
      }
    }

    this.saveToFile();
    this._syncOrderFieldsMongo(order, {
      paymentReviewFlag: order.paymentReviewFlag,
      paymentReviewNote: order.paymentReviewNote,
      paymentAttempts: order.paymentAttempts || []
    });
    return order;
  }

  updateOrderStatus(orderId, newStatus, actorOpts = {}) {
    const order = this.getOrderById(orderId);
    if (!order) return null;

    const transition = orderWorkflow.validateStatusTransition(order, newStatus);
    if (!transition.allowed) {
      return {
        blockedLocked: Boolean(transition.blockedLocked),
        blockedUnpaid: Boolean(transition.blockedUnpaid),
        blockedTransition: Boolean(transition.blockedTransition),
        unchanged: Boolean(transition.unchanged),
        code: transition.code,
        currentStatus: transition.currentStatus,
        targetStatus: transition.targetStatus,
        allowedNext: transition.allowedNext,
        message: transition.message
      };
    }

    // Nếu cập nhật sang 'cancelled', điều hướng qua cancelOrder để hoàn trả kho & voucher đúng 1 lần
    if (newStatus === 'cancelled') {
      const cancelRes = this.cancelOrder(orderId, { isStaff: true, ...actorOpts });
      return cancelRes.success ? cancelRes.order : null;
    }

    order.orderStatus = newStatus;
    if (newStatus === 'completed') {
      order.paymentStatus = 'paid';
      const nowIso = new Date().toISOString();
      if (!order.paidAt) order.paidAt = nowIso;
      if (!order.completedAt) order.completedAt = nowIso;
    }
    this.saveToFile();

    // MongoDB Atlas CRUD (FIFO queued per orderCode)
    if (this.isMongoConnected()) {
      const updateFields = {
        orderStatus: newStatus,
        ...(newStatus === 'completed'
          ? {
              paymentStatus: 'paid',
              ...(order.paidAt ? { paidAt: order.paidAt } : {}),
              ...(order.completedAt ? { completedAt: order.completedAt } : {})
            }
          : {})
      };
      const queueKey = order.orderCode || String(orderId).trim();
      const strId = String(orderId).trim();
      this._enqueueOrderMongoOp(queueKey, async () => {
        try {
          const doc = await Order.findOneAndUpdate(
            { $or: [{ id: strId }, { orderCode: strId }, ...(mongoose.Types.ObjectId.isValid(strId) ? [{ _id: new mongoose.Types.ObjectId(strId) }] : [])] },
            updateFields,
            { returnDocument: 'after' }
          );
          if (doc) console.log(`[MongoDB Atlas] ✅ Cập nhật trạng thái Đơn hàng ${doc.orderCode} -> "${newStatus}"`);
        } catch (err) {
          console.error('[MongoDB Atlas Error updateOrderStatus]:', err.message);
        }
      });
    }

    if (['confirmed', 'shipping', 'completed'].includes(newStatus)) {
      try {
        getNotificationStore().notifyOrderStatusChange(order, newStatus, {
          isStaff: true,
          reason: actorOpts.reason || ''
        });
      } catch (e) {}
    }

    return order;
  }

  updateOrderPayment(orderId, paymentUpdates = {}) {
    const order = this.getOrderById(orderId);
    if (!order) return null;
    if (['cancelled', 'expired'].includes(order.orderStatus)) return null;
    if (order.orderStatus === 'completed') {
      if (paymentUpdates.orderStatus !== undefined && paymentUpdates.orderStatus !== 'completed') return null;
      if (paymentUpdates.paymentStatus === 'unpaid') return null;
    }

    const allowedFields = [
      'paymentMethod',
      'paymentStatus',
      'paymentSubMethod',
      'paymentGateway',
      'paymentTransactionNo',
      'paymentBankCode',
      'transferDeclaredAt',
      'paidAt',
      'paymentExpiresAt',
      'paymentErrorMessage',
      'reconcileReason',
      'paymentReviewFlag',
      'paymentReviewNote',
      'orderStatus'
    ];
    const updateFields = {};
    allowedFields.forEach(field => {
      if (paymentUpdates[field] !== undefined) {
        order[field] = paymentUpdates[field];
        updateFields[field] = paymentUpdates[field];
      }
    });

    if (Object.keys(updateFields).length === 0) return order;

    this.saveToFile();

    if (this.isMongoConnected()) {
      const strId = String(orderId).trim();
      const queueKey = order.orderCode || strId;
      const fieldsSnapshot = { ...updateFields };
      this._enqueueOrderMongoOp(queueKey, async () => {
        try {
          const doc = await Order.findOneAndUpdate(
            { $or: [{ id: strId }, { orderCode: strId }, ...(mongoose.Types.ObjectId.isValid(strId) ? [{ _id: new mongoose.Types.ObjectId(strId) }] : [])] },
            fieldsSnapshot,
            { returnDocument: 'after' }
          );
          if (doc) console.log(`[MongoDB Atlas] ✅ Cập nhật thanh toán Đơn hàng ${doc.orderCode}: ${doc.paymentStatus}`);
        } catch (err) {
          console.error('[MongoDB Atlas Error updateOrderPayment]:', err.message);
        }
      });
    }

    return order;
  }

  recordOrderRefund(orderIdOrCode, { deltaAmount = 0, refundRef = '', refundChannel = '' } = {}) {
    const order = this.getOrderById(orderIdOrCode);
    if (!order) return null;

    const total = Math.max(0, Math.round(Number(order.totalAmount) || 0));
    const currentRefunded = Math.max(0, Math.round(Number(order.refundedAmount) || 0));
    const nextRefunded = Math.min(total, Math.max(0, Math.round(currentRefunded + (Number(deltaAmount) || 0))));
    const nextStatus = nextRefunded <= 0 ? 'none' : (total > 0 && nextRefunded >= total ? 'full' : 'partial');

    order.refundedAmount = nextRefunded;
    order.refundStatus = nextStatus;

    const updateFields = {
      refundedAmount: nextRefunded,
      refundStatus: nextStatus
    };

    if ((Number(deltaAmount) || 0) > 0) {
      const nowIso = new Date().toISOString();
      order.lastRefundAt = nowIso;
      order.lastRefundRef = String(refundRef || '').trim();
      order.lastRefundChannel = String(refundChannel || '').trim();
      updateFields.lastRefundAt = nowIso;
      updateFields.lastRefundRef = order.lastRefundRef;
      updateFields.lastRefundChannel = order.lastRefundChannel;
    } else if (nextRefunded === 0) {
      order.lastRefundAt = null;
      order.lastRefundRef = '';
      order.lastRefundChannel = '';
      updateFields.lastRefundAt = null;
      updateFields.lastRefundRef = '';
      updateFields.lastRefundChannel = '';
    }

    this.saveToFile();

    if (this.isMongoConnected()) {
      const strId = String(order.id || orderIdOrCode).trim();
      const queueKey = order.orderCode || strId;
      const fieldsSnapshot = { ...updateFields };
      this._enqueueOrderMongoOp(queueKey, async () => {
        try {
          const doc = await Order.findOneAndUpdate(
            {
              $or: [
                { id: strId },
                { orderCode: String(order.orderCode || strId).trim() },
                ...(mongoose.Types.ObjectId.isValid(strId) ? [{ _id: new mongoose.Types.ObjectId(strId) }] : [])
              ]
            },
            fieldsSnapshot,
            { returnDocument: 'after' }
          );
          if (doc) {
            console.log(`[MongoDB Atlas] ✅ Ghi nhận hoàn tiền Đơn ${doc.orderCode}: ${nextRefunded}đ (${nextStatus})`);
          }
        } catch (err) {
          console.error('[MongoDB Atlas Error recordOrderRefund]:', err.message);
        }
      });
    }

    return order;
  }

  _releaseOrderResourcesOnce(order, releaseCtx = {}) {
    if (!order || order.inventoryReleased) return false;
    order.inventoryReleased = true;

    const movementType =
      releaseCtx.movementType ||
      (order.orderStatus === 'expired' ? 'order_expired_release' : 'order_cancelled_release');
    const releaseReason =
      String(releaseCtx.reason || order.cancelReason || '').trim() ||
      (movementType === 'order_expired_release'
        ? 'Hết thời gian giữ đơn chưa thanh toán — tự động hoàn kho.'
        : 'Đơn hàng đã hủy — hoàn trả tồn kho.');
    const releaseActor = this._resolveInventoryActor(
      {
        actorType: releaseCtx.actorType || (movementType === 'order_expired_release' ? 'system' : 'customer'),
        actorId: releaseCtx.actorId || '',
        actorName: releaseCtx.actorName || (movementType === 'order_expired_release' ? 'Hệ thống tự động' : (order.customerName || 'Khách hàng')),
        actorRole: releaseCtx.actorRole || ''
      },
      { actorType: 'system', actorName: 'Hệ thống tự động', actorRole: 'system' }
    );

    const restockEvents = [];
    if (order.items && Array.isArray(order.items)) {
      for (const item of order.items) {
        const prodId = item.productId || item.id;
        const qty = Number(item.quantity) || 1;
        const prod = this.getProductById(prodId);
        if (prod) {
          const prodBefore = Math.max(0, Math.round(Number(prod.stock) || 0));
          let skuBefore = prodBefore;
          let skuAfter = prodBefore;
          let descriptor = {
            stockScope: 'product',
            variantId: '',
            variantSku: '',
            colorName: '',
            sizeName: '',
            variantLabel: sizeCatalog.formatVariantSummary({ color: item.color, size: item.size }) || 'Mặc định'
          };

          if (prod.hasVariants && prod.variants && Array.isArray(prod.variants) && prod.variants.length > 0) {
            const matchedSku = sizeCatalog.resolveProductSkuSelection(prod, {
              variantId: item.variantId,
              color: item.color,
              size: item.size
            });
            const matchingVar = (matchedSku && matchedSku.variant) || prod.variants.find(v =>
              (item.variantId && v.id === item.variantId) ||
              (item.color && v.name && v.name.toLowerCase().trim() === item.color.toLowerCase().trim())
            );
            if (matchingVar && matchingVar.stock !== undefined) {
              skuBefore = Math.max(0, Math.round(Number(matchingVar.stock) || 0));
              matchingVar.stock = Number(matchingVar.stock) + qty;
              skuAfter = Math.max(0, Math.round(Number(matchingVar.stock) || 0));
              descriptor = this._buildVariantDescriptor(matchingVar);
            }
            prod.stock = prod.variants.reduce((sum, v) => sum + Math.max(0, Number(v.stock) || 0), 0);
            if (prod.hasSizes) {
              const orderedNames = Array.isArray(prod.sizes) ? prod.sizes.map(s => s && s.name).filter(Boolean) : [];
              prod.sizes = sizeCatalog.buildSizeSummaryFromVariants(prod.variants, orderedNames);
            }
          } else if (prod.hasSizes && Array.isArray(prod.sizes) && prod.sizes.length > 0) {
            const itemSizeNorm = sizeCatalog.normalizeKey(item.size || '');
            const matchingSize = prod.sizes.find(s => s && sizeCatalog.normalizeKey(s.name) === itemSizeNorm);
            if (matchingSize && matchingSize.stock !== undefined) {
              skuBefore = Math.max(0, Math.round(Number(matchingSize.stock) || 0));
              matchingSize.stock = Number(matchingSize.stock) + qty;
              skuAfter = Math.max(0, Math.round(Number(matchingSize.stock) || 0));
              const cleanSz = String(matchingSize.name || item.size || '').trim();
              descriptor = {
                stockScope: 'size',
                variantId: '',
                variantSku: String(matchingSize.sku || ''),
                colorName: '',
                sizeName: cleanSz,
                variantLabel: cleanSz ? `Size ${cleanSz}` : 'Size mặc định'
              };
            }
            prod.stock = prod.sizes.reduce((sum, s) => sum + Math.max(0, Number(s.stock) || 0), 0);
          } else if (prod.stock !== undefined) {
            skuBefore = prodBefore;
            prod.stock = Number(prod.stock) + qty;
            skuAfter = Math.max(0, Math.round(Number(prod.stock) || 0));
            descriptor = {
              stockScope: 'product',
              variantId: '',
              variantSku: '',
              colorName: '',
              sizeName: '',
              variantLabel: 'Mặc định'
            };
          }
          const prodAfter = Math.max(0, Math.round(Number(prod.stock) || 0));
          if (prod.soldCount !== undefined) {
            prod.soldCount = Math.max(0, Number(prod.soldCount) - qty);
          }
          inventoryLogStore.recordMovement({
            productId: String(prod.id || ''),
            productName: prod.name,
            productSlug: prod.slug || '',
            productImage: this._getProductPrimaryImage(prod),
            ...descriptor,
            movementType,
            quantityBefore: skuBefore,
            quantityAfter: skuAfter,
            productStockBefore: prodBefore,
            productStockAfter: prodAfter,
            reason: releaseReason,
            orderId: String(order.id || ''),
            orderCode: String(order.orderCode || ''),
            referenceCode: String(order.orderCode || ''),
            ...releaseActor
          });
          if (skuBefore <= 0 && skuAfter > 0) {
            restockEvents.push({
              product: prod,
              descriptor,
              beforeStock: skuBefore,
              afterStock: skuAfter,
              triggerSource: movementType
            });
          }
          if (this.isMongoConnected()) {
            Product.findOneAndUpdate(
              toProductMongoQuery(prod),
              {
                stock: prod.stock,
                soldCount: prod.soldCount,
                ...(Array.isArray(prod.variants) ? { variants: prod.variants } : {}),
                ...(Array.isArray(prod.sizes) ? { sizes: prod.sizes } : {})
              }
            ).catch(err => console.error('[MongoDB Atlas Error syncStock releaseOrder]:', err.message));
          }
        }
      }
    }

    if (restockEvents.length > 0) {
      getStockAlertStore().scheduleRestockEvents(restockEvents);
    }

    if (order.voucherCode) {
      this.decrementVoucherUsage(order.voucherCode);
      const cleanCode = String(order.voucherCode).trim().toUpperCase();
      if (cleanCode === 'ATELIER100') {
        const orderOwner = order.userId && this.findUserByIdExact ? this.findUserByIdExact(order.userId) : null;
        const candidateEmails = new Set();
        if (orderOwner && orderOwner.email) {
          const ue = String(orderOwner.email).trim().toLowerCase();
          if (ue) candidateEmails.add(ue);
        }
        if (order.customerEmail) {
          const ce = String(order.customerEmail).trim().toLowerCase();
          if (ce) candidateEmails.add(ce);
        }
        for (const cleanEmail of candidateEmails) {
          const sub = this.getSubscriberByEmail(cleanEmail);
          if (sub && sub.isVoucherUsed) {
            const otherActiveOrderUsed = (this.data.orders || []).some(o => {
              if (o.id === order.id || ['cancelled', 'expired'].includes(o.orderStatus)) return false;
              if (String(o.voucherCode || '').trim().toUpperCase() !== 'ATELIER100') return false;
              if (order.userId && o.userId && String(o.userId).trim() === String(order.userId).trim()) return true;
              const oCustEmail = String(o.customerEmail || '').trim().toLowerCase();
              if (oCustEmail && oCustEmail === cleanEmail) return true;
              const oOwner = o.userId && this.findUserByIdExact ? this.findUserByIdExact(o.userId) : null;
              const oOwnerEmail = oOwner && oOwner.email ? String(oOwner.email).trim().toLowerCase() : '';
              return Boolean(oOwnerEmail && oOwnerEmail === cleanEmail);
            });
            if (!otherActiveOrderUsed) {
              this.updateSubscriber(sub.id, {
                isVoucherUsed: false,
                voucherUsedAt: null,
                voucherOrderId: ''
              });
            }
          }
        }
      }
    }

    return true;
  }

  expireOrder(orderId, { reason = 'Hết thời gian giữ đơn (15 phút) chưa nhận được thanh toán.', uncertainPayment = false } = {}) {
    const strId = String(orderId || '').trim();
    const order = (this.data.orders || []).find(o => o.id === strId || o.orderCode === strId || String(o._id) === strId);
    if (!order) return { success: false, reason: 'not_found' };
    if (order.paymentStatus === 'paid') return { success: false, reason: 'already_paid', order };
    if (order.orderStatus === 'cancelled' || order.orderStatus === 'expired') {
      return { success: true, alreadyClosed: true, order };
    }
    if (['confirmed', 'shipping', 'completed'].includes(order.orderStatus)) {
      return { success: false, reason: 'already_processing', order };
    }

    if (uncertainPayment) {
      order.orderStatus = 'reconciling';
      order.reconcileReason = 'expired_uncertain_payment';
      order.paymentReviewFlag = order.paymentReviewFlag || 'expired_uncertain_payment';
      order.paymentReviewNote = order.paymentReviewNote ? `${order.paymentReviewNote} | ${reason}` : reason;
      order.paymentExpiresAt = null;
      this.saveToFile();
      this._syncOrderFieldsMongo(order, {
        orderStatus: order.orderStatus,
        reconcileReason: order.reconcileReason,
        paymentReviewFlag: order.paymentReviewFlag,
        paymentReviewNote: order.paymentReviewNote,
        paymentExpiresAt: null
      });
      return { success: true, reconciled: true, order };
    }

    const cfgTtlMin = checkoutGuardService.getCheckoutGuardConfig().reservationTtlMin || 15;
    const deadlineMs = Date.parse(order.paymentExpiresAt || '') ||
      (order.createdAt ? (Date.parse(order.createdAt) + cfgTtlMin * 60000) : 0);
    const effectiveExpiredMs = (deadlineMs && !Number.isNaN(deadlineMs))
      ? Math.min(Date.now(), deadlineMs)
      : Date.now();

    order.orderStatus = 'expired';
    order.expiredAt = new Date(effectiveExpiredMs).toISOString();
    order.cancelReason = reason;
    order.paymentErrorMessage = reason;
    order.paymentExpiresAt = null;
    this._releaseOrderResourcesOnce(order, {
      movementType: 'order_expired_release',
      reason,
      actorType: 'system',
      actorId: 'system',
      actorName: 'Hệ thống tự động',
      actorRole: 'system'
    });
    this.saveToFile();
    this._syncOrderFieldsMongo(order, {
      orderStatus: 'expired',
      inventoryReleased: Boolean(order.inventoryReleased),
      expiredAt: order.expiredAt,
      cancelReason: order.cancelReason,
      paymentErrorMessage: order.paymentErrorMessage,
      paymentExpiresAt: null
    });
    return { success: true, expired: true, order };
  }

  cancelOrder(orderId, userIdOrOpts = null) {
    const opts = (typeof userIdOrOpts === 'object' && userIdOrOpts !== null)
      ? userIdOrOpts
      : { userId: userIdOrOpts, isStaff: !userIdOrOpts };
    const {
      userId = null,
      isStaff = false,
      actor = '',
      actorName = '',
      reason = ''
    } = opts;

    const strId = String(orderId || '').trim();
    const order = (this.data.orders || []).find(o => o.id === strId || o.orderCode === strId || String(o._id) === strId);
    if (!order) return { success: false, statusCode: 404, message: 'Không tìm thấy đơn hàng' };

    if (userId && !isStaff && order.userId !== userId && String(order.user) !== String(userId)) {
      return { success: false, statusCode: 403, message: 'Bạn không có quyền hủy đơn hàng này' };
    }

    if (order.orderStatus === 'cancelled') {
      return { success: true, alreadyCancelled: true, idempotent: true, message: 'Đơn hàng này đã được hủy trước đó.', order };
    }

    if (order.orderStatus === 'expired') {
      return { success: false, statusCode: 400, message: 'Đơn hàng đã hết hạn thanh toán và đã hoàn kho trước đó.' };
    }

    if (order.orderStatus === 'completed') {
      return { success: false, statusCode: 400, message: 'Không thể hủy đơn hàng đã hoàn tất giao hàng thành công' };
    }

    if (!isStaff) {
      if (order.paymentStatus === 'paid') {
        return { success: false, statusCode: 400, message: 'Đơn hàng đã thanh toán trực tuyến, không thể tự hủy. Vui lòng liên hệ CSKH để được hỗ trợ.' };
      }
      if (['confirmed', 'shipping'].includes(order.orderStatus)) {
        return { success: false, statusCode: 400, message: 'Khách hàng chỉ có thể hủy đơn khi chưa xác nhận đóng gói/giao hàng' };
      }
    }

    order.orderStatus = 'cancelled';
    order.cancelledAt = new Date().toISOString();
    order.cancelledBy = actor || (isStaff ? 'staff' : (userId ? `user:${userId}` : 'guest'));
    order.cancelledByName = actorName || '';
    order.cancelReason = String(reason || '').trim() || (isStaff ? 'Quản trị viên hủy đơn' : 'Khách hàng chủ động hủy đơn');
    order.paymentExpiresAt = null;

    this._releaseOrderResourcesOnce(order, {
      movementType: 'order_cancelled_release',
      reason: order.cancelReason,
      actorType: isStaff ? 'staff' : 'customer',
      actorId: order.cancelledBy,
      actorName: order.cancelledByName || (isStaff ? 'Quản trị viên' : (order.customerName || 'Khách hàng')),
      actorRole: isStaff ? 'staff' : (order.userId ? 'user' : 'guest')
    });

    this.saveToFile();
    this._syncOrderFieldsMongo(order, {
      orderStatus: 'cancelled',
      inventoryReleased: Boolean(order.inventoryReleased),
      cancelledAt: order.cancelledAt,
      cancelledBy: order.cancelledBy,
      cancelledByName: order.cancelledByName,
      cancelReason: order.cancelReason,
      paymentExpiresAt: null
    });

    if (isStaff) {
      try {
        getNotificationStore().notifyOrderStatusChange(order, 'cancelled', {
          isStaff: true,
          reason: order.cancelReason
        });
      } catch (e) {}
    }

    return { success: true, order };
  }

  // Chuyển đơn hàng vào thùng rác (Soft delete với kiểm tra trạng thái nghiêm ngặt)
  moveToTrash(orderId) {
    const order = this.getOrderById(orderId);
    if (!order) return { success: false, message: 'Không tìm thấy đơn hàng cần xóa.' };

    // Business Logic: Chỉ đơn Hoàn thành (completed), Đã hủy (cancelled) hoặc Hết hạn (expired) mới được phép xóa!
    const wf = orderWorkflow.classifyOrder(order);
    const allowedStatuses = ['completed', 'cancelled', 'expired'];
    if (!allowedStatuses.includes(wf.effectiveStatus)) {
      return {
        success: false,
        message: `Đơn hàng đang ở trạng thái "${wf.statusLabel}". Chỉ được phép xóa những đơn đã "Hoàn Thành", "Đã Hủy" hoặc "Hết Hạn" để tránh thất thoát vận chuyển và tài chính!`
      };
    }

    order.isDeleted = true;
    order.deletedAt = new Date().toISOString();
    this.saveToFile();

    if (this.isMongoConnected()) {
      Order.findOneAndUpdate(
        { $or: [{ id: orderId }, { orderCode: orderId }, ...(mongoose.Types.ObjectId.isValid(orderId) ? [{ _id: new mongoose.Types.ObjectId(orderId) }] : [])] },
        { isDeleted: true, deletedAt: new Date() }
      ).then(doc => {
        if (doc) console.log(`[MongoDB Atlas] 🗑️ Đã chuyển Đơn hàng ${doc.orderCode} vào Thùng Rác`);
      }).catch(err => console.error('[MongoDB Atlas Error moveToTrash]:', err.message));
    }

    return { success: true, message: `Đã chuyển đơn hàng ${order.orderCode} vào Thùng Rác.`, order };
  }

  // Khôi phục đơn hàng từ thùng rác về danh sách hoạt động
  restoreOrder(orderId) {
    const order = this.getOrderById(orderId);
    if (!order) return { success: false, message: 'Không tìm thấy đơn hàng cần khôi phục.' };

    order.isDeleted = false;
    order.deletedAt = null;
    this.saveToFile();

    if (this.isMongoConnected()) {
      Order.findOneAndUpdate(
        { $or: [{ id: orderId }, { orderCode: orderId }, ...(mongoose.Types.ObjectId.isValid(orderId) ? [{ _id: new mongoose.Types.ObjectId(orderId) }] : [])] },
        { isDeleted: false, deletedAt: null }
      ).then(doc => {
        if (doc) console.log(`[MongoDB Atlas] 🔄 Đã khôi phục Đơn hàng ${doc.orderCode} từ Thùng Rác`);
      }).catch(err => console.error('[MongoDB Atlas Error restoreOrder]:', err.message));
    }

    return { success: true, message: `Đã khôi phục đơn hàng ${order.orderCode} thành công!`, order };
  }

  restoreOrders(orderIds) {
    if (!Array.isArray(orderIds) || orderIds.length === 0) return [];
    const restored = [];
    for (const id of orderIds) {
      const res = this.restoreOrder(id);
      if (res.success) restored.push(res.order);
    }
    return restored;
  }

  moveToTrashMultiple(orderIds) {
    if (!Array.isArray(orderIds) || orderIds.length === 0) return { success: false, message: 'Danh sách ID trống', count: 0 };
    const moved = [];
    const rejected = [];

    for (const id of orderIds) {
      const res = this.moveToTrash(id);
      if (res.success) {
        moved.push(res.order);
      } else {
        rejected.push({ id, message: res.message });
      }
    }

    if (moved.length === 0 && rejected.length > 0) {
      return { success: false, message: rejected[0].message, count: 0 };
    }

    return {
      success: true,
      message: `Đã chuyển thành công ${moved.length} đơn hàng vào Thùng Rác!` + (rejected.length > 0 ? ` (Bỏ qua ${rejected.length} đơn đang xử lý)` : ''),
      count: moved.length,
      data: moved
    };
  }

  emptyTrash() {
    const trashList = this.getTrashOrders();
    const deleted = [];
    for (const o of trashList) {
      const d = this.deleteOrder(o.id);
      if (d) deleted.push(d);
    }
    return deleted;
  }

  deleteOrder(orderId) {
    if (!orderId) return null;
    const strId = String(orderId).trim();
    const orderIndex = this.data.orders.findIndex(o => 
      o.id === strId || 
      (o._id && String(o._id) === strId) || 
      o.orderCode === strId
    );
    if (orderIndex === -1) return null;

    const deleted = this.data.orders.splice(orderIndex, 1)[0];
    this.saveToFile();

    // MongoDB Atlas CRUD: Delete Order & linked OrderItems
    if (this.isMongoConnected()) {
      const orCondition = [
        { id: strId },
        { orderCode: deleted.orderCode }
      ];
      if (deleted.id) orCondition.push({ id: deleted.id });
      if (mongoose.Types.ObjectId.isValid(strId)) orCondition.push({ _id: new mongoose.Types.ObjectId(strId) });
      if (deleted._id && mongoose.Types.ObjectId.isValid(deleted._id)) orCondition.push({ _id: new mongoose.Types.ObjectId(deleted._id) });

      Order.findOneAndDelete({ $or: orCondition })
        .then(doc => {
          if (doc) {
            console.log(`[MongoDB Atlas] 🗑️ Đã xóa Đơn hàng ${doc.orderCode} trên MongoDB`);
            OrderItem.deleteMany({
              $or: [
                { order: doc._id },
                { orderId: doc.id },
                { orderId: doc.orderCode },
                { orderCode: doc.orderCode }
              ]
            }).catch(e => console.error('[MongoDB OrderItem deleteMany]:', e.message));
          }
        })
        .catch(err => console.error('[MongoDB Atlas Error deleteOrder]:', err.message));
    }

    return deleted;
  }

  deleteOrders(orderIds) {
    if (!Array.isArray(orderIds) || orderIds.length === 0) return [];
    const deletedList = [];
    for (const id of orderIds) {
      const d = this.deleteOrder(id);
      if (d) deletedList.push(d);
    }
    return deletedList;
  }

  // --- REVIEWS ---
  withReviewPurchaseVerification(review) {
    const reviewerId = String(review.userId || review.user || '').trim();
    const productId = String(review.productId || review.product || '').trim();
    const reviewTime = review.createdAt && new Date(review.createdAt).getTime();
    if (!reviewerId || !productId || !Number.isFinite(reviewTime)) {
      return { ...review, isVerified: false };
    }

    const user = this.findUserByIdExact(reviewerId);
    const userIds = new Set([reviewerId, String(user?.id || ''), String(user?._id || '')].filter(Boolean));
    const product = this.data.products.find(p => p.id === productId || String(p._id || '') === productId);
    const productIds = new Set([productId, String(product?.id || ''), String(product?._id || '')].filter(Boolean));

    const isVerified = this.data.orders.some(order => {
      if (!order || order.isDeleted || order.orderStatus !== 'completed' || order.paymentStatus !== 'paid') return false;
      if (!userIds.has(String(order.userId || order.user || ''))) return false;

      // Older completed orders may only have a payment or creation date.
      const purchaseDate = order.completedAt || order.paidAt || order.createdAt;
      if (!purchaseDate || !(new Date(purchaseDate).getTime() <= reviewTime)) return false;

      return Array.isArray(order.items) && order.items.some(item =>
        item && Number(item.quantity) > 0 && productIds.has(String(item.productId || item.product || ''))
      );
    });

    return { ...review, isVerified };
  }

  getVerifiedReviewMapForUser(userId) {
    const cleanUid = String(userId || '').trim();
    if (!cleanUid) return new Map();

    const user = this.findUserByIdExact ? this.findUserByIdExact(cleanUid) : this.findUserById(cleanUid);
    const userIds = new Set([cleanUid, String(user?.id || ''), String(user?._id || '')].filter(Boolean));
    if (userIds.size === 0) return new Map();

    const verifiedReviews = (this.data.reviews || [])
      .filter(r => r && !r.isDeleted && userIds.has(String(r.userId || r.user || '').trim()))
      .sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0))
      .map(review => this.withReviewPurchaseVerification(review))
      .filter(review => review.isVerified === true);

    const reviewMap = new Map();
    for (const rev of verifiedReviews) {
      const prodIdRaw = String(rev.productId || rev.product || '').trim();
      const prod = (prodIdRaw ? (this.getProductById(prodIdRaw) || this.getProductBySlug(prodIdRaw)) : null) ||
        (rev.productSlug ? this.getProductBySlug(rev.productSlug) : null);
      const keys = [
        prodIdRaw,
        String(rev.product || '').trim(),
        String(rev.productSlug || '').trim(),
        String(prod?.id || '').trim(),
        String(prod?._id || '').trim(),
        String(prod?.slug || '').trim()
      ].filter(Boolean);

      for (const k of keys) {
        const existing = reviewMap.get(k);
        if (!existing || (existing.isHidden && !rev.isHidden)) {
          reviewMap.set(k, rev);
        }
      }
    }
    return reviewMap;
  }

  getReviewsByProductId(productId, includeHidden = false) {
    if (!productId) return [];
    const strId = String(productId).trim();
    const prod = this.getProductById(productId) || this.getProductBySlug(productId);
    const validIds = new Set([strId]);
    if (prod) {
      if (prod.id) validIds.add(String(prod.id));
      if (prod._id) validIds.add(String(prod._id));
      if (prod.slug) validIds.add(String(prod.slug));
    }
    return this.data.reviews
      .filter(r => {
        if (!r || r.isDeleted) return false;
        const rProdId = String(r.productId || r.product || '');
        const match = validIds.has(rProdId) || (r.productSlug && prod && r.productSlug === prod.slug);
        return includeHidden ? match : (match && !r.isHidden);
      })
      .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
      .map(review => this.withReviewPurchaseVerification(review));
  }

  getAllReviews(options = {}) {
    const { search, rating, productId, visibility, verified, includeDeleted = false } = options;
    const allReviews = this.data.reviews || [];
    const activeReviews = allReviews.filter(r => !r.isDeleted);
    let list = includeDeleted ? [...allReviews] : [...activeReviews];

    // Auto-populate product metadata for all reviews if missing
    list.forEach(r => {
      const pId = r.productId || r.product;
      const prod = this.getProductById(pId) || this.getProductBySlug(pId);
      if (prod) {
        if (!r.productName) r.productName = prod.name;
        if (!r.productImage) r.productImage = (prod.images && prod.images[0]) || '';
        if (!r.productSlug) r.productSlug = prod.slug;
        if (!r.productId) r.productId = prod.id;
      }
    });

    if (productId && productId !== 'all') {
      const prod = this.getProductById(productId) || this.getProductBySlug(productId);
      const validIds = new Set([String(productId).trim()]);
      if (prod) {
        if (prod.id) validIds.add(String(prod.id).trim());
        if (prod._id) validIds.add(String(prod._id).trim());
        if (prod.slug) validIds.add(String(prod.slug).trim());
      }
      list = list.filter(r => {
        const rProdId = String(r.productId || r.product || '').trim();
        return validIds.has(rProdId) || (r.productSlug && prod && r.productSlug === prod.slug);
      });
    }

    if (rating && rating !== 'all') {
      list = list.filter(r => Number(r.rating) === Number(rating));
    }

    if (visibility === 'visible') {
      list = list.filter(r => !r.isHidden);
    } else if (visibility === 'hidden') {
      list = list.filter(r => r.isHidden === true);
    }

    if (search && search.trim()) {
      const q = removeVietnameseTones(search.toLowerCase());
      list = list.filter(r => {
        const author = removeVietnameseTones(r.userName || '');
        const comment = removeVietnameseTones(r.comment || '');
        const prod = removeVietnameseTones(r.productName || '');
        return author.includes(q) || comment.includes(q) || prod.includes(q);
      });
    }

    // Verify purchase status dynamically BEFORE filtering by verified status
    const verifiedActiveReviews = activeReviews.map(r => this.withReviewPurchaseVerification(r));
    list = list.map(review => this.withReviewPurchaseVerification(review));

    if (verified === 'verified' || verified === 'true') {
      list = list.filter(r => r.isVerified === true);
    } else if (verified === 'unverified' || verified === 'false') {
      list = list.filter(r => r.isVerified !== true);
    }

    // Stats overview
    const total = activeReviews.length;
    const avgRating = total > 0 ? (activeReviews.reduce((s, r) => s + Number(r.rating), 0) / total).toFixed(1) : '5.0';
    const fiveStar = activeReviews.filter(r => Number(r.rating) === 5).length;
    const pendingReplies = activeReviews.filter(r => !r.adminReply || !r.adminReply.comment).length;
    const trashCount = allReviews.filter(r => r.isDeleted === true).length;
    const verifiedCount = verifiedActiveReviews.filter(r => r.isVerified === true).length;
    const unverifiedCount = total - verifiedCount;

    return {
      reviews: list.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt)),
      stats: {
        total,
        avgRating,
        fiveStar,
        pendingReplies,
        trashCount,
        verifiedCount,
        unverifiedCount
      }
    };
  }

  getReviewById(reviewId) {
    if (!reviewId) return null;
    const strId = String(reviewId).trim();
    return (this.data.reviews || []).find(r => 
      r.id === strId || 
      String(r._id) === strId || 
      (strId === 'rev_1' && this.data.reviews.length > 0)
    );
  }

  getTrashReviews() {
    return (this.data.reviews || [])
      .filter(r => r.isDeleted === true)
      .sort((a, b) => new Date(b.deletedAt || b.createdAt) - new Date(a.deletedAt || a.createdAt))
      .map(review => this.withReviewPurchaseVerification(review));
  }

  moveToTrashReview(reviewId) {
    const rev = this.getReviewById(reviewId);
    if (!rev) return { success: false, message: 'Không tìm thấy đánh giá cần xóa.' };

    rev.isDeleted = true;
    rev.deletedAt = new Date().toISOString();

    // Recalculate product rating
    const prod = this.getProductById(rev.productId);
    if (prod) {
      const visible = this.data.reviews.filter(r => (r.productId === rev.productId || String(r.product) === rev.productId) && !r.isHidden && !r.isDeleted);
      if (visible.length > 0) {
        prod.rating = parseFloat((visible.reduce((s, r) => s + Number(r.rating), 0) / visible.length).toFixed(1));
        prod.reviewsCount = visible.length;
      } else {
        prod.rating = 5.0;
        prod.reviewsCount = 0;
      }
    }

    this.saveToFile();

    if (this.isMongoConnected()) {
      Review.findOneAndUpdate(toMongoQuery(reviewId), { isDeleted: true, deletedAt: new Date() })
        .then(doc => console.log(`[MongoDB Atlas] 🗑️ Đã chuyển Đánh giá ${doc?._id || reviewId} vào Thùng Rác`))
        .catch(err => console.error('[MongoDB Atlas Error moveToTrashReview]:', err.message));
    }

    return { success: true, message: 'Đã chuyển đánh giá vào Thùng Rác thành công.', review: this.withReviewPurchaseVerification(rev) };
  }

  restoreReview(reviewId) {
    const rev = this.getReviewById(reviewId);
    if (!rev) return { success: false, message: 'Không tìm thấy đánh giá cần khôi phục.' };

    rev.isDeleted = false;
    rev.deletedAt = null;

    // Recalculate product rating
    const prod = this.getProductById(rev.productId);
    if (prod) {
      const visible = this.data.reviews.filter(r => (r.productId === rev.productId || String(r.product) === rev.productId) && !r.isHidden && !r.isDeleted);
      if (visible.length > 0) {
        prod.rating = parseFloat((visible.reduce((s, r) => s + Number(r.rating), 0) / visible.length).toFixed(1));
        prod.reviewsCount = visible.length;
      } else {
        prod.rating = 5.0;
        prod.reviewsCount = 0;
      }
    }

    this.saveToFile();

    if (this.isMongoConnected()) {
      Review.findOneAndUpdate(toMongoQuery(reviewId), { isDeleted: false, deletedAt: null })
        .then(doc => console.log(`[MongoDB Atlas] 🔄 Đã khôi phục Đánh giá ${doc?._id || reviewId} từ Thùng Rác`))
        .catch(err => console.error('[MongoDB Atlas Error restoreReview]:', err.message));
    }

    return { success: true, message: 'Đã khôi phục đánh giá thành công.', review: this.withReviewPurchaseVerification(rev) };
  }

  emptyTrashReviews() {
    const trashList = this.getTrashReviews();
    const deleted = [];
    for (const r of trashList) {
      const ok = this.deleteReview(r.id);
      if (ok) deleted.push(r);
    }
    return deleted;
  }

  createReview(reviewData) {
    const { generateInitialsAvatar } = require('../utils/avatarHelper');
    const authorName = (reviewData.userName && reviewData.userName.trim()) || 'Khách Hàng Atelier';
    const authorAvatar = reviewData.userAvatar || generateInitialsAvatar(authorName);

    // Look up associated product to store rich metadata
    const prod = this.getProductById(reviewData.productId);

    const newReview = this.withReviewPurchaseVerification({
      id: `rev_${Date.now()}`,
      productId: reviewData.productId,
      product: reviewData.productId,
      productName: prod ? prod.name : (reviewData.productName || 'Phụ kiện Atelier'),
      productSlug: prod ? prod.slug : (reviewData.productSlug || ''),
      productImage: prod && prod.images && prod.images.length ? prod.images[0] : (reviewData.productImage || ''),
      userId: reviewData.userId || null,
      userName: authorName,
      userAvatar: authorAvatar,
      rating: Math.max(1, Math.min(5, Number(reviewData.rating) || 5)),
      comment: (reviewData.comment || '').trim(),
      tags: Array.isArray(reviewData.tags) ? reviewData.tags : [],
      isHidden: false,
      adminReply: null,
      createdAt: new Date()
    });

    this.data.reviews.unshift(newReview);

    // Update product rating and reviewsCount using only visible reviews
    const visibleProdReviews = this.data.reviews.filter(r => (r.productId === reviewData.productId || String(r.product) === reviewData.productId) && !r.isHidden);
    if (prod && visibleProdReviews.length > 0) {
      const avg = visibleProdReviews.reduce((sum, r) => sum + Number(r.rating), 0) / visibleProdReviews.length;
      prod.rating = parseFloat(avg.toFixed(1));
      prod.reviewsCount = visibleProdReviews.length;
    }

    this.saveToFile();

    // MongoDB Atlas CRUD
    if (this.isMongoConnected()) {
      Review.create({
        ...newReview,
        _id: new mongoose.Types.ObjectId()
      })
        .then(doc => console.log(`[MongoDB Atlas] ✅ Đã lưu Đánh giá mới vào MongoDB: ${doc.userName} (${doc.rating}★)`))
        .catch(err => console.error('[MongoDB Atlas Error createReview]:', err.message));

      if (prod) {
        Product.findOneAndUpdate(
          toProductMongoQuery(prod),
          { rating: prod.rating, reviewsCount: prod.reviewsCount }
        ).catch(e => console.error('[MongoDB Atlas Error updateProduct rating]:', e.message));
      }
    }

    return newReview;
  }

  toggleReviewVisibility(reviewId) {
    const strId = String(reviewId).trim();
    const rev = this.data.reviews.find(r => r.id === strId || String(r._id) === strId || (strId === 'rev_1' && this.data.reviews.length > 0));
    if (!rev) return null;
    rev.isHidden = !rev.isHidden;
    rev.updatedAt = new Date();

    // Recalculate product rating
    const prod = this.getProductById(rev.productId);
    if (prod) {
      const visible = this.data.reviews.filter(r => (r.productId === rev.productId || String(r.product) === rev.productId) && !r.isHidden);
      if (visible.length > 0) {
        prod.rating = parseFloat((visible.reduce((s, r) => s + Number(r.rating), 0) / visible.length).toFixed(1));
        prod.reviewsCount = visible.length;
      } else {
        prod.rating = 5.0;
        prod.reviewsCount = 0;
      }
    }

    this.saveToFile();

    if (this.isMongoConnected()) {
      Review.findOneAndUpdate(toMongoQuery(reviewId), { isHidden: rev.isHidden })
        .then(doc => console.log(`[MongoDB Atlas] ✅ Cập nhật ẩn/hiện Review: ${doc?._id}`))
        .catch(err => console.error('[MongoDB Atlas Error toggleReviewVisibility]:', err.message));
    }

    return this.withReviewPurchaseVerification(rev);
  }

  replyToReview(reviewId, replyText, adminName = 'Atelier Team') {
    const strId = String(reviewId).trim();
    const rev = this.data.reviews.find(r => r.id === strId || String(r._id) === strId || (strId === 'rev_1' && this.data.reviews.length > 0));
    if (!rev) return null;

    rev.adminReply = {
      comment: replyText.trim(),
      repliedAt: new Date(),
      adminName: adminName || 'Atelier Support Team'
    };
    this.saveToFile();

    if (this.isMongoConnected()) {
      Review.findOneAndUpdate(toMongoQuery(reviewId), { adminReply: rev.adminReply })
        .then(doc => console.log(`[MongoDB Atlas] ✅ Phản hồi Đánh giá thành công: ${doc?._id}`))
        .catch(err => console.error('[MongoDB Atlas Error replyToReview]:', err.message));
    }

    return this.withReviewPurchaseVerification(rev);
  }

  deleteReview(reviewId) {
    const index = this.data.reviews.findIndex(r => r.id === reviewId || String(r._id) === String(reviewId));
    if (index === -1) return false;

    const removed = this.data.reviews.splice(index, 1)[0];

    // Recalculate product rating
    const prod = this.getProductById(removed.productId);
    if (prod) {
      const visible = this.data.reviews.filter(r => (r.productId === removed.productId || String(r.product) === removed.productId) && !r.isHidden);
      if (visible.length > 0) {
        prod.rating = parseFloat((visible.reduce((s, r) => s + Number(r.rating), 0) / visible.length).toFixed(1));
        prod.reviewsCount = visible.length;
      } else {
        prod.rating = 5.0;
        prod.reviewsCount = 0;
      }
    }

    this.saveToFile();

    if (this.isMongoConnected()) {
      Review.findOneAndDelete(toMongoQuery(reviewId))
        .then(doc => console.log(`[MongoDB Atlas] 🗑️ Đã xóa Đánh giá khỏi MongoDB: ${doc?._id || reviewId}`))
        .catch(err => console.error('[MongoDB Atlas Error deleteReview]:', err.message));
    }

    return true;
  }

  // --- BLOGS & STORES ---
  getBlogPosts(options = {}) {
    const {
      search,
      category,
      visibility = 'all',
      sort = 'newest',
      page = 1,
      limit,
      includeHidden = false,
      includeDeleted = false
    } = (typeof options === 'object' && options !== null) ? options : { includeHidden: !!options };

    let blogs = (this.data.blogs || []).filter(b => includeDeleted ? true : !b.isDeleted);

    // Filter by visibility / isHidden
    if (!includeHidden) {
      blogs = blogs.filter(b => !b.isHidden);
    } else if (visibility === 'visible') {
      blogs = blogs.filter(b => !b.isHidden);
    } else if (visibility === 'hidden') {
      blogs = blogs.filter(b => !!b.isHidden);
    }

    // Filter by category
    if (category && category !== 'all') {
      blogs = blogs.filter(b => b.category === category);
    }

    // Filter by search keyword
    if (search && String(search).trim()) {
      const q = removeVietnameseTones(String(search));
      blogs = blogs.filter(b => {
        const title = removeVietnameseTones(b.title || '');
        const summary = removeVietnameseTones(b.summary || '');
        const author = removeVietnameseTones(b.author || '');
        const cat = removeVietnameseTones(b.category || '');
        const slug = removeVietnameseTones(b.slug || '');
        return title.includes(q) || summary.includes(q) || author.includes(q) || cat.includes(q) || slug.includes(q);
      });
    }

    // Sorting
    blogs.sort((a, b) => {
      if (sort === 'oldest') {
        return new Date(a.createdAt || 0) - new Date(b.createdAt || 0);
      }
      if (sort === 'views') {
        return (Number(b.views) || 0) - (Number(a.views) || 0);
      }
      // default: newest
      return new Date(b.createdAt || 0) - new Date(a.createdAt || 0);
    });

    if (limit && Number(limit) > 0) {
      const startIndex = (Number(page) - 1) * Number(limit);
      return blogs.slice(startIndex, startIndex + Number(limit));
    }

    return blogs;
  }

  getBlogPostById(id) {
    if (!id) return null;
    const strId = String(id).trim();
    return (this.data.blogs || []).find(b => b.id === strId || String(b._id) === strId || b.slug === strId);
  }

  getBlogPostBySlug(slug, includeHidden = false) {
    if (!slug) return null;
    const strSlug = String(slug).trim().toLowerCase();
    const blog = (this.data.blogs || []).find(b => (b.slug && b.slug.toLowerCase() === strSlug) || b.id === strSlug || String(b._id) === strSlug);
    if (!blog) return null;
    if (!includeHidden && blog.isHidden) return null;
    return blog;
  }

  getBlogStats() {
    const allBlogs = this.data.blogs || [];
    const blogs = allBlogs.filter(b => !b.isDeleted);
    const totalBlogs = blogs.length;
    const publishedBlogs = blogs.filter(b => !b.isHidden).length;
    const hiddenBlogs = blogs.filter(b => !!b.isHidden).length;
    const totalViews = blogs.reduce((sum, b) => sum + (Number(b.views) || 0), 0);
    const trashCount = allBlogs.filter(b => b.isDeleted === true).length;

    return {
      totalBlogs,
      publishedBlogs,
      hiddenBlogs,
      totalViews,
      trashCount
    };
  }

  createBlogPost(blogData) {
    const newId = blogData.id || `blog_${Date.now()}`;
    let slug = blogData.slug ? String(blogData.slug).trim().toLowerCase() : '';
    if (!slug && blogData.title) {
      slug = removeVietnameseTones(blogData.title)
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '');
    }
    // Ensure slug uniqueness
    let finalSlug = slug || `bai-viet-${Date.now()}`;
    let counter = 1;
    while (this.data.blogs.some(b => b.slug === finalSlug && b.id !== newId)) {
      finalSlug = `${slug}-${counter++}`;
    }

    const newBlog = {
      id: newId,
      title: (blogData.title || '').trim(),
      slug: finalSlug,
      summary: (blogData.summary || '').trim(),
      content: blogData.content || '',
      category: (blogData.category || 'Phong Cách & Phối Đồ').trim(),
      author: (blogData.author || 'Atelier Editorial Team').trim(),
      authorAvatar: blogData.authorAvatar || 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&w=150&q=80',
      coverImage: blogData.coverImage || 'https://images.unsplash.com/photo-1548036328-c9fa89d128fa?auto=format&fit=crop&w=1200&q=80',
      readTime: (blogData.readTime || '4 phút đọc').trim(),
      views: Number(blogData.views) || 0,
      tags: Array.isArray(blogData.tags) ? blogData.tags : (typeof blogData.tags === 'string' ? blogData.tags.split(',').map(t => t.trim()).filter(Boolean) : []),
      isFeatured: !!blogData.isFeatured,
      isHidden: !!blogData.isHidden,
      createdAt: blogData.createdAt ? new Date(blogData.createdAt) : new Date(),
      updatedAt: new Date()
    };

    this.data.blogs.unshift(newBlog);
    this.saveToFile();

    if (this.isMongoConnected()) {
      Blog.create({
        ...newBlog,
        _id: new mongoose.Types.ObjectId()
      })
        .then(doc => {
          newBlog._id = doc._id.toString();
          console.log(`[MongoDB Atlas] ✅ Tạo bài viết mới thành công: ${doc.title} (${doc._id})`);
        })
        .catch(err => console.error('[MongoDB Atlas Error createBlogPost]:', err.message));
    }

    return newBlog;
  }

  updateBlogPost(id, updateData) {
    const blog = this.getBlogPostById(id);
    if (!blog) return null;

    if (updateData.title !== undefined) blog.title = String(updateData.title).trim();
    if (updateData.slug !== undefined && updateData.slug.trim()) {
      let slug = String(updateData.slug).trim().toLowerCase().replace(/[^a-z0-9-]+/g, '-');
      // check uniqueness
      const conflict = this.data.blogs.find(b => b.slug === slug && b.id !== blog.id && String(b._id) !== String(blog._id));
      if (!conflict) blog.slug = slug;
    }
    if (updateData.summary !== undefined) blog.summary = String(updateData.summary).trim();
    if (updateData.content !== undefined) blog.content = updateData.content;
    if (updateData.category !== undefined) blog.category = String(updateData.category).trim();
    if (updateData.author !== undefined) blog.author = String(updateData.author).trim();
    if (updateData.authorAvatar !== undefined) blog.authorAvatar = String(updateData.authorAvatar).trim();
    if (updateData.coverImage !== undefined) blog.coverImage = String(updateData.coverImage).trim();
    if (updateData.readTime !== undefined) blog.readTime = String(updateData.readTime).trim();
    if (updateData.views !== undefined) blog.views = Math.max(0, Number(updateData.views) || 0);
    if (updateData.tags !== undefined) {
      blog.tags = Array.isArray(updateData.tags) ? updateData.tags : (typeof updateData.tags === 'string' ? updateData.tags.split(',').map(t => t.trim()).filter(Boolean) : blog.tags);
    }
    if (updateData.isFeatured !== undefined) blog.isFeatured = !!updateData.isFeatured;
    if (updateData.isHidden !== undefined) blog.isHidden = !!updateData.isHidden;
    blog.updatedAt = new Date();

    this.saveToFile();

    if (this.isMongoConnected()) {
      Blog.findOneAndUpdate(
        toMongoQuery(id),
        {
          title: blog.title,
          slug: blog.slug,
          summary: blog.summary,
          content: blog.content,
          category: blog.category,
          author: blog.author,
          authorAvatar: blog.authorAvatar,
          coverImage: blog.coverImage,
          readTime: blog.readTime,
          views: blog.views,
          tags: blog.tags,
          isFeatured: blog.isFeatured,
          isHidden: blog.isHidden,
          updatedAt: blog.updatedAt
        },
        { returnDocument: 'after' }
      )
        .then(doc => console.log(`[MongoDB Atlas] ✅ Cập nhật bài viết thành công: ${blog.title}`))
        .catch(err => console.error('[MongoDB Atlas Error updateBlogPost]:', err.message));
    }

    return blog;
  }

  toggleBlogVisibility(id) {
    const blog = this.getBlogPostById(id);
    if (!blog) return null;

    blog.isHidden = !blog.isHidden;
    blog.updatedAt = new Date();
    this.saveToFile();

    if (this.isMongoConnected()) {
      Blog.findOneAndUpdate(toMongoQuery(id), { isHidden: blog.isHidden, updatedAt: blog.updatedAt })
        .then(doc => console.log(`[MongoDB Atlas] ✅ Đổi trạng thái ẩn/hiện Bài viết: ${blog.title} -> ${blog.isHidden ? 'Ẩn' : 'Hiện'}`))
        .catch(err => console.error('[MongoDB Atlas Error toggleBlogVisibility]:', err.message));
    }

    return blog;
  }

  getTrashBlogs() {
    return (this.data.blogs || [])
      .filter(b => b.isDeleted === true)
      .sort((a, b) => new Date(b.deletedAt || b.createdAt) - new Date(a.deletedAt || a.createdAt));
  }

  moveToTrashBlog(id) {
    const blog = this.getBlogPostById(id);
    if (!blog) return { success: false, message: 'Không tìm thấy bài viết cần xóa.' };

    blog.isDeleted = true;
    blog.deletedAt = new Date().toISOString();
    this.saveToFile();

    if (this.isMongoConnected()) {
      Blog.findOneAndUpdate(toMongoQuery(id), { isDeleted: true, deletedAt: new Date() })
        .then(doc => console.log(`[MongoDB Atlas] 🗑️ Đã chuyển Bài viết ${doc?.title || id} vào Thùng Rác`))
        .catch(err => console.error('[MongoDB Atlas Error moveToTrashBlog]:', err.message));
    }

    return { success: true, message: `Đã chuyển bài viết "${blog.title}" vào Thùng Rác.`, blog };
  }

  restoreBlog(id) {
    const blog = this.getBlogPostById(id);
    if (!blog) return { success: false, message: 'Không tìm thấy bài viết cần khôi phục.' };

    blog.isDeleted = false;
    blog.deletedAt = null;
    this.saveToFile();

    if (this.isMongoConnected()) {
      Blog.findOneAndUpdate(toMongoQuery(id), { isDeleted: false, deletedAt: null })
        .then(doc => console.log(`[MongoDB Atlas] 🔄 Đã khôi phục Bài viết ${doc?.title || id} từ Thùng Rác`))
        .catch(err => console.error('[MongoDB Atlas Error restoreBlog]:', err.message));
    }

    return { success: true, message: `Đã khôi phục bài viết "${blog.title}".`, blog };
  }

  emptyTrashBlogs() {
    const trashList = this.getTrashBlogs();
    const deleted = [];
    for (const b of trashList) {
      const ok = this.deleteBlogPost(b.id);
      if (ok) deleted.push(b);
    }
    return deleted;
  }

  deleteBlogPost(id) {
    const index = this.data.blogs.findIndex(b => b.id === id || String(b._id) === String(id) || b.slug === id);
    if (index === -1) return false;

    const removed = this.data.blogs.splice(index, 1)[0];
    this.saveToFile();

    if (this.isMongoConnected()) {
      Blog.findOneAndDelete(toMongoQuery(id))
        .then(doc => console.log(`[MongoDB Atlas] 🗑️ Đã xóa bài viết khỏi MongoDB: ${removed.title}`))
        .catch(err => console.error('[MongoDB Atlas Error deleteBlogPost]:', err.message));
    }

    return true;
  }

  incrementBlogViews(idOrSlug) {
    const blog = this.getBlogPostById(idOrSlug);
    if (!blog) return null;

    blog.views = (Number(blog.views) || 0) + 1;
    this.saveToFile();

    if (this.isMongoConnected()) {
      Blog.findOneAndUpdate(toMongoQuery(idOrSlug), { $inc: { views: 1 } })
        .catch(err => console.error('[MongoDB Atlas Error incrementBlogViews]:', err.message));
    }

    return blog.views;
  }

  // --- CONTACTS & INQUIRIES ---
  getAllContacts(includeDeleted = false) {
    if (!this.data.contacts) this.data.contacts = [];
    return this.data.contacts
      .filter(c => includeDeleted ? true : !c.isDeleted)
      .sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
  }

  getContactById(id) {
    if (!id) return null;
    if (!this.data.contacts) this.data.contacts = [];
    const strId = String(id).trim();
    return this.data.contacts.find(c => c.id === strId || String(c._id) === strId) || null;
  }

  createContact(contactData) {
    if (!this.data.contacts) this.data.contacts = [];

    const TOPIC_LABELS = {
      'order': 'Tư vấn chọn size thắt lưng / nón',
      'warranty': 'Yêu cầu bảo hành / Đổi trả tận nơi',
      'cooperation': 'Hợp tác kinh doanh & Bán sỉ',
      'feedback': 'Góp ý dịch vụ & Khiếu nại',
      'general': 'Hỗ trợ chung & Tư vấn khác'
    };

    const topic = contactData.topic || 'order';
    const topicLabel = TOPIC_LABELS[topic] || contactData.topicLabel || 'Tư vấn chọn size thắt lưng / nón';

    const newContact = {
      id: `contact_${Date.now()}`,
      name: (contactData.name || '').trim(),
      email: (contactData.email || '').toLowerCase().trim(),
      phone: (contactData.phone || '').trim(),
      topic,
      topicLabel,
      message: (contactData.message || '').trim(),
      status: 'pending',
      adminReply: {
        replyContent: '',
        repliedAt: null,
        repliedBy: '',
        emailSent: false
      },
      isDeleted: false,
      deletedAt: null,
      createdAt: new Date(),
      updatedAt: new Date()
    };

    this.data.contacts.unshift(newContact);
    this.saveToFile();

    if (this.isMongoConnected()) {
      Contact.create({ ...newContact, _id: new mongoose.Types.ObjectId() })
        .then(doc => console.log(`[MongoDB Atlas] 📬 Đã lưu yêu cầu liên hệ mới: ${doc.name} (${doc.topicLabel})`))
        .catch(err => console.error('[MongoDB Atlas Error createContact]:', err.message));
    }

    return newContact;
  }

  updateContactStatus(id, status) {
    const contact = this.getContactById(id);
    if (!contact) return { success: false, message: 'Không tìm thấy liên hệ.' };

    const validStatuses = ['pending', 'replied', 'closed'];
    if (!validStatuses.includes(status)) {
      return { success: false, message: 'Trạng thái không hợp lệ.' };
    }

    contact.status = status;
    contact.updatedAt = new Date();
    this.saveToFile();

    if (this.isMongoConnected()) {
      Contact.findOneAndUpdate(toMongoQuery(id), { status, updatedAt: new Date() })
        .then(() => console.log(`[MongoDB Atlas] 📝 Đã cập nhật trạng thái liên hệ ${id} -> ${status}`))
        .catch(err => console.error('[MongoDB Atlas Error updateContactStatus]:', err.message));
    }

    return { success: true, message: `Đã cập nhật trạng thái liên hệ thành "${status}".`, contact };
  }

  replyContact(id, replyContent, adminName = 'Quản Trị Viên (Admin)', emailSent = false) {
    const contact = this.getContactById(id);
    if (!contact) return { success: false, message: 'Không tìm thấy liên hệ.' };

    const repliedAt = new Date();
    contact.status = 'replied';
    contact.adminReply = {
      replyContent: (replyContent || '').trim(),
      repliedAt,
      repliedBy: adminName,
      emailSent: !!emailSent
    };
    contact.updatedAt = repliedAt;
    this.saveToFile();

    if (this.isMongoConnected()) {
      Contact.findOneAndUpdate(toMongoQuery(id), {
        status: 'replied',
        adminReply: contact.adminReply,
        updatedAt: repliedAt
      })
        .then(() => console.log(`[MongoDB Atlas] 💬 Đã lưu phản hồi liên hệ cho ${contact.name} (${contact.email})`))
        .catch(err => console.error('[MongoDB Atlas Error replyContact]:', err.message));
    }

    return { success: true, message: `Đã lưu và gửi phản hồi thành công cho ${contact.name}!`, contact };
  }

  moveToTrashContact(id) {
    const strId = String(id).trim();
    if (!this.data.contacts) this.data.contacts = [];
    const contact = this.data.contacts.find(c => c.id === strId || String(c._id) === strId);
    if (!contact) return { success: false, message: 'Không tìm thấy liên hệ cần xóa.' };

    contact.isDeleted = true;
    contact.deletedAt = new Date().toISOString();
    this.saveToFile();

    if (this.isMongoConnected()) {
      Contact.findOneAndUpdate(toMongoQuery(id), { isDeleted: true, deletedAt: new Date() })
        .then(doc => console.log(`[MongoDB Atlas] 🗑️ Đã chuyển liên hệ ${doc?.name || id} vào Thùng Rác`))
        .catch(err => console.error('[MongoDB Atlas Error moveToTrashContact]:', err.message));
    }

    return { success: true, message: `Đã chuyển yêu cầu liên hệ của "${contact.name}" vào Thùng Rác.`, contact };
  }

  restoreContact(id) {
    const strId = String(id).trim();
    if (!this.data.contacts) this.data.contacts = [];
    const contact = this.data.contacts.find(c => c.id === strId || String(c._id) === strId);
    if (!contact) return { success: false, message: 'Không tìm thấy liên hệ cần khôi phục.' };

    contact.isDeleted = false;
    contact.deletedAt = null;
    this.saveToFile();

    if (this.isMongoConnected()) {
      Contact.findOneAndUpdate(toMongoQuery(id), { isDeleted: false, deletedAt: null })
        .then(doc => console.log(`[MongoDB Atlas] 🔄 Đã khôi phục liên hệ ${doc?.name || id} từ Thùng Rác`))
        .catch(err => console.error('[MongoDB Atlas Error restoreContact]:', err.message));
    }

    return { success: true, message: `Đã khôi phục yêu cầu liên hệ của "${contact.name}".`, contact };
  }

  deleteContact(id) {
    const strId = String(id).trim();
    if (!this.data.contacts) this.data.contacts = [];
    const index = this.data.contacts.findIndex(c => c.id === strId || String(c._id) === strId);
    if (index === -1) return false;

    const removed = this.data.contacts.splice(index, 1)[0];
    this.saveToFile();

    if (this.isMongoConnected()) {
      Contact.findOneAndDelete(toMongoQuery(id))
        .then(doc => console.log(`[MongoDB Atlas] 🗑️ Đã xóa vĩnh viễn liên hệ khỏi MongoDB: ${removed.name}`))
        .catch(err => console.error('[MongoDB Atlas Error deleteContact]:', err.message));
    }

    return true;
  }

  getTrashContacts() {
    if (!this.data.contacts) this.data.contacts = [];
    return this.data.contacts
      .filter(c => c.isDeleted === true)
      .sort((a, b) => new Date(b.deletedAt || b.createdAt) - new Date(a.deletedAt || a.createdAt));
  }

  emptyTrashContacts() {
    if (!this.data.contacts) this.data.contacts = [];
    const toDelete = this.data.contacts.filter(c => c.isDeleted === true);
    this.data.contacts = this.data.contacts.filter(c => !c.isDeleted);
    this.saveToFile();

    if (this.isMongoConnected()) {
      Contact.deleteMany({ isDeleted: true })
        .then(res => console.log(`[MongoDB Atlas] 🗑️ Đã xóa vĩnh viễn ${res.deletedCount} liên hệ trong thùng rác.`))
        .catch(err => console.error('[MongoDB Atlas Error emptyTrashContacts]:', err.message));
    }

    return toDelete;
  }

  getContactStats() {
    if (!this.data.contacts) this.data.contacts = [];
    const active = this.data.contacts.filter(c => !c.isDeleted);
    const pending = active.filter(c => c.status === 'pending').length;
    const replied = active.filter(c => c.status === 'replied').length;
    const closed = active.filter(c => c.status === 'closed').length;
    const trashCount = this.data.contacts.filter(c => c.isDeleted === true).length;

    return {
      total: active.length,
      pending,
      replied,
      closed,
      trashCount
    };
  }

  // --- NEWSLETTER SUBSCRIBERS ---
  async getSubscriberList({ source, search } = {}) {
    const useMongo = this.isMongoConnected();
    if (!useMongo && (isServerless || process.env.MONGODB_URI)) {
      throw new Error('MongoDB chưa sẵn sàng để tải đăng ký bản tin.');
    }
    const records = useMongo
      ? await Subscriber.find({}).sort({ createdAt: -1 }).lean()
      : this.data.subscribers || [];
    const all = records.map(normalizeSubscriberRecord);
    const stats = {
      total: all.length,
      active: all.filter(sub => sub.status === 'active').length,
      homeCount: all.filter(sub => sub.source === 'Trang chủ').length,
      blogCount: all.filter(sub => sub.source === 'Tạp chí').length,
      footerCount: all.filter(sub => sub.source === 'Chân trang').length
    };
    const sourceFilter = source && source !== 'all' ? normalizeSubscriberSource(source) : '';
    const keyword = removeVietnameseTones(search);
    const subscribers = all.filter(sub =>
      (!sourceFilter || sub.source === sourceFilter) &&
      (!keyword || removeVietnameseTones(sub.email).includes(keyword) || removeVietnameseTones(sub.source).includes(keyword))
    );
    return { subscribers, stats };
  }

  getSubscriberByEmail(email) {
    if (!this.data.subscribers) this.data.subscribers = [];
    const normalized = String(email || '').trim().toLowerCase();
    return this.data.subscribers.find(s => String(s.email || '').trim().toLowerCase() === normalized) || null;
  }

  getSubscriberById(id) {
    if (!this.data.subscribers) this.data.subscribers = [];
    const strId = String(id).trim();
    return this.data.subscribers.find(s => s.id === strId || String(s._id) === strId) || null;
  }

  updateSubscriber(id, updateData = {}) {
    const sub = this.getSubscriberById(id);
    if (!sub) return null;

    Object.assign(sub, updateData);
    sub.updatedAt = new Date();

    this.saveToFile({ atomic: true });

    if (this.isMongoConnected()) {
      Subscriber.findOneAndUpdate(toMongoQuery(id), { ...updateData, updatedAt: new Date() })
        .catch(err => console.error('[MongoDB Atlas Error updateSubscriber]:', err.message));
    }

    return sub;
  }

  _rememberSubscriber(record) {
    const subscriber = normalizeSubscriberRecord(record);
    const existing = this.getSubscriberById(subscriber.id);
    if (existing) {
      Object.assign(existing, subscriber);
      return existing;
    }
    this.data.subscribers.unshift(subscriber);
    return subscriber;
  }

  async findNewsletterSubscriberById(id) {
    if (!this.isMongoConnected()) return this.getSubscriberById(id);
    const record = await Subscriber.findOne(toMongoQuery(id)).lean();
    return record ? this._rememberSubscriber(record) : null;
  }

  async toggleSubscriberStatus(id) {
    const useMongo = this.isMongoConnected();
    const sub = await this.findNewsletterSubscriberById(id);
    if (!sub) return null;

    const status = sub.status === 'active' ? 'unsubscribed' : 'active';
    if (useMongo) {
      const saved = await Subscriber.findOneAndUpdate(
        { _id: sub._id, status: sub.status },
        { $set: { status } },
        { returnDocument: 'after' }
      ).lean();
      if (!saved) throw new Error('Trạng thái đăng ký vừa thay đổi. Hãy tải lại danh sách.');
      this._rememberSubscriber(saved);
      this.saveToFile({ atomic: true });
    } else {
      const previous = { status: sub.status, updatedAt: sub.updatedAt };
      Object.assign(sub, { status, updatedAt: new Date() });
      if (!this.saveToFile({ atomic: true })) {
        Object.assign(sub, previous);
        throw new Error('Không thể lưu trạng thái đăng ký.');
      }
    }
    return sub;
  }

  async createSubscriber({ email, source, ip = '' }) {
    const normalized = String(email || '').trim().toLowerCase();
    const newSub = {
      id: `sub_${randomUUID()}`,
      email: normalized,
      source: normalizeSubscriberSource(source),
      voucherCode: 'ATELIER100',
      voucherValue: 100000,
      status: 'active',
      ip,
      createdAt: new Date(),
      updatedAt: new Date()
    };

    if (this.isMongoConnected()) {
      const existing = await Subscriber.findOne({ email: normalized }).lean();
      if (existing) return { isNew: false, subscriber: this._rememberSubscriber(existing) };

      // An email-derived _id uses MongoDB's built-in unique index for concurrent signups.
      const key = new mongoose.Types.ObjectId(createHash('sha256').update(normalized).digest('hex').slice(0, 24));
      try {
        const result = await Subscriber.findOneAndUpdate(
          { _id: key, email: normalized },
          { $setOnInsert: newSub },
          { upsert: true, returnDocument: 'after', includeResultMetadata: true, timestamps: false }
        ).lean();
        const subscriber = this._rememberSubscriber(result.value);
        const isNew = !result.lastErrorObject.updatedExisting;
        if (isNew) this.saveToFile({ atomic: true });
        return { isNew, subscriber };
      } catch (error) {
        if (error.code !== 11000) throw error;
        const winner = await Subscriber.findOne({ _id: key, email: normalized }).lean();
        if (!winner) throw error;
        return { isNew: false, subscriber: this._rememberSubscriber(winner) };
      }
    }

    if (isServerless || process.env.MONGODB_URI) {
      throw new Error('MongoDB chưa sẵn sàng để lưu đăng ký bản tin.');
    }

    const existing = this.getSubscriberByEmail(normalized);
    if (existing) return { isNew: false, subscriber: existing };

    this.data.subscribers.unshift(newSub);
    if (!this.saveToFile({ atomic: true })) {
      this.data.subscribers.shift();
      throw new Error('Không thể ghi đăng ký vào dữ liệu cục bộ.');
    }
    return { isNew: true, subscriber: newSub };
  }

  async deleteSubscriber(id) {
    const useMongo = this.isMongoConnected();
    const removed = useMongo
      ? await Subscriber.findOneAndDelete(toMongoQuery(id)).lean()
      : this.getSubscriberById(id);
    if (!removed) return null;

    const subscriber = normalizeSubscriberRecord(removed);
    const cached = this.getSubscriberById(subscriber.id);
    if (cached) {
      const index = this.data.subscribers.indexOf(cached);
      this.data.subscribers.splice(index, 1);
      if (!this.saveToFile({ atomic: true }) && !useMongo) {
        this.data.subscribers.splice(index, 0, cached);
        throw new Error('Không thể lưu danh sách sau khi xóa đăng ký.');
      }
    }
    return subscriber;
  }

  // --- VOUCHERS & PROMOTIONS ---
  _isVoucherExpired(v) {
    if (!v.endDate) return false;
    return new Date() > new Date(v.endDate);
  }

  _isVoucherNotStarted(v) {
    if (!v.startDate) return false;
    return new Date() < new Date(v.startDate);
  }

  _isVoucherExhausted(v) {
    const limit = Number(v.usageLimit) || 0;
    const used = Number(v.usedCount) || 0;
    return limit > 0 && used >= limit;
  }

  getAllVouchers(options = {}) {
    if (!this.data.vouchers) this.data.vouchers = [];
    const { search, type, targetAudience, minTier, status, includeDeleted = false } = options;

    let list = this.data.vouchers.filter(v => includeDeleted ? true : !v.isDeleted);

    if (type && type !== 'all') {
      list = list.filter(v => v.type === type);
    }

    if (targetAudience && targetAudience !== 'all') {
      list = list.filter(v => (v.targetAudience || 'all') === targetAudience);
    }

    if (minTier && minTier !== 'all_filter') {
      list = list.filter(v => (v.minTier || 'none') === minTier);
    }

    if (status && status !== 'all') {
      if (status === 'active') {
        list = list.filter(v => v.isActive && !this._isVoucherExpired(v) && !this._isVoucherNotStarted(v) && !this._isVoucherExhausted(v));
      } else if (status === 'inactive') {
        list = list.filter(v => !v.isActive || this._isVoucherExpired(v) || this._isVoucherNotStarted(v) || this._isVoucherExhausted(v));
      } else if (status === 'expired') {
        list = list.filter(v => this._isVoucherExpired(v));
      } else if (status === 'paused') {
        list = list.filter(v => !v.isActive);
      }
    }

    if (search && search.trim()) {
      const q = removeVietnameseTones(search.toLowerCase());
      list = list.filter(v => {
        const code = (v.code || '').toLowerCase();
        const name = removeVietnameseTones(v.name || '');
        const desc = removeVietnameseTones(v.description || '');
        return code.includes(q) || name.includes(q) || desc.includes(q);
      });
    }

    return [...list].sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
  }

  getPublicAvailableVouchers() {
    if (!this.data.vouchers) this.data.vouchers = [];
    const now = new Date();
    return this.data.vouchers
      .filter(v => {
        if (v.isDeleted || !v.isActive) return false;
        if (v.startDate && now < new Date(v.startDate)) return false;
        if (v.endDate && now > new Date(v.endDate)) return false;
        if (this._isVoucherExhausted(v)) return false;
        return true;
      })
      .map(v => ({
        id: v.id,
        code: v.code,
        name: v.name,
        description: v.description,
        type: v.type,
        value: Number(v.value) || 0,
        maxDiscount: Number(v.maxDiscount) || 0,
        minOrderValue: Number(v.minOrderValue) || 0,
        targetAudience: v.targetAudience || 'all',
        minTier: ['none', 'silver', 'gold', 'vip'].includes(v.minTier) ? v.minTier : 'none',
        perUserLimit: Number(v.perUserLimit) || 0,
        usageLimit: Number(v.usageLimit) || 0,
        usedCount: Number(v.usedCount) || 0,
        endDate: v.endDate || null
      }))
      .sort((a, b) => a.minOrderValue - b.minOrderValue);
  }

  getTrashVouchers() {
    if (!this.data.vouchers) this.data.vouchers = [];
    return this.data.vouchers
      .filter(v => v.isDeleted === true)
      .sort((a, b) => new Date(b.deletedAt || b.createdAt || 0) - new Date(a.deletedAt || a.createdAt || 0));
  }

  getVoucherById(id) {
    if (!id || !this.data.vouchers) return null;
    const strId = String(id).trim();
    return this.data.vouchers.find(v => v.id === strId || String(v._id) === strId) || null;
  }

  getVoucherByCode(code) {
    if (!code || !this.data.vouchers) return null;
    const cleanCode = String(code).trim().toUpperCase();
    return this.data.vouchers.find(v => String(v.code || '').trim().toUpperCase() === cleanCode) || null;
  }

  getVoucherStats() {
    if (!this.data.vouchers) this.data.vouchers = [];
    const activeList = this.data.vouchers.filter(v => !v.isDeleted);
    const total = activeList.length;
    const running = activeList.filter(v => v.isActive && !this._isVoucherExpired(v) && !this._isVoucherNotStarted(v) && !this._isVoucherExhausted(v)).length;
    const inactiveOrExpired = total - running;
    const totalUsedCount = activeList.reduce((sum, v) => sum + (Number(v.usedCount) || 0), 0);
    const trashCount = this.data.vouchers.filter(v => v.isDeleted === true).length;

    return {
      total,
      running,
      inactiveOrExpired,
      totalUsedCount,
      trashCount
    };
  }

  createVoucher(data) {
    if (!this.data.vouchers) this.data.vouchers = [];
    const cleanCode = String(data.code || '').trim().toUpperCase().replace(/\s+/g, '');
    if (!/^[A-Z0-9_-]{3,}$/.test(cleanCode)) {
      throw new Error('Mã voucher phải có ít nhất 3 ký tự và chỉ gồm chữ in hoa, số, gạch ngang (-) hoặc gạch dưới (_).');
    }

    const duplicate = this.data.vouchers.find(v => String(v.code || '').toUpperCase() === cleanCode);
    if (duplicate) {
      throw new Error(`Mã voucher "${cleanCode}" đã tồn tại trong hệ thống (kể cả trong thùng rác). Vui lòng chọn mã khác!`);
    }

    const type = data.type === 'percent' ? 'percent' : 'fixed';
    const value = Number(data.value) || 0;
    if (value <= 0) {
      throw new Error('Giá trị giảm phải lớn hơn 0.');
    }
    if (type === 'percent' && value > 100) {
      throw new Error('Mức giảm theo phần trăm không được vượt quá 100%.');
    }

    const startDate = data.startDate ? new Date(data.startDate) : new Date();
    const endDate = data.endDate ? new Date(data.endDate) : null;
    if (isNaN(startDate.getTime())) {
      throw new Error('Thời gian bắt đầu không hợp lệ.');
    }
    if (endDate && isNaN(endDate.getTime())) {
      throw new Error('Thời gian kết thúc không hợp lệ.');
    }
    if (endDate && endDate <= startDate) {
      throw new Error('Thời gian kết thúc phải sau thời gian bắt đầu.');
    }

    const parsedPerUser = (data.perUserLimit !== undefined && data.perUserLimit !== '' && data.perUserLimit !== null)
      ? parseInt(data.perUserLimit, 10)
      : 1;
    const perUserLimit = Math.max(0, Number.isNaN(parsedPerUser) ? 1 : parsedPerUser);

    const newVoucher = {
      id: `vch_${Date.now()}`,
      code: cleanCode,
      name: (data.name || cleanCode).trim(),
      description: (data.description || '').trim(),
      type,
      value,
      maxDiscount: type === 'percent' ? Math.max(0, Number(data.maxDiscount) || 0) : 0,
      minOrderValue: Math.max(0, Number(data.minOrderValue) || 0),
      usageLimit: Math.max(0, parseInt(data.usageLimit, 10) || 0),
      usedCount: 0,
      perUserLimit,
      targetAudience: ['all', 'subscriber', 'logged_in'].includes(data.targetAudience) ? data.targetAudience : 'all',
      minTier: ['none', 'silver', 'gold', 'vip'].includes(data.minTier) ? data.minTier : 'none',
      startDate,
      endDate,
      isActive: data.isActive !== undefined ? Boolean(data.isActive) : true,
      isDeleted: false,
      deletedAt: null,
      createdAt: new Date(),
      updatedAt: new Date()
    };

    this.data.vouchers.unshift(newVoucher);
    this.saveToFile();

    if (this.isMongoConnected()) {
      Voucher.create({ ...newVoucher, _id: new mongoose.Types.ObjectId() })
        .then(doc => console.log(`[MongoDB Atlas] 🎟️ Đã tạo Voucher mới: ${doc.code}`))
        .catch(err => console.error('[MongoDB Atlas Error createVoucher]:', err.message));
    }

    return newVoucher;
  }

  updateVoucher(id, data) {
    const voucher = this.getVoucherById(id);
    if (!voucher) return null;

    if (data.code !== undefined) {
      const cleanCode = String(data.code || '').trim().toUpperCase().replace(/\s+/g, '');
      if (!/^[A-Z0-9_-]{3,}$/.test(cleanCode)) {
        throw new Error('Mã voucher phải có ít nhất 3 ký tự và chỉ gồm chữ in hoa, số, gạch ngang (-) hoặc gạch dưới (_).');
      }
      if (Number(voucher.usedCount) > 0 && cleanCode !== String(voucher.code || '').toUpperCase()) {
        throw new Error('Không thể đổi mã Code của voucher đã có lượt sử dụng.');
      }
      const duplicate = this.data.vouchers.find(v => v.id !== voucher.id && String(v.code || '').toUpperCase() === cleanCode);
      if (duplicate) {
        throw new Error(`Mã voucher "${cleanCode}" đã thuộc về chương trình khác.`);
      }
      voucher.code = cleanCode;
    }

    const nextType = data.type !== undefined ? (data.type === 'percent' ? 'percent' : 'fixed') : voucher.type;
    const nextValue = data.value !== undefined ? Number(data.value) : voucher.value;
    if (nextValue <= 0) {
      throw new Error('Giá trị giảm phải lớn hơn 0.');
    }
    if (nextType === 'percent' && nextValue > 100) {
      throw new Error('Mức giảm theo phần trăm không được vượt quá 100%.');
    }

    const nextStart = data.startDate ? new Date(data.startDate) : (voucher.startDate ? new Date(voucher.startDate) : new Date());
    const nextEnd = data.endDate === null || data.endDate === '' ? null : (data.endDate ? new Date(data.endDate) : (voucher.endDate ? new Date(voucher.endDate) : null));
    if (isNaN(nextStart.getTime())) {
      throw new Error('Thời gian bắt đầu không hợp lệ.');
    }
    if (nextEnd && isNaN(nextEnd.getTime())) {
      throw new Error('Thời gian kết thúc không hợp lệ.');
    }
    if (nextEnd && nextEnd <= nextStart) {
      throw new Error('Thời gian kết thúc phải sau thời gian bắt đầu.');
    }

    if (data.name !== undefined) voucher.name = String(data.name).trim() || voucher.code;
    if (data.description !== undefined) voucher.description = String(data.description).trim();
    voucher.type = nextType;
    voucher.value = nextValue;
    voucher.maxDiscount = nextType === 'percent' ? Math.max(0, Number(data.maxDiscount !== undefined ? data.maxDiscount : voucher.maxDiscount) || 0) : 0;
    if (data.minOrderValue !== undefined) voucher.minOrderValue = Math.max(0, Number(data.minOrderValue) || 0);
    if (data.usageLimit !== undefined) voucher.usageLimit = Math.max(0, parseInt(data.usageLimit, 10) || 0);
    if (data.perUserLimit !== undefined) {
      const parsedPerUser = parseInt(data.perUserLimit, 10);
      voucher.perUserLimit = Math.max(0, Number.isNaN(parsedPerUser) ? 0 : parsedPerUser);
    }
    if (data.targetAudience !== undefined && ['all', 'subscriber', 'logged_in'].includes(data.targetAudience)) {
      voucher.targetAudience = data.targetAudience;
    }
    if (data.minTier !== undefined && ['none', 'silver', 'gold', 'vip'].includes(data.minTier)) {
      voucher.minTier = data.minTier;
    }
    voucher.startDate = nextStart;
    voucher.endDate = nextEnd;
    if (data.isActive !== undefined) voucher.isActive = Boolean(data.isActive);
    voucher.updatedAt = new Date();

    this.saveToFile();

    if (this.isMongoConnected()) {
      const updatePayload = {
        code: voucher.code,
        name: voucher.name,
        description: voucher.description,
        type: voucher.type,
        value: voucher.value,
        maxDiscount: voucher.maxDiscount,
        minOrderValue: voucher.minOrderValue,
        usageLimit: voucher.usageLimit,
        perUserLimit: voucher.perUserLimit,
        targetAudience: voucher.targetAudience,
        minTier: ['none', 'silver', 'gold', 'vip'].includes(voucher.minTier) ? voucher.minTier : 'none',
        startDate: voucher.startDate,
        endDate: voucher.endDate,
        isActive: voucher.isActive,
        updatedAt: voucher.updatedAt
      };
      Voucher.findOneAndUpdate(toMongoQuery(id), updatePayload)
        .then(doc => console.log(`[MongoDB Atlas] ✏️ Đã cập nhật Voucher: ${doc?.code || voucher.code}`))
        .catch(err => console.error('[MongoDB Atlas Error updateVoucher]:', err.message));
    }

    return voucher;
  }

  toggleVoucherStatus(id) {
    const voucher = this.getVoucherById(id);
    if (!voucher) return null;

    voucher.isActive = !voucher.isActive;
    voucher.updatedAt = new Date();
    this.saveToFile();

    if (this.isMongoConnected()) {
      Voucher.findOneAndUpdate(toMongoQuery(id), { isActive: voucher.isActive, updatedAt: voucher.updatedAt })
        .catch(err => console.error('[MongoDB Atlas Error toggleVoucherStatus]:', err.message));
    }

    return voucher;
  }

  incrementVoucherUsage(code) {
    const voucher = this.getVoucherByCode(code);
    if (!voucher) return null;

    voucher.usedCount = (Number(voucher.usedCount) || 0) + 1;
    voucher.updatedAt = new Date();
    this.saveToFile();

    if (this.isMongoConnected()) {
      Voucher.findOneAndUpdate({ code: voucher.code }, { $inc: { usedCount: 1 }, updatedAt: voucher.updatedAt })
        .catch(err => console.error('[MongoDB Atlas Error incrementVoucherUsage]:', err.message));
    }

    return voucher;
  }

  decrementVoucherUsage(code) {
    const voucher = this.getVoucherByCode(code);
    if (!voucher) return null;

    voucher.usedCount = Math.max(0, (Number(voucher.usedCount) || 0) - 1);
    voucher.updatedAt = new Date();
    this.saveToFile();

    if (this.isMongoConnected()) {
      Voucher.findOneAndUpdate({ code: voucher.code }, { usedCount: voucher.usedCount, updatedAt: voucher.updatedAt })
        .catch(err => console.error('[MongoDB Atlas Error decrementVoucherUsage]:', err.message));
    }

    return voucher;
  }

  moveToTrashVoucher(id) {
    const voucher = this.getVoucherById(id);
    if (!voucher) return { success: false, message: 'Không tìm thấy mã voucher cần xóa.' };

    voucher.isDeleted = true;
    voucher.deletedAt = new Date().toISOString();
    voucher.isActive = false;
    voucher.updatedAt = new Date();
    this.saveToFile();

    if (this.isMongoConnected()) {
      Voucher.findOneAndUpdate(toMongoQuery(id), { isDeleted: true, deletedAt: new Date(), isActive: false })
        .then(doc => console.log(`[MongoDB Atlas] 🗑️ Đã chuyển Voucher ${doc?.code || voucher.code} vào Thùng Rác`))
        .catch(err => console.error('[MongoDB Atlas Error moveToTrashVoucher]:', err.message));
    }

    return { success: true, message: `Đã chuyển mã voucher "${voucher.code}" vào Thùng Rác.`, voucher };
  }

  restoreVoucher(id) {
    const voucher = this.getVoucherById(id);
    if (!voucher) return { success: false, message: 'Không tìm thấy mã voucher cần khôi phục.' };

    voucher.isDeleted = false;
    voucher.deletedAt = null;
    voucher.updatedAt = new Date();
    this.saveToFile();

    if (this.isMongoConnected()) {
      Voucher.findOneAndUpdate(toMongoQuery(id), { isDeleted: false, deletedAt: null })
        .then(doc => console.log(`[MongoDB Atlas] 🔄 Đã khôi phục Voucher ${doc?.code || voucher.code}`))
        .catch(err => console.error('[MongoDB Atlas Error restoreVoucher]:', err.message));
    }

    return { success: true, message: `Đã khôi phục mã voucher "${voucher.code}".`, voucher };
  }

  deleteVoucher(id) {
    if (!this.data.vouchers) this.data.vouchers = [];
    const strId = String(id).trim();
    const index = this.data.vouchers.findIndex(v => v.id === strId || String(v._id) === strId);
    if (index === -1) return false;

    const removed = this.data.vouchers.splice(index, 1)[0];
    this.saveToFile();

    if (this.isMongoConnected()) {
      Voucher.findOneAndDelete(toMongoQuery(id))
        .then(() => console.log(`[MongoDB Atlas] 🗑️ Đã xóa vĩnh viễn Voucher: ${removed.code}`))
        .catch(err => console.error('[MongoDB Atlas Error deleteVoucher]:', err.message));
    }

    return true;
  }

  emptyTrashVouchers() {
    const trashList = this.getTrashVouchers();
    const deleted = [];
    for (const v of trashList) {
      const ok = this.deleteVoucher(v.id);
      if (ok) deleted.push(v);
    }
    return deleted;
  }

  getStores() {
    return this.data.stores || [];
  }

  // --- CHECKOUT ANTI-SPAM RESTRICTIONS & OVERRIDES ---
  _normalizeRestrictionTarget(targetType, targetValue) {
    const type = String(targetType || '').trim().toLowerCase();
    const raw = String(targetValue || '').trim();
    if (!raw) return '';
    if (type === 'phone') return orderWorkflow.normalizePhone(raw) || raw;
    return raw;
  }

  getCheckoutRestrictions({ activeOnly = false } = {}) {
    if (!Array.isArray(this.data.checkoutRestrictions)) {
      this.data.checkoutRestrictions = [];
    }
    const nowMs = Date.now();
    const list = this.data.checkoutRestrictions.slice().sort((a, b) =>
      String(b.createdAt || '').localeCompare(String(a.createdAt || ''))
    );
    if (!activeOnly) return list;
    return list.filter(r => r && r.active !== false && (!r.expiresAt || Date.parse(r.expiresAt) > nowMs));
  }

  addCheckoutRestriction({
    action = 'lock',
    targetType,
    targetValue,
    displayName = '',
    mode = '24h',
    durationHours = null,
    reason = '',
    createdBy = '',
    createdByName = ''
  } = {}) {
    const cleanType = ['user', 'phone', 'ip'].includes(String(targetType || '').trim().toLowerCase())
      ? String(targetType).trim().toLowerCase()
      : '';
    const normValue = this._normalizeRestrictionTarget(cleanType, targetValue);
    if (!cleanType || !normValue) {
      throw new Error('Đối tượng khóa/mở khóa không hợp lệ (chấp nhận user, phone hoặc ip).');
    }

    if (!Array.isArray(this.data.checkoutRestrictions)) {
      this.data.checkoutRestrictions = [];
    }

    const cleanAction = action === 'allow_override' ? 'allow_override' : 'lock';
    const allowedModes = ['2h', '24h', 'permanent', 'override_24h'];
    const cleanMode = allowedModes.includes(mode)
      ? mode
      : (cleanAction === 'allow_override' ? 'override_24h' : '24h');

    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();

    let resolvedHours = null;
    if (cleanMode !== 'permanent') {
      if (Number(durationHours) > 0) resolvedHours = Number(durationHours);
      else if (cleanMode === '2h') resolvedHours = 2;
      else resolvedHours = 24;
    }
    const expiresAt = resolvedHours ? new Date(nowMs + resolvedHours * 3600000).toISOString() : null;

    // Deactivate older active records of the same action/target; if locking, also revoke active overrides
    for (const r of this.data.checkoutRestrictions) {
      if (!r || r.active === false) continue;
      const sameTarget = r.targetType === cleanType && r.targetValue === normValue;
      if (!sameTarget) continue;
      if (r.action === cleanAction || (cleanAction === 'lock' && r.action === 'allow_override')) {
        r.active = false;
        r.unlockedAt = nowIso;
        r.unlockedBy = createdBy || 'system';
        if (this.isMongoConnected()) {
          CheckoutRestriction.updateOne({ id: r.id }, { active: false, unlockedAt: new Date(nowIso), unlockedBy: r.unlockedBy })
            .catch(err => console.error('[MongoDB Error deactivate restriction]:', err.message));
        }
      }
    }

    const record = {
      id: `rst_${nowMs}_${Math.random().toString(36).slice(2, 7)}`,
      action: cleanAction,
      targetType: cleanType,
      targetValue: normValue,
      displayName: String(displayName || '').trim(),
      mode: cleanMode,
      expiresAt,
      reason: String(reason || '').trim() || (cleanAction === 'lock'
        ? `Quản trị viên khóa đặt hàng (${cleanMode === 'permanent' ? 'vĩnh viễn' : `${resolvedHours} giờ`})`
        : 'Quản trị viên mở khóa & cấp miễn trừ 24 giờ'),
      active: true,
      createdBy: String(createdBy || ''),
      createdByName: String(createdByName || ''),
      unlockedAt: null,
      unlockedBy: '',
      createdAt: nowIso,
      updatedAt: nowIso
    };

    this.data.checkoutRestrictions.unshift(record);
    this.saveToFile();

    if (this.isMongoConnected()) {
      CheckoutRestriction.create({
        ...record,
        expiresAt: record.expiresAt ? new Date(record.expiresAt) : null,
        createdAt: new Date(nowIso),
        updatedAt: new Date(nowIso)
      }).catch(err => console.error('[MongoDB Error addCheckoutRestriction]:', err.message));
    }

    return record;
  }

  unlockCheckoutTarget({
    restrictionId = '',
    targetType = '',
    targetValue = '',
    unlockedBy = '',
    unlockedByName = '',
    grantOverride = true,
    overrideHours = 24,
    reason = ''
  } = {}) {
    if (!Array.isArray(this.data.checkoutRestrictions)) {
      this.data.checkoutRestrictions = [];
    }

    const cleanId = String(restrictionId || '').trim();
    const cleanType = ['user', 'phone', 'ip'].includes(String(targetType || '').trim().toLowerCase())
      ? String(targetType).trim().toLowerCase()
      : '';
    const normValue = cleanType ? this._normalizeRestrictionTarget(cleanType, targetValue) : '';
    const nowIso = new Date().toISOString();

    let unlockedCount = 0;
    let resolvedType = cleanType;
    let resolvedValue = normValue;
    let resolvedName = '';

    for (const r of this.data.checkoutRestrictions) {
      if (!r || r.active === false || r.action !== 'lock') continue;
      const byId = Boolean(cleanId && (r.id === cleanId || String(r._id) === cleanId));
      const byTarget = Boolean(cleanType && normValue && r.targetType === cleanType && r.targetValue === normValue);
      if (byId || byTarget) {
        r.active = false;
        r.unlockedAt = nowIso;
        r.unlockedBy = String(unlockedBy || 'staff');
        r.updatedAt = nowIso;
        unlockedCount += 1;
        if (!resolvedType) resolvedType = r.targetType;
        if (!resolvedValue) resolvedValue = r.targetValue;
        if (!resolvedName && r.displayName) resolvedName = r.displayName;
        if (this.isMongoConnected()) {
          CheckoutRestriction.updateOne(
            { id: r.id },
            { active: false, unlockedAt: new Date(nowIso), unlockedBy: r.unlockedBy, updatedAt: new Date(nowIso) }
          ).catch(err => console.error('[MongoDB Error unlockCheckoutTarget]:', err.message));
        }
      }
    }

    let overrideRecord = null;
    if (grantOverride && resolvedType && resolvedValue) {
      overrideRecord = this.addCheckoutRestriction({
        action: 'allow_override',
        targetType: resolvedType,
        targetValue: resolvedValue,
        displayName: resolvedName,
        mode: 'override_24h',
        durationHours: Number(overrideHours) > 0 ? Number(overrideHours) : 24,
        reason: String(reason || '').trim() || 'Quản trị viên mở khóa đặt hàng (miễn trừ 24 giờ)',
        createdBy: String(unlockedBy || 'staff'),
        createdByName: String(unlockedByName || '')
      });
    } else if (unlockedCount > 0) {
      this.saveToFile();
    }

    return { unlockedCount, overrideRecord };
  }

  // --- USER CARTS (PER-ACCOUNT PERSISTENT CART IN MONGODB & STORE.JSON) ---
  _resolveCartProductVariant(product, rawItem = {}) {
    const skuRes = sizeCatalog.resolveProductSkuSelection(product, {
      variantId: rawItem.variantId || '',
      color: rawItem.color || '',
      size: rawItem.size || ''
    });

    if (!skuRes.ok) {
      return {
        ok: false,
        error: skuRes.error,
        price: 0,
        availableStock: 0,
        color: String(rawItem.color || '').trim() || 'Tiêu chuẩn',
        size: String(rawItem.size || '').trim(),
        variantId: String(rawItem.variantId || '').trim(),
        image: String(rawItem.image || '').trim() || product.image || (Array.isArray(product.images) && product.images[0]) || '/images/placeholder-accessory.svg'
      };
    }

    return {
      ok: true,
      error: '',
      price: skuRes.price,
      availableStock: skuRes.stock,
      color: skuRes.resolvedColor || 'Tiêu chuẩn',
      size: skuRes.resolvedSize || '',
      variantId: skuRes.resolvedVariantId || '',
      image: String(rawItem.image || '').trim() || skuRes.image
    };
  }

  _hydrateAndNormalizeCartItems(rawItems = []) {
    const merged = [];
    const indexByKey = new Map();

    for (const raw of (rawItems || [])) {
      if (!raw) continue;
      const pid = String(raw.productId || raw.id || '').trim();
      if (!pid) continue;
      const product = this.getProductById(pid);
      if (!product || product.isDeleted || product.isHidden) continue;

      const resolved = this._resolveCartProductVariant(product, raw);
      if (!resolved.ok || resolved.price <= 0 || resolved.availableStock <= 0) continue;

      const qty = Math.max(1, parseInt(raw.quantity, 10) || 1);
      const itemKey = sizeCatalog.buildCartLineKey(product.id, resolved.variantId, resolved.color, resolved.size);

      if (indexByKey.has(itemKey)) {
        const idx = indexByKey.get(itemKey);
        merged[idx].quantity = Math.min(resolved.availableStock, merged[idx].quantity + qty);
      } else {
        indexByKey.set(itemKey, merged.length);
        merged.push({
          id: product.id,
          productId: product.id,
          name: product.name,
          price: resolved.price,
          image: resolved.image,
          color: resolved.color,
          size: resolved.size,
          variantId: resolved.variantId,
          quantity: Math.min(resolved.availableStock, qty),
          maxStock: resolved.availableStock,
          addedAt: raw.addedAt || new Date().toISOString()
        });
      }
    }
    return merged;
  }

  _persistCartMongo(cartRecord) {
    if (!this.isMongoConnected() || !cartRecord || !cartRecord.userId) return;
    const mongoItems = (cartRecord.items || []).map(it => ({
      productId: String(it.productId || it.id),
      name: String(it.name || ''),
      price: Number(it.price) || 0,
      image: String(it.image || ''),
      color: String(it.color || 'Tiêu chuẩn'),
      size: String(it.size || ''),
      variantId: String(it.variantId || ''),
      quantity: Math.max(1, parseInt(it.quantity, 10) || 1),
      addedAt: it.addedAt ? new Date(it.addedAt) : new Date()
    }));
    const userObjId = mongoose.Types.ObjectId.isValid(cartRecord.user)
      ? cartRecord.user
      : null;

    Cart.findOneAndUpdate(
      { userId: String(cartRecord.userId) },
      {
        $set: {
          userId: String(cartRecord.userId),
          user: userObjId,
          items: mongoItems,
          updatedAt: new Date()
        }
      },
      { upsert: true, returnDocument: 'after' }
    ).catch(err => console.error('[MongoDB Atlas Error persistCart]:', err.message));
  }

  _buildHydratedCartPayload(userId, rawItems = [], updatedAt = null) {
    const items = this._hydrateAndNormalizeCartItems(rawItems);
    const totalQuantity = items.reduce((sum, it) => sum + (Number(it.quantity) || 1), 0);
    const subtotal = items.reduce((sum, it) => sum + ((Number(it.price) || 0) * (Number(it.quantity) || 1)), 0);
    return {
      userId: String(userId || ''),
      items,
      totalQuantity,
      subtotal,
      updatedAt: updatedAt || new Date().toISOString()
    };
  }

  getCartByUserId(userId) {
    const cleanUserId = String(userId || '').trim();
    if (!cleanUserId) {
      return { userId: '', items: [], totalQuantity: 0, subtotal: 0, updatedAt: new Date().toISOString() };
    }
    if (!Array.isArray(this.data.carts)) this.data.carts = [];
    const existing = this.data.carts.find(c => c && String(c.userId) === cleanUserId);
    return this._buildHydratedCartPayload(cleanUserId, existing ? existing.items : [], existing?.updatedAt);
  }

  setUserCart(userId, rawItems = []) {
    const cleanUserId = String(userId || '').trim();
    if (!cleanUserId) throw new Error('Thiếu userId để lưu giỏ hàng.');
    if (!Array.isArray(this.data.carts)) this.data.carts = [];

    const normalized = this._hydrateAndNormalizeCartItems(rawItems);
    const userObj = this.findUserByIdExact(cleanUserId);
    const mongoUserRef = userObj && userObj._id && mongoose.Types.ObjectId.isValid(String(userObj._id))
      ? String(userObj._id)
      : null;
    const nowIso = new Date().toISOString();

    const storedItems = normalized.map(it => ({
      productId: it.productId,
      name: it.name,
      price: it.price,
      image: it.image,
      color: it.color,
      size: it.size || '',
      variantId: it.variantId,
      quantity: it.quantity,
      addedAt: it.addedAt
    }));

    let record = this.data.carts.find(c => c && String(c.userId) === cleanUserId);
    if (!record) {
      record = {
        userId: cleanUserId,
        user: mongoUserRef,
        items: storedItems,
        createdAt: nowIso,
        updatedAt: nowIso
      };
      this.data.carts.unshift(record);
    } else {
      record.user = mongoUserRef || record.user || null;
      record.items = storedItems;
      record.updatedAt = nowIso;
    }

    this.saveToFile();
    this._persistCartMongo(record);
    return this._buildHydratedCartPayload(cleanUserId, record.items, nowIso);
  }

  addItemToUserCart(userId, rawItem = {}) {
    const cleanUserId = String(userId || '').trim();
    if (!cleanUserId) return { ok: false, statusCode: 401, message: 'Vui lòng đăng nhập.' };

    const pid = String(rawItem.productId || rawItem.id || '').trim();
    const product = this.getProductById(pid);
    if (!product || product.isDeleted || product.isHidden) {
      return { ok: false, statusCode: 400, message: 'Sản phẩm không tồn tại hoặc đã ngừng kinh doanh.' };
    }

    const resolved = this._resolveCartProductVariant(product, rawItem);
    if (!resolved.ok) {
      return { ok: false, statusCode: 400, message: resolved.error || 'Vui lòng chọn đầy đủ màu sắc / kích thước hợp lệ.' };
    }
    if (resolved.price <= 0) {
      return { ok: false, statusCode: 400, message: 'Giá sản phẩm không hợp lệ, không thể thêm vào giỏ hàng.' };
    }

    const labelSummary = sizeCatalog.formatVariantSummary({ color: resolved.color, size: resolved.size });
    if (resolved.availableStock <= 0) {
      return { ok: false, statusCode: 400, message: `Sản phẩm "${product.name}" (${labelSummary}) hiện đã hết hàng.` };
    }

    const addQty = Math.max(1, parseInt(rawItem.quantity, 10) || 1);
    const current = this.getCartByUserId(cleanUserId).items;
    const matchKey = sizeCatalog.buildCartLineKey(product.id, resolved.variantId, resolved.color, resolved.size);
    const idx = current.findIndex(it =>
      sizeCatalog.buildCartLineKey(it.productId || it.id, it.variantId, it.color, it.size) === matchKey
    );

    const existingQty = idx !== -1 ? Number(current[idx].quantity) || 0 : 0;
    const targetQty = existingQty + addQty;
    if (targetQty > resolved.availableStock) {
      return {
        ok: false,
        statusCode: 400,
        message: `Sản phẩm "${product.name}" (${labelSummary}) chỉ còn tối đa ${resolved.availableStock} cái trong kho.`
      };
    }

    if (idx !== -1) {
      current[idx].quantity = targetQty;
      current[idx].price = resolved.price;
      current[idx].image = resolved.image;
      current[idx].size = resolved.size;
    } else {
      current.push({
        productId: product.id,
        name: product.name,
        price: resolved.price,
        image: resolved.image,
        color: resolved.color,
        size: resolved.size,
        variantId: resolved.variantId,
        quantity: targetQty,
        addedAt: new Date().toISOString()
      });
    }

    const cart = this.setUserCart(cleanUserId, current);
    return {
      ok: true,
      message: `Đã thêm ${addQty}x "${product.name}" (${labelSummary}) vào giỏ hàng của bạn!`,
      cart
    };
  }

  _findCartItemIndex(items, { productId = '', id = '', color = '', size = '', variantId = '', index = null } = {}) {
    const pid = String(productId || id || '').trim();
    const vid = String(variantId || '').trim();
    const cleanColor = sizeCatalog.normalizeKey(color || '');
    const cleanSize = sizeCatalog.normalizeKey(size || '');

    if (pid) {
      // Exact match checking product + variant/color + size
      const exactIdx = items.findIndex(it => {
        if (String(it.productId || it.id) !== pid) return false;
        const itSize = sizeCatalog.normalizeKey(it.size || '');
        const itVid = String(it.variantId || '');
        const itColor = sizeCatalog.normalizeKey(it.color || '');
        const sizeMatches = cleanSize ? (itSize === cleanSize) : (!itSize);
        if (vid && itVid === vid && (!cleanSize || itSize === cleanSize)) return true;
        if (cleanColor && itColor === cleanColor && sizeMatches) return true;
        if (!vid && !cleanColor && cleanSize && itSize === cleanSize) return true;
        if (!vid && !cleanColor && !cleanSize && !itSize) return true;
        return false;
      });
      if (exactIdx !== -1) return exactIdx;

      // Secondary match by productId + size only (in case color string formatted differently)
      if (cleanSize) {
        const byProdSize = items.findIndex(it =>
          String(it.productId || it.id) === pid && sizeCatalog.normalizeKey(it.size || '') === cleanSize
        );
        if (byProdSize !== -1) return byProdSize;
      }

      if (!cleanSize && !cleanColor && !vid) {
        const byProductOnly = items.findIndex(it => String(it.productId || it.id) === pid);
        if (byProductOnly !== -1) return byProductOnly;
      }
    }

    if (index !== null && index !== undefined && Number.isInteger(Number(index))) {
      const idx = Number(index);
      if (idx >= 0 && idx < items.length) return idx;
    }
    return -1;
  }

  updateUserCartItem(userId, opts = {}) {
    const cleanUserId = String(userId || '').trim();
    const current = this.getCartByUserId(cleanUserId).items;
    const idx = this._findCartItemIndex(current, opts);
    if (idx === -1) {
      return { ok: false, statusCode: 404, message: 'Không tìm thấy sản phẩm trong giỏ hàng.' };
    }

    const nextQty = parseInt(opts.quantity, 10);
    if (Number.isNaN(nextQty) || nextQty <= 0) {
      current.splice(idx, 1);
      const cart = this.setUserCart(cleanUserId, current);
      return { ok: true, message: 'Đã xóa sản phẩm khỏi giỏ hàng.', cart };
    }

    const item = current[idx];
    const product = this.getProductById(item.productId || item.id);
    if (!product || product.isDeleted || product.isHidden) {
      current.splice(idx, 1);
      const cart = this.setUserCart(cleanUserId, current);
      return { ok: true, cart };
    }

    const resolved = this._resolveCartProductVariant(product, item);
    if (!resolved.ok) {
      return { ok: false, statusCode: 400, message: resolved.error || 'Biến thể hoặc size không còn khả dụng.' };
    }
    if (nextQty > resolved.availableStock) {
      const lbl = sizeCatalog.formatVariantSummary({ color: resolved.color, size: resolved.size });
      return {
        ok: false,
        statusCode: 400,
        message: `Sản phẩm "${product.name}" (${lbl}) chỉ còn tối đa ${resolved.availableStock} cái trong kho.`
      };
    }

    current[idx].quantity = nextQty;
    current[idx].price = resolved.price;
    const cart = this.setUserCart(cleanUserId, current);
    return { ok: true, message: 'Đã cập nhật số lượng sản phẩm.', cart };
  }

  removeUserCartItem(userId, opts = {}) {
    const cleanUserId = String(userId || '').trim();
    const current = this.getCartByUserId(cleanUserId).items;
    const idx = this._findCartItemIndex(current, opts);
    if (idx !== -1) {
      current.splice(idx, 1);
    }
    const cart = this.setUserCart(cleanUserId, current);
    return { ok: true, cart };
  }

  clearUserCart(userId) {
    const cleanUserId = String(userId || '').trim();
    if (!cleanUserId) {
      return { ok: true, cart: { userId: '', items: [], totalQuantity: 0, subtotal: 0 } };
    }
    const cart = this.setUserCart(cleanUserId, []);
    return { ok: true, cart };
  }
}

// Export singleton instance
const dbStore = new DBStore();
module.exports = dbStore;
