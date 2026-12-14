const paymentService = require('../services/paymentService');
const { calculateMembershipCheckoutBenefits } = require('./membershipHelper');

const FREE_SHIPPING_THRESHOLD = 299000;
const STANDARD_SHIPPING_FEE = 25000;
const VIETQR_MIN_AMOUNT = 2000;
const VNPAY_MIN_AMOUNT = 5000;
const ONLINE_PAYMENT_HOLD_MINUTES = 15;
const RETURN_WINDOW_DAYS = 30;
const DEFAULT_WARRANTY_MONTHS = 24;
const SUPPORT_HOTLINE = '1900 8888';
const SUPPORT_HOTLINE_HOURS = '08:00 - 22:00 hằng ngày';
const SUPPORT_EMAIL = 'cskh@atelier.vn';
const SHIPPING_ETA_SUMMARY =
  'Giao hàng toàn quốc 1-3 ngày làm việc (nội thành TP.HCM & Hà Nội giao nhanh trong 24h)';

function calcShippingFee(subtotal = 0, tierOrLevel = null) {
  return calculateMembershipCheckoutBenefits(tierOrLevel, subtotal).shippingFee;
}

function calcRemainingForFreeShipping(subtotal = 0, tierOrLevel = null) {
  return calculateMembershipCheckoutBenefits(tierOrLevel, subtotal).remainingForFreeShipping;
}

function getEnabledPaymentMethods() {
  const vietqrBankName = paymentService.getVietQRConfig().bankName;
  const methods = [
    {
      id: 'cod',
      name: 'Thanh toán khi nhận hàng (COD)',
      note: 'Thanh toán tiền mặt trực tiếp khi nhận hàng, hỗ trợ đồng kiểm trước khi thanh toán.'
    },
    {
      id: 'bank_transfer',
      name: `Chuyển khoản ngân hàng qua VietQR (${vietqrBankName} - Napas 247)`,
      note: `Giữ đơn ${ONLINE_PAYMENT_HOLD_MINUTES} phút để quét mã QR; nếu chưa tự động đối soát, hệ thống sẽ chuyển trạng thái Chờ đối soát để CSKH xác nhận giao dịch.`
    }
  ];

  const vnpayAvailable = paymentService.isVnpayMethodAvailable();
  if (vnpayAvailable) {
    const vnpCfg = paymentService.getVnpayConfig();
    methods.push({
      id: 'vnpay',
      name: vnpCfg.enableVnpayQr
        ? 'Cổng VNPAY / Thẻ ATM nội địa & VNPAY-QR'
        : 'Cổng VNPAY / Thẻ ATM nội địa (Napas)',
      minOrderAmount: VNPAY_MIN_AMOUNT,
      note: `Áp dụng cho đơn từ ${new Intl.NumberFormat('vi-VN').format(VNPAY_MIN_AMOUNT)}đ trở lên, bảo mật HMAC-SHA512; giữ thanh toán ${ONLINE_PAYMENT_HOLD_MINUTES} phút.`
    });
  }

  return methods;
}

function getPublicMembershipPolicy() {
  return {
    calculationRule: 'Tự động tính theo các đơn hàng đã hoàn thành & thanh toán thực tế (trừ phần tiền hoàn trả nếu có).',
    tiers: [
      {
        level: 'new',
        name: 'Thành Viên Mới',
        condition: 'Tài khoản mới hoặc dưới 2 đơn hợp lệ / dưới 1.000.000đ chi tiêu',
        benefit: 'Sử dụng các mã ưu đãi công khai & Freeship từ 299.000đ'
      },
      {
        level: 'silver',
        name: 'Thành Viên Bạc',
        condition: 'Từ 2 đơn hàng hợp lệ VÀ tổng chi tiêu từ 1.000.000đ trở lên',
        benefit: 'Giảm tự động 3% (tối đa 100.000đ/đơn) • Freeship từ 199.000đ • Mở khóa voucher dành cho hạng Bạc+'
      },
      {
        level: 'gold',
        name: 'Thành Viên Vàng',
        condition: 'Từ 4 đơn hàng hợp lệ VÀ tổng chi tiêu từ 3.000.000đ trở lên',
        benefit: 'Giảm tự động 5% (tối đa 200.000đ/đơn) • Miễn phí vận chuyển mọi đơn hàng • Mở khóa voucher hạng Vàng+'
      },
      {
        level: 'vip',
        name: 'Thành Viên VIP',
        condition: 'Từ 6 đơn hàng hợp lệ VÀ tổng chi tiêu từ 6.000.000đ (hoặc tổng chi tiêu từ 8.000.000đ)',
        benefit: 'Giảm tự động 8% (tối đa 350.000đ/đơn) • Miễn phí vận chuyển mọi đơn hàng • Voucher đặc quyền VIP & ưu tiên xử lý đơn'
      }
    ],
    checkoutNote:
      'Tại bước Thanh toán, hệ thống tự động trừ ưu đãi phần trăm theo hạng thành viên, áp dụng ngưỡng Freeship theo hạng và cộng dồn giảm giá từ mã voucher hợp lệ.'
  };
}

