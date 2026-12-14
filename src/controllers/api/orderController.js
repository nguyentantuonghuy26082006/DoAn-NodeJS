const Order = require('../../models/Order');
const OrderItem = require('../../models/OrderItem');
const dbStore = require('../../services/dbStore');
const voucherService = require('../../services/voucherService');
const paymentService = require('../../services/paymentService');
const checkoutGuardService = require('../../services/checkoutGuardService');
const { classifyOrder, validateStatusTransition, STATUS_LABELS, buildCustomerOrderDetail } = require('../../utils/orderWorkflow');
const storePolicy = require('../../utils/storePolicy');
const { resolveAndVerifyTrackedOrder } = require('../../utils/orderTrackingHelper');
const sizeCatalog = require('../../utils/sizeCatalog');
const stockAlertStore = require('../../services/stockAlertStore');
const reorderService = require('../../services/reorderService');
const { getMembershipTier, calculateMembershipCheckoutBenefits } = require('../../utils/membershipHelper');

const VN_MOBILE_REGEX = /^0[35789][0-9]{8}$/;
const BASIC_EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function normalizeVnMobile(raw) {
  let digits = String(raw ?? '').trim().replace(/[\s.\-()]/g, '');
  if (digits.startsWith('+84')) digits = '0' + digits.slice(3);
  else if (digits.startsWith('84') && digits.length >= 11) digits = '0' + digits.slice(2);
  return digits;
}

const TRACK_RATE_WINDOW_MS = 5 * 60 * 1000;
const TRACK_RATE_MAX_ATTEMPTS = 15;
const trackRateBuckets = new Map();

function checkTrackOrderRateLimit(req) {
  const now = Date.now();
  const fwd = req.headers && req.headers['x-forwarded-for'];
  const clientIp = (typeof fwd === 'string' && fwd.trim() ? fwd.split(',')[0].trim() : '') ||
    req.ip ||
    req.socket?.remoteAddress ||
    'unknown';
  const key = `track:${clientIp}`;

  if (trackRateBuckets.size > 500) {
    for (const [k, list] of trackRateBuckets.entries()) {
      const valid = list.filter(ts => now - ts < TRACK_RATE_WINDOW_MS);
      if (valid.length === 0) trackRateBuckets.delete(k);
      else trackRateBuckets.set(k, valid);
    }
  }

  const active = (trackRateBuckets.get(key) || []).filter(ts => now - ts < TRACK_RATE_WINDOW_MS);
  if (active.length >= TRACK_RATE_MAX_ATTEMPTS) {
    trackRateBuckets.set(key, active);
    const retryAfterSec = Math.max(1, Math.ceil((TRACK_RATE_WINDOW_MS - (now - active[0])) / 1000));
    return { allowed: false, retryAfterSec };
  }
  active.push(now);
  trackRateBuckets.set(key, active);
  return { allowed: true, retryAfterSec: 0 };
}

