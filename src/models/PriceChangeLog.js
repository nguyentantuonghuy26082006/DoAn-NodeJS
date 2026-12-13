const mongoose = require('mongoose');

const priceChangeLogSchema = new mongoose.Schema({
  id: {
    type: String,
    required: true,
    unique: true,
    index: true
  },
  productId: {
    type: String,
    required: true,
    index: true
  },
  productName: {
    type: String,
    required: true,
    trim: true
  },
  productSlug: {
    type: String,
    default: ''
  },
  productImage: {
    type: String,
    default: ''
  },
  priceScope: {
    type: String,
    enum: ['product', 'variant', 'size'],
    default: 'product'
  },
  variantId: {
    type: String,
    default: '',
    index: true
  },
  variantSku: {
    type: String,
    default: ''
  },
  colorName: {
    type: String,
    default: ''
  },
  sizeName: {
    type: String,
    default: ''
  },
  variantLabel: {
    type: String,
    default: 'Mặc định'
  },
  changeType: {
    type: String,
    required: true,
    index: true,
    enum: [
      'initial_price',
      'price_increase',
      'price_decrease',
      'original_price_change',
      'variant_added',
      'mode_change'
    ]
  },
  priceBefore: {
    type: Number,
    required: true,
    min: 0
  },
  priceAfter: {
    type: Number,
    required: true,
    min: 0
  },
  priceDelta: {
    type: Number,
    required: true
  },
  priceDeltaPercent: {
    type: Number,
    default: null
  },
  originalPriceBefore: {
    type: Number,
    default: 0,
    min: 0
  },
  originalPriceAfter: {
    type: Number,
    default: 0,
    min: 0
  },
  discountBefore: {
    type: Number,
    default: 0,
    min: 0
  },
  discountAfter: {
    type: Number,
    default: 0,
    min: 0
  },
  reason: {
    type: String,
    default: '',
    trim: true,
    maxlength: 400
  },
  actorType: {
    type: String,
    enum: ['admin', 'staff', 'system'],
    default: 'admin'
  },
  actorId: {
    type: String,
    default: ''
  },
  actorName: {
    type: String,
    default: 'Quản trị viên'
  },
  actorRole: {
    type: String,
    default: 'admin'
  },
  createdAt: {
    type: Date,
    default: Date.now,
    index: true
  }
});

priceChangeLogSchema.index({ createdAt: -1 });
priceChangeLogSchema.index({ productId: 1, createdAt: -1 });
priceChangeLogSchema.index({ changeType: 1, createdAt: -1 });

module.exports = mongoose.model('PriceChangeLog', priceChangeLogSchema);

