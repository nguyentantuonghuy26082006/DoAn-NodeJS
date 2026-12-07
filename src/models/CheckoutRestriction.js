const mongoose = require('mongoose');

const checkoutRestrictionSchema = new mongoose.Schema(
  {
    id: { type: String, required: true, unique: true },
    action: { type: String, enum: ['lock', 'allow_override'], default: 'lock' },
    targetType: { type: String, enum: ['user', 'phone', 'ip'], required: true },
    targetValue: { type: String, required: true, index: true },
    displayName: { type: String, default: '' },
    mode: { type: String, enum: ['2h', '24h', 'permanent', 'override_24h'], default: '24h' },
    expiresAt: { type: Date, default: null },
    reason: { type: String, default: '' },
    active: { type: Boolean, default: true },
    createdBy: { type: String, default: '' },
    createdByName: { type: String, default: '' },
    unlockedAt: { type: Date, default: null },
    unlockedBy: { type: String, default: '' }
  },
  {
    timestamps: true
  }
);

module.exports = mongoose.model('CheckoutRestriction', checkoutRestrictionSchema);