function formatShowroomLines(stores = []) {
  if (!Array.isArray(stores) || stores.length === 0) {
    return ['Hệ thống showroom ATELIER tại TP.HCM và Hà Nội — mở cửa 08:30 - 22:30 hằng ngày.'];
  }
  return stores.map(
    s =>
      `${s.name || 'Showroom ATELIER'}: ${s.address || ''} — Hotline: ${s.phone || SUPPORT_HOTLINE} — Giờ mở cửa: ${s.hours || '08:30 - 22:30'}`
  );
}

function getPublicLookbookCollections() {
  return [
    {
      id: 'look_01',
      title: 'Look 01 • The Executive Gentleman',
      style: 'Phong cách quý ông công sở',
      summary:
        'Phối Thắt Lưng Da Bò Ý Khóa Tự Động Black Onyx cùng Ví Da Gập Đôi Minimalist Slim Bifold mang lại diện mạo chỉn chu, lịch lãm.',
      url: '/lookbook',
      productSlugs: [
        'that-lung-da-bo-y-khoa-tu-dong-black-onyx',
        'vi-da-gap-doi-minimalist-slim-bifold'
      ]
    },
    {
      id: 'look_02',
      title: 'Look 02 • Urban Streetwear Rebel',
      style: 'Phong cách đường phố cá tính với Titan 316L',
      summary:
        'Kết hợp Dây Chuyền Cuban Link Titan Không Gỉ 7mm, Kính Mát Phi Công Aviator Gọng Mạ Vàng UV400 và Nón Lưỡi Trai Snapback Streetwear nổi bật.',
      url: '/lookbook',
      productSlugs: [
        'day-chuyen-cuban-link-titan-khong-gi-7mm-bac-sang',
        'kinh-mat-phi-cong-aviator-gong-kim-loai-ma-vang-uv400',
        'non-luoi-trai-snapback-streetwear-atelier-signature'
      ]
    }
  ];
}

