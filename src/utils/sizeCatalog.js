const SIZE_PRESETS = [
  {
    key: 'clothing',
    label: 'Áo / Thời trang (S–XXL)',
    defaultSizeLabel: 'Size áo',
    sizes: ['S', 'M', 'L', 'XL', 'XXL']
  },
  {
    key: 'ring',
    label: 'Nhẫn (Size 6–11)',
    defaultSizeLabel: 'Size nhẫn',
    sizes: ['6', '7', '8', '9', '10', '11']
  },
  {
    key: 'bracelet',
    label: 'Vòng tay / Lắc tay (16–20cm)',
    defaultSizeLabel: 'Kích thước vòng tay',
    sizes: ['16cm', '17cm', '18cm', '19cm', '20cm']
  },
  {
    key: 'belt',
    label: 'Thắt lưng (95–125cm)',
    defaultSizeLabel: 'Size thắt lưng',
    sizes: ['95cm', '105cm', '115cm', '125cm']
  },
  {
    key: 'necklace',
    label: 'Dây chuyền (45–60cm)',
    defaultSizeLabel: 'Độ dài dây chuyền',
    sizes: ['45cm', '50cm', '55cm', '60cm']
  },
  {
    key: 'freesize',
    label: 'Freesize',
    defaultSizeLabel: 'Kích thước',
    sizes: ['Freesize']
  }
];

const SIZE_GUIDE_TABLES = {
  clothing: {
    title: 'Bảng Quy Đổi Size Áo & Phụ Kiện Thời Trang',
    measuringTip: 'Nếu số đo nằm giữa 2 size, nên chọn size lớn hơn để mặc thoải mái hoặc nhắn Atelier để được tư vấn phom dáng.',
    headers: ['Size', 'Chiều cao (cm)', 'Cân nặng (kg)', 'Rộng vai (cm)'],
    rows: [
      ['S', '155 - 165', '48 - 57', '42 - 44'],
      ['M', '165 - 172', '58 - 66', '44 - 46'],
      ['L', '170 - 178', '67 - 75', '46 - 48'],
      ['XL', '175 - 183', '76 - 84', '48 - 50'],
      ['XXL', '180 - 188', '85 - 95', '50 - 52']
    ]
  },
  ring: {
    title: 'Bảng Đo Size Nhẫn Chuẩn Quốc Tế',
    measuringTip: 'Quấn một sợi chỉ hoặc mảnh giấy quanh đốt ngón tay vừa khít, đo chiều dài (mm) để đối chiếu chu vi ngón hoặc đo đường kính lòng nhẫn hiện có.',
    headers: ['Size nhẫn', 'Đường kính lòng (mm)', 'Chu vi ngón tay (mm)'],
    rows: [
      ['6', '16.5 mm', '51.8 mm'],
      ['7', '17.3 mm', '54.4 mm'],
      ['8', '18.1 mm', '57.0 mm'],
      ['9', '18.9 mm', '59.5 mm'],
      ['10', '19.8 mm', '62.1 mm'],
      ['11', '20.6 mm', '64.6 mm']
    ]
  },
  bracelet: {
    title: 'Bảng Chọn Kích Thước Vòng Tay / Lắc Tay',
    measuringTip: 'Dùng thước dây đo sát chu vi cổ tay, sau đó cộng thêm 1.5 - 2 cm để chọn size đeo thoải mái, không bị cấn.',
    headers: ['Size vòng', 'Chu vi cổ tay (cm)', 'Độ ôm khuyên dùng'],
    rows: [
      ['16cm', '13.5 - 14.5 cm', 'Cổ tay nhỏ / Nữ thanh mảnh'],
      ['17cm', '14.5 - 15.5 cm', 'Phổ biến nữ / Cổ tay trung bình'],
      ['18cm', '15.5 - 16.5 cm', 'Nam gầy / Nữ đeo rộng nhẹ'],
      ['19cm', '16.5 - 17.5 cm', 'Nam tiêu chuẩn'],
      ['20cm', '17.5 - 18.8 cm', 'Cổ tay lớn / Đeo thả rủ']
    ]
  },
  belt: {
    title: 'Bảng Chọn Size Thắt Lưng Theo Vòng Eo',
    measuringTip: 'Chiều dài dây được tính từ đầu khóa đến lỗ giữa. Đóng gói kèm dụng cụ đục lỗ & hướng dẫn cắt ngắn chuẩn Atelier.',
    headers: ['Size thắt lưng', 'Vòng eo (cm)', 'Size quần tương ứng'],
    rows: [
      ['95cm', '74 - 80 cm', 'Quần size 28 - 29'],
      ['105cm', '81 - 88 cm', 'Quần size 30 - 32'],
      ['115cm', '89 - 96 cm', 'Quần size 33 - 34'],
      ['125cm', '97 - 106 cm', 'Quần size 35 - 38']
    ]
  },
  necklace: {
    title: 'Hướng Dẫn Chọn Độ Dài Dây Chuyền',
    measuringTip: 'Đo vòng cổ hoặc lấy một sợi dây đặt lên vị trí mong muốn trước gương để chọn chiều dài ưng ý.',
    headers: ['Độ dài', 'Vị trí rủ trên cổ', 'Phong cách phối'],
    rows: [
      ['45cm', 'Ngang xương quai xanh', 'Ôm gọn, thanh lịch (phù hợp nữ / cổ mảnh)'],
      ['50cm', 'Dưới xương quai xanh 2-3cm', 'Tiêu chuẩn phổ biến cho cả nam & nữ'],
      ['55cm', 'Giữa ngực trên', 'Phối áo cổ tròn / layer mặt dây'],
      ['60cm', 'Giữa ngực', 'Streetwear / Cuban Link bản lớn']
    ]
  },
  freesize: {
    title: 'Thông Tin Kích Thước Freesize',
    measuringTip: 'Sản phẩm thiết kế thông minh có chốt điều chỉnh hoặc độ co giãn linh hoạt phù hợp với đa số người dùng.',
    headers: ['Phân loại', 'Phạm vi điều chỉnh', 'Ghi chú'],
    rows: [
      ['Freesize', 'Phù hợp 90% vóc dáng phổ thông', 'Có chốt tăng giảm linh hoạt / thiết kế hở điều chỉnh']
    ]
  },
  custom: {
    title: 'Hướng Dẫn Chọn Kích Thước',
    measuringTip: 'Vui lòng đối chiếu các kích thước được cung cấp trong phần lựa chọn size hoặc liên hệ ATELIER để được hỗ trợ đo chính xác.',
    headers: ['Thông số', 'Ghi chú'],
    rows: [
      ['Tiêu chuẩn', 'Chọn đúng size theo nhu cầu sử dụng; hỗ trợ đổi size trong 30 ngày nếu còn nguyên tem hộp']
    ]
  }
};

