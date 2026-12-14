const dbStore = require('./dbStore');
const { getMembershipTier, getTierRank, normalizeMinTier, MIN_TIER_LABELS } = require('../utils/membershipHelper');

/**
 * Service Quản Lý & Xác Thực Mã Giảm Giá / Voucher Độc Lập (8 Tầng Nghiệp Vụ)
 * Đảm bảo tính toàn vẹn dữ liệu giữa Storefront (/cart, /checkout) và Backend API (/api/orders).
 */
class VoucherService {
  _normalizePhone(phone) {
    if (!phone) return '';
    let clean = String(phone).trim().replace(/[^\d+]/g, '');
    if (clean.startsWith('+84')) clean = '0' + clean.slice(3);
    else if (clean.startsWith('84') && clean.length >= 11) clean = '0' + clean.slice(2);
    return clean;
  }

  _resolveCustomerIdentities({ user = null, userId = null, email = '', phone = '' } = {}) {
    let resolvedUser = user;
    if (!resolvedUser && userId) {
      resolvedUser = dbStore.findUserByIdExact
        ? dbStore.findUserByIdExact(userId)
        : (dbStore.findUserById ? dbStore.findUserById(userId) : null);
    }

    const userIds = new Set();
    if (userId) userIds.add(String(userId).trim());
    if (resolvedUser) {
      if (resolvedUser.id) userIds.add(String(resolvedUser.id).trim());
      if (resolvedUser._id) userIds.add(String(resolvedUser._id).trim());
    }

    const emails = new Set();
    const cleanEmail = String(email || '').trim().toLowerCase();
    if (cleanEmail) emails.add(cleanEmail);
    if (resolvedUser && resolvedUser.email) {
      const ue = String(resolvedUser.email).trim().toLowerCase();
      if (ue) emails.add(ue);
    }

    const phones = new Set();
    const cleanPhone = this._normalizePhone(phone);
    if (cleanPhone) phones.add(cleanPhone);
    if (resolvedUser && resolvedUser.phone) {
      const up = this._normalizePhone(resolvedUser.phone);
      if (up) phones.add(up);
    }

    return { resolvedUser, cleanEmail, cleanPhone, userIds, emails, phones };
  }

  _resolveUserTier(resolvedUser) {
    if (!resolvedUser || !resolvedUser.id) return null;
    const userOrders = typeof dbStore.getOrdersByUserId === 'function'
      ? dbStore.getOrdersByUserId(resolvedUser.id)
      : [];
    return getMembershipTier(resolvedUser, userOrders);
  }

  /**
   * Đếm số lượt khách hàng hiện tại đã sử dụng một mã voucher (chỉ bỏ qua đơn đã hủy).
   * Bao gồm cả đơn đã hoàn thành chuyển vào lưu trữ/thùng rác để tránh lách giới hạn lượt.
   */
  getCustomerVoucherUsage(code, identityParams = {}) {
    const rawCode = String(code || '').trim().toUpperCase();
    if (!rawCode) return { usedCount: 0, subscriberUsed: false, subscriberUsedAt: null };

    const { resolvedUser, userIds, emails, phones } = this._resolveCustomerIdentities(identityParams);
    let usedCount = 0;

    if (userIds.size > 0 || emails.size > 0 || phones.size > 0) {
      const allOrders = dbStore.getAllOrders ? dbStore.getAllOrders(true) : (dbStore.data.orders || []);
      usedCount = allOrders.filter(o => {
        if (['cancelled', 'expired'].includes(o.orderStatus)) return false;
        if (String(o.voucherCode || '').trim().toUpperCase() !== rawCode) return false;

        const matchUser = (o.userId && userIds.has(String(o.userId).trim())) ||
          (o.user && userIds.has(String(o.user).trim()));
        const orderEmail = String(o.customerEmail || '').trim().toLowerCase();
        const matchEmail = orderEmail && emails.has(orderEmail);
        const orderPhone = this._normalizePhone(o.customerPhone);
        const matchPhone = orderPhone && phones.has(orderPhone);

        return matchUser || matchEmail || matchPhone;
      }).length;
    }

    let subscriberUsed = false;
    let subscriberUsedAt = null;
    const accountEmail = String((resolvedUser && resolvedUser.email) || '').trim().toLowerCase();
    if (rawCode === 'ATELIER100' && resolvedUser && accountEmail && dbStore.getSubscriberByEmail) {
      const sub = dbStore.getSubscriberByEmail(accountEmail);
      if (sub && sub.isVoucherUsed) {
        subscriberUsed = true;
        subscriberUsedAt = sub.voucherUsedAt || null;
        usedCount = Math.max(usedCount, 1);
      }
    }

    return { usedCount, subscriberUsed, subscriberUsedAt };
  }

