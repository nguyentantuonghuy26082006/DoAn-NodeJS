const dbStore = require('../../services/dbStore');
const returnRequestStore = require('../../services/returnRequestStore');
const paymentService = require('../../services/paymentService');
const { uploadReturnImages, resolveUploadedFileUrl } = require('../../middleware/upload');
const { classifyOrder } = require('../../utils/orderWorkflow');
const {
  normalizePhoneDigits,
  isOrderOwner,
  resolveAndVerifyTrackedOrder,
  maskPersonName,
  maskPhoneNumber
} = require('../../utils/orderTrackingHelper');

function setNoStore(res) {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
}

function handleStoreError(res, err, fallbackMsg = 'Lỗi xử lý yêu cầu đổi trả / bảo hành.') {
  const status = Number(err && err.statusCode) || 500;
  if (status >= 500) {
    console.error('[ReturnRequestController Error]:', err);
  }
  return res.status(status).json({
    success: false,
    code: (err && err.code) || undefined,
    message: (err && err.message) || fallbackMsg
  });
}

function findRawOrderByCode(orderCode = '') {
  const cleanCode = String(orderCode || '').trim().toUpperCase();
  if (!cleanCode) return null;
  const all = dbStore.getAllOrders ? dbStore.getAllOrders(false) : [];
  return (
    all.find(
      o => o && !o.isDeleted && o.orderCode && String(o.orderCode).trim().toUpperCase() === cleanCode
    ) || null
  );
}

function verifyCustomerOrderAccess(req, { orderCode = '', phone = '' } = {}) {
  const verification = resolveAndVerifyTrackedOrder({
    orderCode,
    phone,
    user: req.user || null
  });

  if (!verification.ok) {
    return verification;
  }

  const rawOrder = findRawOrderByCode(orderCode);
  if (!rawOrder || rawOrder.isDeleted) {
    return {
      ok: false,
      statusCode: 404,
      reason: 'not_found',
      message: 'Không tìm thấy đơn hàng.'
    };
  }

  const owner = isOrderOwner(rawOrder, req.user);
  return {
    ok: true,
    statusCode: 200,
    rawOrder,
    sanitizedOrder: verification.order,
    isOwner: owner
  };
}

function maskAccountDigits(acc = '') {
  const clean = String(acc || '').trim();
  if (!clean) return '';
  if (clean.length <= 4) return '****';
  return `${'*'.repeat(Math.max(4, clean.length - 4))}${clean.slice(-4)}`;
}

function sanitizeCustomerReturnForResponse(reqDoc, { isOwner = true } = {}) {
  if (!reqDoc) return null;
  if (isOwner) return reqDoc;
  return {
    ...reqDoc,
    customerName: maskPersonName(reqDoc.customerName),
    customerPhone: maskPhoneNumber(reqDoc.customerPhone),
    customerPhoneDigits: '',
    customerEmail: '',
    refundAccountNumber: maskAccountDigits(reqDoc.refundAccountNumber)
  };
}

