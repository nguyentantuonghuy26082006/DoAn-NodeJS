const dbStore = require('../services/dbStore');
const pricingPolicy = require('../utils/pricingPolicy');
const sizeCatalog = require('../utils/sizeCatalog');

const MAX_COMPARE_ITEMS = 3;

function formatVnd(amount) {
  const n = Math.max(0, Math.round(Number(amount) || 0));
  return `${new Intl.NumberFormat('vi-VN').format(n)}đ`;
}

function resolveCanonicalCategory(product) {
  if (!product) {
    return { id: '', slug: '', name: 'Phụ kiện', isHidden: true };
  }
  const cat =
    dbStore.getCategoryById(product.category) ||
    dbStore.getCategoryBySlug(product.categorySlug || product.category);

  if (cat) {
    return {
      id: String(cat.id || cat._id || ''),
      slug: String(cat.slug || ''),
      name: String(cat.name || product.categoryName || 'Phụ kiện'),
      isHidden: Boolean(cat.isHidden || cat.isDeleted)
    };
  }

  return {
    id: String(product.category || ''),
    slug: String(product.categorySlug || ''),
    name: String(product.categoryName || 'Phụ kiện'),
    isHidden: false
  };
}

function isProductPubliclyComparable(product) {
  if (!product || product.isDeleted || product.isHidden) return false;
  const cat = resolveCanonicalCategory(product);
  return !cat.isHidden;
}

function buildDeepLink(slug, { color = '', size = '' } = {}) {
  const cleanSlug = String(slug || '').trim();
  const base = `/product/${encodeURIComponent(cleanSlug)}`;
  const qs = new URLSearchParams();
  const c = String(color || '').trim();
  const s = String(size || '').trim();
  if (c && c !== 'Tiêu chuẩn') qs.set('color', c);
  if (s) qs.set('size', s);
  const q = qs.toString();
  return q ? `${base}?${q}` : base;
}

function detectSkuMode(product) {
  const hasVarList = Boolean(
    product && product.hasVariants && Array.isArray(product.variants) && product.variants.length > 0
  );
  const hasSizes = Boolean(
    product &&
      product.hasSizes &&
      ((Array.isArray(product.sizes) && product.sizes.length > 0) ||
        (hasVarList && product.variants.some(v => v && String(v.size || '').trim())))
  );
  if (hasVarList && hasSizes) return '2d';
  if (hasVarList) return 'color';
  if (hasSizes) return 'size';
  return 'simple';
}

