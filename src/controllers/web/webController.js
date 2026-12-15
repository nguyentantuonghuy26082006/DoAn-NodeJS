const dbStore = require('../../services/dbStore');
const paymentService = require('../../services/paymentService');
const orderWorkflow = require('../../utils/orderWorkflow');
const checkoutGuardService = require('../../services/checkoutGuardService');
const sizeCatalog = require('../../utils/sizeCatalog');
const returnRequestStore = require('../../services/returnRequestStore');
const wishlistStore = require('../../services/wishlistStore');
const stockAlertStore = require('../../services/stockAlertStore');
const compareHelper = require('../../utils/compareHelper');
const { getClearAuthCookieOptions } = require('../../utils/runtimeEnv');

// @desc    Render Homepage
// @route   GET /
const renderHome = (req, res) => {
  const categories = dbStore.getCategories(false);
  const flashSaleData = dbStore.getProducts({ isSale: true, limit: 4 });
  const featuredData = dbStore.getProducts({ isFeatured: true, limit: 8 });
  const bestSellersData = dbStore.getProducts({ sort: 'best_seller', limit: 8 });
  const newArrivalsData = dbStore.getProducts({ sort: 'newest', limit: 8 });

  res.render('pages/home', {
    title: 'Atelier Accessories | Đẳng Cấp Phụ Kiện Thời Trang Đương Đại',
    categories,
    flashSaleProducts: flashSaleData.products,
    featuredProducts: featuredData.products,
    bestSellerProducts: bestSellersData.products,
    newArrivalProducts: newArrivalsData.products,
    currentPath: '/',
    query: req.query
  });
};

// @desc    Render Catalog / Shop Page with Search & Filters
// @route   GET /shop
const renderShop = (req, res) => {
  const { search, category, sort, page = 1, priceMin, priceMax, isSale } = req.query;
  const cleanSearch = String(search || '').trim().slice(0, 100);
  const effectiveSort = sort ? String(sort) : (cleanSearch ? 'relevance' : 'newest');

  const categories = dbStore.getCategories(false);
  const rawActiveCategory = category ? (dbStore.getCategoryBySlug(category) || dbStore.getCategoryById(category)) : null;
  const activeCategory = rawActiveCategory && !rawActiveCategory.isHidden && !rawActiveCategory.isDeleted ? rawActiveCategory : null;

  const data = dbStore.getProducts({
    search: cleanSearch,
    category: activeCategory ? activeCategory.id : (category || null),
    sort: effectiveSort,
    page: Number(page),
    limit: 12,
    priceMin,
    priceMax,
    isSale: isSale === 'true'
  });

  const normalizedQuery = {
    ...(req.query || {}),
    search: cleanSearch || undefined,
    sort: sort || (cleanSearch ? 'relevance' : undefined)
  };
  if (!cleanSearch) {
    delete normalizedQuery.search;
  }

  res.render('pages/shop', {
    title: activeCategory ? `${activeCategory.name} | Atelier Accessories` : 'Tất Cả Phụ Kiện Thời Trang | Atelier Accessories',
    products: data.products,
    pagination: data.pagination,
    categories,
    activeCategory,
    query: normalizedQuery,
    currentPath: '/shop'
  });
};

