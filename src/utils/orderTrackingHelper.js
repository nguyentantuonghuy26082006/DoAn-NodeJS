const dbStore = require('../services/dbStore');
const { classifyOrder } = require('./orderWorkflow');

function normalizePhoneDigits(phone = '') {
  let digits = String(phone || '').replace(/[^\d]/g, '');
  if (!digits) return '';
  if (digits.startsWith('84') && digits.length >= 10) {
    digits = '0' + digits.slice(2);
  }
  return digits;
}

function maskPersonName(name = '') {
  const clean = String(name || '').trim().replace(/\s+/g, ' ');
  if (!clean) return 'Khách hàng';
  const parts = clean.split(' ');
  if (parts.length === 1) {
    if (clean.length <= 2) return clean[0] + '*';
    return `${clean.slice(0, 2)}***`;
  }
  if (parts.length === 2) {
    return `${parts[0]} ${parts[1][0]}***`;
  }
  return `${parts[0]} *** ${parts[parts.length - 1]}`;
}

function maskPhoneNumber(phone = '') {
  const digits = normalizePhoneDigits(phone);
  if (!digits) return '***';
  if (digits.length <= 6) {
    return `${digits.slice(0, 2)}***`;
  }
  return `${digits.slice(0, 3)}***${digits.slice(-4)}`;
}

function maskShippingAddress(address = '') {
  const clean = String(address || '').trim();
  if (!clean) return 'Đã ẩn để bảo mật';
  const segments = clean
    .split(',')
    .map(s => s.trim())
    .filter(Boolean);
  if (segments.length >= 2) {
    return `***, ${segments[segments.length - 1]}`;
  }
  return 'Địa chỉ giao nhận đã được ẩn để bảo mật';
}

function isOrderOwner(order, user) {
  if (!order || !user) return false;
  const userIds = new Set(
    [user.id, user._id]
      .filter(Boolean)
      .map(v => String(v).trim())
  );
  if (userIds.size === 0) return false;
  const orderUserId = order.userId ? String(order.userId).trim() : '';
  const orderUserRef = order.user ? String(order.user).trim() : '';
  return (orderUserId && userIds.has(orderUserId)) || (orderUserRef && userIds.has(orderUserRef));
}

function sanitizeTrackedOrder(order, { isOwner = false } = {}) {
  if (!order) return null;
  const wf = classifyOrder(order);
  const rawItems = Array.isArray(order.items) ? order.items : [];
  const items = rawItems.map(it => ({
    productId: it.productId || '',
    productName: it.productName || it.name || 'Phụ kiện ATELIER',
    color: it.color || 'Tiêu chuẩn',
    size: String(it.size || '').trim(),
    quantity: Math.max(1, Number(it.quantity) || 1),
    price: Math.max(0, Number(it.price) || 0),
    image: it.image || '/images/placeholder-accessory.svg'
  }));
  const computedSubtotal = items.reduce((s, it) => s + (it.price * it.quantity), 0);

  const sanitized = {
    id: order.id || '',
    orderCode: order.orderCode || '',
    orderStatus: wf.effectiveStatus,
    effectiveStatus: wf.effectiveStatus,
    statusLabel: wf.statusLabel,
    createdAt: order.createdAt || null,
    completedAt: order.completedAt || null,
    paymentMethod: order.paymentMethod || 'cod',
    paymentStatus: order.paymentStatus || 'pending',
    transferDeclaredAt: order.transferDeclaredAt || null,
    canContinuePayment: Boolean(wf.canContinuePayment),
    canCustomerCancel: Boolean(wf.canCustomerCancel),
    subtotal: Number(order.subtotal) > 0 ? Number(order.subtotal) : computedSubtotal,
    discountAmount: Math.max(0, Number(order.discountAmount) || 0),
    voucherCode: order.voucherCode || '',
    membershipTierLevel: String(order.membershipTierLevel || '').trim(),
    membershipTierName: String(order.membershipTierName || '').trim(),
    memberDiscountPercent: Math.max(0, Number(order.memberDiscountPercent) || 0),
    memberDiscountAmount: Math.max(0, Number(order.memberDiscountAmount) || 0),
    shippingFee: Math.max(0, Number(order.shippingFee) || 0),
    totalAmount: Math.max(0, Number(order.totalAmount) || 0),
    refundStatus: order.refundStatus || 'none',
    refundedAmount: Math.max(0, Number(order.refundedAmount) || 0),
    customerName: isOwner ? (order.customerName || 'Quý khách') : maskPersonName(order.customerName),
    customerPhone: isOwner ? (order.customerPhone || '') : maskPhoneNumber(order.customerPhone),
    shippingAddress: isOwner ? (order.shippingAddress || '') : maskShippingAddress(order.shippingAddress),
    isVerifiedOwner: Boolean(isOwner),
    isPrivacyMasked: !isOwner,
    items
  };

  if (isOwner && order.customerEmail) {
    sanitized.customerEmail = order.customerEmail;
  }
  if (isOwner && order.note) {
    sanitized.note = order.note;
  }
  if (order.trackingNumber && String(order.trackingNumber).trim()) {
    sanitized.trackingNumber = String(order.trackingNumber).trim();
  }
  if (order.shippingCarrier && String(order.shippingCarrier).trim()) {
    sanitized.shippingCarrier = String(order.shippingCarrier).trim();
  }
  if (order.estimatedDelivery && String(order.estimatedDelivery).trim()) {
    sanitized.estimatedDelivery = String(order.estimatedDelivery).trim();
  }

  return sanitized;
}