function buildOrderSummarySnapshot(rawOrder) {
  if (!rawOrder) return null;
  const wf = classifyOrder(rawOrder);
  const vnpMeta =
    String(rawOrder.paymentMethod || '').toLowerCase() === 'vnpay'
      ? paymentService.resolvePaidVnpayAttempt(rawOrder)
      : null;
  return {
    id: rawOrder.id || '',
    orderCode: rawOrder.orderCode || '',
    orderStatus: wf.effectiveStatus,
    statusLabel: wf.statusLabel,
    paymentMethod: rawOrder.paymentMethod || 'cod',
    paymentStatus: rawOrder.paymentStatus || 'pending',
    paymentSubMethod: rawOrder.paymentSubMethod || (vnpMeta && vnpMeta.subMethod) || '',
    paymentSubMethodLabel: paymentService.getPaymentMethodLabel(
      rawOrder.paymentMethod || 'cod',
      rawOrder.paymentSubMethod || (vnpMeta && vnpMeta.subMethod) || ''
    ),
    paymentTransactionNo: rawOrder.paymentTransactionNo || (vnpMeta && vnpMeta.transactionNo !== '0' ? vnpMeta.transactionNo : '') || '',
    paymentBankCode: rawOrder.paymentBankCode || (vnpMeta && vnpMeta.bankCode) || '',
    paymentGateway: rawOrder.paymentGateway || '',
    vnpayTxnRef: vnpMeta ? vnpMeta.txnRef : '',
    paidAt: rawOrder.paidAt || null,
    subtotal: Math.max(0, Number(rawOrder.subtotal) || 0),
    discountAmount: Math.max(0, Number(rawOrder.discountAmount) || 0),
    voucherCode: rawOrder.voucherCode || '',
    shippingFee: Math.max(0, Number(rawOrder.shippingFee) || 0),
    totalAmount: Math.max(0, Number(rawOrder.totalAmount) || 0),
    refundStatus: rawOrder.refundStatus || 'none',
    refundedAmount: Math.max(0, Number(rawOrder.refundedAmount) || 0),
    customerName: rawOrder.customerName || '',
    customerPhone: rawOrder.customerPhone || '',
    customerEmail: rawOrder.customerEmail || '',
    shippingAddress: rawOrder.shippingAddress || '',
    createdAt: rawOrder.createdAt || null,
    completedAt: rawOrder.completedAt || null,
    items: Array.isArray(rawOrder.items) ? rawOrder.items : []
  };
}

// @desc    Upload up to 4 evidence images for return/warranty request
// @route   POST /api/returns/upload-evidence
const uploadEvidence = (req, res) => {
  setNoStore(res);

  const headerCode = req.headers['x-order-code'] || (req.query && req.query.orderCode) || '';
  const headerPhone = req.headers['x-order-phone'] || (req.query && req.query.phone) || '';

  if (headerCode) {
    const access = verifyCustomerOrderAccess(req, {
      orderCode: headerCode,
      phone: headerPhone
    });
    if (!access.ok) {
      return res.status(access.statusCode || 403).json({
        success: false,
        message: access.message || 'Không thể xác minh đơn hàng để tải ảnh minh chứng.'
      });
    }
    if (classifyOrder(access.rawOrder).effectiveStatus !== 'completed') {
      return res.status(400).json({
        success: false,
        message: 'Chỉ đơn hàng đã hoàn thành mới có thể tải ảnh minh chứng đổi trả / bảo hành.'
      });
    }
  } else if (!req.user || !req.user.id) {
    return res.status(401).json({
      success: false,
      message: 'Vui lòng đăng nhập hoặc xác minh Mã đơn hàng + SĐT trước khi tải ảnh minh chứng.'
    });
  }

  uploadReturnImages.array('images', 4)(req, res, err => {
    if (err) {
      return res.status(400).json({
        success: false,
        message:
          err.code === 'LIMIT_FILE_SIZE'
            ? 'Mỗi ảnh minh chứng tối đa 5MB.'
            : err.code === 'LIMIT_FILE_COUNT' || err.code === 'LIMIT_UNEXPECTED_FILE'
              ? 'Chỉ được tải lên tối đa 4 ảnh minh chứng.'
              : err.message || 'Không thể tải ảnh minh chứng.'
      });
    }

    const files = Array.isArray(req.files) ? req.files : [];
    if (files.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'Vui lòng chọn ít nhất 1 hình ảnh hợp lệ (.jpg, .png, .webp, .gif).'
      });
    }

    const urls = files.map(f => resolveUploadedFileUrl(f, 'returns')).filter(Boolean);
    return res.status(200).json({
      success: true,
      urls,
      message: `Đã tải lên ${urls.length} ảnh minh chứng.`
    });
  });
};

