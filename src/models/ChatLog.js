const mongoose = require('mongoose');

const chatLogSchema = new mongoose.Schema(
  {
    id: { type: String, required: true, index: true },
    isAuthenticated: { type: Boolean, default: false },
    userId: { type: String, default: '' },
    userName: { type: String, default: 'Khách vãng lai' },
    question: { type: String, default: '', maxlength: 500 },
    replyPreview: { type: String, default: '', maxlength: 2000 },
    source: { type: String, enum: ['gemini', 'fallback'], default: 'fallback' },
    model: { type: String, default: 'local-fallback' },
    recommendedCount: { type: Number, default: 0 },
    latencyMs: { type: Number, default: 0 },
    createdAt: { type: Date, default: Date.now, index: true }
  },
  {
    versionKey: false,
    collection: 'chatlogs'
  }
);

module.exports = mongoose.model('ChatLog', chatLogSchema);

