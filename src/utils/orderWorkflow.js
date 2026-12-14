const CLOSED_STATUSES = ['cancelled', 'expired'];
const STATUS_LOCKED_STATUSES = ['completed', 'cancelled', 'expired'];
const ACTIONABLE_STATUSES = ['pending', 'confirmed', 'shipping'];

const PAYMENT_GATEWAY_LABELS = {
  sepay_webhook: 'SePay Webhook (Đối soát tự động)',
  sepay_webhook_test: 'SePay Webhook (Mô phỏng)',
  payos_webhook: 'PayOS Webhook (Đối soát tự động)',
  vnpay: 'Cổng VNPAY',
  vnpay_querydr: 'VNPAY QueryDR (Đối soát tự động)',
  vnpay_sandbox_return: 'VNPAY Sandbox',
  vnpay_sandbox: 'VNPAY Sandbox',
  vietqr_tcb: 'Chuyển khoản VietQR',
  vietqr: 'Chuyển khoản VietQR',
  admin_verified: 'Admin xác nhận thủ công',
  cod: 'Thanh toán khi nhận hàng (COD)'
};

const ALLOWED_STATUS_TRANSITIONS = Object.freeze({
  awaiting_payment: Object.freeze(['cancelled']),
  reconciling: Object.freeze(['cancelled']),
  pending: Object.freeze(['confirmed', 'cancelled']),
  confirmed: Object.freeze(['shipping', 'cancelled']),
  shipping: Object.freeze(['completed', 'cancelled']),
  completed: Object.freeze([]),
  cancelled: Object.freeze([]),
  expired: Object.freeze([])
});

const STATUS_LABELS = {
  awaiting_payment: 'Chờ thanh toán',
  reconciling: 'Chờ đối soát',
  pending: 'Chờ duyệt',
  confirmed: 'Đã xác nhận',
  shipping: 'Đang giao',
  completed: 'Hoàn thành',
  cancelled: 'Đã hủy',
  expired: 'Hết hạn thanh toán'
};

function normalizePhone(phone = '') {
  if (!phone) return '';
  let clean = String(phone).trim().replace(/[^\d+]/g, '');
  if (clean.startsWith('+84')) clean = '0' + clean.slice(3);
  else if (clean.startsWith('84') && clean.length >= 11) clean = '0' + clean.slice(2);
  return clean;
}

/**
 * Derive unified display & authorization workflow state from an order record.
 * Maintains backward compatibility for legacy unpaid online orders stored with orderStatus === 'pending'.
 */
function classifyOrder(order) {
  const o = order || {};
  const rawStatus = String(o.orderStatus || 'pending').trim() || 'pending';
  const isOnline = Boolean(o.paymentMethod && o.paymentMethod !== 'cod');
  const isPaid = o.paymentStatus === 'paid';
  const hasReviewFlag = Boolean(o.paymentReviewFlag);

  let effectiveStatus = rawStatus;
  if (rawStatus === 'expired') {
    effectiveStatus = 'expired';
  } else if (rawStatus === 'cancelled') {
    effectiveStatus = 'cancelled';
  } else if (rawStatus === 'reconciling') {
    effectiveStatus = 'reconciling';
  } else if (rawStatus === 'awaiting_payment') {
    effectiveStatus = (o.transferDeclaredAt && !isPaid) || hasReviewFlag ? 'reconciling' : 'awaiting_payment';
  } else if (rawStatus === 'pending') {
    if (isOnline && !isPaid) {
      effectiveStatus = (o.transferDeclaredAt || hasReviewFlag) ? 'reconciling' : 'awaiting_payment';
    } else {
      effectiveStatus = 'pending';
    }
  }

  const isClosed = CLOSED_STATUSES.includes(effectiveStatus);
  const isStatusLocked = STATUS_LOCKED_STATUSES.includes(effectiveStatus);
  const needsReconciliation = effectiveStatus === 'reconciling' || hasReviewFlag;
  const isActionable = ACTIONABLE_STATUSES.includes(effectiveStatus);
  const expMs = o.paymentExpiresAt ? Date.parse(o.paymentExpiresAt) : NaN;
  const isExpiredByTime = Boolean(!Number.isNaN(expMs) && Date.now() > expMs);
  const canContinuePayment = effectiveStatus === 'awaiting_payment' && isOnline && !isPaid && !isExpiredByTime;
  const canCustomerCancel = !isClosed && !isPaid && (
    effectiveStatus === 'awaiting_payment' ||
    effectiveStatus === 'reconciling' ||
    (effectiveStatus === 'pending' && !isOnline)
  );
  const canMoveToTrash = ['completed', 'cancelled', 'expired'].includes(effectiveStatus);
  const allowedNextStatuses = o.isDeleted
    ? []
    : [...(ALLOWED_STATUS_TRANSITIONS[effectiveStatus] || [])];

  return {
    rawStatus,
    effectiveStatus,
    isOnline,
    isPaid,
    hasReviewFlag,
    isClosed,
    isStatusLocked,
    needsReconciliation,
    isActionable,
    isExpiredByTime,
    canContinuePayment,
    canCustomerCancel,
    canMoveToTrash,
    allowedNextStatuses,
    statusLabel: STATUS_LABELS[effectiveStatus] || effectiveStatus
  };
}

