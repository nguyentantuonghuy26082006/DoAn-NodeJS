const dbStore = require('../../services/dbStore');
const chatConfigStore = require('../../services/chatConfigStore');
const supportChatStore = require('../../services/supportChatStore');
const returnRequestStore = require('../../services/returnRequestStore');
const inventoryLogStore = require('../../services/inventoryLogStore');
const priceHistoryStore = require('../../services/priceHistoryStore');
const { buildActiveProductCatalog } = require('../api/inventoryController');
const { getMembershipTier } = require('../../utils/membershipHelper');
const orderWorkflow = require('../../utils/orderWorkflow');
const paymentService = require('../../services/paymentService');
const checkoutGuardService = require('../../services/checkoutGuardService');
const sizeCatalog = require('../../utils/sizeCatalog');
const { toVnDateKey, getVnDayStart, fillVnDateRange } = require('../../utils/vnTime');

const LOW_STOCK_THRESHOLD = 10;
const CATEGORY_PALETTE = ['#D97706', '#2563EB', '#059669', '#7C3AED', '#DC2626', '#EA580C', '#0891B2', '#4F46E5', '#DB2777', '#65A30D'];

function toLocalDateKey(dateInput) {
  return toVnDateKey(dateInput);
}

function formatDayMonth(dateKey) {
  const parts = String(dateKey).split('-');
  if (parts.length !== 3) return dateKey;
  return `${parts[2]}/${parts[1]}`;
}

function findProductForOrderItem(products, item) {
  const pid = item.productId ? String(item.productId) : '';
  const pname = item.productName ? item.productName.trim().toLowerCase() : '';
  return products.find(p =>
    (pid && (p.id === pid || String(p._id) === pid || p.slug === pid)) ||
    (pname && p.name && p.name.trim().toLowerCase() === pname)
  );
}

function findCategoryForProduct(categories, prod) {
  if (!prod) return null;
  const pCat = prod.category ? String(prod.category) : '';
  const pCatSlug = prod.categorySlug ? String(prod.categorySlug) : '';
  return categories.find(c =>
    (pCat && (c.id === pCat || String(c._id) === pCat || c.slug === pCat)) ||
    (pCatSlug && c.slug === pCatSlug)
  ) || null;
}

