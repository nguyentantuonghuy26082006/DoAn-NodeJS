const mongoose = require('mongoose');

const inventoryLogSchema = new mongoose.Schema({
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
  stockScope: {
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
  movementType: {
    type: String,
    required: true,
    index: true,
    enum: [
      'initial_stock',
      'stock_in',
      'stock_out',
      'manual_adjustment',
      'order_reserve',
      'order_expired_release',
      'order_cancelled_release'
    ]
  },
  quantityBefore: {
    type: Number,
    required: true,
    min: 0
  },
  delta: {
    type: Number,
    required: true
  },
  quantityAfter: {
    type: Number,
    required: true,
    min: 0
  },
  productStockBefore: {
    type: Number,
    default: 0,
    min: 0
  },
  productStockAfter: {
    type: Number,
    default: 0,
    min: 0
  },
  reason: {
    type: String,
    required: true,
    trim: true,
    maxlength: 400
  },
  orderId: {
    type: String,
    default: '',
    index: true
  },
  orderCode: {
    type: String,
    default: '',
    index: true
  },
  referenceCode: {
    type: String,
    default: ''
  },
  actorType: {
    type: String,
    enum: ['admin', 'staff', 'customer', 'system'],
    default: 'system'
  },
  actorId: {
    type: String,
    default: ''
  },
  actorName: {
    type: String,
    default: 'Hệ thống'
  },
  actorRole: {
    type: String,
    default: ''
  },
  createdAt: {
    type: Date,
    default: Date.now,
    index: true
  }
});

inventoryLogSchema.index({ createdAt: -1 });
inventoryLogSchema.index({ productId: 1, createdAt: -1 });
inventoryLogSchema.index({ orderCode: 1, createdAt: -1 });
inventoryLogSchema.index({ movementType: 1, createdAt: -1 });

module.exports = mongoose.model('InventoryLog', inventoryLogSchema);

