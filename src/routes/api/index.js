const express = require("express");
const router = express.Router();

const { optionalAuth, protect, authorize } = require("../../middleware/auth");
const {
  validateRegister,
  validateLogin,
  validateProduct,
  validateOrder,
} = require("../../middleware/validation");
const { uploadAvatar, uploadProductImage, uploadBlogImage } = require("../../middleware/upload");

// Import controllers
const authCtrl = require("../../controllers/api/authController");
const productCtrl = require("../../controllers/api/productController");
const categoryCtrl = require("../../controllers/api/categoryController");
const orderCtrl = require("../../controllers/api/orderController");
const reviewCtrl = require("../../controllers/api/reviewController");
const userCtrl = require("../../controllers/api/userController");
const blogCtrl = require("../../controllers/api/blogController");
const contactCtrl = require("../../controllers/api/contactController");
const roleCtrl = require("../../controllers/api/roleController");
const newsletterCtrl = require("../../controllers/api/newsletterController");
const voucherCtrl = require("../../controllers/api/voucherController");
const paymentCtrl = require("../../controllers/api/paymentController");
const cartCtrl = require("../../controllers/api/cartController");
const chatCtrl = require("../../controllers/api/chatController");
const supportChatCtrl = require("../../controllers/api/supportChatController");
const returnCtrl = require("../../controllers/api/returnRequestController");
const inventoryCtrl = require("../../controllers/api/inventoryController");
const wishlistCtrl = require("../../controllers/api/wishlistController");
const stockAlertCtrl = require("../../controllers/api/stockAlertController");
const priceHistoryCtrl = require("../../controllers/api/priceHistoryController");
const notificationCtrl = require("../../controllers/api/notificationController");

// 1. AUTH ROUTES (8 endpoints)
router.post("/auth/register", validateRegister, authCtrl.register);
router.post("/auth/login", validateLogin, authCtrl.login);
router.get("/auth/google", authCtrl.googleAuthRedirect);
router.get("/auth/google/callback", authCtrl.googleAuthCallback);
router.post("/auth/google", authCtrl.googleAuth);
router.post("/auth/logout", authCtrl.logout);
router.get("/auth/me", protect, authCtrl.getMe);
router.put("/auth/me", protect, authCtrl.updateMe);
router.put("/auth/change-password", protect, authCtrl.changePassword);
router.post("/auth/forgot-password", authCtrl.forgotPassword);
router.post("/auth/verify-reset-otp", authCtrl.verifyResetOTP);
router.post("/auth/reset-password", authCtrl.resetPassword);

// 2. CATEGORY ROUTES (Trash, Restore & Full CRUD)
router.get(
  "/categories/trash",
  protect,
  authorize("admin", "manager"),
  categoryCtrl.getTrashCategories,
);
router.delete(
  "/categories/trash/empty",
  protect,
  authorize("admin"),
  categoryCtrl.emptyTrashCategories,
);
router.post(
  "/categories/bulk-delete",
  protect,
  authorize("admin", "manager"),
  categoryCtrl.bulkDeleteCategories,
);
router.post(
  "/categories/bulk-restore",
  protect,
  authorize("admin", "manager"),
  categoryCtrl.bulkRestoreCategories,
);
router.get("/categories", categoryCtrl.getCategories);
router.get("/categories/:id", categoryCtrl.getCategoryById);
router.get("/categories/:id/products", categoryCtrl.getCategoryProducts);
router.post(
  "/categories",
  protect,
  authorize("admin", "manager"),
  categoryCtrl.createCategory,
);
router.put(
  "/categories/:id",
  protect,
  authorize("admin", "manager"),
  categoryCtrl.updateCategory,
);
router.patch(
  "/categories/:id/toggle-visibility",
  protect,
  authorize("admin", "manager"),
  categoryCtrl.toggleCategoryVisibility,
);
router.patch(
  "/categories/:id/restore",
  protect,
  authorize("admin", "manager"),
  categoryCtrl.restoreCategory,
);
router.post(
  "/categories/:id/restore",
  protect,
  authorize("admin", "manager"),
  categoryCtrl.restoreCategory,
);
router.delete(
  "/categories/:id",
  protect,
  authorize("admin", "manager"),
  categoryCtrl.deleteCategory,
);

