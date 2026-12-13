const dbStore = require('./dbStore');
const sizeCatalog = require('../utils/sizeCatalog');
const { classifyOrder } = require('../utils/orderWorkflow');

function isOrderOwnedByUser(order, user) {
  if (!order || !user || !user.id) return false;
  const resolvedUser = dbStore.findUserByIdExact(user.id);
  const ownerIds = new Set([String(user.id)]);
  if (user._id) ownerIds.add(String(user._id));
  if (resolvedUser) {
    if (resolvedUser.id) ownerIds.add(String(resolvedUser.id));
    if (resolvedUser._id) ownerIds.add(String(resolvedUser._id));
  }
  return ownerIds.has(String(order.userId || '')) || ownerIds.has(String(order.user || ''));
}

function isProductPubliclyAvailable(product) {
  if (!product || product.isDeleted || product.isHidden) return false;
  const cat =
    dbStore.getCategoryById(product.category) ||
    dbStore.getCategoryBySlug(product.categorySlug || product.category);
  if (cat && (cat.isHidden || cat.isDeleted)) return false;
  return true;
}

function detectSkuMode(product) {
  if (!product) return 'simple';
  const hasVarList = Boolean(
    product.hasVariants &&
    Array.isArray(product.variants) &&
    product.variants.length > 0
  );
  const variantsHaveSizes =
    hasVarList && product.variants.some(v => v && String(v.size || '').trim() !== '');
  const hasSizesList = Boolean(
    product.hasSizes &&
    Array.isArray(product.sizes) &&
    product.sizes.length > 0
  );
  if (hasVarList && (Boolean(product.hasSizes) || variantsHaveSizes)) return '2d';
  if (!hasVarList && hasSizesList) return 'size';
  if (hasVarList) return 'color';
  return 'simple';
}

function extractCanonicalColor(v = {}) {
  const c = String(v.colorName || '').trim();
  if (c) return c;
  const n = String(v.name || '').trim();
  if (v.size && n.includes('/')) {
    return n.split('/')[0].trim();
  }
  return n || 'Tiêu chuẩn';
}

function buildVariantDeepLink(product, { color = '', size = '' } = {}) {
  const slug = encodeURIComponent(String((product && (product.slug || product.id)) || ''));
  if (!slug) return '/shop';
  const qs = new URLSearchParams();
  const cleanColor = String(color || '').trim();
  const cleanSize = String(size || '').trim();
  if (cleanColor && cleanColor.toLowerCase() !== 'tiêu chuẩn' && cleanColor.toLowerCase() !== 'mặc định') {
    qs.set('color', cleanColor);
  }
  if (cleanSize) {
    qs.set('size', cleanSize);
  }
  const q = qs.toString();
  return `/product/${slug}${q ? `?${q}` : ''}`;
}

