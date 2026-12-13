const mongoose = require('mongoose');

const stockAlertSchema = new mongoose.Schema(
  {
    id: { type: String, required: true, unique: true, index: true },
    productId: { type: String, required: true, index: true },
    product: { type: String, default: '' },
    productName: { type: String, required: true, trim: true },
    productSlug: { type: String, default: '', trim: true },
    productImage: { type: String, default: '' },
    skuMode: { type: String, enum: ['2d', 'color', 'size', 'simple'], default: 'simple' },
    variantKey: { type: String, required: true, index: true },
    variantId: { type: String, default: '' },
    colorName: { type: String, default: '', trim: true },
    sizeName: { type: String, default: '', trim: true },
    variantLabel: { type: String, default: 'Mặc định', trim: true },
    email: { type: String, required: true, lowercase: true, trim: true, index: true },
    userId: { type: String, default: null, index: true },
    customerName: { type: String, default: '', trim: true },
    status: {
      type: String,
      enum: ['pending', 'sending', 'notified', 'cancelled', 'failed'],
      default: 'pending',
      index: true
    },
    notifiedAt: { type: Date, default: null },
    notifiedStock: { type: Number, default: 0 },
    cancelledAt: { type: Date, default: null },
    failedAttempts: { type: Number, default: 0 },
    lastError: { type: String, default: '' },
    triggerSource: { type: String, default: '' }
  },
  {
    timestamps: true,
    collection: 'stockalerts'
  }
);

stockAlertSchema.index({ productId: 1, variantKey: 1, status: 1 });
stockAlertSchema.index({ email: 1, productId: 1, variantKey: 1, status: 1 });
stockAlertSchema.index({ userId: 1, createdAt: -1 });

module.exports = mongoose.model('StockAlert', stockAlertSchema);