function getAllowedNextStatuses(orderOrStatus) {
  if (!orderOrStatus) return [];
  if (typeof orderOrStatus === 'string') {
    const clean = orderOrStatus.trim();
    return [...(ALLOWED_STATUS_TRANSITIONS[clean] || [])];
  }
  if (orderOrStatus.isDeleted) return [];
  const wf = classifyOrder(orderOrStatus);
  return [...(ALLOWED_STATUS_TRANSITIONS[wf.effectiveStatus] || [])];
}

function validateStatusTransition(order, nextStatus) {
  if (!order) {
    return {
      allowed: false,
      code: 'ORDER_NOT_FOUND',
      currentStatus: '',
      targetStatus: '',
      allowedNext: [],
      message: 'Không tìm thấy đơn hàng.'
    };
  }

  const wf = classifyOrder(order);
  const target = String(nextStatus || '').trim();
  const allowedNext = order.isDeleted
    ? []
    : [...(ALLOWED_STATUS_TRANSITIONS[wf.effectiveStatus] || [])];

  if (order.isDeleted) {
    return {
      allowed: false,
      code: 'ORDER_DELETED',
      blockedTransition: true,
      currentStatus: wf.effectiveStatus,
      targetStatus: target,
      allowedNext: [],
      message: 'Đơn hàng đang nằm trong Thùng rác, vui lòng khôi phục trước khi cập nhật trạng thái.'
    };
  }

  if (wf.isStatusLocked || ['completed', 'cancelled', 'expired'].includes(order.orderStatus)) {
    return {
      allowed: false,
      code: 'ORDER_STATUS_LOCKED',
      blockedLocked: true,
      currentStatus: wf.effectiveStatus,
      targetStatus: target,
      allowedNext: [],
      message: `Đơn hàng này đã "${wf.statusLabel}", theo quy định nghiệp vụ không thể thay đổi trạng thái nữa.`
    };
  }

  if (['confirmed', 'shipping', 'completed'].includes(target) && wf.isOnline && !wf.isPaid) {
    return {
      allowed: false,
      code: 'ORDER_UNPAID_ONLINE',
      blockedUnpaid: true,
      currentStatus: wf.effectiveStatus,
      targetStatus: target,
      allowedNext,
      message: 'Đơn thanh toán trực tuyến chưa xác nhận đã nhận tiền. Vui lòng xác nhận thanh toán trước khi duyệt/giao hàng.'
    };
  }

  const formatAllowedLabels = (list) => list.map(s => STATUS_LABELS[s] || s).join(', ');

  if (target === wf.effectiveStatus) {
    return {
      allowed: false,
      code: 'INVALID_STATUS_TRANSITION',
      unchanged: true,
      blockedTransition: true,
      currentStatus: wf.effectiveStatus,
      targetStatus: target,
      allowedNext,
      message: `Đơn hàng hiện đã ở trạng thái "${wf.statusLabel}".` +
        (allowedNext.length ? ` Bước hợp lệ tiếp theo: ${formatAllowedLabels(allowedNext)}.` : '')
    };
  }

  if (!allowedNext.includes(target)) {
    const targetLabel = STATUS_LABELS[target] || target;
    const nextHint = allowedNext.length
      ? ` Trạng thái hiện tại chỉ cho phép chuyển sang: ${formatAllowedLabels(allowedNext)}.`
      : '';
    return {
      allowed: false,
      code: 'INVALID_STATUS_TRANSITION',
      blockedTransition: true,
      currentStatus: wf.effectiveStatus,
      targetStatus: target,
      allowedNext,
      message: `Không thể chuyển đơn hàng từ "${wf.statusLabel}" sang "${targetLabel}".${nextHint}`
    };
  }

  return {
    allowed: true,
    currentStatus: wf.effectiveStatus,
    targetStatus: target,
    allowedNext
  };
}

