const dbStore = require('../../services/dbStore');

// @desc    Get authenticated user's persistent cart
// @route   GET /api/cart
const getCart = (req, res) => {
  try {
    const cart = dbStore.getCartByUserId(req.user.id);
    return res.status(200).json({
      success: true,
      data: cart
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Lỗi tải giỏ hàng của tài khoản',
      error: error.message
    });
  }
};

// @desc    Add product to authenticated user's persistent cart
// @route   POST /api/cart/items
const addToCart = (req, res) => {
  try {
    const body = req.body || {};
    const productId = body.productId || body.id;
    if (!productId) {
      return res.status(400).json({
        success: false,
        message: 'Thiếu mã sản phẩm cần thêm vào giỏ hàng.'
      });
    }

    const result = dbStore.addItemToUserCart(req.user.id, body);
    if (!result.ok) {
      return res.status(result.statusCode || 400).json({
        success: false,
        message: result.message || 'Không thể thêm sản phẩm vào giỏ hàng.'
      });
    }

    return res.status(200).json({
      success: true,
      message: result.message || 'Đã thêm sản phẩm vào giỏ hàng!',
      data: result.cart
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Lỗi thêm sản phẩm vào giỏ hàng',
      error: error.message
    });
  }
};

// @desc    Update quantity of an item in authenticated user's cart
// @route   PATCH /api/cart/items
const updateCartItem = (req, res) => {
  try {
    const body = req.body || {};
    const result = dbStore.updateUserCartItem(req.user.id, {
      productId: body.productId || body.id || '',
      color: body.color || '',
      size: body.size || '',
      variantId: body.variantId || '',
      index: body.index !== undefined ? body.index : null,
      quantity: body.quantity
    });

    if (!result.ok) {
      return res.status(result.statusCode || 400).json({
        success: false,
        message: result.message || 'Không thể cập nhật số lượng sản phẩm.'
      });
    }

    return res.status(200).json({
      success: true,
      message: result.message || 'Đã cập nhật giỏ hàng.',
      data: result.cart
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Lỗi cập nhật giỏ hàng',
      error: error.message
    });
  }
};

// @desc    Remove an item from authenticated user's cart
// @route   DELETE /api/cart/items
const removeCartItem = (req, res) => {
  try {
    const src = (req.body && Object.keys(req.body).length > 0) ? req.body : (req.query || {});
    const result = dbStore.removeUserCartItem(req.user.id, {
      productId: src.productId || src.id || '',
      color: src.color || '',
      size: src.size || '',
      variantId: src.variantId || '',
      index: src.index !== undefined && src.index !== '' ? Number(src.index) : null
    });

    if (!result.ok) {
      return res.status(result.statusCode || 400).json({
        success: false,
        message: result.message || 'Không thể xóa sản phẩm khỏi giỏ hàng.'
      });
    }

    return res.status(200).json({
      success: true,
      message: 'Đã xóa sản phẩm khỏi giỏ hàng.',
      data: result.cart
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Lỗi xóa sản phẩm khỏi giỏ hàng',
      error: error.message
    });
  }
};

// @desc    Replace authenticated user's entire cart
// @route   PUT /api/cart
const replaceCart = (req, res) => {
  try {
    const items = Array.isArray(req.body?.items) ? req.body.items : [];
    const cart = dbStore.setUserCart(req.user.id, items);
    return res.status(200).json({
      success: true,
      message: 'Đã đồng bộ giỏ hàng của tài khoản.',
      data: cart
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Lỗi cập nhật giỏ hàng',
      error: error.message
    });
  }
};

// @desc    Clear authenticated user's cart
// @route   DELETE /api/cart
const clearCart = (req, res) => {
  try {
    const result = dbStore.clearUserCart(req.user.id);
    return res.status(200).json({
      success: true,
      message: 'Đã xóa toàn bộ giỏ hàng của tài khoản.',
      data: result.cart
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Lỗi xóa giỏ hàng',
      error: error.message
    });
  }
};

module.exports = {
  getCart,
  addToCart,
  updateCartItem,
  removeCartItem,
  replaceCart,
  clearCart
};