// @desc    Render Product Detail Page
// @route   GET /product/:slug
const renderProductDetail = (req, res) => {
  const { slug } = req.params;
  const product = dbStore.getProductBySlug(slug) || dbStore.getProductById(slug);

  const category = product ? (dbStore.getCategoryById(product.category) || dbStore.getCategoryBySlug(product.category)) : null;
  const isCategoryUnavailable = Boolean(category && (category.isHidden || category.isDeleted));
  const isStaff = req.user && ['admin', 'manager', 'support'].includes(req.user.role);
  if (!product || product.isDeleted || ((product.isHidden || isCategoryUnavailable) && !isStaff)) {
    return res.status(404).render('pages/404', {
      title: 'Không Tìm Thấy Sản Phẩm | Atelier Accessories',
      message: 'Sản phẩm bạn đang tìm kiếm hiện đang tạm ẩn hoặc đã ngừng kinh doanh.'
    });
  }

  const reviews = dbStore.getReviewsByProductId(product.id);
  const relatedProducts = dbStore.getProducts({ category: product.category, limit: 4 }).products.filter(p => p.id !== product.id);

  res.render('pages/product-detail', {
    title: `${product.name} | Atelier Accessories`,
    product,
    category,
    reviews,
    relatedProducts,
    query: req.query || {},
    sizeCatalog: {
      presets: sizeCatalog.SIZE_PRESETS,
      guides: sizeCatalog.SIZE_GUIDE_TABLES
    },
    currentPath: '/shop'
  });
};

// @desc    Render Cart Page
// @route   GET /cart
const renderCart = (req, res) => {
  res.render('pages/cart', {
    title: 'Giỏ Hàng Của Bạn | Atelier Accessories',
    currentPath: '/cart'
  });
};

// @desc    Render Checkout Page
// @route   GET /checkout
const renderCheckout = (req, res) => {
  dbStore.expireStaleUnpaidOrders({ force: true });
  const draftOrderCode = paymentService.generateUniqueDraftOrderCode(dbStore.data.orders || []);
  const vnpCfg = paymentService.getVnpayConfig(req);
  const checkoutPolicy = checkoutGuardService.getCheckoutPolicyForClient({
    req,
    user: req.user || null,
    customerPhone: (req.user && req.user.phone) || '',
    orders: dbStore.data.orders || [],
    restrictions: dbStore.getCheckoutRestrictions()
  });
  res.render('pages/checkout', {
    title: 'Thanh Toán Đơn Hàng | Atelier Accessories',
    vietqrConfig: paymentService.getVietQRConfig(),
    draftOrderCode,
    isLiveVnpay: vnpCfg.isLiveVnpay,
    enableVnpayQr: vnpCfg.enableVnpayQr,
    showVnpayOption: paymentService.isVnpayMethodAvailable(req),
    atmBanks: paymentService.SUPPORTED_ATM_BANKS,
    checkoutPolicy,
    currentPath: '/checkout'
  });
};

// @desc    Render Dedicated VietQR / Payment Page
// @route   GET /payment/:orderCode
const renderPaymentPage = async (req, res) => {
  const { orderCode } = req.params;
  const order = await dbStore.ensureOrderLoaded({ orderCode });

  if (!order) {
    return res.status(404).render('pages/404', {
      title: 'Không Tìm Thấy Đơn Hàng | Atelier Accessories',
      message: `Không tìm thấy thông tin đơn hàng "${orderCode}".`
    });
  }

  if (order.paymentStatus === 'paid') {
    return res.redirect(`/order-success?orderCode=${encodeURIComponent(order.orderCode)}`);
  }

  const paymentError = req.query.status === 'failed'
    ? {
        code: req.query.code || '99',
        message: req.query.message || paymentService.getVnpayResponseMessage(req.query.code)
      }
    : null;
  const isConfirmingPayment = req.query.status === 'confirming';
  const confirmingTxnRef = String(req.query.txnRef || '').trim();

  const isAutoWebhookConfigured = Boolean(
    (process.env.SEPAY_API_KEY || '').trim() ||
    (process.env.PAYOS_CHECKSUM_KEY || '').trim()
  );

  const vnpCfg = paymentService.getVnpayConfig(req);
  const guardCfg = checkoutGuardService.getCheckoutGuardConfig();
  const checkoutPolicy = checkoutGuardService.getCheckoutPolicyForClient({
    req,
    user: req.user || null,
    customerPhone: order.customerPhone || '',
    orders: dbStore.data.orders || [],
    restrictions: dbStore.getCheckoutRestrictions()
  });
  return res.render('pages/payment', {
    title: `Thanh Toán Đơn Hàng ${order.orderCode} | Atelier Accessories`,
    order,
    workflow: orderWorkflow.classifyOrder(order),
    vietqr: paymentService.buildVietQRInfo(order),
    paymentError,
    isConfirmingPayment,
    confirmingTxnRef,
    paymentToken: paymentService.signOrderPaymentToken(order),
    expiresAtIso: order.paymentExpiresAt ? new Date(order.paymentExpiresAt).toISOString() : '',
    isAutoWebhookConfigured,
    isLiveVnpay: vnpCfg.isLiveVnpay,
    enableVnpayQr: vnpCfg.enableVnpayQr,
    showVnpayOption: paymentService.isVnpayMethodAvailable(req),
    atmBanks: paymentService.SUPPORTED_ATM_BANKS,
    paymentAttemptsCount: Array.isArray(order.paymentAttempts) ? order.paymentAttempts.length : 0,
    maxPaymentAttempts: guardCfg.maxPaymentAttemptsPerOrder,
    checkoutPolicy,
    currentPath: '/payment'
  });
};