function matchesAdminTab(order, tab = 'actionable') {
  if (!order) return false;
  if (tab === 'trash') return Boolean(order.isDeleted);
  if (order.isDeleted) return false;

  const wf = classifyOrder(order);
  switch (tab) {
    case 'actionable':
      return wf.isActionable;
    case 'pending':
      return wf.effectiveStatus === 'pending';
    case 'awaiting_payment':
      return wf.effectiveStatus === 'awaiting_payment';
    case 'reconciling':
      return wf.needsReconciliation;
    case 'confirmed':
      return wf.effectiveStatus === 'confirmed';
    case 'shipping':
      return wf.effectiveStatus === 'shipping';
    case 'completed':
      return wf.effectiveStatus === 'completed';
    case 'cancelled':
      return wf.effectiveStatus === 'cancelled';
    case 'expired':
      return wf.effectiveStatus === 'expired';
    case 'all':
      return true;
    default:
      return wf.effectiveStatus === tab;
  }
}

function matchesCustomerTab(order, tab = 'active') {
  if (!order || order.isDeleted) return false;
  const wf = classifyOrder(order);
  switch (tab) {
    case 'active':
      return ['awaiting_payment', 'reconciling', 'pending', 'confirmed', 'shipping'].includes(wf.effectiveStatus);
    case 'awaiting_payment':
      return wf.effectiveStatus === 'awaiting_payment';
    case 'completed':
      return wf.effectiveStatus === 'completed';
    case 'closed':
      return wf.effectiveStatus === 'cancelled' || wf.effectiveStatus === 'expired';
    case 'all':
    default:
      return true;
  }
}

function computeAdminOrderStats(orders = [], trashOrders = []) {
  const activeOrders = (orders || []).filter(o => !o.isDeleted);
  const counts = {
    all: activeOrders.length,
    actionable: 0,
    pending: 0,
    awaiting_payment: 0,
    reconciling: 0,
    confirmed: 0,
    shipping: 0,
    completed: 0,
    cancelled: 0,
    expired: 0,
    trash: (trashOrders || []).length,
    completedRevenue: 0
  };

  for (const ord of activeOrders) {
    const wf = classifyOrder(ord);
    if (wf.isActionable) counts.actionable++;
    if (wf.effectiveStatus === 'pending') counts.pending++;
    if (wf.effectiveStatus === 'awaiting_payment') counts.awaiting_payment++;
    if (wf.needsReconciliation) counts.reconciling++;
    if (wf.effectiveStatus === 'confirmed') counts.confirmed++;
    if (wf.effectiveStatus === 'shipping') counts.shipping++;
    if (wf.effectiveStatus === 'completed') {
      counts.completed++;
      counts.completedRevenue += Number(ord.totalAmount) || 0;
    }
    if (wf.effectiveStatus === 'cancelled') counts.cancelled++;
    if (wf.effectiveStatus === 'expired') counts.expired++;
  }

  return counts;
}

function computeCustomerOrderCounts(orders = []) {
  const list = (orders || []).filter(o => !o.isDeleted);
  return {
    active: list.filter(o => matchesCustomerTab(o, 'active')).length,
    all: list.length,
    awaiting_payment: list.filter(o => matchesCustomerTab(o, 'awaiting_payment')).length,
    completed: list.filter(o => matchesCustomerTab(o, 'completed')).length,
    closed: list.filter(o => matchesCustomerTab(o, 'closed')).length
  };
}

