const mongoose = require('mongoose');

const orderItemSchema = new mongoose.Schema({
  id: {
    type: String,
    index: true
  },
  order: {
    type: mongoose.Schema.Types.Mixed,
    ref: 'Order',
    required: true
  },
  orderId: String,
  orderCode: String,
  product: {
    type: mongoose.Schema.Types.Mixed,
    ref: 'Product',
    required: true
  },
  productId: String,
  productName: {
    type: String,
    required: true
  },
  price: {
    type: Number,
    required: true
  },
  quantity: {
    type: Number,
    required: true,
    min: 1
  },
  color: {
    type: String,
    default: 'Mặc định'
  },
  size: {
    type: String,
    default: ''
  },
  variantId: {
    type: String,
    default: ''
  },
  image: {
    type: String,
    default: ''
  }
});

module.exports = mongoose.model('OrderItem', orderItemSchema);
