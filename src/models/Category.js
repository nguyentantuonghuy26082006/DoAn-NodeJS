const mongoose = require('mongoose');

const categorySchema = new mongoose.Schema({
  id: {
    type: String,
    index: true
  },
  name: {
    type: String,
    required: [true, 'Tên danh mục không được để trống'],
    trim: true,
    unique: true
  },
  slug: {
    type: String,
    required: true,
    unique: true,
    lowercase: true
  },
  description: {
    type: String,
    default: ''
  },
  image: {
    type: String,
    default: ''
  },
  icon: {
    type: String,
    default: 'tag'
  },
  itemCount: {
    type: Number,
    default: 0
  },
  order: {
    type: Number,
    default: 0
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
  createdAt: {
    type: Date,
    default: Date.now
  }
});

// Duplicate _id to id virtual if not set
categorySchema.virtual('category_id').get(function () {
  return this.id || this._id.toString();
});

module.exports = mongoose.model('Category', categorySchema);
