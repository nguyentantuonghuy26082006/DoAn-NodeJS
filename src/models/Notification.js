const mongoose = require('mongoose');

const notificationSchema = new mongoose.Schema(
  {
    id: { type: String, required: true, unique: true, index: true },
    userId: { type: String, required: true, index: true },
    type: {
      type: String,
      enum: [
        'order_placed',
        'order_confirmed',
        'order_shipping',
        'order_completed',
        'order_cancelled',
        'order_expired',
        'payment_confirmed',
        'stock_restocked',
        'return_updated',
        'system'
      ],
      required: true,
      index: true
    },
    category: {
      type: String,
      enum: ['order', 'stock', 'return', 'system'],
      default: 'order',
      index: true
    },
    title: { type: String, required: true, trim: true, maxlength: 180 },
    message: { type: String, required: true, trim: true, maxlength: 500 },
    linkUrl: { type: String, default: '/profile', trim: true, maxlength: 400 },
    image: { type: String, default: '', trim: true },
    metadata: { type: mongoose.Schema.Types.Mixed, default: {} },
    dedupeKey: { type: String, default: undefined, trim: true },
    isRead: { type: Boolean, default: false, index: true },
    readAt: { type: Date, default: null }
  },
  {
    timestamps: true,
    collection: 'notifications'
  }
);

notificationSchema.index({ userId: 1, createdAt: -1 });
notificationSchema.index({ userId: 1, isRead: 1, createdAt: -1 });
notificationSchema.index(
  { userId: 1, dedupeKey: 1 },
  {
    unique: true,
    partialFilterExpression: { dedupeKey: { $exists: true, $type: 'string' } }
  }
);

module.exports = mongoose.model('Notification', notificationSchema);