function getPublicFaqs() {
  const vietqrBankName = paymentService.getVietQRConfig().bankName;
  return [
    {
      id: 'care_leather_titan',
      topic: 'Bảo quản da bò & trang sức Titan 316L',
      question: 'Cách bảo quản ví da, thắt lưng da bò và trang sức Titan bền đẹp như mới?',
      answer:
        '1) Xịt nước hoa/keo vuốt tóc xong mới đeo phụ kiện để tránh hóa chất làm ố da hoặc mờ ánh kim loại. 2) Lau khô nhẹ bằng khăn cotton mềm sau khi dùng; định kỳ 3-6 tháng có thể dưỡng ẩm da bằng xi chuyên dụng. 3) Khi không sử dụng, cất trong túi vải dustbag và hộp cứng có gói hút ẩm ở nơi khô ráo, tránh nắng gắt và nước mưa ngâm lâu.'
    },
    {
      id: 'sizing_guide',
      topic: 'Đo kích thước thắt lưng, nón & dây chuyền',
      question: 'Hướng dẫn chọn size thắt lưng da, mũ nón và độ dài dây chuyền ATELIER?',
      answer:
        '- Thắt lưng da khóa tự động dài tiêu chuẩn ~115-120cm (vừa vòng eo ~70-105cm), có thể tháo ngàm đầu khóa để cắt gọn phần đuôi vừa eo (lưu ý dây đã cắt không áp dụng đổi trả).\n- Mũ Snapback & Bucket thiết kế freesize (vòng đầu 55-59cm), có dây tăng đơ điều chỉnh.\n- Dây chuyền Cuban Link bản 50cm ôm gọn cổ thanh lịch, bản 55cm rủ nhẹ phong cách streetwear.'
    },
    {
      id: 'gift_guide',
      topic: 'Chọn quà tặng phụ kiện & đóng gói',
      question: 'Gợi ý chọn quà tặng phụ kiện nam/nữ và quy cách đóng gói?',
      answer:
        'Mọi sản phẩm ATELIER đều đi kèm hộp cứng sang trọng, túi dustbag và thẻ bảo hành. Gợi ý ngân sách phổ biến: dưới 300.000đ có ví da slim, dây chuyền Titan 316L, mũ Bucket/Snapback; từ 300.000đ - 500.000đ có thắt lưng da bò Ý, kính mát UV400, túi crossbody chống nước.'
    },
    {
      id: 'how_to_order',
      topic: 'Hướng dẫn đặt hàng & thanh toán',
      question: 'Cách đặt hàng và theo dõi đơn hàng trên ATELIER?',
      answer:
        `Chọn màu sắc/phiên bản trên trang sản phẩm -> bấm Thêm Vào Giỏ hoặc Mua Ngay -> nhập thông tin giao nhận, chọn voucher (nếu có) và phương thức thanh toán (COD, VietQR ${vietqrBankName} hoặc VNPAY/ATM tối thiểu 5.000đ; đơn online giữ hàng 15 phút). Sau khi đặt, xem tiến độ tại Hồ sơ cá nhân hoặc trang Tra Cứu Đơn bằng Mã đơn + SĐT.`
    },
    {
      id: 'how_to_return_warranty',
      topic: 'Cách gửi yêu cầu đổi trả & bảo hành',
      question: 'Làm sao để gửi yêu cầu đổi trả 30 ngày hoặc bảo hành 24 tháng?',
      answer:
        'Sau khi đơn hàng giao thành công (Hoàn thành), bạn vào Chi tiết đơn hàng tại **Hồ sơ cá nhân** (hoặc trang **Tra Cứu Đơn** đối với khách đặt không đăng nhập) và bấm **Đổi trả / Bảo hành** để chọn sản phẩm, lý do và đính kèm ảnh ngay trên hệ thống. Ngoài ra bạn vẫn có thể nhắn khung "Chat với Shop", gửi tại trang Liên hệ, email cskh@atelier.vn hoặc gọi Hotline 1900 8888 (08:00-22:00).'
    },
    {
      id: 'back_in_stock_alert',
      topic: 'Đăng ký thông báo khi có hàng lại theo màu / size',
      question: 'Màu hoặc size muốn mua đang hết hàng, làm sao nhận thông báo khi có hàng lại?',
      answer:
        'Trên trang chi tiết sản phẩm, bạn bấm chọn đúng màu sắc hoặc size đang tạm hết hàng -> khung "Nhận thông báo khi có hàng lại" sẽ xuất hiện ngay bên dưới nút mua hàng -> nhập email và bấm "Báo tôi khi có hàng". Hệ thống chỉ gửi email thông báo tự động 1 lần duy nhất ngay khi đúng phiên bản đó có hàng trở lại (kèm link mở thẳng đúng màu/size). Nếu đã đăng nhập tài khoản, bạn có thể theo dõi trạng thái hoặc hủy đăng ký tại Hồ sơ cá nhân → Thông Báo Có Hàng.'
    }
  ];
}

