const dbStore = require('../../services/dbStore');
const paymentService = require('../../services/paymentService');
const checkoutGuardService = require('../../services/checkoutGuardService');
const emailService = require('../../services/emailService');
const storePolicy = require('../../utils/storePolicy');
const notificationStore = require('../../services/notificationStore');

async function resolveExpiredOrderOnAccess(order, req) {
  if (!order) return { expired: false, reconciling: false, order: null };
  if (order.paymentStatus === 'paid') return { expired: false, reconciling: false, order };
  if (order.orderStatus === 'expired') return { expired: true, reconciling: false, order };
  if (order.orderStatus === 'cancelled') return { expired: false, cancelled: true, order };
  if (order.orderStatus === 'reconciling') return { expired: false, reconciling: true, order };

  if (!paymentService.isOrderPaymentExpired(order)) {
    return { expired: false, reconciling: false, order };
  }

  const cfg = paymentService.getVnpayConfig(req);
  const attempts = Array.isArray(order.paymentAttempts) ? order.paymentAttempts : [];
  const latestPending = [...attempts].reverse().find(a => a && a.status === 'pending');

  if (cfg.isLiveVnpay && order.paymentMethod === 'vnpay' && latestPending) {
    const q = await paymentService.queryVnpayTransaction({ order, attempt: latestPending, req });
    if (q.supported && q.isPaid) {
      dbStore.updatePaymentAttempt(order.id, latestPending.txnRef, {
        status: 'late_paid',
        responseCode: q.responseCode || '00',
        transactionStatus: q.transactionStatus || '00',
        transactionNo: q.transactionNo || '',
        bankCode: q.bankCode || latestPending.bankCode || '',
        payDate: q.payDate || ''
      });
      const recRes = dbStore.expireOrder(order.id, {
        uncertainPayment: true,
        reason: `Đơn hết hạn 15 phút nhưng tra cứu VNPAY ghi nhận đã trừ tiền (GD: ${q.transactionNo || 'N/A'}). Đưa vào Chờ đối soát.`
      });
      if (recRes.order) {
        dbStore.updateOrderPayment(recRes.order.id, {
          paymentTransactionNo: q.transactionNo || '',
          paymentBankCode: q.bankCode || latestPending.bankCode || ''
        });
      }
      return { expired: false, reconciling: true, order: dbStore.getOrderById(order.id) || recRes.order };
    }

    if (q.supported && (q.isFailed || q.isNotFound)) {
      dbStore.updatePaymentAttempt(order.id, latestPending.txnRef, {
        status: 'failed',
        responseCode: q.responseCode || '',
        transactionStatus: q.transactionStatus || '',
        transactionNo: q.transactionNo || ''
      });
      const expRes = dbStore.expireOrder(order.id, {
        reason: 'Hết thời gian chờ thanh toán (15 phút) và giao dịch trước đó không thành công.'
      });
      return { expired: true, reconciling: false, order: expRes.order || dbStore.getOrderById(order.id) };
    }

    // Uncertain outcome (e.g., pending / querydr 99 / timeout): hold in Chờ đối soát, do NOT double-release stock
    const recRes = dbStore.expireOrder(order.id, {
      uncertainPayment: true,
      reason: 'Hết hạn 15 phút nhưng giao dịch VNPAY trước đó chưa rõ kết quả. Đưa vào Chờ đối soát.'
    });
    return { expired: false, reconciling: true, order: recRes.order || dbStore.getOrderById(order.id) };
  }

  const expRes = dbStore.expireOrder(order.id, {
    reason: 'Hết thời gian giữ đơn (15 phút) mà chưa nhận được thanh toán.'
  });
  return { expired: true, reconciling: false, order: expRes.order || dbStore.getOrderById(order.id) };
}

function expireUnpaidOrderAndRespond({ res, order }) {
  const expiredMsg = paymentService.getVnpayResponseMessage('11');
  const expRes = dbStore.expireOrder(order.id, { reason: `${expiredMsg} (Mã lỗi 11)` });
  const target = expRes?.order || order;
  if (target && target.orderStatus === 'reconciling') {
    return res.status(409).json({
      success: false,
      reconciling: true,
      code: '11',
      message: 'Đơn hàng hết hạn nhưng cần đối soát giao dịch trước đó. Quản trị viên sẽ kiểm tra và phản hồi.',
      redirectUrl: `/payment/${encodeURIComponent(order.orderCode)}`
    });
  }
  return res.status(400).json({
    success: false,
    expired: true,
    code: '11',
    message: `${expiredMsg} Đơn hàng đã chuyển Hết hạn thanh toán và hoàn tồn kho.`,
    redirectUrl: `/payment/${encodeURIComponent(order.orderCode)}?status=failed&code=11&message=${encodeURIComponent(expiredMsg)}`
  });
}

const allowedVnpayBanks = new Set([
  'VNBANK',
  'VNPAYQR',
  ...paymentService.SUPPORTED_ATM_BANKS.map(b => b.code)
]);

function normalizeAllowedVnpayBank(bankCode = 'VNBANK') {
  const norm = paymentService.normalizeVnpayBankCode(bankCode || 'VNBANK') || 'VNBANK';
  return allowedVnpayBanks.has(norm) ? norm : 'VNBANK';
}

