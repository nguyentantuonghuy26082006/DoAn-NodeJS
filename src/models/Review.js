const mongoose = require('mongoose');

const reviewSchema = new mongoose.Schema({
  id: {
    type: String,
    index: true
  },
  product: {
    type: mongoose.Schema.Types.Mixed,
    ref: 'Product',
    required: true
  },
  productId: {
    type: String,
    index: true
  },
  productName: {
    type: String,
    default: ''
  },
  productSlug: {
    type: String,
    default: ''
  },
  productImage: {
    type: String,
    default: ''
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
  userName: {
    type: String,
    required: true,
    trim: true
  },
  userAvatar: {
    type: String,
    default: ''
  },
  rating: {
    type: Number,
    required: true,
    min: 1,
    max: 5
  },
  comment: {
    type: String,
    required: [true, 'Nội dung đánh giá không được để trống'],
    trim: true
  },
  tags: [{
    type: String
  }],
  isVerified: {
    type: Boolean,
    default: false
  },
  isHidden: {
    type: Boolean,
    default: false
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
  adminReply: {
    comment: { type: String, default: '' },
    repliedAt: { type: Date },
    adminName: { type: String, default: 'Atelier Support' }
  },
  createdAt: {
    type: Date,
    default: Date.now
  }
});

module.exports = mongoose.model('Review', reviewSchema);