// @desc    Create a new return / exchange / warranty request for a completed order
// @route   POST /api/returns
const createReturnRequest = async (req, res) => {
  setNoStore(res);
  try {
    const body = req.body || {};
    const orderCode = String(body.orderCode || '').trim().toUpperCase();
    const phone = String(body.phone || body.customerPhone || '').trim();

    const access = verifyCustomerOrderAccess(req, { orderCode, phone });
    if (!access.ok) {
      return res.status(access.statusCode || 400).json({
        success: false,
        message: access.message
      });
    }

    const created = await returnRequestStore.createRequest({
      order: access.rawOrder,
      user: access.isOwner ? req.user : null,
      requestType: body.requestType,
      items: body.items,
      reasonCode: body.reasonCode,
      reasonDetail: body.reasonDetail,
      evidenceImages: body.evidenceImages,
      refundMethodPreference: body.refundMethodPreference,
      refundBankName: body.refundBankName,
      refundAccountNumber: body.refundAccountNumber,
      refundAccountHolder: body.refundAccountHolder
    });

    return res.status(201).json({
      success: true,
      message: `Đã gửi yêu cầu ${created.requestCode} thành công. Bộ phận CSKH sẽ phản hồi trong thời gian sớm nhất.`,
      data: sanitizeCustomerReturnForResponse(created, { isOwner: access.isOwner })
    });
  } catch (err) {
    return handleStoreError(res, err, 'Không thể tạo yêu cầu đổi trả / bảo hành.');
  }
};

// @desc    List logged-in customer's own return/warranty requests
// @route   GET /api/returns/my
const getMyReturnRequests = async (req, res) => {
  setNoStore(res);
  try {
    const requests = await returnRequestStore.getRequestsForUser(req.user.id);
    return res.status(200).json({
      success: true,
      data: requests
    });
  } catch (err) {
    return handleStoreError(res, err, 'Không thể tải danh sách yêu cầu đổi trả / bảo hành.');
  }
};

// @desc    Lookup return requests & eligibility for a verified completed order (member owner or guest orderCode + phone)
// @route   POST /api/returns/order-lookup
const lookupOrderReturns = async (req, res) => {
  setNoStore(res);
  try {
    const body = req.body || {};
    const orderCode = String(body.orderCode || '').trim().toUpperCase();
    const phone = String(body.phone || '').trim();

    const access = verifyCustomerOrderAccess(req, { orderCode, phone });
    if (!access.ok) {
      return res.status(access.statusCode || 400).json({
        success: false,
        message: access.message
      });
    }

    const rawOrder = access.rawOrder;
    const isCompleted = classifyOrder(rawOrder).effectiveStatus === 'completed';
    const requests = isCompleted ? await returnRequestStore.getRequestsForOrder(rawOrder.orderCode) : [];

    const eligibility = isCompleted
      ? {
          exchange: returnRequestStore.evaluateOrderEligibility(rawOrder, 'exchange'),
          return_refund: returnRequestStore.evaluateOrderEligibility(rawOrder, 'return_refund'),
          warranty: returnRequestStore.evaluateOrderEligibility(rawOrder, 'warranty')
        }
      : {
          exchange: { eligible: false, summary: 'Đơn hàng chưa hoàn thành.' },
          return_refund: { eligible: false, summary: 'Đơn hàng chưa hoàn thành.' },
          warranty: { eligible: false, summary: 'Đơn hàng chưa hoàn thành.' }
        };

    return res.status(200).json({
      success: true,
      canRequestReturn: isCompleted,
      order: access.sanitizedOrder,
      eligibility,
      requests: requests.map(r => sanitizeCustomerReturnForResponse(r, { isOwner: access.isOwner }))
    });
  } catch (err) {
    return handleStoreError(res, err, 'Không thể kiểm tra thông tin đổi trả / bảo hành của đơn hàng.');
  }
};