// @desc    Create VNPAY / Domestic ATM Payment URL for an existing unpaid order
// @route   POST /api/payment/vnpay/create-url
const createVnpayPayment = async (req, res) => {
  try {
    const cfg = paymentService.getVnpayConfig(req);
    if (!paymentService.isVnpayMethodAvailable(req)) {
      return res.status(400).json({ success: false, message: 'Cổng thanh toán VNPAY hiện không khả dụng.' });
    }

    const { orderCode, orderId, bankCode = 'VNBANK' } = req.body || {};
    const lookupKey = orderCode || orderId;
    if (!lookupKey) {
      return res.status(400).json({ success: false, message: 'Vui lòng cung cấp mã đơn hàng.' });
    }

    let order = await dbStore.ensureOrderLoaded({ orderCode: lookupKey });
    if (!order) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy đơn hàng.' });
    }
    if (order.orderStatus === 'cancelled') {
      return res.status(400).json({ success: false, message: 'Đơn hàng đã bị hủy, không thể thanh toán.' });
    }
    if (order.orderStatus === 'expired') {
      return res.status(400).json({ success: false, expired: true, message: 'Đơn hàng đã hết hạn giữ chỗ, không thể tiếp tục thanh toán.' });
    }
    if (order.orderStatus === 'reconciling' || order.paymentReviewFlag) {
      return res.status(409).json({ success: false, reconciling: true, message: 'Đơn hàng đang ở trạng thái Chờ đối soát thanh toán, không thể tạo giao dịch mới.' });
    }
    if (order.paymentStatus === 'paid') {
      return res.status(400).json({
        success: false,
        alreadyPaid: true,
        message: 'Đơn hàng này đã được thanh toán trước đó.',
        redirectUrl: `/order-success?orderCode=${order.orderCode}`
      });
    }
    if (Math.round(Number(order.totalAmount) || 0) < 5000) {
      return res.status(400).json({
        success: false,
        message: 'Thanh toán trực tuyến qua VNPAY yêu cầu giá trị đơn hàng tối thiểu 5.000đ.'
      });
    }

    const expCheck = await resolveExpiredOrderOnAccess(order, req);
    order = expCheck.order || order;
    if (expCheck.expired) {
      return expireUnpaidOrderAndRespond({ res, order });
    }
    if (expCheck.reconciling) {
      return res.status(409).json({
        success: false,
        reconciling: true,
        message: 'Đơn hàng hết hạn khi có giao dịch chưa rõ kết quả và đã chuyển sang Chờ đối soát.'
      });
    }

    // Check latest pending attempt before issuing a new vnp_TxnRef on the same order
    if (Array.isArray(order.paymentAttempts) && order.paymentAttempts.length > 0) {
      const latestPending = [...order.paymentAttempts].reverse().find(a => a && a.status === 'pending');
      if (latestPending && cfg.isLiveVnpay) {
        const q = await paymentService.queryVnpayTransaction({ order, attempt: latestPending, req });
        if (q.supported && q.isPaid) {
          dbStore.confirmOrderPaymentAtomic(order.id, {
            txnRef: latestPending.txnRef,
            paymentUpdates: {
              paymentMethod: 'vnpay',
              paymentGateway: 'vnpay_querydr',
              paymentSubMethod: latestPending.subMethod || (q.bankCode === 'VNPAYQR' ? 'vnpay_qr' : 'atm_card'),
              paymentTransactionNo: q.transactionNo,
              paymentBankCode: q.bankCode || latestPending.bankCode || '',
              payDate: q.payDate || ''
            }
          });
          return res.status(200).json({
            success: true,
            alreadyPaid: true,
            message: 'Đơn hàng đã được thanh toán thành công trước đó.',
            redirectUrl: `/order-success?orderCode=${encodeURIComponent(order.orderCode)}&payment=vnpay_success`
          });
        }
        if (q.supported && (q.isFailed || q.isNotFound)) {
          dbStore.updatePaymentAttempt(order.id, latestPending.txnRef, {
            status: 'failed',
            responseCode: q.responseCode || '',
            transactionStatus: q.transactionStatus || '',
            transactionNo: q.transactionNo || ''
          });
        } else {
          // Pending or uncertain (99/network error) -> block issuing duplicate txnRef blindly
          return res.status(409).json({
            success: false,
            pending: true,
            message: 'Kết quả lần thanh toán trước đó chưa rõ hoặc đang được VNPAY xử lý. Vui lòng đợi kiểm tra trước khi tạo giao dịch mới.'
          });
        }
      }
    }

    const retryCheck = checkoutGuardService.evaluatePaymentRetryGuard({ order });
    if (!retryCheck.allowed) {
      return res.status(retryCheck.status || 429).json({
        success: false,
        code: retryCheck.code,
        attemptsUsed: retryCheck.attemptsUsed,
        maxAttempts: retryCheck.maxAttempts,
        message: retryCheck.message
      });
    }

    const normalizedBank = normalizeAllowedVnpayBank(bankCode || 'VNBANK');
    if (normalizedBank === 'VNPAYQR' && !paymentService.isVnpayQrEnabled(req)) {
      return res.status(400).json({
        success: false,
        message: `Kênh VNPAY-QR chưa được kích hoạt trên mã Merchant Sandbox hiện tại. Vui lòng chọn Thẻ ATM nội địa (VNPAY) hoặc Chuyển khoản VietQR ${paymentService.getVietQRConfig().bankName}.`
      });
    }
    const subMethod = normalizedBank === 'VNPAYQR' ? 'vnpay_qr' : 'atm_card';
    dbStore.updateOrderPayment(order.id, {
      paymentMethod: 'vnpay',
      paymentSubMethod: subMethod,
      paymentGateway: 'vnpay',
      paymentBankCode: normalizedBank,
      paymentErrorMessage: ''
    });

    const vnp = paymentService.createVnpayPaymentUrl({ order, req, bankCode: normalizedBank });
    dbStore.recordPaymentAttempt(order.id, {
      txnRef: vnp.txnRef,
      bankCode: normalizedBank,
      subMethod,
      amount: order.totalAmount,
      vnpCreateDate: vnp.vnpCreateDate,
      vnpExpireDate: vnp.vnpExpireDate,
      paymentUrl: vnp.paymentUrl
    });

    return res.status(200).json({
      success: true,
      paymentUrl: vnp.paymentUrl,
      txnRef: vnp.txnRef
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Lỗi khởi tạo thanh toán VNPAY', error: error.message });
  }
};

// @desc    VNPAY Return URL Callback (Display-only when live VNPAY; verifies HMAC-SHA512, vnp_TmnCode, amount, paid guard)
// @route   GET /api/payment/vnpay-return
const vnpayReturn = async (req, res) => {
  const cfg = paymentService.getVnpayConfig(req);
  const rawQuery = req.query || {};
  const txnRef = String(rawQuery.vnp_TxnRef || '').trim();
  const orderCodeFallback = paymentService.extractOrderCodeFromTxnRef(txnRef);

  if (!txnRef && !orderCodeFallback) {
    return res.redirect('/track-order');
  }

  const order = await dbStore.ensureOrderLoaded({ txnRef, orderCode: orderCodeFallback });
  if (!order) {
    return res.redirect(`/track-order?code=${encodeURIComponent(orderCodeFallback || txnRef)}`);
  }

  const isValidSig = paymentService.verifyVnpaySignature(rawQuery, cfg.hashSecret);
  const isValidTmnCode = String(rawQuery.vnp_TmnCode || '').trim() === cfg.tmnCode;
  if (!isValidSig || !isValidTmnCode) {
    const msg = paymentService.getVnpayResponseMessage('97');
    return res.redirect(`/payment/${encodeURIComponent(order.orderCode)}?status=failed&code=97&message=${encodeURIComponent(msg)}`);
  }

  const expectedAmountVnp = Math.round(Number(order.totalAmount || 0) * 100);
  const paidAmountVnp = Math.round(Number(rawQuery.vnp_Amount || 0));
  if (paidAmountVnp !== expectedAmountVnp) {
    const msg = 'Số tiền thanh toán không khớp với giá trị đơn hàng.';
    return res.redirect(`/payment/${encodeURIComponent(order.orderCode)}?status=failed&code=04&message=${encodeURIComponent(msg)}`);
  }

  // Never allow stale/failed Return URL callbacks to overwrite an already-paid order
  if (order.paymentStatus === 'paid') {
    return res.redirect(`/order-success?orderCode=${encodeURIComponent(order.orderCode)}&payment=vnpay_success`);
  }

  if (order.orderStatus === 'cancelled' || order.orderStatus === 'expired') {
    const msg = order.orderStatus === 'expired'
      ? 'Đơn hàng này đã hết hạn thanh toán.'
      : 'Đơn hàng này đã bị hủy trước đó.';
    return res.redirect(`/payment/${encodeURIComponent(order.orderCode)}?status=failed&code=${order.orderStatus === 'expired' ? '11' : '99'}&message=${encodeURIComponent(msg)}`);
  }

  const responseCode = String(rawQuery.vnp_ResponseCode || '');
  const txStatus = String(rawQuery.vnp_TransactionStatus || '');
  const isSuccess = responseCode === '00' && txStatus === '00';

  if (isSuccess) {
    // Live/Sandbox VNPAY PAY 2.1.0: Return URL does NOT blindly commit paid in production — waits for IPN (or QueryDR fallback)
    if (cfg.isLiveVnpay) {
      if (cfg.allowSandboxLocalReturnFallback) {
        const matchedAttempt = (Array.isArray(order.paymentAttempts) && txnRef)
          ? order.paymentAttempts.find(a => a && a.txnRef === txnRef)
          : null;
        const q = matchedAttempt
          ? await paymentService.queryVnpayTransaction({ order, attempt: matchedAttempt, req })
          : { supported: false };

        if (q.supported && q.isPaid) {
          dbStore.confirmOrderPaymentAtomic(order.id, {
            txnRef,
            paymentUpdates: {
              paymentMethod: 'vnpay',
              paymentGateway: 'vnpay_querydr',
              paymentSubMethod: String(rawQuery.vnp_CardType || '').toUpperCase() === 'QRCODE' ? 'vnpay_qr' : 'atm_card',
              paymentTransactionNo: q.transactionNo || String(rawQuery.vnp_TransactionNo || ''),
              paymentBankCode: q.bankCode || String(rawQuery.vnp_BankCode || ''),
              payDate: q.payDate || String(rawQuery.vnp_PayDate || '')
            }
          });
          return res.redirect(`/order-success?orderCode=${encodeURIComponent(order.orderCode)}&payment=vnpay_success`);
        }

        if (!q.supported || q.responseCode === '99' || !q.ok) {
          dbStore.confirmOrderPaymentAtomic(order.id, {
            txnRef,
            paymentUpdates: {
              paymentMethod: 'vnpay',
              paymentGateway: 'vnpay_sandbox_return',
              paymentSubMethod: String(rawQuery.vnp_CardType || '').toUpperCase() === 'QRCODE' ? 'vnpay_qr' : 'atm_card',
              paymentTransactionNo: String(rawQuery.vnp_TransactionNo || ''),
              paymentBankCode: String(rawQuery.vnp_BankCode || ''),
              payDate: String(rawQuery.vnp_PayDate || '')
            }
          });
          return res.redirect(`/order-success?orderCode=${encodeURIComponent(order.orderCode)}&payment=vnpay_success`);
        }
      }

      return res.redirect(
        `/payment/${encodeURIComponent(order.orderCode)}?status=confirming&txnRef=${encodeURIComponent(txnRef)}`
      );
    }

    // Local fallback portal without external VNPAY server
    dbStore.confirmOrderPaymentAtomic(order.id, {
      txnRef,
      paymentUpdates: {
        paymentMethod: 'vnpay',
        paymentGateway: 'vnpay',
        paymentSubMethod: String(rawQuery.vnp_CardType || '').toUpperCase() === 'QRCODE' ? 'vnpay_qr' : 'atm_card',
        paymentTransactionNo: String(rawQuery.vnp_TransactionNo || ''),
        paymentBankCode: String(rawQuery.vnp_BankCode || ''),
        payDate: String(rawQuery.vnp_PayDate || '')
      }
    });
    return res.redirect(`/order-success?orderCode=${encodeURIComponent(order.orderCode)}&payment=vnpay_success`);
  }

  const safeErrCode = responseCode || '99';
  const errMsg = paymentService.getVnpayResponseMessage(safeErrCode);
  if (txnRef) {
    dbStore.updatePaymentAttempt(order.id, txnRef, {
      status: safeErrCode === '24' ? 'cancelled' : 'failed',
      responseCode: safeErrCode,
      transactionStatus: txStatus,
      transactionNo: String(rawQuery.vnp_TransactionNo || ''),
      bankCode: String(rawQuery.vnp_BankCode || ''),
      payDate: String(rawQuery.vnp_PayDate || '')
    });
  }
  dbStore.updateOrderPayment(order.id, {
    paymentErrorMessage: `${errMsg} (Mã lỗi ${safeErrCode})`
  });

  return res.redirect(
    `/payment/${encodeURIComponent(order.orderCode)}?status=failed&code=${encodeURIComponent(safeErrCode)}&message=${encodeURIComponent(errMsg)}`
  );
};

// @desc    Official VNPAY IPN Server-to-Server Webhook (verifies checksum, TmnCode, TxnRef, amount, double-charge & late-IPN)
// @route   GET /api/payment/vnpay-ipn
const vnpayIpn = async (req, res) => {
  try {
    const cfg = paymentService.getVnpayConfig(req);
    const rawQuery = req.query || {};

    if (!paymentService.verifyVnpaySignature(rawQuery, cfg.hashSecret)) {
      return res.status(200).json({ RspCode: '97', Message: 'Checksum failed' });
    }

    if (String(rawQuery.vnp_TmnCode || '').trim() !== cfg.tmnCode) {
      return res.status(200).json({ RspCode: '97', Message: 'Invalid TmnCode' });
    }

    const txnRef = String(rawQuery.vnp_TxnRef || '').trim();
    const order = await dbStore.ensureOrderLoaded({ txnRef, strictTxnRef: true });
    if (!order) {
      return res.status(200).json({ RspCode: '01', Message: 'Order not found' });
    }

    const expectedAmountVnp = Math.round(Number(order.totalAmount || 0) * 100);
    const paidAmountVnp = Math.round(Number(rawQuery.vnp_Amount || 0));
    if (paidAmountVnp !== expectedAmountVnp) {
      return res.status(200).json({ RspCode: '04', Message: 'Amount invalid' });
    }

    const responseCode = String(rawQuery.vnp_ResponseCode || '');
    const txStatus = String(rawQuery.vnp_TransactionStatus || '');
    const isSuccess = responseCode === '00' && txStatus === '00';
    const txNo = String(rawQuery.vnp_TransactionNo || '');
    const bankCode = String(rawQuery.vnp_BankCode || '');
    const payDate = String(rawQuery.vnp_PayDate || '');

    if (order.paymentStatus === 'paid') {
      // Detect genuine double charge from a SECOND successful txnRef / transactionNo for the same order
      if (isSuccess) {
        const paidAttempt = Array.isArray(order.paymentAttempts)
          ? order.paymentAttempts.find(a => a && a.status === 'paid')
          : null;
        const isDifferentTxnRef = paidAttempt && paidAttempt.txnRef && txnRef && paidAttempt.txnRef !== txnRef;
        const isDifferentTxNo = txNo && order.paymentTransactionNo && txNo !== order.paymentTransactionNo;
        if (isDifferentTxnRef || isDifferentTxNo) {
          dbStore.flagOrderPaymentForReview(order.id, {
            flag: 'duplicate_paid',
            note: `Cảnh báo trừ tiền 2 lần: Lần sau ${txnRef} (GD: ${txNo || 'N/A'}) thành công sau khi đơn đã thanh toán.`,
            txnRef,
            attemptUpdates: {
              status: 'duplicate_paid',
              responseCode,
              transactionStatus: txStatus,
              transactionNo: txNo,
              bankCode,
              payDate
            }
          });
        }
      }
      return res.status(200).json({ RspCode: '02', Message: 'This order has been updated to the payment status' });
    }

    if (order.orderStatus === 'cancelled' || order.orderStatus === 'expired') {
      const flag = order.orderStatus === 'expired' ? 'late_paid_after_expire' : 'late_paid_after_cancel';
      if (isSuccess) {
        dbStore.flagOrderPaymentForReview(order.id, {
          flag,
          note: `IPN thanh toán thành công đến muộn (${txnRef}, GD: ${txNo || 'N/A'}) sau khi đơn đã ${order.orderStatus === 'expired' ? 'hết hạn' : 'bị hủy'}. Cần kiểm tra hoàn tiền/đối soát.`,
          txnRef,
          attemptUpdates: {
            status: 'late_paid',
            responseCode,
            transactionStatus: txStatus,
            transactionNo: txNo,
            bankCode,
            payDate
          }
        });
      } else if (txnRef) {
        dbStore.updatePaymentAttempt(order.id, txnRef, {
          status: 'failed',
          responseCode: responseCode || '99',
          transactionStatus: txStatus,
          transactionNo: txNo,
          bankCode,
          payDate
        });
      }
      return res.status(200).json({
        RspCode: '02',
        Message: order.orderStatus === 'expired' ? 'Order already expired' : 'Order already cancelled'
      });
    }

    if (isSuccess) {
      dbStore.confirmOrderPaymentAtomic(order.id, {
        txnRef,
        paymentUpdates: {
          paymentMethod: 'vnpay',
          paymentGateway: 'vnpay',
          paymentSubMethod: String(rawQuery.vnp_CardType || '').toUpperCase() === 'QRCODE' ? 'vnpay_qr' : 'atm_card',
          paymentTransactionNo: txNo,
          paymentBankCode: bankCode,
          payDate
        }
      });
    } else {
      const safeErrCode = responseCode || '99';
      if (txnRef) {
        dbStore.updatePaymentAttempt(order.id, txnRef, {
          status: safeErrCode === '24' ? 'cancelled' : 'failed',
          responseCode: safeErrCode,
          transactionStatus: txStatus,
          transactionNo: txNo,
          bankCode,
          payDate
        });
      }
      dbStore.updateOrderPayment(order.id, {
        paymentErrorMessage: `${paymentService.getVnpayResponseMessage(safeErrCode)} (Mã lỗi ${safeErrCode})`
      });
    }

    return res.status(200).json({ RspCode: '00', Message: 'Confirm Success' });
  } catch (error) {
    return res.status(200).json({ RspCode: '99', Message: 'Unknown error' });
  }
};

// @desc    Step 1 of VNPAY / ATM Portal: Validate Card (BIN + Luhn + Date) & Send REAL 6-Digit OTP via Gmail SMTP
// @route   POST /api/payment/vnpay/request-otp
const requestVnpayCardOtp = async (req, res) => {
  try {
    const cfg = paymentService.getVnpayConfig(req);
    if (cfg.isLiveVnpay) {
      return res.status(400).json({ success: false, message: 'Hệ thống đang chuyển hướng sang cổng VNPAY chính thức.' });
    }

    const {
      gatewayQuery = {},
      bankCode = 'TECHCOMBANK',
      cardNumber = '',
      cardHolder = '',
      issueDate = '',
      otpEmail = ''
    } = req.body || {};
    const normalizedBank = paymentService.normalizeVnpayBankCode(bankCode || 'TECHCOMBANK') || 'TECHCOMBANK';

    if (!paymentService.verifyVnpaySignature(gatewayQuery, cfg.hashSecret)) {
      return res.status(400).json({ success: false, message: 'Chữ ký phiên giao dịch không hợp lệ.' });
    }

    const orderCode = paymentService.extractOrderCodeFromTxnRef(gatewayQuery.vnp_TxnRef);
    const order = dbStore.getOrderById(orderCode);
    if (!order) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy đơn hàng.' });
    }
    if (order.orderStatus === 'cancelled') {
      return res.status(400).json({ success: false, message: 'Đơn hàng đã bị hủy.' });
    }
    if (order.paymentStatus === 'paid') {
      return res.status(400).json({ success: false, message: 'Đơn hàng đã được thanh toán.' });
    }
    if (paymentService.isOrderPaymentExpired(order, gatewayQuery)) {
      return expireUnpaidOrderAndRespond({ res, order });
    }

    // Lock OTP destination to account/order email whenever present so attackers cannot divert OTP to their own inbox
    const lockedEmail = String((req.user && req.user.email) || order.customerEmail || '').trim().toLowerCase();
    const submittedEmail = String(otpEmail || '').trim().toLowerCase();
    if (lockedEmail && submittedEmail && submittedEmail !== lockedEmail) {
      return res.status(403).json({
        success: false,
        message: 'Không thể thay đổi email nhận OTP khác với email đã đăng ký trên tài khoản hoặc đơn hàng.'
      });
    }
    const recipientEmail = lockedEmail || submittedEmail;
    if (!recipientEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipientEmail)) {
      return res.status(400).json({
        success: false,
        message: 'Vui lòng nhập địa chỉ Email hợp lệ để nhận mã xác thực OTP.'
      });
    }

    const cardCheck = paymentService.validateDomesticCardInput({
      cardNumber,
      cardHolder,
      issueDate,
      bankCode: normalizedBank,
      orderCustomerName: order.customerName
    });

    if (!cardCheck.valid) {
      return res.status(400).json({
        success: false,
        code: cardCheck.code || '10',
        message: cardCheck.message
      });
    }

    const challenge = await paymentService.createPaymentOtpChallenge({
      txnRef: gatewayQuery.vnp_TxnRef,
      order,
      cardValidation: cardCheck,
      targetEmail: recipientEmail
    });

    // Send REAL OTP to customer's email inbox via Gmail SMTP (never returned in HTTP response)
    try {
      await emailService.sendPaymentVerificationOTP({
        toEmail: recipientEmail,
        customerName: order.customerName,
        orderCode: order.orderCode,
        amount: order.totalAmount,
        bankName: cardCheck.bankName,
        maskedCard: cardCheck.maskedCard,
        otp: challenge.otp,
        otpRef: challenge.otpRef
      });
    } catch (mailErr) {
      await paymentService.clearPaymentOtpChallenge(gatewayQuery.vnp_TxnRef);
      const friendlyMsg = mailErr?.friendlyMessage || emailService.formatSmtpError(mailErr);
      return res.status(500).json({
        success: false,
        message: friendlyMsg,
        error: mailErr.message
      });
    }

    const riskWarning = !challenge.holderMatchesOrder
      ? `Lưu ý bảo mật: Tên chủ thẻ (${cardCheck.cleanHolder}) khác tên người nhận đơn hàng (${order.customerName}). Vui lòng xác thực đúng mã OTP đã gửi về email chính chủ ${challenge.maskedEmail}.`
      : '';

    return res.status(200).json({
      success: true,
      message: `Mã OTP 6 số đã được gửi tới email ${challenge.maskedEmail}. Vui lòng mở hộp thư (kể cả mục Spam) để lấy mã!`,
      data: {
        otpRef: challenge.otpRef,
        bankName: challenge.bankName,
        maskedEmail: challenge.maskedEmail,
        expiresInSeconds: challenge.expiresInSeconds,
        maxAttempts: challenge.maxAttempts,
        holderMatchesOrder: challenge.holderMatchesOrder,
        riskWarning
      }
    });
  } catch (error) {
    console.error('[VNPAY OTP Email Error]:', error.message);
    return res.status(500).json({
      success: false,
      message: emailService.formatSmtpError(error),
      error: error.message
    });
  }
};

