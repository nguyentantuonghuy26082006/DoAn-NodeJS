const mongoose = require('mongoose');

const otpChallengeSchema = new mongoose.Schema(
  {
    key: { type: String, required: true, unique: true, index: true },
    purpose: { type: String, required: true },
    payload: { type: mongoose.Schema.Types.Mixed, required: true },
    expiresAt: { type: Date, required: true, index: { expires: 300 } },
    updatedAt: { type: Date, default: Date.now }
  },
  { collection: 'otp_challenges' }
);

const OtpChallenge =
  mongoose.models.OtpChallenge || mongoose.model('OtpChallenge', otpChallengeSchema);

const memoryStore = new Map();

function isMongoReady() {
  return Boolean(mongoose.connection && mongoose.connection.readyState === 1);
}

/**
 * Persist an OTP / verification challenge into RAM and MongoDB (when connected)
 * so challenges work reliably across Vercel Serverless Lambda invocations.
 */
async function setChallenge(key, purpose, payload, expiresAtMs) {
  const cleanKey = String(key || '').trim();
  if (!cleanKey) return null;

  const expMs = Number(expiresAtMs) || Date.now() + 5 * 60 * 1000;
  const record = {
    purpose: String(purpose || 'generic'),
    payload,
    expiresAt: expMs
  };
  memoryStore.set(cleanKey, record);

  if (isMongoReady()) {
    try {
      await OtpChallenge.findOneAndUpdate(
        { key: cleanKey },
        {
          $set: {
            key: cleanKey,
            purpose: record.purpose,
            payload: record.payload,
            expiresAt: new Date(expMs),
            updatedAt: new Date()
          }
        },
        { upsert: true, returnDocument: 'after' }
      );
    } catch (err) {
      console.warn('[OtpStore] Mongo setChallenge warning:', err.message);
    }
  }

  return record;
}

/**
 * Fetch an OTP / verification challenge from MongoDB (authoritative when connected)
 * or fall back to local RAM.
 */
async function getChallenge(key) {
  const cleanKey = String(key || '').trim();
  if (!cleanKey) return null;

  if (isMongoReady()) {
    try {
      const doc = await OtpChallenge.findOne({ key: cleanKey }).lean();
      if (!doc) {
        memoryStore.delete(cleanKey);
        return null;
      }
      const record = {
        purpose: doc.purpose || 'generic',
        payload: doc.payload,
        expiresAt: new Date(doc.expiresAt).getTime()
      };
      memoryStore.set(cleanKey, record);
      return record;
    } catch (err) {
      console.warn('[OtpStore] Mongo getChallenge warning:', err.message);
    }
  }

  return memoryStore.get(cleanKey) || null;
}

/**
 * Remove an OTP / verification challenge from RAM and MongoDB.
 */
async function deleteChallenge(key) {
  const cleanKey = String(key || '').trim();
  if (!cleanKey) return;

  memoryStore.delete(cleanKey);
  if (isMongoReady()) {
    try {
      await OtpChallenge.deleteOne({ key: cleanKey });
    } catch (err) {
      console.warn('[OtpStore] Mongo deleteChallenge warning:', err.message);
    }
  }
}

module.exports = {
  setChallenge,
  getChallenge,
  deleteChallenge
};