// @desc    Render VNPAY / Domestic ATM & NAPAS QR Payment Gateway Portal (redirects to external VNPAY when live merchant keys are set)
// @route   GET /payment/vnpay-gateway
const renderVnpayGateway = (req, res) => {
  const cfg = paymentService.getVnpayConfig(req);
  if (cfg.isLiveVnpay) {
    return res.redirect('/checkout');
  }

  const rawQuery = req.query || {};
  const isValidSig = paymentService.verifyVnpaySignature(rawQuery, cfg.hashSecret);
  const orderCode = paymentService.extractOrderCodeFromTxnRef(rawQuery.vnp_TxnRef);

  if (!isValidSig || !orderCode) {
    return res.status(400).render('pages/404', {
      title: 'Phiên Thanh Toán Không Hợp Lệ | Atelier Accessories',
      message: 'Liên kết thanh toán VNPAY không hợp lệ hoặc chữ ký bảo mật đã bị thay đổi.'
    });
  }

  const order = dbStore.getOrderById(orderCode);
  if (!order) {
    return res.status(404).render('pages/404', {
      title: 'Không Tìm Thấy Đơn Hàng | Atelier Accessories',
      message: `Đơn hàng "${orderCode}" không tồn tại trên hệ thống.`
    });
  }

  if (order.paymentStatus === 'paid') {
    return res.redirect(`/order-success?orderCode=${encodeURIComponent(order.orderCode)}&payment=vnpay_success`);
  }

  if (order.orderStatus === 'cancelled') {
    return res.redirect(`/payment/${encodeURIComponent(order.orderCode)}?status=failed&code=99&message=${encodeURIComponent('Đơn hàng đã bị hủy.')}`);
  }

  if (paymentService.isOrderPaymentExpired(order, rawQuery)) {
    const expiredMsg = paymentService.getVnpayResponseMessage('11');
    dbStore.cancelOrder(order.id);
    dbStore.updateOrderPayment(order.id, {
      paymentErrorMessage: `${expiredMsg} (Mã lỗi 11)`
    });
    return res.redirect(`/payment/${encodeURIComponent(order.orderCode)}?status=failed&code=11&message=${encodeURIComponent(expiredMsg)}`);
  }

  const reqBank = paymentService.normalizeVnpayBankCode(rawQuery.vnp_BankCode || 'VNBANK');
  const initialChannel = reqBank === 'VNPAYQR' ? 'VNPAYQR' : 'VNBANK';
  const defaultBankCode = (initialChannel === 'VNBANK' && reqBank !== 'VNBANK' && paymentService.SUPPORTED_ATM_BANKS.some(b => b.code === reqBank))
    ? reqBank
    : 'TECHCOMBANK';
  const lockedOtpEmail = String((req.user && req.user.email) || order.customerEmail || '').trim();

  return res.render('pages/vnpay-gateway', {
    title: `Cổng Thanh Toán VNPAY - ${order.orderCode} | Atelier Accessories`,
    order,
    gatewayQuery: rawQuery,
    banks: paymentService.SUPPORTED_ATM_BANKS,
    initialChannel,
    defaultBankCode,
    defaultOtpEmail: lockedOtpEmail,
    isOtpEmailLocked: Boolean(lockedOtpEmail),
    vietqr: paymentService.buildVietQRInfo(order),
    paymentExpiresAtIso: order.paymentExpiresAt ? new Date(order.paymentExpiresAt).toISOString() : '',
    currentPath: '/payment'
  });
};

