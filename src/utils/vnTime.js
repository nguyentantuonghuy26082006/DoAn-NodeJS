const VN_TIMEZONE = 'Asia/Ho_Chi_Minh';
const VN_OFFSET_MS = 7 * 60 * 60 * 1000;

function toValidDate(dateInput) {
  if (dateInput === null || dateInput === undefined || dateInput === '') return null;
  const d = dateInput instanceof Date ? dateInput : new Date(dateInput);
  return Number.isNaN(d.getTime()) ? null : d;
}

function formatVnDate(dateInput, extraOpts = {}) {
  const d = toValidDate(dateInput);
  if (!d) return '';
  return d.toLocaleDateString('vi-VN', {
    timeZone: VN_TIMEZONE,
    ...extraOpts
  });
}

function formatVnTime(dateInput, extraOpts = {}) {
  const d = toValidDate(dateInput);
  if (!d) return '';
  return d.toLocaleTimeString('vi-VN', {
    timeZone: VN_TIMEZONE,
    hour12: false,
    hour: '2-digit',
    minute: '2-digit',
    ...extraOpts
  });
}

function formatVnDateTime(dateInput, extraOpts = {}) {
  const d = toValidDate(dateInput);
  if (!d) return '';
  return d.toLocaleString('vi-VN', {
    timeZone: VN_TIMEZONE,
    hour12: false,
    ...extraOpts
  });
}

function toVnDateKey(dateInput) {
  const d = toValidDate(dateInput);
  if (!d) return '';
  const vn = new Date(d.getTime() + VN_OFFSET_MS);
  const yyyy = vn.getUTCFullYear();
  const mm = String(vn.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(vn.getUTCDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

function getVnDayStart(dateInput = new Date(), daysBack = 0) {
  const base = toValidDate(dateInput) || new Date();
  const vn = new Date(base.getTime() + VN_OFFSET_MS);
  const utcMidnight = Date.UTC(
    vn.getUTCFullYear(),
    vn.getUTCMonth(),
    vn.getUTCDate() - (Number(daysBack) || 0),
    0,
    0,
    0,
    0
  );
  return new Date(utcMidnight - VN_OFFSET_MS);
}

function fillVnDateRange(startKey, endKey) {
  if (!startKey || !endKey) return [];
  const [sy, sm, sd] = String(startKey).split('-').map(Number);
  const [ey, em, ed] = String(endKey).split('-').map(Number);
  if (!sy || !sm || !sd || !ey || !em || !ed) return [];

  const cur = new Date(Date.UTC(sy, sm - 1, sd));
  const end = new Date(Date.UTC(ey, em - 1, ed));
  const keys = [];
  while (cur <= end) {
    const yyyy = cur.getUTCFullYear();
    const mm = String(cur.getUTCMonth() + 1).padStart(2, '0');
    const dd = String(cur.getUTCDate()).padStart(2, '0');
    keys.push(`${yyyy}-${mm}-${dd}`);
    cur.setUTCDate(cur.getUTCDate() + 1);
  }
  return keys;
}

module.exports = {
  VN_TIMEZONE,
  VN_OFFSET_MS,
  formatVnDate,
  formatVnTime,
  formatVnDateTime,
  toVnDateKey,
  getVnDayStart,
  fillVnDateRange
};

