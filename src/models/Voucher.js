const mongoose = require('mongoose');

const voucherSchema = new mongoose.Schema({
  id: {
    type: String,
    unique: true,
    sparse: true,
    index: true
  },
  code: {
    type: String,
    required: [true, 'Mã voucher không được để trống'],
    unique: true,
    uppercase: true,
    trim: true,
    index: true
  },
  name: {
    type: String,
    required: [true, 'Tên chương trình khuyến mãi không được để trống'],
    trim: true
  },
  description: {
    type: String,
    default: '',
    trim: true
  },
  type: {
    type: String,
    enum: ['fixed', 'percent'],
    default: 'fixed'
  },
  value: {
    type: Number,
    required: [true, 'Giá trị giảm không được để trống'],
    min: 1
  },
  maxDiscount: {
    type: Number,
    default: 0,
    min: 0
  },
  minOrderValue: {
    type: Number,
    default: 0,
    min: 0
  },
  usageLimit: {
    type: Number,
    default: 0, // 0 = không giới hạn
    min: 0
  },
  usedCount: {
    type: Number,
    default: 0,
    min: 0
  },
  perUserLimit: {
    type: Number,
    default: 1, // 0 = không giới hạn
    min: 0
  },
  targetAudience: {
    type: String,
    enum: ['all', 'subscriber', 'logged_in'],
    default: 'all'
  },
  minTier: {
    type: String,
    enum: ['none', 'silver', 'gold', 'vip'],
    default: 'none'
  },
  startDate: {
    type: Date,
    default: Date.now
  },
  endDate: {
    type: Date,
    default: null // null = vô thời hạn
  },
  isActive: {
    type: Boolean,
    default: true
  },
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
}, { timestamps: true });

module.exports = mongoose.model('Voucher', voucherSchema);