function buildCustomerOrderDetail(order, { returnRequests = [] } = {}) {
  if (!order) return null;
  const wf = order.workflow || classifyOrder(order);

  const items = (Array.isArray(order.items) ? order.items : [])
    .filter(it => it && typeof it === 'object')
    .map(it => {
      const price = Math.max(0, Number(it.price) || 0);
      const quantity = Math.max(1, Math.round(Number(it.quantity) || 1));
      const rawUrl = String(it.productUrl || '').trim();
      const productUrl = rawUrl.startsWith('/') && !rawUrl.startsWith('//') ? rawUrl : '';
      return {
        productId: String(it.productId || it.product || '').trim(),
        productName: String(it.productName || 'Sản phẩm').trim(),
        color: String(it.color || 'Tiêu chuẩn').trim(),
        size: String(it.size || '').trim(),
        quantity,
        price,
        lineTotal: price * quantity,
        image: String(it.image || '/images/placeholder-accessory.svg').trim() || '/images/placeholder-accessory.svg',
        productUrl,
        productAvailable: Boolean(it.productAvailable),
        reviewAction: it.reviewAction && typeof it.reviewAction === 'object' ? { ...it.reviewAction } : null
      };
    });

  const itemsSubtotal = items.reduce((s, it) => s + it.lineTotal, 0);
  const subtotal = Number(order.subtotal) > 0 ? Math.max(0, Number(order.subtotal)) : itemsSubtotal;
  const discountAmount = Math.max(0, Number(order.discountAmount) || 0);
  const memberDiscountAmount = Math.max(0, Number(order.memberDiscountAmount) || 0);
  const memberDiscountPercent = Math.max(0, Number(order.memberDiscountPercent) || 0);
  const membershipTierLevel = String(order.membershipTierLevel || '').trim();
  const membershipTierName = String(order.membershipTierName || '').trim();
  const totalAmount = Math.max(0, Number(order.totalAmount) || 0);
  const hasExplicitShipping =
    order.shippingFee !== undefined && order.shippingFee !== null && order.shippingFee !== '';
  const shippingFee = hasExplicitShipping
    ? Math.max(0, Number(order.shippingFee) || 0)
    : Math.max(0, totalAmount + discountAmount + memberDiscountAmount - subtotal);

  const rawGateway = String(order.paymentGateway || '').trim();
  const paymentGatewayLabel = rawGateway
    ? (PAYMENT_GATEWAY_LABELS[rawGateway] || rawGateway)
    : '';

  const mappedReturns = (Array.isArray(returnRequests) ? returnRequests : [])
    .filter(r => r && typeof r === 'object')
    .map(r => ({
      id: String(r.id || r._id || ''),
      requestCode: String(r.requestCode || ''),
      requestTypeLabel: String(r.requestTypeLabel || ''),
      requestTypeShortLabel: String(r.requestTypeShortLabel || ''),
      status: String(r.status || ''),
      statusLabel: String(r.statusLabel || ''),
      createdAt: r.createdAt || null,
      refundAmount: Math.max(0, Number(r.refundAmount) || 0)
    }));

  return {
    id: String(order.id || order._id || ''),
    orderCode: String(order.orderCode || ''),
    createdAt: order.createdAt || null,
    updatedAt: order.updatedAt || null,
    completedAt: order.completedAt || null,
    cancelledAt: order.cancelledAt || null,
    orderStatus: String(order.orderStatus || 'pending'),
    effectiveStatus: wf.effectiveStatus,
    statusLabel: wf.statusLabel,
    workflow: wf,
    customerName: String(order.customerName || ''),
    customerPhone: String(order.customerPhone || ''),
    customerEmail: String(order.customerEmail || ''),
    shippingAddress: String(order.shippingAddress || ''),
    note: String(order.note || ''),
    trackingNumber: String(order.trackingNumber || ''),
    paymentMethod: String(order.paymentMethod || 'cod'),
    paymentSubMethod: String(order.paymentSubMethod || ''),
    paymentGateway: rawGateway,
    paymentGatewayLabel,
    paymentStatus: String(order.paymentStatus || 'unpaid'),
    paymentTransactionNo: String(order.paymentTransactionNo || ''),
    paymentBankCode: String(order.paymentBankCode || ''),
    paidAt: order.paidAt || null,
    transferDeclaredAt: order.transferDeclaredAt || null,
    paymentExpiresAt: order.paymentExpiresAt || null,
    paymentReviewFlag: String(order.paymentReviewFlag || ''),
    paymentErrorMessage: String(order.paymentErrorMessage || ''),
    cancelReason: String(order.cancelReason || ''),
    subtotal,
    shippingFee,
    discountAmount,
    voucherCode: String(order.voucherCode || ''),
    membershipTierLevel,
    membershipTierName,
    memberDiscountPercent,
    memberDiscountAmount,
    totalAmount,
    refundStatus: String(order.refundStatus || 'none'),
    refundedAmount: Math.max(0, Number(order.refundedAmount) || 0),
    refundedAt: order.refundedAt || null,
    items,
    returnRequests: mappedReturns
  };
}

module.exports = {
  CLOSED_STATUSES,
  STATUS_LOCKED_STATUSES,
  ACTIONABLE_STATUSES,
  ALLOWED_STATUS_TRANSITIONS,
  STATUS_LABELS,
  PAYMENT_GATEWAY_LABELS,
  normalizePhone,
  classifyOrder,
  getAllowedNextStatuses,
  validateStatusTransition,
  matchesAdminTab,
  matchesCustomerTab,
  computeAdminOrderStats,
  computeCustomerOrderCounts,
  buildCustomerOrderDetail
};