// @desc    Admin Dashboard Overview with Comprehensive Real-time Analytics
// @route   GET /admin
const renderDashboard = (req, res) => {
  const allProductsRaw = dbStore.data.products || [];
  const products = allProductsRaw.filter(p => !p.isDeleted);
  const allOrders = dbStore.getAllOrders() || [];
  const users = dbStore.getAllUsers() || [];
  const categories = dbStore.getCategories({ includeHidden: true, includeDeleted: false }) || [];

  const rawRange = String(req.query?.range || 'all').toLowerCase();
  const activeRange = ['7d', '30d', 'all'].includes(rawRange) ? rawRange : 'all';
  const rangeLabels = {
    all: 'Toàn thời gian',
    '7d': '7 ngày gần nhất',
    '30d': '30 ngày gần nhất'
  };

  const now = new Date();
  let rangeStart = null;
  if (activeRange === '7d' || activeRange === '30d') {
    const daysBack = activeRange === '7d' ? 6 : 29;
    rangeStart = getVnDayStart(now, daysBack);
  }

  const orders = rangeStart
    ? allOrders.filter(o => new Date(o.createdAt) >= rangeStart)
    : allOrders;

  // 1. Core Financial & Operational KPIs
  // Only recognize revenue from non-closed orders that are COD or already paid online
  const isClosedOrder = (o) => orderWorkflow.classifyOrder(o).isClosed;
  const validOrders = orders.filter(o => !isClosedOrder(o));
  const isRevenueRecognizedOrder = (o) => {
    const wf = orderWorkflow.classifyOrder(o);
    return !wf.isClosed && (!wf.isOnline || wf.isPaid);
  };
  const recognizedOrders = validOrders.filter(isRevenueRecognizedOrder);
  const unpaidOnlineOrders = validOrders.filter(o => o.paymentMethod !== 'cod' && o.paymentStatus !== 'paid');
  const unpaidOnlineCount = unpaidOnlineOrders.length;
  const unpaidOnlineAmount = unpaidOnlineOrders.reduce((sum, o) => sum + (Number(o.totalAmount) || 0), 0);

  const getOrderRefunded = (o) => Math.min(Math.max(0, Number(o.totalAmount) || 0), Math.max(0, Number(o.refundedAmount) || 0));
  const getOrderNetRevenue = (o) => Math.max(0, (Number(o.totalAmount) || 0) - getOrderRefunded(o));

  const totalRefundedAmount = recognizedOrders.reduce((sum, o) => sum + getOrderRefunded(o), 0);
  const refundedOrdersCount = recognizedOrders.filter(o => getOrderRefunded(o) > 0).length;
  const totalRevenue = recognizedOrders.reduce((sum, o) => sum + getOrderNetRevenue(o), 0);
  const totalOrders = orders.length;
  const awaitingOrReconcilingOrders = orders.filter(o => {
    const st = orderWorkflow.classifyOrder(o).effectiveStatus;
    return st === 'awaiting_payment' || st === 'reconciling';
  }).length;
  const completedOrders = orders.filter(o => orderWorkflow.classifyOrder(o).effectiveStatus === 'completed').length;
  const pendingOrders = orders.filter(o => orderWorkflow.classifyOrder(o).effectiveStatus === 'pending').length;
  const shippingOrders = orders.filter(o => orderWorkflow.classifyOrder(o).effectiveStatus === 'shipping').length;
  const confirmedOrders = orders.filter(o => orderWorkflow.classifyOrder(o).effectiveStatus === 'confirmed').length;
  const cancelledOrders = orders.filter(o => isClosedOrder(o)).length;

  const completedRevenue = recognizedOrders
    .filter(o => o.orderStatus === 'completed')
    .reduce((sum, o) => sum + getOrderNetRevenue(o), 0);
  const totalShippingRevenue = recognizedOrders.reduce((sum, o) => sum + (Number(o.shippingFee) || 0), 0);

  const aov = recognizedOrders.length ? Math.round(totalRevenue / recognizedOrders.length) : 0;
  const fulfillmentRate = validOrders.length ? Math.round((completedOrders / validOrders.length) * 100) : 0;

  let totalItemsSold = 0;
  recognizedOrders.forEach(o => {
    (o.items || []).forEach(it => {
      totalItemsSold += (Number(it.quantity) || 1);
    });
  });

  const avgItemsPerOrder = recognizedOrders.length ? (totalItemsSold / recognizedOrders.length).toFixed(1) : '0.0';
  const validOrdersCount = validOrders.length;
  const recognizedOrdersCount = recognizedOrders.length;
  const paidOrders = recognizedOrders.filter(o => o.paymentStatus === 'paid');
  const paidRevenue = paidOrders.reduce((sum, o) => sum + getOrderNetRevenue(o), 0);
  const paidRate = totalRevenue > 0 ? Math.round((paidRevenue / totalRevenue) * 100) : 0;

  const totalStock = products.reduce((sum, p) => sum + (Number(p.stock) || 0), 0);
  const outOfStockProducts = products.filter(p => Number(p.stock) <= 0);
  const lowStockProducts = products.filter(p => Number(p.stock) > 0 && Number(p.stock) <= LOW_STOCK_THRESHOLD);
  const stockAlertCount = outOfStockProducts.length + lowStockProducts.length;

  // 2. Timeline Analytics (Daily Revenue & Order Trends)
  const dailyMap = {};
  orders
    .slice()
    .sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt))
    .forEach(o => {
      const dateKey = toLocalDateKey(o.createdAt);
      if (!dateKey) return;
      if (!dailyMap[dateKey]) {
        dailyMap[dateKey] = { revenue: 0, orders: 0 };
      }
      dailyMap[dateKey].orders += 1;
      if (isRevenueRecognizedOrder(o)) {
        dailyMap[dateKey].revenue += getOrderNetRevenue(o);
      }
    });

  let timelineKeys = Object.keys(dailyMap).sort();
  const todayKey = toLocalDateKey(now);

  if (rangeStart) {
    timelineKeys = fillVnDateRange(toLocalDateKey(rangeStart), todayKey);
  } else if (timelineKeys.length > 0) {
    const [ey, em, ed] = timelineKeys[0].split('-').map(Number);
    const [ty, tm, td] = todayKey.split('-').map(Number);
    const earliestUtc = Date.UTC(ey, em - 1, ed);
    const todayUtc = Date.UTC(ty, tm - 1, td);
    const daySpan = Math.round((todayUtc - earliestUtc) / (1000 * 60 * 60 * 24));
    if (daySpan >= 0 && daySpan <= 60) {
      timelineKeys = fillVnDateRange(timelineKeys[0], todayKey);
    }
  } else {
    timelineKeys = [todayKey];
  }

  const timelineLabels = timelineKeys.map(formatDayMonth);
  const timelineRevenue = timelineKeys.map(k => (dailyMap[k] ? dailyMap[k].revenue : 0));
  const timelineOrders = timelineKeys.map(k => (dailyMap[k] ? dailyMap[k].orders : 0));

  // 3. Category Revenue & Sales Distribution (Net product revenue reconciled to totalRevenue - shipping)
  const catStatsMap = {};
  categories.forEach(c => {
    catStatsMap[c.id] = { id: c.id, name: c.name, revenue: 0, count: 0 };
  });
  let uncategorizedStats = { id: '__other__', name: 'Khác / Ngừng kinh doanh', revenue: 0, count: 0 };

  recognizedOrders.forEach(o => {
    const items = Array.isArray(o.items) ? o.items : [];
    if (items.length === 0) return;

    const orderProductNet = Math.max(0, getOrderNetRevenue(o) - (Number(o.shippingFee) || 0));
    const itemEntries = items.map(it => {
      const prod = findProductForOrderItem(allProductsRaw, it);
      const cat = findCategoryForProduct(categories, prod);
      const unitPrice = Number(it.price) || Number(prod?.price) || 0;
      const qty = Number(it.quantity) || 1;
      return { cat, qty, gross: unitPrice * qty };
    });

    const itemsGrossSum = itemEntries.reduce((s, e) => s + e.gross, 0);
    let distributed = 0;

    itemEntries.forEach((entry, idx) => {
      const isLast = idx === itemEntries.length - 1;
      let netShare = 0;
      if (isLast) {
        netShare = Math.max(0, orderProductNet - distributed);
      } else if (itemsGrossSum > 0) {
        netShare = Math.round((entry.gross / itemsGrossSum) * orderProductNet);
      } else {
        netShare = Math.round(orderProductNet / itemEntries.length);
      }
      distributed += netShare;

      if (entry.cat && catStatsMap[entry.cat.id]) {
        catStatsMap[entry.cat.id].revenue += netShare;
        catStatsMap[entry.cat.id].count += entry.qty;
      } else {
        uncategorizedStats.revenue += netShare;
        uncategorizedStats.count += entry.qty;
      }
    });
  });

  const categoryEntries = Object.values(catStatsMap);
  if (uncategorizedStats.revenue > 0 || uncategorizedStats.count > 0) {
    categoryEntries.push(uncategorizedStats);
  }
  const categoryLabels = categoryEntries.map(c => c.name);
  const categoryRevenues = categoryEntries.map(c => c.revenue);
  const categoryColors = categoryEntries.map((_, idx) =>
    CATEGORY_PALETTE[idx] || `hsl(${(idx * 47) % 360}, 70%, 48%)`
  );
  const totalCategoryRevenue = categoryRevenues.reduce((sum, v) => sum + v, 0);

  // 4. Payment Gateway Breakdown (based on recognizedOrders so count & amount align 100%)
  const paymentMap = {
    cod: { label: 'COD (Tiền Mặt)', count: 0, amount: 0, color: '#3B82F6' },
    vnpay: { label: 'Ví VNPAY QR', count: 0, amount: 0, color: '#059669' },
    momo: { label: 'Ví MoMo', count: 0, amount: 0, color: '#EC4899' },
    bank_transfer: { label: 'Chuyển Khoản Ngân Hàng', count: 0, amount: 0, color: '#D97706' }
  };

  recognizedOrders.forEach(o => {
    const method = o.paymentMethod || 'cod';
    if (!paymentMap[method]) {
      paymentMap[method] = { label: method, count: 0, amount: 0, color: '#64748B' };
    }
    paymentMap[method].count += 1;
    paymentMap[method].amount += getOrderNetRevenue(o);
  });

  // 5. Order Status Summary
  const orderStatusSummary = {
    awaiting_or_reconciling: { label: 'Chờ TT / Đối soát', count: awaitingOrReconcilingOrders, color: '#EA580C' },
    pending: { label: 'Chờ xác nhận', count: pendingOrders, color: '#F59E0B' },
    confirmed: { label: 'Đã xác nhận', count: confirmedOrders, color: '#3B82F6' },
    shipping: { label: 'Đang giao hàng', count: shippingOrders, color: '#6366F1' },
    completed: { label: 'Hoàn thành', count: completedOrders, color: '#10B981' },
    cancelled: { label: 'Đã hủy', count: cancelledOrders, color: '#EF4444' }
  };

  // 6. Top-Selling Products (Bestsellers Ranking)
  const productSalesMap = {};
  recognizedOrders.forEach(o => {
    (o.items || []).forEach(it => {
      if (!it.productId && !it.productName) return;
      const matched = findProductForOrderItem(allProductsRaw, it);
      const canonicalId = matched ? matched.id : (it.productId || it.productName);
      if (!productSalesMap[canonicalId]) {
        productSalesMap[canonicalId] = {
          id: canonicalId,
          canEdit: Boolean(matched && !matched.isDeleted),
          name: (matched && matched.name) || it.productName || 'Phụ kiện Atelier',
          image: (matched && matched.images && matched.images[0]) || it.image || '/images/placeholder-accessory.svg',
          price: (matched && matched.price) || Number(it.price) || 0,
          quantitySold: 0,
          totalRevenue: 0
        };
      }
      const qty = Number(it.quantity) || 1;
      const price = Number(it.price) || (matched ? Number(matched.price) : 0);
      productSalesMap[canonicalId].quantitySold += qty;
      productSalesMap[canonicalId].totalRevenue += (price * qty);
    });
  });

  const topProducts = Object.values(productSalesMap)
    .map(sp => {
      const matched = findProductForOrderItem(allProductsRaw, { productId: sp.id, productName: sp.name });
      const cat = findCategoryForProduct(categories, matched);
      return {
        ...sp,
        stock: matched ? matched.stock : 0,
        categoryName: cat ? cat.name : 'Phụ Kiện',
        rating: matched ? (matched.rating || 5) : 5
      };
    })
    .sort((a, b) => (b.quantitySold - a.quantitySold) || (b.totalRevenue - a.totalRevenue))
    .slice(0, 5);

  // 7. Inventory Watchlist (Lowest Stock Products with unified LOW_STOCK_THRESHOLD)
  const maxWarehouseStock = Math.max(60, ...products.map(p => Number(p.stock) || 0));
  const watchlistLimit = Math.max(5, stockAlertCount);
  const inventoryWatchlist = products
    .slice()
    .sort((a, b) => Number(a.stock) - Number(b.stock))
    .slice(0, watchlistLimit)
    .map(p => {
      const cat = findCategoryForProduct(categories, p);
      const stockVal = Number(p.stock) || 0;
      const barPct = stockVal <= 0 ? 0 : Math.max(4, Math.min(100, Math.round((stockVal / maxWarehouseStock) * 100)));
      const status = stockVal <= 0 ? 'Hết hàng' : (stockVal <= LOW_STOCK_THRESHOLD ? 'Sắp hết hàng' : 'Tồn kho ổn định');
      const badgeClass = stockVal <= 0 ? 'badge-soft-red' : (stockVal <= LOW_STOCK_THRESHOLD ? 'badge-soft-amber' : 'badge-soft-green');
      const barColor = stockVal <= 0 ? '#EF4444' : (stockVal <= LOW_STOCK_THRESHOLD ? '#F59E0B' : '#10B981');
      return {
        id: p.id,
        name: p.name,
        categoryName: cat ? cat.name : 'Phụ Kiện',
        stock: stockVal,
        price: Number(p.price) || 0,
        image: (p.images && p.images[0]) || p.image || '/images/placeholder-accessory.svg',
        status,
        badgeClass,
        barPct,
        barColor
      };
    });

  // 8. Customer Loyalty Tiers Breakdown
  const loyaltyCounts = { new: 0, silver: 0, gold: 0, vip: 0, admin: 0, manager: 0, support: 0 };
  users.forEach(u => {
    const userOrders = dbStore.getOrdersByUserId(u.id || u._id);
    const tier = getMembershipTier(u, userOrders);
    if (tier && loyaltyCounts[tier.level] !== undefined) {
      loyaltyCounts[tier.level] += 1;
    }
  });
  const loyalCustomersCount = loyaltyCounts.silver + loyaltyCounts.gold + loyaltyCounts.vip;

  // 9. Recent Orders
  const recentOrders = orders.slice(0, 6);

  res.render('pages/admin/dashboard', {
    title: 'Bảng Điều Khiển Quản Trị Hệ Thống | Atelier Admin',
    activeRange,
    rangeLabel: rangeLabels[activeRange],
    stats: {
      totalRevenue,
      completedRevenue,
      totalRefundedAmount,
      refundedOrdersCount,
      totalShippingRevenue,
      totalCategoryRevenue,
      validOrdersCount,
      recognizedOrdersCount,
      unpaidOnlineCount,
      unpaidOnlineAmount,
      totalOrders,
      allTimeTotalOrders: allOrders.length,
      awaitingOrReconcilingOrders,
      completedOrders,
      pendingOrders,
      shippingOrders,
      confirmedOrders,
      cancelledOrders,
      aov,
      fulfillmentRate,
      totalItemsSold,
      avgItemsPerOrder,
      paidRevenue,
      paidRate,
      totalProducts: products.length,
      totalStock,
      lowStockThreshold: LOW_STOCK_THRESHOLD,
      lowStockCount: stockAlertCount,
      outOfStockCount: outOfStockProducts.length,
      totalUsers: users.length,
      totalCustomers: users.filter(u => u.role === 'user').length,
      loyalCustomersCount
    },
    analytics: {
      categoryCount: categoryEntries.length,
      timelineLabels: JSON.stringify(timelineLabels),
      timelineRevenue: JSON.stringify(timelineRevenue),
      timelineOrders: JSON.stringify(timelineOrders),
      categoryLabels: JSON.stringify(categoryLabels),
      categoryRevenues: JSON.stringify(categoryRevenues),
      categoryColors: JSON.stringify(categoryColors),
      paymentMap,
      paymentLabels: JSON.stringify(Object.values(paymentMap).map(p => p.label)),
      paymentCounts: JSON.stringify(Object.values(paymentMap).map(p => p.count)),
      paymentColors: JSON.stringify(Object.values(paymentMap).map(p => p.color)),
      orderStatusSummary,
      orderStatusLabels: JSON.stringify(Object.values(orderStatusSummary).map(s => s.label)),
      orderStatusCounts: JSON.stringify(Object.values(orderStatusSummary).map(s => s.count)),
      orderStatusColors: JSON.stringify(Object.values(orderStatusSummary).map(s => s.color)),
      loyaltyCounts
    },
    topProducts,
    inventoryWatchlist,
    recentOrders,
    categories,
    currentPath: '/admin'
  });
};