// @desc    Render Order Success
// @route   GET /order-success
const renderOrderSuccess = async (req, res) => {
  const { orderCode, payment } = req.query;
  const order = orderCode ? await dbStore.ensureOrderLoaded({ orderCode }) : null;

  if (order && ['cancelled', 'expired'].includes(order.orderStatus)) {
    return res.redirect(`/track-order?code=${encodeURIComponent(order.orderCode)}`);
  }

  if (order && order.paymentMethod !== 'cod' && order.paymentStatus !== 'paid') {
    return res.redirect(`/payment/${encodeURIComponent(order.orderCode)}`);
  }

  res.render('pages/order-success', {
    title: 'Đặt Hàng Thành Công | Atelier Accessories',
    order,
    orderCode,
    paymentFlag: payment || '',
    vietqr: order ? paymentService.buildVietQRInfo(order) : null
  });
};

// @desc    Render Track Order Page (Verified Ownership & Masked PII)
// @route   GET /track-order
const renderTrackOrder = async (req, res) => {
  try {
    const { resolveAndVerifyTrackedOrder } = require('../../utils/orderTrackingHelper');
    const code = String(req.query?.orderCode || req.query?.code || req.query?.query || '').trim();
    const phone = String(req.query?.phone || '').trim();

    let initialOrder = null;
    let initialReturnRequests = [];
    let verifyNotice = '';
    if (code) {
      const verification = resolveAndVerifyTrackedOrder({
        orderCode: code,
        phone,
        user: req.user || null
      });
      if (verification.ok) {
        initialOrder = verification.order;
        if (initialOrder.orderStatus === 'completed') {
          initialReturnRequests = await returnRequestStore
            .getRequestsForOrder(initialOrder.orderCode)
            .catch(() => []);
        }
      } else {
        verifyNotice = verification.message || '';
      }
    }

    res.render('pages/track-order', {
      title: 'Tra Cứu Đơn Hàng | Atelier Accessories',
      currentPath: '/track-order',
      initialOrderCode: code,
      initialPhone: '',
      verifiedGuestPhone: initialOrder && phone ? phone : '',
      initialOrder,
      initialReturnRequests,
      verifyNotice,
      isAuthenticated: Boolean(req.user),
      vietqrBankName: paymentService.getVietQRConfig().bankName
    });
  } catch (error) {
    console.error('Error rendering track order page:', error);
    res.status(500).render('pages/404', {
      title: 'Lỗi Tra Cứu Đơn Hàng',
      message: 'Đã xảy ra lỗi khi tải trang tra cứu đơn hàng.'
    });
  }
};

// @desc    Render Login Page
// @route   GET /login
const renderLogin = (req, res) => {
  if (req.user) {
    const target = dbStore.getDefaultWorkspaceForRole(req.user.role);
    return res.redirect(target);
  }
  let errorMessage = null;
  if (req.query.locked) {
    errorMessage = 'Tài khoản của bạn đã bị khóa bởi Quản trị viên. Vui lòng liên hệ bộ phận hỗ trợ.';
  } else if (req.query.error) {
    errorMessage = decodeURIComponent(req.query.error);
  }
  res.render('pages/auth/login', {
    title: 'Đăng Nhập | Atelier Accessories',
    errorMessage,
    googleClientId: process.env.GOOGLE_CLIENT_ID || '',
    currentPath: '/login'
  });
};

