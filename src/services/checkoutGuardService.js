const paymentService = require('./paymentService');
const { normalizePhone, classifyOrder } = require('../utils/orderWorkflow');

let checkoutLockChain = Promise.resolve();
const inFlightIdempotency = new Map();

function getCheckoutGuardConfig() {
  return {
    reservationTtlMin: Math.max(1, Number(process.env.ORDER_RESERVATION_TTL_MIN) || 15),
    maxPendingOnline: Math.max(1, Number(process.env.CHECKOUT_MAX_PENDING_ONLINE) || 2),
    rateLimitMax: Math.max(1, Number(process.env.CHECKOUT_RATE_LIMIT_MAX) || 3),
    rateLimitWindowMin: Math.max(1, Number(process.env.CHECKOUT_RATE_LIMIT_WINDOW_MIN) || 5),
    abuseCancelThreshold24h: Math.max(1, Number(process.env.CHECKOUT_ABUSE_CANCEL_THRESHOLD_24H) || 5),
    progressiveWarn24h: Math.max(1, Number(process.env.CHECKOUT_PROGRESSIVE_WARN_24H) || 3),
    progressiveWarnCooldownMin: Math.max(1, Number(process.env.CHECKOUT_PROGRESSIVE_WARN_COOLDOWN_MIN) || 15),
    autoLockL1Threshold24h: Math.max(2, Number(process.env.CHECKOUT_AUTOLOCK_L1_THRESHOLD_24H) || 5),
    autoLockL1Hours: Math.max(1, Number(process.env.CHECKOUT_AUTOLOCK_L1_HOURS) || 2),
    autoLockL2Threshold24h: Math.max(3, Number(process.env.CHECKOUT_AUTOLOCK_L2_THRESHOLD_24H) || 8),
    autoLockL2Hours: Math.max(1, Number(process.env.CHECKOUT_AUTOLOCK_L2_HOURS) || 24),
    postCancelCooldownMin: Math.max(1, Number(process.env.CHECKOUT_POST_CANCEL_COOLDOWN_MIN) || 3),
    postCancelCooldownMultiMin: Math.max(1, Number(process.env.CHECKOUT_POST_CANCEL_COOLDOWN_MULTI_MIN) || 15),
    maxSelfCancels24h: Math.max(1, Number(process.env.CHECKOUT_MAX_SELF_CANCELS_24H) || 3),
    maxPaymentAttemptsPerOrder: Math.max(1, Number(process.env.PAYMENT_MAX_ATTEMPTS_PER_ORDER) || 4),
    ipMaxClosed24h: Math.max(2, Number(process.env.CHECKOUT_IP_MAX_CLOSED_24H) || 8),
    codBlockCancels7d: Math.max(1, Number(process.env.CHECKOUT_COD_BLOCK_CANCELS_7D) || 3)
  };
}

/**
 * Serialize order creation checks and mutations in-process so concurrent checkout tabs
 * cannot bypass pending-order limits, rate limits, or available stock.
 */
function withCheckoutLock(fn) {
  const run = checkoutLockChain.then(() => fn());
  checkoutLockChain = run.catch(() => {});
  return run;
}

/**
 * Deduplicate simultaneous in-flight requests carrying the same Idempotency-Key.
 */
async function runWithIdempotency(idempotencyKey, fn) {
  const cleanKey = String(idempotencyKey || '').trim();
  if (!cleanKey) {
    return { result: await fn(), fromInFlight: false };
  }

  const existingPromise = inFlightIdempotency.get(cleanKey);
  if (existingPromise) {
    const result = await existingPromise;
    return { result, fromInFlight: true };
  }

  const promise = Promise.resolve().then(() => fn());
  inFlightIdempotency.set(cleanKey, promise);
  try {
    const result = await promise;
    return { result, fromInFlight: false };
  } finally {
    if (inFlightIdempotency.get(cleanKey) === promise) {
      inFlightIdempotency.delete(cleanKey);
    }
  }
}

function formatWaitDuration(seconds) {
  const secs = Math.max(1, Math.ceil(Number(seconds) || 1));
  if (secs < 60) return `${secs} giây`;
  const totalMins = Math.ceil(secs / 60);
  if (totalMins < 60) {
    const mins = Math.floor(secs / 60);
    const rem = secs % 60;
    return rem > 0 ? `${mins} phút ${rem} giây` : `${mins} phút`;
  }
  const hours = Math.floor(totalMins / 60);
  const remMins = totalMins % 60;
  return remMins > 0 ? `${hours} giờ ${remMins} phút` : `${hours} giờ`;
}

function resolveClientIpForGuard(req) {
  if (!req) return '';
  const ip = paymentService.getClientIp(req);
  if (!ip) return '';
  if ((ip === '127.0.0.1' || ip === '::1') && process.env.CHECKOUT_ENFORCE_LOCALHOST_IP !== 'true') {
    return '';
  }
  return ip;
}

