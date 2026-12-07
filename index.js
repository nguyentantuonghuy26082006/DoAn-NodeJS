process.env.TZ = process.env.APP_TIMEZONE || 'Asia/Ho_Chi_Minh';

const app = require('./src/app');
const dbStore = require('./src/services/dbStore');
const inventoryLogStore = require('./src/services/inventoryLogStore');
const { isServerless } = require('./src/utils/runtimeEnv');

const PORT = process.env.PORT || 3000;
const HOST = process.env.HOST || '0.0.0.0';

if (!isServerless && require.main === module) {
  app.listen(PORT, HOST, () => {
    console.log(`=======================================================`);
    console.log(`  ATELIER ACCESSORIES - FASHION E-COMMERCE PLATFORM    `);
    console.log(`  Server running at: http://localhost:${PORT}          `);
    console.log(`  RESTful API at:    http://localhost:${PORT}/api      `);
    console.log(`  Swagger UI Docs:   http://localhost:${PORT}/docs/    `);
    console.log(`  Swagger Full Docs: http://localhost:${PORT}/docs/full/`);
    console.log(`  OpenAPI JSON:      http://localhost:${PORT}/openapi.json`);
    console.log(`  Admin Dashboard:   http://localhost:${PORT}/admin    `);
    console.log(`  Environment:       ${process.env.NODE_ENV || 'development'} `);
    console.log(`=======================================================`);

    const sweepIntervalMs = Math.max(2000, Number(process.env.ORDER_EXPIRY_SWEEP_MS) || 30000);
    const expirySweepTimer = setInterval(async () => {
      try {
        const expiredCount = dbStore.expireStaleUnpaidOrders({ force: true });
        if (expiredCount > 0) {
          await inventoryLogStore.flushPendingWrites();
          console.log(`[Auto Expiry Sweep] Tự động hết hạn & hoàn kho cho ${expiredCount} đơn quá hạn thanh toán.`);
        }
      } catch (err) {
        console.error('[Auto Expiry Sweep Error]:', err.message);
      }
    }, sweepIntervalMs);
    if (typeof expirySweepTimer.unref === 'function') expirySweepTimer.unref();
  });
}

module.exports = app;
