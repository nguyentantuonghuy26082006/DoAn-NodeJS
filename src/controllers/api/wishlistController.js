const wishlistStore = require('../../services/wishlistStore');

function setNoStore(res) {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
}

// @desc    Get authenticated user's wishlist
// @route   GET /api/wishlist
const getWishlist = async (req, res) => {
  setNoStore(res);
  try {
    const wishlist = await wishlistStore.getUserWishlist(req.user.id);
    return res.status(200).json({
      success: true,
      data: wishlist
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Lỗi tải danh sách sản phẩm yêu thích.',
      error: error.message
    });
  }
};

// @desc    Toggle a product in authenticated user's wishlist
// @route   POST /api/wishlist/toggle
const toggleWishlistItem = async (req, res) => {
  setNoStore(res);
  try {
    const productId = (req.body && (req.body.productId || req.body.id)) || '';
    const result = await wishlistStore.toggleItem(req.user.id, productId);
    if (!result.ok) {
      return res.status(result.statusCode || 400).json({
        success: false,
        message: result.message || 'Không thể cập nhật danh sách yêu thích.'
      });
    }
    return res.status(200).json({
      success: true,
      saved: result.saved,
      message: result.saved ? 'Đã lưu vào danh sách yêu thích.' : 'Đã bỏ khỏi danh sách yêu thích.',
      data: result.wishlist
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Lỗi cập nhật sản phẩm yêu thích.',
      error: error.message
    });
  }
};

// @desc    Add a product to authenticated user's wishlist
// @route   POST /api/wishlist/items
const addWishlistItem = async (req, res) => {
  setNoStore(res);
  try {
    const productId = (req.body && (req.body.productId || req.body.id)) || '';
    const result = await wishlistStore.addItem(req.user.id, productId);
    if (!result.ok) {
      return res.status(result.statusCode || 400).json({
        success: false,
        message: result.message || 'Không thể lưu sản phẩm yêu thích.'
      });
    }
    return res.status(200).json({
      success: true,
      saved: true,
      alreadySaved: Boolean(result.alreadySaved),
      message: result.alreadySaved ? 'Sản phẩm đã nằm trong danh sách yêu thích.' : 'Đã lưu vào danh sách yêu thích.',
      data: result.wishlist
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Lỗi lưu sản phẩm yêu thích.',
      error: error.message
    });
  }
};

// @desc    Remove a product from authenticated user's wishlist
// @route   DELETE /api/wishlist/items/:productId
const removeWishlistItem = async (req, res) => {
  setNoStore(res);
  try {
    const productId = req.params.productId || '';
    const result = await wishlistStore.removeItem(req.user.id, productId);
    if (!result.ok) {
      return res.status(result.statusCode || 400).json({
        success: false,
        message: result.message || 'Không thể bỏ sản phẩm khỏi danh sách yêu thích.'
      });
    }
    return res.status(200).json({
      success: true,
      saved: false,
      removed: Boolean(result.removed),
      message: 'Đã bỏ khỏi danh sách yêu thích.',
      data: result.wishlist
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Lỗi xóa sản phẩm khỏi danh sách yêu thích.',
      error: error.message
    });
  }
};

module.exports = {
  getWishlist,
  toggleWishlistItem,
  addWishlistItem,
  removeWishlistItem
};