function isStaffCancelled(order) {
  if (!order || order.orderStatus !== 'cancelled') return false;
  const actor = String(order.cancelledBy || '').trim().toLowerCase();
  return actor === 'staff' || actor.startsWith('staff:') || actor.startsWith('admin:');
}

function isSystemTimeoutCancelled(order) {
  if (!order) return false;
  const eff = classifyOrder(order).effectiveStatus;
  if (eff === 'expired') return true;
  if (order.orderStatus === 'cancelled' && !order.cancelledBy) {
    const reason = String(order.cancelReason || order.paymentErrorMessage || '');
    if (/(hết thời gian|quá hạn|tự động hủy|15 phút)/i.test(reason)) return true;
  }
  return false;
}

function isCustomerClosedOrder(order) {
  if (!order || order.isDeleted) return false;
  const eff = classifyOrder(order).effectiveStatus;
  if (eff === 'expired') return true;
  return eff === 'cancelled' && !isStaffCancelled(order);
}

function isCustomerSelfCancelledOrder(order) {
  if (!order || order.isDeleted) return false;
  if (isSystemTimeoutCancelled(order)) return false;
  const eff = classifyOrder(order).effectiveStatus;
  return eff === 'cancelled' && !isStaffCancelled(order);
}

function getClosedTimestampMs(order, reservationTtlMin = 15) {
  const raw = order?.cancelledAt || order?.expiredAt || order?.updatedAt || order?.createdAt || '';
  const rawMs = Date.parse(raw);
  const validRawMs = Number.isNaN(rawMs) ? 0 : rawMs;

  if (isSystemTimeoutCancelled(order)) {
    const expMs = Date.parse(order?.paymentExpiresAt || '');
    const createdMs = Date.parse(order?.createdAt || '');
    const deadlineMs = !Number.isNaN(expMs)
      ? expMs
      : (!Number.isNaN(createdMs) ? (createdMs + Math.max(1, Number(reservationTtlMin) || 15) * 60000) : 0);
    if (deadlineMs > 0) {
      return validRawMs > 0 ? Math.min(validRawMs, deadlineMs) : deadlineMs;
    }
  }
  return validRawMs;
}

function findActiveRestrictions(restrictions = [], { userId = '', normPhone = '', secondaryIp = '', nowMs = Date.now() } = {}) {
  const activeLocks = [];
  const rawOverrides = [];

  for (const r of (restrictions || [])) {
    if (!r || r.active === false) continue;
    const expMs = r.expiresAt ? Date.parse(r.expiresAt) : null;
    if (expMs !== null && !Number.isNaN(expMs) && expMs <= nowMs) continue;

    const matchUser = r.targetType === 'user' && userId && String(r.targetValue) === userId;
    const matchPhone = r.targetType === 'phone' && normPhone && String(r.targetValue) === normPhone;
    const matchIp = r.targetType === 'ip' && secondaryIp && String(r.targetValue) === secondaryIp;
    if (!matchUser && !matchPhone && !matchIp) continue;

    if (r.action === 'allow_override') {
      rawOverrides.push(r);
    } else {
      activeLocks.push(r);
    }
  }

  const latestLockCreatedMs = activeLocks.reduce((max, r) => Math.max(max, Date.parse(r.createdAt || '') || 0), 0);
  const activeOverrides = rawOverrides.filter(r => {
    const ovCreated = Date.parse(r.createdAt || '') || 0;
    return activeLocks.length === 0 || ovCreated >= latestLockCreatedMs;
  });

  // Prefer permanent lock or longest-lasting lock for messaging
  activeLocks.sort((a, b) => {
    if (!a.expiresAt && b.expiresAt) return -1;
    if (a.expiresAt && !b.expiresAt) return 1;
    return (Date.parse(b.expiresAt || '') || 0) - (Date.parse(a.expiresAt || '') || 0);
  });

  return {
    activeLocks,
    activeOverrides,
    hasOverride: activeLocks.length === 0 && activeOverrides.length > 0
  };
}

/**
 * Shared identity risk & restriction calculator used across checkout guard, switch-method, and UI policy endpoints.
 */