// @desc    Admin Product Management
// @route   GET /admin/products
const renderProducts = (req, res) => {
  const { search, category, stockStatus, visibility, sort = 'newest', page = 1 } = req.query;
  const data = dbStore.getProducts({
    search,
    category,
    stockStatus,
    visibility,
    includeHidden: true,
    sort,
    page: Number(page),
    limit: 50
  });
  const categories = dbStore.getCategories();
  const activeProducts = (dbStore.data.products || []).filter(p => !p.isDeleted);
  const trashProducts = dbStore.getTrashProducts();
  const totalStock = activeProducts.reduce((sum, p) => sum + (Number(p.stock) || 0), 0);
  const lowStockCount = activeProducts.filter(p => Number(p.stock) > 0 && Number(p.stock) <= 10).length;
  const outOfStockCount = activeProducts.filter(p => Number(p.stock) <= 0).length;
  const hiddenCount = activeProducts.filter(p => p.isHidden === true).length;
  const activeCount = activeProducts.filter(p => !p.isHidden).length;

  res.render('pages/admin/products', {
    title: 'Quản Lý Sản Phẩm | Atelier Admin',
    products: data.products,
    trashProducts,
    pagination: data.pagination,
    categories,
    query: req.query,
    stats: {
      totalProducts: activeProducts.length,
      activeCount,
      totalStock,
      lowStockCount,
      outOfStockCount,
      hiddenCount,
      trashCount: trashProducts.length
    },
    currentPath: '/admin/products'
  });
};

