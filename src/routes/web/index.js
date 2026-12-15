const express = require('express');
const router = express.Router();

const { optionalAuth, protect, authorize } = require('../../middleware/auth');
const webCtrl = require('../../controllers/web/webController');
const adminCtrl = require('../../controllers/web/adminController');

const dbStore = require('../../services/dbStore');
const chatConfigStore = require('../../services/chatConfigStore');
const wishlistStore = require('../../services/wishlistStore');
const notificationStore = require('../../services/notificationStore');

// Apply optionalAuth to public SSR pages so logged-in state is reflected in header
router.use(optionalAuth);

// Inject all categories, active path, and dynamic membershipTier to every SSR view
router.use(async (req, res, next) => {
  res.locals.allCategories = dbStore.getCategories(false);
  res.locals.currentPath = req.path;
  res.locals.query = req.query;
  if (!chatConfigStore._mongoHydrated) {
    chatConfigStore.ensureLoaded().catch(() => {});
  }
  if (!wishlistStore._mongoHydrated) {
    await wishlistStore.ensureHydrated().catch(() => {});
  }
  res.locals.chatbotConfig = chatConfigStore.getPublicConfig();

  if (req.user) {
    const { getMembershipTier } = require('../../utils/membershipHelper');
    const userOrders = dbStore.getOrdersByUserId(req.user.id);
    res.locals.membershipTier = getMembershipTier(req.user, userOrders);
    res.locals.initialUserCart = dbStore.getCartByUserId(req.user.id).items;
    res.locals.initialWishlistIds = wishlistStore.getWishlistIdsSync(req.user.id);
    res.locals.initialUnreadNotifCount = await notificationStore.getUnreadCount(req.user.id).catch(() => 0);
  } else {
    res.locals.membershipTier = null;
    res.locals.initialUserCart = [];
    res.locals.initialWishlistIds = [];
    res.locals.initialUnreadNotifCount = 0;
  }

  if (req.user || ['/cart', '/checkout', '/profile', '/login', '/register'].includes(req.path)) {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  }

  // Dynamic RBAC Permission Helper for Views
  res.locals.hasPermission = (moduleName) => {
    if (!req.user) return false;
    if (req.user.role === 'admin') return true;
    return dbStore.hasPermission(req.user.role, moduleName);
  };

  next();
});

// Customer Public Routes
router.get('/', webCtrl.renderHome);
router.get('/shop', webCtrl.renderShop);
router.get('/product/:slug', webCtrl.renderProductDetail);
router.get('/compare', webCtrl.renderCompare);
router.get('/lookbook', webCtrl.renderLookbook);
router.get('/blog', webCtrl.renderBlog);
router.get('/blog/:slug', webCtrl.renderBlogDetail);
router.get('/about', webCtrl.renderAbout);
router.get('/contact', webCtrl.renderContact);
router.get('/cart', webCtrl.renderCart);
router.get('/checkout', webCtrl.renderCheckout);
router.get('/payment/vnpay-gateway', webCtrl.renderVnpayGateway);
router.get('/payment/:orderCode', webCtrl.renderPaymentPage);
router.get('/order-success', webCtrl.renderOrderSuccess);
router.get('/track-order', webCtrl.renderTrackOrder);
router.get('/tra-cuu-don-hang', webCtrl.renderTrackOrder);

// Auth Routes
const authCtrl = require('../../controllers/api/authController');
router.get('/login', webCtrl.renderLogin);
router.get('/register', webCtrl.renderRegister);
router.get('/forgot-password', webCtrl.renderForgotPassword);
router.get('/logout', webCtrl.logoutWeb);
router.get('/auth/google', authCtrl.googleAuthRedirect);
router.get('/auth/google/callback', authCtrl.googleAuthCallback);

// User Profile (Protected)
router.get('/profile', protect, webCtrl.renderProfile);

// Admin Portal Routes (Dynamic Multi-Role RBAC Protected)
// 1. Dashboard: Accessible if user has 'dashboard' permission. Otherwise redirects to their primary active workspace
router.get('/admin', protect, (req, res, next) => {
  if (req.user && req.user.role !== 'admin' && !dbStore.hasPermission(req.user.role, 'dashboard')) {
    const target = dbStore.getDefaultWorkspaceForRole(req.user.role);
    if (target && target !== '/admin') return res.redirect(target);
    return res.redirect('/');
  }
  return authorize('admin', 'dashboard')(req, res, next);
}, adminCtrl.renderDashboard);

// 2. Products: Dynamically checks 'products' permission
router.get('/admin/products', protect, authorize('admin', 'products'), adminCtrl.renderProducts);
router.get('/admin/inventory', protect, authorize('admin', 'products'), adminCtrl.renderInventory);
router.get('/admin/price-history', protect, authorize('admin', 'products'), adminCtrl.renderPriceHistory);
router.get('/admin/products/new', protect, authorize('admin', 'products'), adminCtrl.renderNewProduct);
router.get('/admin/products/edit/:id', protect, authorize('admin', 'products'), adminCtrl.renderEditProduct);

// 3. Categories: Dynamically checks 'categories' permission
router.get('/admin/categories', protect, authorize('admin', 'categories'), adminCtrl.renderCategories);

// 4. Orders: Dynamically checks 'orders' permission
router.get('/admin/orders', protect, authorize('admin', 'orders'), adminCtrl.renderOrders);
router.get('/admin/returns', protect, authorize('admin', 'orders'), adminCtrl.renderReturns);

// 4b. Vouchers & Promotions: Dynamically checks 'vouchers' permission
router.get('/admin/vouchers', protect, authorize('admin', 'vouchers'), adminCtrl.renderVouchers);

// 5. Reviews: Dynamically checks 'reviews' permission
router.get('/admin/reviews', protect, authorize('admin', 'reviews'), adminCtrl.renderReviews);

// 6. Blogs: Dynamically checks 'blogs' permission
router.get('/admin/blogs', protect, authorize('admin', 'blogs'), adminCtrl.renderBlogs);

// 7. Contacts: Dynamically checks 'contacts' permission
router.get('/admin/contacts', protect, authorize('admin', 'contacts'), adminCtrl.renderContacts);

// 7b. Live Support Chat: Dynamically checks 'livechat' permission
router.get('/admin/live-chat', protect, authorize('admin', 'livechat'), adminCtrl.renderLiveChat);

// 8. Roles & Permissions Management (RBAC): Super Admin / 'roles' permission
router.get('/admin/roles', protect, authorize('admin', 'roles'), adminCtrl.renderRoles);

// 9. Users Management: Super Admin / 'users' permission
router.get('/admin/users', protect, authorize('admin', 'users'), adminCtrl.renderUsers);

module.exports = router;