// @desc    Step 2 of VNPAY / ATM Portal: Verify Real Email OTP & Sign HMAC Return URL (blocks QR self-confirm)
// @route   POST /api/payment/vnpay/confirm-card
const confirmVnpayCardPayment = async (req, res) => {
  try {
    const cfg = paymentService.getVnpayConfig(req);
    if (cfg.isLiveVnpay) {
      return res.status(400).json({ success: false, message: 'Hệ thống đang chuyển hướng sang cổng VNPAY chính thức.' });
    }

    const {
      gatewayQuery = {},
      action = 'pay',
      channel = 'VNBANK',
      bankCode = 'TECHCOMBANK',
      cardNumber = '',
      cardHolder = '',
      issueDate = '',
      otp = ''
    } = req.body || {};
    const normalizedBank = paymentService.normalizeVnpayBankCode(bankCode || 'TECHCOMBANK') || 'TECHCOMBANK';

    if (!paymentService.verifyVnpaySignature(gatewayQuery, cfg.hashSecret)) {
      return res.status(400).json({ success: false, message: 'Chữ ký phiên giao dịch không hợp lệ.' });
    }

    const orderCode = paymentService.extractOrderCodeFromTxnRef(gatewayQuery.vnp_TxnRef);
    const order = dbStore.getOrderById(orderCode);
    if (!order) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy đơn hàng.' });
    }
    if (order.orderStatus === 'cancelled') {
      return res.status(400).json({ success: false, message: 'Đơn hàng đã bị hủy.' });
    }
    if (order.paymentStatus === 'paid') {
      return res.status(200).json({
        success: true,
        redirectUrl: `/order-success?orderCode=${encodeURIComponent(order.orderCode)}&payment=vnpay_success`
      });
    }

    if (action === 'cancel') {
      const redirectUrl = paymentService.buildVnpayReturnUrl({
        order,
        txnRef: gatewayQuery.vnp_TxnRef,
        req,
        bankCode: normalizedBank,
        cardType: channel === 'VNPAYQR' ? 'QRCODE' : 'ATM',
        responseCode: '24'
      });
      return res.status(200).json({ success: true, redirectUrl });
    }

    if (paymentService.isOrderPaymentExpired(order, gatewayQuery)) {
      return expireUnpaidOrderAndRespond({ res, order });
    }

    // Security enforcement: Never allow client-side self-confirmation for QR payments
    if (channel === 'VNPAYQR') {
      return res.status(403).json({
        success: false,
        message: 'Thanh toán QR chỉ được xác nhận khi hệ thống nhận biến động số dư từ ngân hàng hoặc Admin đối soát.'
      });
    }

    const cardCheck = paymentService.validateDomesticCardInput({
      cardNumber,
      cardHolder,
      issueDate,
      bankCode: normalizedBank,
      orderCustomerName: order.customerName
    });
    if (!cardCheck.valid) {
      return res.status(400).json({ success: false, message: cardCheck.message });
    }

    const otpCheck = await paymentService.verifyPaymentOtpChallenge({
      txnRef: gatewayQuery.vnp_TxnRef,
      otpInput: otp,
      cardFingerprint: cardCheck.cardFingerprint
    });
    if (!otpCheck.valid) {
      if (otpCheck.locked || otpCheck.expired) {
        const failRedirect = paymentService.buildVnpayReturnUrl({
          order,
          txnRef: gatewayQuery.vnp_TxnRef,
          req,
          bankCode: normalizedBank,
          cardType: 'ATM',
          responseCode: otpCheck.code || '10'
        });
        return res.status(400).json({
          success: false,
          locked: Boolean(otpCheck.locked),
          expired: Boolean(otpCheck.expired),
          attemptsRemaining: otpCheck.attemptsRemaining ?? 0,
          message: otpCheck.message,
          redirectUrl: failRedirect
        });
      }
      return res.status(400).json({
        success: false,
        attemptsRemaining: otpCheck.attemptsRemaining ?? 0,
        message: otpCheck.message
      });
    }

    const redirectUrl = paymentService.buildVnpayReturnUrl({
      order,
      txnRef: gatewayQuery.vnp_TxnRef,
      req,
      bankCode: normalizedBank,
      cardType: 'ATM',
      responseCode: '00'
    });

    return res.status(200).json({ success: true, redirectUrl });
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Lỗi xác thực thanh toán thẻ', error: error.message });
  }
};