// @desc    Admin New Product Form
// @route   GET /admin/products/new
const renderNewProduct = (req, res) => {
  const categories = dbStore.getCategories();
  res.render('pages/admin/product-form', {
    title: 'Thêm Mới Sản Phẩm | Atelier Admin',
    categories,
    product: null,
    isEdit: false,
    sizeCatalog: {
      presets: sizeCatalog.SIZE_PRESETS,
      guides: sizeCatalog.SIZE_GUIDE_TABLES
    },
    currentPath: '/admin/products'
  });
};

// @desc    Admin Edit Product Form
// @route   GET /admin/products/edit/:id
const renderEditProduct = (req, res) => {
  const { id } = req.params;
  const product = dbStore.getProductById(id);
  if (!product) return res.redirect('/admin/products');

  const categories = dbStore.getCategories();
  res.render('pages/admin/product-form', {
    title: `Chỉnh Sửa Sản Phẩm: ${product.name} | Atelier Admin`,
    categories,
    product,
    isEdit: true,
    sizeCatalog: {
      presets: sizeCatalog.SIZE_PRESETS,
      guides: sizeCatalog.SIZE_GUIDE_TABLES
    },
    currentPath: '/admin/products'
  });
};

// @desc    Admin Category Management
// @route   GET /admin/categories
const renderCategories = (req, res) => {
  const categories = dbStore.getCategories({ includeHidden: true, includeDeleted: false });
  const trashCategories = dbStore.getTrashCategories();
  const totalCategories = categories.length;
  const activeCount = categories.filter(c => !c.isHidden).length;
  const hiddenCount = categories.filter(c => c.isHidden).length;
  const totalProducts = (dbStore.data.products || []).filter(p => !p.isDeleted).length;

  res.render('pages/admin/categories', {
    title: 'Quản Lý Danh Mục Phụ Kiện | Atelier Admin',
    categories,
    trashCategories,
    stats: {
      totalCategories,
      activeCount,
      hiddenCount,
      totalProducts,
      trashCount: trashCategories.length
    },
    currentPath: '/admin/categories'
  });
};