function getCanonicalPoliciesSummary(stores = []) {
  return {
    shipping: {
      freeShippingThreshold: FREE_SHIPPING_THRESHOLD,
      standardFee: STANDARD_SHIPPING_FEE,
      ruleSummary:
        'Miễn phí vận chuyển toàn quốc cho đơn hàng có tạm tính tiền hàng từ 299.000đ (dưới 299.000đ phí tiêu chuẩn 25.000đ). Thành Viên Bạc được freeship từ 199.000đ + giảm 3% (tối đa 100K); Thành Viên Vàng (giảm 5%, tối đa 200K) và VIP (giảm 8%, tối đa 350K) được miễn phí vận chuyển mọi đơn hàng.',
      eta: SHIPPING_ETA_SUMMARY
    },
    payment: {
      enabledMethods: getEnabledPaymentMethods(),
      onlineHoldMinutes: ONLINE_PAYMENT_HOLD_MINUTES,
      pendingReconciliationNote:
        'Đơn thanh toán online (VietQR/VNPAY) giữ hàng trong 15 phút; nếu quá hạn chưa thanh toán sẽ tự hết hạn, còn nếu đã chuyển khoản đang chờ đối soát thì có thể liên hệ CSKH qua Chat với Shop để kiểm tra.'
    },
    returns: {
      windowDays: RETURN_WINDOW_DAYS,
      applicableCategories:
        'Toàn bộ phụ kiện chính hãng ATELIER (ví da, thắt lưng, túi/balo, kính mát, mũ nón, trang sức Titan & Bạc).',
      conditions:
        'Sản phẩm còn nguyên tem mác, hộp cứng, túi dustbag, chưa qua sử dụng hoặc phát sinh lỗi kỹ thuật từ nhà sản xuất.',
      exclusions:
        'Không áp dụng đổi trả miễn phí đối với sản phẩm đã qua sử dụng gây trầy xước/biến dạng, dây thắt lưng đã tự cắt chỉnh, mất tem/hộp hoặc hư hại do hóa chất/tác động mạnh từ người dùng.',
      requestProcess:
        'Gửi yêu cầu trực tiếp tại Chi tiết đơn hàng trong Hồ sơ cá nhân (hoặc trang Tra Cứu Đơn bằng Mã đơn + SĐT đối với khách lẻ) sau khi đơn đã hoàn thành; ngoài ra có thể nhắn "Chat với Shop", gửi trang Liên hệ, email cskh@atelier.vn hoặc Hotline 1900 8888.',
      summary: `Đổi trả miễn phí tận nơi trong ${RETURN_WINDOW_DAYS} ngày nếu sản phẩm còn nguyên tem, hộp, chưa qua sử dụng hoặc gặp lỗi sản xuất (trừ sản phẩm đã cắt chỉnh/mất tem hộp/trầy xước do sử dụng).`
    },
    warranty: {
      defaultMonths: DEFAULT_WARRANTY_MONTHS,
      productExceptionRule:
        'Ưu tiên thời hạn bảo hành ghi riêng trong thông số (specs.warranty) của từng mẫu nếu khác mức chuẩn 24 tháng.',
      coveredDefects:
        'Lỗi nhà sản xuất như hỏng khóa kéo/khóa tự động, bung chỉ khâu, nổ/bong tróc da tự nhiên, gãy chốt khóa — hỗ trợ bảo hành 1 đổi 1.',
      exclusions:
        'Không bảo hành đối với hư hỏng do va đập mạnh, tiếp xúc nước hoa/hóa chất ăn mòn hoặc hao mòn tự nhiên quá trình sử dụng.',
      showroomCare:
        'Hỗ trợ vệ sinh, dưỡng da và đánh bóng trang sức miễn phí tại hệ thống 4 showroom ATELIER.',
      summary: `Bảo hành chính hãng ${DEFAULT_WARRANTY_MONTHS} tháng 1 đổi 1 đối với lỗi nhà sản xuất (hoặc theo thời hạn bảo hành ghi riêng trong thông số từng sản phẩm), kèm hỗ trợ vệ sinh, đánh bóng phụ kiện tại showroom.`
    },
    support: {
      hotline: SUPPORT_HOTLINE,
      hotlineHours: SUPPORT_HOTLINE_HOURS,
      email: SUPPORT_EMAIL,
      liveChatNote:
        'Khách hàng có thể nhấn nút "Chat với Shop" ngay bên dưới góc phải để trao đổi trực tiếp với nhân viên CSKH.'
    },
    showrooms: Array.isArray(stores)
      ? stores.map(s => ({
          name: s.name || '',
          address: s.address || '',
          phone: s.phone || SUPPORT_HOTLINE,
          hours: s.hours || '08:30 - 22:30',
          mapUrl: `https://maps.google.com/?q=${encodeURIComponent(s.address || s.name || '')}`
        }))
      : [],
    membership: getPublicMembershipPolicy()
  };
}

