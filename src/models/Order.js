const mongoose = require('mongoose');

const orderSchema = new mongoose.Schema({
  id: {
    type: String,
    index: true
  },
  orderCode: {
    type: String,
    required: true,
    unique: true
  },
  user: {
    type: mongoose.Schema.Types.Mixed,
    ref: 'User',
    default: null
  },
  userId: {
    type: String,
    default: null
  },
  customerName: {
    type: String,
    required: [true, 'Tên khách hàng không được để trống'],
    trim: true
  },
  customerPhone: {
    type: String,
    required: [true, 'Số điện thoại không được để trống'],
    trim: true
  },
  customerEmail: {
    type: String,
    default: ''
  },
  shippingAddress: {
    type: String,
    required: [true, 'Địa chỉ nhận hàng không được để trống']
  },
  paymentMethod: {
    type: String,
    enum: ['cod', 'bank_transfer', 'momo', 'vnpay'],
    default: 'cod'
  },
  paymentStatus: {
    type: String,
    enum: ['unpaid', 'paid'],
    default: 'unpaid'
  },
  paymentSubMethod: {
    type: String,
    default: ''
  },
  paymentGateway: {
    type: String,
    default: ''
  },
  paymentTransactionNo: {
    type: String,
    default: ''
  },
  paymentBankCode: {
    type: String,
    default: ''
  },
  transferDeclaredAt: {
    type: Date,
    default: null
  },
  paidAt: {
    type: Date,
    default: null
  },
  completedAt: {
    type: Date,
    default: null
  },
  refundStatus: {
    type: String,
    enum: ['none', 'partial', 'full'],
    default: 'none'
  },
  refundedAmount: {
    type: Number,
    default: 0,
    min: 0
  },
  lastRefundAt: {
    type: Date,
    default: null
  },
  lastRefundRef: {
    type: String,
    default: ''
  },
  lastRefundChannel: {
    type: String,
    default: ''
  },
  paymentExpiresAt: {
    type: Date,
    default: null
  },
  paymentErrorMessage: {
    type: String,
    default: ''
  },
  orderStatus: {
    type: String,
    enum: ['pending', 'awaiting_payment', 'reconciling', 'confirmed', 'shipping', 'completed', 'cancelled', 'expired'],
    default: 'pending'
  },
  inventoryReleased: {
    type: Boolean,
    default: false
  },
  cancelledAt: {
    type: Date,
    default: null
  },
  cancelledBy: {
    type: String,
    default: ''
  },
  cancelledByName: {
    type: String,
    default: ''
  },
  cancelReason: {
    type: String,
    default: ''
  },
  expiredAt: {
    type: Date,
    default: null
  },
  reconcileReason: {
    type: String,
    default: ''
  },
  clientIp: {
    type: String,
    default: ''
  },
  totalAmount: {
    type: Number,
    required: true,
    min: 0
  },
  subtotal: {
    type: Number,
    default: 0
  },
  shippingFee: {
    type: Number,
    default: 0
  },
  discountAmount: {
    type: Number,
    default: 0
  },
  voucherCode: {
    type: String,
    default: ''
  },
  membershipTierLevel: {
    type: String,
    default: ''
  },
  membershipTierName: {
    type: String,
    default: ''
  },
  memberDiscountPercent: {
    type: Number,
    default: 0,
    min: 0
  },
  memberDiscountAmount: {
    type: Number,
    default: 0,
    min: 0
  },
  note: {
    type: String,
    default: ''
  },
  idempotencyKey: {
    type: String,
    default: '',
    index: true
  },
  paymentAttempts: {
    type: [mongoose.Schema.Types.Mixed],
    default: []
  },
  paymentReviewFlag: {
    type: String,
    default: ''
  },
  paymentReviewNote: {
    type: String,
    default: ''
  },
  items: [mongoose.Schema.Types.Mixed],
  isDeleted: {
    type: Boolean,
    default: false,
    index: true
  },
  deletedAt: {
    type: Date,
    default: null
  },
  createdAt: {
    type: Date,
    default: Date.now
  }
});

module.exports = mongoose.model('Order', orderSchema);