// 3. PRODUCT ROUTES (Trash, Restore & Full CRUD)
router.get(
  "/products/trash",
  protect,
  authorize("admin", "manager"),
  productCtrl.getTrashProducts,
);
router.delete(
  "/products/trash/empty",
  protect,
  authorize("admin"),
  productCtrl.emptyTrashProducts,
);
router.post(
  "/products/bulk-delete",
  protect,
  authorize("admin", "manager"),
  productCtrl.bulkDeleteProducts,
);
router.post(
  "/products/bulk-restore",
  protect,
  authorize("admin", "manager"),
  productCtrl.bulkRestoreProducts,
);
router.get("/products/suggest", productCtrl.suggestProducts);
router.get("/products/compare", productCtrl.compareProducts);
router.get("/products", productCtrl.getProducts);
router.get("/products/:id", productCtrl.getProductById);
router.post(
  "/products",
  protect,
  authorize("admin", "manager"),
  validateProduct,
  productCtrl.createProduct,
);
router.post(
  "/products/upload-image",
  protect,
  authorize("admin", "manager"),
  uploadProductImage.single("image"),
  productCtrl.uploadProductImage,
);
router.put(
  "/products/:id",
  protect,
  authorize("admin", "manager"),
  productCtrl.updateProduct,
);
router.patch(
  "/products/:id/toggle-visibility",
  protect,
  authorize("admin", "manager"),
  productCtrl.toggleProductVisibility,
);
router.patch(
  "/products/:id/restore",
  protect,
  authorize("admin", "manager"),
  productCtrl.restoreProduct,
);
router.post(
  "/products/:id/restore",
  protect,
  authorize("admin", "manager"),
  productCtrl.restoreProduct,
);
router.delete(
  "/products/:id",
  protect,
  authorize("admin", "manager"),
  productCtrl.deleteProduct,
);

// 4. RELATION ROUTES: PRODUCT REVIEWS & ADMIN MODERATION (Trash, Restore & Full CRUD)
router.get(
  "/reviews/trash",
  protect,
  authorize("admin", "manager"),
  reviewCtrl.getTrashReviews,
);
router.delete(
  "/reviews/trash/empty",
  protect,
  authorize("admin"),
  reviewCtrl.emptyTrashReviews,
);
router.post(
  "/reviews/bulk-delete",
  protect,
  authorize("admin", "manager"),
  reviewCtrl.bulkDeleteReviews,
);
router.post(
  "/reviews/bulk-restore",
  protect,
  authorize("admin", "manager"),
  reviewCtrl.bulkRestoreReviews,
);
router.get("/products/:id/reviews", reviewCtrl.getProductReviews);
router.post(
  "/products/:id/reviews",
  optionalAuth,
  reviewCtrl.createProductReview,
); // Khách hàng & Thành viên tự do đánh giá
router.post("/reviews", optionalAuth, reviewCtrl.createReviewDirect);
router.get("/reviews", protect, authorize("admin", "manager", "support"), reviewCtrl.getAllReviews);
router.patch(
  "/reviews/:id/visibility",
  protect,
  authorize("admin", "manager", "support"),
  reviewCtrl.toggleReviewVisibility,
);
router.patch(
  "/reviews/:id/reply",
  protect,
  authorize("admin", "manager", "support"),
  reviewCtrl.replyToReview,
);
router.patch(
  "/reviews/:id/restore",
  protect,
  authorize("admin", "manager"),
  reviewCtrl.restoreReview,
);
router.post(
  "/reviews/:id/restore",
  protect,
  authorize("admin", "manager"),
  reviewCtrl.restoreReview,
);
router.delete(
  "/reviews/:id",
  protect,
  authorize("admin", "manager"),
  reviewCtrl.deleteReview,
);

