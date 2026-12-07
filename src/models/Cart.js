const mongoose = require('mongoose');

const cartItemSchema = new mongoose.Schema(
  {
    productId: { type: String, required: true },
    name: { type: String, required: true },
    price: { type: Number, required: true, min: 0 },
    image: { type: String, default: '' },
    color: { type: String, default: 'Tiêu chuẩn' },
    size: { type: String, default: '' },
    variantId: { type: String, default: '' },
    quantity: { type: Number, required: true, min: 1, default: 1 },
    addedAt: { type: Date, default: Date.now }
  },
  { _id: false }
);

const cartSchema = new mongoose.Schema(
  {
    userId: { type: String, required: true, unique: true, index: true },
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    items: { type: [cartItemSchema], default: [] }
  },
  {
    timestamps: true,
    collection: 'carts'
  }
);

module.exports = mongoose.model('Cart', cartSchema);

