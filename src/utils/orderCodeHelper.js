const crypto = require('crypto');

const ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
const ORDER_CODE_REGEX = /^ORD-(?:[0-9]{5}|[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{8})$/i;

function isValidOrderCode(code = '') {
  return ORDER_CODE_REGEX.test(String(code || '').trim());
}

function generateSecureOrderCode(existingOrders = []) {
  const used = new Set(
    (existingOrders || [])
      .map(o => (o && o.orderCode ? String(o.orderCode).trim().toUpperCase() : ''))
      .filter(Boolean)
  );

  for (let attempt = 0; attempt < 64; attempt++) {
    const bytes = crypto.randomBytes(8);
    let suffix = '';
    for (let i = 0; i < 8; i++) {
      suffix += ALPHABET[bytes[i] & 31];
    }
    const code = `ORD-${suffix}`;
    if (!used.has(code)) {
      return code;
    }
  }
  throw new Error('Không thể tạo mã đơn hàng duy nhất.');
}

function extractOrderCodeFromText(text = '', orderCodeHint = '') {
  const combined = `${text || ''} ${orderCodeHint || ''}`.trim();
  const matchNew = /(?:^|[^A-Z0-9])ORD[-_\s]?([23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{8})(?=$|[^A-Z0-9])/i.exec(combined);
  if (matchNew) {
    return `ORD-${matchNew[1]}`.toUpperCase();
  }
  const matchConcatNew = /ATELIER[-_\s]*ORD[-_\s]?([23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{8})(?=$|[^A-Z0-9])/i.exec(combined);
  if (matchConcatNew) {
    return `ORD-${matchConcatNew[1]}`.toUpperCase();
  }
  const matchLegacy = /(?:^|[^A-Z0-9]|ATELIER[-_\s]*)ORD[-_\s]?(\d{5})(?=$|[^0-9])/i.exec(combined);
  if (matchLegacy) {
    return `ORD-${matchLegacy[1]}`.toUpperCase();
  }

  const cleanHint = String(orderCodeHint || '').trim();
  if (/^[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{8}$/i.test(cleanHint) || /^\d{5}$/.test(cleanHint)) {
    return `ORD-${cleanHint.toUpperCase()}`;
  }
  return '';
}

module.exports = {
  ALPHABET,
  ORDER_CODE_REGEX,
  isValidOrderCode,
  generateSecureOrderCode,
  extractOrderCodeFromText
};