// @desc    Render Register Page
// @route   GET /register
const renderRegister = (req, res) => {
  if (req.user) {
    const target = dbStore.getDefaultWorkspaceForRole(req.user.role);
    return res.redirect(target);
  }
  let errorMessage = null;
  if (req.query.error) {
    errorMessage = decodeURIComponent(req.query.error);
  }
  res.render('pages/auth/register', {
    title: 'Tạo Tài Khoản Mới | Atelier Accessories',
    errorMessage,
    googleClientId: process.env.GOOGLE_CLIENT_ID || '',
    currentPath: '/register'
  });
};

// @desc    Render Forgot Password Page
// @route   GET /forgot-password
const renderForgotPassword = (req, res) => {
  if (req.user) return res.redirect('/profile');
  res.render('pages/auth/forgot-password', {
    title: 'Khôi Phục Mật Khẩu | Atelier Accessories',
    currentPath: '/forgot-password'
  });
};

// @desc    Render User Profile & Order History
// @route   GET /profile
const renderProfile = async (req, res) => {
  const { getMembershipTier } = require('../../utils/membershipHelper');
  if (typeof dbStore.expireStaleUnpaidOrders === 'function') {
    dbStore.expireStaleUnpaidOrders();
  }
  const rawOrders = dbStore.getOrdersByUserId(req.user.id);
  const verifiedReviewMap = dbStore.getVerifiedReviewMapForUser(req.user.id);
  const isStaffViewer = ['admin', 'manager', 'support'].includes(req.user.role);
  const seenCodes = new Set();
  const orders = [];
  for (const o of rawOrders) {
    const key = String(o.orderCode || o.id || '');
    if (key && seenCodes.has(key)) continue;
    if (key) seenCodes.add(key);

    const wf = orderWorkflow.classifyOrder(o);
    const canReviewOrder = wf.effectiveStatus === 'completed' && o.paymentStatus === 'paid';
    const items = (o.items || []).map(item => {
      if (!item || typeof item !== 'object') return item;
      const pidRaw = String(item.productId || item.product || '').trim();
      const prod = (pidRaw ? (dbStore.getProductById(pidRaw) || dbStore.getProductBySlug(pidRaw)) : null) ||
        (item.productSlug ? dbStore.getProductBySlug(item.productSlug) : null);
      const cat = prod
        ? (dbStore.getCategoryById(prod.category) || dbStore.getCategoryBySlug(prod.categorySlug || prod.category))
        : null;
      const productAvailable = Boolean(
        prod &&
        !prod.isDeleted &&
        ((!prod.isHidden && !(cat && (cat.isHidden || cat.isDeleted))) || isStaffViewer)
      );

      let existingReview = null;
      if (canReviewOrder) {
        const lookupKeys = [pidRaw, String(item.product || '').trim(), String(item.productSlug || '').trim(), String(prod?.id || '').trim(), String(prod?._id || '').trim(), String(prod?.slug || '').trim()].filter(Boolean);
        for (const k of lookupKeys) {
          if (verifiedReviewMap.has(k)) {
            existingReview = verifiedReviewMap.get(k);
            break;
          }
        }
      }

      const productPath = prod ? `/product/${encodeURIComponent(prod.slug || prod.id)}` : '';
      const writeUrl = productAvailable
        ? `${productPath}?review=write&order=${encodeURIComponent(o.orderCode || '')}#write-review`
        : '';
      const viewUrl = productAvailable
        ? ((existingReview && !existingReview.isHidden)
            ? `${productPath}?reviewId=${encodeURIComponent(existingReview.id)}#review-${encodeURIComponent(existingReview.id)}`
            : `${productPath}#reviews`)
        : '';

      return {
        ...item,
        productUrl: productAvailable ? productPath : '',
        productAvailable,
        reviewAction: {
          eligible: canReviewOrder,
          productAvailable,
          hasVerifiedReview: Boolean(existingReview),
          reviewId: existingReview ? String(existingReview.id) : '',
          reviewRating: existingReview ? (Number(existingReview.rating) || 0) : 0,
          reviewHidden: Boolean(existingReview && existingReview.isHidden),
          writeUrl,
          viewUrl
        }
      };
    });

    orders.push({
      ...o,
      items,
      workflow: wf
    });
  }
  const customerOrderCounts = orderWorkflow.computeCustomerOrderCounts(orders);
  const membershipTier = getMembershipTier(req.user, orders);
  const checkoutPolicy = checkoutGuardService.getCheckoutPolicyForClient({
    req,
    user: req.user,
    customerPhone: req.user.phone || '',
    orders: dbStore.data.orders || [],
    restrictions: dbStore.getCheckoutRestrictions()
  });

  const returnRequests = await returnRequestStore.getRequestsForUser(req.user.id).catch(() => []);
  const returnsByOrderCode = {};
  for (const r of returnRequests) {
    const code = String(r.orderCode || '').toUpperCase();
    if (!code) continue;
    if (!returnsByOrderCode[code]) returnsByOrderCode[code] = [];
    returnsByOrderCode[code].push(r);
  }

  const profileOrderDetails = orders.map(o => {
    const codeKey = String(o.orderCode || '').toUpperCase();
    return orderWorkflow.buildCustomerOrderDetail(o, {
      returnRequests: returnsByOrderCode[codeKey] || []
    });
  });

  const wishlist = await wishlistStore
    .getUserWishlist(req.user.id)
    .catch(() => ({ userId: req.user.id, count: 0, productIds: [], items: [] }));
  res.locals.initialWishlistIds = wishlist.productIds || [];

  const stockAlerts = await stockAlertStore.listAlertsForUser(req.user).catch(() => []);

  res.render('pages/profile', {
    title: 'Hồ Sơ Của Tôi | Atelier Accessories',
    user: req.user,
    orders,
    profileOrderDetails,
    customerOrderCounts,
    membershipTier,
    checkoutPolicy,
    returnRequests,
    returnsByOrderCode,
    wishlist,
    stockAlerts,
    vietqrBankName: paymentService.getVietQRConfig().bankName,
    currentPath: '/profile'
  });
};