function findAvailableAlternatives(product, { requestedColor = '', requestedSize = '' } = {}) {
  if (!product) return [];
  const skuMode = detectSkuMode(product);
  const reqColorNorm = sizeCatalog.normalizeKey(requestedColor);
  const reqSizeNorm = sizeCatalog.normalizeKey(requestedSize);
  const alternatives = [];
  const seen = new Set();

  if (skuMode === '2d' && Array.isArray(product.variants)) {
    const inStockVars = product.variants.filter(v => v && Math.max(0, Number(v.stock) || 0) > 0);
    // Prioritize same color with different in-stock sizes first
    inStockVars.sort((a, b) => {
      const ac = sizeCatalog.normalizeKey(extractCanonicalColor(a)) === reqColorNorm ? 0 : 1;
      const bc = sizeCatalog.normalizeKey(extractCanonicalColor(b)) === reqColorNorm ? 0 : 1;
      return ac - bc;
    });

    for (const v of inStockVars) {
      const vColor = extractCanonicalColor(v);
      const vSize = String(v.size || '').trim();
      const sameColor = !reqColorNorm || sizeCatalog.normalizeKey(vColor) === reqColorNorm;
      if (sameColor && sizeCatalog.normalizeKey(vSize) === reqSizeNorm) continue;
      const key = `${sizeCatalog.normalizeKey(vColor)}::${sizeCatalog.normalizeKey(vSize)}`;
      if (seen.has(key)) continue;
      seen.add(key);

      const price = Number(v.price) > 0 ? Number(v.price) : Number(product.price || 0);
      alternatives.push({
        label: sameColor && vSize ? `Size ${vSize}` : sizeCatalog.formatVariantSummary({ color: vColor, size: vSize }),
        color: vColor,
        size: vSize,
        stock: Math.max(0, Math.round(Number(v.stock) || 0)),
        price,
        sameColor,
        url: buildVariantDeepLink(product, { color: vColor, size: vSize })
      });
      if (alternatives.length >= 6) break;
    }
    return alternatives;
  }

  if (skuMode === 'color' && Array.isArray(product.variants)) {
    for (const v of product.variants) {
      const vStock = Math.max(0, Math.round(Number(v && v.stock) || 0));
      if (vStock <= 0) continue;
      const vColor = extractCanonicalColor(v);
      if (sizeCatalog.normalizeKey(vColor) === reqColorNorm) continue;
      const key = sizeCatalog.normalizeKey(vColor);
      if (seen.has(key)) continue;
      seen.add(key);

      const price = Number(v.price) > 0 ? Number(v.price) : Number(product.price || 0);
      alternatives.push({
        label: vColor,
        color: vColor,
        size: '',
        stock: vStock,
        price,
        sameColor: false,
        url: buildVariantDeepLink(product, { color: vColor })
      });
      if (alternatives.length >= 6) break;
    }
    return alternatives;
  }

  if (skuMode === 'size' && Array.isArray(product.sizes)) {
    for (const s of product.sizes) {
      const sStock = Math.max(0, Math.round(Number(s && s.stock) || 0));
      if (sStock <= 0) continue;
      const sName = String((s && s.name) || '').trim();
      if (!sName || sizeCatalog.normalizeKey(sName) === reqSizeNorm) continue;
      const key = sizeCatalog.normalizeKey(sName);
      if (seen.has(key)) continue;
      seen.add(key);

      const price = Number(s.price) > 0 ? Number(s.price) : Number(product.price || 0);
      alternatives.push({
        label: `Size ${sName}`,
        color: requestedColor && requestedColor !== 'Tiêu chuẩn' ? requestedColor : '',
        size: sName,
        stock: sStock,
        price,
        sameColor: true,
        url: buildVariantDeepLink(product, {
          color: requestedColor && requestedColor !== 'Tiêu chuẩn' ? requestedColor : '',
          size: sName
        })
      });
      if (alternatives.length >= 6) break;
    }
    return alternatives;
  }

  if (skuMode === 'simple' && Number(product.stock || 0) > 0 && Array.isArray(product.colors) && product.colors.length > 0) {
    const prodStock = Math.max(0, Math.round(Number(product.stock) || 0));
    const prodPrice = Number(product.price || 0);
    for (const c of product.colors) {
      const cName = String(typeof c === 'string' ? c : (c && c.name) || '').trim();
      if (!cName || sizeCatalog.normalizeKey(cName) === reqColorNorm) continue;
      const key = sizeCatalog.normalizeKey(cName);
      if (seen.has(key)) continue;
      seen.add(key);
      alternatives.push({
        label: cName,
        color: cName,
        size: '',
        stock: prodStock,
        price: prodPrice,
        sameColor: false,
        url: buildVariantDeepLink(product, { color: cName })
      });
      if (alternatives.length >= 6) break;
    }
    return alternatives;
  }

  return [];
}

function doesResolvedColorMatch(resolved, reqColorNorm) {
  if (!resolved || !reqColorNorm) return true;
  if (sizeCatalog.normalizeKey(resolved.resolvedColor) === reqColorNorm) return true;
  if (resolved.variant) {
    if (sizeCatalog.normalizeKey(resolved.variant.name || '') === reqColorNorm) return true;
    if (sizeCatalog.normalizeKey(extractCanonicalColor(resolved.variant)) === reqColorNorm) return true;
  }
  return false;
}

