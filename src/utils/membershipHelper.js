/**
 * Helper tính toán cấp bậc thành viên (Membership Loyalty Tier) theo chi tiêu & số đơn hàng thực tế
 * 
 * HỆ THỐNG TIÊU CHUẨN KÉP ATELIER (DUAL-CRITERIA & ANTI-LOOPHOLE):
 * - Ngăn chặn tình trạng đặt spam các đơn giá rẻ để thăng hạng VIP.
 * - Yêu cầu cả 2 điều kiện: Tối thiểu số đơn thành công VÀ Tổng chi tiêu tích lũy.
 * 
 * 1. 🌱 Thành Viên Mới (New Member)     : 0 đơn hàng hoặc chưa đủ 1.000.000đ (Voucher chào mừng 10%)
 * 2. 🥈 Thành Viên Bạc (Silver Member)  : Tối thiểu 2 đơn VÀ Tích lũy >= 1.000.000đ
 * 3. 🌟 Thành Viên Vàng (Gold Member)    : Tối thiểu 4 đơn VÀ Tích lũy >= 3.000.000đ
 * 4. 👑 Thành Viên VIP (Platinum VIP)   : Tối thiểu 6 đơn VÀ Tích lũy >= 6.000.000đ (Hoặc chi tiêu lớn >= 8.000.000đ)
 */

const STANDARD_SHIPPING_FEE = 25000;
const DEFAULT_FREE_SHIP_THRESHOLD = 299000;
const TIER_ORDER = ['new', 'silver', 'gold', 'vip'];
const TIER_RANK = { none: 0, new: 0, silver: 1, gold: 2, vip: 3 };
const MIN_TIER_LABELS = {
  none: 'Mọi hạng thành viên',
  silver: 'Thành Viên Bạc trở lên',
  gold: 'Thành Viên Vàng trở lên',
  vip: 'Chỉ Thành Viên VIP'
};
const MEMBERSHIP_BENEFITS = {
  new: {
    discountPercent: 0,
    maxDiscount: 0,
    freeShipThreshold: DEFAULT_FREE_SHIP_THRESHOLD,
    standardShippingFee: STANDARD_SHIPPING_FEE
  },
  silver: {
    discountPercent: 3,
    maxDiscount: 100000,
    freeShipThreshold: 199000,
    standardShippingFee: STANDARD_SHIPPING_FEE
  },
  gold: {
    discountPercent: 5,
    maxDiscount: 200000,
    freeShipThreshold: 0,
    standardShippingFee: STANDARD_SHIPPING_FEE
  },
  vip: {
    discountPercent: 8,
    maxDiscount: 350000,
    freeShipThreshold: 0,
    standardShippingFee: STANDARD_SHIPPING_FEE
  },
  admin: {
    discountPercent: 0,
    maxDiscount: 0,
    freeShipThreshold: DEFAULT_FREE_SHIP_THRESHOLD,
    standardShippingFee: STANDARD_SHIPPING_FEE
  },
  manager: {
    discountPercent: 0,
    maxDiscount: 0,
    freeShipThreshold: DEFAULT_FREE_SHIP_THRESHOLD,
    standardShippingFee: STANDARD_SHIPPING_FEE
  },
  support: {
    discountPercent: 0,
    maxDiscount: 0,
    freeShipThreshold: DEFAULT_FREE_SHIP_THRESHOLD,
    standardShippingFee: STANDARD_SHIPPING_FEE
  }
};

function normalizeMinTier(val) {
  const clean = String(val || '').trim().toLowerCase();
  return ['silver', 'gold', 'vip'].includes(clean) ? clean : 'none';
}

function getTierRank(level) {
  const clean = String(level || '').trim().toLowerCase();
  return TIER_RANK[clean] || 0;
}

function getTierBenefits(levelOrTier) {
  const level = typeof levelOrTier === 'string'
    ? levelOrTier.trim().toLowerCase()
    : (levelOrTier && levelOrTier.level ? String(levelOrTier.level).trim().toLowerCase() : 'new');
  const src = MEMBERSHIP_BENEFITS[level] || MEMBERSHIP_BENEFITS.new;
  return { ...src };
}