function normalizeKey(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .trim();
}

function normalizeSizeOptions(rawSizes) {
  if (!Array.isArray(rawSizes)) return [];
  const seen = new Set();
  const out = [];
  for (let i = 0; i < rawSizes.length; i++) {
    const raw = rawSizes[i];
    const name = typeof raw === 'string' ? raw.trim() : String((raw && raw.name) || '').trim();
    if (!name) continue;
    const key = normalizeKey(name);
    if (seen.has(key)) continue;
    seen.add(key);

    const stock = typeof raw === 'object' && raw !== null
      ? Math.max(0, Math.floor(Number(raw.stock) || 0))
      : 0;
    const rawPrice = typeof raw === 'object' && raw !== null && raw.price !== '' && raw.price !== null && raw.price !== undefined
      ? Number(raw.price)
      : NaN;
    const price = Number.isFinite(rawPrice) && rawPrice > 0 ? rawPrice : null;

    const rawOrig = typeof raw === 'object' && raw !== null && raw.originalPrice !== '' && raw.originalPrice !== null && raw.originalPrice !== undefined
      ? Number(raw.originalPrice)
      : NaN;
    let originalPrice = Number.isFinite(rawOrig) && rawOrig > 0 ? rawOrig : null;
    if (price && originalPrice && originalPrice < price) {
      originalPrice = price;
    }

    const sku = typeof raw === 'object' && raw !== null && raw.sku ? String(raw.sku).trim() : '';
    out.push({ name, stock, price, originalPrice, sku });
  }
  return out;
}