// @desc    Get orders (Admin: all orders, User: only own orders)
// @route   GET /api/orders
const getOrders = (req, res) => {
  try {
    let orders = [];
    const isStaff = ['admin', 'manager', 'support'].includes(req.user.role);
    if (isStaff) {
      orders = dbStore.getAllOrders();
    } else {
      orders = dbStore.getOrdersByUserId(req.user.id);
    }

    return res.status(200).json({
      success: true,
      data: orders
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Lỗi tải danh sách đơn hàng', error: error.message });
  }
};

// @desc    Get order details by ID
// @route   GET /api/orders/:id
const getOrderById = async (req, res) => {
  try {
    const { id } = req.params;
    if (typeof dbStore.expireStaleUnpaidOrders === 'function') {
      dbStore.expireStaleUnpaidOrders();
    }
    const order = await dbStore.ensureOrderLoaded({ orderCode: id }) || dbStore.getOrderById(id);

    if (!order) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy đơn hàng.' });
    }

    // Role check: Staff can see all, regular User can only see their own non-deleted order
    const isStaff = ['admin', 'manager', 'support'].includes(req.user.role);
    if (!isStaff && order.isDeleted) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy đơn hàng.' });
    }

    const resolvedUser = typeof dbStore.findUserByIdExact === 'function'
      ? dbStore.findUserByIdExact(req.user.id)
      : null;
    const matchIds = new Set();
    if (req.user.id) matchIds.add(String(req.user.id).trim());
    if (req.user._id) matchIds.add(String(req.user._id).trim());
    if (resolvedUser) {
      if (resolvedUser.id) matchIds.add(String(resolvedUser.id).trim());
      if (resolvedUser._id) matchIds.add(String(resolvedUser._id).trim());
    }
    const orderUserId = String(order.userId || '').trim();
    const orderUserRef = String(order.user || '').trim();
    const isOwner = Boolean(
      (orderUserId && matchIds.has(orderUserId)) ||
      (orderUserRef && matchIds.has(orderUserRef))
    );
    if (!isStaff && !isOwner) {
      return res.status(403).json({ success: false, message: 'Bạn không có quyền xem đơn hàng này.' });
    }

    if (isStaff) {
      return res.status(200).json({
        success: true,
        data: {
          ...order,
          workflow: classifyOrder(order)
        }
      });
    }

    return res.status(200).json({
      success: true,
      data: buildCustomerOrderDetail(order)
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Lỗi máy chủ', error: error.message });
  }
};

// @desc    Verify Voucher Code (Cart & Checkout)
// @route   POST /api/orders/verify-voucher
const verifyVoucher = (req, res) => {
  try {
    const { code, subtotal, email, phone, strict = false } = req.body;
    const result = voucherService.verifyVoucher({
      code,
      subtotal,
      email: email || (req.user ? req.user.email : ''),
      phone: phone || (req.user ? req.user.phone : ''),
      userId: req.user ? req.user.id : null,
      user: req.user || null,
      strict: Boolean(strict)
    });

    if (!result.valid) {
      return res.status(400).json({
        success: false,
        valid: false,
        message: result.message,
        minOrder: result.minOrder,
        minTier: result.minTier || 'none',
        requiresTier: result.requiresTier || '',
        requiresLogin: Boolean(result.requiresLogin),
        requiresSubscriber: Boolean(result.requiresSubscriber)
      });
    }

    const numSubtotal = Math.max(0, Math.round(Number(subtotal) || 0));
    const userTier = (req.user && req.user.id)
      ? getMembershipTier(req.user, dbStore.getOrdersByUserId(req.user.id))
      : null;
    const memberCalc = calculateMembershipCheckoutBenefits(userTier, numSubtotal);
    const maxVoucherAfterMember = Math.max(0, numSubtotal - memberCalc.memberDiscountAmount);
    const rawVoucherDiscount = Math.max(0, Number(result.discount) || 0);
    const effectiveDiscount = Math.min(maxVoucherAfterMember, rawVoucherDiscount);
    const fmt = (n) => new Intl.NumberFormat('vi-VN').format(n);
    const finalMessage = effectiveDiscount < rawVoucherDiscount
      ? `Áp dụng thành công mã ${result.code}: Giảm thêm ${fmt(effectiveDiscount)}₫ (đã tối ưu cùng ưu đãi ${memberCalc.tierName})!`
      : result.message;

    return res.status(200).json({
      success: true,
      valid: true,
      code: result.code,
      name: result.name,
      type: result.type,
      value: result.value,
      maxDiscount: result.maxDiscount,
      discount: effectiveDiscount,
      rawDiscount: rawVoucherDiscount,
      minOrder: result.minOrder,
      targetAudience: result.targetAudience,
      minTier: result.minTier || 'none',
      requiresTier: '',
      requiresEmail: result.requiresEmail || false,
      perUserLimit: result.perUserLimit || 0,
      userUsedCount: result.userUsedCount || 0,
      remainingUserUses: result.remainingUserUses,
      message: finalMessage
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      valid: false,
      message: 'Lỗi máy chủ khi kiểm tra mã ưu đãi',
      error: error.message
    });
  }
};

// @desc    Create new order (Checkout with idempotency, atomic lock, pending-online limit & rate limit)
// @route   POST /api/orders
const createOrder = async (req, res) => {
  try {
    const body = req.body || {};
    const {
      customerName,
      customerPhone,
      customerEmail,
      shippingAddress,
      paymentMethod = 'cod',
      vnpayBankCode = 'VNBANK',
      reservedOrderCode = '',
      idempotencyKey: bodyIdempotencyKey = '',
      items,
      note,
      voucherCode
    } = body;

    const idempotencyKey = String(req.headers['idempotency-key'] || bodyIdempotencyKey || '').trim();

    const buildExistingAction = (existingOrder) => {
      let existingPaymentAction = {
        type: existingOrder.paymentMethod,
        redirectUrl: `/order-success?orderCode=${encodeURIComponent(existingOrder.orderCode)}`
      };
      if (existingOrder.paymentMethod === 'bank_transfer' && existingOrder.paymentStatus !== 'paid') {
        existingPaymentAction = {
          type: 'vietqr',
          redirectUrl: `/payment/${encodeURIComponent(existingOrder.orderCode)}`,
          vietqr: paymentService.buildVietQRInfo(existingOrder)
        };
      } else if (existingOrder.paymentMethod === 'vnpay' && existingOrder.paymentStatus !== 'paid') {
        const pendingAttempt = Array.isArray(existingOrder.paymentAttempts)
          ? [...existingOrder.paymentAttempts].reverse().find(a => a && a.status === 'pending' && a.paymentUrl)
          : null;
        existingPaymentAction = {
          type: 'vnpay',
          redirectUrl: pendingAttempt
            ? pendingAttempt.paymentUrl
            : `/payment/${encodeURIComponent(existingOrder.orderCode)}`
        };
      }
      return existingPaymentAction;
    };

    const { result, fromInFlight } = await checkoutGuardService.runWithIdempotency(idempotencyKey, () =>
      checkoutGuardService.withCheckoutLock(async () => {
        if (idempotencyKey) {
          const existingOrder = dbStore.findOrderByIdempotencyKey(idempotencyKey);
          if (existingOrder) {
            return {
              statusCode: 200,
              body: {
                success: true,
                deduplicated: true,
                message: 'Đơn hàng đã được ghi nhận trước đó: ' + existingOrder.orderCode,
                data: existingOrder,
                paymentAction: buildExistingAction(existingOrder)
              }
            };
          }
        }

        // Release any stale expired reservations before evaluating limits and stock
        dbStore.expireStaleUnpaidOrders({ force: true });

        const allowedPaymentMethods = ['cod', 'bank_transfer', 'vnpay'];
        if (!allowedPaymentMethods.includes(paymentMethod)) {
          return { statusCode: 400, body: { success: false, message: 'Phương thức thanh toán không hợp lệ.' } };
        }
        if (paymentMethod === 'vnpay' && !paymentService.isVnpayMethodAvailable(req)) {
          return {
            statusCode: 400,
            body: {
              success: false,
              message: `Cổng thanh toán VNPAY hiện không khả dụng. Vui lòng chọn COD hoặc chuyển khoản VietQR ${paymentService.getVietQRConfig().bankName}.`
            }
          };
        }

        if (!items || !Array.isArray(items) || items.length === 0) {
          return { statusCode: 400, body: { success: false, message: 'Đơn hàng không có sản phẩm nào.' } };
        }

        const cleanCustomerName = String(customerName ?? '').trim();
        const cleanCustomerPhone = normalizeVnMobile(customerPhone);
        const cleanShippingAddress = String(shippingAddress ?? '').trim();
        const cleanCustomerEmail = String(customerEmail ?? '').trim();

        if (cleanCustomerName.length < 2) {
          return { statusCode: 400, body: { success: false, message: 'Vui lòng nhập họ và tên người nhận hợp lệ (tối thiểu 2 ký tự).' } };
        }
        if (!VN_MOBILE_REGEX.test(cleanCustomerPhone)) {
          return { statusCode: 400, body: { success: false, message: 'Số điện thoại nhận hàng không hợp lệ (cần đúng 10 số di động Việt Nam, bắt đầu bằng 03/05/07/08/09).' } };
        }
        if (cleanShippingAddress.length < 5) {
          return { statusCode: 400, body: { success: false, message: 'Vui lòng nhập địa chỉ nhận hàng chi tiết (tối thiểu 5 ký tự).' } };
        }
        if (cleanCustomerEmail && !BASIC_EMAIL_REGEX.test(cleanCustomerEmail)) {
          return { statusCode: 400, body: { success: false, message: 'Địa chỉ email người nhận không hợp lệ.' } };
        }

        const verifiedItems = [];
        const requestedQtyByKey = new Map();
        for (const item of items) {
          const prodId = item.productId || item.id;
          const product = dbStore.getProductById(prodId);
          if (!product || product.isDeleted || product.isHidden) {
            return {
              statusCode: 400,
              body: { success: false, message: `Sản phẩm "${item.productName || prodId}" không tồn tại hoặc đã ngừng kinh doanh.` }
            };
          }

          const resolvedSku = sizeCatalog.resolveProductSkuSelection(product, {
            variantId: item.variantId,
            color: item.color,
            size: item.size
          });
          if (!resolvedSku.ok) {
            return {
              statusCode: 400,
              body: {
                success: false,
                message: `Sản phẩm "${product.name}": ${resolvedSku.error}`
              }
            };
          }

          const verifiedPrice = Number(resolvedSku.price) || 0;
          const availableStock = Number(resolvedSku.stock ?? 0);

          if (!verifiedPrice || verifiedPrice <= 0) {
            return {
              statusCode: 400,
              body: { success: false, message: `Lỗi: Giá của sản phẩm "${product.name}" không hợp lệ (bằng 0 hoặc âm).` }
            };
          }

          const quantity = item.quantity;
          const stockKey = sizeCatalog.buildCartLineKey(
            product.id,
            resolvedSku.resolvedVariantId,
            resolvedSku.resolvedColor,
            resolvedSku.resolvedSize
          );
          const nextCumQty = (requestedQtyByKey.get(stockKey) || 0) + quantity;
          const variantSummary = sizeCatalog.formatVariantSummary({
            color: resolvedSku.resolvedColor,
            size: resolvedSku.resolvedSize
          });
          const variantLabel = variantSummary && variantSummary !== 'Tiêu chuẩn' ? ` (${variantSummary})` : '';

          if (availableStock <= 0) {
            return { statusCode: 400, body: { success: false, message: `Sản phẩm "${product.name}"${variantLabel} hiện đã hết hàng.` } };
          }
          if (nextCumQty > availableStock) {
            return {
              statusCode: 400,
              body: { success: false, message: `Sản phẩm "${product.name}"${variantLabel} chỉ còn ${availableStock} sản phẩm trong kho.` }
            };
          }
          requestedQtyByKey.set(stockKey, nextCumQty);

          verifiedItems.push({
            productId: product.id,
            productName: product.name,
            price: verifiedPrice,
            quantity,
            color: resolvedSku.resolvedColor || 'Tiêu chuẩn',
            size: resolvedSku.resolvedSize || '',
            variantId: resolvedSku.resolvedVariantId || '',
            image: item.image || resolvedSku.image || (product.images && product.images[0]) || ''
          });
        }

        const subtotal = verifiedItems.reduce((sum, item) => sum + (item.price * item.quantity), 0);
        const userTier = (req.user && req.user.id)
          ? getMembershipTier(req.user, dbStore.getOrdersByUserId(req.user.id))
          : null;
        const memberCalc = calculateMembershipCheckoutBenefits(userTier, subtotal);
        const shippingFee = memberCalc.shippingFee;
        const memberDiscountAmount = memberCalc.memberDiscountAmount;
        const memberDiscountPercent = memberCalc.memberDiscountPercent;
        const membershipTierLevel = (memberDiscountAmount > 0 || memberCalc.shippingFreeByTier)
          ? memberCalc.level
          : (userTier && ['silver', 'gold', 'vip'].includes(userTier.level) ? userTier.level : '');
        const membershipTierName = membershipTierLevel
          ? (userTier ? userTier.name : memberCalc.tierName)
          : '';

        let discountAmount = 0;
        let verifiedVoucherCode = '';
        if (voucherCode && String(voucherCode).trim()) {
          const emailToCheck = cleanCustomerEmail || (req.user ? req.user.email : '');
          const phoneToCheck = cleanCustomerPhone || (req.user ? normalizeVnMobile(req.user.phone) : '');
          const voucherCheck = voucherService.verifyVoucher({
            code: voucherCode,
            subtotal,
            email: emailToCheck,
            phone: phoneToCheck,
            userId: req.user ? req.user.id : null,
            user: req.user || null,
            strict: true
          });
          if (!voucherCheck.valid) {
            return { statusCode: 400, body: { success: false, message: voucherCheck.message } };
          }
          const remainingSubtotalAfterMember = Math.max(0, subtotal - memberDiscountAmount);
          discountAmount = Math.min(remainingSubtotalAfterMember, voucherCheck.discount || 0);
          verifiedVoucherCode = voucherCheck.code;
        }

        const totalAmount = Math.max(0, subtotal - memberDiscountAmount - discountAmount) + shippingFee;
        if (paymentMethod === 'bank_transfer' && totalAmount < storePolicy.VIETQR_MIN_AMOUNT) {
          return {
            statusCode: 400,
            body: {
              success: false,
              message: totalAmount === 0
                ? 'Đơn hàng có tổng thanh toán 0đ sau ưu đãi, không cần chuyển khoản VietQR. Vui lòng chọn COD để hệ thống ghi nhận đơn 0đ.'
                : `Chuyển khoản VietQR yêu cầu số tiền tối thiểu ${new Intl.NumberFormat('vi-VN').format(storePolicy.VIETQR_MIN_AMOUNT)}đ. Vui lòng chọn COD cho đơn hàng này.`
            }
          };
        }
        if (paymentMethod === 'vnpay' && totalAmount < 5000) {
          return {
            statusCode: 400,
            body: {
              success: false,
              message: 'Thanh toán trực tuyến qua VNPAY yêu cầu giá trị đơn hàng tối thiểu 5.000đ. Vui lòng chọn COD cho đơn hàng này.'
            }
          };
        }

        const allowedVnpayBanks = new Set([
          'VNBANK',
          'VNPAYQR',
          ...paymentService.SUPPORTED_ATM_BANKS.map(b => b.code)
        ]);
        const rawNormalizedBank = paymentService.normalizeVnpayBankCode(vnpayBankCode || 'VNBANK');
        const normalizedVnpayBank = paymentMethod === 'vnpay'
          ? (allowedVnpayBanks.has(rawNormalizedBank) ? rawNormalizedBank : 'VNBANK')
          : '';
        if (paymentMethod === 'vnpay' && normalizedVnpayBank === 'VNPAYQR' && !paymentService.isVnpayQrEnabled(req)) {
          return {
            statusCode: 400,
            body: {
              success: false,
              message: `Kênh VNPAY-QR chưa được kích hoạt trên mã Merchant Sandbox hiện tại. Vui lòng chọn Thẻ ATM nội địa (VNPAY) hoặc Chuyển khoản VietQR ${paymentService.getVietQRConfig().bankName}.`
            }
          };
        }

        // Evaluate all anti-spam layers, pending-online cap & sliding-window rate limit BEFORE creating order
        const guard = checkoutGuardService.evaluateCheckoutGuard({
          req,
          user: req.user || null,
          customerPhone: cleanCustomerPhone,
          paymentMethod,
          orders: dbStore.data.orders || [],
          restrictions: dbStore.getCheckoutRestrictions()
        });
        if (!guard.allowed) {
          const guardHeaders = guard.retryAfterSeconds ? { 'Retry-After': String(guard.retryAfterSeconds) } : {};
          return {
            statusCode: guard.status,
            headers: guardHeaders,
            body: {
              success: false,
              code: guard.code,
              message: guard.message,
              ...(guard.pendingOrders ? { pendingOrders: guard.pendingOrders } : {}),
              ...(guard.retryAfterSeconds ? { retryAfterSeconds: guard.retryAfterSeconds } : {}),
              ...(guard.lockUntil ? { lockUntil: guard.lockUntil } : {}),
              ...(guard.permanent ? { permanent: true } : {}),
              ...(guard.codBlocked ? { codBlocked: true } : {})
            }
          };
        }

        const paymentSubMethod = paymentMethod === 'bank_transfer'
          ? 'vietqr'
          : (paymentMethod === 'vnpay' ? (normalizedVnpayBank === 'VNPAYQR' ? 'vnpay_qr' : 'atm_card') : paymentMethod);
        const paymentGateway = paymentMethod === 'bank_transfer'
          ? 'vietqr_tcb'
          : (paymentMethod === 'vnpay' ? 'vnpay' : paymentMethod);

        const newOrder = dbStore.createOrder({
          userId: req.user ? req.user.id : null,
          customerName: cleanCustomerName,
          customerPhone: cleanCustomerPhone,
          customerEmail: cleanCustomerEmail || (req.user ? req.user.email : ''),
          shippingAddress: cleanShippingAddress,
          paymentMethod,
          paymentSubMethod,
          paymentGateway,
          paymentBankCode: paymentMethod === 'bank_transfer' ? 'TCB' : normalizedVnpayBank,
          reservedOrderCode,
          idempotencyKey,
          clientIp: paymentService.getClientIp(req),
          items: verifiedItems,
          subtotal,
          shippingFee,
          discountAmount,
          voucherCode: verifiedVoucherCode,
          membershipTierLevel,
          membershipTierName,
          memberDiscountPercent,
          memberDiscountAmount,
          totalAmount,
          note: note || ''
        });

        if (verifiedVoucherCode) {
          voucherService.markVoucherAsUsed(
            verifiedVoucherCode,
            (req.user && req.user.email) || cleanCustomerEmail || '',
            newOrder.orderCode
          );
        }

        if (req.user && req.user.id) {
          dbStore.clearUserCart(req.user.id);
          const profilePatch = {};
          const existingPhone = normalizeVnMobile(req.user.phone || '');
          const existingAddress = String(req.user.address || '').trim();
          if (!VN_MOBILE_REGEX.test(existingPhone)) {
            profilePatch.phone = cleanCustomerPhone;
          }
          if (existingAddress.length < 5) {
            profilePatch.address = cleanShippingAddress;
          }
          if (Object.keys(profilePatch).length > 0) {
            dbStore.updateUser(req.user.id, profilePatch);
          }
        }

        let paymentAction = {
          type: paymentMethod,
          redirectUrl: `/order-success?orderCode=${encodeURIComponent(newOrder.orderCode)}`
        };

        if (paymentMethod === 'bank_transfer') {
          paymentAction = {
            type: 'vietqr',
            redirectUrl: `/payment/${encodeURIComponent(newOrder.orderCode)}`,
            vietqr: paymentService.buildVietQRInfo(newOrder)
          };
        } else if (paymentMethod === 'vnpay') {
          const vnp = paymentService.createVnpayPaymentUrl({
            order: newOrder,
            req,
            bankCode: normalizedVnpayBank
          });
          dbStore.recordPaymentAttempt(newOrder.id, {
            txnRef: vnp.txnRef,
            bankCode: normalizedVnpayBank,
            subMethod: paymentSubMethod,
            amount: totalAmount,
            vnpCreateDate: vnp.vnpCreateDate,
            vnpExpireDate: vnp.vnpExpireDate,
            paymentUrl: vnp.paymentUrl
          });
          paymentAction = {
            type: 'vnpay',
            txnRef: vnp.txnRef,
            redirectUrl: vnp.paymentUrl
          };
        }

        return {
          statusCode: 201,
          body: {
            success: true,
            message: 'Đặt hàng thành công! Mã đơn: ' + newOrder.orderCode,
            data: newOrder,
            paymentAction
          }
        };
      })
    );

    if (result.headers) {
      Object.entries(result.headers).forEach(([k, v]) => res.setHeader(k, v));
    }

    if (fromInFlight && result.statusCode === 201 && result.body?.data) {
      return res.status(200).json({
        ...result.body,
        deduplicated: true,
        message: 'Đơn hàng đã được ghi nhận trước đó: ' + result.body.data.orderCode
      });
    }

    return res.status(result.statusCode).json(result.body);
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Lỗi khi tạo đơn hàng', error: error.message });
  }
};

// @desc    Confirm an order (Business Logic API)
// @route   PATCH /api/orders/:id/confirm
const confirmOrder = (req, res) => {
  try {
    const { id } = req.params;
    const order = dbStore.getOrderById(id);

    if (!order) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy đơn hàng.' });
    }

    const transition = validateStatusTransition(order, 'confirmed');
    if (!transition.allowed) {
      return res.status(400).json({
        success: false,
        code: transition.code,
        currentStatus: transition.currentStatus,
        allowedNext: transition.allowedNext,
        message: transition.message
      });
    }

    const updated = dbStore.updateOrderStatus(id, 'confirmed', {
      actor: `staff:${req.user.id}`,
      actorName: req.user.name
    });
    if (!updated || updated.blockedUnpaid || updated.blockedLocked || updated.blockedTransition) {
      return res.status(400).json({
        success: false,
        ...(updated?.code ? { code: updated.code } : (updated?.blockedLocked ? { code: 'ORDER_STATUS_LOCKED' } : {})),
        ...(updated?.currentStatus ? { currentStatus: updated.currentStatus } : {}),
        ...(updated?.allowedNext ? { allowedNext: updated.allowedNext } : {}),
        message: updated?.message || 'Đơn thanh toán trực tuyến chưa xác nhận nhận tiền.'
      });
    }

    return res.status(200).json({
      success: true,
      message: 'Đã xác nhận đơn hàng thành công!',
      data: updated
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Lỗi máy chủ', error: error.message });
  }
};

// @desc    Cancel an order (Business Logic API)
// @route   PATCH /api/orders/:id/cancel
const cancelOrder = async (req, res) => {
  try {
    const { id } = req.params;
    const isStaff = ['admin', 'manager', 'support'].includes(req.user.role);
    if (!isStaff) {
      const targetOrder = dbStore.getOrderById(id);
      if (targetOrder && targetOrder.orderStatus !== 'cancelled') {
        const cancelGuard = checkoutGuardService.evaluateCancelGuard({
          req,
          user: req.user,
          order: targetOrder,
          orders: dbStore.data.orders || [],
          restrictions: dbStore.getCheckoutRestrictions()
        });
        if (!cancelGuard.allowed) {
          if (cancelGuard.retryAfterSeconds) {
            res.setHeader('Retry-After', String(cancelGuard.retryAfterSeconds));
          }
          return res.status(cancelGuard.status || 429).json({
            success: false,
            code: cancelGuard.code,
            message: cancelGuard.message,
            retryAfterSeconds: cancelGuard.retryAfterSeconds
          });
        }
      }
    }
    const result = dbStore.cancelOrder(id, {
      userId: isStaff ? null : req.user.id,
      isStaff,
      actor: `${isStaff ? 'staff' : 'user'}:${req.user.id}`,
      actorName: req.user.name || '',
      reason: req.body?.reason || ''
    });

    if (!result.success) {
      return res.status(result.statusCode || 400).json(result);
    }

    await stockAlertStore.flushPendingNotifications(8000).catch(() => ({ sentCount: 0, failedCount: 0 }));

    return res.status(200).json({
      success: true,
      alreadyCancelled: Boolean(result.alreadyCancelled),
      message: result.alreadyCancelled ? 'Đơn hàng này đã được hủy trước đó.' : 'Hủy đơn hàng thành công!',
      data: result.order
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Lỗi khi hủy đơn hàng', error: error.message });
  }
};

// @desc    Update order status (Admin only)
// @route   PATCH /api/orders/:id/status
const updateOrderStatus = async (req, res) => {
  try {
    const { id } = req.params;
    const status = req.body?.status || req.body?.orderStatus;

    const validStatuses = ['pending', 'confirmed', 'shipping', 'completed', 'cancelled'];
    if (!validStatuses.includes(status)) {
      return res.status(400).json({
        success: false,
        message: `Trạng thái không hợp lệ. Phải là một trong các giá trị: ${validStatuses.join(', ')}`
      });
    }

    const order = dbStore.getOrderById(id);
    if (!order) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy đơn hàng để cập nhật.' });
    }

    const transition = validateStatusTransition(order, status);
    if (!transition.allowed) {
      return res.status(400).json({
        success: false,
        code: transition.code,
        currentStatus: transition.currentStatus,
        allowedNext: transition.allowedNext,
        message: transition.message
      });
    }

    const updated = dbStore.updateOrderStatus(id, status, {
      actor: `staff:${req.user.id}`,
      actorName: req.user.name || '',
      reason: req.body?.reason || ''
    });
    if (!updated || updated.blockedUnpaid || updated.blockedLocked || updated.blockedTransition) {
      return res.status(400).json({
        success: false,
        ...(updated?.code ? { code: updated.code } : (updated?.blockedLocked ? { code: 'ORDER_STATUS_LOCKED' } : {})),
        ...(updated?.currentStatus ? { currentStatus: updated.currentStatus } : {}),
        ...(updated?.allowedNext ? { allowedNext: updated.allowedNext } : {}),
        message: updated?.message || 'Không thể cập nhật trạng thái đơn hàng này.'
      });
    }

    if (status === 'cancelled') {
      await stockAlertStore.flushPendingNotifications(8000).catch(() => ({ sentCount: 0, failedCount: 0 }));
    }

    return res.status(200).json({
      success: true,
      message: `Đã cập nhật trạng thái đơn hàng sang: ${status}`,
      data: updated
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Lỗi khi cập nhật trạng thái đơn', error: error.message });
  }
};

// @desc    Track order with ownership verification & masked PII (Public + Authenticated Owner)
// @route   ALL /api/orders/track
const trackOrder = (req, res) => {
  try {
    const rate = checkTrackOrderRateLimit(req);
    if (!rate.allowed) {
      return res.status(429).json({
        success: false,
        message: `Bạn đã tra cứu quá nhiều lần. Vui lòng thử lại sau ${rate.retryAfterSec} giây.`
      });
    }

    const orderCode = String(
      req.body?.orderCode || req.body?.code || req.query?.orderCode || req.query?.code || req.body?.query || req.query?.query || ''
    ).trim();
    const phone = String(
      req.body?.phone || req.query?.phone || ''
    ).trim();

    const verification = resolveAndVerifyTrackedOrder({
      orderCode,
      phone,
      user: req.user || null
    });

    if (!verification.ok) {
      return res.status(verification.statusCode || 400).json({
        success: false,
        reason: verification.reason || 'verification_failed',
        message: verification.message
      });
    }

    return res.status(200).json({
      success: true,
      type: 'single',
      data: verification.order
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Lỗi máy chủ khi tra cứu đơn hàng',
      error: error.message
    });
  }
};

// @desc    Delete single order or move to trash (Admin only)
// @route   DELETE /api/orders/:id
const deleteOrder = (req, res) => {
  try {
    const { id } = req.params;
    const isPermanent = req.query?.permanent === 'true' || req.body?.permanent === true;

    if (isPermanent) {
      const deleted = dbStore.deleteOrder(id);
      if (!deleted) {
        return res.status(404).json({ success: false, message: 'Không tìm thấy đơn hàng để xóa vĩnh viễn.' });
      }
      return res.status(200).json({
        success: true,
        message: `Đã xóa vĩnh viễn đơn hàng ${deleted.orderCode || id} khỏi cơ sở dữ liệu!`,
        data: deleted
      });
    }

    // Move to Trash (Soft Delete with business validation)
    const result = dbStore.moveToTrash(id);
    if (!result.success) {
      return res.status(400).json({
        success: false,
        message: result.message
      });
    }

    return res.status(200).json({
      success: true,
      message: result.message,
      data: result.order
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Lỗi máy chủ khi xóa đơn hàng',
      error: error.message
    });
  }
};

// @desc    Restore order from trash (Admin only)
// @route   PATCH /api/orders/:id/restore
const restoreOrder = (req, res) => {
  try {
    const { id } = req.params;
    const result = dbStore.restoreOrder(id);

    if (!result.success) {
      return res.status(400).json({
        success: false,
        message: result.message
      });
    }

    return res.status(200).json({
      success: true,
      message: result.message,
      data: result.order
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Lỗi máy chủ khi khôi phục đơn hàng',
      error: error.message
    });
  }
};

// @desc    Bulk delete orders (Trash or Permanent) (Admin only)
// @route   POST /api/orders/bulk-delete
const bulkDeleteOrders = (req, res) => {
  try {
    const { ids, permanent } = req.body || {};
    if (!ids || !Array.isArray(ids) || ids.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'Vui lòng cung cấp danh sách ID đơn hàng cần xóa (ids: []).'
      });
    }

    if (permanent === true || req.query?.permanent === 'true') {
      const deleted = dbStore.deleteOrders(ids);
      return res.status(200).json({
        success: true,
        message: `Đã xóa vĩnh viễn ${deleted.length} đơn hàng khỏi cơ sở dữ liệu!`,
        count: deleted.length,
        data: deleted
      });
    }

    const result = dbStore.moveToTrashMultiple(ids);
    if (!result.success) {
      return res.status(400).json({
        success: false,
        message: result.message
      });
    }

    return res.status(200).json({
      success: true,
      message: result.message,
      count: result.count,
      data: result.data
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Lỗi máy chủ khi xử lý xóa nhiều đơn hàng',
      error: error.message
    });
  }
};

// @desc    Bulk restore orders from trash (Admin only)
// @route   POST /api/orders/bulk-restore
const bulkRestoreOrders = (req, res) => {
  try {
    const { ids } = req.body || {};
    if (!ids || !Array.isArray(ids) || ids.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'Vui lòng cung cấp danh sách ID đơn hàng cần khôi phục (ids: []).'
      });
    }

    const restored = dbStore.restoreOrders(ids);
    return res.status(200).json({
      success: true,
      message: `Đã khôi phục thành công ${restored.length} đơn hàng về danh sách hoạt động!`,
      count: restored.length,
      data: restored
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Lỗi máy chủ khi khôi phục nhiều đơn hàng',
      error: error.message
    });
  }
};

// @desc    Empty Trash (Permanently purge all orders in trash) (Admin only)
// @route   DELETE /api/orders/trash/empty
const emptyTrash = (req, res) => {
  try {
    const purged = dbStore.emptyTrash();
    return res.status(200).json({
      success: true,
      message: `Đã dọn sạch thùng rác (xóa vĩnh viễn ${purged.length} đơn hàng)!`,
      count: purged.length,
      data: purged
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Lỗi máy chủ khi dọn sạch thùng rác',
      error: error.message
    });
  }
};

// @desc    Get orders in trash (Admin only)
// @route   GET /api/orders/trash
const getTrashOrders = (req, res) => {
  try {
    const trash = dbStore.getTrashOrders();
    return res.status(200).json({
      success: true,
      count: trash.length,
      data: trash
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Lỗi máy chủ khi tải thùng rác',
      error: error.message
    });
  }
};

// @desc    Bulk update orders status (Admin only)
// @route   POST /api/orders/bulk-status
const bulkUpdateStatus = async (req, res) => {
  try {
    const { ids, status } = req.body || {};
    const validStatuses = ['pending', 'confirmed', 'shipping', 'completed', 'cancelled'];

    if (!validStatuses.includes(status)) {
      return res.status(400).json({
        success: false,
        message: `Trạng thái không hợp lệ. Cho phép: ${validStatuses.join(', ')}`
      });
    }

    if (!ids || !Array.isArray(ids) || ids.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'Vui lòng cung cấp danh sách ID đơn hàng cần cập nhật (ids: []).'
      });
    }

    const updated = [];
    const skipped = [];
    const targetLabel = STATUS_LABELS[status] || status;
    for (const id of ids) {
      const existing = dbStore.getOrderById(id);
      if (!existing) {
        skipped.push({ id: String(id), orderCode: '', code: 'ORDER_NOT_FOUND', reason: 'Không tìm thấy đơn hàng' });
        continue;
      }
      const transition = validateStatusTransition(existing, status);
      if (!transition.allowed) {
        skipped.push({
          id: existing.id,
          orderCode: existing.orderCode,
          currentStatus: transition.currentStatus,
          code: transition.code,
          allowedNext: transition.allowedNext,
          reason: transition.message
        });
        continue;
      }
      const u = dbStore.updateOrderStatus(id, status, {
        actor: `staff:${req.user.id}`,
        actorName: req.user.name || '',
        reason: req.body?.reason || ''
      });
      if (!u || u.blockedUnpaid || u.blockedLocked || u.blockedTransition) {
        skipped.push({
          id: existing.id,
          orderCode: existing.orderCode,
          currentStatus: u?.currentStatus || transition.currentStatus,
          code: u?.code || 'INVALID_STATUS_TRANSITION',
          allowedNext: u?.allowedNext || transition.allowedNext,
          reason: u?.message || 'Không thể cập nhật trạng thái đơn hàng này.'
        });
        continue;
      }
      updated.push(u);
    }

    if (updated.length === 0 && skipped.length > 0) {
      return res.status(400).json({
        success: false,
        code: skipped[0]?.code || 'INVALID_STATUS_TRANSITION',
        count: 0,
        skipped,
        data: [],
        message: skipped.length === 1
          ? skipped[0].reason
          : `Không có đơn hàng nào đủ điều kiện chuyển sang "${targetLabel}" (bỏ qua ${skipped.length} đơn sai bước chuyển hoặc đã khóa).`
      });
    }

    const summaryMsg = `Đã cập nhật trạng thái ${updated.length} đơn hàng sang "${targetLabel}" thành công!` +
      (skipped.length ? ` (Bỏ qua ${skipped.length} đơn chưa đủ điều kiện hoặc sai bước chuyển)` : '');

    if (status === 'cancelled' && updated.length > 0) {
      await stockAlertStore.flushPendingNotifications(8000).catch(() => ({ sentCount: 0, failedCount: 0 }));
    }

    return res.status(200).json({
      success: true,
      message: summaryMsg,
      count: updated.length,
      skipped,
      data: updated
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Lỗi máy chủ khi cập nhật nhiều đơn hàng',
      error: error.message
    });
  }
};

