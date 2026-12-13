const mongoose = require('mongoose');

const subscriberSchema = new mongoose.Schema({
  id: {
    type: String,
    unique: true,
    sparse: true,
    index: true
  },
  email: {
    type: String,
    required: [true, 'Email không được để trống'],
    trim: true,
    lowercase: true,
    index: true
  },
  source: {
    type: String,
    default: 'Website (Chung)',
    trim: true
  },
  voucherCode: {
    type: String,
    default: 'ATELIER100'
  },
  voucherValue: {
    type: Number,
    default: 100000
  },
  status: {
    type: String,
    enum: ['active', 'unsubscribed'],
    default: 'active'
  },
  isVoucherUsed: {
    type: Boolean,
    default: false
  },
  voucherUsedAt: {
    type: Date,
    default: null
  },
  voucherOrderId: {
    type: String,
    default: ''
  },
  lastEmailSentAt: {
    type: Date,
    default: null
  },
  ip: {
    type: String,
    default: ''
  },
  createdAt: {
    type: Date,
    default: Date.now
  }
}, { timestamps: true });

module.exports = mongoose.model('Subscriber', subscriberSchema);

