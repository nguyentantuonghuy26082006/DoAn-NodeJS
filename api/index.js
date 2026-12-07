process.env.TZ = process.env.APP_TIMEZONE || 'Asia/Ho_Chi_Minh';

const app = require('../src/app');

module.exports = app;