// @desc    24h Cancel/Expiry/Payment Failure Abuse Alerts Summary for Admin Review
// @route   GET /api/orders/abuse-alerts
const getAbuseAlerts = (req, res) => {
  try {
    dbStore.expireStaleUnpaidOrders({ force: true });
    const orders = dbStore.getAllOrders(true);
    const restrictions = dbStore.getCheckoutRestrictions();
    const summary = checkoutGuardService.getAbuseSummary24h(orders, restrictions);
    return res.status(200).json({
      success: true,
      data: summary
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Lỗi tải cảnh báo bất thường đơn hàng',
      error: error.message
    });
  }
};

// @desc    Get live checkout risk policy, lock status, COD eligibility & safety challenge for current user/phone/IP
// @route   GET /api/orders/checkout-policy
const getCheckoutPolicy = (req, res) => {
  try {
    dbStore.expireStaleUnpaidOrders({ force: true });
    const phone = String(req.query?.phone || (req.user ? req.user.phone : '') || '').trim();
    const policy = checkoutGuardService.getCheckoutPolicyForClient({
      req,
      user: req.user || null,
      customerPhone: phone,
      orders: dbStore.data.orders || [],
      restrictions: dbStore.getCheckoutRestrictions()
    });
    return res.status(200).json({
      success: true,
      data: policy
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Lỗi kiểm tra chính sách đặt hàng',
      error: error.message
    });
  }
};