function calculateMembershipCheckoutBenefits(tierOrLevel, subtotal = 0) {
  const numSubtotal = Math.max(0, Math.round(Number(subtotal) || 0));
  const tierNames = {
    new: 'Thành Viên Mới',
    silver: 'Thành Viên Bạc',
    gold: 'Thành Viên Vàng',
    vip: 'Thành Viên VIP',
    admin: 'Quản Trị Viên (Admin)',
    manager: 'Quản Lý Cửa Hàng (Manager)',
    support: 'Chăm Sóc Khách Hàng (Support)'
  };
  const level = typeof tierOrLevel === 'string'
    ? (tierOrLevel.trim().toLowerCase() || 'new')
    : (tierOrLevel && tierOrLevel.level ? String(tierOrLevel.level).trim().toLowerCase() : 'new');
  const tierName = (tierOrLevel && typeof tierOrLevel === 'object' && tierOrLevel.name)
    ? String(tierOrLevel.name)
    : (tierNames[level] || 'Thành Viên Mới');
  const benefits = (tierOrLevel && typeof tierOrLevel === 'object' && tierOrLevel.benefits)
    ? { ...getTierBenefits(level), ...tierOrLevel.benefits }
    : getTierBenefits(level);

  const memberDiscountPercent = Math.max(0, Number(benefits.discountPercent) || 0);
  const maxMemberDiscount = Math.max(0, Number(benefits.maxDiscount) || 0);
  const rawMemberDiscount = memberDiscountPercent > 0
    ? Math.round((numSubtotal * memberDiscountPercent) / 100)
    : 0;
  const cappedMemberDiscount = maxMemberDiscount > 0
    ? Math.min(rawMemberDiscount, maxMemberDiscount)
    : rawMemberDiscount;
  const memberDiscountAmount = Math.min(numSubtotal, cappedMemberDiscount);

  const freeShipThreshold = Math.max(0, Number(benefits.freeShipThreshold ?? DEFAULT_FREE_SHIP_THRESHOLD));
  const stdFee = Math.max(0, Number(benefits.standardShippingFee ?? STANDARD_SHIPPING_FEE));
  const shippingFee = (numSubtotal === 0 || freeShipThreshold === 0 || numSubtotal >= freeShipThreshold)
    ? 0
    : stdFee;
  const remainingForFreeShipping = freeShipThreshold === 0 ? 0 : Math.max(0, freeShipThreshold - numSubtotal);
  const shippingFreeByTier = Boolean(
    numSubtotal > 0 && shippingFee === 0 && numSubtotal < DEFAULT_FREE_SHIP_THRESHOLD && freeShipThreshold < DEFAULT_FREE_SHIP_THRESHOLD
  );

  return {
    level,
    tierName,
    memberDiscountPercent,
    maxMemberDiscount,
    memberDiscountAmount,
    freeShipThreshold,
    shippingFee,
    remainingForFreeShipping,
    shippingFreeByTier
  };
}