// @desc    Logout Web SSR
// @route   GET /logout
const logoutWeb = (req, res) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.clearCookie('token', getClearAuthCookieOptions(req));
  res.clearCookie('token', { path: '/' });
  res.clearCookie('token');
  res.redirect('/login?logged_out=1');
};

// @desc    Render About Page
// @route   GET /about
const renderAbout = (req, res) => {
  res.render('pages/about', {
    title: 'Về Atelier Accessories | Câu Chuyện Thương Hiệu & Di Sản Chế Tác',
    currentPath: '/about'
  });
};

// @desc    Render Contact & Stores Page
// @route   GET /contact
const renderContact = (req, res) => {
  const stores = dbStore.getStores();
  res.render('pages/contact', {
    title: 'Hệ Thống Cửa Hàng & Liên Hệ | Atelier Accessories',
    stores,
    currentPath: '/contact'
  });
};

// @desc    Render Fashion Journal / Blog Page
// @route   GET /blog
const renderBlog = (req, res) => {
  const { category, search, sort } = req.query;
  const filterCat = (category && category !== 'all' && category !== 'Tất Cả Bài Viết') ? category : undefined;

  const blogs = dbStore.getBlogPosts({
    category: filterCat,
    search: search ? String(search).trim() : undefined,
    sort: sort || 'newest',
    includeHidden: false
  });

  const allPublicBlogs = dbStore.getBlogPosts({ includeHidden: false });
  const rawCategories = allPublicBlogs.map(b => b.category).filter(Boolean);
  const categories = ['Tất Cả Bài Viết', ...Array.from(new Set(rawCategories))];

  // Pick cover story (either first featured or first in list)
  let coverStory = null;
  let gridBlogs = blogs;

  if (!search && (!filterCat || filterCat === 'all')) {
    const featuredIndex = blogs.findIndex(b => b.isFeatured);
    if (featuredIndex !== -1) {
      coverStory = blogs[featuredIndex];
      gridBlogs = blogs.filter((_, idx) => idx !== featuredIndex);
    } else if (blogs.length > 0) {
      coverStory = blogs[0];
      gridBlogs = blogs.slice(1);
    }
  }

  res.render('pages/blog', {
    title: 'Tạp Chí Thời Trang & Mẹo Phối Đồ | Atelier Journal',
    blogs,
    coverStory,
    gridBlogs,
    allBlogsCount: allPublicBlogs.length,
    categories,
    selectedCategory: category || 'all',
    searchQuery: search || '',
    selectedSort: sort || 'newest',
    currentPath: '/blog'
  });
};