function composeVariantDisplayName(colorName, size, fallbackName = '') {
  const c = String(colorName || '').trim();
  const s = String(size || '').trim();
  if (c && s) return `${c} / ${s}`;
  if (c) return c;
  if (s) return s;
  return String(fallbackName || '').trim() || 'Tiêu chuẩn';
}

function extractUniqueColorsFromVariants(variants = []) {
  if (!Array.isArray(variants) || variants.length === 0) return [];
  const seen = new Set();
  const colors = [];
  for (const v of variants) {
    if (!v) continue;
    const label = String(v.colorName || '').trim() || (v.size ? String(v.name || '').split('/')[0].trim() : String(v.name || '').trim()) || 'Tiêu chuẩn';
    const key = normalizeKey(label);
    if (seen.has(key)) continue;
    seen.add(key);
    colors.push({
      name: label,
      hex: v.color || '#111827',
      image: v.image || ''
    });
  }
  return colors;
}

function extractOrderedSizes(product) {
  if (!product || !product.hasSizes) return [];
  const seen = new Set();
  const ordered = [];
  if (Array.isArray(product.sizes)) {
    for (const s of product.sizes) {
      const name = typeof s === 'string' ? s.trim() : String((s && s.name) || '').trim();
      if (!name) continue;
      const k = normalizeKey(name);
      if (!seen.has(k)) {
        seen.add(k);
        ordered.push(name);
      }
    }
  }
  if (product.hasVariants && Array.isArray(product.variants)) {
    for (const v of product.variants) {
      const sz = String((v && v.size) || '').trim();
      if (!sz) continue;
      const k = normalizeKey(sz);
      if (!seen.has(k)) {
        seen.add(k);
        ordered.push(sz);
      }
    }
  }
  return ordered;
}

function buildSizeSummaryFromVariants(variants = [], orderedNames = []) {
  const stockByKey = new Map();
  const displayByKey = new Map();

  for (const name of (orderedNames || [])) {
    const clean = String(name || '').trim();
    if (!clean) continue;
    const k = normalizeKey(clean);
    if (!displayByKey.has(k)) {
      displayByKey.set(k, clean);
      stockByKey.set(k, 0);
    }
  }

  for (const v of (variants || [])) {
    if (!v) continue;
    const sz = String(v.size || '').trim();
    if (!sz) continue;
    const k = normalizeKey(sz);
    if (!displayByKey.has(k)) {
      displayByKey.set(k, sz);
      stockByKey.set(k, 0);
    }
    stockByKey.set(k, (stockByKey.get(k) || 0) + Math.max(0, Number(v.stock) || 0));
  }

  const result = [];
  for (const [k, displayName] of displayByKey.entries()) {
    result.push({
      name: displayName,
      stock: stockByKey.get(k) || 0,
      price: null,
      originalPrice: null,
      sku: ''
    });
  }
  return result;
}

function buildCartLineKey(productId, variantId = '', color = '', size = '') {
  const pid = String(productId || '').trim();
  const colPart = normalizeKey(variantId || color || 'Tiêu chuẩn');
  const sizePart = normalizeKey(size || '');
  return `${pid}::${colPart}::${sizePart}`;
}

function formatVariantSummary({ color = '', size = '' } = {}) {
  const c = String(color || '').trim();
  const s = String(size || '').trim();
  if (c && c.toLowerCase() !== 'tiêu chuẩn' && c.toLowerCase() !== 'mặc định' && s) {
    return `${c} • Size ${s}`;
  }
  if (s) {
    return `Size ${s}`;
  }
  return c || 'Tiêu chuẩn';
}

