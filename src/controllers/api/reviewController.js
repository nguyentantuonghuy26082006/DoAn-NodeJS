const Review = require('../../models/Review');
const Product = require('../../models/Product');
const dbStore = require('../../services/dbStore');

// @desc    Get reviews for a product (Relation API)
// @route   GET /api/products/:id/reviews
const getProductReviews = (req, res) => {
  try {
    const { id } = req.params;
    const product = dbStore.getProductById(id) || dbStore.getProductBySlug(id);

    if (!product) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy sản phẩm.' });
    }

    const isAdmin = req.user && ['admin', 'manager', 'support'].includes(req.user.role);
    const reviews = dbStore.getReviewsByProductId(product.id, isAdmin);
    return res.status(200).json({
      success: true,
      data: reviews
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Lỗi tải đánh giá', error: error.message });
  }
};

// @desc    Create review for a product (Freedom to comment for both user & guest)
// @route   POST /api/products/:id/reviews
const createProductReview = (req, res) => {
  try {
    const { id } = req.params;
    const { rating, comment, userName, tags } = req.body;

    const product = dbStore.getProductById(id) || dbStore.getProductBySlug(id);
    if (!product) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy sản phẩm.' });
    }

    const starRating = Number(rating);
    if (!starRating || starRating < 1 || starRating > 5) {
      return res.status(400).json({ success: false, message: 'Vui lòng chọn số sao từ 1 đến 5.' });
    }

    if (!comment || comment.trim().length < 2) {
      return res.status(400).json({ success: false, message: 'Vui lòng nhập nội dung nhận xét chân thật của bạn.' });
    }

    // Determine author info: prioritize logged in user, or guest input
    let authorName = 'Khách Hàng Atelier';
    let authorAvatar = '';
    let authorUserId = null;
    let isVerified = false;

    if (req.user) {
      authorName = req.user.name || 'Thành viên Atelier';
      authorAvatar = req.user.avatar || '';
      authorUserId = req.user.id;
      isVerified = true;
    } else if (userName && userName.trim().length > 0) {
      authorName = userName.trim();
    }

    const newReview = dbStore.createReview({
      productId: product.id,
      productName: product.name,
      productSlug: product.slug,
      productImage: product.images && product.images.length ? product.images[0] : '',
      userId: authorUserId,
      userName: authorName,
      userAvatar: authorAvatar,
      rating: starRating,
      comment: comment.trim(),
      tags: Array.isArray(tags) ? tags : [],
      isVerified
    });

    return res.status(201).json({
      success: true,
      message: 'Cảm ơn bạn đã gửi đánh giá chân thực về sản phẩm!',
      data: newReview
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Lỗi máy chủ khi gửi đánh giá', error: error.message });
  }
};

// @desc    Get all reviews (Admin only)
// @route   GET /api/reviews
const getAllReviews = (req, res) => {
  try {
    const { search, rating, productId, visibility } = req.query;
    const data = dbStore.getAllReviews({ search, rating, productId, visibility });
    return res.status(200).json({
      success: true,
      data: data.reviews,
      stats: data.stats
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Lỗi tải danh sách đánh giá', error: error.message });
  }
};

// @desc    Toggle review visibility (Admin only)
// @route   PATCH /api/reviews/:id/visibility
const toggleReviewVisibility = (req, res) => {
  try {
    const { id } = req.params;
    const updated = dbStore.toggleReviewVisibility(id);
    if (!updated) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy đánh giá.' });
    }
    return res.status(200).json({
      success: true,
      message: updated.isHidden ? 'Đã tạm ẩn đánh giá này' : 'Đã cho phép hiển thị đánh giá công khai',
      data: updated
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Lỗi máy chủ', error: error.message });
  }
};

// @desc    Admin reply to a review
// @route   PATCH /api/reviews/:id/reply
const replyToReview = (req, res) => {
  try {
    const { id } = req.params;
    const reply = req.body.reply || req.body.comment;
    if (!reply || !String(reply).trim()) {
      return res.status(400).json({ success: false, message: 'Nội dung phản hồi không được để trống.' });
    }
    const adminName = (req.user && req.user.name) || 'Atelier Support Team';
    const updated = dbStore.replyToReview(id, String(reply).trim(), adminName);
    if (!updated) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy đánh giá để phản hồi.' });
    }
    return res.status(200).json({
      success: true,
      message: 'Đã gửi phản hồi thành công!',
      data: updated
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Lỗi máy chủ', error: error.message });
  }
};

// @desc    Delete review (Admin only) - Supports soft delete to trash & permanent delete
// @route   DELETE /api/reviews/:id
const deleteReview = (req, res) => {
  try {
    const { id } = req.params;
    const isPermanent = req.query?.permanent === 'true' || req.body?.permanent === true;

    if (isPermanent) {
      const ok = dbStore.deleteReview(id);
      if (!ok) {
        return res.status(404).json({ success: false, message: 'Không tìm thấy đánh giá để xóa.' });
      }
      return res.status(200).json({
        success: true,
        message: 'Đã xóa vĩnh viễn đánh giá thành công khỏi hệ thống!'
      });
    }

    const result = dbStore.moveToTrashReview(id);
    if (!result.success) {
      return res.status(404).json({ success: false, message: result.message });
    }

    return res.status(200).json({
      success: true,
      message: result.message,
      review: result.review
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Lỗi máy chủ', error: error.message });
  }
};

// @desc    Restore review from trash (Admin only)
// @route   PATCH /api/reviews/:id/restore
const restoreReview = (req, res) => {
  try {
    const { id } = req.params;
    const result = dbStore.restoreReview(id);
    if (!result.success) {
      return res.status(404).json({ success: false, message: result.message });
    }
    return res.status(200).json({
      success: true,
      message: result.message,
      review: result.review
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Lỗi máy chủ', error: error.message });
  }
};

// @desc    Get trashed reviews (Admin only)
// @route   GET /api/reviews/trash
const getTrashReviews = (req, res) => {
  try {
    const trash = dbStore.getTrashReviews();
    return res.status(200).json({
      success: true,
      count: trash.length,
      data: trash
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Lỗi máy chủ', error: error.message });
  }
};

// @desc    Empty reviews trash (Admin only)
// @route   DELETE /api/reviews/trash/empty
const emptyTrashReviews = (req, res) => {
  try {
    const deleted = dbStore.emptyTrashReviews();
    return res.status(200).json({
      success: true,
      message: `Đã dọn sạch vĩnh viễn ${deleted.length} đánh giá khỏi Thùng Rác.`,
      count: deleted.length
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Lỗi máy chủ', error: error.message });
  }
};

// @desc    Bulk delete reviews
// @route   POST /api/reviews/bulk-delete
const bulkDeleteReviews = (req, res) => {
  try {
    const { ids, permanent } = req.body || {};
    if (!Array.isArray(ids) || ids.length === 0) {
      return res.status(400).json({ success: false, message: 'Vui lòng chọn ít nhất một đánh giá.' });
    }
    const isPermanent = permanent === true || req.query?.permanent === 'true';
    const results = [];
    for (const id of ids) {
      if (isPermanent) {
        const ok = dbStore.deleteReview(id);
        if (ok) results.push(id);
      } else {
        const r = dbStore.moveToTrashReview(id);
        if (r.success) results.push(id);
      }
    }
    return res.status(200).json({
      success: true,
      message: isPermanent ? `Đã xóa vĩnh viễn ${results.length} đánh giá.` : `Đã chuyển ${results.length} đánh giá vào Thùng Rác.`,
      count: results.length
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Lỗi xử lý hàng loạt', error: error.message });
  }
};

// @desc    Bulk restore reviews
// @route   POST /api/reviews/bulk-restore
const bulkRestoreReviews = (req, res) => {
  try {
    const { ids } = req.body || {};
    if (!Array.isArray(ids) || ids.length === 0) {
      return res.status(400).json({ success: false, message: 'Vui lòng chọn ít nhất một đánh giá.' });
    }
    const restored = [];
    for (const id of ids) {
      const r = dbStore.restoreReview(id);
      if (r.success) restored.push(id);
    }
    return res.status(200).json({
      success: true,
      message: `Đã khôi phục ${restored.length} đánh giá thành công!`,
      count: restored.length
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Lỗi khôi phục hàng loạt', error: error.message });
  }
};

// @desc    Direct review create with productId in body
// @route   POST /api/reviews
const createReviewDirect = (req, res) => {
  const prodId = req.body.productId || req.body.product;
  if (!prodId) {
    return res.status(400).json({ success: false, message: 'Vui lòng cung cấp productId cho đánh giá.' });
  }
  req.params.id = prodId;
  return createProductReview(req, res);
};

module.exports = {
  getProductReviews,
  createProductReview,
  createReviewDirect,
  getAllReviews,
  getTrashReviews,
  toggleReviewVisibility,
  replyToReview,
  deleteReview,
  restoreReview,
  emptyTrashReviews,
  bulkDeleteReviews,
  bulkRestoreReviews
};