function buildDefaultStoreKnowledge(stores = []) {
  const vietqrBankName = paymentService.getVietQRConfig().bankName;
  const showroomsSummary =
    Array.isArray(stores) && stores.length > 0
      ? `Hệ thống ${stores.length} showroom ATELIER mở cửa 08:30 - 22:30 hằng ngày:\n  - ${formatShowroomLines(stores).join('\n  - ')}`
      : 'Hệ thống showroom ATELIER tại TP.HCM (Quận 1, Quận 10) & Hà Nội (Hoàn Kiếm, Hai Bà Trưng) — mở cửa 08:30 đến 22:30 tất cả các ngày trong tuần.';

  return [
    'Miễn phí vận chuyển toàn quốc cho đơn hàng từ 299.000đ (phí tiêu chuẩn 25.000đ); Thành Viên Bạc freeship từ 199.000đ + giảm tự động 3% (tối đa 100K); Thành Viên Vàng (giảm 5%, tối đa 200K) & VIP (giảm 8%, tối đa 350K) được freeship mọi đơn hàng.',
    `${SHIPPING_ETA_SUMMARY}.`,
    `Chính sách đổi trả miễn phí tận nơi trong ${RETURN_WINDOW_DAYS} ngày nếu sản phẩm còn nguyên tem, hộp và chưa qua sử dụng (gửi yêu cầu trực tiếp tại Chi tiết đơn hàng sau khi đơn hoàn thành).`,
    `Bảo hành chính hãng ${DEFAULT_WARRANTY_MONTHS} tháng 1 đổi 1 đối với lỗi sản xuất (hoặc theo thời hạn ghi riêng trong thông số từng sản phẩm) và hỗ trợ làm mới tại showroom.`,
    `Hỗ trợ thanh toán COD khi nhận hàng, chuyển khoản VietQR (${vietqrBankName} Napas 247) và cổng VNPAY / Thẻ ATM nội địa (tối thiểu 5.000đ, giữ đơn online 15 phút).`,
    showroomsSummary,
    `CSKH: Hotline ${SUPPORT_HOTLINE} (${SUPPORT_HOTLINE_HOURS}), Email ${SUPPORT_EMAIL}, hoặc nhắn trực tiếp tại khung "Chat với Shop" ngay dưới màn hình.`,
    'Khách đặt hàng không đăng nhập có thể tự tra cứu đơn hàng và gửi yêu cầu Đổi trả / Bảo hành bằng Mã đơn + SĐT tại trang Tra Cứu Đơn.'
  ].join('\n');
}

function parseWarrantyMonths(warrantyText = '') {
  const str = String(warrantyText || '').trim().toLowerCase();
  if (!str) return DEFAULT_WARRANTY_MONTHS;
  if (/(?:tron doi|trọn đời|lifetime)/.test(str)) return 120;
  const yearMatch = str.match(/(\d+)\s*(?:nam|năm|year)/);
  if (yearMatch) {
    const yrs = Number(yearMatch[1]);
    if (yrs > 0 && yrs <= 20) return yrs * 12;
  }
  const monthMatch = str.match(/(\d+)\s*(?:thang|tháng|month)/);
  if (monthMatch) {
    const months = Number(monthMatch[1]);
    if (months > 0 && months <= 120) return months;
  }
  return DEFAULT_WARRANTY_MONTHS;
}

function addCalendarMonths(date, months) {
  const d = new Date(date);
  const result = new Date(d);
  result.setMonth(d.getMonth() + Number(months || 0));
  if (result.getDate() !== d.getDate()) {
    result.setDate(0);
  }
  return result;
}

function evaluateReturnEligibility({
  order,
  items = [],
  productsById = new Map(),
  requestType = 'exchange',
  now = new Date()
} = {}) {
  if (!order) {
    return {
      eligible: false,
      daysElapsed: 0,
      windowDays: RETURN_WINDOW_DAYS,
      warrantyMonths: null,
      summary: 'Không tìm thấy đơn hàng.'
    };
  }

  const refRaw = order.completedAt || order.updatedAt || order.createdAt || now;
  const refDate = new Date(refRaw);
  const validRef = Number.isNaN(refDate.getTime()) ? new Date(now) : refDate;
  const nowDate = new Date(now);
  const daysElapsed = Math.max(0, Math.floor((nowDate.getTime() - validRef.getTime()) / 86400000));

  if (requestType === 'warranty') {
    const targetItems = Array.isArray(items) && items.length > 0 ? items : Array.isArray(order.items) ? order.items : [];
    const itemMonths = targetItems.map(it => {
      const pid = String(it && it.productId ? it.productId : '').trim();
      const prod = pid && productsById && typeof productsById.get === 'function' ? productsById.get(pid) : null;
      return parseWarrantyMonths(prod && prod.specs ? prod.specs.warranty : '');
    });
    const warrantyMonths = itemMonths.length > 0 ? Math.min(...itemMonths) : DEFAULT_WARRANTY_MONTHS;
    const deadline = addCalendarMonths(validRef, warrantyMonths);
    const eligible = nowDate.getTime() <= deadline.getTime();
    const approxWindowDays = warrantyMonths * 30;
    return {
      eligible,
      daysElapsed,
      windowDays: approxWindowDays,
      warrantyMonths,
      deadline: deadline.toISOString(),
      summary: eligible
        ? `Còn hạn bảo hành chính hãng ${warrantyMonths} tháng (đã giao ${daysElapsed} ngày).`
        : `Đã quá thời hạn bảo hành ${warrantyMonths} tháng kể từ ngày hoàn thành đơn (${daysElapsed} ngày).`
    };
  }

  const eligible = daysElapsed <= RETURN_WINDOW_DAYS;
  return {
    eligible,
    daysElapsed,
    windowDays: RETURN_WINDOW_DAYS,
    warrantyMonths: null,
    deadline: new Date(validRef.getTime() + RETURN_WINDOW_DAYS * 86400000).toISOString(),
    summary: eligible
      ? `Trong hạn đổi trả miễn phí ${RETURN_WINDOW_DAYS} ngày (đã giao ${daysElapsed}/${RETURN_WINDOW_DAYS} ngày).`
      : `Đã quá thời hạn đổi trả ${RETURN_WINDOW_DAYS} ngày kể từ ngày nhận hàng (${daysElapsed} ngày).`
  };
}