function resolveProductSkuSelection(product, { variantId = '', color = '', size = '' } = {}) {
  if (!product || typeof product !== 'object') {
    return { ok: false, error: 'Sản phẩm không tồn tại.' };
  }

  const reqVid = String(variantId || '').trim();
  const reqColor = String(color || '').trim();
  const reqColorNorm = normalizeKey(reqColor);
  const reqSize = String(size || '').trim();
  const reqSizeNorm = normalizeKey(reqSize);
  const fallbackImg = (Array.isArray(product.images) && product.images[0]) || product.image || '/images/placeholder-accessory.svg';

  const hasVariants = Boolean(product.hasVariants && Array.isArray(product.variants) && product.variants.length > 0);
  const hasSizesList = Boolean(product.hasSizes && Array.isArray(product.sizes) && product.sizes.length > 0);
  const variantsHaveSizes = hasVariants && product.variants.some(v => v && String(v.size || '').trim() !== '');
  const is2D = hasVariants && (Boolean(product.hasSizes) || variantsHaveSizes);

  // Mode 4: 2D Color x Size Matrix
  if (is2D) {
    let variant = null;
    if (reqVid) {
      const byId = product.variants.find(v => v && String(v.id || '') === reqVid);
      if (byId) {
        if (reqSizeNorm && normalizeKey(byId.size) !== reqSizeNorm) {
          // If caller changed size while leaving stale variantId, resolve by color+size instead
          const baseColNorm = reqColorNorm || normalizeKey(byId.colorName || String(byId.name || '').split('/')[0]);
          variant = product.variants.find(v =>
            v &&
            normalizeKey(v.size) === reqSizeNorm &&
            (!baseColNorm || normalizeKey(v.colorName || String(v.name || '').split('/')[0]) === baseColNorm || normalizeKey(v.name) === baseColNorm)
          ) || null;
        } else {
          variant = byId;
        }
      }
    }

    if (!variant) {
      const uniqueSizeKeys = new Set(product.variants.map(v => normalizeKey(v && v.size)).filter(Boolean));
      if (!reqSizeNorm) {
        if (uniqueSizeKeys.size === 1) {
          const onlySize = [...uniqueSizeKeys][0];
          variant = product.variants.find(v =>
            v &&
            normalizeKey(v.size) === onlySize &&
            (!reqColorNorm || normalizeKey(v.colorName || String(v.name || '').split('/')[0]) === reqColorNorm || normalizeKey(v.name) === reqColorNorm)
          ) || product.variants[0];
        } else {
          return { ok: false, error: 'Vui lòng chọn kích thước (size) sản phẩm.' };
        }
      } else {
        const matchesBySize = product.variants.filter(v => v && normalizeKey(v.size) === reqSizeNorm);
        if (matchesBySize.length === 0) {
          return { ok: false, error: 'Kích thước đã chọn không tồn tại cho sản phẩm này.' };
        }
        if (reqColorNorm) {
          variant = matchesBySize.find(v => {
            const colK = normalizeKey(v.colorName || String(v.name || '').split('/')[0]);
            const fullK = normalizeKey(v.name);
            return colK === reqColorNorm || fullK === reqColorNorm;
          }) || null;
          if (!variant) {
            return { ok: false, error: 'Phiên bản màu sắc và kích thước bạn chọn không tồn tại.' };
          }
        } else {
          variant = matchesBySize.find(v => Number(v.stock || 0) > 0) || matchesBySize[0];
        }
      }
    }

    const resolvedColor = String(variant.colorName || '').trim() || (variant.size ? String(variant.name || '').split('/')[0].trim() : String(variant.name || '').trim()) || 'Tiêu chuẩn';
    const resolvedSize = String(variant.size || reqSize || '').trim();
    const price = Number(variant.price) > 0 ? Number(variant.price) : Number(product.price || 0);
    const originalPrice = Number(variant.originalPrice) > 0 ? Number(variant.originalPrice) : Math.max(price, Number(product.originalPrice || price));
    const stock = Math.max(0, Number(variant.stock ?? 0));
    const image = variant.image || fallbackImg;

    return {
      ok: true,
      mode: '2d',
      variant,
      sizeOption: null,
      resolvedVariantId: String(variant.id || ''),
      resolvedColor,
      resolvedSize,
      price,
      originalPrice,
      stock,
      image
    };
  }

  // Mode 3: Size-only (no variants matrix)
  if (!hasVariants && hasSizesList) {
    let sizeOption = null;
    if (!reqSizeNorm) {
      if (product.sizes.length === 1) {
        sizeOption = product.sizes[0];
      } else {
        return { ok: false, error: 'Vui lòng chọn kích thước (size) sản phẩm.' };
      }
    } else {
      sizeOption = product.sizes.find(s => s && normalizeKey(s.name) === reqSizeNorm) || null;
      if (!sizeOption) {
        return { ok: false, error: 'Kích thước đã chọn không tồn tại cho sản phẩm này.' };
      }
    }

    let resolvedColor = reqColor || 'Tiêu chuẩn';
    let colorImg = '';
    if (Array.isArray(product.colors) && product.colors.length > 0) {
      const matchedColor = product.colors.find(c => c && reqColorNorm && normalizeKey(c.name || c) === reqColorNorm) || product.colors[0];
      if (matchedColor) {
        resolvedColor = typeof matchedColor === 'string' ? matchedColor : (matchedColor.name || resolvedColor);
        if (typeof matchedColor === 'object' && matchedColor.image) {
          colorImg = matchedColor.image;
        }
      }
    }

    const price = Number(sizeOption.price) > 0 ? Number(sizeOption.price) : Number(product.price || 0);
    const originalPrice = Number(sizeOption.originalPrice) > 0
      ? Number(sizeOption.originalPrice)
      : (Number(sizeOption.price) > 0 ? Number(sizeOption.price) : Number(product.originalPrice || price));
    const stock = Math.max(0, Number(sizeOption.stock ?? 0));

    return {
      ok: true,
      mode: 'size',
      variant: null,
      sizeOption,
      resolvedVariantId: '',
      resolvedColor,
      resolvedSize: String(sizeOption.name || '').trim(),
      price,
      originalPrice,
      stock,
      image: colorImg || fallbackImg
    };
  }

  // Mode 2: Color-only variants (backward compatible)
  if (hasVariants) {
    let variant = product.variants.find(v =>
      v && (
        (reqVid && String(v.id || '') === reqVid) ||
        (reqColorNorm && (normalizeKey(v.name) === reqColorNorm || normalizeKey(v.colorName) === reqColorNorm))
      )
    );
    if (!variant) variant = product.variants[0];
    const price = Number(variant.price) > 0 ? Number(variant.price) : Number(product.price || 0);
    const originalPrice = Number(variant.originalPrice) > 0 ? Number(variant.originalPrice) : Number(product.originalPrice || price);
    return {
      ok: true,
      mode: 'color',
      variant,
      sizeOption: null,
      resolvedVariantId: String(variant.id || ''),
      resolvedColor: String(variant.colorName || variant.name || reqColor || 'Tiêu chuẩn').trim(),
      resolvedSize: '',
      price,
      originalPrice,
      stock: Math.max(0, Number(variant.stock ?? 0)),
      image: variant.image || fallbackImg
    };
  }

  // Mode 1: Simple product (with optional static color swatches)
  let resolvedColor = reqColor || 'Tiêu chuẩn';
  let colorImg = '';
  if (Array.isArray(product.colors) && product.colors.length > 0) {
    const matchedColor = product.colors.find(c => c && reqColorNorm && normalizeKey(c.name || c) === reqColorNorm) || product.colors[0];
    if (matchedColor) {
      resolvedColor = typeof matchedColor === 'string' ? matchedColor : (matchedColor.name || resolvedColor);
      if (typeof matchedColor === 'object' && matchedColor.image) {
        colorImg = matchedColor.image;
      }
    }
  }

  const price = Number(product.price || 0);
  const originalPrice = Number(product.originalPrice || price);
  return {
    ok: true,
    mode: 'simple',
    variant: null,
    sizeOption: null,
    resolvedVariantId: '',
    resolvedColor,
    resolvedSize: reqSize || '',
    price,
    originalPrice,
    stock: Math.max(0, Number(product.stock ?? 0)),
    image: colorImg || fallbackImg
  };
}

module.exports = {
  SIZE_PRESETS,
  SIZE_GUIDE_TABLES,
  normalizeKey,
  normalizeSizeOptions,
  composeVariantDisplayName,
  extractUniqueColorsFromVariants,
  extractOrderedSizes,
  buildSizeSummaryFromVariants,
  buildCartLineKey,
  formatVariantSummary,
  resolveProductSkuSelection
};