// @desc    Render Blog Detail Page
// @route   GET /blog/:slug
const renderBlogDetail = (req, res) => {
  const { slug } = req.params;
  const isAdmin = req.user && ['admin', 'manager'].includes(req.user.role);
  const blog = dbStore.getBlogPostBySlug(slug, isAdmin);
  if (!blog) {
    return res.status(404).render('pages/404', {
      title: 'Không Tìm Thấy Bài Viết | Atelier Journal',
      message: 'Bài viết bạn đang tìm không tồn tại hoặc đã bị tạm ẩn.'
    });
  }

  // Tăng lượt xem bài viết
  dbStore.incrementBlogViews(blog.id);

  const relatedBlogs = dbStore.getBlogPosts({ includeHidden: false }).filter(b => b.slug !== slug && b.id !== blog.id).slice(0, 2);
  const featuredProducts = dbStore.getProducts({ isFeatured: true, limit: 3 }).products;

  res.render('pages/blog-detail', {
    title: `${blog.title} | Atelier Journal`,
    blog,
    relatedBlogs,
    featuredProducts,
    currentPath: '/blog'
  });
};

// @desc    Render Lookbook Page
// @route   GET /lookbook
const renderLookbook = (req, res) => {
  const featuredProducts = dbStore.getProducts({ isFeatured: true, limit: 6 }).products;
  res.render('pages/lookbook', {
    title: 'Bộ Sưu Tập Lookbook Thu Đông 2026 | Atelier Style',
    featuredProducts,
    currentPath: '/lookbook'
  });
};

// @desc    Render Same-Category Product Comparison Page
// @route   GET /compare
const renderCompare = (req, res) => {
  const rawIds = req.query?.ids || '';
  const categoryHint = req.query?.category || '';
  const compareData = compareHelper.buildComparePayload(rawIds, { categoryHint });
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');

  res.render('pages/compare', {
    title: compareData.activeCategory
      ? `So Sánh ${compareData.activeCategory.name} | Atelier Accessories`
      : 'So Sánh Phụ Kiện Chính Hãng | Atelier Accessories',
    compareData,
    rawIdsQuery: String(rawIds || '').trim(),
    currentPath: '/compare',
    query: req.query || {}
  });
};

module.exports = {
  renderHome,
  renderShop,
  renderProductDetail,
  renderCompare,
  renderCart,
  renderCheckout,
  renderPaymentPage,
  renderVnpayGateway,
  renderOrderSuccess,
  renderTrackOrder,
  renderLogin,
  renderRegister,
  renderForgotPassword,
  renderProfile,
  renderAbout,
  renderContact,
  renderBlog,
  renderBlogDetail,
  renderLookbook,
  logoutWeb
};