// @desc    List checkout locks & admin overrides
// @route   GET /api/orders/restrictions
const getCheckoutRestrictions = (req, res) => {
  try {
    const list = dbStore.getCheckoutRestrictions({ activeOnly: req.query?.activeOnly === 'true' });
    return res.status(200).json({
      success: true,
      data: list
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Lỗi tải danh sách khóa đặt hàng',
      error: error.message
    });
  }
};

// @desc    Manually lock a user/phone/IP from placing orders
// @route   POST /api/orders/restrictions/lock
const lockCheckoutTarget = (req, res) => {
  try {
    const {
      targetType,
      targetValue,
      displayName = '',
      mode = '24h',
      durationHours = null,
      reason = ''
    } = req.body || {};

    const cleanType = String(targetType || '').trim().toLowerCase();
    const cleanValue = String(targetValue || '').trim();
    if (!['user', 'phone', 'ip'].includes(cleanType) || !cleanValue) {
      return res.status(400).json({
        success: false,
        message: 'Vui lòng cung cấp targetType (user | phone | ip) và targetValue hợp lệ.'
      });
    }
    if (cleanType === 'user' && req.user && cleanValue === String(req.user.id)) {
      return res.status(400).json({
        success: false,
        message: 'Không thể tự khóa đặt hàng tài khoản quản trị đang đăng nhập.'
      });
    }

    const record = dbStore.addCheckoutRestriction({
      action: 'lock',
      targetType: cleanType,
      targetValue: cleanValue,
      displayName,
      mode: ['2h', '24h', 'permanent'].includes(mode) ? mode : '24h',
      durationHours,
      reason,
      createdBy: req.user ? `staff:${req.user.id}` : 'staff',
      createdByName: req.user ? req.user.name : 'Quản trị viên'
    });

    return res.status(201).json({
      success: true,
      message: `Đã khóa quyền đặt hàng (${record.mode === 'permanent' ? 'vĩnh viễn' : record.mode}) cho ${cleanType}:${record.targetValue}.`,
      data: record
    });
  } catch (error) {
    return res.status(400).json({
      success: false,
      message: error.message || 'Không thể khóa đối tượng đặt hàng'
    });
  }
};