  /**
   * Lấy danh sách mã ưu đãi khả dụng riêng cho khách hàng hiện tại.
   * Tự động ẩn các mã mà khách hàng đã dùng hết số lượt cho phép (perUserLimit / ATELIER100).
   */
  getAvailableVouchersForCustomer({ user = null, userId = null, email = '', phone = '' } = {}) {
    const baseList = dbStore.getPublicAvailableVouchers();
    const { resolvedUser } = this._resolveCustomerIdentities({ user, userId, email, phone });
    const accountEmail = String((resolvedUser && resolvedUser.email) || '').trim().toLowerCase();
    const userTier = this._resolveUserTier(resolvedUser);
    const userTierRank = getTierRank(userTier && userTier.level);

    const visibleList = [];
    for (const v of baseList) {
      const perUserLimit = Math.max(0, Number(v.perUserLimit) || 0);
      const audience = v.targetAudience || 'all';
      const minTier = normalizeMinTier(v.minTier);
      const minTierLabel = MIN_TIER_LABELS[minTier] || '';
      const tierLocked = minTier !== 'none' && (!resolvedUser || userTierRank < getTierRank(minTier));
      const requiresTier = tierLocked ? minTier : '';

      if (audience === 'subscriber') {
        if (!resolvedUser) {
          visibleList.push({
            ...v,
            minTier,
            minTierLabel,
            requiresTier,
            userUsedCount: 0,
            remainingUserUses: perUserLimit > 0 ? perUserLimit : null,
            requiresLogin: true,
            isEligibleSubscriber: false,
            requiresSubscriber: false
          });
          continue;
        }

        const usage = this.getCustomerVoucherUsage(v.code, {
          user: resolvedUser,
          userId,
          email: accountEmail,
          phone
        });

        // Nếu là mã chào mừng ATELIER100 và subscriber đã sử dụng -> ẩn khỏi danh sách
        if (v.code === 'ATELIER100' && usage.subscriberUsed) {
          continue;
        }

        // Nếu giới hạn lượt mỗi khách và khách đã dùng đủ -> ẩn khỏi danh sách
        if (perUserLimit > 0 && usage.usedCount >= perUserLimit) {
          continue;
        }

        const sub = accountEmail && dbStore.getSubscriberByEmail
          ? dbStore.getSubscriberByEmail(accountEmail)
          : null;
        const isEligibleSubscriber = Boolean(sub && sub.status === 'active');

        visibleList.push({
          ...v,
          minTier,
          minTierLabel,
          requiresTier,
          userUsedCount: usage.usedCount,
          remainingUserUses: perUserLimit > 0 ? Math.max(0, perUserLimit - usage.usedCount) : null,
          requiresLogin: false,
          isEligibleSubscriber,
          requiresSubscriber: !isEligibleSubscriber
        });
        continue;
      }

      const usage = this.getCustomerVoucherUsage(v.code, {
        user: resolvedUser,
        userId,
        email,
        phone
      });

      // Nếu giới hạn lượt mỗi khách và khách đã dùng đủ -> ẩn khỏi danh sách
      if (perUserLimit > 0 && usage.usedCount >= perUserLimit) {
        continue;
      }

      visibleList.push({
        ...v,
        minTier,
        minTierLabel,
        requiresTier,
        userUsedCount: usage.usedCount,
        remainingUserUses: perUserLimit > 0 ? Math.max(0, perUserLimit - usage.usedCount) : null,
        requiresLogin: (audience === 'logged_in' || minTier !== 'none') && !resolvedUser,
        isEligibleSubscriber: true,
        requiresSubscriber: false
      });
    }

    return visibleList;
  }