function _computeIdentityRiskState({
  req = null,
  user = null,
  customerPhone = '',
  orders = [],
  restrictions = [],
  nowMs = Date.now()
} = {}) {
  const cfg = getCheckoutGuardConfig();
  const userId = user && user.id ? String(user.id).trim() : '';
  const normPhone = normalizePhone(customerPhone || (user && user.phone) || '');
  const secondaryIp = resolveClientIpForGuard(req);
  const list = Array.isArray(orders) ? orders : [];

  const matchesPrimary = (o) => {
    const oUserId = String(o.userId || o.user || '').trim();
    if (userId) {
      // Logged-in account: strictly match orders belonging to this account ONLY.
      // Never inherit unowned guest orders or other users' orders by typed shipping phone.
      return Boolean(oUserId && oUserId === userId);
    }
    if (oUserId) return false;
    const oPhone = normalizePhone(o.customerPhone);
    return Boolean(normPhone && oPhone && oPhone === normPhone);
  };
  const matchesSecondaryIp = (o) => Boolean(secondaryIp && o.clientIp && o.clientIp === secondaryIp);

  const { activeLocks, activeOverrides, hasOverride } = findActiveRestrictions(restrictions, {
    userId,
    normPhone,
    secondaryIp,
    nowMs
  });

  const since24hMs = nowMs - 24 * 60 * 60 * 1000;
  const since7dMs = nowMs - 7 * 24 * 60 * 60 * 1000;

  const primaryClosed7d = list.filter(o => matchesPrimary(o) && isCustomerClosedOrder(o) && getClosedTimestampMs(o, cfg.reservationTtlMin) >= since7dMs);
  const primaryClosed24h = primaryClosed7d.filter(o => getClosedTimestampMs(o, cfg.reservationTtlMin) >= since24hMs);
  const primarySelfCancels24h = primaryClosed24h.filter(isCustomerSelfCancelledOrder);
  const ipClosed24h = secondaryIp
    ? list.filter(o => matchesSecondaryIp(o) && isCustomerClosedOrder(o) && getClosedTimestampMs(o, cfg.reservationTtlMin) >= since24hMs)
    : [];

  const latestPrimaryClosedMs = primaryClosed24h.reduce((max, o) => Math.max(max, getClosedTimestampMs(o, cfg.reservationTtlMin)), 0);
  const latestSelfCancelMs = primarySelfCancels24h.reduce((max, o) => Math.max(max, getClosedTimestampMs(o, cfg.reservationTtlMin)), 0);
  const latestIpClosedMs = ipClosed24h.reduce((max, o) => Math.max(max, getClosedTimestampMs(o, cfg.reservationTtlMin)), 0);

  let lockBlock = null;

  // A. Manual Admin Lock (highest priority, cannot be bypassed by override)
  if (activeLocks.length > 0) {
    const lock = activeLocks[0];
    const expMs = lock.expiresAt ? Date.parse(lock.expiresAt) : null;
    const retryAfterSeconds = expMs ? Math.max(1, Math.ceil((expMs - nowMs) / 1000)) : null;
    lockBlock = {
      status: 403,
      code: 'ADMIN_CHECKOUT_LOCKED',
      permanent: !lock.expiresAt,
      retryAfterSeconds,
      lockUntil: lock.expiresAt || null,
      message: lock.expiresAt
        ? `Quyền đặt hàng đang tạm khóa theo quyết định Quản trị viên (${lock.reason || 'Hành vi bất thường'}). Vui lòng thử lại sau ${formatWaitDuration(retryAfterSeconds)}.`
        : `Quyền đặt hàng của bạn đã bị Quản trị viên khóa vĩnh viễn (${lock.reason || 'Vi phạm chính sách đặt hàng'}). Vui lòng liên hệ CSKH để được hỗ trợ.`
    };
  }

  // B. Progressive 24h Auto-Lock & Multi-Account IP Auto-Lock (skipped if Admin granted allow_override)
  if (!lockBlock && !hasOverride) {
    if (primaryClosed24h.length >= cfg.autoLockL2Threshold24h) {
      const unlockMs = latestPrimaryClosedMs + cfg.autoLockL2Hours * 3600000;
      if (nowMs < unlockMs) {
        const retryAfterSeconds = Math.max(1, Math.ceil((unlockMs - nowMs) / 1000));
        lockBlock = {
          status: 429,
          code: 'PROGRESSIVE_LOCK_L2',
          lockLevel: 2,
          retryAfterSeconds,
          lockUntil: new Date(unlockMs).toISOString(),
          message: `Tài khoản/SĐT đã có ${primaryClosed24h.length} đơn hủy hoặc hết hạn trong 24 giờ qua. Hệ thống tự động tạm khóa đặt hàng ${cfg.autoLockL2Hours} giờ. Vui lòng thử lại sau ${formatWaitDuration(retryAfterSeconds)}.`
        };
      }
    } else if (primaryClosed24h.length >= cfg.autoLockL1Threshold24h) {
      const unlockMs = latestPrimaryClosedMs + cfg.autoLockL1Hours * 3600000;
      if (nowMs < unlockMs) {
        const retryAfterSeconds = Math.max(1, Math.ceil((unlockMs - nowMs) / 1000));
        lockBlock = {
          status: 429,
          code: 'PROGRESSIVE_LOCK_L1',
          lockLevel: 1,
          retryAfterSeconds,
          lockUntil: new Date(unlockMs).toISOString(),
          message: `Tài khoản/SĐT đã có ${primaryClosed24h.length} đơn hủy hoặc hết hạn trong 24 giờ qua. Hệ thống tạm khóa đặt hàng ${cfg.autoLockL1Hours} giờ. Vui lòng thử lại sau ${formatWaitDuration(retryAfterSeconds)}.`
        };
      }
    }

    if (!lockBlock && secondaryIp && ipClosed24h.length >= cfg.ipMaxClosed24h) {
      const unlockMs = latestIpClosedMs + cfg.autoLockL1Hours * 3600000;
      if (nowMs < unlockMs) {
        const retryAfterSeconds = Math.max(1, Math.ceil((unlockMs - nowMs) / 1000));
        lockBlock = {
          status: 429,
          code: 'IP_ABUSE_LOCK',
          retryAfterSeconds,
          lockUntil: new Date(unlockMs).toISOString(),
          message: `Địa chỉ mạng hiện tại có quá nhiều đơn hủy/hết hạn (${ipClosed24h.length} đơn/24h). Vui lòng thử lại sau ${formatWaitDuration(retryAfterSeconds)} hoặc liên hệ CSKH.`
        };
      }
    }
  }

  // C. Post-Cancel Cooldown & Progressive Warning Cooldown
  // Honest buyers fixing a mistake on their 1st cancel in 24h can reorder immediately; cooldown starts on 2nd cancel.
  if (!lockBlock && !hasOverride) {
    if (primarySelfCancels24h.length >= 2) {
      const cooldownMin = (primarySelfCancels24h.length >= 3 || primaryClosed24h.length >= cfg.progressiveWarn24h)
        ? cfg.postCancelCooldownMultiMin
        : cfg.postCancelCooldownMin;
      const unlockMs = latestSelfCancelMs + cooldownMin * 60000;
      if (nowMs < unlockMs) {
        const retryAfterSeconds = Math.max(1, Math.ceil((unlockMs - nowMs) / 1000));
        lockBlock = {
          status: 429,
          code: 'POST_CANCEL_COOLDOWN',
          retryAfterSeconds,
          lockUntil: new Date(unlockMs).toISOString(),
          message: `Bạn đã chủ động hủy ${primarySelfCancels24h.length} đơn trong 24 giờ qua. Để chống spam giữ kho, vui lòng đợi ${formatWaitDuration(retryAfterSeconds)} trước khi tạo đơn hàng mới (thời gian chờ ${cooldownMin} phút).`
        };
      }
    } else if (primaryClosed24h.length >= cfg.progressiveWarn24h) {
      const unlockMs = latestPrimaryClosedMs + cfg.progressiveWarnCooldownMin * 60000;
      if (nowMs < unlockMs) {
        const retryAfterSeconds = Math.max(1, Math.ceil((unlockMs - nowMs) / 1000));
        lockBlock = {
          status: 429,
          code: 'PROGRESSIVE_WARN_COOLDOWN',
          retryAfterSeconds,
          lockUntil: new Date(unlockMs).toISOString(),
          message: `Bạn đã có ${primaryClosed24h.length} đơn chưa hoàn tất trong 24 giờ. Vui lòng đợi ${formatWaitDuration(retryAfterSeconds)} trước khi đặt đơn mới.`
        };
      }
    }
  }

  // D. COD Restriction (Layer 5b)
  const codRestricted = !hasOverride && primaryClosed7d.length >= cfg.codBlockCancels7d;
  const codBlockReason = codRestricted
    ? `Tài khoản/SĐT đã có ${primaryClosed7d.length} đơn hủy hoặc hết hạn trong 7 ngày gần đây nên tạm thời không hỗ trợ COD. Vui lòng thanh toán trực tuyến qua VNPAY hoặc VietQR.`
    : '';

  // Self-cancel cap (Layer 2b)
  let selfCancelBlock = null;
  if (!hasOverride && primarySelfCancels24h.length >= cfg.maxSelfCancels24h) {
    const oldestSelfCancelMs = Math.min(...primarySelfCancels24h.map(getClosedTimestampMs).filter(Boolean));
    const retryAfterSeconds = oldestSelfCancelMs
      ? Math.max(1, Math.ceil((oldestSelfCancelMs + 24 * 3600000 - nowMs) / 1000))
      : 3600;
    selfCancelBlock = {
      status: 429,
      code: 'SELF_CANCEL_LIMIT',
      retryAfterSeconds,
      selfCancels24h: primarySelfCancels24h.length,
      maxSelfCancels24h: cfg.maxSelfCancels24h,
      message: `Bạn đã tự hủy tối đa ${cfg.maxSelfCancels24h} đơn trong 24 giờ qua. Nếu cần hủy thêm đơn, vui lòng liên hệ CSKH để được hỗ trợ.`
    };
  }

  return {
    cfg,
    userId,
    normPhone,
    secondaryIp,
    matchesPrimary,
    matchesSecondaryIp,
    activeLocks,
    activeOverrides,
    hasOverride,
    primaryClosed24h,
    primarySelfCancels24h,
    primaryClosed7d,
    ipClosed24h,
    lockBlock,
    codRestricted,
    codBlockReason,
    selfCancelBlock
  };
}