function resolveExactOrderLineSku(product, { variantId = '', color = '', size = '' } = {}) {
  const skuMode = detectSkuMode(product);
  const reqColorNorm = sizeCatalog.normalizeKey(color);
  const reqSizeNorm = sizeCatalog.normalizeKey(size);
  const isGenericColor = !reqColorNorm || reqColorNorm === 'tieu chuan' || reqColorNorm === 'mac dinh';

  // Loophole #2 fix: Reject if historical line had a size, but product no longer uses sizes
  if (reqSizeNorm && (skuMode === 'simple' || skuMode === 'color')) {
    return {
      ok: false,
      isDiscontinued: true,
      error: `Phiên bản Size ${size} không còn áp dụng cho sản phẩm này.`
    };
  }

  let resolved = sizeCatalog.resolveProductSkuSelection(product, { variantId, color, size });
  if (!resolved || !resolved.ok) {
    return {
      ok: false,
      isDiscontinued: true,
      error: (resolved && resolved.error) || 'Phiên bản sản phẩm không còn tồn tại.'
    };
  }

  // Loophole #1 fix: If old variantId was recycled/renamed, avoid silent substitution to wrong color
  if ((skuMode === '2d' || skuMode === 'color') && !isGenericColor && !doesResolvedColorMatch(resolved, reqColorNorm)) {
    const retryByAttrs = sizeCatalog.resolveProductSkuSelection(product, {
      variantId: '',
      color,
      size
    });
    if (retryByAttrs && retryByAttrs.ok && doesResolvedColorMatch(retryByAttrs, reqColorNorm)) {
      resolved = retryByAttrs;
    } else {
      return {
        ok: false,
        isDiscontinued: true,
        error: `Phiên bản màu "${color}" hiện không còn kinh doanh.`
      };
    }
  }

  // Loophole #3 fix: Prevent silent fallback to default color in size-only or simple mode with static colors
  if ((skuMode === 'size' || skuMode === 'simple') && !isGenericColor && Array.isArray(product.colors) && product.colors.length > 0) {
    const colorExists = product.colors.some(c => {
      const cn = typeof c === 'string' ? c : (c && c.name) || '';
      return sizeCatalog.normalizeKey(cn) === reqColorNorm;
    });
    if (!colorExists) {
      return {
        ok: false,
        isDiscontinued: true,
        error: `Màu "${color}" hiện không còn kinh doanh.`
      };
    }
  }

  return { ok: true, isDiscontinued: false, ...resolved };
}

function formatUnavailableReason({ variantLabel, isDiscontinued, alternatives = [] }) {
  const isDefault = !variantLabel || variantLabel === 'Tiêu chuẩn';
  const base = isDiscontinued
    ? (isDefault ? 'Phiên bản bạn đã mua hiện không còn kinh doanh.' : `${variantLabel} hiện không còn kinh doanh.`)
    : (isDefault ? 'Sản phẩm hiện đã hết hàng.' : `${variantLabel} đã hết hàng.`);

  if (!Array.isArray(alternatives) || alternatives.length === 0) {
    return `${base} Bạn có thể mở trang sản phẩm để theo dõi hoặc đăng ký báo khi có hàng lại.`;
  }

  const sameColorAlts = alternatives.filter(a => a.sameColor);
  const picks = (sameColorAlts.length > 0 ? sameColorAlts : alternatives)
    .slice(0, 4)
    .map(a => `${a.label} (còn ${a.stock})`);
  return `${base} Hiện còn: ${picks.join(', ')} — mời bạn chọn lại phân loại mong muốn.`;
}