  /**
   * Kiểm tra tính hợp lệ của mã giảm giá dựa trên cấu hình thực trong dbStore
   * @param {Object} params
   * @param {string} params.code Mã voucher nhập vào
   * @param {number} params.subtotal Tổng tiền hàng trước phí ship
   * @param {string} [params.email] Email khách hàng
   * @param {string} [params.phone] Số điện thoại khách hàng
   * @param {string} [params.userId] ID tài khoản nếu đã đăng nhập
   * @param {Object} [params.user] Đối tượng user nếu đã đăng nhập
   * @param {boolean} [params.strict=false] true khi xác thực chốt đơn (createOrder/checkout)
   * @returns {Object} { valid, code, name, type, value, maxDiscount, discount, minOrder, targetAudience, requiresEmail, perUserLimit, userUsedCount, remainingUserUses, message }
   */
  verifyVoucher({ code, subtotal, email = '', phone = '', userId = null, user = null, strict = false }) {
    const rawCode = String(code || '').trim().toUpperCase();
    const numSubtotal = Math.max(0, Number(subtotal) || 0);
    const {
      resolvedUser,
      cleanEmail,
      userIds,
      emails,
      phones
    } = this._resolveCustomerIdentities({ user, userId, email, phone });
    const fmt = (n) => new Intl.NumberFormat('vi-VN').format(n);

    if (!rawCode) {
      return {
        valid: false,
        message: 'Vui lòng nhập mã giảm giá.'
      };
    }

    // -------------------------------------------------------------
    // TẦNG 1: TÌM KIẾM & KIỂM TRA XÓA MỀM
    // -------------------------------------------------------------
    const voucher = dbStore.getVoucherByCode(rawCode);
    if (!voucher || voucher.isDeleted) {
      return {
        valid: false,
        code: rawCode,
        message: `Mã ưu đãi "${rawCode}" không tồn tại hoặc đã bị xóa khỏi hệ thống.`
      };
    }

    // -------------------------------------------------------------
    // TẦNG 2: KIỂM TRA TRẠNG THÁI KÍCH HOẠT
    // -------------------------------------------------------------
    if (!voucher.isActive) {
      return {
        valid: false,
        code: rawCode,
        message: `Mã ưu đãi "${rawCode}" hiện đang tạm ngưng hoạt động.`
      };
    }

    // -------------------------------------------------------------
    // TẦNG 3: KIỂM TRA THỜI HẠN HIỆU LỰC (startDate - endDate)
    // -------------------------------------------------------------
    const now = new Date();
    const fmtDateTime = (d) => new Date(d).toLocaleString('vi-VN', {
      hour: '2-digit',
      minute: '2-digit',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour12: false,
      timeZone: 'Asia/Ho_Chi_Minh'
    });
    if (voucher.startDate && now < new Date(voucher.startDate)) {
      const startStr = fmtDateTime(voucher.startDate);
      return {
        valid: false,
        code: rawCode,
        message: `Mã ưu đãi "${rawCode}" chưa đến thời gian áp dụng (bắt đầu từ ${startStr}).`
      };
    }

    if (voucher.endDate && now > new Date(voucher.endDate)) {
      const endStr = fmtDateTime(voucher.endDate);
      return {
        valid: false,
        code: rawCode,
        message: `Mã ưu đãi "${rawCode}" đã hết hạn sử dụng từ ${endStr}.`
      };
    }

    // -------------------------------------------------------------
    // TẦNG 4: KIỂM TRA TỔNG LƯỢT SỬ DỤNG TOÀN HỆ THỐNG
    // -------------------------------------------------------------
    const usageLimit = Number(voucher.usageLimit) || 0;
    const usedCount = Number(voucher.usedCount) || 0;
    if (usageLimit > 0 && usedCount >= usageLimit) {
      return {
        valid: false,
        code: rawCode,
        message: `Mã ưu đãi "${rawCode}" đã đạt giới hạn tối đa (${usageLimit} lượt sử dụng) và đã hết lượt!`
      };
    }

    // -------------------------------------------------------------
    // TẦNG 5: KIỂM TRA GIÁ TRỊ ĐƠN HÀNG TỐI THIỂU
    // -------------------------------------------------------------
    const minOrder = Math.max(0, Number(voucher.minOrderValue) || 0);
    if (numSubtotal < minOrder) {
      return {
        valid: false,
        code: rawCode,
        minOrder,
        message: `Mã ${rawCode} chỉ áp dụng cho đơn hàng có tổng tiền sản phẩm từ ${fmt(minOrder)}₫ trở lên!`
      };
    }

    // -------------------------------------------------------------
    // TẦNG 6: KIỂM TRA ĐỐI TƯỢNG ÁP DỤNG (targetAudience)
    // -------------------------------------------------------------
    const targetAudience = voucher.targetAudience || 'all';
    const requiresEmail = false;
    const accountEmail = String((resolvedUser && resolvedUser.email) || '').trim().toLowerCase();

    if (targetAudience === 'logged_in') {
      if (!resolvedUser && userIds.size === 0) {
        return {
          valid: false,
          code: rawCode,
          minOrder,
          targetAudience,
          requiresLogin: true,
          message: `Mã ưu đãi "${rawCode}" chỉ dành riêng cho thành viên đã đăng nhập tài khoản. Vui lòng đăng nhập để áp dụng!`
        };
      }
    }

    if (targetAudience === 'subscriber') {
      if (!resolvedUser && userIds.size === 0) {
        return {
          valid: false,
          code: rawCode,
          minOrder,
          targetAudience,
          requiresLogin: true,
          message: `Mã ưu đãi "${rawCode}" chỉ dành cho thành viên đã đăng nhập bằng email đăng ký Bản tin VIP. Vui lòng đăng nhập để sử dụng!`
        };
      }

      if (!accountEmail) {
        return {
          valid: false,
          code: rawCode,
          minOrder,
          targetAudience,
          message: `Tài khoản của bạn chưa có địa chỉ email hợp lệ để xác thực quyền lợi Bản tin VIP cho mã "${rawCode}".`
        };
      }

      const subscriber = dbStore.getSubscriberByEmail(accountEmail);
      if (!subscriber || subscriber.status !== 'active') {
        return {
          valid: false,
          code: rawCode,
          minOrder,
          targetAudience,
          requiresSubscriber: true,
          message: `Email tài khoản "${accountEmail}" chưa đăng ký nhận Bản tin VIP Atelier. Vui lòng đăng ký Bản tin VIP bằng chính email này để sử dụng mã ${rawCode}!`
        };
      }

      // Bảo vệ riêng cho trạng thái isVoucherUsed của Subscriber với mã chào mừng ATELIER100
      if (rawCode === 'ATELIER100' && subscriber.isVoucherUsed) {
        const usedDate = subscriber.voucherUsedAt
          ? new Date(subscriber.voucherUsedAt).toLocaleDateString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })
          : 'đơn hàng trước';
        return {
          valid: false,
          code: rawCode,
          minOrder,
          targetAudience,
          message: `Email "${accountEmail}" đã sử dụng mã ưu đãi chào mừng ATELIER100 (${usedDate}). Mỗi tài khoản chỉ được áp dụng 1 lần duy nhất!`
        };
      }
    }

    // -------------------------------------------------------------
    // TẦNG 6B: KIỂM TRA HẠNG THÀNH VIÊN TỐI THIỂU (minTier)
    // -------------------------------------------------------------
    const minTier = normalizeMinTier(voucher.minTier);
    if (minTier !== 'none') {
      if (!resolvedUser && userIds.size === 0) {
        return {
          valid: false,
          code: rawCode,
          minOrder,
          targetAudience,
          minTier,
          requiresLogin: true,
          requiresTier: minTier,
          message: `Mã ưu đãi "${rawCode}" chỉ dành cho ${MIN_TIER_LABELS[minTier]}. Vui lòng đăng nhập tài khoản để xác thực hạng thành viên!`
        };
      }
      const userTier = this._resolveUserTier(resolvedUser);
      const currentLevel = userTier ? userTier.level : 'new';
      if (getTierRank(currentLevel) < getTierRank(minTier)) {
        return {
          valid: false,
          code: rawCode,
          minOrder,
          targetAudience,
          minTier,
          requiresTier: minTier,
          currentTier: currentLevel,
          message: `Mã ưu đãi "${rawCode}" chỉ áp dụng cho ${MIN_TIER_LABELS[minTier]} (hạng hiện tại của bạn: ${(userTier && userTier.name) || 'Thành Viên Mới'}).`
        };
      }
    }

    // -------------------------------------------------------------
    // TẦNG 7: KIỂM TRA GIỚI HẠN LƯỢT DÙNG MỖI TÀI KHOẢN / EMAIL / SĐT (perUserLimit)
    // -------------------------------------------------------------
    const perUserLimit = Math.max(0, Number(voucher.perUserLimit) || 0);
    let userUsedCount = 0;
    if (perUserLimit > 0) {
      if (strict && userIds.size === 0 && emails.size === 0 && phones.size === 0) {
        return {
          valid: false,
          code: rawCode,
          minOrder,
          targetAudience,
          message: `Mã "${rawCode}" có giới hạn lượt dùng mỗi khách. Vui lòng cung cấp số điện thoại hoặc email để xác thực.`
        };
      }

      if (userIds.size > 0 || emails.size > 0 || phones.size > 0) {
        const usage = this.getCustomerVoucherUsage(rawCode, {
          user: resolvedUser,
          userId,
          email: targetAudience === 'subscriber' ? accountEmail : cleanEmail,
          phone
        });
        userUsedCount = usage.usedCount;

        if (userUsedCount >= perUserLimit) {
          return {
            valid: false,
            code: rawCode,
            minOrder,
            targetAudience,
            message: `Bạn đã sử dụng hết lượt cho mã "${rawCode}" (${userUsedCount}/${perUserLimit} lần cho phép). Mỗi khách hàng chỉ được áp dụng tối đa ${perUserLimit} lần!`
          };
        }
      }
    }

    // -------------------------------------------------------------
    // TẦNG 8: TÍNH TOÁN SỐ TIỀN GIẢM CHÍNH XÁC (fixed vs percent)
    // -------------------------------------------------------------
    const type = voucher.type === 'percent' ? 'percent' : 'fixed';
    const value = Math.max(0, Number(voucher.value) || 0);
    const maxDiscount = type === 'percent' ? Math.max(0, Number(voucher.maxDiscount) || 0) : 0;

    let discount = 0;
    if (type === 'percent') {
      discount = Math.round((numSubtotal * value) / 100);
      if (maxDiscount > 0) {
        discount = Math.min(discount, maxDiscount);
      }
      discount = Math.min(numSubtotal, discount);
    } else {
      discount = Math.min(numSubtotal, value);
    }

    const successMsg = `Áp dụng thành công mã ${rawCode}: Giảm ngay ${fmt(discount)}₫!`;

    return {
      valid: true,
      code: voucher.code,
      name: voucher.name,
      type,
      value,
      maxDiscount,
      discount,
      minOrder,
      targetAudience,
      minTier,
      requiresTier: '',
      requiresEmail,
      requiresLogin: false,
      requiresSubscriber: false,
      perUserLimit,
      userUsedCount,
      remainingUserUses: perUserLimit > 0 ? Math.max(0, perUserLimit - userUsedCount) : null,
      message: successMsg
    };
  }

  /**
   * Đánh dấu voucher đã được sử dụng thành công sau khi hoàn tất đặt hàng
   */
  markVoucherAsUsed(code, email, orderCode) {
    if (!code) return;
    const cleanCode = String(code).trim().toUpperCase();
    const cleanEmail = String(email || '').trim().toLowerCase();

    // 1. Cộng lượt đã dùng cho voucher trong dbStore + MongoDB Atlas
    dbStore.incrementVoucherUsage(cleanCode);

    // 2. Đánh dấu đã dùng mã chào mừng cho Subscriber
    if (cleanCode === 'ATELIER100' && cleanEmail) {
      const sub = dbStore.getSubscriberByEmail(cleanEmail);
      if (sub) {
        dbStore.updateSubscriber(sub.id, {
          isVoucherUsed: true,
          voucherUsedAt: new Date(),
          voucherOrderId: orderCode
        });
        console.log(`[VoucherService] ✅ Đã đánh dấu mã ${cleanCode} được sử dụng bởi ${cleanEmail} (Đơn hàng: ${orderCode})`);
      }
    }
  }
}

module.exports = new VoucherService();