// @desc    Admin Order Management
// @route   GET /admin/orders
const renderOrders = (req, res) => {
  dbStore.expireStaleUnpaidOrders({ force: true });
  const rawOrders = dbStore.getAllOrders();
  const orders = rawOrders.map(o => ({
    ...o,
    workflow: orderWorkflow.classifyOrder(o)
  }));
  const trashOrders = dbStore.getTrashOrders().map(o => ({
    ...o,
    workflow: orderWorkflow.classifyOrder(o)
  }));
  const orderStats = orderWorkflow.computeAdminOrderStats(orders, trashOrders);
  const restrictions = dbStore.getCheckoutRestrictions();
  const abuseSummary = checkoutGuardService.getAbuseSummary24h(dbStore.getAllOrders(true), restrictions);

  res.render('pages/admin/orders', {
    title: 'Quản Lý Đơn Hàng | Atelier Admin',
    orders,
    trashOrders,
    orderStats,
    orderTransitions: orderWorkflow.ALLOWED_STATUS_TRANSITIONS,
    vietqrBankName: paymentService.getVietQRConfig().bankName,
    abuseSummary,
    checkoutRestrictions: restrictions,
    query: req.query || {},
    currentPath: '/admin/orders'
  });
};

// @desc    Admin Voucher & Promotions Management
// @route   GET /admin/vouchers
const renderVouchers = (req, res) => {
  const { search, type, targetAudience, status } = req.query;
  const vouchers = dbStore.getAllVouchers({
    search,
    type,
    targetAudience,
    status,
    includeDeleted: false
  });
  const trashVouchers = dbStore.getTrashVouchers();
  const stats = dbStore.getVoucherStats();

  res.render('pages/admin/vouchers', {
    title: 'Quản Lý Voucher & Khuyến Mãi | Atelier Admin',
    vouchers,
    trashVouchers,
    stats,
    query: req.query,
    currentPath: '/admin/vouchers'
  });
};

