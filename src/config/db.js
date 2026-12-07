const mongoose = require('mongoose');
const { isServerless } = require('../utils/runtimeEnv');

const connectDB = () => {
  const dbStore = require('../services/dbStore');
  if (dbStore.mongoReadyPromise && mongoose.connection.readyState === 1) {
    return dbStore.mongoReadyPromise;
  }
  const uri = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/atelier_db';

  const runConnect = async () => {
    try {
      const conn = await mongoose.connect(uri, {
        serverSelectionTimeoutMS: isServerless ? 10000 : 5000,
        maxPoolSize: isServerless ? 5 : 10,
        socketTimeoutMS: 20000
      });
      console.log(`[Database] MongoDB Connected: ${conn.connection.host}`);

      // Auto-sync with MongoDB Atlas
      await dbStore.syncWithMongoDB();
      return true;
    } catch (error) {
      if (isServerless) {
        dbStore.loadFromFile();
      }
      console.warn(`[Database] Note: Could not connect to remote/local MongoDB (${error.message}).`);
      console.log(`[Database] Automatically running with Fast In-Memory/JSON Storage Engine for smooth presentation & offline testing!`);
      return false;
    }
  };

  dbStore.mongoReadyPromise = runConnect();
  return dbStore.mongoReadyPromise;
};

module.exports = connectDB;