/**
 * Enforce anti-spam lock layers, pending-online stock hold cap, and burst rate limit.
 */
function evaluateCheckoutGuard({
  req,
  user = null,
  customerPhone = '',
  paymentMethod = 'cod',
  orders = [],
  restrictions = [],
  nowMs = Date.now()
}) {
  const list = Array.isArray(orders) ? orders : [];
  const state = _computeIdentityRiskState({ req, user, customerPhone, orders: list, restrictions, nowMs });
  const { cfg, matchesPrimary, matchesSecondaryIp, secondaryIp } = state;

  // A, B, C: Manual locks, progressive 24h locks, IP abuse locks, post-cancel / warning cooldowns
  if (state.lockBlock) {
    return { allowed: false, ...state.lockBlock };
  }

  // D: COD restriction for high-cancellation accounts/phones
  if (paymentMethod === 'cod' && state.codRestricted) {
    return {
      allowed: false,
      status: 403,
      code: 'COD_RESTRICTED',
      codBlocked: true,
      closedCount7d: state.primaryClosed7d.length,
      message: state.codBlockReason
    };
  }

  // E: Max pending unpaid online orders holding stock (VNPAY / VietQR) — applies IP cap to logged-in clones too
  if (paymentMethod !== 'cod') {
    const holdingOnline = list.filter(o => {
      if (!o || o.isDeleted) return false;
      if (o.paymentMethod === 'cod' || o.paymentStatus === 'paid' || o.inventoryReleased) return false;
      const eff = classifyOrder(o).effectiveStatus;
      return eff === 'awaiting_payment' || eff === 'reconciling';
    });

    const primaryPending = holdingOnline.filter(matchesPrimary);
    const ipPending = secondaryIp ? holdingOnline.filter(matchesSecondaryIp) : [];
    const exceededPrimary = primaryPending.length >= cfg.maxPendingOnline;
    const exceededIp = !exceededPrimary && ipPending.length >= (cfg.maxPendingOnline * 2);

    if (exceededPrimary || exceededIp) {
      const blockingOrders = (exceededPrimary ? primaryPending : ipPending)
        .slice(0, cfg.maxPendingOnline)
        .map(o => ({
          orderCode: o.orderCode,
          totalAmount: o.totalAmount,
          paymentMethod: o.paymentMethod,
          orderStatus: classifyOrder(o).effectiveStatus,
          paymentExpiresAt: o.paymentExpiresAt || null,
          paymentUrl: `/payment/${encodeURIComponent(o.orderCode)}`
        }));

      return {
        allowed: false,
        status: 409,
        code: 'PENDING_ONLINE_LIMIT',
        message: exceededPrimary
          ? `Bạn đang có ${blockingOrders.length} đơn thanh toán trực tuyến chưa hoàn tất (tối đa ${cfg.maxPendingOnline} đơn giữ hàng cùng lúc). Vui lòng tiếp tục thanh toán hoặc hủy đơn cũ trước khi đặt thêm.`
          : 'Mạng hiện tại đang có quá nhiều đơn chờ thanh toán chưa hoàn tất. Vui lòng hoàn tất hoặc hủy các đơn cũ trước.',
        pendingOrders: blockingOrders
      };
    }
  }

  // F: Sliding-window rate limit for new order creation (default 3 new orders / 5m primary, 6 / IP)
  const windowMs = cfg.rateLimitWindowMin * 60 * 1000;
  const windowStart = nowMs - windowMs;
  const recentOrders = list.filter(o => {
    if (!o || !o.createdAt) return false;
    const createdMs = Date.parse(o.createdAt);
    return !Number.isNaN(createdMs) && createdMs >= windowStart;
  });

  const recentPrimary = recentOrders.filter(matchesPrimary);
  const recentIp = secondaryIp ? recentOrders.filter(matchesSecondaryIp) : [];
  const exceededRatePrimary = recentPrimary.length >= cfg.rateLimitMax;
  const exceededRateIp = !exceededRatePrimary && recentIp.length >= (cfg.rateLimitMax * 2);

  if (exceededRatePrimary || exceededRateIp) {
    const matched = exceededRatePrimary ? recentPrimary : recentIp;
    const oldestMs = Math.min(...matched.map(o => Date.parse(o.createdAt) || nowMs));
    const retryAfterSeconds = Math.max(1, Math.ceil((oldestMs + windowMs - nowMs) / 1000));

    return {
      allowed: false,
      status: 429,
      code: 'CHECKOUT_RATE_LIMIT',
      retryAfterSeconds,
      message: exceededRatePrimary
        ? `Bạn đã tạo quá ${cfg.rateLimitMax} đơn mới trong ${cfg.rateLimitWindowMin} phút. Vui lòng thử lại sau ${formatWaitDuration(retryAfterSeconds)}.`
        : `Có quá nhiều yêu cầu đặt hàng từ địa chỉ mạng của bạn. Vui lòng thử lại sau ${formatWaitDuration(retryAfterSeconds)}.`
    };
  }

  return { allowed: true };
}