// @desc    Admin Customer Management (CRM)
// @route   GET /admin/users
const renderUsers = (req, res) => {
  const { search, status, authProvider, tier } = req.query;
  const customers = dbStore.getCustomerUsers({ search, status, authProvider, tier });
  const trashCustomers = dbStore.getTrashUsers().filter(u => u.role === 'user');
  const stats = dbStore.getCustomerStats();
  const restrictions = dbStore.getCheckoutRestrictions();
  const abuseSummary = checkoutGuardService.getAbuseSummary24h(dbStore.getAllOrders(true), restrictions);

  res.render('pages/admin/users', {
    title: 'Quản Lý Khách Hàng (CRM) | Atelier Admin',
    users: customers,
    customers,
    trashUsers: trashCustomers,
    getCustomerLoginProvider: dbStore.getCustomerLoginProvider,
    stats,
    abuseSummary,
    checkoutRestrictions: restrictions,
    query: req.query,
    currentPath: '/admin/users'
  });
};

// @desc    Admin Reviews Management
// @route   GET /admin/reviews
const renderReviews = (req, res) => {
  const { search, rating, productId, visibility, verified } = req.query;
  const { reviews, stats } = dbStore.getAllReviews({ search, rating, productId, visibility, verified });
  const trashReviews = dbStore.getTrashReviews();
  const allProducts = (dbStore.data.products || []).filter(p => !p.isDeleted);

  res.render('pages/admin/reviews', {
    title: 'Quản Lý Đánh Giá Khách Hàng | Atelier Admin',
    reviews,
    trashReviews,
    stats,
    allProducts,
    query: req.query,
    currentPath: '/admin/reviews'
  });
};

// @desc    Admin Blog & Articles Management
// @route   GET /admin/blogs
const renderBlogs = (req, res) => {
  const { search, category, visibility } = req.query;
  const blogs = dbStore.getBlogPosts({
    search,
    category,
    visibility,
    includeHidden: true
  });
  const trashBlogs = dbStore.getTrashBlogs();
  const stats = dbStore.getBlogStats();

  // Extract unique categories from all active blogs
  const allBlogs = (dbStore.data.blogs || []).filter(b => !b.isDeleted);
  const defaultCats = ['Phong Cách & Phối Đồ', 'Xu Hướng Phụ Kiện', 'Mẹo Phối Đồ', 'Bộ Sưu Tập'];
  const customCats = allBlogs.map(b => b.category).filter(Boolean);
  const categoriesList = Array.from(new Set([...defaultCats, ...customCats]));

  res.render('pages/admin/blogs', {
    title: 'Quản Lý Bài Viết & Tạp Chí Thời Trang | Atelier Admin',
    blogs,
    trashBlogs,
    stats,
    categoriesList,
    query: req.query,
    currentPath: '/admin/blogs'
  });
};