const getMembershipTier = (user, orders = []) => {
  if (!user) return null;

  // Nếu là Quản trị viên hệ thống
  if (user.role === 'admin') {
    return {
      level: 'admin',
      name: 'Quản Trị Viên (Admin)',
      shortName: 'ADMIN',
      badgeClass: 'badge-hot',
      color: '#D97706',
      bg: '#FEF3C7',
      ordersCount: 0,
      totalSpent: 0,
      nextTier: null,
      ordersNeeded: 0,
      spentNeeded: 0,
      progress: 100,
      hintText: 'Tài khoản Quản Trị Hệ Thống',
      privilege: 'Toàn quyền kiểm soát và phân quyền hệ thống',
      benefits: getTierBenefits('admin')
    };
  }

  // Nếu là Quản lý cửa hàng
  if (user.role === 'manager') {
    return {
      level: 'manager',
      name: 'Quản Lý Cửa Hàng (Manager)',
      shortName: 'MANAGER',
      badgeClass: 'badge-hot',
      color: '#4338CA',
      bg: '#EEF2FF',
      ordersCount: 0,
      totalSpent: 0,
      nextTier: null,
      ordersNeeded: 0,
      spentNeeded: 0,
      progress: 100,
      hintText: 'Quản lý kho hàng & vận hành kinh doanh',
      privilege: 'Quản lý sản phẩm, danh mục, đơn hàng & bài viết',
      benefits: getTierBenefits('manager')
    };
  }

  // Nếu là Nhân viên CSKH
  if (user.role === 'support') {
    return {
      level: 'support',
      name: 'Chăm Sóc Khách Hàng (Support)',
      shortName: 'SUPPORT',
      badgeClass: 'badge-hot',
      color: '#047857',
      bg: '#ECFDF5',
      ordersCount: 0,
      totalSpent: 0,
      nextTier: null,
      ordersNeeded: 0,
      spentNeeded: 0,
      progress: 100,
      hintText: 'Chuyên viên tư vấn & hỗ trợ khách hàng',
      privilege: 'Xử lý đơn hàng, duyệt đánh giá & phản hồi thư liên hệ',
      benefits: getTierBenefits('support')
    };
  }

  const { classifyOrder } = require('./orderWorkflow');
  const computeOrderNetSpent = (o) => {
    const grossPaid = Math.max(0, Number(o.finalTotal) || Number(o.totalAmount) || 0);
    const refunded = Math.max(0, Number(o.refundedAmount) || 0);
    return Math.max(0, grossPaid - refunded);
  };
  // Chỉ tính các đơn hàng ĐÃ HOÀN THÀNH & ĐÃ THANH TOÁN THỰC TẾ (loại bỏ đơn COD chờ duyệt chưa giao, hủy/hết hạn, hoặc hoàn tiền toàn bộ)
  const validOrders = orders.filter(o => {
    if (!o || o.isDeleted) return false;
    const wf = classifyOrder(o);
    if (wf.effectiveStatus !== 'completed' || !wf.isPaid) return false;
    if (String(o.refundStatus || '').toLowerCase() === 'full') return false;
    return computeOrderNetSpent(o) > 0;
  });
  const ordersCount = validOrders.length;
  const totalSpent = validOrders.reduce((sum, o) => sum + computeOrderNetSpent(o), 0);

  // HẠNG 4: THÀNH VIÊN VIP (Đã mua >= 6 đơn VÀ tích lũy >= 6.000.000đ, hoặc khách chi tiêu lớn >= 8.000.000đ)
  if ((ordersCount >= 6 && totalSpent >= 6000000) || totalSpent >= 8000000) {
    return {
      level: 'vip',
      name: 'Thành Viên VIP',
      shortName: 'VIP',
      badgeClass: 'badge-hot',
      color: '#D97706',
      bg: '#FEF3C7',
      ordersCount,
      totalSpent,
      nextTier: null,
      ordersNeeded: 0,
      spentNeeded: 0,
      progress: 100,
      hintText: 'Bạn đã đạt cấp bậc VIP cao nhất với mọi đặc quyền tối đa!',
      privilege: 'Giảm tự động 8% (tối đa 350K) • Freeship mọi đơn hàng • Voucher đặc quyền VIP',
      benefits: getTierBenefits('vip')
    };
  }

  // HẠNG 3: THÀNH VIÊN VÀNG (Đã mua >= 4 đơn VÀ tích lũy >= 3.000.000đ)
  if (ordersCount >= 4 && totalSpent >= 3000000) {
    const ordersNeeded = Math.max(0, 6 - ordersCount);
    const spentNeeded = Math.max(0, 6000000 - totalSpent);
    const orderProgress = Math.min(1, ordersCount / 6);
    const spentProgress = Math.min(1, totalSpent / 6000000);
    const progress = Math.min(99, Math.round(((orderProgress + spentProgress) / 2) * 100));

    let hintText = '';
    if (ordersNeeded > 0 && spentNeeded > 0) {
      hintText = `Cần thêm ${ordersNeeded} đơn hàng và tích lũy ${spentNeeded.toLocaleString('vi-VN')}đ nữa để lên VIP!`;
    } else if (spentNeeded > 0) {
      hintText = `Cần tích lũy thêm ${spentNeeded.toLocaleString('vi-VN')}đ nữa để lên VIP!`;
    } else {
      hintText = `Cần thêm ${ordersNeeded} đơn hàng nữa để lên VIP!`;
    }

    return {
      level: 'gold',
      name: 'Thành Viên Vàng',
      shortName: 'VÀNG',
      badgeClass: 'badge-gold',
      color: '#B45309',
      bg: '#FEF3C7',
      ordersCount,
      totalSpent,
      nextTier: 'Thành Viên VIP',
      ordersNeeded,
      spentNeeded,
      progress,
      hintText,
      privilege: 'Giảm tự động 5% (tối đa 200K) • Freeship mọi đơn hàng • Voucher hạng Vàng+',
      benefits: getTierBenefits('gold')
    };
  }

  // HẠNG 2: THÀNH VIÊN BẠC (Đã mua >= 2 đơn VÀ tích lũy >= 1.000.000đ)
  if (ordersCount >= 2 && totalSpent >= 1000000) {
    const ordersNeeded = Math.max(0, 4 - ordersCount);
    const spentNeeded = Math.max(0, 3000000 - totalSpent);
    const orderProgress = Math.min(1, ordersCount / 4);
    const spentProgress = Math.min(1, totalSpent / 3000000);
    const progress = Math.min(99, Math.round(((orderProgress + spentProgress) / 2) * 100));

    let hintText = '';
    if (ordersNeeded > 0 && spentNeeded > 0) {
      hintText = `Cần thêm ${ordersNeeded} đơn hàng và tích lũy ${spentNeeded.toLocaleString('vi-VN')}đ nữa để lên Vàng!`;
    } else if (spentNeeded > 0) {
      hintText = `Cần tích lũy thêm ${spentNeeded.toLocaleString('vi-VN')}đ nữa để lên Vàng!`;
    } else {
      hintText = `Cần thêm ${ordersNeeded} đơn hàng nữa để lên Vàng!`;
    }

    return {
      level: 'silver',
      name: 'Thành Viên Bạc',
      shortName: 'BẠC',
      badgeClass: 'badge-silver',
      color: '#1D4ED8',
      bg: '#EFF6FF',
      ordersCount,
      totalSpent,
      nextTier: 'Thành Viên Vàng',
      ordersNeeded,
      spentNeeded,
      progress,
      hintText,
      privilege: 'Giảm tự động 3% (tối đa 100K) • Freeship từ 199.000đ • Voucher hạng Bạc+',
      benefits: getTierBenefits('silver')
    };
  }

  // HẠNG 1: THÀNH VIÊN MỚI (Chưa đủ điều kiện Hạng Bạc)
  const ordersNeeded = Math.max(0, 2 - ordersCount);
  const spentNeeded = Math.max(0, 1000000 - totalSpent);
  const orderProgress = Math.min(1, ordersCount / 2);
  const spentProgress = Math.min(1, totalSpent / 1000000);
  const progress = Math.min(99, Math.round(((orderProgress + spentProgress) / 2) * 100));

  let hintText = '';
  if (ordersNeeded > 0 && spentNeeded > 0) {
    hintText = `Cần mua tối thiểu ${ordersNeeded} đơn hàng và đạt tích lũy 1.000.000đ để lên Thành Viên Bạc!`;
  } else if (spentNeeded > 0) {
    hintText = `Đã đủ số đơn, cần tích lũy thêm ${spentNeeded.toLocaleString('vi-VN')}đ nữa để lên Thành Viên Bạc!`;
  } else {
    hintText = `Cần thêm ${ordersNeeded} đơn hàng nữa để lên Thành Viên Bạc!`;
  }

  return {
    level: 'new',
    name: 'Thành Viên Mới',
    shortName: 'MỚI',
    badgeClass: 'badge-new',
    color: '#475569',
    bg: '#F1F5F9',
    ordersCount,
    totalSpent,
    nextTier: 'Thành Viên Bạc',
    ordersNeeded,
    spentNeeded,
    progress,
    hintText,
    privilege: 'Dùng voucher công khai • Freeship từ 299.000đ',
    benefits: getTierBenefits('new')
  };
};

module.exports = {
  STANDARD_SHIPPING_FEE,
  DEFAULT_FREE_SHIP_THRESHOLD,
  TIER_ORDER,
  TIER_RANK,
  MIN_TIER_LABELS,
  MEMBERSHIP_BENEFITS,
  normalizeMinTier,
  getTierRank,
  getTierBenefits,
  calculateMembershipCheckoutBenefits,
  getMembershipTier
};