function resolveAndVerifyTrackedOrder({ orderCode = '', phone = '', user = null } = {}) {
  const cleanCode = String(orderCode || '').trim().toUpperCase();
  const cleanPhone = normalizePhoneDigits(phone);

  if (!cleanCode) {
    return {
      ok: false,
      statusCode: 400,
      reason: 'missing_code',
      message: 'Vui lòng nhập Mã đơn hàng chính xác (ví dụ: ORD-7K4M9P2X).'
    };
  }

  const allOrders = dbStore.getAllOrders ? dbStore.getAllOrders(false) : [];
  const exactOrder = allOrders.find(
    o => o && !o.isDeleted && o.orderCode && String(o.orderCode).trim().toUpperCase() === cleanCode
  ) || null;

  const ownerMatched = Boolean(exactOrder && isOrderOwner(exactOrder, user));
  if (ownerMatched) {
    return {
      ok: true,
      statusCode: 200,
      order: sanitizeTrackedOrder(exactOrder, { isOwner: true }),
      isOwner: true
    };
  }

  // Không phải chủ sở hữu đăng nhập -> bắt buộc xác minh đồng thời Mã đơn + SĐT đặt hàng
  if (!cleanPhone || cleanPhone.length < 8) {
    return {
      ok: false,
      statusCode: 400,
      reason: 'missing_phone',
      message:
        'Để bảo vệ thông tin đơn hàng, vui lòng nhập cả Mã đơn hàng và Số điện thoại đặt hàng (hoặc đăng nhập tài khoản đã đặt đơn).'
    };
  }

  if (!exactOrder) {
    return {
      ok: false,
      statusCode: 404,
      reason: 'not_found',
      message: 'Không tìm thấy đơn hàng khớp với Mã đơn hàng và Số điện thoại đã nhập.'
    };
  }

  const orderPhone = normalizePhoneDigits(exactOrder.customerPhone);
  if (!orderPhone || orderPhone !== cleanPhone) {
    return {
      ok: false,
      statusCode: 404,
      reason: 'not_found',
      message: 'Không tìm thấy đơn hàng khớp với Mã đơn hàng và Số điện thoại đã nhập.'
    };
  }

  return {
    ok: true,
    statusCode: 200,
    order: sanitizeTrackedOrder(exactOrder, { isOwner: false }),
    isOwner: false
  };
}

module.exports = {
  normalizePhoneDigits,
  maskPersonName,
  maskPhoneNumber,
  maskShippingAddress,
  isOrderOwner,
  sanitizeTrackedOrder,
  resolveAndVerifyTrackedOrder
};