// @desc    Customer cancels a pending return request (member owner or verified guest)
// @route   PATCH /api/returns/:id/cancel
const cancelCustomerReturnRequest = async (req, res) => {
  setNoStore(res);
  try {
    const reqDoc = await returnRequestStore.getRequestById(req.params.id);
    if (!reqDoc) {
      return res.status(404).json({
        success: false,
        message: 'Không tìm thấy yêu cầu đổi trả / bảo hành.'
      });
    }

    const rawOrder = findRawOrderByCode(reqDoc.orderCode);
    const isMemberOwner = Boolean(
      req.user &&
        req.user.id &&
        ((reqDoc.userId && String(reqDoc.userId) === String(req.user.id)) ||
          (rawOrder && isOrderOwner(rawOrder, req.user)))
    );

    let isVerifiedGuest = false;
    if (!isMemberOwner) {
      const body = req.body || {};
      const bodyCode = String(body.orderCode || '').trim().toUpperCase();
      const bodyPhone = normalizePhoneDigits(body.phone || '');
      const targetPhoneDigits =
        reqDoc.customerPhoneDigits || (rawOrder ? normalizePhoneDigits(rawOrder.customerPhone) : '');
      if (
        bodyCode &&
        bodyCode === reqDoc.orderCode &&
        bodyPhone &&
        targetPhoneDigits &&
        bodyPhone === targetPhoneDigits
      ) {
        isVerifiedGuest = true;
      }
    }

    if (!isMemberOwner && !isVerifiedGuest) {
      return res.status(403).json({
        success: false,
        message: 'Bạn không có quyền hủy yêu cầu đổi trả / bảo hành này.'
      });
    }

    const updated = await returnRequestStore.cancelByCustomer(reqDoc.id, {
      actorId: req.user ? req.user.id : '',
      actorName: (req.user && req.user.name) || reqDoc.customerName || 'Khách hàng'
    });

    return res.status(200).json({
      success: true,
      message: `Đã hủy yêu cầu ${updated.requestCode}.`,
      data: sanitizeCustomerReturnForResponse(updated, { isOwner: isMemberOwner })
    });
  } catch (err) {
    return handleStoreError(res, err, 'Không thể hủy yêu cầu đổi trả / bảo hành.');
  }
};

// @desc    Admin summary counters for sidebar badge & KPI cards
// @route   GET /api/returns/admin/summary
const getAdminSummary = async (req, res) => {
  setNoStore(res);
  try {
    const summary = await returnRequestStore.getAdminSummary();
    return res.status(200).json({
      success: true,
      data: summary
    });
  } catch (err) {
    return handleStoreError(res, err, 'Không thể tải thống kê đổi trả / bảo hành.');
  }
};

// @desc    Admin list return/warranty requests
// @route   GET /api/returns/admin
const listAdminReturns = async (req, res) => {
  setNoStore(res);
  try {
    const { status, requestType, search, page, limit } = req.query || {};
    const result = await returnRequestStore.listAdminRequests({
      status,
      requestType,
      search,
      page,
      limit
    });

    const enriched = result.requests.map(r => {
      const parentOrder = findRawOrderByCode(r.orderCode);
      return {
        ...r,
        orderSummary: buildOrderSummarySnapshot(parentOrder)
      };
    });

    return res.status(200).json({
      success: true,
      data: enriched,
      pagination: result.pagination,
      stats: result.stats
    });
  } catch (err) {
    return handleStoreError(res, err, 'Không thể tải danh sách yêu cầu đổi trả / bảo hành.');
  }
};

function buildRefundVietQRForDoc(reqDoc) {
  if (!reqDoc || reqDoc.requestType !== 'return_refund' || !reqDoc.refundBankName || !reqDoc.refundAccountNumber) {
    return null;
  }
  return paymentService.buildCustomerRefundVietQR({
    bankName: reqDoc.refundBankName,
    accountNumber: reqDoc.refundAccountNumber,
    accountHolder: reqDoc.refundAccountHolder,
    amount: reqDoc.refundStatus === 'refunded' ? reqDoc.refundAmount : reqDoc.estimatedRefundAmount,
    requestCode: reqDoc.requestCode,
    orderCode: reqDoc.orderCode
  });
}

// @desc    Admin get return request detail + parent order info
// @route   GET /api/returns/admin/:id
const getAdminReturnDetail = async (req, res) => {
  setNoStore(res);
  try {
    const reqDoc = await returnRequestStore.getRequestById(req.params.id);
    if (!reqDoc) {
      return res.status(404).json({
        success: false,
        message: 'Không tìm thấy yêu cầu đổi trả / bảo hành.'
      });
    }
    const parentOrder = findRawOrderByCode(reqDoc.orderCode) || dbStore.getOrderById(reqDoc.orderId);
    const refundVietQR = buildRefundVietQRForDoc(reqDoc);

    return res.status(200).json({
      success: true,
      data: {
        ...reqDoc,
        refundVietQR,
        orderSummary: buildOrderSummarySnapshot(parentOrder)
      }
    });
  } catch (err) {
    return handleStoreError(res, err, 'Không thể tải chi tiết yêu cầu.');
  }
};