// 5. ORDER ROUTES & BUSINESS APIS (14 endpoints)
router.all("/orders/track", optionalAuth, orderCtrl.trackOrder);
router.get(
  "/orders/trash",
  protect,
  authorize("admin", "manager"),
  orderCtrl.getTrashOrders,
);
router.delete(
  "/orders/trash/empty",
  protect,
  authorize("admin"),
  orderCtrl.emptyTrash,
);
router.get(
  "/orders/abuse-alerts",
  protect,
  authorize("admin", "manager", "support"),
  orderCtrl.getAbuseAlerts,
);
router.get(
  "/orders/checkout-policy",
  optionalAuth,
  orderCtrl.getCheckoutPolicy,
);
router.get(
  "/orders/restrictions",
  protect,
  authorize("admin", "manager", "support"),
  orderCtrl.getCheckoutRestrictions,
);
router.post(
  "/orders/restrictions/lock",
  protect,
  authorize("admin", "manager"),
  orderCtrl.lockCheckoutTarget,
);
router.post(
  "/orders/restrictions/unlock",
  protect,
  authorize("admin", "manager"),
  orderCtrl.unlockCheckoutTarget,
);
router.get("/orders", protect, orderCtrl.getOrders);
router.get("/orders/:id", protect, orderCtrl.getOrderById);
router.post("/orders/verify-voucher", optionalAuth, orderCtrl.verifyVoucher);
router.post("/orders", optionalAuth, validateOrder, orderCtrl.createOrder);
router.patch(
  "/orders/:id/confirm",
  protect,
  authorize("admin", "manager", "support"),
  orderCtrl.confirmOrder,
);
router.patch("/orders/:id/cancel", protect, orderCtrl.cancelOrder);
router.post("/orders/:id/reorder", protect, orderCtrl.reorderOrder);
router.patch(
  "/orders/:id/status",
  protect,
  authorize("admin", "manager", "support"),
  orderCtrl.updateOrderStatus,
);
router.patch(
  "/orders/:id/payment-status",
  protect,
  authorize("admin", "manager", "support"),
  paymentCtrl.adminUpdatePaymentStatus,
);
router.patch(
  "/orders/:id/restore",
  protect,
  authorize("admin", "manager"),
  orderCtrl.restoreOrder,
);
router.post(
  "/orders/:id/restore",
  protect,
  authorize("admin", "manager"),
  orderCtrl.restoreOrder,
);
router.delete(
  "/orders/:id",
  protect,
  authorize("admin", "manager"),
  orderCtrl.deleteOrder,
);
router.post(
  "/orders/bulk-delete",
  protect,
  authorize("admin", "manager"),
  orderCtrl.bulkDeleteOrders,
);
router.post(
  "/orders/bulk-restore",
  protect,
  authorize("admin", "manager"),
  orderCtrl.bulkRestoreOrders,
);
router.post(
  "/orders/bulk-status",
  protect,
  authorize("admin", "manager", "support"),
  orderCtrl.bulkUpdateStatus,
);

// 5b. PAYMENT GATEWAY ROUTES (VietQR & VNPAY / ATM Card & Auto-Bank Webhook)
router.post("/payment/vnpay/create-url", optionalAuth, paymentCtrl.createVnpayPayment);
router.post("/payment/vnpay/request-otp", optionalAuth, paymentCtrl.requestVnpayCardOtp);
router.post("/payment/vnpay/confirm-card", optionalAuth, paymentCtrl.confirmVnpayCardPayment);
router.get("/payment/vnpay-return", paymentCtrl.vnpayReturn);
router.get("/payment/vnpay-ipn", paymentCtrl.vnpayIpn);
router.post("/payment/vietqr/declare", optionalAuth, paymentCtrl.declareVietqrTransfer);
router.post("/payment/switch-method", optionalAuth, paymentCtrl.switchPaymentMethod);
router.post("/payment/cancel-unpaid", optionalAuth, paymentCtrl.cancelUnpaidOrder);
router.post("/payment/vietqr-webhook", paymentCtrl.vietqrWebhook);
router.post("/payment/sepay-webhook", paymentCtrl.vietqrWebhook);
router.post("/payment/payos-webhook", paymentCtrl.payosWebhook);
router.get("/payment/status/:orderCode", paymentCtrl.getPaymentStatus);