function evaluateCancelGuard({ req = null, user = null, order = null, orders = [], restrictions = [], nowMs = Date.now() } = {}) {
  // Never block idempotent repeat calls on an already-cancelled order
  if (!order || order.orderStatus === 'cancelled') {
    return { allowed: true };
  }

  const effectiveUser = user || (order.userId ? { id: order.userId, phone: order.customerPhone } : null);
  const state = _computeIdentityRiskState({
    req,
    user: effectiveUser,
    customerPhone: order.customerPhone,
    orders,
    restrictions,
    nowMs
  });

  if (state.selfCancelBlock) {
    return { allowed: false, ...state.selfCancelBlock };
  }
  return { allowed: true };
}

function evaluatePaymentRetryGuard({ order } = {}) {
  const cfg = getCheckoutGuardConfig();
  const attempts = Array.isArray(order?.paymentAttempts) ? order.paymentAttempts.length : 0;
  if (attempts >= cfg.maxPaymentAttemptsPerOrder) {
    return {
      allowed: false,
      status: 429,
      code: 'PAYMENT_RETRY_LIMIT',
      attemptsUsed: attempts,
      maxAttempts: cfg.maxPaymentAttemptsPerOrder,
      message: `Đơn hàng ${order?.orderCode || ''} đã tạo giao dịch VNPAY tối đa ${cfg.maxPaymentAttemptsPerOrder} lần. Vui lòng chuyển sang Chuyển khoản VietQR Techcombank hoặc liên hệ CSKH.`
    };
  }
  return { allowed: true, attemptsUsed: attempts, maxAttempts: cfg.maxPaymentAttemptsPerOrder };
}