// @desc    Admin save or update customer bank account on an open return_refund RMA to generate VietQR
// @route   PATCH /api/returns/admin/:id/refund-account
const updateAdminRefundAccount = async (req, res) => {
  setNoStore(res);
  try {
    const body = req.body || {};
    const updated = await returnRequestStore.updateRefundAccount(req.params.id, {
      refundBankName: body.refundBankName,
      refundAccountNumber: body.refundAccountNumber,
      refundAccountHolder: body.refundAccountHolder,
      staffUser: req.user
    });
    const parentOrder = findRawOrderByCode(updated.orderCode) || dbStore.getOrderById(updated.orderId);
    const refundVietQR = buildRefundVietQRForDoc(updated);

    return res.status(200).json({
      success: true,
      message: `Đã lưu tài khoản ngân hàng và tạo mã VietQR cho phiếu ${updated.requestCode}.`,
      data: {
        ...updated,
        refundVietQR,
        orderSummary: buildOrderSummarySnapshot(parentOrder)
      }
    });
  } catch (err) {
    return handleStoreError(res, err, 'Không thể cập nhật tài khoản nhận hoàn tiền.');
  }
};

// @desc    Admin / staff approve, reject (with reason), or complete a return request
// @route   PATCH /api/returns/admin/:id/status
const updateAdminReturnStatus = async (req, res) => {
  setNoStore(res);
  try {
    const body = req.body || {};
    const updated = await returnRequestStore.updateRequestStatus(req.params.id, {
      status: body.status,
      adminNote: body.adminNote,
      rejectReason: body.rejectReason,
      resolutionNote: body.resolutionNote,
      refundAmount: body.refundAmount,
      refundChannel: body.refundChannel,
      refundTransactionRef: body.refundTransactionRef,
      staffUser: req.user
    });

    return res.status(200).json({
      success: true,
      message: `Đã cập nhật trạng thái phiếu ${updated.requestCode} thành "${updated.statusLabel}".`,
      data: updated
    });
  } catch (err) {
    return handleStoreError(res, err, 'Không thể cập nhật trạng thái yêu cầu.');
  }
};

