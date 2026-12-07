const mongoose = require('mongoose');

const contactSchema = new mongoose.Schema({
  id: {
    type: String,
    unique: true,
    sparse: true,
    index: true
  },
  name: {
    type: String,
    required: [true, 'Họ và tên không được để trống'],
    trim: true
  },
  email: {
    type: String,
    required: [true, 'Email không được để trống'],
    trim: true,
    lowercase: true
  },
  phone: {
    type: String,
    required: [true, 'Số điện thoại không được để trống'],
    trim: true
  },
  topic: {
    type: String,
    default: 'order',
    enum: ['order', 'warranty', 'cooperation', 'feedback', 'general']
  },
  topicLabel: {
    type: String,
    default: 'Tư vấn chọn size thắt lưng / nón'
  },
  message: {
    type: String,
    required: [true, 'Nội dung chi tiết không được để trống'],
    trim: true
  },
  status: {
    type: String,
    enum: ['pending', 'replied', 'closed'],
    default: 'pending',
    index: true
  },
  adminReply: {
    replyContent: { type: String, default: '' },
    repliedAt: { type: Date, default: null },
    repliedBy: { type: String, default: '' },
    emailSent: { type: Boolean, default: false }
  },
  isDeleted: {
    type: Boolean,
    default: false,
    index: true
  },
  deletedAt: {
    type: Date,
    default: null
  }
}, {
  timestamps: true,
  toJSON: {
    virtuals: true,
    transform: function (doc, ret) {
      ret.id = ret.id || ret._id;
      delete ret.__v;
      return ret;
    }
  }
});

module.exports = mongoose.model('Contact', contactSchema);