// @desc    Admin Contact & Customer Inquiries Management
// @route   GET /admin/contacts
const renderContacts = async (req, res) => {
  res.set('Cache-Control', 'no-store, private');
  await chatConfigStore.ensureLoaded();
  const { status, search, tab } = req.query;
  let contacts = dbStore.getAllContacts(false);

  if (status && status !== 'all') {
    contacts = contacts.filter(c => c.status === status);
  }

  if (search && search.trim()) {
    const q = search.trim().toLowerCase();
    contacts = contacts.filter(c =>
      (c.name && c.name.toLowerCase().includes(q)) ||
      (c.email && c.email.toLowerCase().includes(q)) ||
      (c.phone && c.phone.includes(q)) ||
      (c.message && c.message.toLowerCase().includes(q)) ||
      (c.topicLabel && c.topicLabel.toLowerCase().includes(q))
    );
  }

  const trashContacts = dbStore.getTrashContacts();
  const stats = dbStore.getContactStats();
  let subscribers = [];
  let subscriberStats = null;
  try {
    const list = await dbStore.getSubscriberList();
    subscribers = list.subscribers;
    subscriberStats = list.stats;
  } catch (error) {
    console.error('[Newsletter] Admin list read failed:', error.code || error.name);
  }
  const chatbotConfig = chatConfigStore.getConfig();
  const chatbotStats = chatConfigStore.getStats();
  const chatbotLogs = chatConfigStore.getRecentLogs(50);

  res.render('pages/admin/contacts', {
    title: 'Hộp Thư Liên Hệ & CSKH | Atelier Admin',
    contacts,
    trashContacts,
    stats,
    subscribers,
    subscriberStats,
    chatbotConfig,
    chatbotStats,
    chatbotLogs,
    activeTab: tab || 'contacts',
    query: req.query,
    currentPath: '/admin/contacts'
  });
};

// @desc    Admin 2-Way Live Support Chat Workspace
// @route   GET /admin/live-chat
const renderLiveChat = async (req, res) => {
  res.set('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  const { stats, conversations, pagination } = await supportChatStore.listAdminConversations({
    page: 1,
    limit: 30
  });
  const staffUser = req.user || res.locals.currentUser || null;
  const staffRole = staffUser && staffUser.role ? String(staffUser.role) : '';
  const canManageLockOrDelete = Boolean(
    staffUser && (staffRole === 'admin' || staffRole === 'manager')
  );
  const staffUsers = dbStore.getStaffUsers({ status: 'active' }) || [];
  const staffOptions = staffUsers
    .filter(u => u && (u.role === 'admin' || dbStore.hasPermission(u.role, 'livechat')))
    .map(u => ({
      id: String(u.id || u._id || ''),
      name: String(u.name || ''),
      role: String(u.role || '')
    }));

  res.render('pages/admin/live-chat', {
    title: 'Chat Trực Tuyến (CSKH) | Atelier Admin',
    liveChatStats: stats,
    conversations,
    liveChatPagination: pagination,
    currentStaff: staffUser
      ? {
          id: String(staffUser.id || staffUser._id || ''),
          name: String(staffUser.name || ''),
          role: staffRole,
          isSupervisor: canManageLockOrDelete
        }
      : { id: '', name: '', role: '', isSupervisor: false },
    staffOptions,
    canDeleteConversation: canManageLockOrDelete,
    canLockConversation: canManageLockOrDelete,
    currentPath: '/admin/live-chat'
  });
};

// @desc    Admin Roles & Permissions Management (RBAC)
// @route   GET /admin/roles
// @desc    Admin Staff Directory & Dynamic RBAC Permission Management
// @route   GET /admin/roles
const renderRoles = (req, res) => {
  const { search, role, status } = req.query;
  const staffUsers = dbStore.getStaffUsers({ search, role, status });
  const trashStaff = dbStore.getTrashStaff();
  const allUsers = dbStore.getAllUsers();
  const candidateUsers = allUsers.filter(u => u.role === 'user');
  const staffStats = dbStore.getStaffStats();
  const modules = dbStore.getAllModules();
  const rawRoles = dbStore.getRoles();

  const roles = rawRoles.map(r => {
    const userCount = allUsers.filter(u => !u.isDeleted && u.role === r.id).length;
    const permissions = dbStore.getRolePermissions(r.id);
    return {
      ...r,
      userCount,
      permissions
    };
  });

  res.render('pages/admin/roles', {
    title: 'Quản Lý Nhân Sự & Phân Quyền (RBAC) | Atelier Admin',
    staffUsers,
    trashStaff,
    trashCount: trashStaff.length,
    allUsers,
    candidateUsers,
    stats: staffStats,
    staffStats,
    roles,
    modules,
    query: req.query,
    currentPath: '/admin/roles'
  });
};

