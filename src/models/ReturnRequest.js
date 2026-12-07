const mongoose = require('mongoose');

const returnItemSchema = new mongoose.Schema(
  {
    itemIndex: { type: Number, default: 0 },
    productId: { type: String, default: '' },
    productName: { type: String, required: true },
    color: { type: String, default: 'Tiêu chuẩn' },
    size: { type: String, default: '' },
    quantity: { type: Number, required: true, min: 1 },
    maxOrderedQuantity: { type: Number, default: 1, min: 1 },
    price: { type: Number, default: 0, min: 0 },
    image: { type: String, default: '/images/placeholder-accessory.svg' },
    warrantyMonths: { type: Number, default: 24 },
    desiredOption: { type: String, default: '' }
  },
  { _id: false }
);

const historyEntrySchema = new mongoose.Schema(
  {
    status: { type: String, required: true },
    actionLabel: { type: String, required: true },
    actorId: { type: String, default: '' },
    actorName: { type: String, default: '' },
    actorRole: { type: String, default: '' },
    note: { type: String, default: '' },
    createdAt: { type: Date, default: Date.now }
  },
  { _id: false }
);

const returnRequestSchema = new mongoose.Schema(
  {
    id: { type: String, required: true, unique: true, index: true },
    requestCode: { type: String, required: true, unique: true, index: true },
    orderId: { type: String, required: true, index: true },
    orderCode: { type: String, required: true, index: true },
    userId: { type: String, default: null, index: true },
    customerType: { type: String, enum: ['member', 'guest'], default: 'guest' },
    customerName: { type: String, required: true },
    customerPhone: { type: String, default: '' },
    customerPhoneDigits: { type: String, default: '', index: true },
    customerEmail: { type: String, default: '' },
    requestType: {
      type: String,
      enum: ['exchange', 'return_refund', 'warranty'],
      required: true,
      index: true
    },
    items: { type: [returnItemSchema], default: [] },
    reasonCode: { type: String, required: true },
    reasonLabel: { type: String, default: '' },
    reasonDetail: { type: String, required: true },
    evidenceImages: { type: [String], default: [] },
    status: {
      type: String,
      enum: ['pending', 'approved', 'rejected', 'completed', 'cancelled'],
      default: 'pending',
      index: true
    },
    policyEligible: { type: Boolean, default: true },
    policyDaysElapsed: { type: Number, default: 0 },
    policyWindowDays: { type: Number, default: 30 },
    policyWarrantyMonths: { type: Number, default: null },
    policySummary: { type: String, default: '' },
    orderPaymentMethod: { type: String, default: 'cod' },
    orderPaymentSubMethod: { type: String, default: '' },
    orderPaymentBankCode: { type: String, default: '' },
    orderPaymentTransactionNo: { type: String, default: '' },
    orderPaidAt: { type: Date, default: null },
    estimatedRefundAmount: { type: Number, default: 0, min: 0 },
    allocatedDiscountAmount: { type: Number, default: 0, min: 0 },
    refundMethodPreference: {
      type: String,
      enum: ['', 'bank_transfer', 'vnpay_original'],
      default: ''
    },
    refundBankName: { type: String, default: '' },
    refundAccountNumber: { type: String, default: '' },
    refundAccountHolder: { type: String, default: '' },
    refundStatus: {
      type: String,
      enum: ['not_applicable', 'pending_refund', 'refunded'],
      default: 'not_applicable'
    },
    refundAmount: { type: Number, default: 0, min: 0 },
    refundChannel: {
      type: String,
      enum: ['', 'bank_transfer', 'vnpay_refund'],
      default: ''
    },
    refundTransactionRef: { type: String, default: '' },
    refundedAt: { type: Date, default: null },
    adminNote: { type: String, default: '' },
    rejectReason: { type: String, default: '' },
    resolutionNote: { type: String, default: '' },
    processedById: { type: String, default: null },
    processedByName: { type: String, default: '' },
    processedByRole: { type: String, default: '' },
    processedAt: { type: Date, default: null },
    completedAt: { type: Date, default: null },
    history: { type: [historyEntrySchema], default: [] }
  },
  { timestamps: true }
);

returnRequestSchema.index({ orderCode: 1, createdAt: -1 });
returnRequestSchema.index({ userId: 1, createdAt: -1 });

module.exports = mongoose.model('ReturnRequest', returnRequestSchema);