// 5c. USER CART ROUTES (MongoDB Per-Account Persistent Cart)
router.get("/cart", protect, cartCtrl.getCart);
router.put("/cart", protect, cartCtrl.replaceCart);
router.delete("/cart", protect, cartCtrl.clearCart);
router.post("/cart/items", protect, cartCtrl.addToCart);
router.patch("/cart/items", protect, cartCtrl.updateCartItem);
router.delete("/cart/items", protect, cartCtrl.removeCartItem);

// 5d. USER WISHLIST ROUTES (MongoDB Per-Account Persistent Wishlist)
router.get("/wishlist", protect, wishlistCtrl.getWishlist);
router.post("/wishlist/toggle", protect, wishlistCtrl.toggleWishlistItem);
router.post("/wishlist/items", protect, wishlistCtrl.addWishlistItem);
router.delete("/wishlist/items/:productId", protect, wishlistCtrl.removeWishlistItem);
router.post("/wishlist/add-to-cart", protect, wishlistCtrl.addWishlistItemsToCart);

// 6. USER MANAGEMENT & PROFILE ROUTES (Trash, Restore & Full RBAC)
router.get("/users/trash", protect, authorize("admin"), userCtrl.getTrashUsers);
router.delete(
  "/users/trash/empty",
  protect,
  authorize("admin"),
  userCtrl.emptyTrashUsers,
);
router.post(
  "/users/bulk-delete",
  protect,
  authorize("admin"),
  userCtrl.bulkDeleteUsers,
);
router.post(
  "/users/bulk-restore",
  protect,
  authorize("admin"),
  userCtrl.bulkRestoreUsers,
);
router.post(
  "/users/avatar",
  protect,
  uploadAvatar.single("avatar"),
  userCtrl.updateAvatar,
);
router.post("/users/avatar/default", protect, userCtrl.resetAvatarToDefault);
router.get("/users", protect, authorize("admin"), userCtrl.getUsers);
router.post("/users", protect, authorize("admin"), userCtrl.createUser);
router.get("/users/:id", protect, authorize("admin"), userCtrl.getUserById);
router.put("/users/:id", protect, authorize("admin"), userCtrl.updateUser);
router.patch(
  "/users/:id/role",
  protect,
  authorize("admin"),
  userCtrl.updateUserRole,
);
router.patch(
  "/users/:id/status",
  protect,
  authorize("admin"),
  userCtrl.toggleUserStatus,
);
router.patch(
  "/users/:id/restore",
  protect,
  authorize("admin"),
  userCtrl.restoreUser,
);
router.post(
  "/users/:id/restore",
  protect,
  authorize("admin"),
  userCtrl.restoreUser,
);
router.delete("/users/:id", protect, authorize("admin"), userCtrl.deleteUser);

// 7. BLOG & JOURNAL ROUTES (Trash, Restore & Full CRUD)
router.get("/blogs/trash", protect, authorize("admin", "manager"), blogCtrl.getTrashBlogs);
router.delete(
  "/blogs/trash/empty",
  protect,
  authorize("admin"),
  blogCtrl.emptyTrashBlogs,
);
router.post(
  "/blogs/bulk-delete",
  protect,
  authorize("admin", "manager"),
  blogCtrl.bulkDeleteBlogs,
);
router.post(
  "/blogs/bulk-restore",
  protect,
  authorize("admin", "manager"),
  blogCtrl.bulkRestoreBlogs,
);
router.get("/blogs", optionalAuth, blogCtrl.getBlogs);
router.post(
  "/blogs/upload-image",
  protect,
  authorize("admin", "manager"),
  uploadBlogImage.single("image"),
  blogCtrl.uploadBlogImage
);
router.get("/blogs/:id", optionalAuth, blogCtrl.getBlogById);
router.post("/blogs", protect, authorize("admin", "manager"), blogCtrl.createBlog);
router.put("/blogs/:id", protect, authorize("admin", "manager"), blogCtrl.updateBlog);
router.patch(
  "/blogs/:id/visibility",
  protect,
  authorize("admin", "manager"),
  blogCtrl.toggleBlogVisibility,
);
router.patch(
  "/blogs/:id/restore",
  protect,
  authorize("admin", "manager"),
  blogCtrl.restoreBlog,
);
router.post(
  "/blogs/:id/restore",
  protect,
  authorize("admin", "manager"),
  blogCtrl.restoreBlog,
);
router.delete("/blogs/:id", protect, authorize("admin", "manager"), blogCtrl.deleteBlog);

