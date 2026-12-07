const mongoose = require('mongoose');

const chatSettingSchema = new mongoose.Schema(
  {
    key: { type: String, required: true, unique: true, default: 'default' },
    enabled: { type: Boolean, default: true },
    allowPersonalOrderLookup: { type: Boolean, default: true },
    botName: { type: String, default: 'ATELIER Concierge', maxlength: 60 },
    welcomeMessage: { type: String, default: '', maxlength: 500 },
    storeKnowledge: { type: String, default: '', maxlength: 4000 },
    quickPrompts: { type: [String], default: [] },
    updatedBy: { type: String, default: '' },
    updatedByName: { type: String, default: '' }
  },
  {
    timestamps: true,
    collection: 'chatsettings'
  }
);

module.exports = mongoose.model('ChatSetting', chatSettingSchema);