function calculateRefundBreakdown({ order, items = [], alreadyRefundedAmount = null } = {}) {
  if (!order) {
    return {
      selectedGross: 0,
      allocatedDiscount: 0,
      recommendedRefundAmount: 0,
      remainingRefundable: 0,
      orderTotalPaid: 0,
      priorRefunded: 0
    };
  }
  const orderItems = Array.isArray(order.items) ? order.items : [];
  const rawItemsSubtotal = orderItems.reduce(
    (sum, it) => sum + (Math.max(0, Number(it && it.price) || 0) * Math.max(1, Number(it && it.quantity) || 1)),
    0
  );
  const orderItemsSubtotal = Number(order.subtotal) > 0 ? Number(order.subtotal) : rawItemsSubtotal;
  const discountAmount = Math.max(0, Number(order.discountAmount) || 0) + Math.max(0, Number(order.memberDiscountAmount) || 0);
  const orderTotalPaid = Math.max(0, Math.round(Number(order.totalAmount) || 0));
  const priorRefunded =
    alreadyRefundedAmount != null
      ? Math.max(0, Math.round(Number(alreadyRefundedAmount) || 0))
      : Math.max(0, Math.round(Number(order.refundedAmount) || 0));
  const remainingRefundable = Math.max(0, orderTotalPaid - priorRefunded);

  const selectedList = Array.isArray(items) ? items : [];
  const selectedGross = selectedList.reduce(
    (sum, it) => sum + (Math.max(0, Number(it && it.price) || 0) * Math.max(1, Number(it && it.quantity) || 1)),
    0
  );

  let allocatedDiscount = 0;
  if (orderItemsSubtotal > 0 && discountAmount > 0 && selectedGross > 0) {
    if (selectedGross >= orderItemsSubtotal) {
      allocatedDiscount = Math.min(selectedGross, discountAmount);
    } else {
      allocatedDiscount = Math.round((selectedGross / orderItemsSubtotal) * discountAmount);
    }
  }

  const rawNet = Math.max(0, Math.round(selectedGross - allocatedDiscount));
  const recommendedRefundAmount = Math.min(rawNet, remainingRefundable);

  return {
    selectedGross: Math.round(selectedGross),
    allocatedDiscount: Math.round(allocatedDiscount),
    recommendedRefundAmount,
    remainingRefundable,
    orderTotalPaid,
    priorRefunded
  };
}

module.exports = {
  FREE_SHIPPING_THRESHOLD,
  STANDARD_SHIPPING_FEE,
  VIETQR_MIN_AMOUNT,
  VNPAY_MIN_AMOUNT,
  ONLINE_PAYMENT_HOLD_MINUTES,
  RETURN_WINDOW_DAYS,
  DEFAULT_WARRANTY_MONTHS,
  SUPPORT_HOTLINE,
  SUPPORT_HOTLINE_HOURS,
  SUPPORT_EMAIL,
  SHIPPING_ETA_SUMMARY,
  calcShippingFee,
  calcRemainingForFreeShipping,
  getEnabledPaymentMethods,
  getPublicMembershipPolicy,
  getPublicLookbookCollections,
  getPublicFaqs,
  getCanonicalPoliciesSummary,
  buildDefaultStoreKnowledge,
  parseWarrantyMonths,
  evaluateReturnEligibility,
  calculateRefundBreakdown
};

