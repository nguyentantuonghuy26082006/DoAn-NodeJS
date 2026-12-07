const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');
const Wishlist = require('../models/Wishlist');
const dbStore = require('./dbStore');
const { isServerless } = require('../utils/runtimeEnv');
const sizeCatalog = require('../utils/sizeCatalog');

const DEFAULT_DATA_FILE = path.join(__dirname, '../data/wishlists.json');

function toIsoSafe(val) {
  if (!val) return new Date().toISOString();
  const d = new Date(val);
  return Number.isNaN(d.getTime()) ? new Date().toISOString() : d.toISOString();
}

function normalizeItems(rawItems = []) {
  if (!Array.isArray(rawItems)) return [];
  const seen = new Set();
  const out = [];
  for (const entry of rawItems) {
    if (!entry) continue;
    const pid = typeof entry === 'string'
      ? entry.trim()
      : String(entry.productId || entry.id || '').trim();
    if (!pid || seen.has(pid)) continue;
    seen.add(pid);
    out.push({
      productId: pid,
      savedAt: toIsoSafe(typeof entry === 'object' ? entry.savedAt : null)
    });
  }
  out.sort((a, b) => new Date(b.savedAt).getTime() - new Date(a.savedAt).getTime());
  return out;
}

class WishlistStore {
  constructor() {
    this._byUser = new Map();
    this._localLoaded = false;
    this._mongoHydrated = false;
    this._hydratingPromise = null;
    this._userOpChains = new Map();
    this._pendingAll = new Set();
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
          for (const rec of parsed) {
            if (!rec || !rec.userId) continue;
            const uid = String(rec.userId).trim();
            if (!uid) continue;
            this._byUser.set(uid, {
              userId: uid,
              user: rec.user || null,
              items: normalizeItems(rec.items),
              updatedAt: toIsoSafe(rec.updatedAt || rec.createdAt)
            });
          }
        }
      }
    } catch (err) {
      console.error('[WishlistStore] Lỗi đọc local wishlists.json:', err.message);
    }
  }

  _saveLocalFile() {
    if (isServerless) return;
    try {
      const dir = path.dirname(DEFAULT_DATA_FILE);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      const list = Array.from(this._byUser.values());
      const tmpPath = `${DEFAULT_DATA_FILE}.tmp.${process.pid}.${Date.now()}`;
      fs.writeFileSync(tmpPath, JSON.stringify(list, null, 2), 'utf8');
      fs.renameSync(tmpPath, DEFAULT_DATA_FILE);
    } catch (err) {
      console.error('[WishlistStore] Lỗi ghi local wishlists.json:', err.message);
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
        const docs = await Wishlist.find({}).lean();
        if (Array.isArray(docs)) {
          this._byUser.clear();
          for (const doc of docs) {
            if (!doc || !doc.userId) continue;
            const uid = String(doc.userId).trim();
            if (!uid) continue;
            this._byUser.set(uid, {
              userId: uid,
              user: doc.user ? String(doc.user) : null,
              items: normalizeItems(doc.items),
              updatedAt: toIsoSafe(doc.updatedAt || doc.createdAt)
            });
          }
          this._saveLocalFile();
        }
        this._mongoHydrated = true;
      } catch (err) {
        console.error('[WishlistStore] Lỗi đồng bộ từ MongoDB Atlas:', err.message);
      } finally {
        this._hydratingPromise = null;
      }
    })();

    await this._hydratingPromise;
  }

  _resolveCanonicalUser(userId) {
    const cleanId = String(userId || '').trim();
    if (!cleanId) return null;
    const u = dbStore.findUserByIdExact ? dbStore.findUserByIdExact(cleanId) : dbStore.findUserById(cleanId);
    if (!u || u.isDeleted) return null;
    const mongoUserRef =
      u._id && mongoose.Types.ObjectId.isValid(String(u._id))
        ? new mongoose.Types.ObjectId(String(u._id))
        : null;
    return {
      userId: String(u.id),
      mongoUserRef
    };
  }

  _resolveActiveProduct(productId) {
    const cleanPid = String(productId || '').trim();
    if (!cleanPid) return null;
    const prod = dbStore.getProductById(cleanPid);
    if (!prod || prod.isDeleted || prod.isHidden) return null;
    return prod;
  }

  _hydrateProductSummary(prod, savedAt) {
    let minPrice = Math.max(0, Number(prod.price) || 0);
    let origPrice = Math.max(minPrice, Number(prod.originalPrice) || minPrice);
    let disc = 0;
    let displayImg =
      (Array.isArray(prod.images) && prod.images[0]) ||
      prod.image ||
      '/images/placeholder-accessory.svg';

    const hasVariants = Boolean(prod.hasVariants && Array.isArray(prod.variants) && prod.variants.length > 0);
    const hasSizesList = Boolean(prod.hasSizes && Array.isArray(prod.sizes) && prod.sizes.length > 0);
    const variantsHaveSizes = hasVariants && prod.variants.some(v => v && String(v.size || '').trim() !== '');
    const skuMode = (hasVariants && (Boolean(prod.hasSizes) || variantsHaveSizes))
      ? '2d'
      : ((!hasVariants && hasSizesList) ? 'size' : (hasVariants ? 'color' : 'simple'));

    if (hasVariants) {
      const validVars = prod.variants
        .filter(v => v && Number(v.price) > 0)
        .sort((a, b) => Number(a.price) - Number(b.price));
      const minVar = validVars[0] || prod.variants[0] || null;
      if (minVar) {
        minPrice = Math.max(0, Number(minVar.price) || minPrice);
        origPrice = Math.max(minPrice, Number(minVar.originalPrice) || minPrice);
        if (minVar.image) displayImg = minVar.image;
      }
    }

    if (origPrice > minPrice && minPrice > 0) {
      disc = Math.max(1, Math.floor(((origPrice - minPrice) / origPrice) * 100 + 1e-9));
    }

    const variants = hasVariants
      ? prod.variants.filter(Boolean).map(v => {
          const vPrice = Number(v.price) > 0 ? Number(v.price) : minPrice;
          const vOrig = Number(v.originalPrice) > 0 ? Number(v.originalPrice) : Math.max(vPrice, origPrice);
          const colorName = String(v.colorName || '').trim() ||
            (v.size ? String(v.name || '').split('/')[0].trim() : String(v.name || '').trim()) ||
            'Tiêu chuẩn';
          return {
            id: String(v.id || ''),
            name: String(v.name || colorName),
            colorName,
            hex: v.color || '#111827',
            size: String(v.size || '').trim(),
            price: vPrice,
            originalPrice: vOrig,
            stock: Math.max(0, Math.round(Number(v.stock) || 0)),
            image: v.image || displayImg
          };
        })
      : [];

    const colors = hasVariants
      ? sizeCatalog.extractUniqueColorsFromVariants(prod.variants)
      : (Array.isArray(prod.colors) && prod.colors.length > 0
          ? prod.colors.filter(Boolean).map(c => ({
              name: typeof c === 'string' ? c.trim() : String(c.name || 'Tiêu chuẩn').trim(),
              hex: (typeof c === 'object' && c.hex) ? c.hex : '#111827',
              image: (typeof c === 'object' && c.image) ? c.image : ''
            }))
          : []);

    let sizes = [];
    if (skuMode === '2d') {
      sizes = sizeCatalog.buildSizeSummaryFromVariants(prod.variants, sizeCatalog.extractOrderedSizes(prod)).map(s => ({
        name: String(s.name || '').trim(),
        stock: Math.max(0, Math.round(Number(s.stock) || 0))
      }));
    } else if (skuMode === 'size') {
      sizes = prod.sizes.filter(Boolean).map(s => {
        const sPrice = Number(s.price) > 0 ? Number(s.price) : minPrice;
        const sOrig = Number(s.originalPrice) > 0
          ? Number(s.originalPrice)
          : (Number(s.price) > 0 ? Number(s.price) : origPrice);
        return {
          name: String(s.name || '').trim(),
          stock: Math.max(0, Math.round(Number(s.stock) || 0)),
          price: sPrice,
          originalPrice: sOrig
        };
      });
    }

    let stock = Math.max(0, Math.round(Number(prod.stock) || 0));
    if (skuMode === '2d' || skuMode === 'color') {
      stock = variants.reduce((sum, v) => sum + v.stock, 0);
    } else if (skuMode === 'size') {
      stock = sizes.reduce((sum, s) => sum + s.stock, 0);
    }

    let defaultSelection;
    if (skuMode === '2d' || skuMode === 'color') {
      const pick = variants.find(v => v.stock > 0) || variants[0] || null;
      defaultSelection = pick
        ? {
            variantId: pick.id,
            color: pick.colorName,
            size: pick.size || '',
            price: pick.price,
            originalPrice: pick.originalPrice,
            stock: pick.stock,
            image: pick.image || displayImg
          }
        : { variantId: '', color: 'Tiêu chuẩn', size: '', price: minPrice, originalPrice: origPrice, stock, image: displayImg };
    } else if (skuMode === 'size') {
      const pickSize = sizes.find(s => s.stock > 0) || sizes[0] || null;
      const pickColor = colors[0] || null;
      defaultSelection = {
        variantId: '',
        color: pickColor ? pickColor.name : 'Tiêu chuẩn',
        size: pickSize ? pickSize.name : '',
        price: pickSize ? pickSize.price : minPrice,
        originalPrice: pickSize ? pickSize.originalPrice : origPrice,
        stock: pickSize ? pickSize.stock : stock,
        image: (pickColor && pickColor.image) || displayImg
      };
    } else {
      const pickColor = colors[0] || null;
      defaultSelection = {
        variantId: '',
        color: pickColor ? pickColor.name : 'Tiêu chuẩn',
        size: '',
        price: minPrice,
        originalPrice: origPrice,
        stock,
        image: (pickColor && pickColor.image) || displayImg
      };
    }

    return {
      productId: String(prod.id),
      id: String(prod.id),
      name: prod.name,
      slug: prod.slug,
      categoryName: prod.categoryName || 'Phụ kiện',
      price: minPrice,
      originalPrice: origPrice,
      discount: disc,
      image: displayImg,
      stock,
      inStock: stock > 0,
      hasVariants,
      hasSizes: Boolean(hasSizesList || skuMode === '2d'),
      skuMode,
      variants,
      colors,
      sizes,
      defaultSelection,
      needsVariantSelection: Boolean(colors.length > 1 || sizes.length > 1),
      isSale: Boolean(prod.isSale) && disc >= 15,
      isFeatured: Boolean(prod.isFeatured),
      savedAt: toIsoSafe(savedAt)
    };
  }

  _buildWishlistPayload(userId, rawItems = [], updatedAt = null) {
    const cleanItems = normalizeItems(rawItems);
    const items = [];
    const productIds = [];
    for (const entry of cleanItems) {
      const prod = this._resolveActiveProduct(entry.productId);
      if (!prod) continue;
      if (!productIds.includes(String(prod.id))) {
        productIds.push(String(prod.id));
        items.push(this._hydrateProductSummary(prod, entry.savedAt));
      }
    }
    return {
      userId: String(userId || ''),
      count: productIds.length,
      productIds,
      items,
      updatedAt: toIsoSafe(updatedAt)
    };
  }

  getWishlistIdsSync(userId) {
    this._ensureLocalLoaded();
    const resolvedUser = this._resolveCanonicalUser(userId);
    if (!resolvedUser) return [];
    const rec = this._byUser.get(resolvedUser.userId);
    if (!rec || !Array.isArray(rec.items)) return [];
    const ids = [];
    for (const entry of normalizeItems(rec.items)) {
      const prod = this._resolveActiveProduct(entry.productId);
      if (prod && !ids.includes(String(prod.id))) {
        ids.push(String(prod.id));
      }
    }
    return ids;
  }

  _runSerializedForUser(userKey, fn) {
    const prev = this._userOpChains.get(userKey) || Promise.resolve();
    const run = prev.catch(() => {}).then(() => fn());
    this._userOpChains.set(userKey, run);
    this._pendingAll.add(run);
    run.finally(() => {
      this._pendingAll.delete(run);
      if (this._userOpChains.get(userKey) === run) {
        this._userOpChains.delete(userKey);
      }
    });
    return run;
  }

  async _persistUserItems(user, cleanItems) {
    const nowIso = new Date().toISOString();
    const record = {
      userId: user.userId,
      user: user.mongoUserRef ? String(user.mongoUserRef) : null,
      items: cleanItems,
      updatedAt: nowIso
    };
    this._byUser.set(user.userId, record);
    this._saveLocalFile();

    if (this._isMongoConnected()) {
      await Wishlist.findOneAndUpdate(
        { userId: user.userId },
        {
          $set: {
            user: user.mongoUserRef || null,
            items: cleanItems.map(it => ({
              productId: it.productId,
              savedAt: new Date(it.savedAt)
            }))
          }
        },
        {
          upsert: true,
          returnDocument: 'after',
          setDefaultsOnInsert: true
        }
      );
    }

    return record;
  }

  async getUserWishlist(userId) {
    await this.ensureHydrated();
    const user = this._resolveCanonicalUser(userId);
    if (!user) {
      return { userId: '', count: 0, productIds: [], items: [], updatedAt: new Date().toISOString() };
    }

    if (this._isMongoConnected()) {
      try {
        const doc = await Wishlist.findOne({ userId: user.userId }).lean();
        if (doc) {
          this._byUser.set(user.userId, {
            userId: user.userId,
            user: doc.user ? String(doc.user) : (user.mongoUserRef ? String(user.mongoUserRef) : null),
            items: normalizeItems(doc.items),
            updatedAt: toIsoSafe(doc.updatedAt || doc.createdAt)
          });
          this._saveLocalFile();
        }
      } catch (err) {
        console.error('[WishlistStore] Lỗi đọc MongoDB user wishlist:', err.message);
      }
    }

    const rec = this._byUser.get(user.userId);
    return this._buildWishlistPayload(user.userId, rec ? rec.items : [], rec?.updatedAt);
  }

  async addItem(userId, productId) {
    await this.ensureHydrated();
    const user = this._resolveCanonicalUser(userId);
    if (!user) {
      return { ok: false, statusCode: 401, message: 'Vui lòng đăng nhập để lưu sản phẩm yêu thích.' };
    }

    const prod = this._resolveActiveProduct(productId);
    if (!prod) {
      return { ok: false, statusCode: 404, message: 'Sản phẩm không tồn tại hoặc đã ngừng kinh doanh.' };
    }

    return this._runSerializedForUser(user.userId, async () => {
      const existing = this._byUser.get(user.userId);
      const currentItems = normalizeItems(existing ? existing.items : []);
      const alreadySaved = currentItems.some(it => it.productId === String(prod.id));
      let savedRecord = existing;

      if (!alreadySaved) {
        const nextItems = [{ productId: String(prod.id), savedAt: new Date().toISOString() }, ...currentItems];
        savedRecord = await this._persistUserItems(user, nextItems);
      }

      const wishlist = this._buildWishlistPayload(
        user.userId,
        savedRecord ? savedRecord.items : currentItems,
        savedRecord?.updatedAt
      );
      return {
        ok: true,
        saved: true,
        alreadySaved,
        product: this._hydrateProductSummary(prod, new Date().toISOString()),
        wishlist
      };
    });
  }

  async removeItem(userId, productId) {
    await this.ensureHydrated();
    const user = this._resolveCanonicalUser(userId);
    if (!user) {
      return { ok: false, statusCode: 401, message: 'Vui lòng đăng nhập để quản lý sản phẩm yêu thích.' };
    }

    const resolvedProd = dbStore.getProductById(String(productId || '').trim());
    const targetId = resolvedProd ? String(resolvedProd.id) : String(productId || '').trim();
    if (!targetId) {
      return { ok: false, statusCode: 400, message: 'Thiếu mã sản phẩm cần bỏ lưu.' };
    }

    return this._runSerializedForUser(user.userId, async () => {
      const existing = this._byUser.get(user.userId);
      const currentItems = normalizeItems(existing ? existing.items : []);
      const nextItems = currentItems.filter(it => it.productId !== targetId);
      const removed = nextItems.length !== currentItems.length;
      let savedRecord = existing;

      if (removed) {
        savedRecord = await this._persistUserItems(user, nextItems);
      }

      const wishlist = this._buildWishlistPayload(
        user.userId,
        savedRecord ? savedRecord.items : nextItems,
        savedRecord?.updatedAt
      );
      return {
        ok: true,
        saved: false,
        removed,
        wishlist
      };
    });
  }

  async toggleItem(userId, productId) {
    await this.ensureHydrated();
    const user = this._resolveCanonicalUser(userId);
    if (!user) {
      return { ok: false, statusCode: 401, message: 'Vui lòng đăng nhập để lưu sản phẩm yêu thích.' };
    }

    const activeProd = this._resolveActiveProduct(productId);
    const rawPid = String(productId || '').trim();
    const lookupProd = activeProd || dbStore.getProductById(rawPid);
    const targetId = lookupProd ? String(lookupProd.id) : rawPid;

    if (!targetId) {
      return { ok: false, statusCode: 400, message: 'Thiếu mã sản phẩm.' };
    }

    return this._runSerializedForUser(user.userId, async () => {
      const existing = this._byUser.get(user.userId);
      const currentItems = normalizeItems(existing ? existing.items : []);
      const exists = currentItems.some(it => it.productId === targetId);

      if (exists) {
        const nextItems = currentItems.filter(it => it.productId !== targetId);
        const savedRecord = await this._persistUserItems(user, nextItems);
        const wishlist = this._buildWishlistPayload(user.userId, savedRecord.items, savedRecord.updatedAt);
        return {
          ok: true,
          saved: false,
          product: activeProd ? this._hydrateProductSummary(activeProd, new Date().toISOString()) : null,
          wishlist
        };
      }

      if (!activeProd) {
        return { ok: false, statusCode: 404, message: 'Sản phẩm không tồn tại hoặc đã ngừng kinh doanh.' };
      }

      const nextItems = [{ productId: String(activeProd.id), savedAt: new Date().toISOString() }, ...currentItems];
      const savedRecord = await this._persistUserItems(user, nextItems);
      const wishlist = this._buildWishlistPayload(user.userId, savedRecord.items, savedRecord.updatedAt);
      return {
        ok: true,
        saved: true,
        product: this._hydrateProductSummary(activeProd, new Date().toISOString()),
        wishlist
      };
    });
  }

  async flushPendingWrites() {
    while (this._pendingAll.size > 0) {
      await Promise.allSettled(Array.from(this._pendingAll));
    }
  }
}

module.exports = new WishlistStore();

