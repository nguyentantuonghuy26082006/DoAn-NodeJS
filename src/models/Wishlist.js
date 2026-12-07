const mongoose = require('mongoose');

const wishlistItemSchema = new mongoose.Schema(
  {
    productId: { type: String, required: true, trim: true },
    savedAt: { type: Date, default: Date.now }
  },
  { _id: false }
);

const wishlistSchema = new mongoose.Schema(
  {
    userId: { type: String, required: true, unique: true, index: true, trim: true },
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    items: { type: [wishlistItemSchema], default: [] }
  },
  {
    timestamps: true,
    collection: 'wishlists'
  }
);

module.exports = mongoose.model('Wishlist', wishlistSchema);