function buildComparableProduct(product) {
  if (!product) return null;
  const cat = resolveCanonicalCategory(product);
  const slug = String(product.slug || product.id || '').trim();
  const skuMode = detectSkuMode(product);
  const fallbackImg =
    (Array.isArray(product.images) && product.images[0]) ||
    product.image ||
    '/images/placeholder-accessory.svg';

  let minPrice = Math.max(0, Number(product.price) || 0);
  let maxPrice = minPrice;
  let originalPrice = Math.max(minPrice, Number(product.originalPrice) || minPrice);
  let totalStock = Math.max(0, Math.round(Number(product.stock) || 0));
  let primaryImg = fallbackImg;

  const inStockOptions = [];
  let inStockOptionCount = 0;
  let outOfStockOptionCount = 0;
  const colorMap = new Map();
  const sizeMap = new Map();
  let quickAdd = null;

  if ((skuMode === '2d' || skuMode === 'color') && Array.isArray(product.variants)) {
    const vars = product.variants.filter(Boolean);
    const activePrices = vars.map(v => Number(v.price) || 0).filter(p => p > 0);
    if (activePrices.length > 0) {
      minPrice = Math.min(...activePrices);
      maxPrice = Math.max(...activePrices);
    }

    const sortedByPrice = [...vars].sort((a, b) => (Number(a.price) || 0) - (Number(b.price) || 0));
    const cheapestInStock = sortedByPrice.find(v => Math.max(0, Number(v.stock) || 0) > 0);
    const cheapestAny = sortedByPrice[0] || null;
    const pickVar = cheapestInStock || cheapestAny;
    if (pickVar) {
      if (pickVar.image) primaryImg = pickVar.image;
      originalPrice = Math.max(Number(pickVar.price) || minPrice, Number(pickVar.originalPrice) || 0);
    }

    totalStock = vars.reduce((sum, v) => sum + Math.max(0, Math.round(Number(v.stock) || 0)), 0);

    for (const v of vars) {
      const qty = Math.max(0, Math.round(Number(v.stock) || 0));
      const color = String(v.colorName || (v.size ? String(v.name || '').split('/')[0] : v.name) || 'Tiêu chuẩn').trim();
      const size = skuMode === '2d' ? String(v.size || '').trim() : '';
      const price = Math.max(0, Number(v.price) || minPrice);
      const label = size ? `${color} / ${size}` : color;

      const cKey = sizeCatalog.normalizeKey(color);
      if (color && !colorMap.has(cKey)) {
        colorMap.set(cKey, {
          name: color,
          hex: String(v.color || '#0F172A'),
          inStock: false,
          deepLink: buildDeepLink(slug, { color })
        });
      }
      if (color && qty > 0 && colorMap.has(cKey)) {
        colorMap.get(cKey).inStock = true;
      }

      if (size) {
        const sKey = sizeCatalog.normalizeKey(size);
        if (!sizeMap.has(sKey)) {
          sizeMap.set(sKey, { name: size, inStock: false, stock: 0 });
        }
        const entry = sizeMap.get(sKey);
        entry.stock += qty;
        if (qty > 0) entry.inStock = true;
      }

      if (qty > 0) {
        inStockOptionCount += 1;
        if (inStockOptions.length < 16) {
          inStockOptions.push({
            label,
            color,
            size,
            price,
            stock: qty,
            deepLink: buildDeepLink(slug, { color, size })
          });
        }
      } else {
        outOfStockOptionCount += 1;
      }
    }

    if (totalStock > 0 && skuMode === 'color' && pickVar) {
      const pColor = String(pickVar.colorName || pickVar.name || 'Tiêu chuẩn').trim();
      quickAdd = {
        allowed: true,
        id: String(product.id),
        name: product.name,
        price: Math.max(0, Number(pickVar.price) || minPrice),
        image: pickVar.image || primaryImg,
        color: pColor,
        size: '',
        variantId: String(pickVar.id || '')
      };
    } else if (totalStock > 0 && skuMode === '2d' && sizeMap.size === 1 && cheapestInStock) {
      const pColor = String(cheapestInStock.colorName || String(cheapestInStock.name || '').split('/')[0] || 'Tiêu chuẩn').trim();
      quickAdd = {
        allowed: true,
        id: String(product.id),
        name: product.name,
        price: Math.max(0, Number(cheapestInStock.price) || minPrice),
        image: cheapestInStock.image || primaryImg,
        color: pColor,
        size: String(cheapestInStock.size || '').trim(),
        variantId: String(cheapestInStock.id || '')
      };
    } else {
      quickAdd = {
        allowed: false,
        reason: totalStock <= 0 ? 'out_of_stock' : 'select_size'
      };
    }
  } else if (skuMode === 'size' && Array.isArray(product.sizes)) {
    const szList = product.sizes.filter(Boolean);
    totalStock = szList.reduce((sum, s) => sum + Math.max(0, Math.round(Number(s.stock) || 0)), 0);
    const szPrices = szList.map(s => Number(s.price)).filter(p => Number.isFinite(p) && p > 0);
    if (szPrices.length > 0) {
      minPrice = Math.min(minPrice, ...szPrices);
      maxPrice = Math.max(maxPrice, ...szPrices);
    }

    const defaultColor =
      (Array.isArray(product.colors) && product.colors[0] && product.colors[0].name) || 'Tiêu chuẩn';
    if (Array.isArray(product.colors)) {
      product.colors.forEach(c => {
        if (!c || !c.name) return;
        const cleanName = String(c.name).trim();
        colorMap.set(sizeCatalog.normalizeKey(cleanName), {
          name: cleanName,
          hex: String(c.hex || '#0F172A'),
          inStock: totalStock > 0,
          deepLink: buildDeepLink(slug, { color: cleanName })
        });
      });
    }

    for (const s of szList) {
      const sName = String(s.name || '').trim();
      if (!sName) continue;
      const qty = Math.max(0, Math.round(Number(s.stock) || 0));
      const sPrice = Number(s.price) > 0 ? Number(s.price) : minPrice;
      sizeMap.set(sizeCatalog.normalizeKey(sName), {
        name: sName,
        inStock: qty > 0,
        stock: qty
      });

      if (qty > 0) {
        inStockOptionCount += 1;
        if (inStockOptions.length < 16) {
          inStockOptions.push({
            label: `Size ${sName}`,
            color: defaultColor,
            size: sName,
            price: sPrice,
            stock: qty,
            deepLink: buildDeepLink(slug, { size: sName })
          });
        }
      } else {
        outOfStockOptionCount += 1;
      }
    }

    const singleInStock = szList.length === 1 && totalStock > 0 ? szList[0] : null;
    if (singleInStock) {
      quickAdd = {
        allowed: true,
        id: String(product.id),
        name: product.name,
        price: Number(singleInStock.price) > 0 ? Number(singleInStock.price) : minPrice,
        image: primaryImg,
        color: defaultColor,
        size: String(singleInStock.name || '').trim(),
        variantId: ''
      };
    } else {
      quickAdd = {
        allowed: false,
        reason: totalStock <= 0 ? 'out_of_stock' : 'select_size'
      };
    }
  } else {
    if (Array.isArray(product.colors)) {
      product.colors.forEach(c => {
        if (!c || !c.name) return;
        const cleanName = String(c.name).trim();
        colorMap.set(sizeCatalog.normalizeKey(cleanName), {
          name: cleanName,
          hex: String(c.hex || '#0F172A'),
          inStock: totalStock > 0,
          deepLink: buildDeepLink(slug, { color: cleanName })
        });
      });
    }

    const colorList = Array.from(colorMap.values());
    const defaultColor = (colorList[0] && colorList[0].name) || 'Tiêu chuẩn';

    if (totalStock > 0) {
      if (colorList.length > 0) {
        colorList.forEach(col => {
          inStockOptions.push({
            label: col.name,
            color: col.name,
            size: '',
            price: minPrice,
            stock: totalStock,
            deepLink: col.deepLink || buildDeepLink(slug, { color: col.name })
          });
        });
        inStockOptionCount = inStockOptions.length;
      } else {
        inStockOptionCount = 1;
        inStockOptions.push({
          label: defaultColor,
          color: defaultColor,
          size: '',
          price: minPrice,
          stock: totalStock,
          deepLink: buildDeepLink(slug)
        });
      }
      quickAdd = {
        allowed: true,
        id: String(product.id),
        name: product.name,
        price: minPrice,
        image: primaryImg,
        color: defaultColor,
        size: '',
        variantId: ''
      };
    } else {
      outOfStockOptionCount = Math.max(1, colorList.length);
      quickAdd = { allowed: false, reason: 'out_of_stock' };
    }
  }

  const maxDiscountPercent = pricingPolicy.getProductMaxDiscountPercent(product);
  const isFlashSale = Boolean(product.isSale) && maxDiscountPercent >= pricingPolicy.FLASH_SALE_MIN_DISCOUNT_PERCENT;
  const reviewsCount = Math.max(0, Math.round(Number(product.reviewsCount) || 0));
  const rating = reviewsCount > 0 ? Math.round((Number(product.rating) || 0) * 10) / 10 : 0;
  const soldCount = Math.max(0, Math.round(Number(product.soldCount) || 0));

  const rawSpecs = product.specs && typeof product.specs === 'object' ? product.specs : {};
  const specs = {
    material: String(rawSpecs.material || '').trim() || 'Đang cập nhật',
    dimensions: String(rawSpecs.dimensions || '').trim() || 'Tiêu chuẩn',
    lockType: String(rawSpecs.lockType || '').trim() || 'Tiêu chuẩn',
    origin: String(rawSpecs.origin || '').trim() || 'Việt Nam',
    warranty: String(rawSpecs.warranty || '').trim() || '24 tháng chính hãng'
  };

  return {
    id: String(product.id),
    name: String(product.name || '').trim(),
    slug,
    url: `/product/${encodeURIComponent(slug)}`,
    categoryId: cat.id,
    categorySlug: cat.slug,
    categoryName: cat.name,
    image: primaryImg,
    minPrice,
    maxPrice,
    priceLabel: minPrice === maxPrice ? formatVnd(minPrice) : `${formatVnd(minPrice)} – ${formatVnd(maxPrice)}`,
    originalPrice,
    maxDiscountPercent,
    isFlashSale,
    skuMode,
    totalStock,
    inStockOptionCount,
    outOfStockOptionCount,
    inStockOptions,
    availableColors: Array.from(colorMap.values()),
    availableSizes: Array.from(sizeMap.values()),
    specs,
    rating,
    reviewsCount,
    soldCount,
    highlights: Array.isArray(product.highlights) ? product.highlights.filter(Boolean).slice(0, 4) : [],
    quickAdd
  };
}