// 8. CONTACT & INQUIRIES ROUTES (Public Form, Email Notification, Admin Reply & Trash)
router.post("/contacts", contactCtrl.createContact);
router.get(
  "/contacts/trash",
  protect,
  authorize("admin", "manager"),
  contactCtrl.getTrashContacts,
);
router.delete(
  "/contacts/trash/empty",
  protect,
  authorize("admin"),
  contactCtrl.emptyTrashContacts,
);
router.get("/contacts", protect, authorize("admin", "manager", "support"), contactCtrl.getContacts);
router.get(
  "/contacts/:id",
  protect,
  authorize("admin", "manager", "support"),
  contactCtrl.getContactById,
);
router.patch(
  "/contacts/:id/status",
  protect,
  authorize("admin", "manager", "support"),
  contactCtrl.updateContactStatus,
);
router.post(
  "/contacts/:id/reply",
  protect,
  authorize("admin", "manager", "support"),
  contactCtrl.replyContact,
);
router.patch(
  "/contacts/:id/restore",
  protect,
  authorize("admin", "manager"),
  contactCtrl.restoreContact,
);
router.post(
  "/contacts/:id/restore",
  protect,
  authorize("admin", "manager"),
  contactCtrl.restoreContact,
);
router.delete(
  "/contacts/:id",
  protect,
  authorize("admin", "manager"),
  contactCtrl.deleteContact,
);

// 9. ROLES & DYNAMIC RBAC PERMISSIONS API
router.get("/roles", protect, authorize("admin", "roles"), roleCtrl.getRoles);
router.get("/roles/modules", protect, authorize("admin", "roles"), roleCtrl.getModules);
router.patch("/roles/:id/permissions", protect, authorize("admin", "roles"), roleCtrl.updatePermissions);
router.post("/roles/:id/toggle-module", protect, authorize("admin", "roles"), roleCtrl.toggleModulePermission);
router.post("/roles", protect, authorize("admin", "roles"), roleCtrl.createRole);
router.post("/roles/reset-default", protect, authorize("admin", "roles"), roleCtrl.resetDefaultRoles);
router.delete("/roles/:id", protect, authorize("admin", "roles"), roleCtrl.deleteRole);

// 10. NEWSLETTER & VIP SUBSCRIBERS ROUTES
router.post("/newsletter/subscribe", newsletterCtrl.subscribe);
router.get("/newsletter/subscribers", protect, authorize("admin", "manager", "support"), newsletterCtrl.getSubscribers);
router.post("/newsletter/subscribers/:id/resend", protect, authorize("admin", "manager", "support"), newsletterCtrl.resendVoucher);
router.patch("/newsletter/subscribers/:id/toggle-status", protect, authorize("admin", "manager"), newsletterCtrl.toggleStatus);
router.post("/newsletter/subscribers/:id/send-email", protect, authorize("admin", "manager"), newsletterCtrl.sendDirectEmail);
router.delete("/newsletter/subscribers/:id", protect, authorize("admin", "manager"), newsletterCtrl.deleteSubscriber);
router.get("/newsletter/export", protect, authorize("admin", "manager"), newsletterCtrl.exportSubscribers);