// @desc    Unlock a user/phone/IP and optionally grant 24h override for automatic progressive locks
// @route   POST /api/orders/restrictions/unlock
const unlockCheckoutTarget = (req, res) => {
  try {
    const {
      restrictionId = '',
      targetType = '',
      targetValue = '',
      grantOverride = true,
      overrideHours = 24,
      reason = ''
    } = req.body || {};

    if (!restrictionId && (!targetType || !targetValue)) {
      return res.status(400).json({
        success: false,
        message: 'Vui lòng cung cấp restrictionId hoặc cặp targetType + targetValue để mở khóa.'
      });
    }

    const result = dbStore.unlockCheckoutTarget({
      restrictionId,
      targetType,
      targetValue,
      unlockedBy: req.user ? `staff:${req.user.id}` : 'staff',
      unlockedByName: req.user ? req.user.name : 'Quản trị viên',
      grantOverride: grantOverride !== false,
      overrideHours,
      reason
    });

    return res.status(200).json({
      success: true,
      message: 'Đã mở khóa đặt hàng thành công!',
      data: result
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Lỗi mở khóa đặt hàng',
      error: error.message
    });
  }
};

// @desc    Reorder items from a completed order into user's cart with live stock/price check
// @route   POST /api/orders/:id/reorder
const reorderOrder = (req, res) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  try {
    const result = reorderService.reorderFromOrder({
      orderId: req.params.id,
      user: req.user || null
    });

    if (!result.ok) {
      return res.status(result.statusCode || 400).json({
        success: false,
        code: result.code || 'REORDER_FAILED',
        message: result.message
      });
    }

    return res.status(result.statusCode || 200).json({
      success: true,
      message: result.message,
      data: result.data
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Lỗi máy chủ khi xử lý mua lại đơn hàng.',
      error: error.message
    });
  }
};

module.exports = {
  getOrders,
  getOrderById,
  verifyVoucher,
  createOrder,
  confirmOrder,
  cancelOrder,   
  updateOrderStatus,
  trackOrder,
  deleteOrder,
  restoreOrder,
  bulkDeleteOrders,
  bulkRestoreOrders,
  emptyTrash,
  getTrashOrders,
  bulkUpdateStatus,
  getAbuseAlerts,
  getCheckoutPolicy,
  getCheckoutRestrictions,
  lockCheckoutTarget,
  unlockCheckoutTarget,
  reorderOrder
};