// @desc    Admin / staff trigger VNPAY 2.1.0 Refund API directly & auto-complete RMA on success
// @route   POST /api/returns/admin/:id/vnpay-refund
const executeAdminVnpayRefund = async (req, res) => {
  setNoStore(res);
  try {
    const reqDoc = await returnRequestStore.getRequestById(req.params.id);
    if (!reqDoc) {
      return res.status(404).json({
        success: false,
        message: 'Không tìm thấy yêu cầu đổi trả / bảo hành.'
      });
    }
    if (reqDoc.requestType !== 'return_refund') {
      return res.status(400).json({
        success: false,
        message: 'Chỉ phiếu Trả hàng hoàn tiền mới hỗ trợ gửi lệnh hoàn tiền VNPAY.'
      });
    }
    if (reqDoc.status !== 'approved') {
      return res.status(409).json({
        success: false,
        code: 'APPROVE_REQUIRED_FIRST',
        message: 'Cần duyệt yêu cầu trước khi gửi lệnh hoàn tiền qua VNPAY.'
      });
    }

    const parentOrder = findRawOrderByCode(reqDoc.orderCode) || dbStore.getOrderById(reqDoc.orderId);
    if (!parentOrder) {
      return res.status(404).json({
        success: false,
        message: 'Không tìm thấy đơn hàng gốc để đối chiếu giao dịch VNPAY.'
      });
    }
    if (String(parentOrder.paymentMethod || '').toLowerCase() !== 'vnpay') {
      return res.status(400).json({
        success: false,
        code: 'NOT_VNPAY_ORDER',
        message: 'Đơn hàng gốc không thanh toán qua cổng VNPAY.'
      });
    }

    const body = req.body || {};
    const remainingRefundable = Math.max(
      0,
      Math.round((Number(parentOrder.totalAmount) || 0) - (Number(parentOrder.refundedAmount) || 0))
    );
    const refundAmount =
      body.refundAmount !== undefined && body.refundAmount !== null && String(body.refundAmount).trim() !== ''
        ? Math.round(Number(body.refundAmount))
        : reqDoc.estimatedRefundAmount;

    if (!Number.isFinite(refundAmount) || refundAmount <= 0) {
      return res.status(400).json({
        success: false,
        code: 'INVALID_REFUND_AMOUNT',
        message: 'Số tiền hoàn phải lớn hơn 0.'
      });
    }
    if (refundAmount > remainingRefundable) {
      return res.status(400).json({
        success: false,
        code: 'REFUND_EXCEEDS_ORDER_TOTAL',
        message: `Số tiền hoàn (${new Intl.NumberFormat('vi-VN').format(refundAmount)}đ) vượt quá số dư còn có thể hoàn (${new Intl.NumberFormat('vi-VN').format(remainingRefundable)}đ).`
      });
    }

    const vnpRes = await paymentService.executeVnpayRefund({
      order: parentOrder,
      refundAmount,
      requestCode: reqDoc.requestCode,
      staffName: (req.user && (req.user.name || req.user.email)) || 'ADMIN',
      req
    });

    if (!vnpRes.ok) {
      return res.status(400).json({
        success: false,
        code: 'VNPAY_REFUND_FAILED',
        vnpResponseCode: vnpRes.responseCode,
        vnpay: vnpRes,
        message: `VNPAY (${vnpRes.responseCode}): ${vnpRes.message}`
      });
    }

    const typeLabel = vnpRes.transactionType === '02' ? 'toàn phần' : 'một phần';
    const modeLabel = vnpRes.mode === 'vnpay_sandbox' ? 'VNPAY Sandbox' : 'VNPAY Production';
    const defaultNote = `Hoàn tiền qua VNPAY (${typeLabel} • ${modeLabel}) thành công: ${new Intl.NumberFormat('vi-VN').format(refundAmount)}đ. Mã GD hoàn: ${vnpRes.refundRef} (TxnRef gốc: ${vnpRes.txnRef || '—'}).`;

    const updated = await returnRequestStore.updateRequestStatus(reqDoc.id, {
      status: 'completed',
      refundAmount,
      refundChannel: 'vnpay_refund',
      refundTransactionRef: vnpRes.refundRef,
      resolutionNote: String(body.resolutionNote || '').trim() || defaultNote,
      staffUser: req.user
    });

    return res.status(200).json({
      success: true,
      message: `${vnpRes.message} Phiếu ${updated.requestCode} đã hoàn tất.`,
      vnpay: vnpRes,
      data: updated
    });
  } catch (err) {
    return handleStoreError(res, err, 'Không thể gửi lệnh hoàn tiền qua VNPAY.');
  }
};

// @desc    Admin / Manager delete a return request record
// @route   DELETE /api/returns/admin/:id
const deleteAdminReturn = async (req, res) => {
  setNoStore(res);
  try {
    const removed = await returnRequestStore.deleteRequest(req.params.id);
    return res.status(200).json({
      success: true,
      message: `Đã xóa phiếu ${removed.requestCode}.`,
      data: { id: removed.id, requestCode: removed.requestCode }
    });
  } catch (err) {
    return handleStoreError(res, err, 'Không thể xóa phiếu đổi trả / bảo hành.');
  }
};

module.exports = {
  uploadEvidence,
  createReturnRequest,
  getMyReturnRequests,
  lookupOrderReturns,
  cancelCustomerReturnRequest,
  getAdminSummary,
  listAdminReturns,
  getAdminReturnDetail,
  updateAdminReturnStatus,
  updateAdminRefundAccount,
  executeAdminVnpayRefund,
  deleteAdminReturn
};

