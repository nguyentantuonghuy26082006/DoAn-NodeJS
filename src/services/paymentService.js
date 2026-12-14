const crypto = require('crypto');
const otpStore = require('./otpStore');
const { generateSecureOrderCode, extractOrderCodeFromText } = require('../utils/orderCodeHelper');

const SUPPORTED_ATM_BANKS = [
  { code: 'TECHCOMBANK', name: 'Techcombank', shortName: 'Techcombank', bin: '970407', color: '#E11D48' },
  { code: 'VIETCOMBANK', name: 'Vietcombank', shortName: 'Vietcombank', bin: '970436', color: '#059669' },
  { code: 'BIDV', name: 'BIDV', shortName: 'BIDV', bin: '970418', color: '#0284C7' },
  { code: 'MBBANK', name: 'MB Bank', shortName: 'MBBank', bin: '970422', color: '#4338CA' },
  { code: 'ACB', name: 'Ngân hàng Á Châu (ACB)', shortName: 'ACB', bin: '970416', color: '#2563EB' },
  { code: 'VPBANK', name: 'VPBank', shortName: 'VPBank', bin: '970432', color: '#16A34A' },
  { code: 'VIETINBANK', name: 'VietinBank', shortName: 'VietinBank', bin: '970415', color: '#0369A1' },
  { code: 'TPBANK', name: 'TPBank', shortName: 'TPBank', bin: '970423', color: '#7C3AED' },
  { code: 'SACOMBANK', name: 'Sacombank', shortName: 'Sacombank', bin: '970403', color: '#0EA5E9' },
  { code: 'NCB', name: 'Ngân hàng Quốc Dân (NCB)', shortName: 'NCB', bin: '970419', color: '#1D4ED8' }
];

const VNPAY_BANK_CODE_ALIASES = {
  TCB: 'TECHCOMBANK',
  VCB: 'VIETCOMBANK'
};

function normalizeVnpayBankCode(bankCode = '') {
  const upper = String(bankCode || '').trim().toUpperCase();
  if (!upper) return '';
  return VNPAY_BANK_CODE_ALIASES[upper] || upper;
}

const VNPAY_RESPONSE_MESSAGES = {
  '00': 'Giao dịch thanh toán thành công.',
  '07': 'Trừ tiền thành công. Giao dịch bị nghi ngờ (liên quan tới lừa đảo, giao dịch bất thường).',
  '09': 'Thẻ/Tài khoản chưa đăng ký dịch vụ InternetBanking tại ngân hàng.',
  '10': 'Xác thực thông tin thẻ/tài khoản không đúng quá 3 lần.',
  '11': 'Đã hết hạn chờ thanh toán. Vui lòng thực hiện lại giao dịch.',
  '12': 'Thẻ/Tài khoản của khách hàng bị khóa.',
  '13': 'Mã OTP xác thực giao dịch không chính xác.',
  '24': 'Khách hàng đã hủy giao dịch thanh toán.',
  '51': 'Tài khoản không đủ số dư để thực hiện giao dịch.',
  '65': 'Tài khoản đã vượt quá hạn mức giao dịch trong ngày.',
  '75': 'Ngân hàng thanh toán đang bảo trì.',
  '79': 'Nhập sai mật khẩu thanh toán quá số lần quy định.',
  '97': 'Chữ ký xác thực giao dịch (SecureHash) không hợp lệ.',
  '99': 'Lỗi không xác định từ cổng thanh toán.'
};

const VNPAY_REFUND_MESSAGES = {
  '00': 'Yêu cầu hoàn tiền đã được VNPAY chấp nhận xử lý.',
  '02': 'Mã định danh kết nối (TMN Code) không hợp lệ.',
  '03': 'Dữ liệu gửi sang VNPAY không đúng định dạng.',
  '04': 'Không được phép thực hiện hoàn tiền (quá hạn hoặc số tiền hoàn vượt hạn mức giao dịch gốc).',
  '13': 'Chỉ được hoàn tiền các giao dịch đã thanh toán thành công.',
  '91': 'Không tìm thấy giao dịch gốc cần hoàn trên hệ thống VNPAY.',
  '94': 'Yêu cầu hoàn tiền bị trùng lặp (RequestId đã tồn tại trong ngày).',
  '95': 'Giao dịch này không thành công bên phía VNPAY nên không thể hoàn trả.',
  '97': 'Chữ ký xác thực hoàn tiền (SecureHash) không hợp lệ.',
  '98': 'Hệ thống VNPAY đang bận hoặc hết thời gian chờ.',
  '99': 'Lỗi không xác định khi gọi API hoàn tiền VNPAY.'
};

const VN_BANK_BINS = require('../../public/js/vn-banks');

