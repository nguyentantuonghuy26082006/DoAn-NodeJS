const wishlistStore = require('../../services/wishlistStore');
const dbStore = require('../../services/dbStore');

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

// @desc    Add one or multiple wishlist items to authenticated user's cart
// @route   POST /api/wishlist/add-to-cart
const addWishlistItemsToCart = async (req, res) => {
  setNoStore(res);
  try {
    const { items, addAll, removeFromWishlist } = req.body || {};
    const currentWishlist = await wishlistStore.getUserWishlist(req.user.id);
    const wishlistById = new Map(
      (currentWishlist.items || []).map(it => [String(it.productId), it])
    );

    let targets = [];
    if (Array.isArray(items) && items.length > 0) {
      targets = items
        .filter(Boolean)
        .map(x => ({
          productId: String(x.productId || x.id || '').trim(),
          variantId: String(x.variantId || '').trim(),
          color: String(x.color || '').trim(),
          size: String(x.size || '').trim(),
          quantity: Math.max(1, parseInt(x.quantity, 10) || 1)
        }))
        .filter(x => x.productId);
    } else if (addAll === true) {
      targets = (currentWishlist.items || [])
        .filter(it => it && it.inStock)
        .map(it => ({
          productId: String(it.productId),
          variantId: String(it.defaultSelection?.variantId || '').trim(),
          color: String(it.defaultSelection?.color || '').trim(),
          size: String(it.defaultSelection?.size || '').trim(),
          quantity: 1
        }));
    }

    if (targets.length === 0) {
      return res.status(400).json({
        success: false,
        message: addAll === true
          ? 'Không có sản phẩm còn hàng nào trong danh sách yêu thích để thêm vào giỏ.'
          : 'Vui lòng chọn ít nhất một sản phẩm để thêm vào giỏ hàng.'
      });
    }

    const added = [];
    const skipped = [];

    for (const target of targets) {
      const wishItem = wishlistById.get(target.productId);
      if (!wishItem) {
        skipped.push({
          productId: target.productId,
          name: target.productId,
          reason: 'Sản phẩm không còn nằm trong danh sách yêu thích.'
        });
        continue;
      }

      const resAdd = dbStore.addItemToUserCart(req.user.id, {
        productId: target.productId,
        variantId: target.variantId,
        color: target.color,
        size: target.size,
        quantity: target.quantity
      });

      if (resAdd.ok) {
        added.push({
          productId: target.productId,
          name: wishItem.name,
          color: target.color || wishItem.defaultSelection?.color || 'Tiêu chuẩn',
          size: target.size || wishItem.defaultSelection?.size || '',
          variantId: target.variantId || wishItem.defaultSelection?.variantId || '',
          quantity: target.quantity
        });
        if (Boolean(removeFromWishlist)) {
          await wishlistStore.removeItem(req.user.id, target.productId);
        }
      } else {
        skipped.push({
          productId: target.productId,
          name: wishItem.name,
          reason: resAdd.message || 'Không thể thêm sản phẩm này vào giỏ hàng.'
        });
      }
    }

    const cart = dbStore.getCartByUserId(req.user.id);
    const wishlist = await wishlistStore.getUserWishlist(req.user.id);

    if (added.length === 0) {
      return res.status(400).json({
        success: false,
        message: (skipped[0] && skipped[0].reason) || 'Không thể thêm sản phẩm vào giỏ hàng.',
        data: { added, skipped, cart, wishlist }
      });
    }

    let message;
    if (skipped.length === 0) {
      message = added.length === 1
        ? `Đã thêm "${added[0].name}" vào giỏ hàng!`
        : `Đã thêm ${added.length} sản phẩm yêu thích vào giỏ hàng!`;
    } else {
      message = `Đã thêm ${added.length} sản phẩm vào giỏ hàng (${skipped.length} sản phẩm không đủ điều kiện/tồn kho).`;
    }

    return res.status(200).json({
      success: true,
      message,
      data: { added, skipped, cart, wishlist }
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Lỗi thêm sản phẩm yêu thích vào giỏ hàng.',
      error: error.message
    });
  }
};

module.exports = {
  getWishlist,
  toggleWishlistItem,
  addWishlistItem,
  removeWishlistItem,
  addWishlistItemsToCart
};