// 11. VOUCHER & PROMOTIONS ROUTES (Public Suggest + Admin/RBAC CRUD)
router.get("/vouchers/available", optionalAuth, voucherCtrl.getAvailableVouchers);
router.get("/vouchers/trash", protect, authorize("admin", "vouchers"), voucherCtrl.getTrashVouchers);
router.delete("/vouchers/trash/empty", protect, authorize("admin", "vouchers"), voucherCtrl.emptyTrashVouchers);
router.get("/vouchers", protect, authorize("admin", "vouchers"), voucherCtrl.getVouchers);
router.get("/vouchers/:id", protect, authorize("admin", "vouchers"), voucherCtrl.getVoucherById);
router.post("/vouchers", protect, authorize("admin", "vouchers"), voucherCtrl.createVoucher);
router.put("/vouchers/:id", protect, authorize("admin", "vouchers"), voucherCtrl.updateVoucher);
router.patch("/vouchers/:id/toggle", protect, authorize("admin", "vouchers"), voucherCtrl.toggleVoucherStatus);
router.patch("/vouchers/:id/restore", protect, authorize("admin", "vouchers"), voucherCtrl.restoreVoucher);
router.post("/vouchers/:id/restore", protect, authorize("admin", "vouchers"), voucherCtrl.restoreVoucher);
router.delete("/vouchers/:id", protect, authorize("admin", "vouchers"), voucherCtrl.deleteVoucher);

// 11b. AI CHATBOT ASSISTANT ROUTES
router.get("/chat/config", optionalAuth, chatCtrl.getPublicChatConfig);
router.post("/chat", optionalAuth, chatCtrl.sendChatMessage);
router.get("/chat/admin/overview", protect, authorize("admin", "manager", "support"), chatCtrl.getAdminChatOverview);
router.put("/chat/admin/config", protect, authorize("admin", "manager"), chatCtrl.updateAdminChatConfig);
router.delete("/chat/admin/logs", protect, authorize("admin"), chatCtrl.clearAdminChatLogs);

// 11c. LIVE SUPPORT CHAT ROUTES (2-Way Customer/Guest <-> Admin/Staff with Strict RBAC)
router.get("/support-chat/session", optionalAuth, supportChatCtrl.getCustomerSession);
router.post("/support-chat/guest/start", optionalAuth, supportChatCtrl.startGuestChat);
router.post("/support-chat/messages", optionalAuth, supportChatCtrl.sendCustomerMessage);
router.post("/support-chat/read", optionalAuth, supportChatCtrl.markCustomerRead);
router.post("/support-chat/guest/reset", optionalAuth, supportChatCtrl.resetGuestSession);

router.get("/support-chat/admin/unread-count", protect, authorize("admin", "livechat"), supportChatCtrl.getAdminUnreadCount);
router.get("/support-chat/admin/staff", protect, authorize("admin", "livechat"), supportChatCtrl.listLiveChatStaff);
router.get("/support-chat/admin/conversations", protect, authorize("admin", "livechat"), supportChatCtrl.listAdminConversations);
router.get("/support-chat/admin/conversations/:id", protect, authorize("admin", "livechat"), supportChatCtrl.getAdminConversationDetail);
router.post("/support-chat/admin/conversations/:id/read", protect, authorize("admin", "livechat"), supportChatCtrl.markAdminConversationRead);
router.post("/support-chat/admin/conversations/:id/messages", protect, authorize("admin", "livechat"), supportChatCtrl.sendAdminReply);
router.patch("/support-chat/admin/conversations/:id/assign", protect, authorize("admin", "livechat"), supportChatCtrl.assignAdminConversation);
router.patch("/support-chat/admin/conversations/:id/transfer", protect, authorize("admin", "livechat"), supportChatCtrl.transferAdminConversation);
router.patch("/support-chat/admin/conversations/:id/status", protect, authorize("admin", "livechat"), supportChatCtrl.updateAdminConversationStatus);
router.delete("/support-chat/admin/conversations/:id", protect, authorize("admin", "manager"), supportChatCtrl.deleteAdminConversation);

// 11d. AFTER-SALES RETURN / EXCHANGE / WARRANTY (RMA) ROUTES
router.post("/returns/upload-evidence", optionalAuth, returnCtrl.uploadEvidence);
router.post("/returns", optionalAuth, returnCtrl.createReturnRequest);
router.get("/returns/my", protect, returnCtrl.getMyReturnRequests);
router.post("/returns/order-lookup", optionalAuth, returnCtrl.lookupOrderReturns);
router.patch("/returns/:id/cancel", optionalAuth, returnCtrl.cancelCustomerReturnRequest);