function reorderFromOrder({ orderId, user } = {}) {
  if (!user || !user.id) {
    return {
      ok: false,
      statusCode: 401,
      code: 'UNAUTHORIZED',
      message: 'Vui lòng đăng nhập để sử dụng tính năng mua lại đơn hàng.'
    };
  }

  const cleanOrderId = String(orderId || '').trim();
  const order = cleanOrderId ? dbStore.getOrderById(cleanOrderId) : null;
  if (!order || order.isDeleted) {
    return {
      ok: false,
      statusCode: 404,
      code: 'ORDER_NOT_FOUND',
      message: 'Không tìm thấy đơn hàng cần mua lại.'
    };
  }

  if (!isOrderOwnedByUser(order, user)) {
    return {
      ok: false,
      statusCode: 403,
      code: 'ORDER_FORBIDDEN',
      message: 'Bạn không có quyền mua lại đơn hàng của tài khoản khác.'
    };
  }

  const wf = classifyOrder(order);
  if (wf.effectiveStatus !== 'completed') {
    return {
      ok: false,
      statusCode: 400,
      code: 'ORDER_NOT_COMPLETED',
      message: 'Chỉ hỗ trợ mua lại nhanh từ đơn hàng đã hoàn tất.'
    };
  }

  const orderItems = Array.isArray(order.items) ? order.items : [];
  if (orderItems.length === 0) {
    return {
      ok: false,
      statusCode: 400,
      code: 'EMPTY_ORDER',
      message: 'Đơn hàng này không có sản phẩm nào để mua lại.'
    };
  }

  const currentCartSnapshot = dbStore.getCartByUserId(user.id);
  const workingCart = (currentCartSnapshot.items || []).map(it => ({ ...it }));
  let cartChanged = false;

  const added = [];
  const unavailable = [];

  for (const rawLine of orderItems) {
    if (!rawLine) continue;
    const requestedQty = Math.max(1, parseInt(rawLine.quantity, 10) || 1);
    const oldPrice = Math.max(0, Number(rawLine.price) || 0);
    const oldColor = String(rawLine.color || '').trim();
    const oldSize = String(rawLine.size || '').trim();
    const oldVariantId = String(rawLine.variantId || '').trim();
    const requestedLabel = sizeCatalog.formatVariantSummary({ color: oldColor, size: oldSize });

    const pid = String(rawLine.productId || rawLine.id || '').trim();
    const product =
      (pid ? dbStore.getProductById(pid) : null) ||
      (rawLine.productSlug ? dbStore.getProductBySlug(rawLine.productSlug) : null);

    if (!product || !isProductPubliclyAvailable(product)) {
      unavailable.push({
        productId: pid,
        productName: String(rawLine.productName || rawLine.name || 'Sản phẩm Atelier'),
        productSlug: String(rawLine.productSlug || ''),
        image: String(rawLine.image || '/images/placeholder-accessory.svg'),
        requestedColor: oldColor || 'Tiêu chuẩn',
        requestedSize: oldSize,
        variantLabel: requestedLabel,
        requestedQty,
        oldPrice,
        reasonCode: 'PRODUCT_UNAVAILABLE',
        reason: 'Sản phẩm hiện đã ngừng kinh doanh hoặc đang tạm ẩn.',
        alternatives: [],
        canNotifyBackInStock: false,
        requestedDeepLinkUrl: '',
        productUrl: ''
      });
      continue;
    }

    const productUrl = `/product/${encodeURIComponent(product.slug || product.id)}`;
    const fallbackImg =
      String(rawLine.image || '').trim() ||
      (Array.isArray(product.images) && product.images[0]) ||
      product.image ||
      '/images/placeholder-accessory.svg';

    const skuRes = resolveExactOrderLineSku(product, {
      variantId: oldVariantId,
      color: oldColor,
      size: oldSize
    });

    if (!skuRes.ok || Number(skuRes.stock || 0) <= 0) {
      const isDiscontinued = !skuRes.ok;
      const altColor = skuRes.ok ? skuRes.resolvedColor : oldColor;
      const altSize = skuRes.ok ? skuRes.resolvedSize : oldSize;
      const alternatives = findAvailableAlternatives(product, {
        requestedColor: altColor,
        requestedSize: altSize
      });
      const requestedDeepLinkUrl = !isDiscontinued
        ? buildVariantDeepLink(product, { color: altColor, size: altSize })
        : productUrl;

      unavailable.push({
        productId: product.id,
        productName: product.name,
        productSlug: product.slug || product.id,
        image: (skuRes.ok && skuRes.image) || fallbackImg,
        requestedColor: oldColor || 'Tiêu chuẩn',
        requestedSize: oldSize,
        variantLabel: requestedLabel,
        requestedQty,
        oldPrice,
        reasonCode: isDiscontinued ? 'VARIANT_DISCONTINUED' : 'OUT_OF_STOCK',
        reason: formatUnavailableReason({ variantLabel: requestedLabel, isDiscontinued, alternatives }),
        alternatives,
        canNotifyBackInStock: !isDiscontinued,
        requestedDeepLinkUrl,
        productUrl
      });
      continue;
    }

    const currentPrice = Math.max(0, Number(skuRes.price) || 0);
    if (currentPrice <= 0) {
      unavailable.push({
        productId: product.id,
        productName: product.name,
        productSlug: product.slug || product.id,
        image: skuRes.image || fallbackImg,
        requestedColor: oldColor || 'Tiêu chuẩn',
        requestedSize: oldSize,
        variantLabel: requestedLabel,
        requestedQty,
        oldPrice,
        reasonCode: 'INVALID_PRICE',
        reason: 'Giá sản phẩm hiện chưa hợp lệ để thêm vào giỏ hàng.',
        alternatives: [],
        canNotifyBackInStock: false,
        requestedDeepLinkUrl: productUrl,
        productUrl
      });
      continue;
    }

    const availableStock = Math.max(0, Math.round(Number(skuRes.stock) || 0));
    const matchKey = sizeCatalog.buildCartLineKey(
      product.id,
      skuRes.resolvedVariantId,
      skuRes.resolvedColor,
      skuRes.resolvedSize
    );
    const cartIdx = workingCart.findIndex(
      it => sizeCatalog.buildCartLineKey(it.productId || it.id, it.variantId, it.color, it.size) === matchKey
    );
    const existingQty = cartIdx !== -1 ? Math.max(0, parseInt(workingCart[cartIdx].quantity, 10) || 0) : 0;
    const remainingCapacity = Math.max(0, availableStock - existingQty);
    const resolvedLabel = sizeCatalog.formatVariantSummary({
      color: skuRes.resolvedColor,
      size: skuRes.resolvedSize
    });
    const resolvedDeepLink = buildVariantDeepLink(product, {
      color: skuRes.resolvedColor,
      size: skuRes.resolvedSize
    });

    if (remainingCapacity <= 0) {
      unavailable.push({
        productId: product.id,
        productName: product.name,
        productSlug: product.slug || product.id,
        image: skuRes.image || fallbackImg,
        requestedColor: skuRes.resolvedColor || 'Tiêu chuẩn',
        requestedSize: skuRes.resolvedSize || '',
        variantLabel: resolvedLabel,
        requestedQty,
        oldPrice,
        reasonCode: 'ALREADY_MAX_IN_CART',
        reason: `Giỏ hàng của bạn đã có sẵn tối đa ${availableStock}/${availableStock} chiếc của phiên bản này theo tồn kho hiện tại.`,
        alternatives: [],
        canNotifyBackInStock: false,
        requestedDeepLinkUrl: resolvedDeepLink,
        productUrl: resolvedDeepLink
      });
      continue;
    }

    const addedQty = Math.min(requestedQty, remainingCapacity);
    const quantityAdjusted = addedQty < requestedQty;
    const cartQtyAfter = existingQty + addedQty;

    if (cartIdx !== -1) {
      workingCart[cartIdx].quantity = cartQtyAfter;
      workingCart[cartIdx].price = currentPrice;
      workingCart[cartIdx].image = skuRes.image || workingCart[cartIdx].image;
      workingCart[cartIdx].size = skuRes.resolvedSize || '';
      workingCart[cartIdx].variantId = skuRes.resolvedVariantId || '';
    } else {
      workingCart.push({
        productId: product.id,
        name: product.name,
        price: currentPrice,
        image: skuRes.image || fallbackImg,
        color: skuRes.resolvedColor || 'Tiêu chuẩn',
        size: skuRes.resolvedSize || '',
        variantId: skuRes.resolvedVariantId || '',
        quantity: cartQtyAfter,
        addedAt: new Date().toISOString()
      });
    }
    cartChanged = true;

    const priceChanged = oldPrice > 0 && currentPrice !== oldPrice;
    const priceDiff = oldPrice > 0 ? currentPrice - oldPrice : 0;

    added.push({
      productId: product.id,
      productName: product.name,
      productSlug: product.slug || product.id,
      image: skuRes.image || fallbackImg,
      color: skuRes.resolvedColor || 'Tiêu chuẩn',
      size: skuRes.resolvedSize || '',
      variantId: skuRes.resolvedVariantId || '',
      variantLabel: resolvedLabel,
      requestedQty,
      addedQty,
      cartQtyAfter,
      availableStock,
      quantityAdjusted,
      oldPrice,
      currentPrice,
      priceChanged,
      priceDiff,
      productUrl: resolvedDeepLink
    });
  }

  const cart = cartChanged ? dbStore.setUserCart(user.id, workingCart) : currentCartSnapshot;
  const priceChangedCount = added.filter(x => x.priceChanged).length;
  const quantityAdjustedCount = added.filter(x => x.quantityAdjusted).length;
  const addedTotalQuantity = added.reduce((sum, x) => sum + x.addedQty, 0);

  let message;
  if (added.length > 0 && unavailable.length === 0) {
    message = `Đã thêm ${added.length} sản phẩm từ đơn ${order.orderCode} vào giỏ hàng theo giá hiện tại.`;
  } else if (added.length > 0 && unavailable.length > 0) {
    message = `Đã thêm ${added.length} sản phẩm vào giỏ hàng (${unavailable.length} sản phẩm hết hàng hoặc cần chọn lại phân loại).`;
  } else {
    message = `Không có sản phẩm nào trong đơn ${order.orderCode} đủ điều kiện thêm thêm vào giỏ hàng lúc này.`;
  }

  return {
    ok: true,
    statusCode: 200,
    message,
    data: {
      orderId: String(order.id || ''),
      orderCode: String(order.orderCode || ''),
      canCheckout: added.length > 0,
      summary: {
        totalLines: orderItems.length,
        addedCount: added.length,
        addedTotalQuantity,
        unavailableCount: unavailable.length,
        priceChangedCount,
        quantityAdjustedCount
      },
      added,
      unavailable,
      cart
    }
  };
}

module.exports = {
  reorderFromOrder,
  _internals: {
    isOrderOwnedByUser,
    isProductPubliclyAvailable,
    detectSkuMode,
    findAvailableAlternatives,
    resolveExactOrderLineSku
  }
};

