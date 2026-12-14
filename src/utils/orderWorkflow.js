const CLOSED_STATUSES = ['cancelled', 'expired'];
const STATUS_LOCKED_STATUSES = ['completed', 'cancelled', 'expired'];
const ACTIONABLE_STATUSES = ['pending', 'confirmed', 'shipping'];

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

module.exports = {
  CLOSED_STATUSES,
  STATUS_LOCKED_STATUSES,
  ACTIONABLE_STATUSES,
  ALLOWED_STATUS_TRANSITIONS,
  STATUS_LABELS,
  normalizePhone,
  classifyOrder,
  getAllowedNextStatuses,
  validateStatusTransition,
  matchesAdminTab,
  matchesCustomerTab,
  computeAdminOrderStats,
  computeCustomerOrderCounts
};