function evaluateCodEligibility({ req = null, user = null, customerPhone = '', orders = [], restrictions = [], nowMs = Date.now() } = {}) {
  const state = _computeIdentityRiskState({ req, user, customerPhone, orders, restrictions, nowMs });
  if (state.lockBlock) {
    return { allowed: false, ...state.lockBlock };
  }
  if (state.codRestricted) {
    return {
      allowed: false,
      status: 403,
      code: 'COD_RESTRICTED',
      closedCount7d: state.primaryClosed7d.length,
      message: state.codBlockReason
    };
  }
  return { allowed: true };
}

function getCheckoutPolicyForClient({ req = null, user = null, customerPhone = '', orders = [], restrictions = [], nowMs = Date.now() } = {}) {
  const state = _computeIdentityRiskState({ req, user, customerPhone, orders, restrictions, nowMs });
  const locked = Boolean(state.lockBlock);
  const canSelfCancel = !state.selfCancelBlock;

  return {
    locked,
    lockCode: state.lockBlock ? state.lockBlock.code : '',
    lockMessage: state.lockBlock ? state.lockBlock.message : '',
    permanentLock: Boolean(state.lockBlock?.permanent),
    retryAfterSeconds: state.lockBlock?.retryAfterSeconds || 0,
    lockUntil: state.lockBlock?.lockUntil || null,
    codAllowed: !state.codRestricted,
    codBlockReason: state.codBlockReason,
    hasOverride: state.hasOverride,
    closedCount24h: state.primaryClosed24h.length,
    closedCount7d: state.primaryClosed7d.length,
    selfCancels24h: state.primarySelfCancels24h.length,
    maxSelfCancels24h: state.cfg.maxSelfCancels24h,
    canSelfCancel,
    selfCancelBlockMessage: state.selfCancelBlock ? state.selfCancelBlock.message : '',
    maxPaymentAttempts: state.cfg.maxPaymentAttemptsPerOrder
  };
}

/**
 * Build a 24h abuse & progressive lock report for Admin review & one-click Lock/Unlock actions.
 */
