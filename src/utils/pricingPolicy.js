const FLASH_SALE_MIN_DISCOUNT_PERCENT = 15;

/**
 * Exact floor-based discount percentage helper (with tiny IEEE-754 epsilon for exact ratios).
 * Prevents 14.5% from rounding up to 15% and slipping past the Flash Sale minimum threshold.
 */
function calcExactDiscountPercent(price, originalPrice) {
  const p = Number(price) || 0;
  const o = Number(originalPrice) || 0;
  if (!(o > p && p > 0)) return 0;
  const rawPct = ((o - p) / o) * 100;
  return Math.max(1, Math.floor(rawPct + 1e-9));
}

function getProductMaxDiscountPercent(product) {
  if (!product || typeof product !== 'object') return 0;
  if (product.hasVariants && Array.isArray(product.variants) && product.variants.length > 0) {
    let maxPct = 0;
    for (const v of product.variants) {
      const vp = calcExactDiscountPercent(v && v.price, v && v.originalPrice);
      if (vp > maxPct) maxPct = vp;
    }
    return maxPct;
  }
  let maxPct = calcExactDiscountPercent(product.price, product.originalPrice);
  if (product.hasSizes && Array.isArray(product.sizes) && product.sizes.length > 0) {
    for (const s of product.sizes) {
      if (s && Number(s.price) > 0) {
        const effOrig = Number(s.originalPrice) > 0 ? Number(s.originalPrice) : Number(product.originalPrice || s.price);
        const sp = calcExactDiscountPercent(s.price, effOrig);
        if (sp > maxPct) maxPct = sp;
      }
    }
  }
  return maxPct;
}

function isFlashSaleEligible(product) {
  return getProductMaxDiscountPercent(product) >= FLASH_SALE_MIN_DISCOUNT_PERCENT;
}

function isEffectiveFlashSale(product) {
  return Boolean(product && product.isSale) && isFlashSaleEligible(product);
}

module.exports = {
  FLASH_SALE_MIN_DISCOUNT_PERCENT,
  calcExactDiscountPercent,
  getProductMaxDiscountPercent,
  isFlashSaleEligible,
  isEffectiveFlashSale
};

