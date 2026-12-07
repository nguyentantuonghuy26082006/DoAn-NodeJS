const mongoose = require('mongoose');

const supportMessageSchema = new mongoose.Schema(
  {
    id: { type: String, required: true },
    senderType: {
      type: String,
      enum: ['customer', 'staff', 'system'],
      required: true
    },
    senderId: { type: String, default: '' },
    senderName: { type: String, default: '', maxlength: 80 },
    senderRole: { type: String, default: '', maxlength: 40 },
    text: { type: String, required: true, maxlength: 1500 },
    visibility: { type: String, enum: ['public', 'internal'], default: 'public' },
    clientRequestId: { type: String, default: '' },
    createdAt: { type: Date, default: Date.now }
  },
  { _id: false }
);

const supportConversationSchema = new mongoose.Schema(
  {
    id: { type: String, required: true, unique: true, index: true },
    customerType: {
      type: String,
      enum: ['registered', 'guest'],
      required: true
    },
    userId: { type: String, default: '', index: true },
    guestToken: { type: String, default: '', index: true },
    clientIpHash: { type: String, default: '', index: true },
    customerName: { type: String, default: 'Khách hàng', maxlength: 80 },
    customerEmail: { type: String, default: '', maxlength: 120 },
    customerPhone: { type: String, default: '', maxlength: 30 },
    status: {
      type: String,
      enum: ['pending', 'open', 'closed', 'locked'],
      default: 'pending',
      index: true
    },
    lockedAt: { type: Date, default: null },
    assignedStaffId: { type: String, default: '' },
    assignedStaffName: { type: String, default: '' },
    assignedStaffRole: { type: String, default: '' },
    unreadByAdmin: { type: Number, default: 0 },
    unreadByCustomer: { type: Number, default: 0 },
    lastReadByAdminMessageId: { type: String, default: '' },
    lastReadByCustomerMessageId: { type: String, default: '' },
    lastMessageText: { type: String, default: '', maxlength: 300 },
    lastMessageSender: {
      type: String,
      enum: ['customer', 'staff', 'system'],
      default: 'customer'
    },
    lastMessageAt: { type: Date, default: Date.now, index: true },
    sourcePage: { type: String, default: '', maxlength: 200 },
    messages: { type: [supportMessageSchema], default: [] }
  },
  {
    timestamps: true,
    versionKey: false,
    collection: 'supportconversations'
  }
);

supportConversationSchema.index({ customerType: 1, userId: 1 });
supportConversationSchema.index({ customerType: 1, guestToken: 1 });
supportConversationSchema.index({ status: 1, lastMessageAt: -1 });

module.exports = mongoose.model('SupportConversation', supportConversationSchema);