function getAbuseSummary24h(orders = [], restrictions = [], nowMs = Date.now()) {
  const cfg = getCheckoutGuardConfig();
  const sinceMs = nowMs - (24 * 60 * 60 * 1000);
  const since7dMs = nowMs - (7 * 24 * 60 * 60 * 1000);
  const groups = new Map();

  for (const ord of (orders || [])) {
    if (!ord) continue;
    const createdMs = Date.parse(ord.createdAt || '');
    const closedMs = getClosedTimestampMs(ord, cfg.reservationTtlMin);
    const refMs = closedMs || (!Number.isNaN(createdMs) ? createdMs : 0);
    if (!refMs || refMs < since7dMs) continue;

    const normPhone = normalizePhone(ord.customerPhone);
    const targetType = ord.userId ? 'user' : (normPhone ? 'phone' : (ord.clientIp ? 'ip' : 'unknown'));
    const targetValue = ord.userId
      ? String(ord.userId).trim()
      : (normPhone || ord.clientIp || 'unknown');
    const key = `${targetType}:${targetValue}`;

    if (!groups.has(key)) {
      groups.set(key, {
        identityKey: key,
        targetType: targetType === 'unknown' ? 'phone' : targetType,
        targetValue,
        userId: ord.userId || null,
        customerName: ord.customerName || 'Khách hàng',
        customerPhone: ord.customerPhone || '',
        customerEmail: ord.customerEmail || '',
        customerCancelledCodes: new Set(),
        staffCancelledCodes: new Set(),
        expiredCodes: new Set(),
        closedCodes24h: new Set(),
        closedCodes7d: new Set(),
        totalOrders24h: 0,
        failedPaymentAttempts: 0,
        cancelledGatewayAttempts: 0,
        ips: new Set(),
        latestAt: '',
        latestNonStaffClosedMs: 0
      });
    }

    const g = groups.get(key);
    if (ord.customerName && g.customerName === 'Khách hàng') g.customerName = ord.customerName;
    if (ord.customerPhone && !g.customerPhone) g.customerPhone = ord.customerPhone;
    if (ord.customerEmail && !g.customerEmail) g.customerEmail = ord.customerEmail;
    if (ord.clientIp) g.ips.add(ord.clientIp);

    const isIn24h = refMs >= sinceMs;
    if (isIn24h) {
      g.totalOrders24h += 1;
      const tsIso = new Date(refMs).toISOString();
      if (!g.latestAt || tsIso > g.latestAt) g.latestAt = tsIso;
    }

    const wf = classifyOrder(ord);
    const code = ord.orderCode || ord.id;
    if (wf.effectiveStatus === 'cancelled') {
      if (isStaffCancelled(ord)) {
        if (isIn24h) g.staffCancelledCodes.add(code);
      } else if (isSystemTimeoutCancelled(ord)) {
        g.closedCodes7d.add(code);
        if (isIn24h) {
          g.closedCodes24h.add(code);
          g.expiredCodes.add(code);
          g.latestNonStaffClosedMs = Math.max(g.latestNonStaffClosedMs, refMs);
        }
      } else {
        g.closedCodes7d.add(code);
        if (isIn24h) {
          g.closedCodes24h.add(code);
          g.customerCancelledCodes.add(code);
          g.latestNonStaffClosedMs = Math.max(g.latestNonStaffClosedMs, refMs);
        }
      }
    } else if (wf.effectiveStatus === 'expired') {
      g.closedCodes7d.add(code);
      if (isIn24h) {
        g.closedCodes24h.add(code);
        g.expiredCodes.add(code);
        g.latestNonStaffClosedMs = Math.max(g.latestNonStaffClosedMs, refMs);
      }
    }

    if (isIn24h && Array.isArray(ord.paymentAttempts)) {
      for (const att of ord.paymentAttempts) {
        if (!att) continue;
        if (att.status === 'cancelled') g.cancelledGatewayAttempts += 1;
        else if (att.status === 'failed') g.failedPaymentAttempts += 1;
      }
    }
  }

  // Ensure any manually locked/overridden target also shows up in the Admin management list
  for (const r of (restrictions || [])) {
    if (!r || r.active === false) continue;
    const expMs = r.expiresAt ? Date.parse(r.expiresAt) : null;
    if (expMs !== null && !Number.isNaN(expMs) && expMs <= nowMs) continue;
    const key = `${r.targetType}:${r.targetValue}`;
    if (!groups.has(key)) {
      groups.set(key, {
        identityKey: key,
        targetType: r.targetType,
        targetValue: r.targetValue,
        userId: r.targetType === 'user' ? r.targetValue : null,
        customerName: r.displayName || (r.targetType === 'ip' ? `IP ${r.targetValue}` : r.targetValue),
        customerPhone: r.targetType === 'phone' ? r.targetValue : '',
        customerEmail: '',
        customerCancelledCodes: new Set(),
        staffCancelledCodes: new Set(),
        expiredCodes: new Set(),
        closedCodes24h: new Set(),
        closedCodes7d: new Set(),
        totalOrders24h: 0,
        failedPaymentAttempts: 0,
        cancelledGatewayAttempts: 0,
        ips: r.targetType === 'ip' ? new Set([r.targetValue]) : new Set(),
        latestAt: r.createdAt || new Date(nowMs).toISOString(),
        latestNonStaffClosedMs: 0
      });
    }
  }

  const activeLocksAll = (restrictions || []).filter(r =>
    r && r.active !== false && r.action === 'lock' && (!r.expiresAt || Date.parse(r.expiresAt) > nowMs)
  );

  const alerts = [];
  for (const g of groups.values()) {
    const totalClosed24h = g.closedCodes24h.size;
    const { activeLocks, hasOverride } = findActiveRestrictions(restrictions, {
      userId: g.userId || (g.targetType === 'user' ? g.targetValue : ''),
      normPhone: normalizePhone(g.customerPhone) || (g.targetType === 'phone' ? g.targetValue : ''),
      secondaryIp: g.targetType === 'ip' ? g.targetValue : '',
      nowMs
    });

    if (totalClosed24h < cfg.progressiveWarn24h && activeLocks.length === 0 && !hasOverride) {
      continue;
    }

    let lockState = 'alert';
    let lockLabel = 'Cần theo dõi';
    let lockUntil = null;
    let manualLockId = '';

    if (activeLocks.length > 0) {
      const lock = activeLocks[0];
      lockState = 'manual_locked';
      manualLockId = lock.id;
      lockUntil = lock.expiresAt || null;
      lockLabel = lock.expiresAt ? 'Khóa thủ công (có thời hạn)' : 'Khóa thủ công vĩnh viễn';
    } else if (hasOverride) {
      lockState = 'unlocked_override';
      lockLabel = 'Đã mở khóa (Miễn trừ 24h)';
    } else if (totalClosed24h >= cfg.autoLockL2Threshold24h && g.latestNonStaffClosedMs + cfg.autoLockL2Hours * 3600000 > nowMs) {
      lockState = 'auto_locked_24h';
      lockUntil = new Date(g.latestNonStaffClosedMs + cfg.autoLockL2Hours * 3600000).toISOString();
      lockLabel = `Tự khóa ${cfg.autoLockL2Hours}h`;
    } else if (totalClosed24h >= cfg.autoLockL1Threshold24h && g.latestNonStaffClosedMs + cfg.autoLockL1Hours * 3600000 > nowMs) {
      lockState = 'auto_locked_2h';
      lockUntil = new Date(g.latestNonStaffClosedMs + cfg.autoLockL1Hours * 3600000).toISOString();
      lockLabel = `Tự khóa ${cfg.autoLockL1Hours}h`;
    } else if (totalClosed24h >= cfg.progressiveWarn24h) {
      lockState = 'cooldown_warning';
      lockLabel = 'Cảnh báo • Cooldown 15p';
    }

    const codRestricted = !hasOverride && g.closedCodes7d.size >= cfg.codBlockCancels7d;

    alerts.push({
      identityKey: g.identityKey,
      targetType: g.targetType,
      targetValue: g.targetValue,
      userId: g.userId,
      customerName: g.customerName,
      customerPhone: g.customerPhone,
      customerEmail: g.customerEmail,
      totalClosed24h,
      closedCount7d: g.closedCodes7d.size,
      customerCancelledCount: g.customerCancelledCodes.size,
      staffCancelledCount: g.staffCancelledCodes.size,
      expiredCount: g.expiredCodes.size,
      totalOrders24h: g.totalOrders24h,
      failedPaymentAttempts: g.failedPaymentAttempts,
      cancelledGatewayAttempts: g.cancelledGatewayAttempts,
      ips: Array.from(g.ips),
      orderCodes: Array.from(g.closedCodes24h),
      latestAt: g.latestAt,
      lockState,
      lockLabel,
      lockUntil,
      manualLockId,
      hasOverride,
      codRestricted
    });
  }

  alerts.sort((a, b) =>
    ((a.lockState === 'manual_locked' ? -1 : 0) - (b.lockState === 'manual_locked' ? -1 : 0)) ||
    (b.totalClosed24h - a.totalClosed24h) ||
    (b.latestAt || '').localeCompare(a.latestAt || '')
  );

  return {
    threshold: cfg.abuseCancelThreshold24h,
    warnThreshold: cfg.progressiveWarn24h,
    l1Threshold: cfg.autoLockL1Threshold24h,
    l2Threshold: cfg.autoLockL2Threshold24h,
    windowHours: 24,
    autoLocked: true,
    activeManualLocksCount: activeLocksAll.length,
    alertCount: alerts.length,
    alerts
  };
}

module.exports = {
  getCheckoutGuardConfig,
  withCheckoutLock,
  runWithIdempotency,
  evaluateCheckoutGuard,
  evaluateCancelGuard,
  evaluatePaymentRetryGuard,
  evaluateCodEligibility,
  getCheckoutPolicyForClient,
  getAbuseSummary24h
};