function getComparableCategories() {
  const categories = dbStore.getCategories(false);
  const allProducts = (dbStore.data.products || []).filter(p => p && !p.isDeleted && !p.isHidden);

  return categories
    .map(cat => {
      const catId = String(cat.id || '');
      const matching = allProducts.filter(p => resolveCanonicalCategory(p).id === catId);
      return {
        id: catId,
        slug: String(cat.slug || ''),
        name: String(cat.name || 'Phụ kiện'),
        image: String(cat.image || ''),
        activeProductCount: matching.length,
        sampleIds: matching.slice(0, MAX_COMPARE_ITEMS).map(p => String(p.id))
      };
    })
    .filter(c => c.activeProductCount > 0);
}

function computeWinnersAndDiffs(items) {
  if (!Array.isArray(items) || items.length < 2) {
    return {
      winners: {
        lowestPriceIds: [],
        highestDiscountIds: [],
        bestRatedIds: [],
        bestSellerIds: []
      },
      diffFlags: {}
    };
  }

  const minP = Math.min(...items.map(it => it.minPrice));
  const maxDisc = Math.max(...items.map(it => it.maxDiscountPercent));
  const ratedItems = items.filter(it => it.reviewsCount > 0);
  const maxRating = ratedItems.length > 0 ? Math.max(...ratedItems.map(it => it.rating)) : 0;
  const maxSold = Math.max(...items.map(it => it.soldCount));

  const winners = {
    lowestPriceIds: items.filter(it => it.minPrice === minP).length < items.length
      ? items.filter(it => it.minPrice === minP).map(it => it.id)
      : [],
    highestDiscountIds: maxDisc > 0 && items.filter(it => it.maxDiscountPercent === maxDisc).length < items.length
      ? items.filter(it => it.maxDiscountPercent === maxDisc).map(it => it.id)
      : [],
    bestRatedIds: maxRating > 0 && ratedItems.length > 0 && items.filter(it => it.reviewsCount > 0 && it.rating === maxRating).length < items.length
      ? items.filter(it => it.reviewsCount > 0 && it.rating === maxRating).map(it => it.id)
      : [],
    bestSellerIds: maxSold > 0 && items.filter(it => it.soldCount === maxSold).length < items.length
      ? items.filter(it => it.soldCount === maxSold).map(it => it.id)
      : []
  };

  const normText = (v) => String(v || '').trim().toLowerCase();
  const hasVariance = (getter) => new Set(items.map(getter)).size > 1;

  const diffFlags = {
    price: hasVariance(it => `${it.minPrice}-${it.maxPrice}`),
    discount: hasVariance(it => String(it.maxDiscountPercent)),
    stock: hasVariance(it => `${it.totalStock > 0 ? 'in' : 'out'}:${it.totalStock}`),
    colors: hasVariance(it =>
      (it.availableColors || []).map(c => `${normText(c.name)}:${c.inStock ? '1' : '0'}`).join('|')
    ),
    inStockOptions: hasVariance(it => it.inStockOptions.map(o => `${normText(o.label)}:${o.stock}`).join('|')),
    material: hasVariance(it => normText(it.specs.material)),
    dimensions: hasVariance(it => normText(it.specs.dimensions)),
    lockType: hasVariance(it => normText(it.specs.lockType)),
    origin: hasVariance(it => normText(it.specs.origin)),
    warranty: hasVariance(it => normText(it.specs.warranty)),
    rating: hasVariance(it => `${it.rating}:${it.reviewsCount}`),
    soldCount: hasVariance(it => String(it.soldCount)),
    highlights: hasVariance(it => it.highlights.map(normText).join('|'))
  };

  return { winners, diffFlags };
}