// @desc    Customer notifies Admin to verify bank transfer (moves order into reconciling until Bank Webhook or Admin confirms)
// @route   POST /api/payment/vietqr/declare
const declareVietqrTransfer = async (req, res) => {
  try {
    const { orderCode } = req.body || {};
    if (!orderCode) {
      return res.status(400).json({ success: false, message: 'Thiếu mã đơn hàng.' });
    }

    const order = await dbStore.ensureOrderLoaded({ orderCode });
    if (!order) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy đơn hàng.' });
    }
    if (order.orderStatus === 'cancelled' || order.orderStatus === 'expired') {
      return res.status(400).json({
        success: false,
        message: order.orderStatus === 'expired' ? 'Đơn hàng đã hết hạn thanh toán.' : 'Đơn hàng đã bị hủy.'
      });
    }
    if (order.paymentStatus === 'paid') {
      return res.status(200).json({
        success: true,
        alreadyPaid: true,
        message: 'Đơn hàng đã được xác nhận thanh toán!',
        data: order
      });
    }

    const cfg = paymentService.getVietQRConfig();
    const updated = dbStore.updateOrderPayment(order.id, {
      paymentMethod: 'bank_transfer',
      paymentSubMethod: 'vietqr',
      paymentGateway: 'vietqr_tcb',
      paymentBankCode: cfg.bankId,
      orderStatus: 'reconciling',
      reconcileReason: 'vietqr_declared',
      paymentExpiresAt: null,
      transferDeclaredAt: new Date().toISOString()
    });

    return res.status(200).json({
      success: true,
      message: 'Đã chuyển đơn sang Chờ đối soát để Quản trị viên kiểm tra giao dịch chuyển khoản.',
      data: updated
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Lỗi ghi nhận thông báo chuyển khoản', error: error.message });
  }
};

// @desc    Switch payment method for an existing unpaid order
// @route   POST /api/payment/switch-method
const switchPaymentMethod = async (req, res) => {
  try {
    const { orderCode, paymentMethod, bankCode = 'VNBANK' } = req.body || {};
    const allowed = ['cod', 'bank_transfer', 'vnpay'];
    if (!orderCode || !allowed.includes(paymentMethod)) {
      return res.status(400).json({ success: false, message: 'Thông tin phương thức thanh toán không hợp lệ.' });
    }

    let order = await dbStore.ensureOrderLoaded({ orderCode });
    if (!order) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy đơn hàng.' });
    }
    if (order.orderStatus === 'cancelled' || order.orderStatus === 'expired') {
      return res.status(400).json({ success: false, message: 'Đơn hàng đã đóng, không thể đổi phương thức thanh toán.' });
    }
    if (order.orderStatus === 'reconciling' || order.paymentReviewFlag) {
      return res.status(409).json({ success: false, message: 'Đơn hàng đang chờ đối soát thanh toán, không thể đổi phương thức.' });
    }
    if (order.paymentStatus === 'paid') {
      return res.status(400).json({ success: false, message: 'Đơn hàng đã thanh toán hoàn tất.' });
    }

    if (paymentMethod === 'vnpay') {
      if (!paymentService.isVnpayMethodAvailable(req)) {
        return res.status(400).json({ success: false, message: 'Cổng thanh toán VNPAY hiện không khả dụng.' });
      }
      if (Math.round(Number(order.totalAmount) || 0) < 5000) {
        return res.status(400).json({ success: false, message: 'Thanh toán VNPAY yêu cầu giá trị đơn tối thiểu 5.000đ.' });
      }
      const expCheck = await resolveExpiredOrderOnAccess(order, req);
      order = expCheck.order || order;
      if (expCheck.expired) {
        return expireUnpaidOrderAndRespond({ res, order });
      }
      if (expCheck.reconciling) {
        return res.status(409).json({ success: false, message: 'Đơn hàng đang chờ đối soát giao dịch trước đó.' });
      }
      const retryCheck = checkoutGuardService.evaluatePaymentRetryGuard({ order });
    if (!retryCheck.allowed) {
      return res.status(retryCheck.status || 429).json({
        success: false,
        code: retryCheck.code,
        attemptsUsed: retryCheck.attemptsUsed,
        maxAttempts: retryCheck.maxAttempts,
        message: retryCheck.message
      });
    }

    const normalizedBank = normalizeAllowedVnpayBank(bankCode || 'VNBANK');
      if (normalizedBank === 'VNPAYQR' && !paymentService.isVnpayQrEnabled(req)) {
        return res.status(400).json({
          success: false,
          message: `Kênh VNPAY-QR chưa được kích hoạt trên mã Merchant Sandbox hiện tại. Vui lòng chọn Thẻ ATM nội địa (VNPAY) hoặc Chuyển khoản VietQR ${paymentService.getVietQRConfig().bankName}.`
        });
      }
      const subMethod = normalizedBank === 'VNPAYQR' ? 'vnpay_qr' : 'atm_card';
      dbStore.updateOrderPayment(order.id, {
        paymentMethod: 'vnpay',
        paymentSubMethod: subMethod,
        paymentGateway: 'vnpay',
        paymentBankCode: normalizedBank,
        orderStatus: 'awaiting_payment',
        paymentExpiresAt: order.paymentExpiresAt || new Date(Date.now() + 15 * 60 * 1000).toISOString(),
        paymentErrorMessage: ''
      });
      const vnp = paymentService.createVnpayPaymentUrl({ order, req, bankCode: normalizedBank });
      dbStore.recordPaymentAttempt(order.id, {
        txnRef: vnp.txnRef,
        bankCode: normalizedBank,
        subMethod,
        amount: order.totalAmount,
        vnpCreateDate: vnp.vnpCreateDate,
        vnpExpireDate: vnp.vnpExpireDate,
        paymentUrl: vnp.paymentUrl
      });
      return res.status(200).json({ success: true, txnRef: vnp.txnRef, redirectUrl: vnp.paymentUrl });
    }

    if (paymentMethod === 'cod') {
      const codCheck = checkoutGuardService.evaluateCodEligibility({
        req,
        user: req.user || null,
        customerPhone: order.customerPhone,
        orders: dbStore.data.orders || [],
        restrictions: dbStore.getCheckoutRestrictions()
      });
      if (!codCheck.allowed) {
        if (codCheck.retryAfterSeconds) {
          res.setHeader('Retry-After', String(codCheck.retryAfterSeconds));
        }
        return res.status(codCheck.status || 403).json({
          success: false,
          code: codCheck.code,
          message: codCheck.message
        });
      }
      const updatedCodOrder = dbStore.updateOrderPayment(order.id, {
        paymentMethod: 'cod',
        paymentSubMethod: 'cod',
        paymentGateway: 'cod',
        orderStatus: 'pending',
        paymentExpiresAt: null,
        paymentErrorMessage: ''
      }) || dbStore.getOrderById(order.id);
      try {
        notificationStore.notifyOrderPlaced(updatedCodOrder);
      } catch (e) {}
      return res.status(200).json({
        success: true,
        redirectUrl: `/order-success?orderCode=${encodeURIComponent(order.orderCode)}`
      });
    }

    if (Math.round(Number(order.totalAmount) || 0) < storePolicy.VIETQR_MIN_AMOUNT) {
      const orderAmt = Math.round(Number(order.totalAmount) || 0);
      return res.status(400).json({
        success: false,
        message: orderAmt === 0
          ? 'Đơn hàng có tổng thanh toán 0đ sau ưu đãi, không cần chuyển khoản VietQR. Vui lòng chọn COD để xác nhận đơn 0đ.'
          : `Chuyển khoản VietQR yêu cầu số tiền tối thiểu ${new Intl.NumberFormat('vi-VN').format(storePolicy.VIETQR_MIN_AMOUNT)}đ. Vui lòng chọn COD cho đơn hàng này.`
      });
    }

    dbStore.updateOrderPayment(order.id, {
      paymentMethod: 'bank_transfer',
      paymentSubMethod: 'vietqr',
      paymentGateway: 'vietqr_tcb',
      orderStatus: 'awaiting_payment',
      paymentExpiresAt: order.paymentExpiresAt || new Date(Date.now() + 15 * 60 * 1000).toISOString(),
      paymentErrorMessage: ''
    });

    return res.status(200).json({
      success: true,
      redirectUrl: `/payment/${encodeURIComponent(order.orderCode)}`
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Lỗi chuyển phương thức thanh toán', error: error.message });
  }
};

// Rate limit active QueryDR verification polls to at most once every 5s per orderCode
const lastQueryDrCheckAt = new Map();

// @desc    Poll live payment status of an order (with rate-limited QueryDR fallback when live VNPAY IPN hasn't arrived)
// @route   GET /api/payment/status/:orderCode
const getPaymentStatus = async (req, res) => {
  const { orderCode } = req.params;
  let order = await dbStore.ensureOrderLoaded({ orderCode });
  if (!order) {
    return res.status(404).json({ success: false, message: 'Không tìm thấy đơn hàng.' });
  }

  const cfg = paymentService.getVnpayConfig(req);
  const expCheck = await resolveExpiredOrderOnAccess(order, req);
  order = expCheck.order || order;

  const shouldVerifyWithVnpay =
    req.query?.verify === '1' &&
    cfg.isLiveVnpay &&
    order.paymentMethod === 'vnpay' &&
    order.paymentStatus === 'unpaid' &&
    !['cancelled', 'expired'].includes(order.orderStatus) &&
    Array.isArray(order.paymentAttempts) &&
    order.paymentAttempts.length > 0;

  if (shouldVerifyWithVnpay) {
    const now = Date.now();
    const lastAt = lastQueryDrCheckAt.get(order.orderCode) || 0;
    if (now - lastAt >= 5000) {
      lastQueryDrCheckAt.set(order.orderCode, now);
      const reqTxnRef = String(req.query?.txnRef || '').trim();
      const targetAttempt = (reqTxnRef
        ? order.paymentAttempts.find(a => a && a.txnRef === reqTxnRef && a.status === 'pending')
        : null) || [...order.paymentAttempts].reverse().find(a => a && a.status === 'pending');

      if (targetAttempt) {
        const q = await paymentService.queryVnpayTransaction({ order, attempt: targetAttempt, req });
        if (q.supported && q.isPaid) {
          const confirmRes = dbStore.confirmOrderPaymentAtomic(order.id, {
            txnRef: targetAttempt.txnRef,
            paymentUpdates: {
              paymentMethod: 'vnpay',
              paymentGateway: 'vnpay_querydr',
              paymentSubMethod: targetAttempt.subMethod || (q.bankCode === 'VNPAYQR' ? 'vnpay_qr' : 'atm_card'),
              paymentTransactionNo: q.transactionNo,
              paymentBankCode: q.bankCode || targetAttempt.bankCode || '',
              payDate: q.payDate || ''
            }
          });
          if (confirmRes.order) order = confirmRes.order;
        } else if (q.supported && q.isFailed) {
          dbStore.updatePaymentAttempt(order.id, targetAttempt.txnRef, {
            status: 'failed',
            responseCode: q.responseCode || '',
            transactionStatus: q.transactionStatus || '',
            transactionNo: q.transactionNo || ''
          });
          dbStore.updateOrderPayment(order.id, {
            paymentErrorMessage: paymentService.getVnpayResponseMessage(q.transactionStatus || q.responseCode || '99')
          });
          order = dbStore.getOrderById(order.id) || order;
        }
      }
    }
  }

  return res.status(200).json({
    success: true,
    data: {
      orderCode: order.orderCode,
      orderStatus: order.orderStatus,
      paymentStatus: order.paymentStatus,
      paymentMethod: order.paymentMethod,
      transferDeclaredAt: order.transferDeclaredAt || null,
      paidAt: order.paidAt || null,
      paymentExpiresAt: order.paymentExpiresAt || null,
      paymentErrorMessage: order.paymentErrorMessage || '',
      paymentTransactionNo: order.paymentTransactionNo || '',
      paymentReviewFlag: order.paymentReviewFlag || '',
      hasPendingVnpayAttempt: Array.isArray(order.paymentAttempts) && order.paymentAttempts.some(a => a && a.status === 'pending'),
      totalAmount: order.totalAmount
    }
  });
};

// @desc    Cancel an unpaid online order from the payment page (releases reserved stock & voucher once)
// @route   POST /api/payment/cancel-unpaid
const cancelUnpaidOrder = (req, res) => {
  try {
    const { orderCode, token, reason } = req.body || {};
    if (!orderCode) {
      return res.status(400).json({ success: false, message: 'Thiếu mã đơn hàng.' });
    }

    const order = dbStore.getOrderById(orderCode);
    if (!order) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy đơn hàng.' });
    }
    if (order.paymentStatus === 'paid') {
      return res.status(400).json({ success: false, message: 'Đơn hàng đã thanh toán thành công, không thể tự hủy tại đây.' });
    }
    if (order.orderStatus === 'expired') {
      return res.status(400).json({ success: false, message: 'Đơn hàng đã hết hạn thanh toán trước đó.' });
    }

    const isOwner = req.user && (order.userId === req.user.id || String(order.user) === String(req.user.id));
    const isStaff = req.user && ['admin', 'manager', 'support'].includes(req.user.role);
    const hasValidToken = paymentService.verifyOrderPaymentToken(order, token);

    if (!isOwner && !isStaff && !hasValidToken) {
      return res.status(403).json({ success: false, message: 'Phiên xác thực hủy đơn không hợp lệ.' });
    }

    if (order.orderStatus === 'cancelled') {
      return res.status(200).json({ success: true, alreadyCancelled: true, message: 'Đơn hàng đã được hủy.', data: order });
    }

    if (!isStaff) {
      const cancelGuard = checkoutGuardService.evaluateCancelGuard({
        req,
        user: req.user || null,
        order,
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

    const result = dbStore.cancelOrder(order.id, {
      userId: isOwner ? req.user.id : null,
      isStaff,
      actor: isOwner ? `user:${req.user.id}` : (isStaff ? `staff:${req.user.id}` : 'guest_payment_token'),
      actorName: (req.user && req.user.name) || order.customerName || 'Khách hàng',
      reason: String(reason || '').trim() || 'Khách hàng hủy đơn tại trang thanh toán'
    });
    if (!result.success) {
      return res.status(result.statusCode || 400).json(result);
    }

    return res.status(200).json({
      success: true,
      alreadyCancelled: Boolean(result.alreadyCancelled),
      message: result.alreadyCancelled
        ? `Đơn hàng ${order.orderCode} đã được hủy trước đó.`
        : `Đã hủy đơn hàng ${order.orderCode} và hoàn trả tồn kho.`,
      data: result.order
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Lỗi hủy đơn hàng', error: error.message });
  }
};

// @desc    SePay / VietQR Automatic Bank Transfer Webhook (VietQR Real Auto Reconciliation)
// @route   POST /api/payment/vietqr-webhook, POST /api/payment/sepay-webhook
const vietqrWebhook = async (req, res) => {
  try {
    const payload = req.body || {};

    if (payload.data && payload.signature) {
      const payosCheck = paymentService.verifyPayosWebhookSignature(payload);
      if (!payosCheck.configured) {
        return res.status(503).json({ success: false, message: 'PAYOS_CHECKSUM_KEY chưa được cấu hình.' });
      }
      if (!payosCheck.valid) {
        return res.status(401).json({ success: false, message: 'Chữ ký PayOS không hợp lệ.' });
      }
      const tx = payload.data;
      const candidateOrderCode = paymentService.extractOrderCodeFromBankText(tx.description || '', tx.orderCode);
      if (candidateOrderCode) {
        await dbStore.ensureOrderLoaded({ orderCode: candidateOrderCode });
      }
      const result = paymentService.reconcileIncomingBankTransfer({
        dbStore,
        transferAmount: tx.amount,
        content: tx.description,
        accountNumber: tx.accountNumber,
        referenceCode: tx.reference || String(tx.orderCode || ''),
        gatewaySource: 'payos_webhook',
        orderCodeHint: tx.orderCode
      });
      return res.status(200).json({ success: true, ...result });
    }

    const authCheck = paymentService.verifySepayWebhookAuth(req);
    if (!authCheck.configured) {
      return res.status(503).json({ success: false, message: 'SEPAY_API_KEY chưa được cấu hình trong .env.' });
    }
    if (!authCheck.valid) {
      return res.status(401).json({ success: false, message: 'API Key SePay không hợp lệ.' });
    }

    const transferType = String(payload.transferType || 'in').toLowerCase();
    if (transferType !== 'in') {
      return res.status(200).json({ success: true, ignored: true, message: 'Bỏ qua giao dịch tiền ra.' });
    }

    const candidateOrderCode = paymentService.extractOrderCodeFromBankText(
      `${payload.content || ''} ${payload.description || ''}`,
      payload.code
    );
    if (candidateOrderCode) {
      await dbStore.ensureOrderLoaded({ orderCode: candidateOrderCode });
    }

    const result = paymentService.reconcileIncomingBankTransfer({
      dbStore,
      transferAmount: payload.transferAmount,
      content: payload.content,
      description: payload.description,
      accountNumber: payload.accountNumber,
      referenceCode: payload.referenceCode || (payload.id ? `SEPAY-${payload.id}` : ''),
      gatewaySource: 'sepay_webhook',
      orderCodeHint: payload.code
    });

    return res.status(200).json({
      success: true,
      ...result
    });
  } catch (error) {
    console.error('[VietQR Webhook Error]:', error.message);
    return res.status(500).json({ success: false, message: 'Lỗi xử lý webhook ngân hàng', error: error.message });
  }
};

// @desc    PayOS Webhook dedicated endpoint
// @route   POST /api/payment/payos-webhook
const payosWebhook = async (req, res) => {
  try {
    const payload = req.body || {};
    const payosCheck = paymentService.verifyPayosWebhookSignature(payload);
    if (!payosCheck.configured) {
      return res.status(503).json({ success: false, message: 'PAYOS_CHECKSUM_KEY chưa được cấu hình.' });
    }
    if (!payosCheck.valid) {
      return res.status(401).json({ success: false, message: 'Chữ ký PayOS không hợp lệ.' });
    }
    const tx = payload.data || {};
    const candidateOrderCode = paymentService.extractOrderCodeFromBankText(tx.description || '', tx.orderCode);
    if (candidateOrderCode) {
      await dbStore.ensureOrderLoaded({ orderCode: candidateOrderCode });
    }
    const result = paymentService.reconcileIncomingBankTransfer({
      dbStore,
      transferAmount: tx.amount,
      content: tx.description,
      accountNumber: tx.accountNumber,
      referenceCode: tx.reference || String(tx.orderCode || ''),
      gatewaySource: 'payos_webhook',
      orderCodeHint: tx.orderCode
    });
    return res.status(200).json({ success: true, ...result });
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Lỗi xử lý PayOS webhook', error: error.message });
  }
};

// @desc    Admin confirms or updates real order payment status (manual VietQR statement verification)
// @route   PATCH /api/orders/:id/payment-status
const adminUpdatePaymentStatus = (req, res) => {
  try {
    const { id } = req.params;
    const { paymentStatus, paymentTransactionNo } = req.body || {};
    if (!['paid', 'unpaid'].includes(paymentStatus)) {
      return res.status(400).json({ success: false, message: 'Trạng thái thanh toán phải là paid hoặc unpaid.' });
    }

    const order = dbStore.getOrderById(id);
    if (!order) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy đơn hàng.' });
    }
    if (order.orderStatus === 'cancelled' || order.orderStatus === 'expired') {
      return res.status(400).json({ success: false, message: 'Đơn hàng đã đóng (hủy hoặc hết hạn), không thể cập nhật thanh toán.' });
    }
    if (order.orderStatus === 'completed' && paymentStatus === 'unpaid') {
      return res.status(400).json({ success: false, message: 'Đơn hàng đã hoàn thành, không thể chuyển về trạng thái chưa thanh toán.' });
    }

    if (paymentStatus === 'paid') {
      const cleanTxNo = paymentTransactionNo !== undefined ? String(paymentTransactionNo).trim() : '';
      if (order.paymentStatus === 'paid') {
        const shouldClearReview = !order.paymentReviewFlag || order.paymentReviewFlag === 'expired_uncertain_payment';
        const updatedPaid = dbStore.updateOrderPayment(order.id, {
          paymentTransactionNo: cleanTxNo,
          ...(shouldClearReview ? { paymentReviewFlag: '', paymentReviewNote: '' } : {})
        });
        return res.status(200).json({
          success: true,
          message: cleanTxNo
            ? `Đã cập nhật mã giao dịch "${cleanTxNo}" cho đơn ${order.orderCode}.`
            : `Đã xóa mã giao dịch khỏi đơn ${order.orderCode}.`,
          data: updatedPaid || dbStore.getOrderById(order.id)
        });
      }

      const confirmRes = dbStore.confirmOrderPaymentAtomic(order.id, {
        clearReview: true,
        paymentUpdates: {
          paymentMethod: order.paymentMethod || 'bank_transfer',
          paymentGateway: order.paymentGateway || 'admin_verified',
          ...(cleanTxNo ? { paymentTransactionNo: cleanTxNo } : {})
        }
      });
      return res.status(200).json({
        success: true,
        message: `Đã xác nhận thu tiền đơn ${order.orderCode} thành công! Đơn đã sẵn sàng ở Chờ duyệt.`,
        data: confirmRes.order || dbStore.getOrderById(order.id)
      });
    }

    const updated = dbStore.updateOrderPayment(order.id, {
      paymentStatus: 'unpaid',
      paidAt: null,
      paymentErrorMessage: '',
      ...(order.paymentMethod !== 'cod' && order.orderStatus === 'pending'
        ? { orderStatus: order.transferDeclaredAt ? 'reconciling' : 'awaiting_payment' }
        : {})
    });
    return res.status(200).json({
      success: true,
      message: `Đã chuyển đơn ${order.orderCode} về trạng thái chưa thanh toán.`,
      data: updated
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Lỗi cập nhật trạng thái thanh toán', error: error.message });
  }
};

module.exports = {
  createVnpayPayment,
  vnpayReturn,
  vnpayIpn,
  requestVnpayCardOtp,
  confirmVnpayCardPayment,
  declareVietqrTransfer,
  switchPaymentMethod,
  getPaymentStatus,
  cancelUnpaidOrder,
  vietqrWebhook,
  payosWebhook,
  adminUpdatePaymentStatus
};