// @desc    Admin Return / Exchange / Warranty (RMA) Management
// @route   GET /admin/returns
const renderReturns = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  try {
    const { status = '', requestType = '', search = '', page = 1 } = req.query || {};
    const result = await returnRequestStore.listAdminRequests({
      status,
      requestType,
      search,
      page: Number(page) || 1,
      limit: 30
    });
    const allOrders = dbStore.getAllOrders ? dbStore.getAllOrders(false) : [];
    const orderByCode = new Map();
    for (const o of allOrders) {
      if (o && o.orderCode) orderByCode.set(String(o.orderCode).trim().toUpperCase(), o);
    }

    const enrichedRequests = (result.requests || []).map(r => {
      const parent = orderByCode.get(String(r.orderCode || '').toUpperCase()) || null;
      return {
        ...r,
        orderSummary: parent
          ? {
              orderCode: parent.orderCode,
              totalAmount: Number(parent.totalAmount) || 0,
              discountAmount: Number(parent.discountAmount) || 0,
              voucherCode: parent.voucherCode || '',
              paymentMethod: parent.paymentMethod || 'cod',
              paymentSubMethod: parent.paymentSubMethod || '',
              paymentBankCode: parent.paymentBankCode || '',
              paymentGateway: parent.paymentGateway || '',
              paymentTransactionNo: parent.paymentTransactionNo || '',
              paidAt: parent.paidAt || null,
              refundStatus: parent.refundStatus || 'none',
              refundedAmount: Number(parent.refundedAmount) || 0,
              shippingAddress: parent.shippingAddress || '',
              createdAt: parent.createdAt || null,
              completedAt: parent.completedAt || null
            }
          : null
      };
    });

    res.render('pages/admin/returns', {
      title: 'Đổi Trả & Bảo Hành | Atelier Admin',
      requests: enrichedRequests,
      stats: result.stats,
      pagination: result.pagination,
      query: req.query || {},
      canDeleteReturn: Boolean(req.user && ['admin', 'manager'].includes(req.user.role)),
      currentPath: '/admin/returns'
    });
  } catch (error) {
    console.error('Error rendering admin returns page:', error);
    res.status(500).render('pages/404', {
      title: 'Lỗi Tải Trang Đổi Trả & Bảo Hành',
      message: 'Đã xảy ra lỗi khi tải danh sách yêu cầu đổi trả / bảo hành.'
    });
  }
};

// @desc    Admin Inventory Movement Audit Ledger
// @route   GET /admin/inventory
const renderInventory = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  try {
    dbStore.expireStaleUnpaidOrders({ force: true });
    const {
      productId = '',
      variantKey = '',
      movementType = '',
      orderCode = '',
      search = '',
      dateFrom = '',
      dateTo = '',
      page = 1
    } = req.query || {};

    const result = await inventoryLogStore.listLogs({
      productId,
      variantKey,
      movementType,
      orderCode,
      search,
      dateFrom,
      dateTo,
      page: Number(page) || 1,
      limit: 30
    });

    const activeProducts = buildActiveProductCatalog();

    res.render('pages/admin/inventory', {
      title: 'Lịch Sử Biến Động Tồn Kho | Atelier Admin',
      logs: result.logs,
      stats: result.stats,
      pagination: result.pagination,
      products: activeProducts,
      query: req.query || {},
      canAdjustStock: Boolean(req.user && ['admin', 'manager'].includes(req.user.role)),
      currentPath: '/admin/inventory'
    });
  } catch (error) {
    console.error('Error rendering admin inventory page:', error);
    res.status(500).render('pages/404', {
      title: 'Lỗi Tải Lịch Sử Tồn Kho',
      message: 'Đã xảy ra lỗi khi tải lịch sử biến động tồn kho.'
    });
  }
};

// @desc    Admin Price Change Audit Ledger
// @route   GET /admin/price-history
const renderPriceHistory = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  try {
    const {
      productId = '',
      variantKey = '',
      changeType = '',
      search = '',
      dateFrom = '',
      dateTo = '',
      page = 1
    } = req.query || {};

    const result = await priceHistoryStore.listLogs({
      productId,
      variantKey,
      changeType,
      search,
      dateFrom,
      dateTo,
      page: Number(page) || 1,
      limit: 30
    });

    const activeProducts = buildActiveProductCatalog();

    res.render('pages/admin/price-history', {
      title: 'Lịch Sử Thay Đổi Giá | Atelier Admin',
      logs: result.logs,
      stats: result.stats,
      pagination: result.pagination,
      products: activeProducts,
      query: req.query || {},
      currentPath: '/admin/price-history'
    });
  } catch (error) {
    console.error('Error rendering admin price history page:', error);
    res.status(500).render('pages/404', {
      title: 'Lỗi Tải Lịch Sử Thay Đổi Giá',
      message: 'Đã xảy ra lỗi khi tải lịch sử thay đổi giá sản phẩm.'
    });
  }
};

module.exports = {
  renderDashboard,
  renderProducts,
  renderNewProduct,
  renderEditProduct,
  renderCategories,
  renderOrders,
  renderReturns,
  renderInventory,
  renderPriceHistory,
  renderVouchers,
  renderUsers,
  renderRoles,
  renderReviews,
  renderBlogs,
  renderContacts,
  renderLiveChat
};