function buildComparePayload(rawIds = '', { categoryHint = '' } = {}) {
  const tokenList = Array.isArray(rawIds)
    ? rawIds
    : String(rawIds || '').split(',');

  const uniqueTokens = [];
  const seenTokens = new Set();
  for (const raw of tokenList) {
    const t = String(raw || '').trim();
    if (!t || seenTokens.has(t)) continue;
    seenTokens.add(t);
    uniqueTokens.push(t);
  }

  let skippedUnavailableCount = 0;
  const candidateProducts = [];
  const seenProductIds = new Set();

  for (const token of uniqueTokens) {
    const prod = dbStore.getProductById(token) || dbStore.getProductBySlug(token);
    if (!isProductPubliclyComparable(prod)) {
      skippedUnavailableCount += 1;
      continue;
    }
    const pid = String(prod.id);
    if (seenProductIds.has(pid)) continue;
    seenProductIds.add(pid);
    candidateProducts.push(prod);
  }

  let activeCategory = null;
  if (candidateProducts.length > 0) {
    const firstCat = resolveCanonicalCategory(candidateProducts[0]);
    activeCategory = {
      id: firstCat.id,
      slug: firstCat.slug,
      name: firstCat.name
    };
  } else if (categoryHint) {
    const hintCat = dbStore.getCategoryBySlug(categoryHint) || dbStore.getCategoryById(categoryHint);
    if (hintCat && !hintCat.isHidden && !hintCat.isDeleted) {
      activeCategory = {
        id: String(hintCat.id || ''),
        slug: String(hintCat.slug || ''),
        name: String(hintCat.name || 'Phụ kiện')
      };
    }
  }

  const sameCatProducts = [];
  const skippedMismatchIds = [];

  for (const prod of candidateProducts) {
    const cat = resolveCanonicalCategory(prod);
    if (activeCategory && cat.id !== activeCategory.id) {
      skippedMismatchIds.push(String(prod.id));
      continue;
    }
    sameCatProducts.push(prod);
  }

  let truncated = false;
  let finalRawProducts = sameCatProducts;
  if (sameCatProducts.length > MAX_COMPARE_ITEMS) {
    truncated = true;
    finalRawProducts = sameCatProducts.slice(0, MAX_COMPARE_ITEMS);
  }

  const products = finalRawProducts.map(buildComparableProduct).filter(Boolean);
  const { winners, diffFlags } = computeWinnersAndDiffs(products);

  let mismatchNotice = '';
  if (skippedMismatchIds.length > 0 && activeCategory) {
    mismatchNotice = `Chỉ hỗ trợ so sánh các sản phẩm cùng danh mục (${activeCategory.name}). Đã bỏ qua ${skippedMismatchIds.length} sản phẩm khác danh mục.`;
  }

  const selectedIdSet = new Set(products.map(p => p.id));
  const sameCategoryCandidates = activeCategory
    ? (dbStore.data.products || [])
        .filter(p => isProductPubliclyComparable(p) && resolveCanonicalCategory(p).id === activeCategory.id && !selectedIdSet.has(String(p.id)))
        .slice(0, 8)
        .map(p => {
          const built = buildComparableProduct(p);
          return {
            id: built.id,
            name: built.name,
            slug: built.slug,
            image: built.image,
            minPrice: built.minPrice,
            priceLabel: built.priceLabel,
            totalStock: built.totalStock,
            categoryId: built.categoryId,
            categoryName: built.categoryName
          };
        })
    : [];

  return {
    maxItems: MAX_COMPARE_ITEMS,
    activeCategory,
    products,
    winners,
    diffFlags,
    skippedMismatchIds,
    skippedUnavailableCount,
    truncated,
    mismatchNotice,
    sameCategoryCandidates,
    comparableCategories: getComparableCategories()
  };
}

module.exports = {
  MAX_COMPARE_ITEMS,
  resolveCanonicalCategory,
  isProductPubliclyComparable,
  buildComparableProduct,
  getComparableCategories,
  buildComparePayload
};