function stripVietnameseForMatch(str = '') {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function resolveVietnamBankBin(bankName = '') {
  const clean = stripVietnameseForMatch(bankName);
  if (!clean) return null;

  if (/^\d{6}$/.test(clean)) {
    const byBin = VN_BANK_BINS.find(b => b.bin === clean);
    if (byBin) return byBin;
  }

  const exact = VN_BANK_BINS.find(
    b =>
      stripVietnameseForMatch(b.shortName) === clean ||
      stripVietnameseForMatch(b.code) === clean ||
      stripVietnameseForMatch(b.fullName) === clean ||
      (Array.isArray(b.aliases) && b.aliases.some(a => a === clean))
  );
  if (exact) return exact;

  // Prefer longest word-boundary alias match so short codes like "mb" don't shadow "cimb" or "mbv"
  let best = null;
  let bestLen = 0;
  for (const bank of VN_BANK_BINS) {
    const candidates = [
      stripVietnameseForMatch(bank.shortName),
      stripVietnameseForMatch(bank.code),
      ...(Array.isArray(bank.aliases) ? bank.aliases : [])
    ].filter(Boolean);
    for (const alias of candidates) {
      const escaped = alias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const re = new RegExp(`(?:^|\\s)${escaped}(?:$|\\s)`);
      if (re.test(clean) && alias.length > bestLen) {
        best = bank;
        bestLen = alias.length;
      }
    }
  }
  if (best) return best;

  return (
    VN_BANK_BINS.find(
      b =>
        stripVietnameseForMatch(b.fullName).includes(clean) ||
        (Array.isArray(b.aliases) && b.aliases.some(a => a.length >= 4 && clean.includes(a)))
    ) || null
  );
}

function toAsciiTransferText(str = '', maxLen = 50) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .replace(/[^A-Za-z0-9\s\-_]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function buildCustomerRefundVietQR({
  bankName = '',
  accountNumber = '',
  accountHolder = '',
  amount = 0,
  requestCode = '',
  orderCode = ''
} = {}) {
  const bankInfo = resolveVietnamBankBin(bankName);
  const accountNo = String(accountNumber || '').replace(/[^A-Za-z0-9]/g, '');
  const holder = normalizeAsciiName(accountHolder);
  const cleanAmount = Math.max(0, Math.round(Number(amount) || 0));
  const transferContent = toAsciiTransferText(
    `HOAN TIEN ${String(requestCode || '').trim()} ${String(orderCode || '').trim()}`,
    50
  );
  const supported = Boolean(bankInfo && accountNo.length >= 6);
  const qrImageUrl = supported
    ? `https://img.vietqr.io/image/${encodeURIComponent(bankInfo.bin)}-${encodeURIComponent(accountNo)}-compact2.png?amount=${cleanAmount}&addInfo=${encodeURIComponent(transferContent)}&accountName=${encodeURIComponent(holder)}`
    : '';

  return {
    supported,
    bankName: String(bankName || '').trim(),
    bankShortName: bankInfo ? bankInfo.shortName : String(bankName || '').trim(),
    bankBin: bankInfo ? bankInfo.bin : '',
    accountNumber: accountNo,
    accountHolder: holder || String(accountHolder || '').trim(),
    amount: cleanAmount,
    transferContent,
    qrImageUrl
  };
}

function getVietQRConfig() {
  const bankId = (process.env.VIETQR_BANK_ID || 'TCB').trim();
  const bankBin = (process.env.VIETQR_BANK_BIN || '970407').trim();
  const bankName = (process.env.VIETQR_BANK_NAME || 'Techcombank').trim();
  const accountNo = (process.env.VIETQR_ACCOUNT_NO || '59786666666666').replace(/\s+/g, '');
  const accountName = (process.env.VIETQR_ACCOUNT_NAME || 'NGUYEN TAN TUONG HUY').trim().toUpperCase();
  return {
    bankId,
    bankBin,
    bankName,
    accountNo,
    accountNoDisplay: formatAccountNumber(accountNo),
    accountName
  };
}

function formatAccountNumber(accNo) {
  const clean = String(accNo || '').replace(/\s+/g, '');
  return clean.replace(/(.{4})/g, '$1 ').trim();
}

function buildVietQRInfo(order) {
  const cfg = getVietQRConfig();
  const amount = Math.max(0, Math.round(Number(order?.totalAmount) || 0));
  const orderCode = String(order?.orderCode || '').trim();
  const transferContent = `ATELIER ${orderCode}`.trim();
  const qrImageUrl = `https://img.vietqr.io/image/${encodeURIComponent(cfg.bankBin)}-${encodeURIComponent(cfg.accountNo)}-qr_only.png?amount=${amount}&addInfo=${encodeURIComponent(transferContent)}&accountName=${encodeURIComponent(cfg.accountName)}`;

  return {
    ...cfg,
    amount,
    transferContent,
    qrImageUrl
  };
}

function generateUniqueDraftOrderCode(existingOrders = []) {
  return generateSecureOrderCode(existingOrders);
}

function resolveBaseUrl(req) {
  if (req && typeof req.get === 'function' && req.get('host')) {
    return `${req.protocol}://${req.get('host')}`;
  }
  return (process.env.APP_URL || 'http://localhost:3000').replace(/\/+$/, '');
}

function getVnpayConfig(req) {
  const baseUrl = resolveBaseUrl(req);
  const envTmnCode = (process.env.VNPAY_TMN_CODE || '').trim();
  const envSecret = (process.env.VNPAY_HASH_SECRET || '').trim();
  const isLiveVnpay = Boolean(envTmnCode && envSecret);
  const vnpUrl = isLiveVnpay
    ? (process.env.VNPAY_URL || 'https://sandbox.vnpayment.vn/paymentv2/vpcpay.html').trim()
    : `${baseUrl}/payment/vnpay-gateway`;
  let defaultApiUrl = 'https://pay.vnpay.vn/merchant_webapi/api/transaction';
  if (vnpUrl.includes('sandbox.vnpaytest.vn')) {
    defaultApiUrl = 'https://sandbox.vnpaytest.vn/merchant_webapi/api/transaction';
  } else if (vnpUrl.includes('sandbox.vnpayment.vn')) {
    defaultApiUrl = 'https://sandbox.vnpayment.vn/merchant_webapi/api/transaction';
  }
  const apiUrl = (process.env.VNPAY_API_URL || defaultApiUrl).trim();
  const isLocalFallbackAllowed =
    process.env.NODE_ENV !== 'production' ||
    String(process.env.VNPAY_ALLOW_LOCAL_GATEWAY || '').trim().toLowerCase() === 'true';

  const rawEnvReturnUrl = (process.env.VNPAY_RETURN_URL || '').trim();
  const reqHost = (req && typeof req.get === 'function' ? String(req.get('host') || '') : '').toLowerCase();
  const isReqLocal = !reqHost || reqHost.startsWith('localhost') || reqHost.startsWith('127.0.0.1');
  const isEnvReturnLocal = /^https?:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/i.test(rawEnvReturnUrl);
  const returnUrl = (rawEnvReturnUrl && !(isEnvReturnLocal && !isReqLocal))
    ? rawEnvReturnUrl
    : `${baseUrl}/api/payment/vnpay-return`;
  const isSandbox = vnpUrl.includes('sandbox.vnpaytest.vn') || vnpUrl.includes('sandbox.vnpayment.vn');
  const allowSandboxLocalReturnFallback =
    isLiveVnpay &&
    isSandbox &&
    String(process.env.VNPAY_STRICT_IPN_ONLY || '').trim().toLowerCase() !== 'true' &&
    String(process.env.VNPAY_SANDBOX_RETURN_FALLBACK || '').trim().toLowerCase() !== 'false';
  const rawEnableQr = String(process.env.VNPAY_ENABLE_QR || '').trim().toLowerCase();
  const enableVnpayQr = rawEnableQr === 'true'
    ? true
    : (rawEnableQr === 'false' ? false : !vnpUrl.includes('sandbox.vnpaytest.vn'));

  return {
    isLiveVnpay,
    isSandbox,
    allowSandboxLocalReturnFallback,
    enableVnpayQr,
    isLocalFallbackAllowed,
    tmnCode: isLiveVnpay ? envTmnCode : 'ATELIER_VNPAY',
    hashSecret: isLiveVnpay ? envSecret : (process.env.JWT_SECRET || 'atelier_vnpay_gateway_secret_2026'),
    vnpUrl,
    apiUrl,
    returnUrl
  };
}

function isVnpayMethodAvailable(req) {
  const cfg = getVnpayConfig(req);
  return cfg.isLiveVnpay || cfg.isLocalFallbackAllowed;
}

function isVnpayQrEnabled(req) {
  return getVnpayConfig(req).enableVnpayQr;
}

function formatVnpDate(dateInput = new Date()) {
  const base = new Date(dateInput);
  // VNPAY requires GMT+7 YYYYMMDDHHmmss
  const gmt7 = new Date(base.getTime() + (7 * 60 * 60 * 1000));
  const pad = n => String(n).padStart(2, '0');
  return [
    gmt7.getUTCFullYear(),
    pad(gmt7.getUTCMonth() + 1),
    pad(gmt7.getUTCDate()),
    pad(gmt7.getUTCHours()),
    pad(gmt7.getUTCMinutes()),
    pad(gmt7.getUTCSeconds())
  ].join('');
}

function sortAndEncodeVnpayParams(obj) {
  const sorted = {};
  Object.keys(obj || {})
    .filter(k => obj[k] !== undefined && obj[k] !== null && String(obj[k]) !== '')
    .sort()
    .forEach(key => {
      const encodedKey = encodeURIComponent(key);
      const encodedVal = encodeURIComponent(String(obj[key])).replace(/%20/g, '+');
      sorted[encodedKey] = encodedVal;
    });
  return sorted;
}

function buildVnpayQueryString(sortedParams) {
  return Object.keys(sortedParams)
    .map(k => `${k}=${sortedParams[k]}`)
    .join('&');
}

function signVnpayParams(rawParams, hashSecret) {
  const sorted = sortAndEncodeVnpayParams(rawParams);
  const signData = buildVnpayQueryString(sorted);
  const hmac = crypto.createHmac('sha512', String(hashSecret));
  const secureHash = hmac.update(Buffer.from(signData, 'utf-8')).digest('hex');
  return {
    sorted,
    signData,
    secureHash
  };
}

function verifyVnpaySignature(rawQuery, hashSecret) {
  const receivedHash = String(rawQuery?.vnp_SecureHash || '').toLowerCase();
  if (!receivedHash || !hashSecret) return false;

  const clone = { ...rawQuery };
  delete clone.vnp_SecureHash;
  delete clone.vnp_SecureHashType;

  const { secureHash } = signVnpayParams(clone, hashSecret);
  const expectedBuf = Buffer.from(secureHash.toLowerCase(), 'utf8');
  const actualBuf = Buffer.from(receivedHash, 'utf8');
  if (expectedBuf.length !== actualBuf.length) return false;
  return crypto.timingSafeEqual(expectedBuf, actualBuf);
}

function getClientIp(req) {
  if (!req) return '127.0.0.1';
  const fwd = req.headers?.['x-forwarded-for'];
  const raw = (typeof fwd === 'string' && fwd.split(',')[0].trim()) ||
    req.socket?.remoteAddress ||
    req.ip ||
    '127.0.0.1';
  const cleaned = raw === '::1' ? '127.0.0.1' : raw.replace(/^::ffff:/, '');
  if (!cleaned || cleaned.includes(':')) return '127.0.0.1';
  return cleaned;
}

function createVnpayPaymentUrl({ order, req, bankCode = '' }) {
  const cfg = getVnpayConfig(req);
  const now = new Date();
  const defaultExpireMs = now.getTime() + 15 * 60 * 1000;
  let expireAt = new Date(defaultExpireMs);
  if (order?.paymentExpiresAt) {
    const orderExpMs = Date.parse(order.paymentExpiresAt);
    if (!Number.isNaN(orderExpMs) && orderExpMs > now.getTime()) {
      expireAt = new Date(Math.min(defaultExpireMs, Math.max(now.getTime() + 60 * 1000, orderExpMs)));
    }
  }
  const uniqueSuffix = crypto.randomBytes(2).toString('hex').toUpperCase();
  const txnRef = `${order.orderCode}_${Date.now()}_${uniqueSuffix}`;
  const amount = Math.max(0, Math.round(Number(order.totalAmount) || 0)) * 100;

  const params = {
    vnp_Version: '2.1.0',
    vnp_Command: 'pay',
    vnp_TmnCode: cfg.tmnCode,
    vnp_Locale: 'vn',
    vnp_CurrCode: 'VND',
    vnp_TxnRef: txnRef,
    vnp_OrderInfo: `Thanh toan don hang ${order.orderCode}`,
    vnp_OrderType: 'other',
    vnp_Amount: amount,
    vnp_ReturnUrl: cfg.returnUrl,
    vnp_IpAddr: getClientIp(req),
    vnp_CreateDate: formatVnpDate(now),
    vnp_ExpireDate: formatVnpDate(expireAt)
  };

  const normalizedBank = normalizeVnpayBankCode(bankCode);
  if (normalizedBank) {
    params.vnp_BankCode = normalizedBank;
  }

  const { sorted, secureHash } = signVnpayParams(params, cfg.hashSecret);
  const query = `${buildVnpayQueryString(sorted)}&vnp_SecureHash=${secureHash}`;

  return {
    paymentUrl: `${cfg.vnpUrl}?${query}`,
    txnRef,
    vnpCreateDate: params.vnp_CreateDate,
    vnpExpireDate: params.vnp_ExpireDate,
    amountVnd: Math.max(0, Math.round(Number(order.totalAmount) || 0)),
    bankCode: normalizedBank
  };
}

function buildQueryDrPayload({ order, attempt, req }) {
  const cfg = getVnpayConfig(req);
  const now = new Date();
  const vnpRequestId = `REQ${Date.now()}${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
  const vnpVersion = '2.1.0';
  const vnpCommand = 'querydr';
  const vnpTmnCode = cfg.tmnCode;
  const vnpTxnRef = String(attempt?.txnRef || order?.orderCode || '').trim();
  const vnpTransactionDate = String(attempt?.vnpCreateDate || formatVnpDate(order?.createdAt || now));
  const vnpCreateDate = formatVnpDate(now);
  const vnpIpAddr = getClientIp(req);
  const vnpOrderInfo = `Kiem tra giao dich don hang ${order?.orderCode || vnpTxnRef}`;

  const hashData = [
    vnpRequestId,
    vnpVersion,
    vnpCommand,
    vnpTmnCode,
    vnpTxnRef,
    vnpTransactionDate,
    vnpCreateDate,
    vnpIpAddr,
    vnpOrderInfo
  ].join('|');

  const vnpSecureHash = crypto
    .createHmac('sha512', String(cfg.hashSecret))
    .update(Buffer.from(hashData, 'utf-8'))
    .digest('hex');

  return {
    vnp_RequestId: vnpRequestId,
    vnp_Version: vnpVersion,
    vnp_Command: vnpCommand,
    vnp_TmnCode: vnpTmnCode,
    vnp_TxnRef: vnpTxnRef,
    vnp_TransactionDate: vnpTransactionDate,
    vnp_CreateDate: vnpCreateDate,
    vnp_IpAddr: vnpIpAddr,
    vnp_OrderInfo: vnpOrderInfo,
    vnp_SecureHash: vnpSecureHash
  };
}

async function queryVnpayTransaction({ order, attempt, req }) {
  const cfg = getVnpayConfig(req);
  if (!cfg.isLiveVnpay) {
    return { supported: false, reason: 'local_gateway_mode' };
  }
  if (!attempt || !attempt.txnRef) {
    return { supported: true, ok: false, reason: 'missing_attempt' };
  }

  const payload = buildQueryDrPayload({ order, attempt, req });
  try {
    const res = await fetch(cfg.apiUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(8000)
    });
    const data = await res.json().catch(() => ({}));
    const responseCode = String(data?.vnp_ResponseCode || '');
    const transactionStatus = String(data?.vnp_TransactionStatus || '');
    const expectedAmountVnp = Math.round(Number(order?.totalAmount || 0) * 100);
    const respAmountVnp = data?.vnp_Amount !== undefined ? Math.round(Number(data.vnp_Amount)) : expectedAmountVnp;
    const amountValid = expectedAmountVnp === respAmountVnp;

    return {
      supported: true,
      ok: res.ok,
      responseCode,
      transactionStatus,
      amountValid,
      isPaid: responseCode === '00' && transactionStatus === '00' && amountValid,
      isPending: responseCode === '00' && transactionStatus === '01',
      isNotFound: responseCode === '91',
      isFailed: responseCode === '00' && !['00', '01'].includes(transactionStatus),
      transactionNo: String(data?.vnp_TransactionNo || ''),
      bankCode: String(data?.vnp_BankCode || attempt.bankCode || ''),
      payDate: String(data?.vnp_PayDate || ''),
      message: String(data?.vnp_Message || ''),
      raw: data
    };
  } catch (err) {
    return {
      supported: true,
      ok: false,
      reason: 'network_error',
      message: err.message
    };
  }
}

function resolvePaidVnpayAttempt(order) {
  if (!order) {
    return {
      txnRef: '',
      transactionNo: '0',
      vnpTransactionDate: formatVnpDate(new Date()),
      bankCode: '',
      subMethod: ''
    };
  }
  const attempts = Array.isArray(order.paymentAttempts) ? order.paymentAttempts : [];
  const txNoTarget = String(order.paymentTransactionNo || '').trim();
  const paidAttempt =
    attempts.find(a => a && a.status === 'paid') ||
    (txNoTarget ? attempts.find(a => a && String(a.transactionNo || '').trim() === txNoTarget) : null) ||
    (attempts.length > 0 ? attempts[attempts.length - 1] : null);

  return {
    txnRef: String((paidAttempt && paidAttempt.txnRef) || order.orderCode || '').trim(),
    transactionNo: String(order.paymentTransactionNo || (paidAttempt && paidAttempt.transactionNo) || '0').trim() || '0',
    vnpTransactionDate: String(
      (paidAttempt && (paidAttempt.vnpCreateDate || paidAttempt.payDate)) ||
        formatVnpDate(order.paidAt || order.createdAt || new Date())
    ).trim(),
    bankCode: String(order.paymentBankCode || (paidAttempt && paidAttempt.bankCode) || '').trim(),
    subMethod: String(order.paymentSubMethod || (paidAttempt && paidAttempt.subMethod) || '').trim()
  };
}

function buildVnpayRefundPayload({ order, refundAmount, requestCode = '', staffName = 'ADMIN', req = null } = {}) {
  const cfg = getVnpayConfig(req);
  const paidMeta = resolvePaidVnpayAttempt(order);
  const now = new Date();
  const cleanAmountVnd = Math.max(1000, Math.round(Number(refundAmount) || 0));
  const vnpAmount = cleanAmountVnd * 100;
  const orderTotal = Math.max(0, Math.round(Number(order && order.totalAmount) || 0));
  const priorRefunded = Math.max(0, Math.round(Number(order && order.refundedAmount) || 0));
  const vnpTransactionType = cleanAmountVnd >= orderTotal && priorRefunded === 0 ? '02' : '03';

  const vnpRequestId = `RF${Date.now()}${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
  const vnpVersion = '2.1.0';
  const vnpCommand = 'refund';
  const vnpTmnCode = cfg.tmnCode;
  const vnpTxnRef = paidMeta.txnRef || String(order?.orderCode || '').trim();
  const vnpTransactionNo = paidMeta.transactionNo || '0';
  const vnpTransactionDate = paidMeta.vnpTransactionDate;
  const vnpCreateBy = toAsciiTransferText(staffName || 'ADMIN', 40).replace(/\s+/g, '_') || 'ADMIN';
  const vnpCreateDate = formatVnpDate(now);
  const vnpIpAddr = getClientIp(req);
  const vnpOrderInfo =
    toAsciiTransferText(`Hoan tien ${requestCode} don ${order?.orderCode || vnpTxnRef}`, 120) ||
    `Hoan tien don ${order?.orderCode || vnpTxnRef}`;

  const hashData = [
    vnpRequestId,
    vnpVersion,
    vnpCommand,
    vnpTmnCode,
    vnpTransactionType,
    vnpTxnRef,
    String(vnpAmount),
    vnpTransactionNo,
    vnpTransactionDate,
    vnpCreateBy,
    vnpCreateDate,
    vnpIpAddr,
    vnpOrderInfo
  ].join('|');

  const vnpSecureHash = crypto
    .createHmac('sha512', String(cfg.hashSecret))
    .update(Buffer.from(hashData, 'utf-8'))
    .digest('hex');

  return {
    payload: {
      vnp_RequestId: vnpRequestId,
      vnp_Version: vnpVersion,
      vnp_Command: vnpCommand,
      vnp_TmnCode: vnpTmnCode,
      vnp_TransactionType: vnpTransactionType,
      vnp_TxnRef: vnpTxnRef,
      vnp_Amount: vnpAmount,
      vnp_TransactionNo: vnpTransactionNo,
      vnp_TransactionDate: vnpTransactionDate,
      vnp_CreateBy: vnpCreateBy,
      vnp_CreateDate: vnpCreateDate,
      vnp_IpAddr: vnpIpAddr,
      vnp_OrderInfo: vnpOrderInfo,
      vnp_SecureHash: vnpSecureHash
    },
    meta: {
      ...paidMeta,
      transactionType: vnpTransactionType,
      apiUrl: cfg.apiUrl,
      isLiveVnpay: cfg.isLiveVnpay,
      isSandbox: cfg.isSandbox,
      hashData
    }
  };
}

function verifyVnpayRefundResponseHash(data, hashSecret) {
  const receivedHash = String((data && data.vnp_SecureHash) || '').trim().toLowerCase();
  if (!receivedHash || !hashSecret) return false;
  const fields = [
    data.vnp_ResponseId,
    data.vnp_Command,
    data.vnp_ResponseCode,
    data.vnp_Message,
    data.vnp_TmnCode,
    data.vnp_TxnRef,
    data.vnp_Amount,
    data.vnp_BankCode,
    data.vnp_PayDate,
    data.vnp_TransactionNo,
    data.vnp_TransactionType,
    data.vnp_TransactionStatus,
    data.vnp_OrderInfo
  ].map(v => (v === undefined || v === null ? '' : String(v)));
  const expected = crypto
    .createHmac('sha512', String(hashSecret))
    .update(Buffer.from(fields.join('|'), 'utf-8'))
    .digest('hex')
    .toLowerCase();
  const expectedBuf = Buffer.from(expected, 'utf8');
  const actualBuf = Buffer.from(receivedHash, 'utf8');
  if (expectedBuf.length !== actualBuf.length) return false;
  return crypto.timingSafeEqual(expectedBuf, actualBuf);
}

async function executeVnpayRefund({
  order,
  refundAmount,
  requestCode = '',
  staffName = 'ADMIN',
  req = null
} = {}) {
  const cfg = getVnpayConfig(req);
  const { payload, meta } = buildVnpayRefundPayload({
    order,
    refundAmount,
    requestCode,
    staffName,
    req
  });

  if (!meta.isLiveVnpay || (order && order.paymentGateway === 'vnpay_local_gateway')) {
    return {
      ok: false,
      mode: 'unconfigured',
      responseCode: 'NOT_CONFIGURED',
      transactionType: meta.transactionType,
      txnRef: meta.txnRef,
      vnpRequestId: payload.vnp_RequestId,
      message:
        'Chưa cấu hình cổng VNPAY thật (Production). Vui lòng hoàn tiền thật bằng VietQR sang tài khoản ngân hàng của khách rồi nhập mã giao dịch hoàn để chốt sổ.'
    };
  }

  try {
    const res = await fetch(meta.apiUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(12000)
    });
    const rawText = await res.text();
    let data = null;
    try {
      data = rawText ? JSON.parse(rawText) : null;
    } catch (_) {
      data = null;
    }
    const isJson = Boolean(data && typeof data === 'object' && !Array.isArray(data) && Object.keys(data).length > 0);
    const responseCode = String((isJson && data.vnp_ResponseCode) || '').trim();
    const refundRef = String((isJson && (data.vnp_TransactionNo || data.vnp_ResponseId)) || payload.vnp_RequestId);
    const mode = meta.isSandbox ? 'vnpay_sandbox' : 'vnpay_live';

    if (res.ok && isJson && responseCode === '00') {
      if (data.vnp_SecureHash && !verifyVnpayRefundResponseHash(data, cfg.hashSecret)) {
        return {
          ok: false,
          mode,
          httpStatus: res.status,
          responseCode: '97',
          transactionType: meta.transactionType,
          txnRef: meta.txnRef,
          vnpRequestId: payload.vnp_RequestId,
          message: 'Chữ ký phản hồi (vnp_SecureHash) từ VNPAY không hợp lệ — hệ thống không tự động chốt hoàn tiền.'
        };
      }
      const txStatus = String(data.vnp_TransactionStatus || '').trim();
      if (txStatus === '02' || txStatus === '09') {
        return {
          ok: false,
          mode,
          httpStatus: res.status,
          responseCode: txStatus,
          transactionType: meta.transactionType,
          txnRef: meta.txnRef,
          vnpRequestId: payload.vnp_RequestId,
          message: `VNPAY phản hồi giao dịch hoàn trả bị lỗi hoặc bị từ chối (TransactionStatus ${txStatus}).`,
          raw: data
        };
      }
      return {
        ok: true,
        mode,
        responseCode: '00',
        transactionStatus: txStatus,
        transactionType: meta.transactionType,
        txnRef: meta.txnRef,
        vnpRequestId: payload.vnp_RequestId,
        refundRef,
        message: (data && data.vnp_Message) || VNPAY_REFUND_MESSAGES['00'],
        raw: data
      };
    }

    const errMsg = !isJson || res.status >= 500
      ? `Cổng VNPAY${meta.isSandbox ? ' Sandbox' : ''} trả lỗi máy chủ HTTP ${res.status} (tài khoản chưa mở quyền API Refund server-to-server). Vui lòng chuyển khoản thật cho khách bằng mã VietQR ở phía trên hoặc tạo lệnh hoàn trên VNPAY Merchant Portal, sau đó dán mã giao dịch hoàn vào khung bên dưới để chốt sổ.`
      : VNPAY_REFUND_MESSAGES[responseCode] ||
        (isJson && data.vnp_Message) ||
        'Cổng VNPAY từ chối yêu cầu hoàn tiền.';

    return {
      ok: false,
      mode,
      httpStatus: res.status,
      responseCode: responseCode || (res.ok ? '99' : `HTTP_${res.status}`),
      transactionType: meta.transactionType,
      txnRef: meta.txnRef,
      vnpRequestId: payload.vnp_RequestId,
      message: errMsg,
      raw: isJson ? data : { httpStatus: res.status, nonJsonPreview: rawText.slice(0, 120) }
    };
  } catch (err) {
    return {
      ok: false,
      mode: meta.isSandbox ? 'vnpay_sandbox' : 'vnpay_live',
      responseCode: '98',
      transactionType: meta.transactionType,
      txnRef: meta.txnRef,
      vnpRequestId: payload.vnp_RequestId,
      message: `Lỗi kết nối tới API hoàn tiền VNPAY: ${err.message}`
    };
  }
}

function isOrderPaymentExpired(order, gatewayQuery = null) {
  if (order && order.paymentExpiresAt) {
    const expMs = Date.parse(order.paymentExpiresAt);
    if (!Number.isNaN(expMs) && Date.now() > expMs) {
      return true;
    }
  }
  const vnpExp = String(gatewayQuery?.vnp_ExpireDate || '').trim();
  if (/^\d{14}$/.test(vnpExp)) {
    const nowGmt7 = formatVnpDate(new Date());
    if (vnpExp < nowGmt7) {
      return true;
    }
  }
  return false;
}

function buildVnpayReturnUrl({ order, txnRef, req, bankCode = 'TECHCOMBANK', cardType = 'ATM', responseCode = '00', transactionNo = '' }) {
  const cfg = getVnpayConfig(req);
  const txNo = transactionNo || (responseCode === '00' ? `VNP${Date.now().toString().slice(-8)}` : '0');
  const bankTranNo = responseCode === '00' ? `VNP${Math.floor(10000000 + Math.random() * 89999999)}` : '';
  const normalizedBank = normalizeVnpayBankCode(bankCode || 'TECHCOMBANK') || 'TECHCOMBANK';

  const returnParams = {
    vnp_Amount: Math.max(0, Math.round(Number(order.totalAmount) || 0)) * 100,
    vnp_BankCode: normalizedBank,
    vnp_CardType: String(cardType || 'ATM').toUpperCase(),
    vnp_OrderInfo: `Thanh toan don hang ${order.orderCode}`,
    vnp_PayDate: formatVnpDate(new Date()),
    vnp_ResponseCode: String(responseCode),
    vnp_TmnCode: cfg.tmnCode,
    vnp_TransactionNo: txNo,
    vnp_TransactionStatus: String(responseCode) === '00' ? '00' : '02',
    vnp_TxnRef: txnRef || order.orderCode
  };

  if (bankTranNo) {
    returnParams.vnp_BankTranNo = bankTranNo;
  }

  const { sorted, secureHash } = signVnpayParams(returnParams, cfg.hashSecret);
  return `${cfg.returnUrl}?${buildVnpayQueryString(sorted)}&vnp_SecureHash=${secureHash}`;
}

function extractOrderCodeFromTxnRef(txnRef) {
  if (!txnRef) return '';
  return String(txnRef).trim().split('_')[0];
}

function getVnpayResponseMessage(code) {
  return VNPAY_RESPONSE_MESSAGES[String(code)] || VNPAY_RESPONSE_MESSAGES['99'];
}

function normalizeAsciiName(str = '') {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .replace(/[^A-Za-z\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toUpperCase();
}

function passesLuhn(digits = '') {
  const clean = String(digits || '').replace(/\D/g, '');
  if (clean.length < 13) return false;
  let sum = 0;
  let alt = false;
  for (let i = clean.length - 1; i >= 0; i--) {
    let n = clean.charCodeAt(i) - 48;
    if (alt) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    sum += n;
    alt = !alt;
  }
  return sum % 10 === 0;
}

function maskEmailAddress(email = '') {
  const clean = String(email || '').trim();
  const parts = clean.split('@');
  if (parts.length !== 2) return '***@***';
  const [local, domain] = parts;
  const visible = local.length <= 3 ? local.slice(0, 1) : local.slice(0, 3);
  return `${visible}***@${domain}`;
}

function validateDomesticCardInput({ cardNumber, cardHolder, issueDate, bankCode = '', orderCustomerName = '' }) {
  const digits = String(cardNumber || '').replace(/\s+/g, '');
  if (!/^(9704|4|5)[0-9]{12,18}$/.test(digits) || !passesLuhn(digits)) {
    return {
      valid: false,
      code: '10',
      message: 'Số thẻ không hợp lệ hoặc không đạt kiểm tra chuẩn NAPAS / Luhn (16–19 chữ số).'
    };
  }

  const upperBank = normalizeVnpayBankCode(bankCode);
  const matchedBank = SUPPORTED_ATM_BANKS.find(b => b.code === upperBank);
  if (matchedBank && !digits.startsWith(matchedBank.bin)) {
    return {
      valid: false,
      code: '10',
      message: `Số thẻ không thuộc ngân hàng ${matchedBank.shortName} (đầu số BIN bắt buộc bắt đầu bằng ${matchedBank.bin}).`
    };
  }

  const rawHolder = String(cardHolder || '').trim().toUpperCase();
  const cleanHolder = normalizeAsciiName(rawHolder);
  if (cleanHolder.length < 3 || !/^[A-Z\s]+$/.test(rawHolder)) {
    return {
      valid: false,
      code: '10',
      message: 'Tên chủ thẻ phải viết chữ in hoa không dấu theo đúng mặt thẻ.'
    };
  }

  const cleanDate = String(issueDate || '').trim();
  const dateMatch = /^(0[1-9]|1[0-2])\/([0-9]{2})$/.exec(cleanDate);
  if (!dateMatch) {
    return {
      valid: false,
      code: '10',
      message: 'Ngày phát hành thẻ phải đúng định dạng MM/YY (ví dụ: 08/22).'
    };
  }

  const issueMonth = Number(dateMatch[1]);
  const issueYear = 2000 + Number(dateMatch[2]);
  const nowGmt7 = new Date(Date.now() + 7 * 60 * 60 * 1000);
  const curYear = nowGmt7.getUTCFullYear();
  const curMonth = nowGmt7.getUTCMonth() + 1;
  if (issueYear < 2005 || issueYear > curYear || (issueYear === curYear && issueMonth > curMonth)) {
    return {
      valid: false,
      code: '10',
      message: 'Ngày phát hành thẻ không hợp lệ (không thể vượt quá thời điểm hiện tại).'
    };
  }

  const normalizedCustomer = normalizeAsciiName(orderCustomerName);
  const holderMatchesOrder = !normalizedCustomer || cleanHolder === normalizedCustomer;
  const cardFingerprint = crypto
    .createHash('sha256')
    .update(`${digits}|${upperBank || 'VNBANK'}|${cleanHolder}|${cleanDate}`)
    .digest('hex');

  return {
    valid: true,
    cleanDigits: digits,
    maskedCard: `**** ${digits.slice(-4)}`,
    cleanHolder,
    cleanDate,
    bankName: matchedBank ? matchedBank.shortName : 'Ngân hàng nội địa',
    holderMatchesOrder,
    cardFingerprint
  };
}

// Server-side Dynamic One-Time Email OTP Challenge Store (MongoDB + RAM backed, 90s TTL, max 3 wrong attempts)
async function createPaymentOtpChallenge({ txnRef, order, cardValidation, targetEmail }) {
  const cleanTxnRef = String(txnRef || order?.orderCode || '').trim();
  const cleanEmail = String(targetEmail || '').trim().toLowerCase();
  const otp = String(crypto.randomInt(100000, 1000000)).padStart(6, '0');
  const otpRef = `OTP${Date.now().toString().slice(-6)}`;
  const ttlSeconds = 90;
  const expiresAt = Date.now() + ttlSeconds * 1000;

  const record = {
    otp,
    otpRef,
    txnRef: cleanTxnRef,
    orderCode: order?.orderCode || '',
    targetEmail: cleanEmail,
    maskedEmail: maskEmailAddress(cleanEmail),
    cardFingerprint: cardValidation.cardFingerprint,
    bankName: cardValidation.bankName,
    holderMatchesOrder: cardValidation.holderMatchesOrder,
    expiresAt,
    attempts: 0,
    maxAttempts: 3,
    locked: false
  };

  await otpStore.setChallenge(`payotp:${cleanTxnRef}`, 'payment_otp', record, expiresAt);

  return {
    otp,
    otpRef,
    maskedEmail: maskEmailAddress(cleanEmail),
    bankName: cardValidation.bankName,
    expiresInSeconds: ttlSeconds,
    maxAttempts: 3,
    holderMatchesOrder: cardValidation.holderMatchesOrder
  };
}

async function clearPaymentOtpChallenge(txnRef) {
  const cleanTxnRef = String(txnRef || '').trim();
  if (!cleanTxnRef) return;
  await otpStore.deleteChallenge(`payotp:${cleanTxnRef}`);
}

async function verifyPaymentOtpChallenge({ txnRef, otpInput, cardFingerprint }) {
  const cleanTxnRef = String(txnRef || '').trim();
  const key = `payotp:${cleanTxnRef}`;
  const stored = await otpStore.getChallenge(key);
  const ch = stored && stored.payload ? stored.payload : null;

  if (!ch) {
    return {
      valid: false,
      code: '99',
      message: 'Vui lòng bấm Gửi mã OTP qua Email trước khi xác nhận thanh toán.'
    };
  }
  if (ch.locked || ch.attempts >= ch.maxAttempts) {
    return {
      valid: false,
      locked: true,
      code: '10',
      attemptsRemaining: 0,
      message: 'Phiên xác thực đã bị khóa do nhập sai mã OTP quá 3 lần.'
    };
  }
  if (cardFingerprint && ch.cardFingerprint !== cardFingerprint) {
    return {
      valid: false,
      code: '10',
      message: 'Thông tin thẻ đã bị thay đổi sau khi nhận OTP. Vui lòng yêu cầu gửi lại mã OTP mới.'
    };
  }
  if (Date.now() > (stored.expiresAt || ch.expiresAt)) {
    await otpStore.deleteChallenge(key);
    return {
      valid: false,
      expired: true,
      code: '11',
      message: 'Mã OTP đã hết hiệu lực (90 giây). Vui lòng yêu cầu gửi lại mã mới.'
    };
  }

  const submitted = String(otpInput || '').trim();
  const matched = submitted.length === 6 && safeEqualStrings(submitted, ch.otp);
  if (!matched) {
    const nextAttempts = (Number(ch.attempts) || 0) + 1;
    const remaining = Math.max(0, ch.maxAttempts - nextAttempts);
    const updatedCh = {
      ...ch,
      attempts: nextAttempts,
      locked: remaining === 0
    };
    await otpStore.setChallenge(key, 'payment_otp', updatedCh, stored.expiresAt || ch.expiresAt);
    if (remaining === 0) {
      return {
        valid: false,
        locked: true,
        code: '10',
        attemptsRemaining: 0,
        message: 'Nhập sai mã OTP quá 3 lần! Giao dịch đã bị khóa để bảo vệ tài khoản.'
      };
    }
    return {
      valid: false,
      code: '13',
      attemptsRemaining: remaining,
      message: `Mã OTP không chính xác. Bạn còn ${remaining} lần thử trước khi phiên bị khóa.`
    };
  }

  await otpStore.deleteChallenge(key);
  return { valid: true };
}

function getPaymentMethodLabel(method, subMethod = '') {
  switch (method) {
    case 'cod':
      return 'Thanh toán khi nhận hàng (COD)';
    case 'bank_transfer':
      return `Chuyển khoản VietQR (${getVietQRConfig().bankName})`;
    case 'vnpay':
      return subMethod === 'vnpay_qr'
        ? 'Cổng VNPAY (VNPAY-QR)'
        : 'Cổng VNPAY / Thẻ ATM nội địa';
    case 'momo':
      return 'Ví điện tử MoMo';
    default:
      return 'Thanh toán khi nhận hàng (COD)';
  }
}

function signOrderPaymentToken(order) {
  if (!order || !order.orderCode) return '';
  const secret = process.env.JWT_SECRET || 'atelier_payment_token_secret_2026';
  const ts = order.createdAt ? new Date(order.createdAt).getTime() : 0;
  return crypto
    .createHmac('sha256', secret)
    .update(`${order.orderCode}:${ts}`)
    .digest('hex')
    .slice(0, 32);
}

function verifyOrderPaymentToken(order, token) {
  if (!order || !token) return false;
  const expected = signOrderPaymentToken(order);
  return safeEqualStrings(String(token).trim(), expected);
}

function safeEqualStrings(a, b) {
  const bufA = Buffer.from(String(a || ''), 'utf8');
  const bufB = Buffer.from(String(b || ''), 'utf8');
  if (bufA.length === 0 || bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function verifySepayWebhookAuth(req) {
  const configuredKey = (process.env.SEPAY_API_KEY || '').trim();
  if (!configuredKey) {
    return { configured: false, valid: false };
  }
  const authHeader = String(req.headers?.authorization || '').trim();
  let providedKey = String(req.headers?.['x-api-key'] || req.headers?.['x-sepay-apikey'] || '').trim();
  if (!providedKey && authHeader) {
    const match = /^(?:Apikey|Bearer)\s+(.+)$/i.exec(authHeader);
    providedKey = match ? match[1].trim() : authHeader;
  }
  return {
    configured: true,
    valid: safeEqualStrings(providedKey, configuredKey)
  };
}

function verifyPayosWebhookSignature(body) {
  const checksumKey = (process.env.PAYOS_CHECKSUM_KEY || '').trim();
  if (!checksumKey) {
    return { configured: false, valid: false };
  }
  const data = body?.data;
  const signature = String(body?.signature || '').toLowerCase();
  if (!data || typeof data !== 'object' || !signature) {
    return { configured: true, valid: false };
  }
  const dataQuery = Object.keys(data)
    .sort()
    .map(k => {
      let val = data[k];
      if (val === null || val === undefined || val === 'undefined' || val === 'null') val = '';
      else if (typeof val === 'object') val = JSON.stringify(val);
      return `${k}=${val}`;
    })
    .join('&');
  const expected = crypto.createHmac('sha256', checksumKey).update(dataQuery).digest('hex').toLowerCase();
  return {
    configured: true,
    valid: safeEqualStrings(signature, expected)
  };
}

function extractOrderCodeFromBankText(text = '', orderCodeHint = '') {
  return extractOrderCodeFromText(text, orderCodeHint);
}

function reconcileIncomingBankTransfer({
  dbStore,
  transferAmount,
  content = '',
  description = '',
  accountNumber = '',
  referenceCode = '',
  gatewaySource = 'sepay_webhook',
  orderCodeHint = ''
}) {
  const rawAmount = Number(transferAmount);
  if (!Number.isFinite(rawAmount) || rawAmount <= 0) {
    return { handled: false, reason: 'non_positive_amount', message: 'Bỏ qua giao dịch không phải tiền vào.' };
  }
  const receivedAmount = Math.round(rawAmount);

  const cfg = getVietQRConfig();
  const cleanIncomingAcc = String(accountNumber || '').replace(/\D/g, '');
  const cleanExpectedAcc = String(cfg.accountNo || '').replace(/\D/g, '');
  if (cleanIncomingAcc && cleanExpectedAcc && cleanIncomingAcc !== cleanExpectedAcc) {
    return { handled: false, reason: 'account_mismatch', message: 'Số tài khoản không thuộc cửa hàng.' };
  }

  const txRef = String(referenceCode || '').trim();
  if (txRef) {
    const dupOrder = (dbStore.data.orders || []).find(o =>
      (o.paymentTransactionNo && o.paymentTransactionNo === txRef) ||
      (Array.isArray(o.paymentAttempts) && o.paymentAttempts.some(a => a && (a.transactionNo === txRef || a.txnRef === txRef)))
    );
    if (dupOrder) {
      return { handled: true, duplicate: true, order: dupOrder, message: 'Giao dịch đã được đối soát trước đó.' };
    }
  }

  const orderCode = extractOrderCodeFromBankText(`${content} ${description}`, orderCodeHint);
  if (!orderCode) {
    return { handled: false, reason: 'no_order_code', message: 'Không tìm thấy mã đơn hàng trong nội dung chuyển khoản.' };
  }

  const order = dbStore.getOrderById(orderCode);
  if (!order) {
    return { handled: false, reason: 'order_not_found', orderCode, message: `Không tìm thấy đơn hàng ${orderCode}.` };
  }

  const fmtAmt = (val) => new Intl.NumberFormat('vi-VN').format(val);

  if (order.paymentStatus === 'paid') {
    if (!txRef || txRef !== order.paymentTransactionNo) {
      const dupRef = txRef || `DUP_${Date.now()}`;
      dbStore.flagOrderPaymentForReview(order.id, {
        flag: 'duplicate_paid',
        note: `Cảnh báo chuyển khoản trùng lần 2: nhận thêm ${fmtAmt(receivedAmount)}đ (Mã GD: ${txRef || 'N/A'}) sau khi đơn đã thanh toán (GD gốc: ${order.paymentTransactionNo || 'N/A'}). Cần kiểm tra hoàn tiền.`,
        txnRef: dupRef,
        attemptUpdates: {
          status: 'duplicate_paid',
          amount: receivedAmount,
          transactionNo: txRef,
          bankCode: cfg.bankId
        }
      });
      return {
        handled: true,
        alreadyPaid: true,
        duplicatePaymentFlagged: true,
        order: dbStore.getOrderById(order.id) || order,
        message: `Đơn hàng ${order.orderCode} đã thanh toán trước đó; đã gắn cờ cảnh báo chuyển khoản trùng lần 2.`
      };
    }
    return { handled: true, alreadyPaid: true, order, message: `Đơn hàng ${order.orderCode} đã thanh toán trước đó.` };
  }

  if (['cancelled', 'expired'].includes(order.orderStatus)) {
    const flag = order.orderStatus === 'expired' ? 'late_paid_after_expire' : 'late_paid_after_cancel';
    const lateRef = txRef || `LATE_${Date.now()}`;
    dbStore.flagOrderPaymentForReview(order.id, {
      flag,
      note: `Nhận chuyển khoản ${fmtAmt(receivedAmount)}đ (${txRef || 'Bank'}) sau khi đơn đã ${order.orderStatus === 'expired' ? 'hết hạn' : 'bị hủy'}. Cần kiểm tra hoàn tiền/khôi phục.`,
      txnRef: lateRef,
      attemptUpdates: {
        status: 'late_paid',
        amount: receivedAmount,
        transactionNo: txRef,
        bankCode: cfg.bankId
      }
    });
    return {
      handled: false,
      reason: order.orderStatus === 'expired' ? 'order_expired' : 'order_cancelled',
      order: dbStore.getOrderById(order.id) || order,
      message: `Đơn ${order.orderCode} đã ${order.orderStatus === 'expired' ? 'hết hạn' : 'bị hủy'} trước đó.`
    };
  }

  const requiredAmount = Math.round(Number(order.totalAmount) || 0);
  if (rawAmount < requiredAmount) {
    const shortAmount = Math.max(1, requiredAmount - receivedAmount);
    const fmtIn = fmtAmt(receivedAmount);
    const fmtReq = fmtAmt(requiredAmount);
    const fmtShort = fmtAmt(shortAmount);
    const msg = `Chuyển khoản thiếu tiền: nhận ${fmtIn}đ / cần ${fmtReq}đ (thiếu ${fmtShort}đ, Mã GD: ${txRef || 'N/A'}). Đơn đã chuyển sang Chờ đối soát.`;
    const underRef = txRef || `UNDERPAID_${Date.now()}`;

    dbStore.updateOrderPayment(order.id, {
      orderStatus: 'reconciling',
      reconcileReason: 'vietqr_underpaid',
      paymentExpiresAt: null,
      paymentErrorMessage: msg
    });
    dbStore.flagOrderPaymentForReview(order.id, {
      flag: 'vietqr_underpaid',
      note: msg,
      txnRef: underRef,
      attemptUpdates: {
        status: 'underpaid',
        amount: receivedAmount,
        transactionNo: txRef,
        bankCode: cfg.bankId
      }
    });

    return {
      handled: false,
      reason: 'underpaid',
      order: dbStore.getOrderById(order.id) || order,
      receivedAmount,
      requiredAmount,
      diffAmount: -shortAmount,
      message: msg
    };
  }

  if (rawAmount > requiredAmount) {
    const overAmount = Math.max(1, receivedAmount - requiredAmount);
    const fmtIn = fmtAmt(receivedAmount);
    const fmtReq = fmtAmt(requiredAmount);
    const fmtOver = fmtAmt(overAmount);
    const msg = `Chuyển khoản thừa tiền: nhận ${fmtIn}đ / cần ${fmtReq}đ (thừa ${fmtOver}đ, Mã GD: ${txRef || 'N/A'}). Đơn đã chuyển sang Chờ đối soát để Admin xác nhận và hoàn phần dư.`;
    const overRef = txRef || `OVERPAID_${Date.now()}`;

    dbStore.updateOrderPayment(order.id, {
      orderStatus: 'reconciling',
      reconcileReason: 'vietqr_overpaid',
      paymentExpiresAt: null,
      paymentErrorMessage: msg
    });
    dbStore.flagOrderPaymentForReview(order.id, {
      flag: 'vietqr_overpaid',
      note: msg,
      txnRef: overRef,
      attemptUpdates: {
        status: 'overpaid',
        amount: receivedAmount,
        transactionNo: txRef,
        bankCode: cfg.bankId
      }
    });

    return {
      handled: false,
      reason: 'overpaid',
      order: dbStore.getOrderById(order.id) || order,
      receivedAmount,
      requiredAmount,
      diffAmount: overAmount,
      message: msg
    };
  }

  const finalTxRef = txRef || `QR${Date.now().toString().slice(-8)}`;
  const confirmRes = dbStore.confirmOrderPaymentAtomic(order.id, {
    txnRef: finalTxRef,
    clearReview: true,
    paymentUpdates: {
      paymentMethod: 'bank_transfer',
      paymentSubMethod: 'vietqr',
      paymentGateway: gatewaySource,
      paymentBankCode: cfg.bankId,
      paymentTransactionNo: finalTxRef,
      paidAt: new Date().toISOString()
    }
  });
  const updated = confirmRes.order || dbStore.getOrderById(order.id);

  return {
    handled: true,
    matched: true,
    order: updated,
    message: `Đã tự động xác nhận thanh toán đơn ${order.orderCode}!`
  };
}

module.exports = {
  SUPPORTED_ATM_BANKS,
  VN_BANK_BINS,
  resolveVietnamBankBin,
  buildCustomerRefundVietQR,
  normalizeVnpayBankCode,
  isOrderPaymentExpired,
  getVietQRConfig,
  buildVietQRInfo,
  generateUniqueDraftOrderCode,
  getVnpayConfig,
  isVnpayMethodAvailable,
  isVnpayQrEnabled,
  getClientIp,
  signVnpayParams,
  verifyVnpaySignature,
  createVnpayPaymentUrl,
  buildQueryDrPayload,
  queryVnpayTransaction,
  resolvePaidVnpayAttempt,
  buildVnpayRefundPayload,
  verifyVnpayRefundResponseHash,
  executeVnpayRefund,
  buildVnpayReturnUrl,
  extractOrderCodeFromTxnRef,
  getVnpayResponseMessage,
  normalizeAsciiName,
  passesLuhn,
  maskEmailAddress,
  validateDomesticCardInput,
  createPaymentOtpChallenge,
  clearPaymentOtpChallenge,
  verifyPaymentOtpChallenge,
  getPaymentMethodLabel,
  signOrderPaymentToken,
  verifyOrderPaymentToken,
  verifySepayWebhookAuth,
  verifyPayosWebhookSignature,
  extractOrderCodeFromBankText,
  reconcileIncomingBankTransfer
};