router.get("/returns/admin/summary", protect, authorize("admin", "orders"), returnCtrl.getAdminSummary);
router.get("/returns/admin", protect, authorize("admin", "orders"), returnCtrl.listAdminReturns);
router.get("/returns/admin/:id", protect, authorize("admin", "orders"), returnCtrl.getAdminReturnDetail);
router.patch("/returns/admin/:id/status", protect, authorize("admin", "orders"), returnCtrl.updateAdminReturnStatus);
router.patch("/returns/admin/:id/refund-account", protect, authorize("admin", "orders"), returnCtrl.updateAdminRefundAccount);
router.post("/returns/admin/:id/vnpay-refund", protect, authorize("admin", "orders"), returnCtrl.executeAdminVnpayRefund);
router.delete("/returns/admin/:id", protect, authorize("admin", "manager"), returnCtrl.deleteAdminReturn);

// 11e. INVENTORY MOVEMENT AUDIT LEDGER ROUTES
router.get("/inventory/summary", protect, authorize("admin", "products"), inventoryCtrl.getInventorySummary);
router.get("/inventory/logs", protect, authorize("admin", "products"), inventoryCtrl.listInventoryLogs);
router.get("/inventory/products/:id/skus", protect, authorize("admin", "products"), inventoryCtrl.getProductSkus);
router.get("/inventory/export", protect, authorize("admin", "products"), inventoryCtrl.exportInventoryCsv);
router.post("/inventory/adjust", protect, authorize("admin", "manager"), inventoryCtrl.adjustInventory);
router.post("/inventory/scan-expired", protect, authorize("admin", "manager"), inventoryCtrl.scanExpiredOrders);

// 11f. BACK-IN-STOCK VARIANT NOTIFICATION ROUTES
router.post("/stock-alerts", optionalAuth, stockAlertCtrl.subscribeStockAlert);
router.get("/stock-alerts/check", optionalAuth, stockAlertCtrl.checkProductStockAlerts);
router.get("/stock-alerts/my", protect, stockAlertCtrl.getMyStockAlerts);
router.get("/stock-alerts/admin", protect, authorize("admin", "products"), stockAlertCtrl.listAdminStockAlerts);
router.delete("/stock-alerts/:id", optionalAuth, stockAlertCtrl.cancelStockAlert);

// 11g. PRICE CHANGE AUDIT LEDGER ROUTES
router.get("/price-history/logs", protect, authorize("admin", "products"), priceHistoryCtrl.listPriceHistoryLogs);
router.get("/price-history/export", protect, authorize("admin", "products"), priceHistoryCtrl.exportPriceHistoryCsv);

// 11h. PER-ACCOUNT NOTIFICATION CENTER ROUTES
router.get("/notifications", protect, notificationCtrl.getMyNotifications);
router.get("/notifications/unread-count", protect, notificationCtrl.getUnreadCount);
router.patch("/notifications/read-all", protect, notificationCtrl.markAllNotificationsRead);
router.patch("/notifications/:id/read", protect, notificationCtrl.markNotificationRead);
router.delete("/notifications/:id", protect, notificationCtrl.deleteNotification);

// 12. SYSTEM STATUS & LIVE DATABASE VERIFICATION
router.get("/system/status", (req, res) => {
  const mongoose = require("mongoose");
  const dbStore = require("../../services/dbStore");
  const isConnected = dbStore.isMongoConnected();

  return res.status(200).json({
    success: true,
    system: "Atelier Accessories Backend System",
    timestamp: new Date().toISOString(),
    database: {
      connected: isConnected,
      engine: isConnected
        ? "MongoDB Atlas (Live Cloud Database)"
        : "Local Dual-Store (Fallback)",
      host: isConnected ? mongoose.connection.host : "local-json",
      collections: {
        categories: dbStore.data.categories.length,
        products: dbStore.data.products.length,
        users: dbStore.data.users.length,
        orders: dbStore.data.orders.length,
        reviews: dbStore.data.reviews.length,
        blogs: dbStore.data.blogs.length,
        contacts: dbStore.data.contacts ? dbStore.data.contacts.length : 0,
        vouchers: dbStore.data.vouchers ? dbStore.data.vouchers.length : 0,
      },
    },
  });
});

module.exports = router;
